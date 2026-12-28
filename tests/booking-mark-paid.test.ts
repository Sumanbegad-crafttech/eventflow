import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { convertBookingToEvent, markBookingAsPaid } from "../app/models/booking.server";
import { createEventPayment, deleteEventPayment } from "../app/models/event-payment.server";
import {
  normalizeWebhookOrderPayload,
  processNormalizedOrder,
} from "../app/services/orders.server";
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

import { action as bookingsListAction } from "../app/routes/app.bookings._index";
import { action as bookingDetailAction } from "../app/routes/app.bookings.$id";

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

async function seedPendingBooking(shopId: string, suffix: string) {
  const customer = await prisma.customer.create({
    data: {
      shopId,
      fullName: `Client ${suffix}`,
      email: `client-${suffix}@example.com`,
      phone: "+919876543210",
    },
  });
  const order = await prisma.shopifyOrder.create({
    data: {
      shopId,
      shopifyOrderId: `gid://shopify/Order/${suffix}`,
      orderName: `#${suffix}`,
      financialStatus: "PENDING",
      fulfillmentStatus: "UNFULFILLED",
      totalPrice: "40000.00",
      currencyCode: "INR",
    },
  });
  const booking = await prisma.booking.create({
    data: {
      shopId,
      customerId: customer.id,
      shopifyOrderDbId: order.id,
      shopifyLineItemId: `gid://shopify/LineItem/${suffix}`,
      customerName: `Client ${suffix}`,
      customerEmail: `client-${suffix}@example.com`,
      customerPhone: "+919876543210",
      eventType: "Wedding",
      eventDate: new Date("2027-05-12T00:00:00.000Z"),
      eventLocation: "Jaipur",
      guestCount: 100,
      packageTitle: "Silver Package",
      bookingAmount: "40000.00",
      currencyCode: "INR",
      status: "CONFIRMED",
    },
  });
  return { booking, order };
}

describe("Booking Mark as paid (shop-scoped, idempotent, webhook-safe)", () => {
  beforeEach(async () => {
    await cleanDatabase();
  });

  afterAll(async () => {
    await cleanDatabase();
    await prisma.$disconnect();
  });

  it("enforces shop isolation, marks PENDING as PAID idempotently, and preserves PAID against stale PENDING webhooks", async () => {
    const shopA = await prisma.shop.create({
      data: {
        shopDomain: "paid-a.myshopify.com",
        name: "Shop A",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
        subscriptionPlanKey: "free",
        subscriptionStatus: "FREE",
      },
    });
    const shopB = await prisma.shop.create({
      data: {
        shopDomain: "paid-b.myshopify.com",
        name: "Shop B",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
        subscriptionPlanKey: "free",
        subscriptionStatus: "FREE",
      },
    });

    const { booking: bookingA, order: orderA } = await seedPendingBooking(shopA.id, "5001");
    const { booking: bookingB, order: orderB } = await seedPendingBooking(shopB.id, "6001");

    mockState.shop = shopA;

    // 1) Cross-shop mark paid rejected with 404
    const crossFd = new FormData();
    crossFd.set("intent", "markPaid");
    crossFd.set("bookingId", bookingB.id);
    const crossRes = (await bookingsListAction({
      request: new Request("http://localhost/app/bookings", {
        method: "POST",
        body: crossFd,
      }),
      params: {},
      context: {},
    } as never)) as Response;
    expect(crossRes.status).toBe(404);
    expect(
      (await prisma.shopifyOrder.findUniqueOrThrow({ where: { id: orderB.id } })).financialStatus,
    ).toBe("PENDING");

    // 2) Valid mark paid succeeds on Free plan (not plan-gated)
    const okFd = new FormData();
    okFd.set("intent", "markPaid");
    okFd.set("bookingId", bookingA.id);
    const okRes = (await bookingDetailAction({
      request: new Request(`http://localhost/app/bookings/${bookingA.id}`, {
        method: "POST",
        body: okFd,
      }),
      params: { id: bookingA.id },
      context: {},
    } as never)) as Response;
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toMatchObject({
      ok: true,
      intent: "markPaid",
      toast: "Booking marked as paid.",
    });
    expect(
      (await prisma.shopifyOrder.findUniqueOrThrow({ where: { id: orderA.id } })).financialStatus,
    ).toBe("PAID");

    // 3) Idempotent second click succeeds without error
    const repeatRes = (await bookingDetailAction({
      request: new Request(`http://localhost/app/bookings/${bookingA.id}`, {
        method: "POST",
        body: okFd,
      }),
      params: { id: bookingA.id },
      context: {},
    } as never)) as Response;
    expect(repeatRes.status).toBe(200);
    expect(await repeatRes.json()).toMatchObject({
      ok: true,
      toast: "Booking is already marked as paid.",
    });

    // 4) Stale/re-delivered PENDING webhook does NOT flip PAID back to PENDING
    const staleOrder = normalizeWebhookOrderPayload(
      {
        id: 5001,
        name: "#5001",
        financial_status: "pending",
        fulfillment_status: null,
        total_price: "40000.00",
        currency: "INR",
        email: "client-5001@example.com",
        line_items: [],
      },
      {},
    );
    await processNormalizedOrder({
      shopDomain: shopA.shopDomain,
      webhook: { webhookId: "wh-stale-pending-5001", topic: "orders/updated" },
      order: staleOrder,
      mode: "order_updated_only",
      db: prisma,
    });
    expect(
      (await prisma.shopifyOrder.findUniqueOrThrow({ where: { id: orderA.id } })).financialStatus,
    ).toBe("PAID");
  });

  it("records only the remaining balance when an Event already has a partial EventPayment, and creates nothing on repeat", async () => {
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "paid-partial.myshopify.com",
        name: "Partial Shop",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
        subscriptionPlanKey: "free",
        subscriptionStatus: "FREE",
      },
    });

    const customer = await prisma.customer.create({
      data: {
        shopId: shop.id,
        fullName: "Meera Patel",
        email: "meera@example.com",
        phone: "+919876543210",
      },
    });
    const order = await prisma.shopifyOrder.create({
      data: {
        shopId: shop.id,
        shopifyOrderId: "gid://shopify/Order/7001",
        orderName: "#7001",
        financialStatus: "PENDING",
        fulfillmentStatus: "UNFULFILLED",
        totalPrice: "50000.00",
        currencyCode: "INR",
      },
    });
    const booking = await prisma.booking.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        shopifyOrderDbId: order.id,
        shopifyLineItemId: "gid://shopify/LineItem/7001",
        customerName: "Meera Patel",
        customerEmail: "meera@example.com",
        customerPhone: "+919876543210",
        eventType: "Wedding",
        eventDate: new Date("2027-07-01T00:00:00.000Z"),
        eventLocation: "Jaipur",
        guestCount: 150,
        packageTitle: "Gold Package",
        bookingAmount: "50000.00",
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });

    const converted = await convertBookingToEvent(shop.id, booking.id, undefined, prisma);
    expect(converted.ok).toBe(true);
    if (!converted.ok) return;

    // Seed partial payment of 20,000.00
    await prisma.eventPayment.create({
      data: {
        shopId: shop.id,
        eventId: converted.eventId,
        amount: "20000.00",
        receivedDate: new Date("2027-01-10T00:00:00.000Z"),
        note: "Advance",
      },
    });

    // First markBookingAsPaid creates one payment for remaining 30,000.00
    const first = await markBookingAsPaid(shop.id, booking.id, prisma);
    expect(first).toEqual({ ok: true, alreadyPaid: false });

    const paymentsAfterFirst = await prisma.eventPayment.findMany({
      where: { eventId: converted.eventId },
      orderBy: { createdAt: "asc" },
    });
    expect(paymentsAfterFirst).toHaveLength(2);
    expect(paymentsAfterFirst.map((p) => p.amount.toFixed(2))).toEqual([
      "20000.00",
      "30000.00",
    ]);

    // Second call creates nothing (idempotent)
    const second = await markBookingAsPaid(shop.id, booking.id, prisma);
    expect(second).toEqual({ ok: true, alreadyPaid: true });

    const paymentsAfterSecond = await prisma.eventPayment.findMany({
      where: { eventId: converted.eventId },
    });
    expect(paymentsAfterSecond).toHaveLength(2);
  });

  it("auto-marks linked booking PAID on full, partial-sum, or overpaid EventPayment without reverting on delete", async () => {
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "auto-paid.myshopify.com",
        name: "Auto Paid Shop",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
        subscriptionPlanKey: "pro",
        subscriptionStatus: "ACTIVE",
      },
    });

    async function makeConvertedPending(suffix: string, amount: string) {
      const customer = await prisma.customer.create({
        data: {
          shopId: shop.id,
          fullName: `Client ${suffix}`,
          email: `auto-${suffix}@example.com`,
          phone: "+919876543210",
        },
      });
      const order = await prisma.shopifyOrder.create({
        data: {
          shopId: shop.id,
          shopifyOrderId: `gid://shopify/Order/${suffix}`,
          orderName: `#${suffix}`,
          financialStatus: "PENDING",
          fulfillmentStatus: "UNFULFILLED",
          totalPrice: amount,
          currencyCode: "INR",
        },
      });
      const booking = await prisma.booking.create({
        data: {
          shopId: shop.id,
          customerId: customer.id,
          shopifyOrderDbId: order.id,
          shopifyLineItemId: `gid://shopify/LineItem/${suffix}`,
          customerName: `Client ${suffix}`,
          customerEmail: `auto-${suffix}@example.com`,
          customerPhone: "+919876543210",
          eventType: "Wedding",
          eventDate: new Date("2027-08-01T00:00:00.000Z"),
          eventLocation: "Jaipur",
          guestCount: 100,
          packageTitle: "Silver Package",
          bookingAmount: amount,
          currencyCode: "INR",
          status: "CONFIRMED",
        },
      });
      const conv = await convertBookingToEvent(shop.id, booking.id, undefined, prisma);
      if (!conv.ok) throw new Error("Convert failed");
      return { order, eventId: conv.eventId };
    }

    // 1) Full payment in one go
    const full = await makeConvertedPending("8001", "50000.00");
    await createEventPayment(
      shop.id,
      {
        eventId: full.eventId,
        amount: "50000.00",
        receivedDate: new Date("2027-01-01T00:00:00.000Z"),
        note: "Full",
      },
      prisma,
    );
    expect(
      (await prisma.shopifyOrder.findUniqueOrThrow({ where: { id: full.order.id } }))
        .financialStatus,
    ).toBe("PAID");

    // 2) Two partial payments adding up to total
    const partial = await makeConvertedPending("8002", "50000.00");
    const p1 = await createEventPayment(
      shop.id,
      {
        eventId: partial.eventId,
        amount: "20000.00",
        receivedDate: new Date("2027-01-01T00:00:00.000Z"),
        note: "Part 1",
      },
      prisma,
    );
    expect(
      (await prisma.shopifyOrder.findUniqueOrThrow({ where: { id: partial.order.id } }))
        .financialStatus,
    ).toBe("PENDING");
    await createEventPayment(
      shop.id,
      {
        eventId: partial.eventId,
        amount: "30000.00",
        receivedDate: new Date("2027-01-05T00:00:00.000Z"),
        note: "Part 2",
      },
      prisma,
    );
    expect(
      (await prisma.shopifyOrder.findUniqueOrThrow({ where: { id: partial.order.id } }))
        .financialStatus,
    ).toBe("PAID");

    // Deleting a payment drops received below bookingAmount, but must NOT revert PAID -> PENDING
    expect(p1).not.toBeNull();
    await deleteEventPayment(shop.id, p1!.id, partial.eventId, prisma);
    expect(
      (await prisma.shopifyOrder.findUniqueOrThrow({ where: { id: partial.order.id } }))
        .financialStatus,
    ).toBe("PAID");

    // 3) Overpayment (> bookingAmount)
    const over = await makeConvertedPending("8003", "40000.00");
    await createEventPayment(
      shop.id,
      {
        eventId: over.eventId,
        amount: "45000.00",
        receivedDate: new Date("2027-01-01T00:00:00.000Z"),
        note: "Overpaid",
      },
      prisma,
    );
    expect(
      (await prisma.shopifyOrder.findUniqueOrThrow({ where: { id: over.order.id } }))
        .financialStatus,
    ).toBe("PAID");
    expect(await prisma.eventPayment.count({ where: { eventId: over.eventId } })).toBe(1);
  });
});
