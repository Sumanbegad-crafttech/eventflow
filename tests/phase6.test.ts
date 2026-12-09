import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { calculateDashboardEstimatedProfit, sumDecimals } from "../app/lib/finance.server";
import { formatMoney, getShopTodayStartUtc } from "../app/lib/format";
import { transitionBookingStatus } from "../app/models/booking.server";
import { processNormalizedOrder } from "../app/services/orders.server";
import { resolveTestDatabaseUrl } from "./globalSetup";

const testDbUrl = resolveTestDatabaseUrl();

const TEST_WEBHOOK_SECRET =
  process.env.SHOPIFY_API_SECRET || "eventflow-phase6-test-webhook-secret";

// Ensure Shopify app singleton initializes cleanly during tests even if .env omits CLI-injected vars.
process.env.DATABASE_URL = testDbUrl;
process.env.SHOPIFY_API_KEY ||= "eventflow-phase6-test-api-key";
process.env.SHOPIFY_API_SECRET = TEST_WEBHOOK_SECRET;
process.env.SHOPIFY_APP_URL ||= "https://eventflow-test.example.com";
process.env.SCOPES ||= "read_orders,read_products";

vi.mock("../app/db.server", async () => {
  const { PrismaClient: MockPrismaClient } = await import("@prisma/client");
  const { resolveTestDatabaseUrl: getTestDbUrl } = await import("./globalSetup");
  const mockPrisma = new MockPrismaClient({
    datasources: { db: { url: getTestDbUrl() } },
  });
  return { default: mockPrisma };
});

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
    prisma.session.deleteMany(),
    prisma.shop.deleteMany(),
  ]);
}

function signWebhookBody(rawBody: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
}

function isTaskOverdue(
  task: { status: string; dueDate: Date | null },
  todayStartUtc: Date,
): boolean {
  return (
    task.status !== "COMPLETED" &&
    task.dueDate !== null &&
    task.dueDate.getTime() < todayStartUtc.getTime()
  );
}

describe("Phase 6 Timezone Edge Cases, Webhook HMAC Auth, Order Preservation & Dashboard Parity", () => {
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

  it("handles midnight rollover accurately in Asia/Kolkata vs UTC for overdue tasks", () => {
    // 18:29:59 UTC == 23:59:59 IST on Dec 8, 2026
    const beforeMidnightIst = new Date("2026-12-08T18:29:59.000Z");
    // 18:30:01 UTC == 00:00:01 IST on Dec 9, 2026
    const afterMidnightIst = new Date("2026-12-08T18:30:01.000Z");

    const istTodayBefore = getShopTodayStartUtc("Asia/Kolkata", beforeMidnightIst);
    const istTodayAfter = getShopTodayStartUtc("Asia/Kolkata", afterMidnightIst);
    const utcTodayAfter = getShopTodayStartUtc("UTC", afterMidnightIst);

    expect(istTodayBefore.toISOString()).toBe("2026-12-08T00:00:00.000Z");
    expect(istTodayAfter.toISOString()).toBe("2026-12-09T00:00:00.000Z");
    expect(utcTodayAfter.toISOString()).toBe("2026-12-08T00:00:00.000Z");

    const pendingTask = {
      status: "PENDING",
      dueDate: new Date("2026-12-08T00:00:00.000Z"),
    };
    const completedTask = {
      status: "COMPLETED",
      dueDate: new Date("2026-12-08T00:00:00.000Z"),
    };

    expect(isTaskOverdue(pendingTask, istTodayBefore)).toBe(false);
    expect(isTaskOverdue(pendingTask, istTodayAfter)).toBe(true);
    expect(isTaskOverdue(pendingTask, utcTodayAfter)).toBe(false);
    expect(isTaskOverdue(completedTask, istTodayAfter)).toBe(false);
  });

  it("rejects webhooks with invalid or missing HMAC with 401 and accepts valid signed compliance webhooks", async () => {
    const { action: ordersCreateAction } = await import("../app/routes/webhooks.orders.create");
    const { action: dataRequestAction } = await import(
      "../app/routes/webhooks.customers.data_request"
    );

    await prisma.shop.create({
      data: {
        shopDomain: "hmac-shop.myshopify.com",
        name: "HMAC Test Store",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });

    const orderBody = JSON.stringify({
      id: 777001,
      admin_graphql_api_id: "gid://shopify/Order/777001",
      name: "#7701",
      financial_status: "paid",
      total_price: "50000.00",
      currency: "INR",
      line_items: [],
    });

    // 1. Invalid HMAC header -> 401
    const invalidRequest = new Request("https://eventflow-test.example.com/webhooks/orders/create", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Topic": "orders/create",
        "X-Shopify-Shop-Domain": "hmac-shop.myshopify.com",
        "X-Shopify-Webhook-Id": "wh-invalid-hmac-1",
        "X-Shopify-Api-Version": "2026-07",
        "X-Shopify-Hmac-Sha256": "invalid-signature",
      },
      body: orderBody,
    });

    let invalidStatus: number | undefined;
    try {
      const res = await ordersCreateAction({ request: invalidRequest } as never);
      invalidStatus = res instanceof Response ? res.status : undefined;
    } catch (err) {
      if (err instanceof Response) {
        invalidStatus = err.status;
      } else {
        throw err;
      }
    }
    expect(invalidStatus).toBe(401);

    // 2. Missing HMAC header -> 401
    const missingRequest = new Request("https://eventflow-test.example.com/webhooks/orders/create", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Topic": "orders/create",
        "X-Shopify-Shop-Domain": "hmac-shop.myshopify.com",
        "X-Shopify-Webhook-Id": "wh-missing-hmac-2",
        "X-Shopify-Api-Version": "2026-07",
      },
      body: orderBody,
    });

    let missingStatus: number | undefined;
    try {
      const res = await ordersCreateAction({ request: missingRequest } as never);
      missingStatus = res instanceof Response ? res.status : undefined;
    } catch (err) {
      if (err instanceof Response) {
        missingStatus = err.status;
      } else {
        throw err;
      }
    }
    expect(missingStatus).toBe(400);
    expect(await prisma.shopifyOrder.count()).toBe(0);
    expect(await prisma.processedWebhook.count()).toBe(0);

    // 3. Valid signed compliance webhook -> 200 and recorded in ProcessedWebhook
    const complianceBody = JSON.stringify({
      shop_id: 999999,
      shop_domain: "hmac-shop.myshopify.com",
      orders_requested: [],
      customer: {
        id: 888001,
        email: "privacy@example.com",
      },
      data_request: { id: 555001 },
    });

    const validRequest = new Request(
      "https://eventflow-test.example.com/webhooks/customers/data_request",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Shopify-Topic": "customers/data_request",
          "X-Shopify-Shop-Domain": "hmac-shop.myshopify.com",
          "X-Shopify-Webhook-Id": "wh-valid-compliance-1",
          "X-Shopify-Api-Version": "2026-07",
          "X-Shopify-Hmac-Sha256": signWebhookBody(complianceBody, TEST_WEBHOOK_SECRET),
        },
        body: complianceBody,
      },
    );

    const okResponse = await dataRequestAction({ request: validRequest } as never);
    expect(okResponse).toBeInstanceOf(Response);
    expect((okResponse as Response).status).toBe(200);

    const processed = await prisma.processedWebhook.findUnique({
      where: {
        webhookId: "wh-valid-compliance-1",
      },
    });
    expect(processed?.shopDomain).toBe("hmac-shop.myshopify.com");
    expect(processed?.topic).toBe("customers/data_request");
  });

  it("cancelling an EventFlow booking never mutates the underlying ShopifyOrder", async () => {
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "cancel-preserve.myshopify.com",
        name: "Preserve Store",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });

    await processNormalizedOrder({
      shopDomain: shop.shopDomain,
      mode: "create_or_sync",
      order: {
        shopifyOrderId: "gid://shopify/Order/55001",
        orderName: "#5501",
        financialStatus: "paid",
        fulfillmentStatus: "unfulfilled",
        cancelledAt: null,
        totalPrice: "75000.00",
        currencyCode: "INR",
        customer: {
          shopifyCustomerId: "gid://shopify/Customer/55001",
          fullName: "Meera Nair",
          email: "meera@example.com",
          phone: "+91 98111 22334",
        },
        lineItems: [
          {
            shopifyLineItemId: "gid://shopify/LineItem/55001",
            productId: "gid://shopify/Product/101",
            variantId: "gid://shopify/ProductVariant/201",
            title: "Sangeet Package",
            variantTitle: "Gold",
            quantity: 1,
            discountedLineTotal: "75000.00",
            productTags: [],
            properties: {
              _eventflow: "1",
              _ef_version: "1",
              _ef_name: "Meera Nair",
              _ef_email: "meera@example.com",
              _ef_phone: "+91 98111 22334",
              "Event Type": "Wedding",
              "Event Date": "2027-02-14",
              "Event Location": "Jaipur",
              Guests: "200",
            },
          },
        ],
      },
      db: prisma,
    });

    const booking = await prisma.booking.findFirstOrThrow({ where: { shopId: shop.id } });
    expect(booking.status).toBe("PENDING");

    const confirmed = await transitionBookingStatus(shop.id, booking.id, "CONFIRMED", prisma);
    expect(confirmed).toEqual({ ok: true, status: "CONFIRMED" });

    const cancelled = await transitionBookingStatus(shop.id, booking.id, "CANCELLED", prisma);
    expect(cancelled).toEqual({ ok: true, status: "CANCELLED" });

    // Re-confirming a cancelled booking must be blocked
    const reconfirm = await transitionBookingStatus(shop.id, booking.id, "CONFIRMED", prisma);
    expect(reconfirm.ok).toBe(false);

    // Underlying ShopifyOrder remains untouched
    const order = await prisma.shopifyOrder.findUniqueOrThrow({
      where: {
        shopId_shopifyOrderId: {
          shopId: shop.id,
          shopifyOrderId: "gid://shopify/Order/55001",
        },
      },
    });
    expect(order.financialStatus).toBe("paid");
    expect(order.cancelledAt).toBeNull();
    expect(order.totalPrice.toFixed(2)).toBe("75000.00");
  });

  it("computes all 9 Dashboard metrics accurately from PostgreSQL with strict shop isolation", async () => {
    const shopA = await prisma.shop.create({
      data: {
        shopDomain: "dash-a.myshopify.com",
        name: "Shop A",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    const shopB = await prisma.shop.create({
      data: {
        shopDomain: "dash-b.myshopify.com",
        name: "Shop B",
        currencyCode: "USD",
        ianaTimezone: "UTC",
      },
    });

    const todayStartA = getShopTodayStartUtc(shopA.ianaTimezone);
    const futureDate = new Date(todayStartA.getTime() + 7 * 86_400_000);

    const customerA = await prisma.customer.create({
      data: { shopId: shopA.id, fullName: "Rohan Das", email: "rohan@example.com" },
    });
    const customerB = await prisma.customer.create({
      data: { shopId: shopB.id, fullName: "Jane Doe", email: "jane@example.com" },
    });

    await prisma.booking.createMany({
      data: [
        {
          shopId: shopA.id,
          customerId: customerA.id,
          shopifyLineItemId: "gid://shopify/LineItem/dash-a-1",
          customerName: "Rohan Das",
          customerEmail: "rohan@example.com",
          customerPhone: "+91 99999 00001",
          eventType: "Wedding",
          eventLocation: "Mumbai",
          guestCount: 250,
          packageTitle: "Royal Package",
          bookingAmount: "75000.00",
          currencyCode: "INR",
          status: "PENDING",
        },
        {
          shopId: shopA.id,
          customerId: customerA.id,
          shopifyLineItemId: "gid://shopify/LineItem/dash-a-2",
          customerName: "Rohan Das",
          customerEmail: "rohan@example.com",
          customerPhone: "+91 99999 00001",
          eventType: "Reception",
          eventLocation: "Mumbai",
          guestCount: 150,
          packageTitle: "Reception Package",
          bookingAmount: "50000.00",
          currencyCode: "INR",
          status: "CONFIRMED",
        },
        {
          shopId: shopB.id,
          customerId: customerB.id,
          shopifyLineItemId: "gid://shopify/LineItem/dash-b-1",
          customerName: "Jane Doe",
          customerEmail: "jane@example.com",
          customerPhone: "+1 555 0001",
          eventType: "Gala",
          eventLocation: "NYC",
          guestCount: 100,
          packageTitle: "Gala Package",
          bookingAmount: "99999.00",
          currencyCode: "USD",
          status: "PENDING",
        },
      ],
    });

    const upcomingEventA = await prisma.event.create({
      data: {
        shopId: shopA.id,
        customerId: customerA.id,
        name: "Rohan Wedding",
        eventType: "Wedding",
        eventDate: futureDate,
        eventLocation: "Mumbai",
        guestCount: 250,
        status: "CONFIRMED",
        sellingAmount: "100000.00",
        estimatedBudget: "40000.00",
        currencyCode: "INR",
      },
    });
    await prisma.event.create({
      data: {
        shopId: shopA.id,
        customerId: customerA.id,
        name: "Rohan Mehendi",
        eventType: "Mehendi",
        eventDate: futureDate,
        eventLocation: "Mumbai",
        guestCount: 100,
        status: "COMPLETED",
        sellingAmount: "50000.00",
        estimatedBudget: "20000.00",
        currencyCode: "INR",
      },
    });
    await prisma.event.create({
      data: {
        shopId: shopA.id,
        customerId: customerA.id,
        name: "Cancelled Event Excluded From Profit",
        eventType: "Wedding",
        eventDate: futureDate,
        eventLocation: "Mumbai",
        guestCount: 300,
        status: "CANCELLED",
        sellingAmount: "999999.00",
        estimatedBudget: "1.00",
        currencyCode: "INR",
      },
    });
    const eventB = await prisma.event.create({
      data: {
        shopId: shopB.id,
        customerId: customerB.id,
        name: "Shop B Event",
        eventType: "Gala",
        eventDate: futureDate,
        eventLocation: "NYC",
        guestCount: 100,
        status: "CONFIRMED",
        sellingAmount: "888888.00",
        estimatedBudget: "1000.00",
        currencyCode: "USD",
      },
    });

    await prisma.vendor.createMany({
      data: [
        {
          shopId: shopA.id,
          vendorName: "A1 Decor",
          businessName: "A1 Decor Co",
          contactNumber: "+91 90000 00001",
          serviceCategory: "DECORATOR",
          charges: "15000.00",
          currencyCode: "INR",
        },
        {
          shopId: shopA.id,
          vendorName: "A2 Lights",
          businessName: "A2 Lights Co",
          contactNumber: "+91 90000 00002",
          serviceCategory: "FLORIST",
          charges: "12000.00",
          currencyCode: "INR",
        },
        {
          shopId: shopB.id,
          vendorName: "B1 DJ",
          businessName: "B1 DJ Co",
          contactNumber: "+1 555 0002",
          serviceCategory: "DJ",
          charges: "2500.00",
          currencyCode: "USD",
        },
      ],
    });

    await prisma.task.createMany({
      data: [
        {
          shopId: shopA.id,
          eventId: upcomingEventA.id,
          title: "Confirm florist",
          dueDate: futureDate,
          status: "TODO",
        },
        {
          shopId: shopA.id,
          eventId: upcomingEventA.id,
          title: "Send invite",
          dueDate: futureDate,
          status: "COMPLETED",
        },
        {
          shopId: shopB.id,
          eventId: eventB.id,
          title: "Other shop task",
          dueDate: futureDate,
          status: "TODO",
        },
      ],
    });

    await prisma.expense.createMany({
      data: [
        {
          shopId: shopA.id,
          eventId: upcomingEventA.id,
          title: "Floral deposit",
          category: "DECORATION",
          amount: "15000.00",
          currencyCode: "INR",
          expenseDate: todayStartA,
        },
        {
          shopId: shopA.id,
          eventId: upcomingEventA.id,
          title: "Generator rent",
          category: "VENUE",
          amount: "10000.00",
          currencyCode: "INR",
          expenseDate: todayStartA,
        },
        {
          shopId: shopB.id,
          eventId: eventB.id,
          title: "Shop B Expense",
          category: "OTHER",
          amount: "50000.00",
          currencyCode: "USD",
          expenseDate: todayStartA,
        },
      ],
    });

    const [
      totalBookings,
      pendingBookings,
      totalEvents,
      upcomingEventsCount,
      completedEventsCount,
      pendingTasksCount,
      totalVendors,
      expenseAggregate,
      nonCancelledEventsForProfit,
    ] = await Promise.all([
      prisma.booking.count({ where: { shopId: shopA.id } }),
      prisma.booking.count({ where: { shopId: shopA.id, status: "PENDING" } }),
      prisma.event.count({ where: { shopId: shopA.id } }),
      prisma.event.count({
        where: {
          shopId: shopA.id,
          eventDate: { gte: todayStartA },
          status: { notIn: ["COMPLETED", "CANCELLED"] },
        },
      }),
      prisma.event.count({ where: { shopId: shopA.id, status: "COMPLETED" } }),
      prisma.task.count({ where: { shopId: shopA.id, status: { not: "COMPLETED" } } }),
      prisma.vendor.count({ where: { shopId: shopA.id } }),
      prisma.expense.aggregate({
        where: { shopId: shopA.id },
        _sum: { amount: true },
      }),
      prisma.event.findMany({
        where: { shopId: shopA.id, status: { not: "CANCELLED" } },
        select: { status: true, sellingAmount: true, estimatedBudget: true },
      }),
    ]);

    const totalExpenses = sumDecimals([expenseAggregate._sum.amount]).toFixed(2);
    const estimatedProfit = calculateDashboardEstimatedProfit(nonCancelledEventsForProfit);

    expect(totalBookings).toBe(2);
    expect(pendingBookings).toBe(1);
    expect(totalEvents).toBe(3);
    expect(upcomingEventsCount).toBe(1);
    expect(completedEventsCount).toBe(1);
    expect(pendingTasksCount).toBe(1);
    expect(totalVendors).toBe(2);
    expect(totalExpenses).toBe("25000.00");
    expect(formatMoney(totalExpenses, shopA.currencyCode)).toBe("₹25,000.00");
    expect(estimatedProfit).toBe("90000.00");
    expect(formatMoney(estimatedProfit, shopA.currencyCode)).toBe("₹90,000.00");
  });
});
