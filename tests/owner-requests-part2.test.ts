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

import BookingsListPage, {
  action as bookingsListAction,
  loader as bookingsListLoader,
} from "../app/routes/app.bookings._index";
import BookingDetailPage, {
  action as bookingDetailAction,
  loader as bookingDetailLoader,
} from "../app/routes/app.bookings.$id";
import ExpensesPage, { loader as expensesLoader } from "../app/routes/app.expenses";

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

function wrapRouter(node: React.ReactElement) {
  return React.createElement(MemoryRouter, null, node);
}

describe("Owner Change Requests — Part 2 (Items 5-7)", () => {
  let shopId = "";
  let customerId = "";

  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await cleanDatabase();
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "part2-owner.myshopify.com",
        name: "Part 2 Store",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
        metadataSyncedAt: new Date("2026-12-10T00:00:00.000Z"),
        subscriptionPlanKey: "free",
        subscriptionStatus: "FREE",
      },
    });
    shopId = shop.id;
    mockState.shop = {
      id: shop.id,
      shopDomain: shop.shopDomain,
      name: shop.name,
      currencyCode: shop.currencyCode,
      ianaTimezone: shop.ianaTimezone,
      metadataSyncedAt: shop.metadataSyncedAt,
      subscriptionPlanKey: shop.subscriptionPlanKey,
      subscriptionStatus: shop.subscriptionStatus,
    };

    const customer = await prisma.customer.create({
      data: {
        shopId: shop.id,
        fullName: "Kiran Desai",
        email: "kiran@example.com",
        phone: "9876500001",
      },
    });
    customerId = customer.id;
  });

  afterAll(async () => {
    await cleanDatabase();
    await prisma.$disconnect();
  });

  it("Item 5: cancels booking with confirmation modal, allows edit + re-accept without touching ShopifyOrder, and respects active-event limit", async () => {
    const order = await prisma.shopifyOrder.create({
      data: {
        shopId,
        shopifyOrderId: "gid://shopify/Order/9001",
        orderName: "#9001",
        financialStatus: "PAID",
        fulfillmentStatus: "UNFULFILLED",
        totalPrice: new Prisma.Decimal("55000.00"),
        currencyCode: "INR",
      },
    });
    const booking = await prisma.booking.create({
      data: {
        shopId,
        customerId,
        shopifyOrderDbId: order.id,
        shopifyLineItemId: "gid://shopify/LineItem/9001",
        customerName: "Kiran Desai",
        customerEmail: "kiran@example.com",
        customerPhone: "9876500001",
        eventType: "Wedding",
        eventDate: new Date("2027-02-20T00:00:00.000Z"),
        eventLocation: "Surat",
        guestCount: 150,
        packageTitle: "Gold Wedding",
        bookingAmount: new Prisma.Decimal("55000.00"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });

    // Detail renders Cancel confirmation modal copy & buttons
    mockState.routeParams = { id: booking.id };
    const beforeCancelRaw = await bookingDetailLoader({
      request: new Request(`https://app.example/app/bookings/${booking.id}`),
      params: { id: booking.id },
      context: {},
    } as never);
    mockState.loaderData = JSON.parse(JSON.stringify(beforeCancelRaw));
    const beforeHtml = renderToString(wrapRouter(React.createElement(BookingDetailPage)));
    expect(beforeHtml).toContain("Cancel this booking?");
    expect(beforeHtml).toContain("Keep booking");
    expect(beforeHtml).toContain("Yes, cancel booking");

    // Cancel booking via detail action -> ShopifyOrder stays untouched
    const cancelFd = new FormData();
    cancelFd.set("intent", "cancel");
    const cancelRes = await bookingDetailAction({
      request: new Request(`https://app.example/app/bookings/${booking.id}`, {
        method: "POST",
        body: cancelFd,
      }),
      params: { id: booking.id },
      context: {},
    } as never);
    expect(cancelRes.status).toBe(200);
    const cancelledBooking = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(cancelledBooking.status).toBe("CANCELLED");

    const orderAfterCancel = await prisma.shopifyOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(orderAfterCancel.cancelledAt).toBeNull();
    expect(orderAfterCancel.financialStatus).toBe("PAID");
    expect(orderAfterCancel.totalPrice.toFixed(2)).toBe("55000.00");

    // Detail renders "Accept booking" and Edit while cancelled; Bookings list shows only Edit (no "Accept booking")
    const cancelledDetailRaw = await bookingDetailLoader({
      request: new Request(`https://app.example/app/bookings/${booking.id}`),
      params: { id: booking.id },
      context: {},
    } as never);
    mockState.loaderData = JSON.parse(JSON.stringify(cancelledDetailRaw));
    const cancelledHtml = renderToString(wrapRouter(React.createElement(BookingDetailPage)));
    expect(cancelledHtml).toContain("Accept booking");
    expect(cancelledHtml).toContain("Edit");

    const listRaw = await bookingsListLoader({
      request: new Request("https://app.example/app/bookings"),
      params: {},
      context: {},
    } as never);
    mockState.loaderData = JSON.parse(JSON.stringify(listRaw));
    const listHtml = renderToString(wrapRouter(React.createElement(BookingsListPage)));
    expect(listHtml).not.toContain("Accept booking");
    expect(listHtml).toContain("Edit");
    expect(listHtml).toContain("Cancel this booking?");

    // Edit cancelled booking details -> succeeds
    const editFd = new FormData();
    editFd.set("intent", "updateDetails");
    editFd.set("eventDate", "2027-02-25");
    editFd.set("startTime", "18:30");
    editFd.set("eventLocation", "Vadodara Palace");
    editFd.set("guestCount", "220");
    editFd.set("additionalRequirements", "Stage lighting");
    const editRes = await bookingDetailAction({
      request: new Request(`https://app.example/app/bookings/${booking.id}`, {
        method: "POST",
        body: editFd,
      }),
      params: { id: booking.id },
      context: {},
    } as never);
    expect(editRes.status).toBe(200);
    const edited = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(edited.eventLocation).toBe("Vadodara Palace");
    expect(edited.guestCount).toBe(220);

    // Re-accept cancelled booking -> CONFIRMED, ShopifyOrder untouched
    const reacceptFd = new FormData();
    reacceptFd.set("intent", "confirm");
    const reacceptRes = await bookingDetailAction({
      request: new Request(`https://app.example/app/bookings/${booking.id}`, {
        method: "POST",
        body: reacceptFd,
      }),
      params: { id: booking.id },
      context: {},
    } as never);
    expect(reacceptRes.status).toBe(200);
    const reaccepted = await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    expect(reaccepted.status).toBe("CONFIRMED");

    // Cancel via list action and re-accept via list action
    const listCancelFd = new FormData();
    listCancelFd.set("intent", "cancelBooking");
    listCancelFd.set("bookingId", booking.id);
    expect(
      (
        await bookingsListAction({
          request: new Request("https://app.example/app/bookings", {
            method: "POST",
            body: listCancelFd,
          }),
          params: {},
          context: {},
        } as never)
      ).status,
    ).toBe(200);
    const listConfirmFd = new FormData();
    listConfirmFd.set("intent", "confirmBooking");
    listConfirmFd.set("bookingId", booking.id);
    expect(
      (
        await bookingsListAction({
          request: new Request("https://app.example/app/bookings", {
            method: "POST",
            body: listConfirmFd,
          }),
          params: {},
          context: {},
        } as never)
      ).status,
    ).toBe(200);

    const orderAfterReaccept = await prisma.shopifyOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(orderAfterReaccept.cancelledAt).toBeNull();
    expect(orderAfterReaccept.financialStatus).toBe("PAID");

    // Fill Free active event limit (2 active events), then try to convert re-accepted booking -> 403 PLAN_LIMIT_REACHED
    await prisma.event.createMany({
      data: [
        {
          shopId,
          customerId,
          name: "Active 1",
          eventType: "Party",
          eventDate: new Date("2027-01-10T00:00:00.000Z"),
          eventLocation: "A",
          guestCount: 50,
          sellingAmount: new Prisma.Decimal("10000"),
          estimatedBudget: new Prisma.Decimal("5000"),
          currencyCode: "INR",
          status: "NEW",
        },
        {
          shopId,
          customerId,
          name: "Active 2",
          eventType: "Party",
          eventDate: new Date("2027-01-15T00:00:00.000Z"),
          eventLocation: "B",
          guestCount: 60,
          sellingAmount: new Prisma.Decimal("12000"),
          estimatedBudget: new Prisma.Decimal("6000"),
          currencyCode: "INR",
          status: "CONFIRMED",
        },
      ],
    });
    const convertFd = new FormData();
    convertFd.set("intent", "convert");
    const convertRes = await bookingDetailAction({
      request: new Request(`https://app.example/app/bookings/${booking.id}`, {
        method: "POST",
        body: convertFd,
      }),
      params: { id: booking.id },
      context: {},
    } as never);
    expect(convertRes.status).toBe(403);
  });

  it("Item 6: renders Expenses Vendor/Event toggle carousel and preserves all cards when filtering", async () => {
    const ev1 = await prisma.event.create({
      data: {
        shopId,
        customerId,
        name: "Desai Reception",
        eventType: "Reception",
        eventDate: new Date("2027-03-01T00:00:00.000Z"),
        eventLocation: "Ahmedabad",
        guestCount: 100,
        sellingAmount: new Prisma.Decimal("80000"),
        estimatedBudget: new Prisma.Decimal("30000"),
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    const v1 = await prisma.vendor.create({
      data: {
        shopId,
        vendorName: "Lakshmi Florist",
        businessName: "Lakshmi Blooms",
        contactNumber: "9111111111",
        serviceCategory: "FLORIST",
        charges: new Prisma.Decimal("12000"),
        currencyCode: "INR",
      },
    });
    const v2 = await prisma.vendor.create({
      data: {
        shopId,
        vendorName: "Rohan DJ",
        businessName: "Rohan Beats",
        contactNumber: "9222222222",
        serviceCategory: "DJ",
        charges: new Prisma.Decimal("8000"),
        currencyCode: "INR",
      },
    });
    const evV1 = await prisma.eventVendor.create({
      data: { shopId, eventId: ev1.id, vendorId: v1.id, currencyCode: "INR" },
    });
    await prisma.expense.createMany({
      data: [
        {
          shopId,
          eventId: ev1.id,
          eventVendorId: evV1.id,
          title: "Floral arch",
          category: "DECORATION",
          amount: new Prisma.Decimal("7500"),
          currencyCode: "INR",
          expenseDate: new Date("2027-02-25T00:00:00.000Z"),
        },
        {
          shopId,
          eventId: ev1.id,
          title: "Venue power",
          category: "VENUE",
          amount: new Prisma.Decimal("2500"),
          currencyCode: "INR",
          expenseDate: new Date("2027-02-26T00:00:00.000Z"),
        },
      ],
    });

    // Other shop isolation check
    const otherShop = await prisma.shop.create({
      data: {
        shopDomain: "part2-other-isolated.myshopify.com",
        name: "Other Shop",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    const otherCustomer = await prisma.customer.create({
      data: { shopId: otherShop.id, fullName: "Other Buyer" },
    });
    const otherEvent = await prisma.event.create({
      data: {
        shopId: otherShop.id,
        customerId: otherCustomer.id,
        name: "Foreign Event",
        eventType: "Party",
        eventDate: new Date("2027-03-10T00:00:00.000Z"),
        eventLocation: "Delhi",
        guestCount: 20,
        sellingAmount: new Prisma.Decimal("20000"),
        estimatedBudget: new Prisma.Decimal("10000"),
        currencyCode: "INR",
      },
    });
    const otherVendor = await prisma.vendor.create({
      data: {
        shopId: otherShop.id,
        vendorName: "Foreign Vendor",
        businessName: "Foreign Co",
        contactNumber: "9000000000",
        serviceCategory: "DJ",
        charges: new Prisma.Decimal("5000"),
        currencyCode: "INR",
      },
    });
    const otherEvVendor = await prisma.eventVendor.create({
      data: { shopId: otherShop.id, eventId: otherEvent.id, vendorId: otherVendor.id, currencyCode: "INR" },
    });
    await prisma.expense.create({
      data: {
        shopId: otherShop.id,
        eventId: otherEvent.id,
        eventVendorId: otherEvVendor.id,
        title: "Foreign Expense",
        category: "DECORATION",
        amount: new Prisma.Decimal("9999"),
        currencyCode: "INR",
        expenseDate: new Date("2027-02-27T00:00:00.000Z"),
      },
    });

    // Default vendor view with ?vendorId=v1&category=DECORATION: toggle link to Event drops vendorId while keeping category
    const vendorViewData = await expensesLoader({
      request: new Request(`https://app.example/app/expenses?vendorId=${v1.id}&category=DECORATION`),
      params: {},
      context: {},
    } as never);
    expect(vendorViewData.filters.view).toBe("vendor");
    expect(vendorViewData.expenses).toHaveLength(1);
    expect(vendorViewData.filteredTotal).toBe("7500.00");
    expect(vendorViewData.allExpensesTotal).toBe("7500.00");
    expect(vendorViewData.vendorCards.find((c) => c.id === v1.id)?.totalPaid).toBe("7500.00");
    expect(vendorViewData.vendorCards.map((c) => c.vendorName)).not.toContain("Foreign Vendor");
    expect(vendorViewData.vendorCards.map((c) => c.vendorName)).toContain(v2.vendorName);

    mockState.loaderData = JSON.parse(JSON.stringify(vendorViewData));
    const vendorHtml = renderToString(wrapRouter(React.createElement(ExpensesPage))).replace(
      /<!--\s*-->/g,
      "",
    );
    expect(vendorHtml).toContain("View by:");
    expect(vendorHtml).toContain("All vendors");
    expect(vendorHtml).toContain("Lakshmi Florist");
    expect(vendorHtml).toContain("Florist");
    expect(vendorHtml).toContain("/app/expenses?view=event&amp;category=DECORATION\"");
    expect(vendorHtml).not.toContain("Total Paid per Vendor (matching filter)");

    // Event view (?view=event&eventId=ev1): card total equals filtered list sum, toggle link to Vendor clears eventId
    const eventViewData = await expensesLoader({
      request: new Request(`https://app.example/app/expenses?view=event&eventId=${ev1.id}`),
      params: {},
      context: {},
    } as never);
    expect(eventViewData.filters.view).toBe("event");
    expect(eventViewData.expenses).toHaveLength(2);
    expect(eventViewData.filteredTotal).toBe("10000.00");
    expect(eventViewData.eventCards).toHaveLength(1);
    expect(eventViewData.eventCards[0].totalExpenses).toBe(eventViewData.filteredTotal);
    expect(eventViewData.eventCards.map((c) => c.name)).not.toContain("Foreign Event");

    mockState.loaderData = JSON.parse(JSON.stringify(eventViewData));
    const eventHtml = renderToString(wrapRouter(React.createElement(ExpensesPage))).replace(
      /<!--\s*-->/g,
      "",
    );
    expect(eventHtml).toContain("All events");
    expect(eventHtml).toContain("Desai Reception");
    expect(eventHtml).toContain(`/app/expenses?view=event&amp;eventId=${ev1.id}`);
    expect(eventHtml).not.toContain(`vendorId=${v1.id}`);
  });

  it("Item 7: returns up to 3 newest pending bookings in Dashboard pendingBookingsPreview and empty when none", async () => {
    const emptyDash = await getDashboardData(shopId, "Asia/Kolkata", prisma);
    expect(emptyDash.attention.pendingBookingsCount).toBe(0);
    expect(emptyDash.pendingBookingsPreview).toEqual([]);

    await prisma.booking.createMany({
      data: [
        {
          shopId,
          customerId,
          shopifyLineItemId: "li-1",
          customerName: "Pending One",
          customerEmail: "p1@example.com",
          customerPhone: "1",
          eventType: "Wedding",
          eventDate: new Date("2027-03-01T00:00:00.000Z"),
          eventLocation: "Mumbai",
          packageTitle: "Pkg 1",
          bookingAmount: new Prisma.Decimal("10000"),
          currencyCode: "INR",
          status: "PENDING",
          createdAt: new Date("2026-12-01T10:00:00.000Z"),
        },
        {
          shopId,
          customerId,
          shopifyLineItemId: "li-2",
          customerName: "Pending Two",
          customerEmail: "p2@example.com",
          customerPhone: "2",
          eventType: "Birthday",
          eventDate: new Date("2027-03-02T00:00:00.000Z"),
          eventLocation: "Delhi",
          packageTitle: "Pkg 2",
          bookingAmount: new Prisma.Decimal("10000"),
          currencyCode: "INR",
          status: "PENDING",
          createdAt: new Date("2026-12-02T10:00:00.000Z"),
        },
        {
          shopId,
          customerId,
          shopifyLineItemId: "li-3",
          customerName: "Pending Three",
          customerEmail: "p3@example.com",
          customerPhone: "3",
          eventType: "Sangeet",
          eventDate: new Date("2027-03-03T00:00:00.000Z"),
          eventLocation: "Pune",
          packageTitle: "Pkg 3",
          bookingAmount: new Prisma.Decimal("10000"),
          currencyCode: "INR",
          status: "PENDING",
          createdAt: new Date("2026-12-03T10:00:00.000Z"),
        },
        {
          shopId,
          customerId,
          shopifyLineItemId: "li-4",
          customerName: "Pending Four",
          customerEmail: "p4@example.com",
          customerPhone: "4",
          eventType: "Engagement",
          eventDate: new Date("2027-03-04T00:00:00.000Z"),
          eventLocation: "Jaipur",
          packageTitle: "Pkg 4",
          bookingAmount: new Prisma.Decimal("10000"),
          currencyCode: "INR",
          status: "PENDING",
          createdAt: new Date("2026-12-04T10:00:00.000Z"),
        },
        {
          shopId,
          customerId,
          shopifyLineItemId: "li-5",
          customerName: "Confirmed Five",
          customerEmail: "c5@example.com",
          customerPhone: "5",
          eventType: "Reception",
          eventDate: new Date("2027-03-05T00:00:00.000Z"),
          eventLocation: "Goa",
          packageTitle: "Pkg 5",
          bookingAmount: new Prisma.Decimal("10000"),
          currencyCode: "INR",
          status: "CONFIRMED",
          createdAt: new Date("2026-12-05T10:00:00.000Z"),
        },
      ],
    });

    const dash = await getDashboardData(shopId, "Asia/Kolkata", prisma);
    expect(dash.attention.pendingBookingsCount).toBe(4);
    expect(dash.pendingBookingsPreview.map((b) => b.customerName)).toEqual([
      "Pending Four",
      "Pending Three",
      "Pending Two",
    ]);
  });
});
