import { BookingStatus, Prisma } from "@prisma/client";
import prisma from "../db.server";
import { hasPlanFeature } from "../lib/plans";
import { assertActiveEventLimitTx } from "./billing.server";
import { createDefaultTasksForEventTx } from "./default-tasks.server";

const ALLOWED_BOOKING_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  PENDING: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["CANCELLED"],
  CANCELLED: ["CONFIRMED", "PENDING"],
};

export interface BookingDetailsInput {
  eventDate: Date | null;
  startTime: string | null;
  eventLocation: string;
  guestCount: number;
  bookingAmount?: string | null;
  additionalRequirements: string | null;
}

/**
 * Updates editable EventFlow booking details (shop-scoped).
 * Never touches any Shopify order.
 */
export async function updateBookingDetails(
  shopId: string,
  bookingId: string,
  input: BookingDetailsInput,
  db = prisma,
) {
  const existing = await db.booking.findFirst({
    where: { id: bookingId, shopId },
    select: { id: true },
  });
  if (!existing) {
    return null;
  }

  return db.booking.update({
    where: { id: existing.id },
    data: {
      eventDate: input.eventDate,
      startTime: input.startTime,
      eventLocation: input.eventLocation,
      guestCount: input.guestCount,
      ...(input.bookingAmount !== undefined && input.bookingAmount !== null
        ? { bookingAmount: new Prisma.Decimal(input.bookingAmount) }
        : {}),
      additionalRequirements: input.additionalRequirements,
      hasMissingDetails: input.eventDate === null,
    },
  });
}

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
      code:
        | "NOT_FOUND"
        | "NOT_CONFIRMED"
        | "ALREADY_CONVERTED"
        | "MISSING_EVENT_DATE"
        | "PLAN_LIMIT_REACHED";
      message: string;
      limit?: number;
      used?: number;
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
      include: {
        event: { select: { id: true } },
        shopifyOrder: { select: { orderName: true, financialStatus: true } },
        shop: { select: { autoCreateDefaultTasks: true, ianaTimezone: true } },
      },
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

    const limitCheck = await assertActiveEventLimitTx(tx, shopId);
    if (!limitCheck.allowed) {
      return {
        ok: false,
        code: "PLAN_LIMIT_REACHED",
        message: limitCheck.message,
        limit: limitCheck.limit,
        used: limitCheck.used,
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
        startTime: booking.startTime,
        eventLocation: booking.eventLocation || "TBD",
        guestCount: Math.max(1, booking.guestCount),
        packageTitle: booking.packageTitle,
        sellingAmount: booking.bookingAmount,
        taxAmount: booking.taxAmount,
        estimatedBudget: new Prisma.Decimal("0.00"),
        currencyCode: booking.currencyCode,
        status: "CONFIRMED",
        notes: booking.additionalRequirements,
      },
      select: { id: true },
    });

    const isShopifyOrderPaid =
      booking.shopifyOrder?.financialStatus?.trim().toUpperCase() === "PAID";
    if (isShopifyOrderPaid && booking.bookingAmount.gt(0)) {
      const existingPaymentCount = await tx.eventPayment.count({
        where: { shopId, eventId: event.id },
      });
      if (existingPaymentCount === 0) {
        await tx.eventPayment.create({
          data: {
            shopId,
            eventId: event.id,
            amount: booking.bookingAmount,
            receivedDate: new Date(),
            note: booking.shopifyOrder?.orderName
              ? `Shopify order ${booking.shopifyOrder.orderName} (paid)`
              : "Shopify order (paid)",
          },
        });
      }
    }

    if (
      booking.shop.autoCreateDefaultTasks &&
      hasPlanFeature(limitCheck.planKey, "defaultTasks")
    ) {
      await createDefaultTasksForEventTx(tx, {
        shopId,
        eventId: event.id,
        eventType: booking.eventType,
        eventDate: booking.eventDate,
        ianaTimezone: booking.shop.ianaTimezone,
      });
    }

    return { ok: true, eventId: event.id };
  });
}

export type DeleteBookingResult =
  | { ok: true }
  | { ok: false; code: "NOT_FOUND" | "LINKED_TO_EVENT"; message: string };

export function deletedBookingTombstoneId(
  shopId: string,
  shopifyOrderDbId: string,
  shopifyLineItemId: string,
): string {
  return `deleted-booking:${shopId}:${shopifyOrderDbId}:${shopifyLineItemId}`;
}

/**
 * Permanently deletes a booking (shop-scoped) without touching Shopify orders.
 * Records a ProcessedWebhook tombstone for Shopify-linked line items so
 * Sync Shopify orders and redelivered webhooks never recreate the deleted booking.
 * Blocks deletion if linked to an Event.
 */
export async function deleteBooking(
  shopId: string,
  bookingId: string,
  db = prisma,
): Promise<DeleteBookingResult> {
  return db.$transaction(async (tx) => {
    const existing = await tx.booking.findFirst({
      where: { id: bookingId, shopId },
      select: {
        id: true,
        shopifyOrderDbId: true,
        shopifyLineItemId: true,
        customerName: true,
        shop: { select: { shopDomain: true } },
        event: { select: { id: true } },
      },
    });

    if (!existing) {
      return { ok: false, code: "NOT_FOUND", message: "Booking not found." };
    }

    if (existing.event) {
      return {
        ok: false,
        code: "LINKED_TO_EVENT",
        message: "This booking is linked to an event. Delete the event first.",
      };
    }

    if (existing.shopifyOrderDbId && existing.shopifyLineItemId) {
      const tombstoneId = deletedBookingTombstoneId(
        shopId,
        existing.shopifyOrderDbId,
        existing.shopifyLineItemId,
      );
      await tx.processedWebhook.upsert({
        where: { webhookId: tombstoneId },
        create: {
          shopDomain: existing.shop.shopDomain,
          webhookId: tombstoneId,
          topic: "booking/deleted",
          status: "PROCESSED",
          notes: existing.customerName.slice(0, 200),
        },
        update: {
          status: "PROCESSED",
          notes: existing.customerName.slice(0, 200),
        },
      });
    }

    await tx.booking.delete({
      where: { id: existing.id },
    });

    return { ok: true };
  });
}

export type MarkBookingPaidResult =
  | { ok: true; alreadyPaid: boolean }
  | {
      ok: false;
      code: "NOT_FOUND" | "CANCELLED" | "NO_ORDER";
      message: string;
    };

/**
 * Marks a booking's payment status as PAID in EventFlow (shop-scoped, idempotent).
 * Never calls Shopify APIs or mutates the real Shopify order.
 * If already converted to an Event with amount > 0 and no EventPayment yet, records one.
 */
export async function markBookingAsPaid(
  shopId: string,
  bookingId: string,
  db = prisma,
): Promise<MarkBookingPaidResult> {
  return db.$transaction(async (tx) => {
    const booking = await tx.booking.findFirst({
      where: { id: bookingId, shopId },
      include: {
        shopifyOrder: { select: { id: true, orderName: true, financialStatus: true } },
        event: { select: { id: true } },
      },
    });

    if (!booking) {
      return { ok: false, code: "NOT_FOUND", message: "Booking not found." };
    }

    if (booking.status === "CANCELLED") {
      return {
        ok: false,
        code: "CANCELLED",
        message: "Cancelled bookings cannot be marked as paid.",
      };
    }

    if (!booking.shopifyOrder) {
      return {
        ok: false,
        code: "NO_ORDER",
        message: "This booking has no linked Shopify order payment to mark as paid.",
      };
    }

    const currentStatus = booking.shopifyOrder.financialStatus.trim().toUpperCase();
    if (currentStatus === "PAID") {
      return { ok: true, alreadyPaid: true };
    }

    await tx.shopifyOrder.update({
      where: { id: booking.shopifyOrder.id },
      data: { financialStatus: "PAID" },
    });

    if (booking.event && booking.bookingAmount.gt(0)) {
      const existingPayments = await tx.eventPayment.findMany({
        where: { shopId, eventId: booking.event.id },
        select: { amount: true },
      });
      const paidSoFar = existingPayments.reduce(
        (sum, payment) => sum.plus(payment.amount),
        new Prisma.Decimal(0),
      );
      const remaining = booking.bookingAmount.minus(paidSoFar);
      if (remaining.gt(0)) {
        await tx.eventPayment.create({
          data: {
            shopId,
            eventId: booking.event.id,
            amount: remaining,
            receivedDate: new Date(),
            note: booking.shopifyOrder.orderName
              ? `Shopify order ${booking.shopifyOrder.orderName} (marked paid in EventFlow)`
              : "Marked paid in EventFlow",
          },
        });
      }
    }

    return { ok: true, alreadyPaid: false };
  });
}
