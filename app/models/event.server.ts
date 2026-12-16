import { EventStatus, Prisma } from "@prisma/client";
import type { Event } from "@prisma/client";
import type { z } from "zod";
import prisma from "../db.server";
import { getUtcDayBounds } from "../lib/format";
import { hasPlanFeature, resolveEffectivePlanKey } from "../lib/plans";
import { assertActiveEventLimitTx, PlanLimitError } from "./billing.server";
import { createDefaultTasksForEventTx } from "./default-tasks.server";
import type {
  assignVendorSchema,
  createEventSchema,
  updateEventSchema,
  updateEventVendorSchema,
} from "../lib/validation.server";

export type CreateEventInput = Omit<
  z.infer<typeof createEventSchema>,
  "taxAmount" | "startTime"
> & {
  taxAmount?: string;
  startTime?: string | null;
};
export type UpdateEventInput = Omit<
  z.infer<typeof updateEventSchema>,
  "taxAmount" | "startTime"
> & {
  taxAmount?: string;
  startTime?: string | null;
};
export type AssignVendorInput = z.infer<typeof assignVendorSchema>;
export type UpdateEventVendorInput = z.infer<typeof updateEventVendorSchema>;

export async function createEvent(
  shopId: string,
  currencyCode: string,
  input: CreateEventInput,
  db = prisma,
) {
  return db.$transaction(async (tx) => {
    const limitCheck = await assertActiveEventLimitTx(tx, shopId);
    if (!limitCheck.allowed) {
      throw new PlanLimitError(
        "ACTIVE_EVENTS_LIMIT",
        limitCheck.planKey,
        limitCheck.used,
        limitCheck.limit,
        limitCheck.message,
      );
    }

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

    const createdEvent = await tx.event.create({
      data: {
        shopId,
        customerId: resolvedCustomerId,
        name: input.name,
        eventType: input.eventType,
        eventDate: input.eventDate,
        startTime: input.startTime ?? null,
        eventLocation: input.eventLocation,
        guestCount: input.guestCount,
        packageTitle: input.packageTitle,
        sellingAmount: new Prisma.Decimal(input.sellingAmount),
        taxAmount: new Prisma.Decimal(input.taxAmount ?? "0.00"),
        estimatedBudget: new Prisma.Decimal(input.estimatedBudget),
        currencyCode,
        status: input.status,
        notes: input.notes,
      },
    });

    const shopConfig = await tx.shop.findUnique({
      where: { id: shopId },
      select: { autoCreateDefaultTasks: true, ianaTimezone: true },
    });
    if (
      shopConfig?.autoCreateDefaultTasks !== false &&
      hasPlanFeature(limitCheck.planKey, "defaultTasks")
    ) {
      await createDefaultTasksForEventTx(tx, {
        shopId,
        eventId: createdEvent.id,
        eventType: createdEvent.eventType,
        eventDate: createdEvent.eventDate,
        ianaTimezone: shopConfig?.ianaTimezone,
      });
    }

    return createdEvent;
  });
}

export interface VendorDateConflict {
  vendorId: string;
  vendorName: string;
  conflictEventId: string;
  conflictEventName: string;
  conflictEventDate: Date;
}

async function findVendorDateConflicts(
  tx: Prisma.TransactionClient,
  params: {
    shopId: string;
    vendorIds: string[];
    targetDate: Date;
    excludeEventId?: string;
  },
): Promise<VendorDateConflict[]> {
  if (params.vendorIds.length === 0) {
    return [];
  }
  const { dayStart, dayEnd } = getUtcDayBounds(params.targetDate);
  const rows = await tx.eventVendor.findMany({
    where: {
      shopId: params.shopId,
      vendorId: { in: params.vendorIds },
      event: {
        ...(params.excludeEventId ? { id: { not: params.excludeEventId } } : {}),
        status: { not: "CANCELLED" },
        eventDate: { gte: dayStart, lte: dayEnd },
      },
    },
    orderBy: [{ vendor: { vendorName: "asc" } }, { createdAt: "asc" }],
    include: {
      vendor: { select: { id: true, vendorName: true } },
      event: { select: { id: true, name: true, eventDate: true } },
    },
  });

  return rows.map((r) => ({
    vendorId: r.vendor.id,
    vendorName: r.vendor.vendorName,
    conflictEventId: r.event.id,
    conflictEventName: r.event.name,
    conflictEventDate: r.event.eventDate,
  }));
}

async function lockVendorRows(
  tx: Prisma.TransactionClient,
  shopId: string,
  vendorIds: string[],
) {
  const uniqueSorted = Array.from(new Set(vendorIds)).sort();
  if (uniqueSorted.length === 0) return;
  await tx.$queryRaw`SELECT id FROM "Vendor" WHERE "shopId" = ${shopId} AND id IN (${Prisma.join(uniqueSorted)}) ORDER BY id ASC FOR UPDATE`;
}

export type UpdateEventResult =
  | { status: "updated"; event: Event }
  | { status: "not_found" }
  | { status: "vendor_date_conflict"; conflicts: VendorDateConflict[] }
  | { status: "plan_limit_reached"; message: string; limit: number; used: number };

export async function updateEvent(
  shopId: string,
  eventId: string,
  input: UpdateEventInput,
  db = prisma,
): Promise<UpdateEventResult> {
  return db.$transaction(async (tx) => {
    const existing = await tx.event.findFirst({
      where: { id: eventId, shopId },
      select: {
        id: true,
        status: true,
        eventVendors: { select: { vendorId: true } },
        shop: { select: { subscriptionPlanKey: true, subscriptionStatus: true } },
      },
    });
    if (!existing) {
      return { status: "not_found" };
    }

    const isReopening =
      (existing.status === "COMPLETED" || existing.status === "CANCELLED") &&
      input.status !== "COMPLETED" &&
      input.status !== "CANCELLED";

    let effectivePlanKey = resolveEffectivePlanKey(
      existing.shop.subscriptionPlanKey,
      existing.shop.subscriptionStatus,
    );
    if (isReopening) {
      const limitCheck = await assertActiveEventLimitTx(tx, shopId);
      effectivePlanKey = limitCheck.planKey;
      if (!limitCheck.allowed) {
        return {
          status: "plan_limit_reached",
          message: limitCheck.message,
          limit: limitCheck.limit,
          used: limitCheck.used,
        };
      }
    }

    const assignedVendorIds = existing.eventVendors.map((ev) => ev.vendorId);
    if (
      input.status !== "CANCELLED" &&
      assignedVendorIds.length > 0 &&
      hasPlanFeature(effectivePlanKey, "vendorAvailability")
    ) {
      await lockVendorRows(tx, shopId, assignedVendorIds);
      const conflicts = await findVendorDateConflicts(tx, {
        shopId,
        vendorIds: assignedVendorIds,
        targetDate: input.eventDate,
        excludeEventId: existing.id,
      });
      if (conflicts.length > 0) {
        return { status: "vendor_date_conflict", conflicts };
      }
    }

    const updated = await tx.event.update({
      where: { id: existing.id },
      data: {
        name: input.name,
        eventType: input.eventType,
        eventDate: input.eventDate,
        startTime: input.startTime ?? null,
        eventLocation: input.eventLocation,
        guestCount: input.guestCount,
        packageTitle: input.packageTitle,
        sellingAmount: new Prisma.Decimal(input.sellingAmount),
        taxAmount: new Prisma.Decimal(input.taxAmount ?? "0.00"),
        estimatedBudget: new Prisma.Decimal(input.estimatedBudget),
        status: input.status,
        notes: input.notes,
      },
    });
    return { status: "updated", event: updated };
  });
}

export type UpdateEventStatusResult =
  | { status: "updated" }
  | { status: "not_found" }
  | { status: "vendor_date_conflict"; conflicts: VendorDateConflict[] }
  | { status: "plan_limit_reached"; message: string; limit: number; used: number };

export async function updateEventStatus(
  shopId: string,
  eventId: string,
  status: EventStatus,
  db = prisma,
): Promise<UpdateEventStatusResult> {
  return db.$transaction(async (tx) => {
    const existing = await tx.event.findFirst({
      where: { id: eventId, shopId },
      select: {
        id: true,
        status: true,
        eventDate: true,
        eventVendors: { select: { vendorId: true } },
        shop: { select: { subscriptionPlanKey: true, subscriptionStatus: true } },
      },
    });
    if (!existing) {
      return { status: "not_found" };
    }

    const isReopening =
      (existing.status === "COMPLETED" || existing.status === "CANCELLED") &&
      status !== "COMPLETED" &&
      status !== "CANCELLED";

    let effectivePlanKey = resolveEffectivePlanKey(
      existing.shop.subscriptionPlanKey,
      existing.shop.subscriptionStatus,
    );
    if (isReopening) {
      const limitCheck = await assertActiveEventLimitTx(tx, shopId);
      effectivePlanKey = limitCheck.planKey;
      if (!limitCheck.allowed) {
        return {
          status: "plan_limit_reached",
          message: limitCheck.message,
          limit: limitCheck.limit,
          used: limitCheck.used,
        };
      }
    }

    const assignedVendorIds = existing.eventVendors.map((ev) => ev.vendorId);
    if (
      status !== "CANCELLED" &&
      assignedVendorIds.length > 0 &&
      hasPlanFeature(effectivePlanKey, "vendorAvailability")
    ) {
      await lockVendorRows(tx, shopId, assignedVendorIds);
      const conflicts = await findVendorDateConflicts(tx, {
        shopId,
        vendorIds: assignedVendorIds,
        targetDate: existing.eventDate,
        excludeEventId: existing.id,
      });
      if (conflicts.length > 0) {
        return { status: "vendor_date_conflict", conflicts };
      }
    }

    await tx.event.updateMany({
      where: { id: existing.id, shopId },
      data: { status },
    });
    return { status: "updated" };
  });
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
  | { status: "already_assigned" }
  | {
      status: "date_conflict";
      vendorName: string;
      conflictEventName: string;
      conflictEventDate: Date;
    };

export async function assignVendorToEvent(
  shopId: string,
  currencyCode: string,
  eventId: string,
  input: AssignVendorInput,
  db = prisma,
): Promise<AssignVendorResult> {
  return db.$transaction(async (tx) => {
    const [event, vendor] = await Promise.all([
      tx.event.findFirst({
        where: { id: eventId, shopId },
        select: {
          id: true,
          eventDate: true,
          status: true,
          shop: { select: { subscriptionPlanKey: true, subscriptionStatus: true } },
        },
      }),
      tx.vendor.findFirst({
        where: { id: input.vendorId, shopId },
        select: { id: true, vendorName: true, charges: true },
      }),
    ]);

    if (!event || !vendor) {
      return { status: "not_found" };
    }

    // Serialize concurrent assignment requests for this vendor so two quick clicks cannot double-book.
    await lockVendorRows(tx, shopId, [vendor.id]);

    const existing = await tx.eventVendor.findUnique({
      where: { eventId_vendorId: { eventId: event.id, vendorId: vendor.id } },
      select: { id: true },
    });
    if (existing) {
      return { status: "already_assigned" };
    }

    const effectivePlanKey = resolveEffectivePlanKey(
      event.shop.subscriptionPlanKey,
      event.shop.subscriptionStatus,
    );
    if (
      event.status !== "CANCELLED" &&
      hasPlanFeature(effectivePlanKey, "vendorAvailability")
    ) {
      const conflicts = await findVendorDateConflicts(tx, {
        shopId,
        vendorIds: [vendor.id],
        targetDate: event.eventDate,
        excludeEventId: event.id,
      });
      if (conflicts.length > 0) {
        const first = conflicts[0];
        return {
          status: "date_conflict",
          vendorName: first.vendorName,
          conflictEventName: first.conflictEventName,
          conflictEventDate: first.conflictEventDate,
        };
      }
    }

    await tx.eventVendor.create({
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
  });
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

export async function removeVendorFromEventWithSummary(
  shopId: string,
  eventId: string,
  eventVendorId: string,
  db = prisma,
): Promise<{ removed: boolean; preservedExpensesCount: number }> {
  return db.$transaction(async (tx) => {
    const existing = await tx.eventVendor.findFirst({
      where: { id: eventVendorId, eventId, shopId },
      select: { id: true },
    });
    if (!existing) {
      return { removed: false, preservedExpensesCount: 0 };
    }

    const preservedExpensesCount = await tx.expense.count({
      where: { shopId, eventVendorId: existing.id },
    });

    await tx.eventVendor.delete({
      where: { id: existing.id },
    });

    return { removed: true, preservedExpensesCount };
  });
}

export async function updateEventNotes(
  shopId: string,
  eventId: string,
  notes: string | null,
  db = prisma,
): Promise<boolean> {
  const result = await db.event.updateMany({
    where: { id: eventId, shopId },
    data: { notes },
  });
  return result.count > 0;
}
