import { Prisma } from "@prisma/client";
import type { z } from "zod";
import prisma from "../db.server";
import type { expenseFormSchema } from "../lib/validation.server";

export type ExpenseInput = z.infer<typeof expenseFormSchema>;

export async function createExpense(
  shopId: string,
  currencyCode: string,
  input: ExpenseInput,
  db = prisma,
) {
  const event = await db.event.findFirst({
    where: { id: input.eventId, shopId },
    select: { id: true },
  });
  if (!event) {
    return null;
  }

  return db.expense.create({
    data: {
      shopId,
      eventId: event.id,
      title: input.title,
      category: input.category,
      amount: new Prisma.Decimal(input.amount),
      currencyCode,
      expenseDate: input.expenseDate,
      description: input.description,
    },
  });
}

export async function updateExpense(
  shopId: string,
  expenseId: string,
  input: ExpenseInput,
  db = prisma,
) {
  const [existing, targetEvent] = await Promise.all([
    db.expense.findFirst({ where: { id: expenseId, shopId }, select: { id: true } }),
    db.event.findFirst({ where: { id: input.eventId, shopId }, select: { id: true } }),
  ]);
  if (!existing || !targetEvent) {
    return null;
  }

  return db.expense.update({
    where: { id: existing.id },
    data: {
      eventId: targetEvent.id,
      title: input.title,
      category: input.category,
      amount: new Prisma.Decimal(input.amount),
      expenseDate: input.expenseDate,
      description: input.description,
    },
  });
}

export async function deleteExpense(shopId: string, expenseId: string, db = prisma) {
  const result = await db.expense.deleteMany({
    where: { id: expenseId, shopId },
  });
  return result.count > 0;
}
