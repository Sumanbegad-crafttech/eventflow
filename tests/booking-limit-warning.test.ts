import { PrismaClient } from "@prisma/client";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmModal } from "../app/components/ConfirmModal";
import { formatEventLimitWarningBody } from "../app/lib/plans";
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

import {
  action as bookingsListAction,
  loader as bookingsListLoader,
} from "../app/routes/app.bookings._index";
import {
  action as bookingDetailAction,
  loader as bookingDetailLoader,
} from "../app/routes/app.bookings.$id";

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

async function createShop(
  domain: string,
  planKey: "free" | "growth" | "pro",
  status = planKey === "free" ? "NONE" : "ACTIVE",
) {
  return prisma.shop.create({
    data: {
      shopDomain: domain,
      name: domain,
      currencyCode: "INR",
      ianaTimezone: "Asia/Kolkata",
      subscriptionPlanKey: planKey,
      subscriptionStatus: status,
    },
  });
}

async function ensureCustomer(shopId: string, label = "Priya Sharma") {
  const existing = await prisma.customer.findFirst({ where: { shopId } });
  if (existing) return existing;
  return prisma.customer.create({
    data: {
      shopId,
      fullName: label,
      email: `${label.toLowerCase().replace(/\s+/g, ".")}@example.com`,
      phone: "+919876543210",
    },
  });
}

async function seedEvents(
  shopId: string,
  count: number,
  status: "NEW" | "CONFIRMED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED" = "CONFIRMED",
) {
  const customer = await ensureCustomer(shopId);
  for (let i = 0; i < count; i++) {
    await prisma.event.create({
      data: {
        shopId,
        customerId: customer.id,
        name: `Event ${status} ${i + 1}`,
        eventType: "Wedding",
        eventDate: new Date("2027-02-01T00:00:00.000Z"),
        eventLocation: "Jaipur",
        guestCount: 100,
        packageTitle: "Gold Package",
        sellingAmount: "50000.00",
        estimatedBudget: "20000.00",
        currencyCode: "INR",
        status,
      },
    });
  }
}

let lineItemCounter = 1;

async function createPendingBooking(shopId: string, label = "Priya Sharma") {
  const customer = await ensureCustomer(shopId, label);
  return prisma.booking.create({
    data: {
      shopId,
      customerId: customer.id,
      shopifyLineItemId: `gid://shopify/LineItem/${lineItemCounter++}`,
      customerName: label,
      customerEmail: "priya@example.com",
      customerPhone: "+919876543210",
      eventType: "Wedding",
      eventDate: new Date("2027-03-10T00:00:00.000Z"),
      eventLocation: "Udaipur",
      guestCount: 150,
      packageTitle: "Royal Wedding",
      bookingAmount: "75000.00",
      currencyCode: "INR",
      status: "PENDING",
    },
  });
}

describe("Booking confirm active-event limit warning", () => {
  beforeEach(async () => {
    await cleanDatabase();
  });

  afterAll(async () => {
    await cleanDatabase();
    await prisma.$disconnect();
  });

  it("computes atEventLimit accurately across Free (2), Growth (15), Pro (unlimited), closed events, and shop isolation", async () => {
    const freeShop = await createShop("free-limit.myshopify.com", "free");
    const otherShop = await createShop("other-free.myshopify.com", "free");
    const booking = await createPendingBooking(freeShop.id);
    const otherBooking = await createPendingBooking(otherShop.id, "Rohan Mehta");

    // 1 active + 1 COMPLETED + 1 CANCELLED on Free => activeEvents = 1 (< 2) => atEventLimit false
    await seedEvents(freeShop.id, 1, "CONFIRMED");
    await seedEvents(freeShop.id, 1, "COMPLETED");
    await seedEvents(freeShop.id, 1, "CANCELLED");

    mockState.shop = freeShop;
    const underList = await bookingsListLoader({
      request: new Request("http://localhost/app/bookings"),
      params: {},
      context: {},
    } as never);
    expect(underList.eventLimitStatus).toEqual({
      atEventLimit: false,
      activeEvents: 1,
      eventLimit: 2,
      planName: "Free",
    });
    expect("planContext" in underList).toBe(false);

    // Add 1 more active event => 2/2 on Free => atEventLimit true
    await seedEvents(freeShop.id, 1, "IN_PROGRESS");

    const atFreeList = await bookingsListLoader({
      request: new Request("http://localhost/app/bookings"),
      params: {},
      context: {},
    } as never);
    expect(atFreeList.eventLimitStatus).toEqual({
      atEventLimit: true,
      activeEvents: 2,
      eventLimit: 2,
      planName: "Free",
    });

    const atFreeDetail = await bookingDetailLoader({
      request: new Request(`http://localhost/app/bookings/${booking.id}`),
      params: { id: booking.id },
      context: {},
    } as never);
    expect(atFreeDetail.eventLimitStatus).toEqual({
      atEventLimit: true,
      activeEvents: 2,
      eventLimit: 2,
      planName: "Free",
    });

    // Shop isolation: otherShop still has 0 active events
    mockState.shop = otherShop;
    const otherList = await bookingsListLoader({
      request: new Request("http://localhost/app/bookings"),
      params: {},
      context: {},
    } as never);
    expect(otherList.eventLimitStatus).toEqual({
      atEventLimit: false,
      activeEvents: 0,
      eventLimit: 2,
      planName: "Free",
    });
    const otherDetail = await bookingDetailLoader({
      request: new Request(`http://localhost/app/bookings/${otherBooking.id}`),
      params: { id: otherBooking.id },
      context: {},
    } as never);
    expect(otherDetail.eventLimitStatus.atEventLimit).toBe(false);

    // Growth at 15 active events => atEventLimit true
    const growthShop = await createShop("growth-limit.myshopify.com", "growth");
    const growthBooking = await createPendingBooking(growthShop.id);
    await seedEvents(growthShop.id, 15, "NEW");
    mockState.shop = growthShop;
    const atGrowthList = await bookingsListLoader({
      request: new Request("http://localhost/app/bookings"),
      params: {},
      context: {},
    } as never);
    expect(atGrowthList.eventLimitStatus).toEqual({
      atEventLimit: true,
      activeEvents: 15,
      eventLimit: 15,
      planName: "Growth",
    });
    const atGrowthDetail = await bookingDetailLoader({
      request: new Request(`http://localhost/app/bookings/${growthBooking.id}`),
      params: { id: growthBooking.id },
      context: {},
    } as never);
    expect(atGrowthDetail.eventLimitStatus).toEqual({
      atEventLimit: true,
      activeEvents: 15,
      eventLimit: 15,
      planName: "Growth",
    });

    // Pro with 16 active events => always atEventLimit false
    const proShop = await createShop("pro-unlimited.myshopify.com", "pro");
    const proBooking = await createPendingBooking(proShop.id);
    await seedEvents(proShop.id, 16, "CONFIRMED");
    mockState.shop = proShop;
    const proList = await bookingsListLoader({
      request: new Request("http://localhost/app/bookings"),
      params: {},
      context: {},
    } as never);
    expect(proList.eventLimitStatus).toEqual({
      atEventLimit: false,
      activeEvents: 16,
      eventLimit: null,
      planName: "Pro",
    });
    const proDetail = await bookingDetailLoader({
      request: new Request(`http://localhost/app/bookings/${proBooking.id}`),
      params: { id: proBooking.id },
      context: {},
    } as never);
    expect(proDetail.eventLimitStatus.atEventLimit).toBe(false);
  });

  it("allows confirming bookings at the limit while keeping convert-to-event blocked", async () => {
    const freeShop = await createShop("confirm-at-limit.myshopify.com", "free");
    await seedEvents(freeShop.id, 2, "CONFIRMED");
    const booking1 = await createPendingBooking(freeShop.id, "Aarti Singh");
    const booking2 = await createPendingBooking(freeShop.id, "Kabir Nair");
    mockState.shop = freeShop;

    // 1) Confirm from Bookings list succeeds
    const listForm = new FormData();
    listForm.set("intent", "confirmBooking");
    listForm.set("bookingId", booking1.id);
    const listRes = await bookingsListAction({
      request: new Request("http://localhost/app/bookings", {
        method: "POST",
        body: listForm,
      }),
      params: {},
      context: {},
    } as never);
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toMatchObject({ ok: true, toast: "Booking confirmed." });

    // 2) Confirm from Booking detail succeeds
    const detailForm = new FormData();
    detailForm.set("intent", "confirm");
    const detailRes = await bookingDetailAction({
      request: new Request(`http://localhost/app/bookings/${booking2.id}`, {
        method: "POST",
        body: detailForm,
      }),
      params: { id: booking2.id },
      context: {},
    } as never);
    expect(detailRes.status).toBe(200);
    expect(await detailRes.json()).toMatchObject({ ok: true, toast: "Booking confirmed." });

    // 3) Convert to Event remains blocked at limit with 403 + /app/plans
    const convertForm = new FormData();
    convertForm.set("intent", "convert");
    const convertRes = await bookingDetailAction({
      request: new Request(`http://localhost/app/bookings/${booking2.id}`, {
        method: "POST",
        body: convertForm,
      }),
      params: { id: booking2.id },
      context: {},
    } as never);
    expect(convertRes.status).toBe(403);
    expect(await convertRes.json()).toMatchObject({
      ok: false,
      upgradeUrl: "/app/plans",
    });
  });

  it("renders ConfirmModal warning copy and React Router Link to /app/plans cleanly", () => {
    const body = formatEventLimitWarningBody({
      atEventLimit: true,
      activeEvents: 2,
      eventLimit: 2,
      planName: "Free",
    });
    expect(body).toBe(
      "Your Free plan allows 2 active events and you already have 2. You can confirm this booking, but you will not be able to convert it into an event until you upgrade or complete or cancel an existing event.",
    );

    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(ConfirmModal, {
          id: "confirm-booking-modal",
          heading: "Event limit reached",
          body,
          confirmLabel: "Confirm anyway",
          cancelLabel: "Cancel",
          primaryLink: { label: "Upgrade plan", to: "/app/plans" },
          onConfirm: () => {},
        }),
      ),
    );
    expect(html).toContain('heading="Event limit reached"');
    expect(html).toContain(body);
    expect(html).toContain('href="/app/plans"');
    expect(html).toContain("Upgrade plan");
    expect(html).toContain("Confirm anyway");
    expect(html).toContain("Cancel");
  });
});
