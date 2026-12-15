import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  calculateDashboardProfitSummary,
  calculateDashboardPublicFinanceSummary,
  calculateEventMetrics,
  calculateEventProfitMetrics,
  mapVendorCategoryToExpenseCategory,
  shouldRevealProfit,
} from "../app/lib/finance.server";
import {
  createEventSchema,
  parseFormWithSchema,
  parseUpdateEventWithSavedBudget,
} from "../app/lib/validation.server";
import { convertBookingToEvent, transitionBookingStatus } from "../app/models/booking.server";
import {
  assignVendorToEvent,
  createEvent,
  removeVendorFromEventWithSummary,
} from "../app/models/event.server";
import { createExpense, updateExpense } from "../app/models/expense.server";
import { createVendor } from "../app/models/vendor.server";
import {
  normalizeWebhookOrderPayload,
  processNormalizedOrder,
  type WebhookOrderPayload,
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

import { loader as eventDetailLoader } from "../app/routes/app.events.$id._index";
import { loader as eventsListLoader } from "../app/routes/app.events._index";

const testDbUrl = resolveTestDatabaseUrl();

const prisma = new PrismaClient({
  datasources: {
    db: { url: testDbUrl },
  },
});
mockState.db = prisma;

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

describe("Phase 8 Shared Finance Definitions, Tax Flow, Budget Rule & ?profit=1 Visibility", () => {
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

  it("matches all three worked examples exactly using Decimal arithmetic", () => {
    const assignments = [
      { id: "ev-1", agreedCharge: "15000.00", vendorCharges: "18000.00" },
      { id: "ev-2", agreedCharge: "20000.00", vendorCharges: "20000.00" },
    ];
    const expenses = [{ amount: "12000.00", eventVendorId: "ev-1" }];

    // Example (1): Selling 75,000, budget 0, vendors 15,000 & 20,000, 12,000 expense on vendor 1
    const ex1Pub = calculateEventMetrics({
      sellingAmount: "75000.00",
      taxAmount: "0.00",
      estimatedBudget: "0.00",
      assignments,
      expenses,
    });
    expect(ex1Pub.revenue).toBe("75000.00");
    expect(ex1Pub.committedVendorCost).toBe("35000.00");
    expect(ex1Pub.effectiveBudget).toBe("35000.00");
    expect(ex1Pub.budgetSourceLabel).toBe("Budget: from vendors");
    expect(ex1Pub.paidSoFar).toBe("12000.00");
    expect(ex1Pub.pendingVendorPayments).toBe("23000.00");
    expect("profitSoFar" in ex1Pub).toBe(false);
    expect("projectedProfit" in ex1Pub).toBe(false);

    const ex1Prof = calculateEventProfitMetrics(ex1Pub, "CONFIRMED");
    expect(ex1Prof.profitSoFar).toBe("63000.00");
    expect(ex1Prof.projectedProfit).toBe("40000.00");
    expect(ex1Prof.profitLabel).toBe("Profit so far (provisional)");
    expect(ex1Prof.profitMarginPct).toBe("84.0");
    expect(ex1Prof.projectedMarginPct).toBe("53.3");

    // Example (2): Same but manual estimated budget 50,000
    const ex2Pub = calculateEventMetrics({
      sellingAmount: "75000.00",
      taxAmount: "0.00",
      estimatedBudget: "50000.00",
      assignments,
      expenses,
    });
    expect(ex2Pub.effectiveBudget).toBe("50000.00");
    expect(ex2Pub.budgetSourceLabel).toBe("Budget: manual");
    const ex2Prof = calculateEventProfitMetrics(ex2Pub, "CONFIRMED");
    expect(ex2Prof.profitSoFar).toBe("63000.00");
    expect(ex2Prof.projectedProfit).toBe("25000.00");

    // Example (3): Tax 5,000 reduces Revenue to 70,000 and every profit by 5,000
    const ex3PubZero = calculateEventMetrics({
      sellingAmount: "75000.00",
      taxAmount: "5000.00",
      estimatedBudget: "0.00",
      assignments,
      expenses,
    });
    expect(ex3PubZero.hasTax).toBe(true);
    expect(ex3PubZero.revenue).toBe("70000.00");
    const ex3ProfZero = calculateEventProfitMetrics(ex3PubZero, "CONFIRMED");
    expect(ex3ProfZero.profitSoFar).toBe("58000.00");
    expect(ex3ProfZero.projectedProfit).toBe("35000.00");

    const ex3PubManual = calculateEventMetrics({
      sellingAmount: "75000.00",
      taxAmount: "5000.00",
      estimatedBudget: "50000.00",
      assignments,
      expenses,
    });
    const ex3ProfManual = calculateEventProfitMetrics(ex3PubManual, "COMPLETED");
    expect(ex3ProfManual.profitSoFar).toBe("58000.00");
    expect(ex3ProfManual.projectedProfit).toBe("20000.00");
    expect(ex3ProfManual.profitLabel).toBe("Final profit");
  });

  it("handles edge cases: no vendors, null agreedCharge, zero revenue, negative profit, overpaid vendor, cancelled events", () => {
    const zeroRev = calculateEventMetrics({
      sellingAmount: "5000.00",
      taxAmount: "5000.00",
      estimatedBudget: "1000.00",
      assignments: [],
      expenses: [],
    });
    expect(zeroRev.revenue).toBe("0.00");
    expect(zeroRev.committedVendorCost).toBe("0.00");
    expect(zeroRev.pendingVendorPayments).toBe("0.00");
    const zeroRevProf = calculateEventProfitMetrics(zeroRev, "NEW");
    expect(zeroRevProf.profitMarginPct).toBeNull();
    expect(zeroRevProf.projectedMarginPct).toBeNull();

    const mixed = calculateEventMetrics({
      sellingAmount: "20000.00",
      taxAmount: "0.00",
      estimatedBudget: "0.00",
      assignments: [
        { id: "ev-a", agreedCharge: null, vendorCharges: "10000.00" },
        { id: "ev-b", agreedCharge: "15000.00", vendorCharges: "12000.00" },
      ],
      expenses: [
        { amount: "12000.00", eventVendorId: "ev-a" },
        { amount: "10000.00", eventVendorId: null },
      ],
    });
    expect(mixed.committedVendorCost).toBe("25000.00");
    expect(mixed.paidSoFar).toBe("22000.00");
    expect(mixed.vendorBreakdowns[0].pendingAmount).toBe("0.00");
    expect(mixed.vendorBreakdowns[0].isFullyPaid).toBe(true);
    expect(mixed.vendorBreakdowns[1].pendingAmount).toBe("15000.00");
    expect(mixed.pendingVendorPayments).toBe("15000.00");
    expect(mixed.isOverBudget).toBe(false);

    const negProf = calculateEventProfitMetrics(mixed, "IN_PROGRESS");
    expect(negProf.profitSoFar).toBe("-2000.00");
    expect(negProf.projectedProfit).toBe("-17000.00");
    expect(negProf.isNegativeProfit).toBe(true);
    expect(negProf.isNegativeProjectedProfit).toBe(true);
    expect(negProf.isAtRisk).toBe(true);

    const dashEvents = [
      {
        id: "e1",
        name: "Active Gala",
        status: "CONFIRMED",
        sellingAmount: "100000.00",
        taxAmount: "10000.00",
        estimatedBudget: "0.00",
        assignments: [
          { id: "a1", vendorId: "v1", agreedCharge: "40000.00", vendorCharges: "40000.00" },
        ],
        expenses: [{ amount: "10000.00", eventVendorId: "a1" }],
      },
      {
        id: "e2",
        name: "Cancelled Gala",
        status: "CANCELLED",
        sellingAmount: "999999.00",
        taxAmount: "0.00",
        estimatedBudget: "1000.00",
        assignments: [
          { id: "a2", vendorId: "v2", agreedCharge: "50000.00", vendorCharges: "50000.00" },
        ],
        expenses: [{ amount: "5000.00", eventVendorId: "a2" }],
      },
    ];
    const dashPublic = calculateDashboardPublicFinanceSummary(dashEvents);
    expect(dashPublic.totalRevenue).toBe("90000.00");
    expect(dashPublic.totalExpensesPaid).toBe("10000.00");
    expect(dashPublic.pendingVendorPayments).toBe("30000.00");
    expect(dashPublic.pendingVendorsCount).toBe(1);
    expect("actualProfit" in dashPublic).toBe(false);
    expect("projectedProfit" in dashPublic).toBe(false);
    expect("eventsAtRisk" in dashPublic).toBe(false);

    const dashProfit = calculateDashboardProfitSummary(dashEvents);
    expect(dashProfit.actualProfit).toBe("80000.00");
    expect(dashProfit.projectedProfit).toBe("50000.00");
    expect(dashProfit.eventsAtRisk).toHaveLength(0);
  });

  it("gates profit visibility strictly on ?profit=1 and maps vendor categories to expense categories", () => {
    expect(shouldRevealProfit("https://app.example/app")).toBe(false);
    expect(shouldRevealProfit("https://app.example/app?profit=0")).toBe(false);
    expect(shouldRevealProfit("https://app.example/app/events/123?tab=financials")).toBe(false);
    expect(shouldRevealProfit("https://app.example/app/events/123?profit=1")).toBe(true);

    expect(mapVendorCategoryToExpenseCategory("PHOTOGRAPHER")).toBe("PHOTOGRAPHY");
    expect(mapVendorCategoryToExpenseCategory("DECORATOR")).toBe("DECORATION");
    expect(mapVendorCategoryToExpenseCategory("FLORIST")).toBe("DECORATION");
    expect(mapVendorCategoryToExpenseCategory("CATERER")).toBe("CATERING");
    expect(mapVendorCategoryToExpenseCategory("TRANSPORTATION")).toBe("TRANSPORTATION");
    expect(mapVendorCategoryToExpenseCategory("DJ")).toBe("OTHER");
    expect(mapVendorCategoryToExpenseCategory("MAKEUP_ARTIST")).toBe("OTHER");
  });

  it("extracts tax from Shopify order line items (or proportional order tax fallback) and carries taxAmount into converted Event", async () => {
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "p8-tax-shop.myshopify.com",
        name: "Tax Store",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });

    // Case A: Explicit line-item tax_lines
    const payloadDirect: WebhookOrderPayload = {
      id: 8001,
      name: "#8001",
      financial_status: "paid",
      fulfillment_status: "unfulfilled",
      total_price: "75000.00",
      total_tax: "5000.00",
      currency: "INR",
      line_items: [
        {
          id: 9001,
          title: "Royal Wedding Package",
          quantity: 1,
          price: "75000.00",
          tax_lines: [{ price: "5000.00" }],
          properties: [
            { name: "_eventflow", value: "1" },
            { name: "_ef_name", value: "Meera Nair" },
            { name: "_ef_email", value: "meera@example.com" },
            { name: "_ef_phone", value: "9876543210" },
            { name: "Event Type", value: "Wedding" },
            { name: "Event Date", value: "2027-03-10" },
            { name: "Event Location", value: "Udaipur" },
            { name: "Guests", value: "120" },
          ],
        },
      ],
    };

    const normDirect = normalizeWebhookOrderPayload(payloadDirect);
    expect(normDirect.lineItems[0].taxAmount).toBe("5000.00");

    await processNormalizedOrder({
      shopDomain: shop.shopDomain,
      order: normDirect,
      mode: "create_or_sync",
      db: prisma,
    });

    const booking = await prisma.booking.findFirstOrThrow({
      where: { shopId: shop.id },
    });
    expect(booking.taxAmount.toFixed(2)).toBe("5000.00");

    await transitionBookingStatus(shop.id, booking.id, "CONFIRMED", prisma);
    const conv = await convertBookingToEvent(shop.id, booking.id, undefined, prisma);
    expect(conv.ok).toBe(true);
    if (conv.ok) {
      const event = await prisma.event.findUniqueOrThrow({ where: { id: conv.eventId } });
      expect(event.sellingAmount.toFixed(2)).toBe("75000.00");
      expect(event.taxAmount.toFixed(2)).toBe("5000.00");
      expect(event.estimatedBudget.toFixed(2)).toBe("0.00");
    }

    // Case B: Proportional order tax fallback when line_item.tax_lines are omitted
    const payloadProp: WebhookOrderPayload = {
      id: 8002,
      name: "#8002",
      financial_status: "paid",
      total_price: "100000.00",
      total_tax: "10000.00",
      currency: "INR",
      line_items: [
        {
          id: 9002,
          title: "Gold Package",
          quantity: 1,
          price: "75000.00",
          properties: [{ name: "_eventflow", value: "1" }],
        },
        {
          id: 9003,
          title: "Addon",
          quantity: 1,
          price: "25000.00",
        },
      ],
    };
    const normProp = normalizeWebhookOrderPayload(payloadProp);
    expect(normProp.lineItems[0].taxAmount).toBe("7500.00");
    expect(normProp.lineItems[1].taxAmount).toBe("2500.00");
  });

  it("enforces >= 500 budget on Create Event and only when modified on Edit Event", () => {
    const buildForm = (budget: string, tax = "") => {
      const fd = new FormData();
      fd.set("name", "Budget Test Event");
      fd.set("customerName", "Amit Shah");
      fd.set("eventType", "Reception");
      fd.set("eventDate", "2027-04-12");
      fd.set("eventLocation", "Mumbai");
      fd.set("guestCount", "150");
      fd.set("sellingAmount", "80000.00");
      fd.set("taxAmount", tax);
      fd.set("estimatedBudget", budget);
      fd.set("status", "CONFIRMED");
      return fd;
    };

    const createZero = parseFormWithSchema(buildForm("0.00"), createEventSchema);
    expect(createZero.ok).toBe(false);

    const createValid = parseFormWithSchema(buildForm("500.00", "4000"), createEventSchema);
    expect(createValid.ok).toBe(true);
    if (createValid.ok) {
      expect(createValid.data.taxAmount).toBe("4000.00");
    }

    // Edit converted event where saved budget is 0.00 and stays 0.00 -> allowed!
    const editUnchangedZero = parseUpdateEventWithSavedBudget(buildForm("0", "5000"), "0.00");
    expect(editUnchangedZero.ok).toBe(true);
    if (editUnchangedZero.ok) {
      expect(editUnchangedZero.data.estimatedBudget).toBe("0.00");
      expect(editUnchangedZero.data.taxAmount).toBe("5000.00");
    }

    // Edit converted event changing budget to 250 (< 500) -> blocked!
    const editChangedLow = parseUpdateEventWithSavedBudget(buildForm("250.00"), "0.00");
    expect(editChangedLow.ok).toBe(false);

    // Edit manual event keeping an old saved budget 400 -> allowed; changing 1000 -> 0 -> blocked!
    expect(parseUpdateEventWithSavedBudget(buildForm("400.00"), "400.00").ok).toBe(true);
    expect(parseUpdateEventWithSavedBudget(buildForm("0.00"), "1000.00").ok).toBe(false);
  });

  it("omits profit fields from Event Detail loader data without ?profit=1 and returns them with ?profit=1", async () => {
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "p8-loader-profit.myshopify.com",
        name: "Loader Profit Store",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    mockState.shop = shop;

    const customer = await prisma.customer.create({
      data: { shopId: shop.id, fullName: "Riya Sen", email: "riya@example.com" },
    });
    const ev = await prisma.event.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        name: "Riya Wedding",
        eventType: "Wedding",
        eventDate: new Date("2027-05-01T00:00:00.000Z"),
        eventLocation: "Delhi",
        guestCount: 200,
        sellingAmount: "75000.00",
        taxAmount: "5000.00",
        estimatedBudget: "50000.00",
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    await prisma.expense.create({
      data: {
        shopId: shop.id,
        eventId: ev.id,
        title: "Flowers",
        category: "DECORATION",
        amount: "12000.00",
        currencyCode: "INR",
        expenseDate: new Date("2027-04-20T00:00:00.000Z"),
      },
    });

    const withoutProfit = await eventDetailLoader({
      request: new Request(`https://app.example/app/events/${ev.id}`),
      params: { id: ev.id },
      context: {},
    } as never);
    expect(withoutProfit.event.financials.revenue).toBe("70000.00");
    expect(withoutProfit.event.financials.paidSoFar).toBe("12000.00");
    expect(withoutProfit.event.profitFinancials).toBeNull();
    const rawJsonWithout = JSON.stringify(withoutProfit);
    expect(rawJsonWithout).not.toContain("profitSoFar");
    expect(rawJsonWithout).not.toContain("projectedProfit");
    expect(rawJsonWithout).not.toContain("58000.00");
    expect(rawJsonWithout).not.toContain("20000.00");

    const withProfit = await eventDetailLoader({
      request: new Request(`https://app.example/app/events/${ev.id}?profit=1`),
      params: { id: ev.id },
      context: {},
    } as never);
    expect(withProfit.event.profitFinancials).not.toBeNull();
    expect(withProfit.event.profitFinancials?.profitSoFar).toBe("58000.00");
    expect(withProfit.event.profitFinancials?.projectedProfit).toBe("20000.00");
    expect(withProfit.event.profitFinancials?.profitLabel).toBe("Profit so far (provisional)");
  });

  it("supports linked vendor advance/balance expenses, enforces shop/event isolation, and preserves expenses when vendor is removed", async () => {
    const [shopA, shopB] = await Promise.all([
      prisma.shop.create({
        data: {
          shopDomain: "p8-vendor-a.myshopify.com",
          name: "Vendor Store A",
          currencyCode: "INR",
          ianaTimezone: "Asia/Kolkata",
        },
      }),
      prisma.shop.create({
        data: {
          shopDomain: "p8-vendor-b.myshopify.com",
          name: "Vendor Store B",
          currencyCode: "INR",
          ianaTimezone: "Asia/Kolkata",
        },
      }),
    ]);
    mockState.shop = shopA;

    const eventA = await createEvent(
      shopA.id,
      "INR",
      {
        name: "Gala A",
        customerId: null,
        customerName: "Ananya",
        customerEmail: "ananya@example.com",
        customerPhone: null,
        eventType: "Wedding",
        eventDate: new Date("2027-06-10T00:00:00.000Z"),
        eventLocation: "Goa",
        guestCount: 100,
        packageTitle: null,
        sellingAmount: "75000.00",
        taxAmount: "0.00",
        estimatedBudget: "5000.00",
        status: "CONFIRMED",
        notes: null,
      },
      prisma,
    );
    const otherEventA = await createEvent(
      shopA.id,
      "INR",
      {
        name: "Gala A2",
        customerId: null,
        customerName: "Rohan",
        customerEmail: "rohan@example.com",
        customerPhone: null,
        eventType: "Birthday",
        eventDate: new Date("2027-06-15T00:00:00.000Z"),
        eventLocation: "Pune",
        guestCount: 50,
        packageTitle: null,
        sellingAmount: "20000.00",
        taxAmount: "0.00",
        estimatedBudget: "500.00",
        status: "NEW",
        notes: null,
      },
      prisma,
    );
    const vendorA = await createVendor(
      shopA.id,
      "INR",
      {
        vendorName: "Lumina Lights",
        businessName: "Lumina Events",
        contactNumber: "9998887776",
        email: null,
        serviceCategory: "DECORATOR",
        charges: "15000.00",
        notes: null,
      },
      prisma,
    );
    await assignVendorToEvent(
      shopA.id,
      "INR",
      eventA.id,
      { vendorId: vendorA.id, agreedCharge: "15000.00", notes: null },
      prisma,
    );
    const assignment = await prisma.eventVendor.findFirstOrThrow({
      where: { shopId: shopA.id, eventId: eventA.id, vendorId: vendorA.id },
    });

    // Cross-shop & wrong-event isolation checks for eventVendorId
    expect(
      await createExpense(
        shopB.id,
        "INR",
        {
          eventId: eventA.id,
          eventVendorId: assignment.id,
          title: "Cross-shop hack",
          category: "DECORATION",
          amount: "1000.00",
          expenseDate: new Date("2027-06-01T00:00:00.000Z"),
          description: null,
        },
        prisma,
      ),
    ).toBeNull();
    expect(
      await createExpense(
        shopA.id,
        "INR",
        {
          eventId: otherEventA.id,
          eventVendorId: assignment.id,
          title: "Wrong event link",
          category: "DECORATION",
          amount: "1000.00",
          expenseDate: new Date("2027-06-01T00:00:00.000Z"),
          description: null,
        },
        prisma,
      ),
    ).toBeNull();

    // Advance (10,000) + balance (5,000) payments linked to assignment
    const adv = await createExpense(
      shopA.id,
      "INR",
      {
        eventId: eventA.id,
        eventVendorId: assignment.id,
        title: "Lumina Lights - Decorator (Advance)",
        category: "DECORATION",
        amount: "10000.00",
        expenseDate: new Date("2027-06-01T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );
    expect(adv?.eventVendorId).toBe(assignment.id);

    const midData = await eventDetailLoader({
      request: new Request(`https://app.example/app/events/${eventA.id}`),
      params: { id: eventA.id },
      context: {},
    } as never);
    expect(midData.event.assignedVendors[0].paidSoFar).toBe("10000.00");
    expect(midData.event.assignedVendors[0].pendingAmount).toBe("5000.00");
    expect(midData.event.assignedVendors[0].isFullyPaid).toBe(false);
    expect(midData.event.expenses[0].vendorName).toBe("Lumina Lights");

    const bal = await createExpense(
      shopA.id,
      "INR",
      {
        eventId: eventA.id,
        eventVendorId: assignment.id,
        title: "Lumina Lights - Decorator (Balance)",
        category: "DECORATION",
        amount: "5000.00",
        expenseDate: new Date("2027-06-05T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );
    expect(bal?.eventVendorId).toBe(assignment.id);

    // Update expense cannot switch to another shop/event assignment
    expect(
      await updateExpense(
        shopA.id,
        bal!.id,
        {
          eventId: otherEventA.id,
          eventVendorId: assignment.id,
          title: "Invalid move",
          category: "DECORATION",
          amount: "5000.00",
          expenseDate: new Date("2027-06-05T00:00:00.000Z"),
          description: null,
        },
        prisma,
      ),
    ).toBeNull();

    const paidData = await eventDetailLoader({
      request: new Request(`https://app.example/app/events/${eventA.id}`),
      params: { id: eventA.id },
      context: {},
    } as never);
    expect(paidData.event.assignedVendors[0].paidSoFar).toBe("15000.00");
    expect(paidData.event.assignedVendors[0].pendingAmount).toBe("0.00");
    expect(paidData.event.assignedVendors[0].isFullyPaid).toBe(true);
    expect(paidData.event.financials.pendingVendorPayments).toBe("0.00");

    // Remove vendor assignment -> keeps both expenses with eventVendorId = null
    const rem = await removeVendorFromEventWithSummary(shopA.id, eventA.id, assignment.id, prisma);
    expect(rem).toEqual({ removed: true, preservedExpensesCount: 2 });

    const keptExpenses = await prisma.expense.findMany({
      where: { shopId: shopA.id, eventId: eventA.id },
    });
    expect(keptExpenses).toHaveLength(2);
    expect(keptExpenses.every((ex) => ex.eventVendorId === null)).toBe(true);
  });

  it("Events list loader omits profitSummary without ?profit=1 and reveals Profit so far / Final with ?profit=1", async () => {
    const shopA = await prisma.shop.create({
      data: {
        shopDomain: "p8-events-list.myshopify.com",
        name: "Events List Store",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    mockState.shop = shopA;

    const upcomingEvent = await createEvent(
      shopA.id,
      "INR",
      {
        customerId: null,
        customerName: "Ananya Verma",
        customerEmail: "ananya@example.com",
        customerPhone: null,
        name: "Ananya Sangeet",
        eventType: "Wedding",
        eventDate: new Date("2027-07-01T00:00:00.000Z"),
        eventLocation: "Jaipur",
        guestCount: 250,
        packageTitle: null,
        sellingAmount: "100000.00",
        taxAmount: "0.00",
        estimatedBudget: "50000.00",
        status: "CONFIRMED",
        notes: null,
      },
      prisma,
    );
    await createExpense(
      shopA.id,
      "INR",
      {
        eventId: upcomingEvent.id,
        eventVendorId: null,
        title: "Stage lighting",
        category: "DECORATION",
        amount: "20000.00",
        expenseDate: new Date("2027-06-20T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );

    const completedLossEvent = await createEvent(
      shopA.id,
      "INR",
      {
        customerId: null,
        customerName: "Dev Kapoor",
        customerEmail: "dev@example.com",
        customerPhone: null,
        name: "Dev Corporate",
        eventType: "Corporate",
        eventDate: new Date("2027-07-10T00:00:00.000Z"),
        eventLocation: "Mumbai",
        guestCount: 80,
        packageTitle: null,
        sellingAmount: "10000.00",
        taxAmount: "0.00",
        estimatedBudget: "5000.00",
        status: "COMPLETED",
        notes: null,
      },
      prisma,
    );
    await createExpense(
      shopA.id,
      "INR",
      {
        eventId: completedLossEvent.id,
        eventVendorId: null,
        title: "Overrun catering",
        category: "CATERING",
        amount: "15000.00",
        expenseDate: new Date("2027-07-09T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );

    const defaultData = await eventsListLoader({
      request: new Request("https://app.example/app/events"),
      params: {},
      context: {},
    } as never);
    expect(defaultData.includeProfit).toBe(false);
    expect(defaultData.events).toHaveLength(2);
    for (const row of defaultData.events) {
      expect("profitSummary" in row).toBe(false);
    }
    const serializedHidden = JSON.stringify(defaultData);
    expect(serializedHidden).not.toContain("profitSummary");
    expect(serializedHidden).not.toContain("80000.00");
    expect(serializedHidden).not.toContain("-5000.00");

    const revealedData = await eventsListLoader({
      request: new Request("https://app.example/app/events?profit=1"),
      params: {},
      context: {},
    } as never);
    expect(revealedData.includeProfit).toBe(true);
    const sangeetRow = revealedData.events.find((r) => r.id === upcomingEvent.id) as {
      profitSummary?: { amount: string; label: string; isNegative: boolean };
    };
    const corpRow = revealedData.events.find((r) => r.id === completedLossEvent.id) as {
      profitSummary?: { amount: string; label: string; isNegative: boolean };
    };
    expect(sangeetRow.profitSummary).toEqual({
      amount: "80000.00",
      label: "Profit so far",
      isNegative: false,
    });
    expect(corpRow.profitSummary).toEqual({
      amount: "-5000.00",
      label: "Final",
      isNegative: true,
    });
  });

  it("Event detail loader exposes over-budget, completed-with-unpaid-vendors, and refunded Shopify order notices without changing amounts", async () => {
    const shopA = await prisma.shop.create({
      data: {
        shopDomain: "p8-event-notices.myshopify.com",
        name: "Notice Store",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    mockState.shop = shopA;

    const cust = await prisma.customer.create({
      data: {
        shopId: shopA.id,
        fullName: "Meera Nair",
        email: "meera@example.com",
      },
    });
    const order = await prisma.shopifyOrder.create({
      data: {
        shopId: shopA.id,
        shopifyOrderId: "gid://shopify/Order/88001",
        orderName: "#8801",
        totalPrice: "50000.00",
        currencyCode: "INR",
        financialStatus: "REFUNDED",
        fulfillmentStatus: "UNFULFILLED",
        cancelledAt: new Date("2027-07-02T00:00:00.000Z"),
      },
    });
    const booking = await prisma.booking.create({
      data: {
        shopId: shopA.id,
        customerId: cust.id,
        shopifyOrderDbId: order.id,
        shopifyLineItemId: "gid://shopify/LineItem/880011",
        customerName: "Meera Nair",
        customerEmail: "meera@example.com",
        customerPhone: "9811122233",
        eventType: "Wedding",
        eventDate: new Date("2027-08-01T00:00:00.000Z"),
        eventLocation: "Kochi",
        packageTitle: "Wedding Gold",
        bookingAmount: "50000.00",
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    const eventA = await prisma.event.create({
      data: {
        shopId: shopA.id,
        bookingId: booking.id,
        customerId: cust.id,
        name: "Meera Reception",
        eventType: "Wedding",
        eventDate: new Date("2027-08-01T00:00:00.000Z"),
        eventLocation: "Kochi",
        guestCount: 150,
        sellingAmount: "50000.00",
        taxAmount: "0.00",
        estimatedBudget: "20000.00",
        currencyCode: "INR",
        status: "COMPLETED",
      },
    });
    const vendor = await createVendor(
      shopA.id,
      "INR",
      {
        vendorName: "Royal Caterers",
        businessName: "",
        contactNumber: "9811122233",
        email: null,
        serviceCategory: "CATERER",
        charges: "18000.00",
        notes: null,
      },
      prisma,
    );
    await assignVendorToEvent(
      shopA.id,
      "INR",
      eventA.id,
      { vendorId: vendor.id, agreedCharge: "18000.00", notes: null },
      prisma,
    );
    await createExpense(
      shopA.id,
      "INR",
      {
        eventId: eventA.id,
        eventVendorId: null,
        title: "Venue hall extra",
        category: "VENUE",
        amount: "25000.00",
        expenseDate: new Date("2027-07-25T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );

    const detail = await eventDetailLoader({
      request: new Request(`https://app.example/app/events/${eventA.id}`),
      params: { id: eventA.id },
      context: {},
    } as never);

    expect(detail.event.financials.sellingAmount).toBe("50000.00");
    expect(detail.event.financials.paidSoFar).toBe("25000.00");
    expect(detail.event.financials.effectiveBudget).toBe("20000.00");
    expect(detail.event.financials.isOverBudget).toBe(true);
    expect(detail.event.financials.pendingVendorPayments).toBe("18000.00");
    expect(detail.event.shopifyOrderNotice).toContain("#8801");
    expect(detail.event.shopifyOrderNotice).toContain("refunded/cancelled");
    expect(detail.event.profitFinancials).toBeNull();
  });
});
