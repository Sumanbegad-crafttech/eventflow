import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  handleCustomersDataRequest,
  handleCustomersRedact,
  handleShopRedact,
} from "../app/services/compliance.server";
import {
  normalizeWebhookOrderPayload,
  processNormalizedOrder,
  syncRecentShopifyOrders,
  type WebhookOrderPayload,
} from "../app/services/orders.server";
import { resolveTestDatabaseUrl } from "./globalSetup";

const testDbUrl = resolveTestDatabaseUrl();

const prisma = new PrismaClient({
  datasources: {
    db: { url: testDbUrl },
  },
});

async function cleanDatabase() {
  await prisma.$transaction([
    prisma.expense.deleteMany(),
    prisma.task.deleteMany(),
    prisma.eventVendor.deleteMany(),
    prisma.event.deleteMany(),
    prisma.booking.deleteMany(),
    prisma.shopifyOrder.deleteMany(),
    prisma.vendor.deleteMany(),
    prisma.customer.deleteMany(),
    prisma.processedWebhook.deleteMany(),
    prisma.shopBillingHistory.deleteMany(),
    prisma.session.deleteMany(),
    prisma.shop.deleteMany(),
  ]);
}

function makeOrderPayload(overrides: Partial<WebhookOrderPayload> = {}): WebhookOrderPayload {
  return {
    id: 9001,
    admin_graphql_api_id: "gid://shopify/Order/9001",
    name: "#1001",
    financial_status: "paid",
    fulfillment_status: null,
    cancelled_at: null,
    total_price: "65000.00",
    currency: "INR",
    customer: {
      id: 5001,
      admin_graphql_api_id: "gid://shopify/Customer/5001",
      first_name: "Ananya",
      last_name: "Verma",
      email: "ananya@example.com",
      phone: "+91 98765 00001",
    },
    line_items: [
      {
        id: 7001,
        admin_graphql_api_id: "gid://shopify/LineItem/7001",
        product_id: 3001,
        variant_id: 4001,
        title: "Royal Wedding Package",
        variant_title: "Premium",
        quantity: 1,
        price: "75000.00",
        discount_allocations: [{ amount: "10000.00" }],
        properties: [
          { name: "_eventflow", value: "1" },
          { name: "_ef_version", value: "1" },
          { name: "_ef_name", value: "Ananya Verma" },
          { name: "_ef_email", value: "ananya@example.com" },
          { name: "_ef_phone", value: "+91 98765 00001" },
          { name: "Event Type", value: "Wedding" },
          { name: "Event Date", value: "2027-05-20" },
          { name: "Event Location", value: "Taj Lands End, Mumbai" },
          { name: "Guests", value: "250" },
          { name: "_ef_requirements", value: "Mandap + live band" },
        ],
      },
    ],
    ...overrides,
  };
}

describe("Phase 5 Order Webhooks, Idempotency, Sync & Compliance", () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await cleanDatabase();
  });

  afterAll(async () => {
    await cleanDatabase();
    await prisma.$disconnect();
  });

  it("creates Booking from eligible order with discounted line total, and supports 2 packages in 1 order", async () => {
    const shop = await prisma.shop.create({
      data: { shopDomain: "orders-test.myshopify.com", currencyCode: "INR", ianaTimezone: "Asia/Kolkata" },
    });

    const payload = makeOrderPayload({
      line_items: [
        ...makeOrderPayload().line_items!,
        {
          id: 7002,
          admin_graphql_api_id: "gid://shopify/LineItem/7002",
          product_id: 3002,
          variant_id: 4002,
          title: "Sangeet Night",
          variant_title: null,
          quantity: 2,
          price: "15000.00",
          total_discount: "5000.00",
          properties: [
            { name: "_eventflow", value: "1" },
            { name: "_ef_name", value: "Ananya Verma" },
            { name: "_ef_email", value: "ananya@example.com" },
            { name: "_ef_phone", value: "+91 98765 00001" },
            { name: "Event Type", value: "Birthday" },
            { name: "Event Date", value: "2027-05-19" },
            { name: "Event Location", value: "Juhu Terrace" },
            { name: "Guests", value: "120" },
          ],
        },
      ],
    });

    const normalized = normalizeWebhookOrderPayload(payload);
    const result = await processNormalizedOrder({
      shopDomain: shop.shopDomain,
      order: normalized,
      mode: "create_or_sync",
      webhook: { webhookId: "wh-multi-1", topic: "orders/create" },
      db: prisma,
    });

    expect(result).toEqual({ status: "processed", createdBookings: 2, existingBookings: 0 });

    const bookings = await prisma.booking.findMany({
      where: { shopId: shop.id },
      orderBy: { shopifyLineItemId: "asc" },
    });
    expect(bookings).toHaveLength(2);
    expect(bookings[0].bookingAmount.toFixed(2)).toBe("65000.00");
    expect(bookings[0].hasMissingDetails).toBe(false);
    expect(bookings[0].status).toBe("PENDING");
    expect(bookings[1].bookingAmount.toFixed(2)).toBe("25000.00"); // (15000 * 2) - 5000

    // Duplicate webhookId rejected idempotently
    const dupRes = await processNormalizedOrder({
      shopDomain: shop.shopDomain,
      order: normalized,
      mode: "create_or_sync",
      webhook: { webhookId: "wh-multi-1", topic: "orders/create" },
      db: prisma,
    });
    expect(dupRes).toEqual({ status: "duplicate_webhook", createdBookings: 0, existingBookings: 0 });
    expect(await prisma.booking.count({ where: { shopId: shop.id } })).toBe(2);

    // Re-syncing the same order without webhookId creates 0 new bookings
    const resyncRes = await processNormalizedOrder({
      shopDomain: shop.shopDomain,
      order: normalized,
      mode: "create_or_sync",
      db: prisma,
    });
    expect(resyncRes).toEqual({ status: "processed", createdBookings: 0, existingBookings: 2 });
  });

  it("ignores non-eligible orders, flags malformed/tagged orders safely, and keeps booking status unchanged on orders/updated", async () => {
    const shop = await prisma.shop.create({
      data: { shopDomain: "edge-orders.myshopify.com", currencyCode: "INR", ianaTimezone: "Asia/Kolkata" },
    });

    // Non-eligible product order -> ignored completely
    const regularOrder = normalizeWebhookOrderPayload(
      makeOrderPayload({
        id: 9010,
        admin_graphql_api_id: "gid://shopify/Order/9010",
        line_items: [
          {
            id: 7010,
            product_id: 3010,
            title: "Regular T-Shirt",
            quantity: 1,
            price: "500.00",
            properties: [],
          },
        ],
      }),
    );
    const ignored = await processNormalizedOrder({
      shopDomain: shop.shopDomain,
      order: regularOrder,
      mode: "create_or_sync",
      webhook: { webhookId: "wh-ignore-1", topic: "orders/create" },
      db: prisma,
    });
    expect(ignored.status).toBe("ignored_not_eligible");
    expect(await prisma.shopifyOrder.count({ where: { shopId: shop.id } })).toBe(0);

    // Tagged product with malformed properties -> creates flagged PENDING booking without crashing
    const taggedOrder = normalizeWebhookOrderPayload(
      makeOrderPayload({
        id: 9011,
        admin_graphql_api_id: "gid://shopify/Order/9011",
        financial_status: "pending",
        line_items: [
          {
            id: 7011,
            product_id: 3011,
            title: "Decor Package",
            quantity: 1,
            price: "12000.00",
            properties: [
              { name: "_ef_email", value: "not-an-email" },
              { name: "Event Date", value: "2027-02-30" },
              { name: "Guests", value: "many" },
            ],
          },
        ],
      }),
      { "gid://shopify/Product/3011": ["eventflow-package"] },
    );
    const taggedRes = await processNormalizedOrder({
      shopDomain: shop.shopDomain,
      order: taggedOrder,
      mode: "create_or_sync",
      webhook: { webhookId: "wh-tagged-1", topic: "orders/create" },
      db: prisma,
    });
    expect(taggedRes).toEqual({ status: "processed", createdBookings: 1, existingBookings: 0 });

    const booking = await prisma.booking.findFirstOrThrow({ where: { shopId: shop.id } });
    expect(booking.hasMissingDetails).toBe(true);
    expect(booking.eventDate).toBeNull();
    expect(booking.guestCount).toBe(1);

    // Merchant confirms booking -> orders/updated changes financialStatus to PAID but keeps booking CONFIRMED
    await prisma.booking.update({ where: { id: booking.id }, data: { status: "CONFIRMED" } });
    const updatedPayload = normalizeWebhookOrderPayload(
      makeOrderPayload({
        id: 9011,
        admin_graphql_api_id: "gid://shopify/Order/9011",
        financial_status: "paid",
        fulfillment_status: "fulfilled",
        line_items: taggedOrder.lineItems.map((li) => ({
          id: 7011,
          product_id: 3011,
          title: li.title,
          quantity: 1,
          price: "12000.00",
        })),
      }),
    );
    const updateRes = await processNormalizedOrder({
      shopDomain: shop.shopDomain,
      order: updatedPayload,
      mode: "order_updated_only",
      webhook: { webhookId: "wh-upd-1", topic: "orders/updated" },
      db: prisma,
    });
    expect(updateRes.status).toBe("updated_mirror");

    const refreshedOrder = await prisma.shopifyOrder.findFirstOrThrow({ where: { shopId: shop.id } });
    expect(refreshedOrder.financialStatus).toBe("PAID");
    expect(refreshedOrder.fulfillmentStatus).toBe("FULFILLED");
    const refreshedBooking = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(refreshedBooking.status).toBe("CONFIRMED");
  });

  it("syncs paginated Admin GraphQL orders idempotently", async () => {
    const shop = await prisma.shop.create({
      data: { shopDomain: "sync-orders.myshopify.com", currencyCode: "INR", ianaTimezone: "Asia/Kolkata" },
    });

    const mockAdmin = {
      graphql: async () => ({
        json: async () => ({
          data: {
            orders: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                {
                  id: "gid://shopify/Order/8801",
                  name: "#8801",
                  displayFinancialStatus: "PAID",
                  displayFulfillmentStatus: "UNFULFILLED",
                  cancelledAt: null,
                  email: "kabir@example.com",
                  phone: "+91 98000 11111",
                  totalPriceSet: { shopMoney: { amount: "45000.00", currencyCode: "INR" } },
                  lineItems: {
                    nodes: [
                      {
                        id: "gid://shopify/LineItem/6601",
                        title: "Corporate Offsite",
                        variantTitle: null,
                        quantity: 1,
                        discountedTotalSet: { shopMoney: { amount: "45000.00", currencyCode: "INR" } },
                        product: { id: "gid://shopify/Product/2201", tags: [] },
                        variant: { id: "gid://shopify/ProductVariant/3301" },
                        customAttributes: [
                          { key: "_eventflow", value: "1" },
                          { key: "_ef_name", value: "Kabir Singh" },
                          { key: "_ef_email", value: "kabir@example.com" },
                          { key: "_ef_phone", value: "+91 98000 11111" },
                          { key: "Event Type", value: "Corporate" },
                          { key: "Event Date", value: "2027-09-10" },
                          { key: "Event Location", value: "BKC, Mumbai" },
                          { key: "Guests", value: "60" },
                        ],
                      },
                    ],
                  },
                },
              ],
            },
          },
        }),
      }),
    };

    const first = await syncRecentShopifyOrders({
      shopDomain: shop.shopDomain,
      admin: mockAdmin,
      db: prisma,
    });
    expect(first).toEqual({ scannedOrders: 1, createdBookings: 1, existingBookings: 0 });

    const second = await syncRecentShopifyOrders({
      shopDomain: shop.shopDomain,
      admin: mockAdmin,
      db: prisma,
    });
    expect(second).toEqual({ scannedOrders: 1, createdBookings: 0, existingBookings: 1 });
  });

  it("handles compliance webhooks (customers/data_request, customers/redact, shop/redact) idempotently", async () => {
    const shop = await prisma.shop.create({
      data: { shopDomain: "compliance.myshopify.com", currencyCode: "INR", ianaTimezone: "Asia/Kolkata" },
    });
    await prisma.session.create({
      data: {
        id: "offline_compliance.myshopify.com",
        shop: shop.shopDomain,
        state: "s",
        isOnline: false,
        accessToken: "shpat_dummy",
      },
    });

    await processNormalizedOrder({
      shopDomain: shop.shopDomain,
      order: normalizeWebhookOrderPayload(makeOrderPayload()),
      mode: "create_or_sync",
      webhook: { webhookId: "wh-comp-order", topic: "orders/create" },
      db: prisma,
    });

    const dataReq = await handleCustomersDataRequest({
      shopDomain: shop.shopDomain,
      webhookId: "wh-dr-1",
      payload: { customer: { id: 5001, email: "ananya@example.com" }, data_request: { id: 42 } },
      db: prisma,
    });
    expect(dataReq.duplicate).toBe(false);
    expect(dataReq.found).toBe(true);
    expect(dataReq.exportSummary?.customerCount).toBe(1);

    const dupDataReq = await handleCustomersDataRequest({
      shopDomain: shop.shopDomain,
      webhookId: "wh-dr-1",
      payload: { customer: { id: 5001, email: "ananya@example.com" } },
      db: prisma,
    });
    expect(dupDataReq.duplicate).toBe(true);

    const redactCustomer = await handleCustomersRedact({
      shopDomain: shop.shopDomain,
      webhookId: "wh-cr-1",
      payload: { customer: { id: 5001, email: "ananya@example.com" } },
      db: prisma,
    });
    expect(redactCustomer).toEqual({ duplicate: false, redactedCustomers: 1, redactedBookings: 1 });

    const customerAfter = await prisma.customer.findFirstOrThrow({ where: { shopId: shop.id } });
    expect(customerAfter.fullName).toBe("Redacted Customer");
    expect(customerAfter.email).toBeNull();
    const bookingAfter = await prisma.booking.findFirstOrThrow({ where: { shopId: shop.id } });
    expect(bookingAfter.customerName).toBe("Redacted Customer");
    expect(bookingAfter.bookingAmount.toFixed(2)).toBe("65000.00"); // Financial amount kept intact

    await prisma.shopBillingHistory.create({
      data: {
        shopDomain: shop.shopDomain,
        firstTrialStartedAt: new Date("2026-12-01T00:00:00Z"),
        foundingDiscountGrantedAt: new Date("2026-12-01T00:00:00Z"),
        firstPaidPlanKey: "growth",
        interval: "EVERY_30_DAYS",
        isTest: false,
      },
    });

    const shopRedact = await handleShopRedact({
      shopDomain: shop.shopDomain,
      webhookId: "wh-sr-1",
      db: prisma,
    });
    expect(shopRedact).toEqual({ duplicate: false, deletedShop: true });
    expect(await prisma.shop.count({ where: { id: shop.id } })).toBe(0);
    expect(await prisma.session.count({ where: { shop: shop.shopDomain } })).toBe(0);
    expect(await prisma.shopBillingHistory.count({ where: { shopDomain: shop.shopDomain } })).toBe(0);
    expect(await prisma.booking.count({ where: { shopId: shop.id } })).toBe(0);
  });
});
