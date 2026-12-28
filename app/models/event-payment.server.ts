import { Prisma } from "@prisma/client";
import prisma from "../db.server";

export interface EventPaymentWriteInput {
  eventId: string;
  amount: string;
  receivedDate: Date;
  note: string | null;
}

async function syncLinkedBookingPaidStatusTx(
  tx: Prisma.TransactionClient,
  shopId: string,
  eventId: string,
): Promise<boolean> {
  const event = await tx.event.findFirst({
    where: { id: eventId, shopId },
    select: {
      id: true,
      booking: {
        select: {
          id: true,
          status: true,
          bookingAmount: true,
          shopifyOrder: {
            select: {
              id: true,
              financialStatus: true,
            },
          },
        },
      },
    },
  });

  const booking = event?.booking;
  if (!booking || booking.status === "CANCELLED" || !booking.shopifyOrder) {
    return false;
  }
  if (booking.bookingAmount.lte(0)) {
    return false;
  }
  if (booking.shopifyOrder.financialStatus.trim().toUpperCase() === "PAID") {
    return false;
  }

  const payments = await tx.eventPayment.findMany({
    where: { shopId, eventId },
    select: { amount: true },
  });
  const received = payments.reduce(
    (sum, payment) => sum.plus(payment.amount),
    new Prisma.Decimal(0),
  );

  if (received.gte(booking.bookingAmount)) {
    await tx.shopifyOrder.update({
      where: { id: booking.shopifyOrder.id },
      data: { financialStatus: "PAID" },
    });
    return true;
  }

  return false;
}

export async function createEventPayment(
  shopId: string,
  input: EventPaymentWriteInput,
  db = prisma,
) {
  return db.$transaction(async (tx) => {
    const event = await tx.event.findFirst({
      where: { id: input.eventId, shopId },
      select: { id: true },
    });
    if (!event) return null;

    const created = await tx.eventPayment.create({
      data: {
        shopId,
        eventId: event.id,
        amount: new Prisma.Decimal(input.amount),
        receivedDate: input.receivedDate,
        note: input.note,
      },
    });

    await syncLinkedBookingPaidStatusTx(tx, shopId, event.id);
    return created;
  });
}

export async function deleteEventPayment(
  shopId: string,
  paymentId: string,
  eventId?: string,
  db = prisma,
): Promise<boolean> {
  const existing = await db.eventPayment.findFirst({
    where: {
      id: paymentId,
      shopId,
      ...(eventId ? { eventId } : {}),
    },
    select: { id: true },
  });
  if (!existing) return false;

  await db.eventPayment.delete({ where: { id: existing.id } });
  return true;
}
