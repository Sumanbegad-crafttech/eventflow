import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  calculateCustomerPaymentsSummary,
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
import { createEventPayment, deleteEventPayment } from "../app/models/event-payment.server";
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

import { loader as dashboardLoader } from "../app/routes/app._index";
import { loader as eventDetailLoader } from "../app/routes/app.events.$id._index";
import { loader as eventsListLoader } from "../app/routes/app.events._index";
import { loader as expensesLoader } from "../app/routes/app.expenses";
import { loader as vendorsLoader } from "../app/routes/app.vendors";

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
        subscriptionPlanKey: "pro",
        subscriptionStatus: "ACTIVE",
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
        subscriptionPlanKey: "pro",
        subscriptionStatus: "ACTIVE",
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
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
      prisma.shop.create({
        data: {
          shopDomain: "p8-vendor-b.myshopify.com",
          name: "Vendor Store B",
          currencyCode: "INR",
          ianaTimezone: "Asia/Kolkata",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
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
        subscriptionPlanKey: "pro",
        subscriptionStatus: "ACTIVE",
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
        subscriptionPlanKey: "pro",
        subscriptionStatus: "ACTIVE",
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

  it("Dashboard loader gates Actual Profit, Projected Profit, and Events at Risk behind ?profit=1 while returning Revenue, Paid Expenses, and Pending Vendor Payments", async () => {
    const [shopA, shopB] = await Promise.all([
      prisma.shop.create({
        data: {
          shopDomain: "p8-dash-a.myshopify.com",
          name: "Dash Store A",
          currencyCode: "INR",
          ianaTimezone: "Asia/Kolkata",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
      prisma.shop.create({
        data: {
          shopDomain: "p8-dash-b.myshopify.com",
          name: "Dash Store B",
          currencyCode: "USD",
          ianaTimezone: "America/New_York",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
    ]);
    mockState.shop = shopA;

    const vPending = await createVendor(
      shopA.id,
      "INR",
      {
        vendorName: "Arjun Decor",
        businessName: "",
        contactNumber: "9900011122",
        email: null,
        serviceCategory: "DECORATOR",
        charges: "20000.00",
        notes: null,
      },
      prisma,
    );
    const vOther = await createVendor(
      shopB.id,
      "USD",
      {
        vendorName: "Shop B Vendor",
        businessName: "",
        contactNumber: "5551112222",
        email: null,
        serviceCategory: "DJ",
        charges: "5000.00",
        notes: null,
      },
      prisma,
    );

    // Event 1: Healthy (Rev 100k, Budget 40k, Paid 20k, Vendor pending 0)
    const healthyEvent = await createEvent(
      shopA.id,
      "INR",
      {
        customerId: null,
        customerName: "Riya Sen",
        customerEmail: "riya@example.com",
        customerPhone: null,
        name: "Riya Gala",
        eventType: "Wedding",
        eventDate: new Date("2027-09-01T00:00:00.000Z"),
        eventLocation: "Delhi",
        guestCount: 200,
        packageTitle: null,
        sellingAmount: "100000.00",
        taxAmount: "0.00",
        estimatedBudget: "40000.00",
        status: "CONFIRMED",
        notes: null,
      },
      prisma,
    );
    await createExpense(
      shopA.id,
      "INR",
      {
        eventId: healthyEvent.id,
        eventVendorId: null,
        title: "Venue advance",
        category: "VENUE",
        amount: "20000.00",
        expenseDate: new Date("2027-08-15T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );

    // Event 2: Low margin (< 10%) & Over budget (Rev 50,000, Budget 40,000, Paid 47,000 -> profit 3,000 = 6%)
    const riskEvent = await createEvent(
      shopA.id,
      "INR",
      {
        customerId: null,
        customerName: "Kabir Malhotra",
        customerEmail: "kabir@example.com",
        customerPhone: null,
        name: "Kabir Launch",
        eventType: "Corporate",
        eventDate: new Date("2027-09-10T00:00:00.000Z"),
        eventLocation: "Bengaluru",
        guestCount: 120,
        packageTitle: null,
        sellingAmount: "50000.00",
        taxAmount: "0.00",
        estimatedBudget: "40000.00",
        status: "IN_PROGRESS",
        notes: null,
      },
      prisma,
    );
    await assignVendorToEvent(
      shopA.id,
      "INR",
      riskEvent.id,
      { vendorId: vPending.id, agreedCharge: "20000.00", notes: null },
      prisma,
    );
    const riskAssignment = await prisma.eventVendor.findFirstOrThrow({
      where: { shopId: shopA.id, eventId: riskEvent.id, vendorId: vPending.id },
    });
    await createExpense(
      shopA.id,
      "INR",
      {
        eventId: riskEvent.id,
        eventVendorId: riskAssignment.id,
        title: "Decor advance",
        category: "DECORATION",
        amount: "12000.00",
        expenseDate: new Date("2027-08-20T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );
    await createExpense(
      shopA.id,
      "INR",
      {
        eventId: riskEvent.id,
        eventVendorId: null,
        title: "Sound and AV",
        category: "OTHER",
        amount: "35000.00",
        expenseDate: new Date("2027-08-21T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );

    // Event 3: Cancelled (must be excluded from all totals)
    const cancelledEvent = await createEvent(
      shopA.id,
      "INR",
      {
        customerId: null,
        customerName: "Cancelled User",
        customerEmail: "cancel@example.com",
        customerPhone: null,
        name: "Cancelled Expo",
        eventType: "Corporate",
        eventDate: new Date("2027-09-20T00:00:00.000Z"),
        eventLocation: "Pune",
        guestCount: 50,
        packageTitle: null,
        sellingAmount: "99999.00",
        taxAmount: "0.00",
        estimatedBudget: "10000.00",
        status: "CANCELLED",
        notes: null,
      },
      prisma,
    );
    await createExpense(
      shopA.id,
      "INR",
      {
        eventId: cancelledEvent.id,
        eventVendorId: null,
        title: "Cancelled expense",
        category: "OTHER",
        amount: "9000.00",
        expenseDate: new Date("2027-08-22T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );

    // Shop B event must never affect Shop A
    const eventB = await createEvent(
      shopB.id,
      "USD",
      {
        customerId: null,
        customerName: "Shop B Cust",
        customerEmail: "shopb@example.com",
        customerPhone: null,
        name: "Shop B Event",
        eventType: "Party",
        eventDate: new Date("2027-09-25T00:00:00.000Z"),
        eventLocation: "NYC",
        guestCount: 40,
        packageTitle: null,
        sellingAmount: "20000.00",
        taxAmount: "0.00",
        estimatedBudget: "5000.00",
        status: "CONFIRMED",
        notes: null,
      },
      prisma,
    );
    await assignVendorToEvent(
      shopB.id,
      "USD",
      eventB.id,
      { vendorId: vOther.id, agreedCharge: "5000.00", notes: null },
      prisma,
    );

    const hidden = await dashboardLoader({
      request: new Request("https://app.example/app"),
      params: {},
      context: {},
    } as never);
    expect(hidden.includeProfit).toBe(false);
    expect(hidden.profitStats).toBeNull();
    // Non-cancelled Shop A: revenue = 100k + 50k = 150k, paid = 20k + 47k = 67k, pending = 20k - 12k = 8k
    expect(hidden.stats.revenue).toBe("150000.00");
    expect(hidden.stats.totalExpensesPaid).toBe("67000.00");
    expect(hidden.stats.pendingVendorPayments).toBe("8000.00");
    expect(hidden.stats.pendingVendorsCount).toBe(1);

    const serializedHidden = JSON.stringify(hidden);
    expect(serializedHidden).not.toContain("actualProfit");
    expect(serializedHidden).not.toContain("projectedProfit");
    expect(serializedHidden).not.toContain("eventsAtRisk");
    expect(serializedHidden).not.toContain("83000.00");
    expect(serializedHidden).not.toContain("55000.00");

    const revealed = await dashboardLoader({
      request: new Request("https://app.example/app?profit=1"),
      params: {},
      context: {},
    } as never);
    expect(revealed.includeProfit).toBe(true);
    // Healthy: profitSoFar = 80,000; projected = 100,000 - max(40k, 20k) = 60,000
    // Risk: profitSoFar = 50,000 - 47,000 = 3,000; projected = 50,000 - max(40k, 47k + 8k=55k) = -5,000
    // Totals: actualProfit = 83,000.00; projectedProfit = 55,000.00
    expect(revealed.profitStats?.actualProfit).toBe("83000.00");
    expect(revealed.profitStats?.projectedProfit).toBe("55000.00");
    expect(revealed.profitStats?.eventsAtRisk).toHaveLength(1);
    expect(revealed.profitStats?.eventsAtRisk?.[0].eventId).toBe(riskEvent.id);
    expect(revealed.profitStats?.eventsAtRisk?.[0].isOverBudget).toBe(true);
    expect(revealed.profitStats?.eventsAtRisk?.[0].reasons.length).toBeGreaterThanOrEqual(2);
  });

  it("Vendors loader ?status=PENDING_PAYMENTS filters exclusively to shop vendors with unpaid non-cancelled assignments", async () => {
    const [shopA, shopB] = await Promise.all([
      prisma.shop.create({
        data: {
          shopDomain: "p8-vpend-a.myshopify.com",
          name: "Vendor Pending A",
          currencyCode: "INR",
          ianaTimezone: "Asia/Kolkata",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
      prisma.shop.create({
        data: {
          shopDomain: "p8-vpend-b.myshopify.com",
          name: "Vendor Pending B",
          currencyCode: "USD",
          ianaTimezone: "America/New_York",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
    ]);
    mockState.shop = shopA;

    const [vPaid, vPending, vCancelledOnly, vShopB] = await Promise.all([
      createVendor(
        shopA.id,
        "INR",
        {
          vendorName: "Paid Photographer",
          businessName: "",
          contactNumber: "9111111111",
          email: null,
          serviceCategory: "PHOTOGRAPHER",
          charges: "10000.00",
          notes: null,
        },
        prisma,
      ),
      createVendor(
        shopA.id,
        "INR",
        {
          vendorName: "Unpaid Caterer",
          businessName: "",
          contactNumber: "9222222222",
          email: null,
          serviceCategory: "CATERER",
          charges: "25000.00",
          notes: null,
        },
        prisma,
      ),
      createVendor(
        shopA.id,
        "INR",
        {
          vendorName: "Cancelled Event DJ",
          businessName: "",
          contactNumber: "9333333333",
          email: null,
          serviceCategory: "DJ",
          charges: "12000.00",
          notes: null,
        },
        prisma,
      ),
      createVendor(
        shopB.id,
        "USD",
        {
          vendorName: "Shop B Florist",
          businessName: "",
          contactNumber: "5559990000",
          email: null,
          serviceCategory: "FLORIST",
          charges: "3000.00",
          notes: null,
        },
        prisma,
      ),
    ]);

    const activeEvent = await createEvent(
      shopA.id,
      "INR",
      {
        customerId: null,
        customerName: "Neha Singh",
        customerEmail: "neha@example.com",
        customerPhone: null,
        name: "Neha Wedding",
        eventType: "Wedding",
        eventDate: new Date("2027-10-01T00:00:00.000Z"),
        eventLocation: "Udaipur",
        guestCount: 180,
        packageTitle: null,
        sellingAmount: "120000.00",
        taxAmount: "0.00",
        estimatedBudget: "50000.00",
        status: "CONFIRMED",
        notes: null,
      },
      prisma,
    );
    const cancelledEvent = await createEvent(
      shopA.id,
      "INR",
      {
        customerId: null,
        customerName: "Cancelled Customer",
        customerEmail: "cancel2@example.com",
        customerPhone: null,
        name: "Cancelled Party",
        eventType: "Party",
        eventDate: new Date("2027-10-05T00:00:00.000Z"),
        eventLocation: "Goa",
        guestCount: 60,
        packageTitle: null,
        sellingAmount: "30000.00",
        taxAmount: "0.00",
        estimatedBudget: "10000.00",
        status: "CANCELLED",
        notes: null,
      },
      prisma,
    );
    const eventB = await createEvent(
      shopB.id,
      "USD",
      {
        customerId: null,
        customerName: "B Customer",
        customerEmail: "b@example.com",
        customerPhone: null,
        name: "B Event",
        eventType: "Party",
        eventDate: new Date("2027-10-10T00:00:00.000Z"),
        eventLocation: "Boston",
        guestCount: 50,
        packageTitle: null,
        sellingAmount: "15000.00",
        taxAmount: "0.00",
        estimatedBudget: "5000.00",
        status: "CONFIRMED",
        notes: null,
      },
      prisma,
    );

    await assignVendorToEvent(
      shopA.id,
      "INR",
      activeEvent.id,
      { vendorId: vPaid.id, agreedCharge: "10000.00", notes: null },
      prisma,
    );
    const paidAssign = await prisma.eventVendor.findFirstOrThrow({
      where: { shopId: shopA.id, eventId: activeEvent.id, vendorId: vPaid.id },
    });
    await createExpense(
      shopA.id,
      "INR",
      {
        eventId: activeEvent.id,
        eventVendorId: paidAssign.id,
        title: "Full photo fee",
        category: "PHOTOGRAPHY",
        amount: "10000.00",
        expenseDate: new Date("2027-09-15T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );

    await assignVendorToEvent(
      shopA.id,
      "INR",
      activeEvent.id,
      { vendorId: vPending.id, agreedCharge: "25000.00", notes: null },
      prisma,
    );
    const pendingAssign = await prisma.eventVendor.findFirstOrThrow({
      where: { shopId: shopA.id, eventId: activeEvent.id, vendorId: vPending.id },
    });
    await createExpense(
      shopA.id,
      "INR",
      {
        eventId: activeEvent.id,
        eventVendorId: pendingAssign.id,
        title: "Catering advance",
        category: "CATERING",
        amount: "10000.00",
        expenseDate: new Date("2027-09-15T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );

    await assignVendorToEvent(
      shopA.id,
      "INR",
      cancelledEvent.id,
      { vendorId: vCancelledOnly.id, agreedCharge: "12000.00", notes: null },
      prisma,
    );
    await assignVendorToEvent(
      shopB.id,
      "USD",
      eventB.id,
      { vendorId: vShopB.id, agreedCharge: "3000.00", notes: null },
      prisma,
    );

    const pendingRes = await vendorsLoader({
      request: new Request("https://app.example/app/vendors?status=PENDING_PAYMENTS"),
      params: {},
      context: {},
    } as never);
    expect(pendingRes.totalCount).toBe(1);
    expect(pendingRes.vendors).toHaveLength(1);
    expect(pendingRes.vendors[0].id).toBe(vPending.id);
    expect(pendingRes.vendors[0].pendingAmount).toBe("15000.00");
    expect(pendingRes.vendors[0].hasPendingPayment).toBe(true);
  });

  it("Expenses loader filters by ?vendorId=... and aggregates total paid per vendor with strict shop isolation", async () => {
    const [shopA, shopB] = await Promise.all([
      prisma.shop.create({
        data: {
          shopDomain: "p8-exvendor-a.myshopify.com",
          name: "Expense Vendor A",
          currencyCode: "INR",
          ianaTimezone: "Asia/Kolkata",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
      prisma.shop.create({
        data: {
          shopDomain: "p8-exvendor-b.myshopify.com",
          name: "Expense Vendor B",
          currencyCode: "USD",
          ianaTimezone: "America/New_York",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
    ]);
    mockState.shop = shopA;

    const [vAlpha, vBeta, vShopB] = await Promise.all([
      createVendor(
        shopA.id,
        "INR",
        {
          vendorName: "Alpha Decor",
          businessName: "",
          contactNumber: "9000011111",
          email: null,
          serviceCategory: "DECORATOR",
          charges: "20000.00",
          notes: null,
        },
        prisma,
      ),
      createVendor(
        shopA.id,
        "INR",
        {
          vendorName: "Beta Catering",
          businessName: "",
          contactNumber: "9000022222",
          email: null,
          serviceCategory: "CATERER",
          charges: "30000.00",
          notes: null,
        },
        prisma,
      ),
      createVendor(
        shopB.id,
        "USD",
        {
          vendorName: "Other Shop Vendor",
          businessName: "",
          contactNumber: "5550001111",
          email: null,
          serviceCategory: "DJ",
          charges: "5000.00",
          notes: null,
        },
        prisma,
      ),
    ]);

    const eventA = await createEvent(
      shopA.id,
      "INR",
      {
        customerId: null,
        customerName: "Sana Rao",
        customerEmail: "sana@example.com",
        customerPhone: null,
        name: "Sana Wedding",
        eventType: "Wedding",
        eventDate: new Date("2027-11-01T00:00:00.000Z"),
        eventLocation: "Delhi",
        guestCount: 200,
        packageTitle: null,
        sellingAmount: "150000.00",
        taxAmount: "0.00",
        estimatedBudget: "60000.00",
        status: "CONFIRMED",
        notes: null,
      },
      prisma,
    );
    const eventB = await createEvent(
      shopB.id,
      "USD",
      {
        customerId: null,
        customerName: "Other User",
        customerEmail: "other@example.com",
        customerPhone: null,
        name: "Other Event",
        eventType: "Party",
        eventDate: new Date("2027-11-02T00:00:00.000Z"),
        eventLocation: "Boston",
        guestCount: 40,
        packageTitle: null,
        sellingAmount: "10000.00",
        taxAmount: "0.00",
        estimatedBudget: "5000.00",
        status: "CONFIRMED",
        notes: null,
      },
      prisma,
    );

    await assignVendorToEvent(
      shopA.id,
      "INR",
      eventA.id,
      { vendorId: vAlpha.id, agreedCharge: "20000.00", notes: null },
      prisma,
    );
    await assignVendorToEvent(
      shopA.id,
      "INR",
      eventA.id,
      { vendorId: vBeta.id, agreedCharge: "30000.00", notes: null },
      prisma,
    );
    await assignVendorToEvent(
      shopB.id,
      "USD",
      eventB.id,
      { vendorId: vShopB.id, agreedCharge: "5000.00", notes: null },
      prisma,
    );

    const [evAlpha, evBeta, evB] = await Promise.all([
      prisma.eventVendor.findFirstOrThrow({ where: { shopId: shopA.id, vendorId: vAlpha.id } }),
      prisma.eventVendor.findFirstOrThrow({ where: { shopId: shopA.id, vendorId: vBeta.id } }),
      prisma.eventVendor.findFirstOrThrow({ where: { shopId: shopB.id, vendorId: vShopB.id } }),
    ]);

    await createExpense(
      shopA.id,
      "INR",
      {
        eventId: eventA.id,
        eventVendorId: evAlpha.id,
        title: "Alpha advance",
        category: "DECORATION",
        amount: "5000.00",
        expenseDate: new Date("2027-10-01T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );
    await createExpense(
      shopA.id,
      "INR",
      {
        eventId: eventA.id,
        eventVendorId: evAlpha.id,
        title: "Alpha balance",
        category: "DECORATION",
        amount: "10000.00",
        expenseDate: new Date("2027-10-05T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );
    await createExpense(
      shopA.id,
      "INR",
      {
        eventId: eventA.id,
        eventVendorId: evBeta.id,
        title: "Beta advance",
        category: "CATERING",
        amount: "8000.00",
        expenseDate: new Date("2027-10-06T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );
    await createExpense(
      shopA.id,
      "INR",
      {
        eventId: eventA.id,
        eventVendorId: null,
        title: "Misc supplies",
        category: "OTHER",
        amount: "2000.00",
        expenseDate: new Date("2027-10-07T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );
    await createExpense(
      shopB.id,
      "USD",
      {
        eventId: eventB.id,
        eventVendorId: evB.id,
        title: "Shop B expense",
        category: "OTHER",
        amount: "9999.00",
        expenseDate: new Date("2027-10-08T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );

    const allRes = await expensesLoader({
      request: new Request("https://app.example/app/expenses"),
      params: {},
      context: {},
    } as never);
    expect(allRes.filteredTotal).toBe("25000.00");
    expect(allRes.vendors.map((v) => v.id)).not.toContain(vShopB.id);
    expect(allRes.perVendorTotals).toEqual([
      { vendorId: vAlpha.id, vendorName: "Alpha Decor", count: 2, total: "15000.00" },
      { vendorId: vBeta.id, vendorName: "Beta Catering", count: 1, total: "8000.00" },
    ]);

    const filteredRes = await expensesLoader({
      request: new Request(`https://app.example/app/expenses?vendorId=${vAlpha.id}`),
      params: {},
      context: {},
    } as never);
    expect(filteredRes.expenses).toHaveLength(2);
    expect(filteredRes.filteredTotal).toBe("15000.00");
    expect(filteredRes.perVendorTotals).toEqual([
      { vendorId: vAlpha.id, vendorName: "Alpha Decor", count: 2, total: "15000.00" },
    ]);
  });

  it("Batch 6: computes Decimal received & balanceDue independently of profit, auto-creates 1 payment for paid Shopify orders (no duplicates), enforces shop isolation, and excludes cancelled events on Dashboard", async () => {
    // 1) Pure Decimal payment math + zero effect on profit formulas
    const paySummary = calculateCustomerPaymentsSummary("75000.00", ["25000.55", "14999.45"]);
    expect(paySummary).toEqual({
      receivedAmount: "40000.00",
      balanceDue: "35000.00",
    });

    const dashPub = calculateDashboardPublicFinanceSummary([
      {
        id: "e1",
        name: "Active",
        status: "CONFIRMED",
        sellingAmount: "75000.00",
        taxAmount: "5000.00",
        estimatedBudget: "30000.00",
        assignments: [],
        expenses: [{ amount: "10000.00" }],
        payments: [{ amount: "25000.55" }, { amount: "14999.45" }],
      },
      {
        id: "e2",
        name: "Cancelled",
        status: "CANCELLED",
        sellingAmount: "99999.00",
        taxAmount: "0.00",
        estimatedBudget: "10000.00",
        assignments: [],
        expenses: [],
        payments: [],
      },
    ]);
    expect(dashPub.balanceDue).toBe("35000.00");

    // 2) Paid Shopify order booking conversion -> auto-creates ONE EventPayment, never duplicated on retry
    const [shopA, shopB] = await Promise.all([
      prisma.shop.create({
        data: {
          shopDomain: "p8-pay-a.myshopify.com",
          name: "Pay Store A",
          currencyCode: "INR",
          ianaTimezone: "Asia/Kolkata",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
      prisma.shop.create({
        data: {
          shopDomain: "p8-pay-b.myshopify.com",
          name: "Pay Store B",
          currencyCode: "USD",
          ianaTimezone: "America/New_York",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
    ]);
    mockState.shop = shopA;

    const custA = await prisma.customer.create({
      data: {
        shopId: shopA.id,
        fullName: "Kiran Patel",
        email: "kiran@example.com",
      },
    });
    const paidOrder = await prisma.shopifyOrder.create({
      data: {
        shopId: shopA.id,
        shopifyOrderId: "gid://shopify/Order/77001",
        orderName: "#7701",
        totalPrice: "75000.00",
        currencyCode: "INR",
        financialStatus: "paid",
        fulfillmentStatus: "UNFULFILLED",
      },
    });
    const unpaidOrder = await prisma.shopifyOrder.create({
      data: {
        shopId: shopA.id,
        shopifyOrderId: "gid://shopify/Order/77002",
        orderName: "#7702",
        totalPrice: "40000.00",
        currencyCode: "INR",
        financialStatus: "PENDING",
        fulfillmentStatus: "UNFULFILLED",
      },
    });

    const paidBooking = await prisma.booking.create({
      data: {
        shopId: shopA.id,
        customerId: custA.id,
        shopifyOrderDbId: paidOrder.id,
        shopifyLineItemId: "gid://shopify/LineItem/770011",
        customerName: "Kiran Patel",
        customerEmail: "kiran@example.com",
        customerPhone: "9811100000",
        eventType: "Wedding",
        eventDate: new Date("2027-12-01T00:00:00.000Z"),
        eventLocation: "Ahmedabad",
        packageTitle: "Royal Package",
        bookingAmount: "75000.00",
        taxAmount: "5000.00",
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    const unpaidBooking = await prisma.booking.create({
      data: {
        shopId: shopA.id,
        customerId: custA.id,
        shopifyOrderDbId: unpaidOrder.id,
        shopifyLineItemId: "gid://shopify/LineItem/770021",
        customerName: "Kiran Patel",
        customerEmail: "kiran@example.com",
        customerPhone: "9811100000",
        eventType: "Reception",
        eventDate: new Date("2027-12-05T00:00:00.000Z"),
        eventLocation: "Surat",
        packageTitle: "Classic Package",
        bookingAmount: "40000.00",
        taxAmount: "0.00",
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });

    const convPaid1 = await convertBookingToEvent(shopA.id, paidBooking.id, undefined, prisma);
    expect(convPaid1.ok).toBe(true);
    if (!convPaid1.ok) throw new Error("Expected paid conversion");

    // Retrying conversion does not create a second payment
    const convPaidRetry = await convertBookingToEvent(shopA.id, paidBooking.id, undefined, prisma);
    expect(convPaidRetry.ok).toBe(false);

    const paidEventPayments = await prisma.eventPayment.findMany({
      where: { shopId: shopA.id, eventId: convPaid1.eventId },
    });
    expect(paidEventPayments).toHaveLength(1);
    expect(paidEventPayments[0].amount.toFixed(2)).toBe("75000.00");

    // Unpaid booking conversion creates zero auto-payments
    const convUnpaid = await convertBookingToEvent(shopA.id, unpaidBooking.id, undefined, prisma);
    expect(convUnpaid.ok).toBe(true);
    if (!convUnpaid.ok) throw new Error("Expected unpaid conversion");

    const unpaidEventPayments = await prisma.eventPayment.findMany({
      where: { shopId: shopA.id, eventId: convUnpaid.eventId },
    });
    expect(unpaidEventPayments).toHaveLength(0);

    // 3) Manual add/delete + strict shop isolation + profit gate unaffected
    expect(
      await createEventPayment(
        shopB.id,
        {
          eventId: convUnpaid.eventId,
          amount: "5000.00",
          receivedDate: new Date("2027-11-10T00:00:00.000Z"),
          note: "Cross shop hijack",
        },
        prisma,
      ),
    ).toBeNull();

    const manualPay = await createEventPayment(
      shopA.id,
      {
        eventId: convUnpaid.eventId,
        amount: "15000.00",
        receivedDate: new Date("2027-11-10T00:00:00.000Z"),
        note: "Advance UPI",
      },
      prisma,
    );
    expect(manualPay?.amount.toFixed(2)).toBe("15000.00");

    // Shop B cannot delete Shop A payment
    expect(
      await deleteEventPayment(shopB.id, manualPay!.id, convUnpaid.eventId, prisma),
    ).toBe(false);

    // Cancelled event excluded from Dashboard Balance due
    const cancelledEvent = await createEvent(
      shopA.id,
      "INR",
      {
        customerId: custA.id,
        customerName: "Kiran Patel",
        customerEmail: "kiran@example.com",
        customerPhone: null,
        name: "Cancelled Addon",
        eventType: "Sangeet",
        eventDate: new Date("2027-12-10T00:00:00.000Z"),
        eventLocation: "Vadodara",
        guestCount: 50,
        packageTitle: null,
        sellingAmount: "88888.00",
        taxAmount: "0.00",
        estimatedBudget: "5000.00",
        status: "CANCELLED",
        notes: null,
      },
      prisma,
    );
    expect(cancelledEvent.status).toBe("CANCELLED");

    // Event detail without ?profit=1 shows Received & Balance due, omits profitFinancials
    const detailHidden = await eventDetailLoader({
      request: new Request(`https://app.example/app/events/${convUnpaid.eventId}`),
      params: { id: convUnpaid.eventId },
      context: {},
    } as never);
    expect(detailHidden.event.paymentSummary).toEqual({
      receivedAmount: "15000.00",
      balanceDue: "25000.00",
    });
    expect(detailHidden.event.profitFinancials).toBeNull();

    // Dashboard without ?profit=1 shows Balance due (0 on paid event + 25000 on unpaid event = 25000), omits profitStats
    const dashHidden = await dashboardLoader({
      request: new Request("https://app.example/app"),
      params: {},
      context: {},
    } as never);
    expect(dashHidden.stats.balanceDue).toBe("25000.00");
    expect(dashHidden.profitStats).toBeNull();
    const hiddenJson = JSON.stringify(dashHidden);
    expect(hiddenJson).not.toContain("actualProfit");
    expect(hiddenJson).not.toContain("projectedProfit");
    expect(hiddenJson).not.toContain("eventsAtRisk");

    // Deleting manual payment restores Balance due to full 40000.00
    expect(
      await deleteEventPayment(shopA.id, manualPay!.id, convUnpaid.eventId, prisma),
    ).toBe(true);
    const detailAfterDelete = await eventDetailLoader({
      request: new Request(`https://app.example/app/events/${convUnpaid.eventId}`),
      params: { id: convUnpaid.eventId },
      context: {},
    } as never);
    expect(detailAfterDelete.event.paymentSummary).toEqual({
      receivedAmount: "0.00",
      balanceDue: "40000.00",
    });
  });
});
