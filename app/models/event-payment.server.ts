import { Prisma } from "@prisma/client";
import prisma from "../db.server";

export interface EventPaymentWriteInput {
  eventId: string;
  amount: string;
  receivedDate: Date;
  note: string | null;
}

export async function createEventPayment(
  shopId: string,
  input: EventPaymentWriteInput,
  db = prisma,
) {
  const event = await db.event.findFirst({
    where: { id: input.eventId, shopId },
    select: { id: true },
  });
  if (!event) return null;

  return db.eventPayment.create({
    data: {
      shopId,
      eventId: event.id,
      amount: new Prisma.Decimal(input.amount),
      receivedDate: input.receivedDate,
      note: input.note,
    },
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
