import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCalendarMonthMeta } from "../app/lib/calendar";
import { CSV_EXPORT_ROW_LIMIT, sanitizeCsvCell, serializeCsv } from "../app/lib/csv";
import { formatStartTime, normalizeStartTime } from "../app/lib/format";
import { buildWhatsAppUrl, normalizePhoneForWhatsApp } from "../app/lib/whatsapp";
import { eventNotesSchema, createEventSchema, parseFormWithSchema } from "../app/lib/validation.server";
import { convertBookingToEvent } from "../app/models/booking.server";
import { getDashboardData } from "../app/models/dashboard.server";
import {
  computeDefaultTaskDueDate,
  createDefaultTasksForEventTx,
  DEFAULT_TASK_TEMPLATES,
  resolveEventTaskCategoryKey,
} from "../app/models/default-tasks.server";
import { assignVendorToEvent, createEvent, updateEvent, updateEventNotes } from "../app/models/event.server";
import { createExpense } from "../app/models/expense.server";
import {
  updateShopSettings,
  updateShopSetupChecklist,
} from "../app/models/shop-setup.server";
import { deleteTask, updateTask } from "../app/models/task.server";
import { createVendor } from "../app/models/vendor.server";
import { normalizeWebhookOrderPayload, processNormalizedOrder } from "../app/services/orders.server";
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

import { loader as calendarLoader } from "../app/routes/app.calendar";
import { loader as eventsExportLoader } from "../app/routes/app.events.export";
import { loader as expensesExportLoader } from "../app/routes/app.expenses.export";
import { loader as printSummaryLoader } from "../app/routes/app.events.$id.print";
import { loader as privacyLoader } from "../app/routes/privacy";
import { loader as supportLoader } from "../app/routes/support";
import { loader as termsLoader } from "../app/routes/terms";

const testDbUrl = resolveTestDatabaseUrl();

describe("Phase 9 Pre-Launch Batches 1-4", () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = new PrismaClient({
      datasources: { db: { url: testDbUrl } },
    });
    await prisma.$connect();
    mockState.db = prisma;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.eventPayment.deleteMany();
    await prisma.expense.deleteMany();
    await prisma.task.deleteMany();
    await prisma.eventVendor.deleteMany();
    await prisma.event.deleteMany();
    await prisma.booking.deleteMany();
    await prisma.shopifyOrder.deleteMany();
    await prisma.vendor.deleteMany();
    await prisma.customer.deleteMany();
    await prisma.processedWebhook.deleteMany();
    await prisma.shop.deleteMany();
  });

  it("normalizes and formats 24h Start Time safely for Asia/Kolkata wall clock", () => {
    expect(normalizeStartTime("19:00")).toBe("19:00");
    expect(normalizeStartTime("7:05")).toBe("07:05");
    expect(normalizeStartTime("")).toBeNull();
    expect(normalizeStartTime("25:00")).toBeNull();

    expect(formatStartTime("19:00", "Asia/Kolkata")).toBe("7:00 PM");
    expect(formatStartTime("00:15", "Asia/Kolkata")).toBe("12:15 AM");
    expect(formatStartTime(null, "Asia/Kolkata")).toBeNull();
  });

  it("normalizes WhatsApp phones (+91 default when no country code) and hides link when invalid", () => {
    expect(normalizePhoneForWhatsApp("9876543210")).toBe("919876543210");
    expect(normalizePhoneForWhatsApp("098765 43210")).toBe("919876543210");
    expect(normalizePhoneForWhatsApp("+1 (555) 234-5678")).toBe("15552345678");
    expect(normalizePhoneForWhatsApp("+91 98200 11223")).toBe("919820011223");
    expect(normalizePhoneForWhatsApp("12345")).toBeNull();
    expect(normalizePhoneForWhatsApp("")).toBeNull();
    expect(normalizePhoneForWhatsApp(null)).toBeNull();

    const url = buildWhatsAppUrl({
      phone: "9876543210",
      customerName: "Priya Sharma",
      eventName: "Priya Wedding",
      eventDateFormatted: "Dec 20, 2027",
    });
    expect(url).toContain("https://wa.me/919876543210?text=");
    expect(decodeURIComponent(url!)).toContain("Priya Sharma");
    expect(decodeURIComponent(url!)).toContain("Priya Wedding");
    expect(decodeURIComponent(url!)).toContain("Dec 20, 2027");
    expect(
      buildWhatsAppUrl({
        phone: "123",
        customerName: "Nobody",
        eventName: "Test",
      }),
    ).toBeNull();
  });

  it("persists Start Time across storefront webhook -> Booking -> Event convert, and validates/updates Event Notes with shop isolation", async () => {
    const [shopA, shopB] = await Promise.all([
      prisma.shop.create({
        data: {
          shopDomain: "p9-b1-a.myshopify.com",
          name: "Phase 9 Store A",
          currencyCode: "INR",
          ianaTimezone: "Asia/Kolkata",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
      prisma.shop.create({
        data: {
          shopDomain: "p9-b1-b.myshopify.com",
          name: "Phase 9 Store B",
          currencyCode: "USD",
          ianaTimezone: "America/New_York",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
    ]);

    const norm = normalizeWebhookOrderPayload({
      id: 9101,
      name: "#9101",
      financial_status: "pending",
      fulfillment_status: "unfulfilled",
      total_price: "50000.00",
      currency: "INR",
      line_items: [
        {
          id: 91011,
          title: "Gold Wedding",
          quantity: 1,
          price: "50000.00",
          properties: [
            { name: "_eventflow", value: "1" },
            { name: "_ef_name", value: "Riya Malhotra" },
            { name: "_ef_email", value: "riya@example.com" },
            { name: "_ef_phone", value: "9811122233" },
            { name: "_ef_start_time", value: "19:30" },
            { name: "Event Type", value: "Wedding" },
            { name: "Event Date", value: "2027-06-15" },
            { name: "Event Location", value: "Jaipur" },
            { name: "Guests", value: "200" },
          ],
        },
      ],
    });
    await processNormalizedOrder({
      shopDomain: shopA.shopDomain,
      order: norm,
      webhook: {
        webhookId: "wh-p9-b1-1",
        topic: "orders/create",
      },
      mode: "create_or_sync",
      db: prisma,
    });

    const booking = await prisma.booking.findFirstOrThrow({ where: { shopId: shopA.id } });
    expect(booking.startTime).toBe("19:30");

    await prisma.booking.update({ where: { id: booking.id }, data: { status: "CONFIRMED" } });
    const conv = await convertBookingToEvent(shopA.id, booking.id, undefined, prisma);
    expect(conv.ok).toBe(true);
    if (!conv.ok) throw new Error("Expected conversion");

    const convertedEvent = await prisma.event.findUniqueOrThrow({ where: { id: conv.eventId } });
    expect(convertedEvent.startTime).toBe("19:30");

    // Manual create & edit startTime + notes validation
    const badForm = new FormData();
    badForm.set("name", "Bad Time");
    badForm.set("customerName", "Amit");
    badForm.set("eventType", "Wedding");
    badForm.set("eventDate", "2027-07-01");
    badForm.set("startTime", "99:99");
    badForm.set("eventLocation", "Delhi");
    badForm.set("guestCount", "50");
    badForm.set("sellingAmount", "10000");
    badForm.set("estimatedBudget", "5000");
    expect(parseFormWithSchema(badForm, createEventSchema).ok).toBe(false);

    const manual = await createEvent(
      shopA.id,
      "INR",
      {
        customerId: null,
        customerName: "Vikram",
        customerEmail: "vikram@example.com",
        customerPhone: "9876543210",
        name: "Vikram Gala",
        eventType: "Corporate",
        eventDate: new Date("2027-08-01T00:00:00.000Z"),
        startTime: "18:00",
        eventLocation: "Mumbai",
        guestCount: 100,
        packageTitle: null,
        sellingAmount: "25000.00",
        taxAmount: "0.00",
        estimatedBudget: "5000.00",
        status: "CONFIRMED",
        notes: "Initial note",
      },
      prisma,
    );
    expect(manual.startTime).toBe("18:00");

    await updateEvent(
      shopA.id,
      manual.id,
      {
        name: manual.name,
        eventType: manual.eventType,
        eventDate: manual.eventDate,
        startTime: "20:00",
        eventLocation: manual.eventLocation,
        guestCount: manual.guestCount,
        packageTitle: null,
        sellingAmount: "25000.00",
        taxAmount: "0.00",
        estimatedBudget: "5000.00",
        status: "CONFIRMED",
        notes: manual.notes,
      },
      prisma,
    );
    expect((await prisma.event.findUniqueOrThrow({ where: { id: manual.id } })).startTime).toBe("20:00");

    // Notes update + length limit + shop isolation
    const tooLong = new FormData();
    tooLong.set("notes", "a".repeat(2001));
    expect(parseFormWithSchema(tooLong, eventNotesSchema).ok).toBe(false);

    expect(await updateEventNotes(shopB.id, manual.id, "Hacked", prisma)).toBe(false);
    expect(await updateEventNotes(shopA.id, manual.id, "Updated venue timing", prisma)).toBe(true);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: manual.id } })).notes).toBe(
      "Updated venue timing",
    );
  });

  it("Batch 2: persists Dashboard Get Started manual steps/dismissal per shop and auto-detects first booking & review", async () => {
    const [shopA, shopB] = await Promise.all([
      prisma.shop.create({
        data: {
          shopDomain: "p9-b2-a.myshopify.com",
          name: "Checklist Store A",
          currencyCode: "INR",
          ianaTimezone: "Asia/Kolkata",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
      prisma.shop.create({
        data: {
          shopDomain: "p9-b2-b.myshopify.com",
          name: "Checklist Store B",
          currencyCode: "USD",
          ianaTimezone: "America/New_York",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
    ]);

    const initialA = await getDashboardData(shopA.id, shopA.ianaTimezone, prisma);
    expect(initialA.setupChecklist.dismissed).toBe(false);
    expect(initialA.setupChecklist.completedCount).toBe(0);
    expect(initialA.setupChecklist.totalCount).toBe(4);
    expect(initialA.setupChecklist.steps[1].actionHref).toContain(
      "https://admin.shopify.com/store/p9-b2-a/themes/current/editor?template=product",
    );

    // Manual toggles for product tag + theme block only affect Shop A
    await updateShopSetupChecklist(
      shopA.id,
      { intent: "toggleChecklistStep", step: "productTagged", done: true },
      prisma,
    );
    await updateShopSetupChecklist(
      shopA.id,
      { intent: "toggleChecklistStep", step: "themeBlock", done: true },
      prisma,
    );
    const afterManualA = await getDashboardData(shopA.id, shopA.ianaTimezone, prisma);
    const checkB = await getDashboardData(shopB.id, shopB.ianaTimezone, prisma);
    expect(afterManualA.setupChecklist.completedCount).toBe(2);
    expect(checkB.setupChecklist.completedCount).toBe(0);

    // Auto-detect first PENDING booking -> testOrder ticks automatically
    const cust = await prisma.customer.create({
      data: { shopId: shopA.id, fullName: "Nisha", email: "nisha@example.com" },
    });
    const booking = await prisma.booking.create({
      data: {
        shopId: shopA.id,
        customerId: cust.id,
        shopifyLineItemId: "gid://shopify/LineItem/9901",
        customerName: "Nisha",
        customerEmail: "nisha@example.com",
        customerPhone: "9811122233",
        eventType: "Wedding",
        eventDate: new Date("2027-09-01T00:00:00.000Z"),
        eventLocation: "Delhi",
        packageTitle: "Silver",
        bookingAmount: "15000.00",
        currencyCode: "INR",
        status: "PENDING",
      },
    });
    const afterBookingA = await getDashboardData(shopA.id, shopA.ianaTimezone, prisma);
    expect(afterBookingA.setupChecklist.completedCount).toBe(3);
    expect(afterBookingA.setupChecklist.steps.find((s) => s.id === "testOrder")?.autoDetected).toBe(
      true,
    );

    // Confirming booking auto-detects firstBooking step -> 4 of 4 complete
    await prisma.booking.update({ where: { id: booking.id }, data: { status: "CONFIRMED" } });
    const afterConfirmA = await getDashboardData(shopA.id, shopA.ianaTimezone, prisma);
    expect(afterConfirmA.setupChecklist.completedCount).toBe(4);
    expect(afterConfirmA.setupChecklist.allDone).toBe(true);

    // Dismiss & restore persistence
    await updateShopSetupChecklist(
      shopA.id,
      { intent: "dismissChecklist", dismissed: true },
      prisma,
    );
    expect(
      (await getDashboardData(shopA.id, shopA.ianaTimezone, prisma)).setupChecklist.dismissed,
    ).toBe(true);
    await updateShopSetupChecklist(
      shopA.id,
      { intent: "dismissChecklist", dismissed: false },
      prisma,
    );
    expect(
      (await getDashboardData(shopA.id, shopA.ianaTimezone, prisma)).setupChecklist.dismissed,
    ).toBe(false);
  });

  it("Batch 3: resolves default task templates for all 6 event types and computes non-past / missing due dates", () => {
    expect(resolveEventTaskCategoryKey("Wedding")).toBe("wedding");
    expect(resolveEventTaskCategoryKey("Birthday")).toBe("birthday");
    expect(resolveEventTaskCategoryKey("Corporate")).toBe("corporate");
    expect(resolveEventTaskCategoryKey("Anniversary")).toBe("anniversary");
    expect(resolveEventTaskCategoryKey("Baby shower")).toBe("baby_shower");
    expect(resolveEventTaskCategoryKey("Custom Festival")).toBe("other");

    for (const key of Object.keys(DEFAULT_TASK_TEMPLATES) as Array<
      keyof typeof DEFAULT_TASK_TEMPLATES
    >) {
      expect(DEFAULT_TASK_TEMPLATES[key].length).toBeGreaterThanOrEqual(8);
      expect(DEFAULT_TASK_TEMPLATES[key].length).toBeLessThanOrEqual(10);
    }

    const now = new Date("2027-06-10T10:00:00.000Z"); // 2027-06-10 IST
    const eventDate = new Date("2027-06-15T00:00:00.000Z"); // 5 days ahead

    // Missing eventDate -> null
    expect(
      computeDefaultTaskDueDate({
        eventDate: null,
        daysBeforeEvent: 3,
        ianaTimezone: "Asia/Kolkata",
        now,
      }),
    ).toBeNull();

    // Already passed relative due date (14 days before June 15 = June 1 < June 10) -> null
    expect(
      computeDefaultTaskDueDate({
        eventDate,
        daysBeforeEvent: 14,
        ianaTimezone: "Asia/Kolkata",
        now,
      }),
    ).toBeNull();

    // Future / today relative due date (3 days before June 15 = June 12) -> June 12
    const futureDue = computeDefaultTaskDueDate({
      eventDate,
      daysBeforeEvent: 3,
      ianaTimezone: "Asia/Kolkata",
      now,
    });
    expect(futureDue?.toISOString().slice(0, 10)).toBe("2027-06-12");
  });

  it("Batch 3: auto-creates editable/deletable default tasks on create & convert, blocks duplicates, respects per-shop toggle, and keeps shop isolation", async () => {
    const [shopA, shopB] = await Promise.all([
      prisma.shop.create({
        data: {
          shopDomain: "p9-b3-a.myshopify.com",
          name: "Tasks Store A",
          currencyCode: "INR",
          ianaTimezone: "Asia/Kolkata",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
      prisma.shop.create({
        data: {
          shopDomain: "p9-b3-b.myshopify.com",
          name: "Tasks Store B",
          currencyCode: "USD",
          ianaTimezone: "America/New_York",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
    ]);

    // Default toggle is ON
    expect(shopA.autoCreateDefaultTasks).toBe(true);

    // 1) Manual createEvent for Birthday -> 8 default tasks, all future relative dates >= today
    const bdayEvent = await createEvent(
      shopA.id,
      "INR",
      {
        customerId: null,
        customerName: "Karan",
        customerEmail: "karan@example.com",
        customerPhone: null,
        name: "Karan Birthday",
        eventType: "Birthday",
        eventDate: new Date("2028-04-20T00:00:00.000Z"),
        startTime: "18:00",
        eventLocation: "Pune",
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
    const bdayTasks = await prisma.task.findMany({
      where: { shopId: shopA.id, eventId: bdayEvent.id },
    });
    expect(bdayTasks).toHaveLength(DEFAULT_TASK_TEMPLATES.birthday.length);

    // Retry guard never duplicates tasks
    const dupCount = await prisma.$transaction((tx) =>
      createDefaultTasksForEventTx(tx, {
        shopId: shopA.id,
        eventId: bdayEvent.id,
        eventType: "Birthday",
        eventDate: bdayEvent.eventDate,
        ianaTimezone: shopA.ianaTimezone,
      }),
    );
    expect(dupCount).toBe(0);

    // Tasks are normal editable and deletable tasks
    const edited = await updateTask(
      shopA.id,
      bdayTasks[0].id,
      {
        eventId: bdayEvent.id,
        title: "Edited Birthday Task",
        description: null,
        dueDate: null,
        priority: "LOW",
        status: "IN_PROGRESS",
      },
      prisma,
    );
    expect(edited?.title).toBe("Edited Birthday Task");
    expect(edited?.dueDate).toBeNull();
    expect(await deleteTask(shopB.id, bdayTasks[1].id, prisma)).toBe(false);
    expect(await deleteTask(shopA.id, bdayTasks[1].id, prisma)).toBe(true);

    // 2) Booking conversion creates default tasks & second conversion never duplicates
    const cust = await prisma.customer.create({
      data: { shopId: shopA.id, fullName: "Sonal", email: "sonal@example.com" },
    });
    const booking = await prisma.booking.create({
      data: {
        shopId: shopA.id,
        customerId: cust.id,
        shopifyLineItemId: "gid://shopify/LineItem/9301",
        customerName: "Sonal",
        customerEmail: "sonal@example.com",
        customerPhone: "9811122233",
        eventType: "Corporate",
        eventDate: new Date("2028-05-15T00:00:00.000Z"),
        eventLocation: "Mumbai",
        packageTitle: "Summit",
        bookingAmount: "45000.00",
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });
    const conv1 = await convertBookingToEvent(shopA.id, booking.id, undefined, prisma);
    expect(conv1.ok).toBe(true);
    if (!conv1.ok) throw new Error("Expected convert ok");
    const convTasks = await prisma.task.findMany({
      where: { shopId: shopA.id, eventId: conv1.eventId },
    });
    expect(convTasks).toHaveLength(DEFAULT_TASK_TEMPLATES.corporate.length);

    const conv2 = await convertBookingToEvent(shopA.id, booking.id, undefined, prisma);
    expect(conv2.ok).toBe(false);
    expect(
      await prisma.task.count({ where: { shopId: shopA.id, eventId: conv1.eventId } }),
    ).toBe(DEFAULT_TASK_TEMPLATES.corporate.length);

    // 3) Per-shop toggle OFF stops new auto-tasks on Shop A only (existing events untouched, Shop B stays ON)
    await updateShopSettings(shopA.id, { autoCreateDefaultTasks: false }, prisma);
    const noTasksEvent = await createEvent(
      shopA.id,
      "INR",
      {
        customerId: cust.id,
        customerName: "Sonal",
        customerEmail: "sonal@example.com",
        customerPhone: null,
        name: "Sonal Baby Shower",
        eventType: "Baby shower",
        eventDate: new Date("2028-06-01T00:00:00.000Z"),
        eventLocation: "Mumbai",
        guestCount: 60,
        packageTitle: null,
        sellingAmount: "15000.00",
        taxAmount: "0.00",
        estimatedBudget: "5000.00",
        status: "NEW",
        notes: null,
      },
      prisma,
    );
    expect(await prisma.task.count({ where: { eventId: noTasksEvent.id } })).toBe(0);
    // Existing converted event tasks untouched
    expect(await prisma.task.count({ where: { eventId: conv1.eventId } })).toBe(
      DEFAULT_TASK_TEMPLATES.corporate.length,
    );

    // Shop B remains ON by default
    const shopBEvent = await createEvent(
      shopB.id,
      "USD",
      {
        customerId: null,
        customerName: "Alex",
        customerEmail: "alex@example.com",
        customerPhone: null,
        name: "Alex Anniversary",
        eventType: "Anniversary",
        eventDate: new Date("2028-07-01T00:00:00.000Z"),
        eventLocation: "NYC",
        guestCount: 30,
        packageTitle: null,
        sellingAmount: "5000.00",
        taxAmount: "0.00",
        estimatedBudget: "1000.00",
        status: "NEW",
        notes: null,
      },
      prisma,
    );
    expect(await prisma.task.count({ where: { shopId: shopB.id, eventId: shopBEvent.id } })).toBe(
      DEFAULT_TASK_TEMPLATES.anniversary.length,
    );
  });

  it("Batch 4: prevents CSV formula injection, writes UTF-8 BOM + Hindi/Rupee text, excludes profit from Events CSV, respects filters & shop isolation, and renders money-free Print Summary", async () => {
    expect(sanitizeCsvCell("=CMD()")).toBe("'=CMD()");
    expect(sanitizeCsvCell("+1+1")).toBe("'+1+1");
    expect(sanitizeCsvCell("-100")).toBe("'-100");
    expect(sanitizeCsvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
    expect(sanitizeCsvCell(" =evil")).toBe("' =evil");
    expect(sanitizeCsvCell("75000.00")).toBe("75000.00");

    const sampleCsv = serializeCsv(["Name", "Note"], [["प्रिया शर्मा ₹", "Line 1, Line 2"]]);
    expect(sampleCsv.startsWith("\uFEFF")).toBe(true);
    expect(sampleCsv).toContain("प्रिया शर्मा ₹");
    expect(sampleCsv).toContain('"Line 1, Line 2"');

    const [shopA, shopB] = await Promise.all([
      prisma.shop.create({
        data: {
          shopDomain: "p9-b4-a.myshopify.com",
          name: "Print Export Store A",
          currencyCode: "INR",
          ianaTimezone: "Asia/Kolkata",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
      prisma.shop.create({
        data: {
          shopDomain: "p9-b4-b.myshopify.com",
          name: "Print Export Store B",
          currencyCode: "USD",
          ianaTimezone: "America/New_York",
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
        customerId: null,
        customerName: "प्रिया शर्मा",
        customerEmail: "priya@example.com",
        customerPhone: "9876543210",
        name: "=HYPERLINK(\"http://bad\") Wedding",
        eventType: "Wedding",
        eventDate: new Date("2028-02-15T00:00:00.000Z"),
        startTime: "19:00",
        eventLocation: "उदयपुर Palace",
        guestCount: 300,
        packageTitle: "Royal ₹ Package",
        sellingAmount: "100000.00",
        taxAmount: "5000.00",
        estimatedBudget: "40000.00",
        status: "CONFIRMED",
        notes: "Special entry lighting",
      },
      prisma,
    );
    const otherEventA = await createEvent(
      shopA.id,
      "INR",
      {
        customerId: null,
        customerName: "Rohan",
        customerEmail: "rohan@example.com",
        customerPhone: null,
        name: "Rohan Birthday",
        eventType: "Birthday",
        eventDate: new Date("2028-03-10T00:00:00.000Z"),
        startTime: null,
        eventLocation: "Pune",
        guestCount: 40,
        packageTitle: null,
        sellingAmount: "20000.00",
        taxAmount: "0.00",
        estimatedBudget: "5000.00",
        status: "CANCELLED",
        notes: null,
      },
      prisma,
    );
    await createEvent(
      shopB.id,
      "USD",
      {
        customerId: null,
        customerName: "Shop B Cust",
        customerEmail: "b@example.com",
        customerPhone: null,
        name: "Shop B Secret Gala",
        eventType: "Corporate",
        eventDate: new Date("2028-04-01T00:00:00.000Z"),
        startTime: "10:00",
        eventLocation: "NYC",
        guestCount: 100,
        packageTitle: null,
        sellingAmount: "99999.00",
        taxAmount: "0.00",
        estimatedBudget: "5000.00",
        status: "CONFIRMED",
        notes: null,
      },
      prisma,
    );

    const vendor = await createVendor(
      shopA.id,
      "INR",
      {
        vendorName: "Lumina Lights",
        businessName: "Lumina Co",
        contactNumber: "9811100000",
        email: "lights@example.com",
        serviceCategory: "DECORATOR",
        charges: "25000.00",
        notes: null,
      },
      prisma,
    );
    await assignVendorToEvent(
      shopA.id,
      "INR",
      eventA.id,
      { vendorId: vendor.id, agreedCharge: "22000.00", notes: "Stage lights" },
      prisma,
    );
    const evAssign = await prisma.eventVendor.findFirstOrThrow({
      where: { shopId: shopA.id, eventId: eventA.id },
    });

    await createExpense(
      shopA.id,
      "INR",
      {
        eventId: eventA.id,
        eventVendorId: evAssign.id,
        title: "+100 Lighting Deposit",
        category: "DECORATION",
        amount: "12000.00",
        expenseDate: new Date("2028-01-10T00:00:00.000Z"),
        description: "@note test",
      },
      prisma,
    );
    await createExpense(
      shopA.id,
      "INR",
      {
        eventId: otherEventA.id,
        eventVendorId: null,
        title: "Cake order",
        category: "CATERING",
        amount: "3000.00",
        expenseDate: new Date("2028-01-12T00:00:00.000Z"),
        description: null,
      },
      prisma,
    );

    // 1) Events CSV export: status filter, BOM, formula injection neutralized, plain Decimal money, NO profit, Shop B excluded
    const eventsCsvRes = await eventsExportLoader({
      request: new Request("https://app.example/app/events/export?status=CONFIRMED"),
      params: {},
      context: {},
    } as never);
    expect(eventsCsvRes.headers.get("Content-Type")).toContain("text/csv");
    expect(eventsCsvRes.headers.get("Content-Disposition")).toMatch(/eventflow-events-\d{4}-\d{2}-\d{2}\.csv/);
    expect(eventsCsvRes.headers.get("X-EventFlow-Export-Limit")).toBe(String(CSV_EXPORT_ROW_LIMIT));
    const eventsBytes = new Uint8Array(await eventsCsvRes.arrayBuffer());
    expect(Array.from(eventsBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const eventsCsvText = Buffer.from(eventsBytes).toString("utf8");
    expect(eventsCsvText.startsWith("\uFEFF")).toBe(true);
    expect(eventsCsvText).toContain("'=HYPERLINK");
    expect(eventsCsvText).toContain("प्रिया शर्मा");
    expect(eventsCsvText).toContain("7:00 PM");
    expect(eventsCsvText).toContain("100000.00");
    expect(eventsCsvText).toContain("5000.00");
    expect(eventsCsvText).toContain("12000.00");
    expect(eventsCsvText).not.toContain("Rohan Birthday");
    expect(eventsCsvText).not.toContain("Shop B Secret Gala");
    expect(eventsCsvText.toLowerCase()).not.toContain("profit");
    expect(eventsCsvText.toLowerCase()).not.toContain("margin");

    // 2) Expenses CSV export: vendor filter + formula sanitization
    const expensesCsvRes = await expensesExportLoader({
      request: new Request(`https://app.example/app/expenses/export?vendorId=${vendor.id}`),
      params: {},
      context: {},
    } as never);
    const expensesBytes = new Uint8Array(await expensesCsvRes.arrayBuffer());
    expect(Array.from(expensesBytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
    const expensesCsvText = Buffer.from(expensesBytes).toString("utf8");
    expect(expensesCsvText.startsWith("\uFEFF")).toBe(true);
    expect(expensesCsvText).toContain("'+100 Lighting Deposit");
    expect(expensesCsvText).toContain("'@note test");
    expect(expensesCsvText).toContain("Lumina Lights");
    expect(expensesCsvText).toContain("12000.00");
    expect(expensesCsvText).not.toContain("Cake order");

    // 3) Printable summary: includes startTime, contact, vendors + contact, tasks, notes; ZERO money or profit
    const printData = await printSummaryLoader({
      request: new Request(`https://app.example/app/events/${eventA.id}/print`),
      params: { id: eventA.id },
      context: {},
    } as never);
    expect(printData.event).not.toBeNull();
    expect(printData.event!.startTimeFormatted).toBe("7:00 PM");
    expect(printData.event!.customer.phone).toBe("9876543210");
    expect(printData.event!.assignedVendors[0].contactNumber).toBe("9811100000");
    expect(printData.event!.tasks.length).toBeGreaterThanOrEqual(8);
    expect(printData.event!.notes).toBe("Special entry lighting");
    const serializedPrint = JSON.stringify(printData);
    expect(serializedPrint).not.toContain("100000.00");
    expect(serializedPrint).not.toContain("22000.00");
    expect(serializedPrint).not.toContain("sellingAmount");
    expect(serializedPrint).not.toContain("agreedCharge");
    expect(serializedPrint).not.toContain("estimatedBudget");
    expect(serializedPrint).not.toContain("profit");

    // Cross-shop print access returns 404
    mockState.shop = shopB;
    await expect(
      printSummaryLoader({
        request: new Request(`https://app.example/app/events/${eventA.id}/print`),
        params: { id: eventA.id },
        context: {},
      } as never),
    ).rejects.toThrow();
  });

  it("Batch 5: Calendar computes shop-timezone month grids, excludes cancelled events by default, isolates shops, and omits all profit/margin fields", async () => {
    // 2026-12-15 19:00 UTC is already 2026-12-16 in Asia/Kolkata (+05:30)
    const rolloverInstant = new Date("2026-12-15T19:00:00.000Z");
    const istMeta = buildCalendarMonthMeta(null, "Asia/Kolkata", rolloverInstant);
    expect(istMeta.todayYmd).toBe("2026-12-16");
    expect(istMeta.monthKey).toBe("2026-12");
    expect(istMeta.prevMonthKey).toBe("2026-11");
    expect(istMeta.nextMonthKey).toBe("2027-01");
    expect(istMeta.weeks.flat().length % 7).toBe(0);

    const [shopA, shopB] = await Promise.all([
      prisma.shop.create({
        data: {
          shopDomain: "p9-b5-a.myshopify.com",
          name: "Calendar Store A",
          currencyCode: "INR",
          ianaTimezone: "Asia/Kolkata",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
      prisma.shop.create({
        data: {
          shopDomain: "p9-b5-b.myshopify.com",
          name: "Calendar Store B",
          currencyCode: "USD",
          ianaTimezone: "America/New_York",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
    ]);
    mockState.shop = shopA;

    const activeFeb = await createEvent(
      shopA.id,
      "INR",
      {
        customerId: null,
        customerName: "Anjali",
        customerEmail: "anjali@example.com",
        customerPhone: null,
        name: "Anjali Wedding",
        eventType: "Wedding",
        eventDate: new Date("2028-02-14T00:00:00.000Z"),
        startTime: "19:00",
        eventLocation: "Jaipur",
        guestCount: 200,
        packageTitle: null,
        sellingAmount: "90000.00",
        taxAmount: "0.00",
        estimatedBudget: "30000.00",
        status: "CONFIRMED",
        notes: null,
      },
      prisma,
    );
    await createEvent(
      shopA.id,
      "INR",
      {
        customerId: null,
        customerName: "Cancelled Host",
        customerEmail: "cancel@example.com",
        customerPhone: null,
        name: "Cancelled Feb Party",
        eventType: "Birthday",
        eventDate: new Date("2028-02-20T00:00:00.000Z"),
        startTime: null,
        eventLocation: "Pune",
        guestCount: 30,
        packageTitle: null,
        sellingAmount: "10000.00",
        taxAmount: "0.00",
        estimatedBudget: "5000.00",
        status: "CANCELLED",
        notes: null,
      },
      prisma,
    );
    await createEvent(
      shopA.id,
      "INR",
      {
        customerId: null,
        customerName: "March Client",
        customerEmail: "march@example.com",
        customerPhone: null,
        name: "March Expo",
        eventType: "Corporate",
        eventDate: new Date("2028-03-05T00:00:00.000Z"),
        startTime: null,
        eventLocation: "Delhi",
        guestCount: 150,
        packageTitle: null,
        sellingAmount: "50000.00",
        taxAmount: "0.00",
        estimatedBudget: "20000.00",
        status: "NEW",
        notes: null,
      },
      prisma,
    );
    await createEvent(
      shopB.id,
      "USD",
      {
        customerId: null,
        customerName: "Shop B Client",
        customerEmail: "b@example.com",
        customerPhone: null,
        name: "Shop B Feb Event",
        eventType: "Party",
        eventDate: new Date("2028-02-14T00:00:00.000Z"),
        startTime: null,
        eventLocation: "NYC",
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

    const febDefault = await calendarLoader({
      request: new Request("https://app.example/app/calendar?month=2028-02"),
      params: {},
      context: {},
    } as never);
    expect(febDefault.events).toHaveLength(1);
    expect(febDefault.events[0].id).toBe(activeFeb.id);
    expect(febDefault.events[0].startTimeFormatted).toBe("7:00 PM");

    const serializedCal = JSON.stringify(febDefault);
    expect(serializedCal).not.toContain("90000.00");
    expect(serializedCal).not.toContain("sellingAmount");
    expect(serializedCal).not.toContain("profit");
    expect(serializedCal).not.toContain("margin");

    const febWithCancelled = await calendarLoader({
      request: new Request("https://app.example/app/calendar?month=2028-02&includeCancelled=1"),
      params: {},
      context: {},
    } as never);
    expect(febWithCancelled.events).toHaveLength(2);
  });

  it("Batch 6a: public /privacy, /terms, and /support loaders run without auth and reflect SUPPORT_EMAIL & LEGAL_ENTITY_NAME env vars", async () => {
    const prevEmail = process.env.SUPPORT_EMAIL;
    const prevEntity = process.env.LEGAL_ENTITY_NAME;
    mockState.shop = null; // ensures zero Shopify session required

    try {
      delete process.env.SUPPORT_EMAIL;
      delete process.env.LEGAL_ENTITY_NAME;
      const p1 = await privacyLoader();
      expect(p1.supportEmailIsPlaceholder).toBe(true);
      expect(p1.legalEntityIsPlaceholder).toBe(false);
      expect(p1.legalEntityName).toBe("CraftTech Global");

      process.env.SUPPORT_EMAIL = "support@eventflow-demo.example";
      process.env.LEGAL_ENTITY_NAME = "EventFlow Demo Co.";
      const [p2, t2, s2] = await Promise.all([
        privacyLoader(),
        termsLoader(),
        supportLoader(),
      ]);
      for (const res of [p2, t2, s2]) {
        expect(res.supportEmailIsPlaceholder).toBe(false);
        expect(res.legalEntityIsPlaceholder).toBe(false);
        expect(res.supportEmail).toBe("support@eventflow-demo.example");
        expect(res.legalEntityName).toBe("EventFlow Demo Co.");
      }
    } finally {
      if (prevEmail === undefined) delete process.env.SUPPORT_EMAIL;
      else process.env.SUPPORT_EMAIL = prevEmail;
      if (prevEntity === undefined) delete process.env.LEGAL_ENTITY_NAME;
      else process.env.LEGAL_ENTITY_NAME = prevEntity;
    }
  });

  it("Dashboard add-on: upcomingCalendarEvents enforces 14-day window, max 6 rows, cancelled exclusion, shop isolation, and omits money/profit", async () => {
    const [shopA, shopB] = await Promise.all([
      prisma.shop.create({
        data: {
          shopDomain: "p9-strip-a.myshopify.com",
          name: "Strip Store A",
          currencyCode: "INR",
          ianaTimezone: "Asia/Kolkata",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
      prisma.shop.create({
        data: {
          shopDomain: "p9-strip-b.myshopify.com",
          name: "Strip Store B",
          currencyCode: "USD",
          ianaTimezone: "America/New_York",
          subscriptionPlanKey: "pro",
          subscriptionStatus: "ACTIVE",
        },
      }),
    ]);

    const now = new Date("2028-06-10T10:00:00.000Z"); // today = 2028-06-10 IST
    // Out of window: yesterday, +15 days
    await createEvent(
      shopA.id,
      "INR",
      {
        customerId: null,
        customerName: "Past",
        customerEmail: "p@example.com",
        customerPhone: null,
        name: "Past Event",
        eventType: "Other",
        eventDate: new Date("2028-06-09T00:00:00.000Z"),
        startTime: null,
        eventLocation: "Delhi",
        guestCount: 20,
        packageTitle: null,
        sellingAmount: "10000.00",
        taxAmount: "0.00",
        estimatedBudget: "5000.00",
        status: "CONFIRMED",
        notes: null,
      },
      prisma,
    );
    await createEvent(
      shopA.id,
      "INR",
      {
        customerId: null,
        customerName: "Too Far",
        customerEmail: "far@example.com",
        customerPhone: null,
        name: "Day 15 Event",
        eventType: "Other",
        eventDate: new Date("2028-06-25T00:00:00.000Z"),
        startTime: null,
        eventLocation: "Delhi",
        guestCount: 20,
        packageTitle: null,
        sellingAmount: "10000.00",
        taxAmount: "0.00",
        estimatedBudget: "5000.00",
        status: "CONFIRMED",
        notes: null,
      },
      prisma,
    );
    // Cancelled in-window event -> excluded
    await createEvent(
      shopA.id,
      "INR",
      {
        customerId: null,
        customerName: "Cancelled",
        customerEmail: "c@example.com",
        customerPhone: null,
        name: "Cancelled In Window",
        eventType: "Wedding",
        eventDate: new Date("2028-06-12T00:00:00.000Z"),
        startTime: null,
        eventLocation: "Goa",
        guestCount: 50,
        packageTitle: null,
        sellingAmount: "50000.00",
        taxAmount: "0.00",
        estimatedBudget: "10000.00",
        status: "CANCELLED",
        notes: null,
      },
      prisma,
    );
    // Shop B in-window event -> excluded
    await createEvent(
      shopB.id,
      "USD",
      {
        customerId: null,
        customerName: "Shop B",
        customerEmail: "b@example.com",
        customerPhone: null,
        name: "Shop B In Window",
        eventType: "Party",
        eventDate: new Date("2028-06-11T00:00:00.000Z"),
        startTime: null,
        eventLocation: "NYC",
        guestCount: 30,
        packageTitle: null,
        sellingAmount: "12000.00",
        taxAmount: "0.00",
        estimatedBudget: "4000.00",
        status: "CONFIRMED",
        notes: null,
      },
      prisma,
    );

    // 7 valid non-cancelled events inside 14-day window -> must return max 6 sorted ascending
    for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
      await createEvent(
        shopA.id,
        "INR",
        {
          customerId: null,
          customerName: `Guest ${dayOffset}`,
          customerEmail: `g${dayOffset}@example.com`,
          customerPhone: null,
          name: `Window Event ${dayOffset + 1}`,
          eventType: "Wedding",
          eventDate: new Date(Date.UTC(2028, 5, 10 + dayOffset)),
          startTime: dayOffset === 0 ? "19:00" : null,
          eventLocation: "Jaipur",
          guestCount: 100,
          packageTitle: null,
          sellingAmount: "75000.00",
          taxAmount: "0.00",
          estimatedBudget: "20000.00",
          status: dayOffset === 1 ? "COMPLETED" : "CONFIRMED",
          notes: null,
        },
        prisma,
      );
    }

    const dash = await getDashboardData(shopA.id, shopA.ianaTimezone, prisma, now);
    expect(dash.upcomingCalendarEvents).toHaveLength(6);
    expect(dash.upcomingCalendarEvents[0].name).toBe("Window Event 1");
    expect(dash.upcomingCalendarEvents[0].startTimeFormatted).toBe("7:00 PM");
    expect(dash.upcomingCalendarEvents[5].name).toBe("Window Event 6");

    const serializedStrip = JSON.stringify(dash.upcomingCalendarEvents);
    expect(serializedStrip).not.toContain("75000.00");
    expect(serializedStrip).not.toContain("sellingAmount");
    expect(serializedStrip).not.toContain("profit");
    expect(serializedStrip).not.toContain("margin");
    expect(serializedStrip).not.toContain("Cancelled In Window");
    expect(serializedStrip).not.toContain("Shop B In Window");
  });
});
