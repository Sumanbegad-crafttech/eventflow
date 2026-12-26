import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { convertBookingToEvent } from "../app/models/booking.server";
import { getDashboardData } from "../app/models/dashboard.server";
import {
  assignVendorToEvent,
  createEvent,
  updateEvent,
  updateEventStatus,
} from "../app/models/event.server";
import { PlanLimitError } from "../app/models/billing.server";
import { createVendor, updateVendor } from "../app/models/vendor.server";
import {
  normalizeWebhookOrderPayload,
  processNormalizedOrder,
  syncRecentShopifyOrders,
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

import { action as bookingDetailAction, loader as bookingDetailLoader } from "../app/routes/app.bookings.$id";
import { loader as calendarLoader } from "../app/routes/app.calendar";
import { action as newEventAction, loader as newEventLoader } from "../app/routes/app.events.new";
import { loader as eventsListLoader } from "../app/routes/app.events._index";
import { action as editEventAction } from "../app/routes/app.events.$id.edit";
import { action as eventDetailAction, loader as eventDetailLoader } from "../app/routes/app.events.$id._index";
import { loader as printSummaryLoader } from "../app/routes/app.events.$id.print";
import { loader as eventsExportLoader } from "../app/routes/app.events.export";
import { loader as expensesExportLoader } from "../app/routes/app.expenses.export";
import { loader as expensesLoader } from "../app/routes/app.expenses";
import { action as settingsAction, loader as settingsLoader } from "../app/routes/app.settings";
import { action as vendorsAction, loader as vendorsLoader } from "../app/routes/app.vendors";

const testDbUrl = resolveTestDatabaseUrl();

const prisma = new PrismaClient({
  datasources: { db: { url: testDbUrl } },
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

function makeEventInput(name: string, status: "NEW" | "CONFIRMED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED" = "CONFIRMED") {
  return {
    customerId: null,
    customerName: "Ananya Verma",
    customerEmail: "ananya@example.com",
    customerPhone: "9876543210",
    name,
    eventType: "Wedding",
    eventDate: new Date("2027-09-15T00:00:00.000Z"),
    startTime: "19:00",
    eventLocation: "Jaipur",
    guestCount: 120,
    packageTitle: "Royal",
    sellingAmount: "50000.00",
    taxAmount: "0.00",
    estimatedBudget: "15000.00",
    status,
    notes: null,
  };
}

function makeVendorInput(name: string) {
  return {
    vendorName: name,
    businessName: `${name} Co`,
    contactNumber: "9876543210",
    email: null,
    serviceCategory: "DECORATOR" as const,
    charges: "10000.00",
    notes: null,
  };
}

describe("Phase 11 Batch 3: Server-Side Plan Limits & Feature Enforcement", () => {
  let shopFreeId = "";
  let shopGrowthId = "";
  let shopProId = "";

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await cleanDatabase();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await cleanDatabase();
    const [shopFree, shopGrowth, shopPro] = await Promise.all([
      prisma.shop.create({
        data: {
          shopDomain: "enf-free.myshopify.com",
          name: "Free Events",
          currencyCode: "INR",
          ianaTimezone: "Asia/Kolkata",
          subscriptionPlanKey: "free",
          subscriptionStatus: "FREE",
        },
      }),
      prisma.shop.create({
        data: {
          shopDomain: "enf-growth.myshopify.com",
          name: "Growth Events",
          currencyCode: "INR",
          ianaTimezone: "Asia/Kolkata",
          subscriptionPlanKey: "growth",
          subscriptionStatus: "ACTIVE",
        },
      }),
      prisma.shop.create({
        data: {
          shopDomain: "enf-pro.myshopify.com",
          name: "Pro Events",
          currencyCode: "INR",
          ianaTimezone: "Asia/Kolkata",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
    ]);
    shopFreeId = shopFree.id;
    shopGrowthId = shopGrowth.id;
    shopProId = shopPro.id;
    mockState.shop = shopFree;
  });

  it("enforces active event limits (2 / 15 / unlimited), counts only non-Completed & non-Cancelled, blocks convert & reopen, and keeps downgraded data editable", async () => {
    // 2 active + 1 Completed + 1 Cancelled on Free -> still at 2/2 active
    const e1 = await createEvent(shopFreeId, "INR", makeEventInput("Active 1", "NEW"), prisma);
    const e2 = await createEvent(shopFreeId, "INR", makeEventInput("Active 2", "CONFIRMED"), prisma);

    // 3rd createEvent throws PlanLimitError
    await expect(
      createEvent(shopFreeId, "INR", makeEventInput("Blocked 3", "NEW"), prisma),
    ).rejects.toThrow(PlanLimitError);

    // Route POST /app/events/new returns 403 with /app/plans upgradeUrl
    const newFd = new FormData();
    newFd.set("name", "Route Blocked Event");
    newFd.set("customerName", "Rohan");
    newFd.set("eventType", "Birthday");
    newFd.set("eventDate", "2027-10-01");
    newFd.set("eventLocation", "Delhi");
    newFd.set("guestCount", "40");
    newFd.set("sellingAmount", "10000.00");
    newFd.set("estimatedBudget", "1000.00");
    newFd.set("status", "NEW");
    const newResp = (await newEventAction({
      request: new Request("https://app.example/app/events/new", { method: "POST", body: newFd }),
      params: {},
      context: {},
    } as never)) as Response;
    expect(newResp.status).toBe(403);
    const newJson = (await newResp.json()) as { ok: boolean; upgradeUrl?: string; formError?: string };
    expect(newJson.ok).toBe(false);
    expect(newJson.upgradeUrl).toBe("/app/plans");

    // Converting a CONFIRMED booking is blocked at 2/2
    const cust = await prisma.customer.create({
      data: { shopId: shopFreeId, fullName: "Booking Cust", email: "bc@example.com" },
    });
    const booking = await prisma.booking.create({
      data: {
        shopId: shopFreeId,
        customerId: cust.id,
        shopifyLineItemId: "gid://shopify/LineItem/limit-conv-1",
        customerName: "Booking Cust",
        customerEmail: "bc@example.com",
        customerPhone: "9876543210",
        eventType: "Wedding",
        eventDate: new Date("2027-10-12T00:00:00.000Z"),
        eventLocation: "Ajmer",
        guestCount: 80,
        packageTitle: "Gold",
        bookingAmount: "25000.00",
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    const convBlocked = await convertBookingToEvent(shopFreeId, booking.id, undefined, prisma);
    expect(convBlocked).toMatchObject({ ok: false, code: "PLAN_LIMIT_REACHED" });

    const convFd = new FormData();
    convFd.set("intent", "convert");
    const convResp = (await bookingDetailAction({
      request: new Request(`https://app.example/app/bookings/${booking.id}`, {
        method: "POST",
        body: convFd,
      }),
      params: { id: booking.id },
      context: {},
    } as never)) as Response;
    expect(convResp.status).toBe(403);

    // Completing e2 frees a slot -> 1/2 active, so convert now succeeds!
    await updateEventStatus(shopFreeId, e2.id, "COMPLETED", prisma);
    const convOk = await convertBookingToEvent(shopFreeId, booking.id, undefined, prisma);
    expect(convOk.ok).toBe(true);

    // Now at 2/2 again: reopening Completed e2 is blocked in both model and route actions
    const reopenStatusBlocked = await updateEventStatus(shopFreeId, e2.id, "CONFIRMED", prisma);
    expect(reopenStatusBlocked).toMatchObject({ status: "plan_limit_reached" });

    const statusFd = new FormData();
    statusFd.set("intent", "updateEventStatus");
    statusFd.set("status", "IN_PROGRESS");
    const statusResp = (await eventDetailAction({
      request: new Request(`https://app.example/app/events/${e2.id}`, {
        method: "POST",
        body: statusFd,
      }),
      params: { id: e2.id },
      context: {},
    } as never)) as Response;
    expect(statusResp.status).toBe(403);

    const editFd = new FormData();
    editFd.set("intent", "update");
    editFd.set("name", e2.name);
    editFd.set("eventType", e2.eventType);
    editFd.set("eventDate", "2027-09-15");
    editFd.set("eventLocation", e2.eventLocation);
    editFd.set("guestCount", String(e2.guestCount));
    editFd.set("sellingAmount", "50000.00");
    editFd.set("taxAmount", "0.00");
    editFd.set("estimatedBudget", "15000.00");
    editFd.set("status", "CONFIRMED");
    const editResp = (await editEventAction({
      request: new Request(`https://app.example/app/events/${e2.id}/edit`, {
        method: "POST",
        body: editFd,
      }),
      params: { id: e2.id },
      context: {},
    } as never)) as Response;
    expect(editResp.status).toBe(403);

    // Editing an already-active event (e1) still works even when over limit after downgrade
    await prisma.event.create({
      data: {
        shopId: shopFreeId,
        customerId: cust.id,
        name: "Grandfathered Active 3",
        eventType: "Other",
        eventDate: new Date("2027-11-01T00:00:00.000Z"),
        eventLocation: "Pune",
        guestCount: 30,
        sellingAmount: "10000.00",
        estimatedBudget: "2000.00",
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    const activeEdit = await updateEvent(
      shopFreeId,
      e1.id,
      {
        name: "Active 1 Edited",
        eventType: e1.eventType,
        eventDate: e1.eventDate,
        startTime: "20:00",
        eventLocation: "Udaipur",
        guestCount: 150,
        packageTitle: "Royal",
        sellingAmount: "55000.00",
        taxAmount: "0.00",
        estimatedBudget: "15000.00",
        status: "IN_PROGRESS",
        notes: "Still editable over limit",
      },
      prisma,
    );
    expect(activeEdit.status).toBe("updated");

    // Shop isolation & Growth (15) / Pro (unlimited) limits
    for (let i = 1; i <= 15; i++) {
      await createEvent(shopGrowthId, "INR", makeEventInput(`Growth ${i}`), prisma);
    }
    await expect(
      createEvent(shopGrowthId, "INR", makeEventInput("Growth 16"), prisma),
    ).rejects.toThrow(PlanLimitError);

    // Frozen Pro shop falls back to Free limit (2)
    await prisma.shop.update({
      where: { id: shopProId },
      data: { subscriptionStatus: "FROZEN" },
    });
    await createEvent(shopProId, "INR", makeEventInput("Frozen 1"), prisma);
    await createEvent(shopProId, "INR", makeEventInput("Frozen 2"), prisma);
    await expect(
      createEvent(shopProId, "INR", makeEventInput("Frozen 3"), prisma),
    ).rejects.toThrow(PlanLimitError);

    // Restoring ACTIVE on Pro unlocks unlimited events (> 15)
    await prisma.shop.update({
      where: { id: shopProId },
      data: { subscriptionStatus: "ACTIVE" },
    });
    for (let i = 3; i <= 18; i++) {
      await createEvent(shopProId, "INR", makeEventInput(`Pro ${i}`), prisma);
    }
    expect(
      await prisma.event.count({
        where: { shopId: shopProId, status: { notIn: ["COMPLETED", "CANCELLED"] } },
      }),
    ).toBe(18);
  });

  it("enforces vendor limit (10 on Free, unlimited on Growth/Pro) while keeping downgraded vendors editable and webhook bookings unblocked", async () => {
    for (let i = 1; i <= 10; i++) {
      await createVendor(shopFreeId, "INR", makeVendorInput(`Vendor ${i}`), prisma);
    }
    await expect(
      createVendor(shopFreeId, "INR", makeVendorInput("Vendor 11"), prisma),
    ).rejects.toThrow(PlanLimitError);

    const vFd = new FormData();
    vFd.set("intent", "create");
    vFd.set("vendorName", "Vendor 11");
    vFd.set("businessName", "V11 Co");
    vFd.set("contactNumber", "9876543210");
    vFd.set("email", "");
    vFd.set("serviceCategory", "DECORATOR");
    vFd.set("charges", "10000.00");
    vFd.set("notes", "");
    const vResp = (await vendorsAction({
      request: new Request("https://app.example/app/vendors", { method: "POST", body: vFd }),
      params: {},
      context: {},
    } as never)) as Response;
    expect(vResp.status).toBe(403);
    const vJson = (await vResp.json()) as { ok: boolean; formError?: string; upgradeUrl?: string };
    expect(vJson.ok).toBe(false);
    expect(vJson.formError).toContain("10 of 10 vendors");
    expect(vJson.upgradeUrl).toBe("/app/plans");

    // Existing vendor still editable via route action & model even at 10/10 Free limit, and delete works
    const firstVendor = await prisma.vendor.findFirstOrThrow({ where: { shopId: shopFreeId } });
    const updFd = new FormData();
    updFd.set("intent", "update");
    updFd.set("vendorId", firstVendor.id);
    updFd.set("vendorName", "Vendor 1 Edited");
    updFd.set("businessName", firstVendor.businessName);
    updFd.set("contactNumber", firstVendor.contactNumber);
    updFd.set("email", firstVendor.email ?? "");
    updFd.set("serviceCategory", firstVendor.serviceCategory);
    updFd.set("charges", "12500.00");
    updFd.set("notes", "Updated at limit");
    const updResp = (await vendorsAction({
      request: new Request("https://app.example/app/vendors", { method: "POST", body: updFd }),
      params: {},
      context: {},
    } as never)) as Response;
    expect(updResp.status).toBe(200);
    const updJson = (await updResp.json()) as { ok: boolean; intent?: string };
    expect(updJson).toMatchObject({ ok: true, intent: "update" });

    const updated = await updateVendor(
      shopFreeId,
      firstVendor.id,
      makeVendorInput("Vendor 1 Updated"),
      prisma,
    );
    expect(updated?.vendorName).toBe("Vendor 1 Updated");

    // Delete works at 10/10 Free limit
    const lastVendor = await prisma.vendor.findFirstOrThrow({
      where: { shopId: shopFreeId, vendorName: "Vendor 10" },
    });
    const delFd = new FormData();
    delFd.set("intent", "delete");
    delFd.set("vendorId", lastVendor.id);
    const delResp = (await vendorsAction({
      request: new Request("https://app.example/app/vendors", { method: "POST", body: delFd }),
      params: {},
      context: {},
    } as never)) as Response;
    expect(delResp.status).toBe(200);
    expect(await prisma.vendor.count({ where: { shopId: shopFreeId } })).toBe(9);
    // Restore 10th vendor so downstream limit expectations remain exact
    await createVendor(shopFreeId, "INR", makeVendorInput("Vendor 10"), prisma);

    // Growth allows > 10 vendors
    for (let i = 1; i <= 12; i++) {
      await createVendor(shopGrowthId, "INR", makeVendorInput(`Growth Vendor ${i}`), prisma);
    }
    expect(await prisma.vendor.count({ where: { shopId: shopGrowthId } })).toBe(12);

    // Even when Free shop is at active event & vendor limits, Shopify webhook still creates bookings
    await createEvent(shopFreeId, "INR", makeEventInput("Full 1"), prisma);
    await createEvent(shopFreeId, "INR", makeEventInput("Full 2"), prisma);
    const norm = normalizeWebhookOrderPayload({
      id: 778899,
      name: "#778899",
      financial_status: "paid",
      fulfillment_status: "unfulfilled",
      total_price: "60000.00",
      currency: "INR",
      line_items: [
        {
          id: 7788991,
          title: "Gold Package",
          quantity: 1,
          price: "60000.00",
          properties: [
            { name: "_eventflow", value: "1" },
            { name: "_ef_name", value: "Webhook Client" },
            { name: "_ef_email", value: "webhook@example.com" },
            { name: "Event Type", value: "Wedding" },
            { name: "Event Date", value: "2027-12-05" },
            { name: "Event Location", value: "Goa" },
            { name: "Guests", value: "100" },
          ],
        },
      ],
    });
    const orderRes = await processNormalizedOrder({
      shopDomain: "enf-free.myshopify.com",
      order: norm,
      webhook: { webhookId: "wh-over-limit-1", topic: "orders/create" },
      mode: "create_or_sync",
      db: prisma,
    });
    expect(orderRes.status).toBe("processed");
    expect(orderRes.createdBookings).toBe(1);
  });

  it("gates all 8 implemented features server-side in loaders and actions while preserving ?profit=1 gate", async () => {
    const freeEvent = await createEvent(shopFreeId, "INR", makeEventInput("Free Event"), prisma);
    const freeVendor1 = await createVendor(shopFreeId, "INR", makeVendorInput("Free V1"), prisma);
    const freeCust = await prisma.customer.findFirstOrThrow({ where: { shopId: shopFreeId } });
    const freeBooking = await prisma.booking.create({
      data: {
        shopId: shopFreeId,
        customerId: freeCust.id,
        shopifyLineItemId: "gid://shopify/LineItem/free-wa-1",
        customerName: "Ananya Verma",
        customerEmail: "ananya@example.com",
        customerPhone: "9876543210",
        eventType: "Wedding",
        eventDate: new Date("2027-09-15T00:00:00.000Z"),
        eventLocation: "Jaipur",
        packageTitle: "Royal",
        bookingAmount: "50000.00",
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    await prisma.eventPayment.create({
      data: {
        shopId: shopFreeId,
        eventId: freeEvent.id,
        amount: "10000.00",
        receivedDate: new Date("2027-08-01T00:00:00.000Z"),
        note: "Advance",
      },
    });

    // defaultTasks OFF on Free -> 0 tasks created
    expect(await prisma.task.count({ where: { eventId: freeEvent.id } })).toBe(0);

    // Settings updateSettings action blocked on Free
    const setFd = new FormData();
    setFd.set("intent", "updateSettings");
    setFd.set("autoCreateDefaultTasks", "true");
    const setResp = (await settingsAction({
      request: new Request("https://app.example/app/settings", { method: "POST", body: setFd }),
      params: {},
      context: {},
    } as never)) as Response;
    expect(setResp.status).toBe(403);

    // calendar, printableSummary, whatsapp are available on Free
    const calData = await calendarLoader({
      request: new Request("https://app.example/app/calendar?month=2027-09"),
      params: {},
      context: {},
    } as never);
    expect(calData.locked).toBe(false);
    expect(calData.events).toHaveLength(1);

    const printData = await printSummaryLoader({
      request: new Request(`https://app.example/app/events/${freeEvent.id}/print`),
      params: { id: freeEvent.id },
      context: {},
    } as never);
    expect(printData.locked).toBe(false);
    expect(printData.event).not.toBeNull();

    const evCsvResp = (await eventsExportLoader({
      request: new Request("https://app.example/app/events/export"),
      params: {},
      context: {},
    } as never)) as Response;
    expect(evCsvResp.status).toBe(403);

    const exCsvResp = (await expensesExportLoader({
      request: new Request("https://app.example/app/expenses/export"),
      params: {},
      context: {},
    } as never)) as Response;
    expect(exCsvResp.status).toBe(403);

    // customerPayments unlocked on all plans (including Free)
    const payCreateFd = new FormData();
    payCreateFd.set("intent", "createPayment");
    payCreateFd.set("amount", "5000.00");
    payCreateFd.set("receivedDate", "2027-08-02");
    const payResp = (await eventDetailAction({
      request: new Request(`https://app.example/app/events/${freeEvent.id}`, {
        method: "POST",
        body: payCreateFd,
      }),
      params: { id: freeEvent.id },
      context: {},
    } as never)) as Response;
    expect(payResp.status).toBe(200);

    // advancedMoney & ?profit=1 gate on Dashboard + Event Detail + Vendors
    const freeDashNoProfit = await getDashboardData(shopFreeId, "Asia/Kolkata", prisma, undefined, {
      includeProfit: false,
    });
    expect(freeDashNoProfit.stats.balanceDue).toBe("35000.00");
    expect(freeDashNoProfit.stats.pendingVendorPayments).toBeNull();
    expect(freeDashNoProfit.profitStats).toBeNull();

    const freeDashProfit = await getDashboardData(shopFreeId, "Asia/Kolkata", prisma, undefined, {
      includeProfit: true,
    });
    expect(freeDashProfit.profitStats?.actualProfit).toBe("50000.00");
    expect(freeDashProfit.profitStats?.projectedProfit).toBeNull();
    expect(freeDashProfit.profitStats?.eventsAtRisk).toBeNull();

    // whatsapp & vendorAvailability & customerPayments & advancedMoney gated on Event Detail + Booking Detail + Vendors
    const freeEvent2 = await createEvent(shopFreeId, "INR", makeEventInput("Free Event 2"), prisma);
    await assignVendorToEvent(
      shopFreeId,
      "INR",
      freeEvent.id,
      { vendorId: freeVendor1.id, agreedCharge: null, notes: null },
      prisma,
    );
    // On Free, double-booking guard is OFF so same-date assignment is allowed
    const freeAssignSameDate = await assignVendorToEvent(
      shopFreeId,
      "INR",
      freeEvent2.id,
      { vendorId: freeVendor1.id, agreedCharge: null, notes: null },
      prisma,
    );
    expect(freeAssignSameDate.status).toBe("assigned");

    const freeDetail = await eventDetailLoader({
      request: new Request(`https://app.example/app/events/${freeEvent.id}?profit=1`),
      params: { id: freeEvent.id },
      context: {},
    } as never);
    expect(freeDetail.event.customer.whatsappUrl).toContain("https://wa.me/919876543210");
    expect(freeDetail.event.paymentSummary).toEqual({
      receivedAmount: "15000.00",
      balanceDue: "35000.00",
    });
    expect(freeDetail.event.payments.length).toBeGreaterThanOrEqual(1);
    expect(freeDetail.event.financials.pendingVendorPayments).toBeNull();
    expect(freeDetail.event.profitFinancials?.profitSoFar).toBe("50000.00");
    expect(freeDetail.event.profitFinancials?.projectedProfit).toBeNull();
    expect(freeDetail.shopVendors[0].conflictReason).toBeNull();

    const freeBookingDetail = await bookingDetailLoader({
      request: new Request(`https://app.example/app/bookings/${freeBooking.id}`),
      params: { id: freeBooking.id },
      context: {},
    } as never);
    expect(freeBookingDetail.booking.whatsappUrl).toContain("https://wa.me/919876543210");

    const freeVendors = await vendorsLoader({
      request: new Request("https://app.example/app/vendors?status=PENDING_PAYMENTS"),
      params: {},
      context: {},
    } as never);
    expect(freeVendors.filters.status).toBe("");
    expect(freeVendors.vendors[0].isBooked).toBe(false);
    expect(freeVendors.vendors[0].bookedEvents).toHaveLength(0);
    expect(freeVendors.vendors[0].pendingAmount).toBeNull();

    // Growth unlocks whatsapp, defaultTasks, vendorAvailability, keeps Pro-only features locked
    const growthShop = await prisma.shop.findUniqueOrThrow({ where: { id: shopGrowthId } });
    mockState.shop = growthShop;
    const growthEvent = await createEvent(shopGrowthId, "INR", makeEventInput("Growth Event"), prisma);
    expect(await prisma.task.count({ where: { eventId: growthEvent.id } })).toBeGreaterThanOrEqual(8);
    const growthDetail = await eventDetailLoader({
      request: new Request(`https://app.example/app/events/${growthEvent.id}`),
      params: { id: growthEvent.id },
      context: {},
    } as never);
    expect(growthDetail.event.customer.whatsappUrl).toContain("https://wa.me/919876543210");
    expect(growthDetail.event.paymentSummary).toEqual({
      receivedAmount: "0.00",
      balanceDue: "50000.00",
    });
    expect(growthDetail.event.profitFinancials).toBeNull();

    // Pro unlocks calendar, printableSummary, csvExport, customerPayments, advancedMoney (and respects ?profit=1)
    const proShop = await prisma.shop.findUniqueOrThrow({ where: { id: shopProId } });
    mockState.shop = proShop;
    const proEvent = await createEvent(shopProId, "INR", makeEventInput("Pro Event"), prisma);
    const proCal = await calendarLoader({
      request: new Request("https://app.example/app/calendar?month=2027-09"),
      params: {},
      context: {},
    } as never);
    expect(proCal.locked).toBe(false);
    expect(proCal.events).toHaveLength(1);

    const proPrint = await printSummaryLoader({
      request: new Request(`https://app.example/app/events/${proEvent.id}/print`),
      params: { id: proEvent.id },
      context: {},
    } as never);
    expect(proPrint.locked).toBe(false);

    const proCsv = (await eventsExportLoader({
      request: new Request("https://app.example/app/events/export"),
      params: {},
      context: {},
    } as never)) as Response;
    expect(proCsv.status).toBe(200);

    // Batch 4 loader planContext & limit UI metadata
    const freeShopFresh = await prisma.shop.findUniqueOrThrow({ where: { id: shopFreeId } });
    mockState.shop = freeShopFresh;
    const [evListFree, evNewFree, expFree, setFree] = await Promise.all([
      eventsListLoader({
        request: new Request("https://app.example/app/events"),
        params: {},
        context: {},
      } as never),
      newEventLoader({
        request: new Request("https://app.example/app/events/new"),
        params: {},
        context: {},
      } as never),
      expensesLoader({
        request: new Request("https://app.example/app/expenses"),
        params: {},
        context: {},
      } as never),
      settingsLoader({
        request: new Request("https://app.example/app/settings"),
        params: {},
        context: {},
      } as never),
    ]);
    expect(evListFree.activeEventsUsage.atLimit).toBe(true);
    expect(evListFree.planContext.features.csvExport).toBe(false);
    expect(evListFree.planContext.features.calendar).toBe(true);
    expect(evNewFree.activeEventsUsage.atLimit).toBe(true);
    expect(expFree.planContext.features.csvExport).toBe(false);
    expect(setFree.planContext.features.defaultTasks).toBe(false);
    expect(setFree.planContext.features.hideBadge).toBe(false);
    expect(setFree.hideStorefrontBadge).toBe(false);

    // Free & Growth cannot enable storefront badge toggle (server enforces 403)
    const freeBadgeFd = new FormData();
    freeBadgeFd.set("intent", "updateStorefrontBadge");
    freeBadgeFd.set("hideStorefrontBadge", "true");
    const freeBadgeResp = (await settingsAction({
      request: new Request("https://app.example/app/settings", {
        method: "POST",
        body: freeBadgeFd,
      }),
      params: {},
      context: {},
    } as never)) as Response;
    expect(freeBadgeResp.status).toBe(403);

    mockState.shop = growthShop;
    const setGrowth = await settingsLoader({
      request: new Request("https://app.example/app/settings"),
      params: {},
      context: {},
    } as never);
    expect(setGrowth.planContext.features.hideBadge).toBe(false);
    const growthBadgeFd = new FormData();
    growthBadgeFd.set("intent", "updateStorefrontBadge");
    growthBadgeFd.set("hideStorefrontBadge", "true");
    const growthBadgeResp = (await settingsAction({
      request: new Request("https://app.example/app/settings", {
        method: "POST",
        body: growthBadgeFd,
      }),
      params: {},
      context: {},
    } as never)) as Response;
    expect(growthBadgeResp.status).toBe(403);
    const growthShopAfter = await prisma.shop.findUniqueOrThrow({
      where: { id: shopGrowthId },
    });
    expect(growthShopAfter.hideStorefrontBadge).toBe(false);

    // Pro can toggle ON and OFF and syncs metafield
    let badgeRemote = "false";
    mockState.admin = {
      graphql: async (query: string, opts?: { variables?: { metafields?: Array<{ value: string }> } }) => {
        if (query.includes("EventFlowAppInstallationBadge")) {
          return {
            json: async () => ({
              data: {
                currentAppInstallation: {
                  id: "gid://shopify/AppInstallation/777",
                  metafield: { value: badgeRemote },
                },
              },
            }),
          };
        }
        badgeRemote = opts?.variables?.metafields?.[0]?.value ?? badgeRemote;
        return {
          json: async () => ({
            data: {
              metafieldsSet: {
                metafields: [{ id: "gid://shopify/Metafield/1", namespace: "eventflow", key: "hide_badge", value: badgeRemote }],
                userErrors: [],
              },
            },
          }),
        };
      },
    };
    mockState.shop = proShop;
    const setPro = await settingsLoader({
      request: new Request("https://app.example/app/settings"),
      params: {},
      context: {},
    } as never);
    expect(setPro.planContext.features.defaultTasks).toBe(true);
    expect(setPro.planContext.features.hideBadge).toBe(true);
    expect(setPro.planContext.features.customTemplates).toBe(false);
    expect(setPro.hideStorefrontBadge).toBe(false);

    const proOnFd = new FormData();
    proOnFd.set("intent", "updateStorefrontBadge");
    proOnFd.set("hideStorefrontBadge", "true");
    const proOnResp = (await settingsAction({
      request: new Request("https://app.example/app/settings", {
        method: "POST",
        body: proOnFd,
      }),
      params: {},
      context: {},
    } as never)) as Response;
    expect(proOnResp.status).toBe(200);
    expect(badgeRemote).toBe("true");
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: shopProId } })).hideStorefrontBadge).toBe(true);

    const proOffFd = new FormData();
    proOffFd.set("intent", "updateStorefrontBadge");
    proOffFd.set("hideStorefrontBadge", "false");
    const proOffResp = (await settingsAction({
      request: new Request("https://app.example/app/settings", {
        method: "POST",
        body: proOffFd,
      }),
      params: {},
      context: {},
    } as never)) as Response;
    expect(proOffResp.status).toBe(200);
    expect(badgeRemote).toBe("false");
    expect((await prisma.shop.findUniqueOrThrow({ where: { id: shopProId } })).hideStorefrontBadge).toBe(false);
    mockState.admin = {};
  });

  it("Batch 6: verifies trial & cancelled downgrade states, over-limit order sync, shop isolation, and ?profit=1 gate across plans", async () => {
    // 1) Growth shop in 14-day trial (ACTIVE + future trialEndsAt) gets Growth limits (15) & features
    const trialEnds = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
    await prisma.shop.update({
      where: { id: shopGrowthId },
      data: { subscriptionTrialEndsAt: trialEnds },
    });
    for (let i = 1; i <= 4; i++) {
      await createEvent(shopGrowthId, "INR", makeEventInput(`Trial Event ${i}`), prisma);
    }
    for (let i = 1; i <= 11; i++) {
      await createVendor(shopGrowthId, "INR", makeVendorInput(`Trial Vendor ${i}`), prisma);
    }

    // 2) Downgrade / Cancel Growth -> Free: existing 4 active events and 11 vendors stay viewable & editable,
    //    new creation is blocked, and Pro/Growth-gated features fall back to Free
    const cancelledShop = await prisma.shop.update({
      where: { id: shopGrowthId },
      data: { subscriptionStatus: "CANCELLED", subscriptionTrialEndsAt: null },
    });
    mockState.shop = cancelledShop;

    await expect(
      createEvent(shopGrowthId, "INR", makeEventInput("Post-Cancel Blocked"), prisma),
    ).rejects.toThrow(PlanLimitError);
    await expect(
      createVendor(shopGrowthId, "INR", makeVendorInput("Post-Cancel Vendor"), prisma),
    ).rejects.toThrow(PlanLimitError);

    const existingList = await eventsListLoader({
      request: new Request("https://app.example/app/events"),
      params: {},
      context: {},
    } as never);
    expect(existingList.totalCount).toBe(4);
    expect(existingList.activeEventsUsage.used).toBe(4);
    expect(existingList.activeEventsUsage.limit).toBe(2);
    expect(existingList.activeEventsUsage.atLimit).toBe(true);

    const existingVendorsList = await vendorsLoader({
      request: new Request("https://app.example/app/vendors"),
      params: {},
      context: {},
    } as never);
    expect(existingVendorsList.totalCount).toBe(11);
    expect(existingVendorsList.vendorsUsage.used).toBe(11);
    expect(existingVendorsList.vendorsUsage.limit).toBe(10);
    expect(existingVendorsList.vendorsUsage.atLimit).toBe(true);

    // Pro shop remains completely unaffected by Growth/Free shop cancellation (shop isolation)
    const proShop = await prisma.shop.findUniqueOrThrow({ where: { id: shopProId } });
    mockState.shop = proShop;
    const proEvent = await createEvent(shopProId, "INR", makeEventInput("Pro Isolated Event"), prisma);
    expect(proEvent.id).toBeTruthy();

    // 3) Shopify GraphQL order sync still creates bookings even when shop is over Free limit (4/2 active)
    const syncAdminMock = {
      graphql: vi.fn().mockResolvedValue({
        json: async () => ({
          data: {
            orders: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                {
                  id: "gid://shopify/Order/991001",
                  name: "#991001",
                  displayFinancialStatus: "PAID",
                  displayFulfillmentStatus: "UNFULFILLED",
                  cancelledAt: null,
                  email: "sync@example.com",
                  phone: "9876543210",
                  totalPriceSet: { shopMoney: { amount: "45000.00", currencyCode: "INR" } },
                  totalTaxSet: { shopMoney: { amount: "0.00" } },
                  lineItems: {
                    nodes: [
                      {
                        id: "gid://shopify/LineItem/9910011",
                        title: "Silver Wedding Package",
                        variantTitle: null,
                        quantity: 1,
                        discountedTotalSet: { shopMoney: { amount: "45000.00" } },
                        taxLines: [],
                        product: { id: "gid://shopify/Product/1", tags: ["eventflow-package"] },
                        variant: null,
                        customAttributes: [
                          { key: "_eventflow", value: "1" },
                          { key: "_ef_name", value: "Over-Limit Sync Client" },
                          { key: "_ef_email", value: "sync@example.com" },
                          { key: "Event Type", value: "Wedding" },
                          { key: "Event Date", value: "2027-12-20" },
                          { key: "Event Location", value: "Udaipur" },
                          { key: "Guests", value: "120" },
                        ],
                      },
                    ],
                  },
                },
              ],
            },
          },
        }),
      }),
    };
    const syncRes = await syncRecentShopifyOrders({
      shopDomain: "enf-growth.myshopify.com",
      admin: syncAdminMock as never,
      db: prisma,
    });
    expect(syncRes.createdBookings).toBe(1);

    // 4) Profit gate (?profit=1) stays intact on Pro across Dashboard, Events list, and Event Detail
    const proDashHidden = await getDashboardData(shopProId, "Asia/Kolkata", prisma, undefined, {
      includeProfit: false,
    });
    expect(proDashHidden.includeProfit).toBe(false);
    expect(proDashHidden.profitStats).toBeNull();
    expect(JSON.stringify(proDashHidden)).not.toContain("actualProfit");
    expect(JSON.stringify(proDashHidden)).not.toContain("projectedProfit");

    const proEventsHidden = await eventsListLoader({
      request: new Request("https://app.example/app/events"),
      params: {},
      context: {},
    } as never);
    expect(proEventsHidden.includeProfit).toBe(false);
    expect("profitSummary" in proEventsHidden.events[0]).toBe(false);

    const proDetailHidden = await eventDetailLoader({
      request: new Request(`https://app.example/app/events/${proEvent.id}`),
      params: { id: proEvent.id },
      context: {},
    } as never);
    expect(proDetailHidden.event.profitFinancials).toBeNull();
  });
});
