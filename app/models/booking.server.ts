import { BookingStatus, Prisma } from "@prisma/client";
import prisma from "../db.server";

const ALLOWED_BOOKING_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  PENDING: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["CANCELLED"],
  CANCELLED: [],
};

export type BookingTransitionResult =
  | { ok: true; status: BookingStatus }
  | { ok: false; code: "NOT_FOUND" | "INVALID_TRANSITION"; message: string };

/**
 * Transitions EventFlow booking status strictly server-side.
 * Never modifies, cancels, or refunds any Shopify order.
 */
export async function transitionBookingStatus(
  shopId: string,
  bookingId: string,
  nextStatus: BookingStatus,
  db = prisma,
): Promise<BookingTransitionResult> {
  const booking = await db.booking.findFirst({
    where: { id: bookingId, shopId },
    select: { id: true, status: true },
  });

  if (!booking) {
    return { ok: false, code: "NOT_FOUND", message: "Booking not found." };
  }

  const allowed = ALLOWED_BOOKING_TRANSITIONS[booking.status] ?? [];
  if (!allowed.includes(nextStatus)) {
    return {
      ok: false,
      code: "INVALID_TRANSITION",
      message: `Cannot change booking status from ${booking.status} to ${nextStatus}.`,
    };
  }

  await db.booking.update({
    where: { id: booking.id },
    data: { status: nextStatus },
  });

  return { ok: true, status: nextStatus };
}

export type ConvertBookingResult =
  | { ok: true; eventId: string }
  | {
      ok: false;
      code: "NOT_FOUND" | "NOT_CONFIRMED" | "ALREADY_CONVERTED" | "MISSING_EVENT_DATE";
      message: string;
    };

/**
 * Converts a CONFIRMED booking into an Event inside a single transaction.
 * Copies customer, type, date, location, guest count, package, and bookingAmount (as sellingAmount).
 */
export async function convertBookingToEvent(
  shopId: string,
  bookingId: string,
  fallbackDate?: Date,
  db = prisma,
): Promise<ConvertBookingResult> {
  return db.$transaction(async (tx) => {
    const booking = await tx.booking.findFirst({
      where: { id: bookingId, shopId },
      include: { event: { select: { id: true } } },
    });

    if (!booking) {
      return { ok: false, code: "NOT_FOUND", message: "Booking not found." };
    }

    if (booking.status !== "CONFIRMED") {
      return {
        ok: false,
        code: "NOT_CONFIRMED",
        message: "Only Confirmed bookings can be converted into an event.",
      };
    }

    if (booking.event) {
      return {
        ok: false,
        code: "ALREADY_CONVERTED",
        message: "This booking has already been converted to an event.",
      };
    }

    const eventDate = booking.eventDate ?? fallbackDate ?? null;
    if (!eventDate) {
      return {
        ok: false,
        code: "MISSING_EVENT_DATE",
        message: "Booking is missing an Event Date. Please provide an Event Date before converting.",
      };
    }

    const event = await tx.event.create({
      data: {
        shopId,
        customerId: booking.customerId,
        bookingId: booking.id,
        name: `${booking.customerName} — ${booking.eventType}`,
        eventType: booking.eventType,
        eventDate,
        eventLocation: booking.eventLocation || "TBD",
        guestCount: Math.max(1, booking.guestCount),
        packageTitle: booking.packageTitle,
        sellingAmount: booking.bookingAmount,
        estimatedBudget: new Prisma.Decimal("0.00"),
        currencyCode: booking.currencyCode,
        status: "CONFIRMED",
        notes: booking.additionalRequirements,
      },
      select: { id: true },
    });

    return { ok: true, eventId: event.id };
  });
}

/**
 * Development-only helper for testing Booking Confirm/Cancel/Convert before Phase 5 webhooks.
 * Strictly blocked unless NODE_ENV === "development". Will be removed in Phase 5.
 */
export async function createDevTestBooking(
  shopId: string,
  currencyCode: string,
  db = prisma,
) {
  if (process.env.NODE_ENV !== "development") {
    throw new Response("Forbidden outside development mode", { status: 403 });
  }

  return db.$transaction(async (tx) => {
    const uniqueSuffix = Date.now().toString().slice(-5);
    const email = `dev-guest-${uniqueSuffix}@example.com`;

    const customer = await tx.customer.upsert({
      where: { shopId_email: { shopId, email } },
      create: {
        shopId,
        fullName: `Rohan Kapoor (${uniqueSuffix})`,
        email,
        phone: "+91 98765 43210",
      },
      update: {},
    });

    const futureDate = new Date();
    futureDate.setUTCDate(futureDate.getUTCDate() + 14);
    futureDate.setUTCHours(0, 0, 0, 0);

    return tx.booking.create({
      data: {
        shopId,
        customerId: customer.id,
        shopifyOrderDbId: null,
        shopifyLineItemId: `dev-line-item-${Date.now()}`,
        customerName: customer.fullName,
        customerEmail: email,
        customerPhone: "+91 98765 43210",
        eventType: "Wedding",
        eventDate: futureDate,
        eventLocation: "Royal Orchid Banquet, Mumbai",
        guestCount: 180,
        packageTitle: "Royal Wedding Package",
        bookingAmount: new Prisma.Decimal("75000.00"),
        currencyCode,
        additionalRequirements: "Stage floral arch + warm ambient lighting",
        status: "PENDING",
      },
    });
  });
}
