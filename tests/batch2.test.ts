import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { validateEstimatedBudgetClient } from "../app/lib/event-form-validation";
import {
  createEventSchema,
  parseFormWithSchema,
  parseUpdateEventWithSavedBudget,
} from "../app/lib/validation.server";
import { convertBookingToEvent } from "../app/models/booking.server";
import { resolveTestDatabaseUrl } from "./globalSetup";

const testDbUrl = resolveTestDatabaseUrl();

const prisma = new PrismaClient({
  datasources: {
    db: { url: testDbUrl },
  },
});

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

describe("Batch 2: Event Estimated Budget Minimum (>= 500) & Booking Conversion Exemption", () => {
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

  it("enforces minimum Estimated Budget of 500 in client validator and server Zod schemas", () => {
    expect(validateEstimatedBudgetClient("0")).toBe("Estimated Budget must be at least 500");
    expect(validateEstimatedBudgetClient("499.99")).toBe("Estimated Budget must be at least 500");
    expect(validateEstimatedBudgetClient("500")).toBeUndefined();
    expect(validateEstimatedBudgetClient("500.00")).toBeUndefined();
    expect(validateEstimatedBudgetClient("1500.50")).toBeUndefined();

    const makeEventForm = (budget: string) => {
      const fd = new FormData();
      fd.set("name", "Mehendi Evening");
      fd.set("customerName", "Anjali Mehta");
      fd.set("eventType", "Mehendi");
      fd.set("eventDate", "2027-02-20");
      fd.set("eventLocation", "Jaipur");
      fd.set("guestCount", "80");
      fd.set("sellingAmount", "50000.00");
      fd.set("estimatedBudget", budget);
      fd.set("status", "NEW");
      return fd;
    };

    const createTooLow = parseFormWithSchema(makeEventForm("499.99"), createEventSchema);
    expect(createTooLow.ok).toBe(false);
    if (!createTooLow.ok) {
      expect(createTooLow.fieldErrors.estimatedBudget).toBe(
        "Estimated Budget must be at least 500",
      );
    }

    const createExactMin = parseFormWithSchema(makeEventForm("500.00"), createEventSchema);
    expect(createExactMin.ok).toBe(true);

    const updateChangedTooLow = parseUpdateEventWithSavedBudget(
      makeEventForm("200.00"),
      "0.00",
    );
    expect(updateChangedTooLow.ok).toBe(false);
    if (!updateChangedTooLow.ok) {
      expect(updateChangedTooLow.fieldErrors.estimatedBudget).toBe(
        "Estimated Budget must be at least 500 when changed",
      );
    }

    const updateUnchangedZero = parseUpdateEventWithSavedBudget(
      makeEventForm("0.00"),
      "0.00",
    );
    expect(updateUnchangedZero.ok).toBe(true);

    const updateValid = parseUpdateEventWithSavedBudget(makeEventForm("500"), "0.00");
    expect(updateValid.ok).toBe(true);

    expect(
      validateEstimatedBudgetClient("0.00", { isEdit: true, savedValue: "0.00" }),
    ).toBeUndefined();
    expect(
      validateEstimatedBudgetClient("250", { isEdit: true, savedValue: "0.00" }),
    ).toBe("Estimated Budget must be at least 500");
  });

  it("allows booking conversion with 0.00 initial budget without blocking", async () => {
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "batch2-convert.myshopify.com",
        name: "Convert Store",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    const customer = await prisma.customer.create({
      data: { shopId: shop.id, fullName: "Kavya Rao", email: "kavya@example.com" },
    });
    const booking = await prisma.booking.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        shopifyLineItemId: "gid://shopify/LineItem/b2-1",
        customerName: "Kavya Rao",
        customerEmail: "kavya@example.com",
        customerPhone: "+91 98000 11111",
        eventType: "Wedding",
        eventDate: new Date("2027-03-10T00:00:00.000Z"),
        eventLocation: "Udaipur",
        guestCount: 180,
        packageTitle: "Royal Package",
        bookingAmount: "90000.00",
        currencyCode: "INR",
        status: "CONFIRMED",
      },
    });

    const converted = await convertBookingToEvent(shop.id, booking.id, undefined, prisma);
    expect(converted.ok).toBe(true);
    if (!converted.ok) return;

    const event = await prisma.event.findUniqueOrThrow({ where: { id: converted.eventId } });
    expect(event.estimatedBudget.toFixed(2)).toBe("0.00");
    expect(event.sellingAmount.toFixed(2)).toBe("90000.00");
  });
});
