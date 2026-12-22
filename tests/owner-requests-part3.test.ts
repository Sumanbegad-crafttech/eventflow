import { Prisma, PrismaClient } from "@prisma/client";
import React from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getBookingMonthlyHistory,
  getDashboardData,
} from "../app/models/dashboard.server";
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
import { loader as bookingsHistoryLoader } from "../app/routes/app.bookings-history";
import PlansPage, { loader as plansLoader } from "../app/routes/app.plans";
import { loader as bookingsListLoader } from "../app/routes/app.bookings._index";
import { loader as tasksLoader } from "../app/routes/app.tasks";
import { loader as vendorsLoader } from "../app/routes/app.vendors";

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
    prisma.shopBillingHistory.deleteMany(),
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
      expect.objectContaining({ key: "PENDING", count: 1, href: "/app/tasks?status=PENDING" }),
      expect.objectContaining({
        key: "OVERDUE",
        count: 1,
        href: "/app/tasks?status=OVERDUE",
        emphasize: true,
      }),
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

    // Verify Dashboard SSR renders 2x2 grid + closed More charts + clickable filtered links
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
    expect(html).toContain("ef-chart-grid--2x2");
    expect(html).toContain("Booking pipeline");
    expect(html).toContain("Task health");
    expect(html).toContain("Top 2 vendors by events");
    expect(html).toContain("Bookings per Month");
    expect(html).toContain("View history");
    // Bookings per Month sits directly after Task health (row 2 col 1 = directly below Booking pipeline) and before Top vendors
    expect(html.indexOf("Booking pipeline")).toBeLessThan(html.indexOf("Task health"));
    expect(html.indexOf("Task health")).toBeLessThan(html.indexOf("Bookings per Month"));
    expect(html.indexOf("Bookings per Month")).toBeLessThan(html.indexOf("Top 2 vendors by events"));
    expect(html).toContain('<details class="ef-more-charts">');
    expect(html).not.toContain('<details class="ef-more-charts" open');
    expect(html).toContain("Next 30 days");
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

    expect(plansRaw.trialEligible).toBe(true);
    expect(plansRaw.discountEligible).toBe(true);

    const html = renderToString(wrapRouter(React.createElement(PlansPage))).replace(
      /<!--\s*-->/g,
      "",
    );
    expect(html).toContain("$34.30");
    expect(html).toContain("$49");
    expect(html).toContain("$69.30");
    expect(html).toContain("$99");

    // Item 11: benefit-led copy, badges, Founding ribbon, plain Yearly toggle, grouped comparison headings
    expect(html).toContain("Most popular");
    expect(html).toContain("Best for growing planners");
    expect(html).toContain("Current plan");
    expect(html).not.toContain("2 months free");
    expect(html).not.toContain("months free");
    expect(html).toContain("7-day free trial, cancel anytime");
    expect(html).not.toContain("30-day yearly");
    expect(html).not.toContain("7-day monthly");
    expect(html).toContain("Founding 30% offer");
    expect(html).toContain(
      "Founding offer: 30% off on your first order. First 50 merchants.",
    );
    expect(html).not.toContain("first month");
    expect(html).not.toContain("first year");
    expect(html).not.toContain("12 months");
    expect(html).not.toContain("first 12 mos");
    expect(html).toContain("Never double-book a vendor");
    expect(html).toContain("Current plan: Free");
    expect(html).toContain("Limits");
    expect(html).toContain("Included in all plans");
    expect(html).toContain("Growth adds");
    expect(html).toContain("Pro adds");
    expect(html).toContain("Coming soon");
    expect(html).not.toContain("Planning and vendors");
    expect(html).not.toContain("Money and payments");
    expect(html).not.toContain("Sharing and exports");

    // Verify order of comparison ladder groups on Plans page
    expect(html.indexOf("Limits")).toBeLessThan(html.indexOf("Included in all plans"));
    expect(html.indexOf("Included in all plans")).toBeLessThan(html.indexOf("Growth adds"));
    expect(html.indexOf("Growth adds")).toBeLessThan(html.indexOf("Pro adds"));
    expect(html.indexOf("Pro adds")).toBeLessThan(html.indexOf("Coming soon"));

    // Over-limit single short notice line renders when activeEvents exceeds Free limit (2)
    for (let i = 1; i <= 3; i++) {
      await prisma.event.create({
        data: {
          shopId,
          customerId,
          name: `Overlimit Event ${i}`,
          eventType: "Wedding",
          eventDate: new Date("2027-05-01T00:00:00Z"),
          eventLocation: "Jaipur",
          guestCount: 50,
          sellingAmount: new Prisma.Decimal("1000"),
          estimatedBudget: new Prisma.Decimal("500"),
          currencyCode: "INR",
          status: "CONFIRMED",
        },
      });
    }
    const overLimitRaw = await plansLoader({
      request: new Request("https://app.example/app/plans"),
      params: {},
      context: {},
    } as never);
    mockState.loaderData = JSON.parse(JSON.stringify(overLimitRaw));
    const overLimitHtml = renderToString(wrapRouter(React.createElement(PlansPage))).replace(
      /<!--\s*-->/g,
      "",
    );
    expect(overLimitHtml).toContain(
      "Over limit: existing events stay editable, new ones are blocked.",
    );
    expect(overLimitHtml).toContain("3 / 2");

    // Part B: once first paid subscription has activated, Plans page shows normal price, no ribbon, and Free trial already used
    await prisma.shopBillingHistory.create({
      data: {
        shopDomain: "part3-test.myshopify.com",
        firstTrialStartedAt: new Date(),
        foundingDiscountGrantedAt: new Date(),
        firstPaidPlanKey: "growth",
        interval: "EVERY_30_DAYS",
        isTest: true,
      },
    });
    const usedPlansRaw = await plansLoader({
      request: new Request("https://app.example/app/plans"),
      params: {},
      context: {},
    } as never);
    expect(usedPlansRaw.trialEligible).toBe(false);
    expect(usedPlansRaw.discountEligible).toBe(false);
    mockState.loaderData = JSON.parse(JSON.stringify(usedPlansRaw));
    const usedHtml = renderToString(wrapRouter(React.createElement(PlansPage))).replace(
      /<!--\s*-->/g,
      "",
    );
    expect(usedHtml).toContain("Free trial already used");
    expect(usedHtml).not.toContain("Founding 30% offer");
    expect(usedHtml).not.toContain("$34.30");
    expect(usedHtml).not.toContain("$69.30");
    expect(usedHtml).toContain("$49");
    expect(usedHtml).toContain("$99");
  });

  it("Activity & Breakdown cleanup: verifies parity with list filters, shop-tz boundaries, cancelled exclusion, distinct vendor counts, and shop isolation", async () => {
    // now = 2026-12-01T00:15:00Z -> in Asia/Kolkata (UTC+05:30) this is 2026-12-01 05:45 IST (month = Dec 2026!)
    // whereas in America/Los_Angeles (UTC-08:00) it would still be Nov 2026!
    const now = new Date("2026-12-01T00:15:00.000Z");

    const otherShop = await prisma.shop.create({
      data: {
        shopDomain: "part3-isolated-other.myshopify.com",
        name: "Other Isolated Shop",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    const otherCust = await prisma.customer.create({
      data: { shopId: otherShop.id, fullName: "Foreign Customer" },
    });
    const otherEvent = await prisma.event.create({
      data: {
        shopId: otherShop.id,
        customerId: otherCust.id,
        name: "Foreign Gala",
        eventType: "Wedding",
        eventDate: new Date("2026-12-20T00:00:00.000Z"),
        eventLocation: "Delhi",
        guestCount: 90,
        sellingAmount: new Prisma.Decimal("50000"),
        estimatedBudget: new Prisma.Decimal("20000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    const otherVendor = await prisma.vendor.create({
      data: {
        shopId: otherShop.id,
        vendorName: "Foreign Florals",
        businessName: "Foreign Co",
        contactNumber: "9000000000",
        serviceCategory: "FLORIST",
        charges: new Prisma.Decimal("9000"),
        currencyCode: "INR",
      },
    });
    await prisma.eventVendor.create({
      data: { shopId: otherShop.id, eventId: otherEvent.id, vendorId: otherVendor.id, currencyCode: "INR" },
    });
    await prisma.booking.create({
      data: {
        shopId: otherShop.id,
        customerId: otherCust.id,
        shopifyLineItemId: "li-foreign-1",
        customerName: "Foreign Buyer",
        customerEmail: "foreign@example.com",
        customerPhone: "9000000000",
        eventType: "Party",
        eventLocation: "Delhi",
        packageTitle: "Basic",
        bookingAmount: new Prisma.Decimal("10000"),
        currencyCode: "INR",
        status: "PENDING",
        createdAt: new Date("2026-11-30T19:00:00.000Z"),
      },
    });

    // Own shop bookings spanning Nov/Dec IST boundary (2026-11-30T18:30Z = Dec 1 00:00 IST)
    await prisma.booking.create({
      data: {
        shopId,
        customerId,
        shopifyLineItemId: "li-nov-ist",
        customerName: "Nov IST Buyer",
        customerEmail: "nov@example.com",
        customerPhone: "9111111110",
        eventType: "Birthday",
        eventLocation: "Pune",
        packageTitle: "Silver",
        bookingAmount: new Prisma.Decimal("10000"),
        currencyCode: "INR",
        status: "PENDING",
        createdAt: new Date("2026-11-30T18:15:00.000Z"), // Nov 30 23:45 IST -> Nov 2026
      },
    });
    const decConfirmedUnconverted = await prisma.booking.create({
      data: {
        shopId,
        customerId,
        shopifyLineItemId: "li-dec-conf",
        customerName: "Dec Confirmed Unconverted",
        customerEmail: "decconf@example.com",
        customerPhone: "9111111111",
        eventType: "Wedding",
        eventLocation: "Mumbai",
        packageTitle: "Gold",
        bookingAmount: new Prisma.Decimal("20000"),
        currencyCode: "INR",
        status: "CONFIRMED",
        createdAt: new Date("2026-11-30T18:45:00.000Z"), // Dec 1 00:15 IST -> Dec 2026
      },
    });
    const decConverted = await prisma.booking.create({
      data: {
        shopId,
        customerId,
        shopifyLineItemId: "li-dec-conv",
        customerName: "Dec Converted Buyer",
        customerEmail: "decconv@example.com",
        customerPhone: "9111111112",
        eventType: "Reception",
        eventLocation: "Mumbai",
        packageTitle: "Platinum",
        bookingAmount: new Prisma.Decimal("40000"),
        currencyCode: "INR",
        status: "CONFIRMED",
        createdAt: new Date("2026-11-30T20:00:00.000Z"), // Dec 1 01:30 IST -> Dec 2026
      },
    });

    const activeEvent = await prisma.event.create({
      data: {
        shopId,
        customerId,
        bookingId: decConverted.id,
        name: "Active Celebration",
        eventType: "Reception",
        eventDate: new Date("2026-12-20T00:00:00.000Z"),
        eventLocation: "Mumbai",
        guestCount: 120,
        sellingAmount: new Prisma.Decimal("40000"),
        estimatedBudget: new Prisma.Decimal("20000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    const cancelledEvent = await prisma.event.create({
      data: {
        shopId,
        customerId,
        name: "Cancelled Celebration",
        eventType: "Party",
        eventDate: new Date("2026-12-18T00:00:00.000Z"),
        eventLocation: "Goa",
        guestCount: 40,
        sellingAmount: new Prisma.Decimal("15000"),
        estimatedBudget: new Prisma.Decimal("5000"),
        currencyCode: "INR",
        status: "CANCELLED",
      },
    });

    // Tasks: 1 no-due-date pending, 1 completed, 1 task on CANCELLED event (must be excluded!), 0 overdue
    await prisma.task.createMany({
      data: [
        {
          shopId,
          eventId: activeEvent.id,
          title: "Unscheduled Pending Task",
          dueDate: null,
          priority: "MEDIUM",
          status: "TODO",
        },
        {
          shopId,
          eventId: activeEvent.id,
          title: "Completed Active Task",
          dueDate: new Date("2026-11-28T00:00:00.000Z"),
          priority: "LOW",
          status: "COMPLETED",
        },
        {
          shopId,
          eventId: cancelledEvent.id,
          title: "Cancelled Event Overdue Task",
          dueDate: new Date("2026-11-20T00:00:00.000Z"),
          priority: "HIGH",
          status: "TODO",
        },
      ],
    });

    // Vendors: Zeta on 1 active + 1 cancelled (counts 1), Alpha on 1 active (tie -> Alpha before Zeta!)
    const vZeta = await prisma.vendor.create({
      data: {
        shopId,
        vendorName: "Zeta Catering",
        businessName: "Zeta Co",
        contactNumber: "9444444441",
        serviceCategory: "CATERER",
        charges: new Prisma.Decimal("25000"),
        currencyCode: "INR",
      },
    });
    const vAlpha = await prisma.vendor.create({
      data: {
        shopId,
        vendorName: "Alpha Beats",
        businessName: "Alpha Co",
        contactNumber: "9444444442",
        serviceCategory: "DJ",
        charges: new Prisma.Decimal("15000"),
        currencyCode: "INR",
      },
    });
    await prisma.eventVendor.createMany({
      data: [
        { shopId, eventId: activeEvent.id, vendorId: vZeta.id, currencyCode: "INR" },
        { shopId, eventId: cancelledEvent.id, vendorId: vZeta.id, currencyCode: "INR" },
        { shopId, eventId: activeEvent.id, vendorId: vAlpha.id, currencyCode: "INR" },
      ],
    });

    const dash = await getDashboardData(shopId, "Asia/Kolkata", prisma, now);

    // A) Booking pipeline matches shop total & Bookings list status filters
    const pipelineCounts = Object.fromEntries(
      dash.charts.bookingPipelineBreakdown.map((b) => [b.key, b.count]),
    );
    expect(pipelineCounts).toEqual({ PENDING: 1, CONFIRMED: 1, CONVERTED: 1, CANCELLED: 0 });
    expect(
      dash.charts.bookingPipelineBreakdown.reduce((s, b) => s + b.count, 0),
    ).toBe(dash.stats.totalBookings);

    const confirmedBookingsRes = await bookingsListLoader({
      request: new Request("https://app.example/app/bookings?status=CONFIRMED"),
      params: {},
      context: {},
    } as never);
    expect(confirmedBookingsRes.bookings.map((b) => b.id)).toEqual([decConfirmedUnconverted.id]);

    const convertedBookingsRes = await bookingsListLoader({
      request: new Request("https://app.example/app/bookings?status=CONVERTED"),
      params: {},
      context: {},
    } as never);
    expect(convertedBookingsRes.bookings.map((b) => b.id)).toEqual([decConverted.id]);

    // B) Task health excludes cancelled-event task, counts null dueDate as Pending, overdue=0 not emphasized
    expect(dash.charts.taskHealthBreakdown).toEqual([
      expect.objectContaining({ key: "COMPLETED", count: 1, href: "/app/tasks?status=COMPLETED" }),
      expect.objectContaining({ key: "PENDING", count: 1, href: "/app/tasks?status=PENDING" }),
      expect.objectContaining({
        key: "OVERDUE",
        count: 0,
        href: "/app/tasks?status=OVERDUE",
        emphasize: false,
      }),
    ]);

    const tasksPendingRes = await tasksLoader({
      request: new Request("https://app.example/app/tasks?status=PENDING"),
      params: {},
      context: {},
    } as never);
    expect(tasksPendingRes.tasks.map((t) => t.title)).toEqual(["Unscheduled Pending Task"]);

    const tasksOverdueRes = await tasksLoader({
      request: new Request("https://app.example/app/tasks?status=OVERDUE"),
      params: {},
      context: {},
    } as never);
    expect(tasksOverdueRes.tasks).toHaveLength(0);

    // C) Top vendors excludes cancelled event & Foreign vendor, sorts ties alphabetically, links to ?q=
    expect(dash.charts.topVendorsByEvents.map((v) => ({ label: v.label, count: v.count, href: v.href }))).toEqual([
      { label: "Alpha Beats", count: 1, href: "/app/vendors?q=Alpha%20Beats" },
      { label: "Zeta Catering", count: 1, href: "/app/vendors?q=Zeta%20Catering" },
    ]);
    const filteredVendorsRes = await vendorsLoader({
      request: new Request(`https://app.example${dash.charts.topVendorsByEvents[0].href}`),
      params: {},
      context: {},
    } as never);
    expect(filteredVendorsRes.vendors.map((v) => v.vendorName)).toEqual(["Alpha Beats"]);

    // D) Bookings per Month uses Asia/Kolkata boundaries, shows year on 1st label, highlights current month, no links
    expect(dash.charts.bookingsByMonth).toHaveLength(6);
    expect(dash.charts.bookingsByMonth[0].label).toBe("Jul 2026");
    expect(dash.charts.bookingsByMonth[4]).toMatchObject({
      key: "2026-11",
      label: "Nov",
      count: 1,
      isCurrent: false,
    });
    expect(dash.charts.bookingsByMonth[5]).toMatchObject({
      key: "2026-12",
      label: "Dec",
      count: 2,
      isCurrent: true,
      tooltip: "Dec 2026: 2 bookings",
    });
    expect(dash.charts.bookingsByMonth.reduce((s, m) => s + m.count, 0)).toBe(3);

    // Verify no profit or money fields live inside these four cards
    const fourCardsJson = JSON.stringify({
      bookingPipeline: dash.charts.bookingPipelineBreakdown,
      taskHealth: dash.charts.taskHealthBreakdown,
      topVendors: dash.charts.topVendorsByEvents,
      bookingsByMonth: dash.charts.bookingsByMonth,
    });
    expect(fourCardsJson).not.toMatch(/profit|revenue|amount|sellingAmount|margin/i);
  });

  it("Bookings per Month popup history: aggregates up to 24 months in shop tz, handles busiest ties, shop isolation, and empty state", async () => {
    const now = new Date("2026-12-18T06:00:00.000Z");

    // Empty state check first + lazy /app/bookings-history route
    const emptyHistory = await getBookingMonthlyHistory(shopId, "Asia/Kolkata", prisma, now);
    expect(emptyHistory).toEqual({
      months: [],
      totalBookings: 0,
      busiestCount: 0,
      busiestMonths: [],
      topMonths: [],
    });
    const emptyRouteResp = (await bookingsHistoryLoader({
      request: new Request("https://app.example/app/bookings-history"),
      params: {},
      context: {},
    } as never)) as Response;
    expect(emptyRouteResp.status).toBe(200);
    expect(await emptyRouteResp.json()).toEqual({
      months: [],
      totalBookings: 0,
      busiestCount: 0,
      busiestMonths: [],
      topMonths: [],
    });

    // Seed bookings across multiple months + 24-month cap + shop tz boundary + otherShop isolation
    let seq = 0;
    const makeBooking = async (
      targetShopId: string,
      targetCustomerId: string,
      createdAtIso: string,
    ) => {
      seq += 1;
      return prisma.booking.create({
        data: {
          shopId: targetShopId,
          customerId: targetCustomerId,
          shopifyLineItemId: `gid://shopify/LineItem/hist-${seq}`,
          customerName: "History Client",
          customerEmail: "",
          customerPhone: "",
          eventLocation: "Mumbai",
          eventType: "Wedding",
          packageTitle: "Gold",
          bookingAmount: new Prisma.Decimal("25000"),
          currencyCode: "INR",
          status: "PENDING",
          createdAt: new Date(createdAtIso),
        },
      });
    };

    // 25 months before Dec 2026 -> Nov 2024 & Dec 2024 MUST be excluded by 24-month window [Jan 2025..Dec 2026]
    await makeBooking(shopId, customerId, "2024-12-15T10:00:00.000Z");
    // 2025-01 inside 24-month window (count 2 -> ties at busiest!)
    await makeBooking(shopId, customerId, "2025-01-10T10:00:00.000Z");
    await makeBooking(shopId, customerId, "2025-01-20T10:00:00.000Z");
    // 2025-06 (count 1)
    await makeBooking(shopId, customerId, "2025-06-12T10:00:00.000Z");
    // 2026-09 (count 1 -> tied with 2025-06 and 2026-11 at rank #3!)
    await makeBooking(shopId, customerId, "2026-09-05T10:00:00.000Z");
    // Shop timezone boundary: 2026-11-30T19:00:00Z = Dec 1 00:30 in Asia/Kolkata, Nov 30 11:00 in America/Los_Angeles!
    await makeBooking(shopId, customerId, "2026-11-30T19:00:00.000Z");
    // Regular Dec 2026 (so Dec 2026 has 2 in Asia/Kolkata -> ties with Jan 2025!)
    await makeBooking(shopId, customerId, "2026-12-10T08:00:00.000Z");
    // Regular Nov 2026 (so Nov 2026 has 1 in Asia/Kolkata, or 2 in Los_Angeles)
    await makeBooking(shopId, customerId, "2026-11-15T08:00:00.000Z");

    // Other shop noise (must never leak)
    const otherShop = await prisma.shop.create({
      data: {
        shopDomain: "part3-hist-other.myshopify.com",
        name: "Other Shop",
        currencyCode: "USD",
        ianaTimezone: "America/Los_Angeles",
      },
    });
    const otherCustomer = await prisma.customer.create({
      data: { shopId: otherShop.id, fullName: "Other" },
    });
    await makeBooking(otherShop.id, otherCustomer.id, "2026-08-15T10:00:00.000Z");
    await makeBooking(otherShop.id, otherCustomer.id, "2026-08-16T10:00:00.000Z");
    await makeBooking(otherShop.id, otherCustomer.id, "2026-08-17T10:00:00.000Z");

    const istHistory = await getBookingMonthlyHistory(shopId, "Asia/Kolkata", prisma, now);
    // Oldest to newest, non-zero only, 2024-12 excluded
    expect(istHistory.months).toEqual([
      { key: "2025-01", label: "Jan 2025", count: 2 },
      { key: "2025-06", label: "Jun 2025", count: 1 },
      { key: "2026-09", label: "Sep 2026", count: 1 },
      { key: "2026-11", label: "Nov 2026", count: 1 },
      { key: "2026-12", label: "Dec 2026", count: 2 },
    ]);
    expect(istHistory.totalBookings).toBe(7);
    expect(istHistory.busiestCount).toBe(2);
    // Busiest tie: Jan 2025 & Dec 2026 both at 2
    expect(istHistory.busiestMonths.map((m) => m.label)).toEqual(["Jan 2025", "Dec 2026"]);
    // Top 3 threshold is count=1 -> includes ALL 3 months tied at count=1 (#3)!
    expect(istHistory.topMonths.map((m) => ({ label: m.label, count: m.count, rank: m.rank }))).toEqual([
      { label: "Dec 2026", count: 2, rank: 1 },
      { label: "Jan 2025", count: 2, rank: 1 },
      { label: "Nov 2026", count: 1, rank: 3 },
      { label: "Sep 2026", count: 1, rank: 3 },
      { label: "Jun 2025", count: 1, rank: 3 },
    ]);

    // Shop timezone check: same bookings evaluated in America/Los_Angeles shift Nov 30 19:00Z into Nov 2026!
    const laHistory = await getBookingMonthlyHistory(
      shopId,
      "America/Los_Angeles",
      prisma,
      now,
    );
    expect(laHistory.months).toEqual([
      { key: "2025-01", label: "Jan 2025", count: 2 },
      { key: "2025-06", label: "Jun 2025", count: 1 },
      { key: "2026-09", label: "Sep 2026", count: 1 },
      { key: "2026-11", label: "Nov 2026", count: 2 },
      { key: "2026-12", label: "Dec 2026", count: 1 },
    ]);
    expect(laHistory.busiestMonths.map((m) => m.label)).toEqual(["Jan 2025", "Nov 2026"]);

    // Shop isolation & no money/profit in JSON
    expect(JSON.stringify(istHistory)).not.toContain("2026-08");
    expect(JSON.stringify(istHistory)).not.toMatch(/profit|revenue|amount|sellingAmount|margin/i);
  });
});
