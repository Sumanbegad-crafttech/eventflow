import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { formatStartTime, normalizeStartTime } from "../app/lib/format";
import { buildWhatsAppUrl, normalizePhoneForWhatsApp } from "../app/lib/whatsapp";
import { eventNotesSchema, createEventSchema, parseFormWithSchema } from "../app/lib/validation.server";
import { convertBookingToEvent } from "../app/models/booking.server";
import { createEvent, updateEvent, updateEventNotes } from "../app/models/event.server";
import { normalizeWebhookOrderPayload, processNormalizedOrder } from "../app/services/orders.server";
import { resolveTestDatabaseUrl } from "./globalSetup";

const testDbUrl = resolveTestDatabaseUrl();

describe("Phase 9 Batch 1: Start Time, Event Notes & WhatsApp Helper", () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    prisma = new PrismaClient({
      datasources: { db: { url: testDbUrl } },
    });
    await prisma.$connect();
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
        },
      }),
      prisma.shop.create({
        data: {
          shopDomain: "p9-b1-b.myshopify.com",
          name: "Phase 9 Store B",
          currencyCode: "USD",
          ianaTimezone: "America/New_York",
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
});
