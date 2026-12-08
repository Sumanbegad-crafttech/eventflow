import { Decimal } from "decimal.js";
import type { Prisma } from "@prisma/client";

export type DecimalInput = Prisma.Decimal | Decimal | string | number | null | undefined;

export function toDecimal(value: DecimalInput): Decimal {
  if (value === null || value === undefined || value === "") {
    return new Decimal(0);
  }
  return new Decimal(value.toString());
}

export function sumDecimals(values: DecimalInput[]): Decimal {
  return values.reduce<Decimal>((acc, val) => acc.plus(toDecimal(val)), new Decimal(0));
}

export interface EventFinancialSummary {
  sellingAmount: string;
  estimatedBudget: string;
  actualExpenses: string;
  estimatedProfit: string;
  actualProfit: string;
  agreedVendorCharges: string;
}

/**
 * Computes Decimal-safe financial metrics for a single Event.
 * Estimated Profit = Selling Amount - Estimated Budget (estimated expenses)
 * Actual Profit    = Selling Amount - Sum of recorded Expenses
 */
export function calculateEventFinancials(params: {
  sellingAmount: DecimalInput;
  estimatedBudget: DecimalInput;
  expenseAmounts: DecimalInput[];
  agreedVendorCharges: DecimalInput[];
}): EventFinancialSummary {
  const selling = toDecimal(params.sellingAmount);
  const estimatedBudget = toDecimal(params.estimatedBudget);
  const actualExpenses = sumDecimals(params.expenseAmounts);
  const vendorCharges = sumDecimals(params.agreedVendorCharges);

  const estimatedProfit = selling.minus(estimatedBudget);
  const actualProfit = selling.minus(actualExpenses);

  return {
    sellingAmount: selling.toFixed(2),
    estimatedBudget: estimatedBudget.toFixed(2),
    actualExpenses: actualExpenses.toFixed(2),
    estimatedProfit: estimatedProfit.toFixed(2),
    actualProfit: actualProfit.toFixed(2),
    agreedVendorCharges: vendorCharges.toFixed(2),
  };
}

/**
 * Computes total Estimated Profit across non-cancelled Events:
 * sum(sellingAmount - estimatedBudget) for events where status != CANCELLED.
 */
export function calculateDashboardEstimatedProfit(
  events: Array<{
    status: string;
    sellingAmount: DecimalInput;
    estimatedBudget: DecimalInput;
  }>,
): string {
  const total = events
    .filter((ev) => ev.status !== "CANCELLED")
    .reduce<Decimal>((acc, ev) => {
      const selling = toDecimal(ev.sellingAmount);
      const budget = toDecimal(ev.estimatedBudget);
      return acc.plus(selling.minus(budget));
    }, new Decimal(0));

  return total.toFixed(2);
}
