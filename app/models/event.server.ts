import { EventStatus, Prisma } from "@prisma/client";
import type { z } from "zod";
import prisma from "../db.server";
import type {
  assignVendorSchema,
  createEventSchema,
  updateEventSchema,
  updateEventVendorSchema,
} from "../lib/validation.server";

export type CreateEventInput = z.infer<typeof createEventSchema>;
export type UpdateEventInput = z.infer<typeof updateEventSchema>;
export type AssignVendorInput = z.infer<typeof assignVendorSchema>;
export type UpdateEventVendorInput = z.infer<typeof updateEventVendorSchema>;

export async function createEvent(
  shopId: string,
  currencyCode: string,
  input: CreateEventInput,
  db = prisma,
) {
  return db.$transaction(async (tx) => {
    let resolvedCustomerId = input.customerId;

    if (resolvedCustomerId) {
      const customer = await tx.customer.findFirst({
        where: { id: resolvedCustomerId, shopId },
        select: { id: true },
      });
      if (!customer) {
        throw new Response("Selected customer not found for this shop", { status: 404 });
      }
    } else if (input.customerEmail) {
      const existingByEmail = await tx.customer.findUnique({
        where: { shopId_email: { shopId, email: input.customerEmail } },
        select: { id: true },
      });
      if (existingByEmail) {
        resolvedCustomerId = existingByEmail.id;
      } else {
        const created = await tx.customer.create({
          data: {
            shopId,
            fullName: input.customerName.trim(),
            email: input.customerEmail,
            phone: input.customerPhone,
          },
          select: { id: true },
        });
        resolvedCustomerId = created.id;
      }
    } else {
      const created = await tx.customer.create({
        data: {
          shopId,
          fullName: input.customerName.trim(),
          email: null,
          phone: input.customerPhone,
        },
        select: { id: true },
      });
      resolvedCustomerId = created.id;
    }

    return tx.event.create({
      data: {
        shopId,
        customerId: resolvedCustomerId,
        name: input.name,
        eventType: input.eventType,
        eventDate: input.eventDate,
        eventLocation: input.eventLocation,
        guestCount: input.guestCount,
        packageTitle: input.packageTitle,
        sellingAmount: new Prisma.Decimal(input.sellingAmount),
        estimatedBudget: new Prisma.Decimal(input.estimatedBudget),
        currencyCode,
        status: input.status,
        notes: input.notes,
      },
    });
  });
}

export async function updateEvent(
  shopId: string,
  eventId: string,
  input: UpdateEventInput,
  db = prisma,
) {
  const existing = await db.event.findFirst({
    where: { id: eventId, shopId },
    select: { id: true },
  });
  if (!existing) {
    return null;
  }

  return db.event.update({
    where: { id: existing.id },
    data: {
      name: input.name,
      eventType: input.eventType,
      eventDate: input.eventDate,
      eventLocation: input.eventLocation,
      guestCount: input.guestCount,
      packageTitle: input.packageTitle,
      sellingAmount: new Prisma.Decimal(input.sellingAmount),
      estimatedBudget: new Prisma.Decimal(input.estimatedBudget),
      status: input.status,
      notes: input.notes,
    },
  });
}

export async function updateEventStatus(
  shopId: string,
  eventId: string,
  status: EventStatus,
  db = prisma,
) {
  const result = await db.event.updateMany({
    where: { id: eventId, shopId },
    data: { status },
  });
  return result.count > 0;
}

export async function deleteEvent(shopId: string, eventId: string, db = prisma) {
  return db.$transaction(async (tx) => {
    const result = await tx.event.deleteMany({
      where: { id: eventId, shopId },
    });
    return result.count > 0;
  });
}

export type AssignVendorResult =
  | { status: "assigned" }
  | { status: "not_found" }
  | { status: "already_assigned" };

export async function assignVendorToEvent(
  shopId: string,
  currencyCode: string,
  eventId: string,
  input: AssignVendorInput,
  db = prisma,
): Promise<AssignVendorResult> {
  const [event, vendor] = await Promise.all([
    db.event.findFirst({ where: { id: eventId, shopId }, select: { id: true } }),
    db.vendor.findFirst({
      where: { id: input.vendorId, shopId },
      select: { id: true, charges: true },
    }),
  ]);

  if (!event || !vendor) {
    return { status: "not_found" };
  }

  const existing = await db.eventVendor.findUnique({
    where: { eventId_vendorId: { eventId: event.id, vendorId: vendor.id } },
    select: { id: true },
  });
  if (existing) {
    return { status: "already_assigned" };
  }

  await db.eventVendor.create({
    data: {
      shopId,
      eventId: event.id,
      vendorId: vendor.id,
      agreedCharge:
        input.agreedCharge !== null
          ? new Prisma.Decimal(input.agreedCharge)
          : vendor.charges,
      currencyCode,
      notes: input.notes,
    },
  });

  return { status: "assigned" };
}

export async function updateEventVendor(
  shopId: string,
  eventId: string,
  input: UpdateEventVendorInput,
  db = prisma,
) {
  const result = await db.eventVendor.updateMany({
    where: { id: input.eventVendorId, eventId, shopId },
    data: {
      agreedCharge:
        input.agreedCharge !== null ? new Prisma.Decimal(input.agreedCharge) : null,
      notes: input.notes,
    },
  });
  return result.count > 0;
}

export async function removeVendorFromEvent(
  shopId: string,
  eventId: string,
  eventVendorId: string,
  db = prisma,
) {
  const result = await db.eventVendor.deleteMany({
    where: { id: eventVendorId, eventId, shopId },
  });
  return result.count > 0;
}
