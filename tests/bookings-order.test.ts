import { PrismaClient, type BookingStatus } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { listBookingsForPage } from "../app/models/list-queries.server";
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
  admin: {} as Record<string, unknown>,
}));

vi.mock("../app/db.server", () => ({
  get default() {
    return mockState.db;
  },
}));

vi.mock("../app/models/shop.server", () => ({
  requireAuthenticatedShop: async () => ({
    shop: mockState.shop,
    admin: mockState.admin,
    redirect: (to: string) => new Response(null, { status: 302, headers: { Location: to } }),
  }),
}));

import { loader as bookingsListLoader } from "../app/routes/app.bookings._index";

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

let seq = 1;

async function createBookingRow(opts: {
  shopId: string;
  customerId: string;
  id?: string;
  name: string;
  status: BookingStatus;
  createdAt: Date;
  eventType?: string;
  eventDate?: Date | null;
  orderName?: string;
  converted?: boolean;
}) {
  let orderDbId: string | null = null;
  if (opts.orderName) {
    const order = await prisma.shopifyOrder.create({
      data: {
        shopId: opts.shopId,
        shopifyOrderId: `gid://shopify/Order/${seq++}`,
        orderName: opts.orderName,
        financialStatus: "PAID",
        fulfillmentStatus: "UNFULFILLED",
        totalPrice: "75000.00",
        currencyCode: "INR",
      },
    });
    orderDbId = order.id;
  }

  const booking = await prisma.booking.create({
    data: {
      ...(opts.id ? { id: opts.id } : {}),
      shopId: opts.shopId,
      customerId: opts.customerId,
      shopifyOrderDbId: orderDbId,
      shopifyLineItemId: `gid://shopify/LineItem/${seq++}`,
      customerName: opts.name,
      customerEmail: `${opts.name.toLowerCase().replace(/\s+/g, ".")}@example.com`,
      customerPhone: "+919876543210",
      eventType: opts.eventType ?? "Wedding",
      eventDate: opts.eventDate === undefined ? new Date("2027-04-01T00:00:00.000Z") : opts.eventDate,
      eventLocation: "Jaipur",
      guestCount: 100,
      packageTitle: "Gold Package",
      bookingAmount: "75000.00",
      currencyCode: "INR",
      status: opts.status,
      createdAt: opts.createdAt,
    },
  });

  if (opts.converted) {
    await prisma.event.create({
      data: {
        shopId: opts.shopId,
        customerId: opts.customerId,
        bookingId: booking.id,
        name: `${opts.name} Event`,
        eventType: booking.eventType,
        eventDate: booking.eventDate ?? new Date("2027-04-01T00:00:00.000Z"),
        eventLocation: booking.eventLocation,
        guestCount: booking.guestCount,
        packageTitle: booking.packageTitle,
        sellingAmount: "75000.00",
        estimatedBudget: "20000.00",
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
  }

  return booking;
}

describe("Bookings list ordering (non-cancelled first by createdAt desc, cancelled last)", () => {
  beforeEach(async () => {
    await cleanDatabase();
  });

  afterAll(async () => {
    await cleanDatabase();
    await prisma.$disconnect();
  });

  it("places all non-cancelled bookings before cancelled bookings across page boundaries with createdAt desc and id tiebreaker", async () => {
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "order-test.myshopify.com",
        name: "Order Test Shop",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    const otherShop = await prisma.shop.create({
      data: {
        shopDomain: "other-order-test.myshopify.com",
        name: "Other Shop",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });

    const customer = await prisma.customer.create({
      data: { shopId: shop.id, fullName: "Test Client", email: "test@example.com" },
    });
    const otherCustomer = await prisma.customer.create({
      data: { shopId: otherShop.id, fullName: "Other Client", email: "other@example.com" },
    });

    // Seed 19 non-cancelled bookings (oldest to newest) + 4 cancelled bookings (newest overall createdAt!)
    // so page 1 (20 rows) has all 19 non-cancelled + newest 1 cancelled, and page 2 has remaining 3 cancelled.
    const sameTimestamp = new Date("2026-12-10T10:00:00.000Z");
    await createBookingRow({
      shopId: shop.id,
      customerId: customer.id,
      id: "bk_tie_a",
      name: "Tie A",
      status: "PENDING",
      createdAt: sameTimestamp,
    });
    await createBookingRow({
      shopId: shop.id,
      customerId: customer.id,
      id: "bk_tie_b",
      name: "Tie B",
      status: "CONFIRMED",
      createdAt: sameTimestamp,
    });

    for (let i = 1; i <= 17; i++) {
      await createBookingRow({
        shopId: shop.id,
        customerId: customer.id,
        name: `Active ${i}`,
        status: i % 2 === 0 ? "CONFIRMED" : "PENDING",
        createdAt: new Date(Date.UTC(2026, 11, 11, i, 0, 0)),
      });
    }

    // Cancelled bookings have NEWER timestamps than all non-cancelled rows, yet must still appear AFTER them
    for (let i = 1; i <= 4; i++) {
      await createBookingRow({
        shopId: shop.id,
        customerId: customer.id,
        name: `Cancelled ${i}`,
        status: "CANCELLED",
        createdAt: new Date(Date.UTC(2026, 11, 15, i, 0, 0)),
      });
    }

    // Noise in another shop must never appear
    await createBookingRow({
      shopId: otherShop.id,
      customerId: otherCustomer.id,
      name: "Other Shop Booking",
      status: "PENDING",
      createdAt: new Date("2026-12-19T12:00:00.000Z"),
    });

    mockState.shop = shop;
    const page1 = await bookingsListLoader({
      request: new Request("http://localhost/app/bookings?page=1"),
      params: {},
      context: {},
    } as never);
    const page2 = await bookingsListLoader({
      request: new Request("http://localhost/app/bookings?page=2"),
      params: {},
      context: {},
    } as never);

    expect(page1.totalCount).toBe(23);
    expect(page1.hasNextPage).toBe(true);
    expect(page1.bookings).toHaveLength(20);
    expect(page2.bookings).toHaveLength(3);
    expect(page2.hasNextPage).toBe(false);
    expect(page2.hasPreviousPage).toBe(true);

    const combined = [...page1.bookings, ...page2.bookings];
    expect(combined.map((b) => b.customerName)).toEqual([
      "Active 17",
      "Active 16",
      "Active 15",
      "Active 14",
      "Active 13",
      "Active 12",
      "Active 11",
      "Active 10",
      "Active 9",
      "Active 8",
      "Active 7",
      "Active 6",
      "Active 5",
      "Active 4",
      "Active 3",
      "Active 2",
      "Active 1",
      "Tie B",
      "Tie A",
      "Cancelled 4",
      "Cancelled 3",
      "Cancelled 2",
      "Cancelled 1",
    ]);

    // No non-cancelled booking appears after any cancelled booking across pages
    const firstCancelledIdx = combined.findIndex((b) => b.status === "CANCELLED");
    expect(firstCancelledIdx).toBe(19);
    expect(combined.slice(0, firstCancelledIdx).every((b) => b.status !== "CANCELLED")).toBe(true);
    expect(combined.slice(firstCancelledIdx).every((b) => b.status === "CANCELLED")).toBe(true);
  });

  it("keeps filters, status tabs, search, and pagination counts accurate with shop isolation", async () => {
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "filters-order.myshopify.com",
        name: "Filters Shop",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    const customer = await prisma.customer.create({
      data: { shopId: shop.id, fullName: "Client", email: "c@example.com" },
    });

    await createBookingRow({
      shopId: shop.id,
      customerId: customer.id,
      name: "Ananya Wedding",
      status: "PENDING",
      eventType: "Wedding",
      orderName: "#1050",
      eventDate: new Date("2027-05-10T00:00:00.000Z"),
      createdAt: new Date("2026-12-10T10:00:00.000Z"),
    });
    await createBookingRow({
      shopId: shop.id,
      customerId: customer.id,
      name: "Vikram Wedding",
      status: "CONFIRMED",
      eventType: "Wedding",
      orderName: "#1051",
      eventDate: new Date("2027-05-15T00:00:00.000Z"),
      createdAt: new Date("2026-12-11T10:00:00.000Z"),
      converted: true,
    });
    await createBookingRow({
      shopId: shop.id,
      customerId: customer.id,
      name: "Meera Birthday",
      status: "CANCELLED",
      eventType: "Birthday",
      orderName: "#1052",
      eventDate: new Date("2027-06-01T00:00:00.000Z"),
      createdAt: new Date("2026-12-12T10:00:00.000Z"),
    });

    // Search by orderName + eventType + date range
    const searchRes = await listBookingsForPage(
      {
        shopId: shop.id,
        q: "#1050",
        eventType: "wed",
        from: "2027-05-01",
        to: "2027-05-20",
        page: 1,
        pageSize: 20,
      },
      prisma,
    );
    expect(searchRes.totalCount).toBe(1);
    expect(searchRes.bookings[0].customerName).toBe("Ananya Wedding");

    // CONVERTED tab
    const convertedRes = await listBookingsForPage(
      { shopId: shop.id, status: "CONVERTED", page: 1, pageSize: 20 },
      prisma,
    );
    expect(convertedRes.totalCount).toBe(1);
    expect(convertedRes.bookings[0].customerName).toBe("Vikram Wedding");

    // CANCELLED tab
    const cancelledRes = await listBookingsForPage(
      { shopId: shop.id, status: "CANCELLED", page: 1, pageSize: 20 },
      prisma,
    );
    expect(cancelledRes.totalCount).toBe(1);
    expect(cancelledRes.bookings[0].customerName).toBe("Meera Birthday");
  });
});
