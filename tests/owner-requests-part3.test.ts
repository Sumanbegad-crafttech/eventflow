import { Prisma, PrismaClient } from "@prisma/client";
import React from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDashboardData } from "../app/models/dashboard.server";
import { resolveTestDatabaseUrl } from "./globalSetup";

const mockState = vi.hoisted(() => ({
  shop: null as null | {
    id: string;
    shopDomain: string;
    name: string;
    ownerName?: string | null;
    currencyCode: string | null;
    ianaTimezone: string | null;
    metadataSyncedAt: Date | null;
    subscriptionPlanKey: string;
    subscriptionStatus: string;
  },
  db: null as unknown as PrismaClient,
  loaderData: null as unknown,
  routeParams: {} as Record<string, string>,
}));

vi.mock("../app/db.server", () => ({
  get default() {
    return mockState.db;
  },
}));

vi.mock("../app/models/shop.server", () => ({
  requireAuthenticatedShop: async () => ({
    shop: mockState.shop,
    billing: {
      planKey: (mockState.shop?.subscriptionPlanKey as "free" | "growth" | "pro") ?? "free",
      subscriptionStatus: mockState.shop?.subscriptionStatus ?? "FREE",
      subscriptionInterval: null,
      subscriptionTrialEndsAt: null,
      subscriptionCheckedAt: null,
      foundingDiscountApplied: false,
    },
    admin: {},
    redirect: (to: string) => new Response(null, { status: 302, headers: { Location: to } }),
  }),
}));

vi.mock("react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router")>();
  return {
    ...actual,
    Form: ({ children, ...props }: React.ComponentProps<"form">) =>
      React.createElement("form", props, children),
    useLoaderData: () => mockState.loaderData,
    useFetcher: () => ({
      state: "idle",
      data: undefined,
      formData: undefined,
      submit: vi.fn(),
    }),
    useSubmit: () => vi.fn(),
    useNavigate: () => vi.fn(),
    useParams: () => mockState.routeParams,
  };
});

vi.mock("@shopify/app-bridge-react", () => ({
  useAppBridge: () => ({
    toast: { show: vi.fn() },
  }),
}));

import DashboardPage from "../app/routes/app._index";
import PlansPage, { loader as plansLoader } from "../app/routes/app.plans";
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

function wrapRouter(node: React.ReactNode) {
  return React.createElement(MemoryRouter, null, node);
}

describe("Owner Change Requests — Part 3 (Items 8-11)", () => {
  let shopId = "";
  let customerId = "";

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await cleanDatabase();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await cleanDatabase();
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "part3-test.myshopify.com",
        name: "Part 3 Studio",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
        metadataSyncedAt: new Date(),
        subscriptionPlanKey: "free",
        subscriptionStatus: "FREE",
      },
    });
    shopId = shop.id;
    mockState.shop = {
      id: shop.id,
      shopDomain: shop.shopDomain,
      name: shop.name,
      ownerName: null,
      currencyCode: shop.currencyCode,
      ianaTimezone: shop.ianaTimezone,
      metadataSyncedAt: shop.metadataSyncedAt,
      subscriptionPlanKey: shop.subscriptionPlanKey,
      subscriptionStatus: shop.subscriptionStatus,
    };
    const customer = await prisma.customer.create({
      data: { shopId, fullName: "Meera Nair", email: "meera@example.com" },
    });
    customerId = customer.id;
  });

  it("Item 8: computes Activity & Breakdown charts with real data, empty states, and filtered links", async () => {
    const now = new Date("2026-12-10T06:00:00.000Z");

    // Empty state check first
    const emptyDash = await getDashboardData(shopId, "Asia/Kolkata", prisma, now);
    expect(emptyDash.charts.upcomingEventsByWeek.map((w) => w.count)).toEqual([0, 0, 0, 0]);
    expect(emptyDash.charts.bookingPipelineBreakdown.map((b) => b.count)).toEqual([0, 0, 0, 0]);
    expect(emptyDash.charts.taskHealthBreakdown.map((t) => t.count)).toEqual([0, 0, 0]);
    expect(emptyDash.charts.topVendorsByEvents).toEqual([]);

    // Populate events in week 1 (+2d) and week 3 (+16d), plus cancelled (+4d ignored) and >30d (+40d ignored)
    const evWeek1 = await prisma.event.create({
      data: {
        shopId,
        customerId,
        name: "Week 1 Sangeet",
        eventType: "Sangeet",
        eventDate: new Date("2026-12-12T00:00:00.000Z"),
        eventLocation: "Mumbai",
        guestCount: 80,
        sellingAmount: new Prisma.Decimal("50000"),
        estimatedBudget: new Prisma.Decimal("20000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    const evWeek3 = await prisma.event.create({
      data: {
        shopId,
        customerId,
        name: "Week 3 Reception",
        eventType: "Reception",
        eventDate: new Date("2026-12-26T00:00:00.000Z"),
        eventLocation: "Pune",
        guestCount: 150,
        sellingAmount: new Prisma.Decimal("90000"),
        estimatedBudget: new Prisma.Decimal("40000"),
        currencyCode: "INR",
        status: "NEW",
      },
    });
    await prisma.event.create({
      data: {
        shopId,
        customerId,
        name: "Cancelled Event",
        eventType: "Party",
        eventDate: new Date("2026-12-14T00:00:00.000Z"),
        eventLocation: "Goa",
        guestCount: 30,
        sellingAmount: new Prisma.Decimal("15000"),
        estimatedBudget: new Prisma.Decimal("8000"),
        currencyCode: "INR",
        status: "CANCELLED",
      },
    });

    // Booking pipeline: 1 pending, 1 confirmed (unconverted), 1 converted (linked to evWeek1), 1 cancelled
    await prisma.booking.create({
      data: {
        shopId,
        customerId,
        shopifyLineItemId: "line-part3-1",
        customerName: "Pending User",
        customerEmail: "pending@example.com",
        customerPhone: "9000000001",
        eventType: "Birthday",
        eventLocation: "Mumbai",
        packageTitle: "Basic",
        bookingAmount: new Prisma.Decimal("5000"),
        currencyCode: "INR",
        status: "PENDING",
      },
    });
    await prisma.booking.create({
      data: {
        shopId,
        customerId,
        shopifyLineItemId: "line-part3-2",
        customerName: "Confirmed User",
        customerEmail: "confirmed@example.com",
        customerPhone: "9000000002",
        eventType: "Wedding",
        eventLocation: "Mumbai",
        packageTitle: "Gold",
        bookingAmount: new Prisma.Decimal("25000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    const convertedBooking = await prisma.booking.create({
      data: {
        shopId,
        customerId,
        shopifyLineItemId: "line-part3-3",
        customerName: "Converted User",
        customerEmail: "converted@example.com",
        customerPhone: "9000000003",
        eventType: "Sangeet",
        eventLocation: "Mumbai",
        packageTitle: "Platinum",
        bookingAmount: new Prisma.Decimal("50000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    await prisma.event.update({
      where: { id: evWeek1.id },
      data: { bookingId: convertedBooking.id },
    });
    await prisma.booking.create({
      data: {
        shopId,
        customerId,
        shopifyLineItemId: "line-part3-4",
        customerName: "Cancelled User",
        customerEmail: "cancelled@example.com",
        customerPhone: "9000000004",
        eventType: "Party",
        eventLocation: "Mumbai",
        packageTitle: "Basic",
        bookingAmount: new Prisma.Decimal("4000"),
        currencyCode: "INR",
        status: "CANCELLED",
      },
    });

    // Task health: 1 completed, 1 upcoming pending, 1 overdue
    await prisma.task.createMany({
      data: [
        {
          shopId,
          eventId: evWeek1.id,
          title: "Done task",
          status: "COMPLETED",
          priority: "MEDIUM",
          dueDate: new Date("2026-12-08T00:00:00.000Z"),
        },
        {
          shopId,
          eventId: evWeek1.id,
          title: "Pending task",
          status: "TODO",
          priority: "HIGH",
          dueDate: new Date("2026-12-15T00:00:00.000Z"),
        },
        {
          shopId,
          eventId: evWeek3.id,
          title: "Overdue task",
          status: "IN_PROGRESS",
          priority: "HIGH",
          dueDate: new Date("2026-12-05T00:00:00.000Z"),
        },
      ],
    });

    // Vendors: Top vendor assigned to 2 events, second vendor assigned to 1, third unassigned (0 ignored)
    const vTop = await prisma.vendor.create({
      data: {
        shopId,
        vendorName: "Star Decor",
        businessName: "Star Co",
        contactNumber: "9111111111",
        serviceCategory: "DECORATOR",
        charges: new Prisma.Decimal("15000"),
        currencyCode: "INR",
      },
    });
    const vSecond = await prisma.vendor.create({
      data: {
        shopId,
        vendorName: "Lens Studio",
        businessName: "Lens Co",
        contactNumber: "9222222222",
        serviceCategory: "PHOTOGRAPHER",
        charges: new Prisma.Decimal("20000"),
        currencyCode: "INR",
      },
    });
    await prisma.vendor.create({
      data: {
        shopId,
        vendorName: "Unassigned Vendor",
        businessName: "Idle Co",
        contactNumber: "9333333333",
        serviceCategory: "DJ",
        charges: new Prisma.Decimal("8000"),
        currencyCode: "INR",
      },
    });
    await prisma.eventVendor.createMany({
      data: [
        { shopId, eventId: evWeek1.id, vendorId: vTop.id, currencyCode: "INR" },
        { shopId, eventId: evWeek3.id, vendorId: vTop.id, currencyCode: "INR" },
        { shopId, eventId: evWeek1.id, vendorId: vSecond.id, currencyCode: "INR" },
      ],
    });

    const dash = await getDashboardData(shopId, "Asia/Kolkata", prisma, now);
    expect(dash.charts.upcomingEventsByWeek.map((w) => w.count)).toEqual([1, 0, 1, 0]);
    expect(dash.charts.bookingPipelineBreakdown).toEqual([
      expect.objectContaining({ key: "PENDING", count: 1, href: "/app/bookings?status=PENDING" }),
      expect.objectContaining({ key: "CONFIRMED", count: 1, href: "/app/bookings?status=CONFIRMED" }),
      expect.objectContaining({ key: "CONVERTED", count: 1, href: "/app/bookings?status=CONVERTED" }),
      expect.objectContaining({ key: "CANCELLED", count: 1, href: "/app/bookings?status=CANCELLED" }),
    ]);
    expect(dash.charts.taskHealthBreakdown).toEqual([
      expect.objectContaining({ key: "COMPLETED", count: 1, href: "/app/tasks?status=COMPLETED" }),
      expect.objectContaining({ key: "PENDING", count: 1, href: "/app/tasks?status=OPEN" }),
      expect.objectContaining({ key: "OVERDUE", count: 1, href: "/app/tasks?status=OVERDUE" }),
    ]);
    expect(dash.charts.topVendorsByEvents.map((v) => ({ label: v.label, count: v.count }))).toEqual([
      { label: "Star Decor", count: 2 },
      { label: "Lens Studio", count: 1 },
    ]);

    // Verify /app/bookings?status=CONVERTED filter returns only converted booking
    const convertedList = await bookingsListLoader({
      request: new Request("https://app.example/app/bookings?status=CONVERTED"),
      params: {},
      context: {},
    } as never);
    expect(convertedList.bookings).toHaveLength(1);
    expect(convertedList.bookings[0].customerName).toBe("Converted User");

    // Verify Dashboard SSR renders all charts & clickable filtered links without profit
    mockState.loaderData = JSON.parse(
      JSON.stringify({
        shop: mockState.shop,
        ...dash,
      }),
    );
    const html = renderToString(wrapRouter(React.createElement(DashboardPage))).replace(
      /<!--\s*-->/g,
      "",
    );
    expect(html).toContain("Next 30 days");
    expect(html).toContain("Booking pipeline");
    expect(html).toContain("Task health");
    expect(html).toContain("Top vendors by events");
    expect(html).toContain("/app/bookings?status=CONVERTED");
    expect(html).toContain("/app/tasks?status=OVERDUE");
    expect(html).toContain("Star Decor");
  });

  it("Item 9: shows greeting without shop name or descriptive subtitle while keeping chips and buttons", async () => {
    const dash = await getDashboardData(
      shopId,
      "Asia/Kolkata",
      prisma,
      new Date("2026-12-10T04:00:00.000Z"), // 09:30 IST -> Good morning
    );
    mockState.loaderData = JSON.parse(
      JSON.stringify({
        shop: mockState.shop,
        ...dash,
      }),
    );

    const html = renderToString(wrapRouter(React.createElement(DashboardPage))).replace(
      /<!--\s*-->/g,
      "",
    );
    expect(html).toContain(">Good morning</h1>");
    expect(html).not.toContain("Good morning, Part 3 Studio");
    expect(html).not.toContain("in the next 7 days ·");
    expect(html).toContain("Pending Bookings");
    expect(html).toContain("Overdue Tasks");
    expect(html).toContain("Next 7 Days Events");
    expect(html).toContain("Create Event");
    expect(html).toContain("View Bookings");
  });

  it("Item 10: sets Growth ($49/$490) and Pro ($99/$990) prices with 30% founding discount on Plans page", async () => {
    const plansRaw = await plansLoader({
      request: new Request("https://app.example/app/plans"),
      params: {},
      context: {},
    } as never);
    mockState.loaderData = JSON.parse(JSON.stringify(plansRaw));

    const html = renderToString(wrapRouter(React.createElement(PlansPage))).replace(
      /<!--\s*-->/g,
      "",
    );
    expect(html).toContain("$34.30");
    expect(html).toContain("$49");
    expect(html).toContain("$69.30");
    expect(html).toContain("$99");

    // Item 11: benefit-led copy, badges, Founding ribbon, yearly 2 months free, grouped comparison headings
    expect(html).toContain("Most popular");
    expect(html).toContain("Best for growing planners");
    expect(html).toContain("Current plan");
    expect(html).toContain("Yearly · 2 months free");
    expect(html).toContain("14-day free trial, cancel anytime");
    expect(html).toContain("Founding 30% offer");
    expect(html).toContain("Never double-book a vendor");
    expect(html).toContain("Limits");
    expect(html).toContain("Planning and vendors");
    expect(html).toContain("Money and payments");
    expect(html).toContain("Sharing and exports");
    expect(html).toContain("Coming soon");
  });
});
