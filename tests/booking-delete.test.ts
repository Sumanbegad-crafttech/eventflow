import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { convertBookingToEvent, deletedBookingTombstoneId } from "../app/models/booking.server";
import { processNormalizedOrder } from "../app/services/orders.server";
import { resolveTestDatabaseUrl } from "./globalSetup";

const mockState = vi.hoisted(() => ({
  shop: null as null | {
    id: string;
    shopDomain: string;
    name: string;
    currencyCode: string | null;
    ianaTimezone: string | null;
    metadataSyncedAt: Date | null;
    subscriptionPlanKey: string;
    subscriptionStatus: string;
  },
  db: null as unknown as PrismaClient,
}));

vi.mock("../app/db.server", () => ({
  get default() {
    return mockState.db;
  },
}));

vi.mock("../app/models/shop.server", () => ({
  requireAuthenticatedShop: async () => ({
    shop: mockState.shop,
    admin: {},
    redirect: (to: string) => new Response(null, { status: 302, headers: { Location: to } }),
  }),
}));

import { action as bookingDetailAction } from "../app/routes/app.bookings.$id";
import { action as bookingsListAction } from "../app/routes/app.bookings._index";

const prisma = new PrismaClient({
  datasources: { db: { url: resolveTestDatabaseUrl() } },
});
mockState.db = prisma;

async function cleanDatabase() {
  await prisma.$transaction([
    prisma.eventPayment.deleteMany(),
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

async function seedBooking(shopId: string, status: "PENDING" | "CONFIRMED" | "CANCELLED", suffix: string) {
  const customer = await prisma.customer.create({
    data: {
      shopId,
      fullName: `Customer ${suffix}`,
      email: `cust-${suffix}@example.com`,
      phone: "+919876543210",
    },
  });
  const order = await prisma.shopifyOrder.create({
    data: {
      shopId,
      shopifyOrderId: `gid://shopify/Order/${suffix}`,
      orderName: `#${suffix}`,
      financialStatus: "PAID",
      fulfillmentStatus: "UNFULFILLED",
      totalPrice: "50000.00",
      currencyCode: "INR",
    },
  });
  const booking = await prisma.booking.create({
    data: {
      shopId,
      customerId: customer.id,
      shopifyOrderDbId: order.id,
      shopifyLineItemId: `gid://shopify/LineItem/${suffix}`,
      customerName: `Customer ${suffix}`,
      customerEmail: `cust-${suffix}@example.com`,
      customerPhone: "+919876543210",
      eventType: "Wedding",
      eventDate: new Date("2027-04-10T00:00:00.000Z"),
      eventLocation: "Jaipur",
      guestCount: 120,
      packageTitle: "Gold Package",
      bookingAmount: "50000.00",
      currencyCode: "INR",
      status,
    },
  });
  return { booking, order };
}

describe("Booking delete (shop-scoped & linked-event protection)", () => {
  beforeEach(async () => {
    await cleanDatabase();
  });

  afterAll(async () => {
    await cleanDatabase();
    await prisma.$disconnect();
  });

  it("enforces shop isolation, blocks deleting bookings linked to an event, and keeps order & webhook idempotency records", async () => {
    const shopA = await prisma.shop.create({
      data: {
        shopDomain: "delete-a.myshopify.com",
        name: "Shop A",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
        subscriptionPlanKey: "pro",
        subscriptionStatus: "ACTIVE",
      },
    });
    const shopB = await prisma.shop.create({
      data: {
        shopDomain: "delete-b.myshopify.com",
        name: "Shop B",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
        subscriptionPlanKey: "pro",
        subscriptionStatus: "ACTIVE",
      },
    });

    const { booking: pendingA, order: orderA } = await seedBooking(shopA.id, "PENDING", "1001");
    const { booking: convertedA } = await seedBooking(shopA.id, "CONFIRMED", "1002");
    const { booking: otherB } = await seedBooking(shopB.id, "CANCELLED", "2001");

    await prisma.processedWebhook.create({
      data: {
        webhookId: "wh-delete-keep-1001",
        topic: "orders/create",
        shopDomain: shopA.shopDomain,
      },
    });

    const converted = await convertBookingToEvent(shopA.id, convertedA.id, undefined, prisma);
    expect(converted.ok).toBe(true);

    mockState.shop = shopA;

    // 1) Other shop's booking cannot be deleted from list or detail
    const crossShopListForm = new FormData();
    crossShopListForm.set("intent", "deleteBooking");
    crossShopListForm.set("bookingId", otherB.id);
    const crossShopListRes = (await bookingsListAction({
      request: new Request("http://localhost/app/bookings", {
        method: "POST",
        body: crossShopListForm,
      }),
      params: {},
      context: {},
    } as never)) as Response;
    expect(crossShopListRes.status).toBe(404);
    expect(await prisma.booking.findUnique({ where: { id: otherB.id } })).not.toBeNull();

    // 2) Linked-to-event booking is blocked with clear message
    const linkedForm = new FormData();
    linkedForm.set("intent", "delete");
    linkedForm.set("bookingId", convertedA.id);
    const linkedRes = (await bookingDetailAction({
      request: new Request(`http://localhost/app/bookings/${convertedA.id}`, {
        method: "POST",
        body: linkedForm,
      }),
      params: { id: convertedA.id },
      context: {},
    } as never)) as Response;
    expect(linkedRes.status).toBe(409);
    expect(await linkedRes.json()).toMatchObject({
      ok: false,
      formError: "This booking is linked to an event. Delete the event first.",
    });
    expect(await prisma.booking.findUnique({ where: { id: convertedA.id } })).not.toBeNull();

    // 3) Unlinked booking deletes cleanly, redirects to /app/bookings?deleted=1, keeps order & ProcessedWebhook
    const deleteForm = new FormData();
    deleteForm.set("intent", "delete");
    deleteForm.set("bookingId", pendingA.id);
    const deleteRes = (await bookingDetailAction({
      request: new Request(`http://localhost/app/bookings/${pendingA.id}`, {
        method: "POST",
        body: deleteForm,
      }),
      params: { id: pendingA.id },
      context: {},
    } as never)) as Response;
    expect(deleteRes.status).toBe(302);
    expect(deleteRes.headers.get("Location")).toBe("/app/bookings?deleted=1");

    expect(await prisma.booking.findUnique({ where: { id: pendingA.id } })).toBeNull();
    expect(await prisma.shopifyOrder.findUnique({ where: { id: orderA.id } })).not.toBeNull();
    expect(
      await prisma.processedWebhook.findUnique({ where: { webhookId: "wh-delete-keep-1001" } }),
    ).not.toBeNull();

    // 4) Tombstone is stored so re-syncing the Shopify order never recreates the deleted booking
    expect(
      await prisma.processedWebhook.findUnique({
        where: {
          webhookId: deletedBookingTombstoneId(shopA.id, orderA.id, pendingA.shopifyLineItemId),
        },
      }),
    ).not.toBeNull();

    const resync = await processNormalizedOrder({
      shopDomain: shopA.shopDomain,
      mode: "create_or_sync",
      db: prisma,
      order: {
        shopifyOrderId: orderA.shopifyOrderId,
        orderName: orderA.orderName,
        financialStatus: "PAID",
        fulfillmentStatus: "UNFULFILLED",
        cancelledAt: null,
        totalPrice: "50000.00",
        currencyCode: "INR",
        customer: {
          shopifyCustomerId: null,
          fullName: "Customer 1001",
          email: "cust-1001@example.com",
          phone: "+919876543210",
        },
        lineItems: [
          {
            shopifyLineItemId: pendingA.shopifyLineItemId,
            productId: null,
            variantId: null,
            title: "Gold Package",
            variantTitle: null,
            quantity: 1,
            discountedLineTotal: "50000.00",
            taxAmount: "0.00",
            productTags: ["eventflow-package"],
            properties: {
              _eventflow: "1",
              "Event Type": "Wedding",
              "Event Date": "2027-04-10",
              "Event Location": "Jaipur",
              Guests: "120",
            },
          },
        ],
      },
    });
    expect(resync.createdBookings).toBe(0);
    expect(resync.existingBookings).toBe(1);
    expect(await prisma.booking.findUnique({ where: { id: pendingA.id } })).toBeNull();
  });
});
