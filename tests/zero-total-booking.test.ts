import { PrismaClient } from "@prisma/client";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ShopifyPaymentBadge } from "../app/components/StatusBadge";
import { bookingDetailsSchema, parseFormWithSchema } from "../app/lib/validation.server";
import {
  convertBookingToEvent,
  transitionBookingStatus,
  updateBookingDetails,
} from "../app/models/booking.server";
import {
  normalizeWebhookOrderPayload,
  processNormalizedOrder,
} from "../app/services/orders.server";
import { resolveTestDatabaseUrl } from "./globalSetup";

const prisma = new PrismaClient({
  datasources: { db: { url: resolveTestDatabaseUrl() } },
});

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

describe("Zero-total custom event request orders", () => {
  beforeEach(async () => {
    await cleanDatabase();
  });

  afterAll(async () => {
    await cleanDatabase();
    await prisma.$disconnect();
  });

  it("shows 'No amount set' instead of 'PAID' when order amount is 0", () => {
    const zeroPaid = renderToStaticMarkup(
      createElement(ShopifyPaymentBadge, { status: "PAID", amount: "0.00" }),
    );
    expect(zeroPaid).toContain("No amount set");
    expect(zeroPaid).not.toContain(">PAID<");

    const zeroNum = renderToStaticMarkup(
      createElement(ShopifyPaymentBadge, { status: "PAID", amount: 0 }),
    );
    expect(zeroNum).toContain("No amount set");

    const normalPaid = renderToStaticMarkup(
      createElement(ShopifyPaymentBadge, { status: "PAID", amount: "75000.00" }),
    );
    expect(normalPaid).toContain("PAID");
    expect(normalPaid).not.toContain("No amount set");

    const manual = renderToStaticMarkup(
      createElement(ShopifyPaymentBadge, { status: null, amount: "0.00" }),
    );
    expect(manual).toContain("Manual");
  });

  it("handles a 0-price custom request webhook with no missing flags, confirms, converts without recording received money, and allows editing amount", async () => {
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "zero-total.myshopify.com",
        name: "Zero Total Store",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
        subscriptionPlanKey: "pro",
        subscriptionStatus: "ACTIVE",
      },
    });

    const normalized = normalizeWebhookOrderPayload(
      {
        id: 9001,
        name: "#9001",
        financial_status: "paid",
        fulfillment_status: null,
        total_price: "0.00",
        currency: "INR",
        email: "anita@example.com",
        customer: {
          id: 501,
          first_name: "Anita",
          last_name: "Verma",
          email: "anita@example.com",
          phone: "+919876543210",
        },
        line_items: [
          {
            id: 7001,
            product_id: 8001,
            variant_id: 8002,
            title: "Custom Event Request",
            variant_title: null,
            quantity: 1,
            price: "0.00",
            total_discount: "0.00",
            properties: [
              { name: "Event Type", value: "Wedding" },
              { name: "Event Date", value: "2027-06-15" },
              { name: "Event Location", value: "Jaipur Heritage Lawn" },
              { name: "Guests", value: "200" },
              { name: "_eventflow", value: "1" },
              { name: "_ef_version", value: "1" },
              { name: "_ef_name", value: "Anita Verma" },
              { name: "_ef_email", value: "anita@example.com" },
              { name: "_ef_phone", value: "+919876543210" },
              { name: "_ef_start_time", value: "18:00" },
              { name: "_ef_requirements", value: "Custom quote requested" },
            ],
          },
        ],
      },
      { "gid://shopify/Product/8001": ["eventflow-package"] },
    );

    const processed = await processNormalizedOrder({
      shopDomain: shop.shopDomain,
      webhook: {
        webhookId: "wh-zero-9001",
        topic: "orders/create",
      },
      order: normalized,
      mode: "create_or_sync",
      db: prisma,
    });
    expect(processed.createdBookings).toBe(1);

    const booking = await prisma.booking.findFirstOrThrow({
      where: { shopId: shop.id },
      include: { shopifyOrder: true },
    });
    expect(booking.bookingAmount.toFixed(2)).toBe("0.00");
    expect(booking.hasMissingDetails).toBe(false);
    expect(booking.shopifyOrder?.financialStatus).toBe("PAID");

    // Edit bookingAmount: 0 allowed, negative rejected, positive saved
    const fdZero = new FormData();
    fdZero.set("eventDate", "2027-06-15");
    fdZero.set("startTime", "18:00");
    fdZero.set("eventLocation", "Jaipur Heritage Lawn");
    fdZero.set("guestCount", "200");
    fdZero.set("bookingAmount", "0");
    const parsedZero = parseFormWithSchema(fdZero, bookingDetailsSchema);
    expect(parsedZero.ok).toBe(true);
    if (parsedZero.ok) expect(parsedZero.data.bookingAmount).toBe("0.00");

    const fdNeg = new FormData();
    fdNeg.set("eventDate", "2027-06-15");
    fdNeg.set("eventLocation", "Jaipur");
    fdNeg.set("guestCount", "200");
    fdNeg.set("bookingAmount", "-50");
    expect(parseFormWithSchema(fdNeg, bookingDetailsSchema).ok).toBe(false);

    // Confirm and convert at 0.00 -> NO EventPayment created
    const confirmed = await transitionBookingStatus(shop.id, booking.id, "CONFIRMED", prisma);
    expect(confirmed.ok).toBe(true);

    const converted = await convertBookingToEvent(shop.id, booking.id, undefined, prisma);
    expect(converted.ok).toBe(true);
    if (!converted.ok) return;

    const event = await prisma.event.findUniqueOrThrow({ where: { id: converted.eventId } });
    expect(event.sellingAmount.toFixed(2)).toBe("0.00");

    const payments = await prisma.eventPayment.findMany({ where: { eventId: event.id } });
    expect(payments).toHaveLength(0);

    // Updating booking amount after quoting works cleanly
    const updatedBooking = await updateBookingDetails(
      shop.id,
      booking.id,
      {
        eventDate: new Date("2027-06-15T00:00:00.000Z"),
        startTime: "18:00",
        eventLocation: "Jaipur Heritage Lawn",
        guestCount: 200,
        bookingAmount: "85000.00",
        additionalRequirements: "Final quote agreed",
      },
      prisma,
    );
    expect(updatedBooking?.bookingAmount.toFixed(2)).toBe("85000.00");
  });
});
