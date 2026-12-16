import { Prisma } from "@prisma/client";
import prisma from "../db.server";
import type { z } from "zod";
import type { vendorFormSchema } from "../lib/validation.server";
import { assertVendorLimitTx, PlanLimitError } from "./billing.server";

export type VendorInput = z.infer<typeof vendorFormSchema>;

export async function createVendor(
  shopId: string,
  currencyCode: string,
  input: VendorInput,
  db = prisma,
) {
  return db.$transaction(async (tx) => {
    const limitCheck = await assertVendorLimitTx(tx, shopId);
    if (!limitCheck.allowed) {
      throw new PlanLimitError(
        "VENDORS_LIMIT",
        limitCheck.planKey,
        limitCheck.used,
        limitCheck.limit,
        limitCheck.message,
      );
    }

    return tx.vendor.create({
      data: {
        shopId,
        vendorName: input.vendorName,
        businessName: input.businessName,
        contactNumber: input.contactNumber,
        email: input.email,
        serviceCategory: input.serviceCategory,
        charges: new Prisma.Decimal(input.charges),
        currencyCode,
        notes: input.notes,
      },
    });
  });
}

export async function updateVendor(
  shopId: string,
  vendorId: string,
  input: VendorInput,
  db = prisma,
) {
  const existing = await db.vendor.findFirst({
    where: { id: vendorId, shopId },
    select: { id: true },
  });
  if (!existing) {
    return null;
  }

  return db.vendor.update({
    where: { id: existing.id },
    data: {
      vendorName: input.vendorName,
      businessName: input.businessName,
      contactNumber: input.contactNumber,
      email: input.email,
      serviceCategory: input.serviceCategory,
      charges: new Prisma.Decimal(input.charges),
      notes: input.notes,
    },
  });
}

export type DeleteVendorResult =
  | { status: "deleted" }
  | { status: "not_found" }
  | { status: "assigned"; assignmentCount: number };

export async function deleteVendor(
  shopId: string,
  vendorId: string,
  db = prisma,
): Promise<DeleteVendorResult> {
  const existing = await db.vendor.findFirst({
    where: { id: vendorId, shopId },
    select: { id: true },
  });
  if (!existing) {
    return { status: "not_found" };
  }

  const assignmentCount = await db.eventVendor.count({
    where: { shopId, vendorId: existing.id },
  });
  if (assignmentCount > 0) {
    return { status: "assigned", assignmentCount };
  }

  const result = await db.vendor.deleteMany({
    where: { id: existing.id, shopId },
  });
  return result.count > 0 ? { status: "deleted" } : { status: "not_found" };
}
