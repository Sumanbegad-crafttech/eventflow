import { Decimal } from "decimal.js";
import type { Prisma } from "@prisma/client";
export { mapVendorCategoryToExpenseCategory } from "./format";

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

export function calculateVendorPendingSummary(
  assignments: Array<{
    agreedCharge: DecimalInput;
    vendorCharges: DecimalInput;
    expenseAmounts: DecimalInput[];
  }>,
): { pendingAmount: string; hasPendingPayment: boolean } {
  let totalPending = new Decimal(0);
  for (const a of assignments) {
    const agreed =
      a.agreedCharge !== null && a.agreedCharge !== undefined && a.agreedCharge !== ""
        ? toDecimal(a.agreedCharge)
        : toDecimal(a.vendorCharges);
    const paid = sumDecimals(a.expenseAmounts);
    const diff = agreed.minus(paid);
    if (diff.greaterThan(0)) {
      totalPending = totalPending.plus(diff);
    }
  }
  return {
    pendingAmount: totalPending.toFixed(2),
    hasPendingPayment: totalPending.greaterThan(0),
  };
}

export function shouldRevealProfit(requestOrUrl: Request | URL | string): boolean {
  try {
    const url =
      typeof requestOrUrl === "string"
        ? new URL(requestOrUrl, "http://localhost")
        : requestOrUrl instanceof URL
          ? requestOrUrl
          : new URL(requestOrUrl.url);
    return url.searchParams.get("profit") === "1";
  } catch {
    return false;
  }
}

export interface EventVendorAssignmentInput {
  id: string;
  agreedCharge?: DecimalInput;
  vendorCharges?: DecimalInput;
}

export interface EventExpenseInput {
  amount: DecimalInput;
  eventVendorId?: string | null;
}

export interface VendorPaymentBreakdown {
  eventVendorId: string;
  agreedCharge: string;
  paidSoFar: string;
  pendingAmount: string;
  linkedExpensesCount: number;
  isFullyPaid: boolean;
}

export interface PublicEventMetrics {
  sellingAmount: string;
  taxAmount: string;
  hasTax: boolean;
  revenue: string;
  committedVendorCost: string;
  paidSoFar: string;
  pendingVendorPayments: string;
  effectiveBudget: string;
  budgetSource: "manual" | "vendors";
  budgetSourceLabel: "Budget: manual" | "Budget: from vendors";
  isOverBudget: boolean;
  vendorBreakdowns: VendorPaymentBreakdown[];
}

export interface CustomerPaymentsSummary {
  receivedAmount: string;
  balanceDue: string;
}

/**
 * Computes customer payments received and balance due (gross selling amount minus received).
 * Does NOT affect revenue or profit formulas.
 */
export function calculateCustomerPaymentsSummary(
  sellingAmount: DecimalInput,
  paymentAmounts: DecimalInput[],
): CustomerPaymentsSummary {
  const selling = toDecimal(sellingAmount);
  const received = sumDecimals(paymentAmounts);
  const balanceDue = selling.minus(received);
  return {
    receivedAmount: received.toFixed(2),
    balanceDue: balanceDue.toFixed(2),
  };
}

export interface EventProfitMetrics {
  profitSoFar: string;
  projectedProfit: string;
  isCompleted: boolean;
  profitLabel: string;
  projectedProfitLabel: string;
  profitMarginPct: string | null;
  projectedMarginPct: string | null;
  isNegativeProfit: boolean;
  isNegativeProjectedProfit: boolean;
  isAtRisk: boolean;
}

/**
 * Computes per-vendor agreed charge, paid so far (linked expenses), pending
 * payment (clamped >= 0 per vendor), and event totals.
 */
export function computeEventVendorPayments(
  assignments: EventVendorAssignmentInput[],
  expenses: EventExpenseInput[],
): {
  vendorBreakdowns: VendorPaymentBreakdown[];
  committedVendorCost: Decimal;
  totalPendingVendorPayments: Decimal;
} {
  const paidByAssignment = new Map<string, { total: Decimal; count: number }>();

  for (const ex of expenses) {
    if (!ex.eventVendorId) continue;
    const prev = paidByAssignment.get(ex.eventVendorId) ?? { total: new Decimal(0), count: 0 };
    paidByAssignment.set(ex.eventVendorId, {
      total: prev.total.plus(toDecimal(ex.amount)),
      count: prev.count + 1,
    });
  }

  let committedVendorCost = new Decimal(0);
  let totalPendingVendorPayments = new Decimal(0);

  const vendorBreakdowns: VendorPaymentBreakdown[] = assignments.map((ev) => {
    const rawAgreed =
      ev.agreedCharge !== null && ev.agreedCharge !== undefined
        ? ev.agreedCharge
        : ev.vendorCharges;
    const agreed = Decimal.max(0, toDecimal(rawAgreed));
    const paidInfo = paidByAssignment.get(ev.id) ?? { total: new Decimal(0), count: 0 };
    const pending = Decimal.max(0, agreed.minus(paidInfo.total));

    committedVendorCost = committedVendorCost.plus(agreed);
    totalPendingVendorPayments = totalPendingVendorPayments.plus(pending);

    return {
      eventVendorId: ev.id,
      agreedCharge: agreed.toFixed(2),
      paidSoFar: paidInfo.total.toFixed(2),
      pendingAmount: pending.toFixed(2),
      linkedExpensesCount: paidInfo.count,
      isFullyPaid: pending.eq(0),
    };
  });

  return {
    vendorBreakdowns,
    committedVendorCost,
    totalPendingVendorPayments,
  };
}

/**
 * Computes non-profit financial metrics for a single Event.
 * Excludes all profit/margin fields so routes without `?profit=1` never compute or expose them.
 */
export function calculateEventMetrics(params: {
  sellingAmount: DecimalInput;
  taxAmount?: DecimalInput;
  estimatedBudget: DecimalInput;
  assignments: EventVendorAssignmentInput[];
  expenses: EventExpenseInput[];
}): PublicEventMetrics {
  const selling = toDecimal(params.sellingAmount);
  const tax = Decimal.max(0, toDecimal(params.taxAmount));
  const revenue = selling.minus(tax);
  const manualBudget = toDecimal(params.estimatedBudget);

  const { vendorBreakdowns, committedVendorCost, totalPendingVendorPayments } =
    computeEventVendorPayments(params.assignments, params.expenses);

  const paidSoFar = sumDecimals(params.expenses.map((ex) => ex.amount));

  const useManualBudget = manualBudget.gt(0);
  const effectiveBudget = useManualBudget ? manualBudget : committedVendorCost;
  const budgetSource = useManualBudget ? "manual" : "vendors";
  const budgetSourceLabel = useManualBudget ? "Budget: manual" : "Budget: from vendors";

  return {
    sellingAmount: selling.toFixed(2),
    taxAmount: tax.toFixed(2),
    hasTax: tax.gt(0),
    revenue: revenue.toFixed(2),
    committedVendorCost: committedVendorCost.toFixed(2),
    paidSoFar: paidSoFar.toFixed(2),
    pendingVendorPayments: totalPendingVendorPayments.toFixed(2),
    effectiveBudget: effectiveBudget.toFixed(2),
    budgetSource,
    budgetSourceLabel,
    isOverBudget: paidSoFar.gt(effectiveBudget),
    vendorBreakdowns,
  };
}

/**
 * Computes Profit so far, Projected profit, labels, and Margin % for a single Event.
 * Call ONLY when the user explicitly requests profit (`?profit=1`).
 */
export function calculateEventProfitMetrics(
  publicMetrics: PublicEventMetrics,
  status: string,
): EventProfitMetrics {
  const revenue = toDecimal(publicMetrics.revenue);
  const paidSoFar = toDecimal(publicMetrics.paidSoFar);
  const pendingVendorPayments = toDecimal(publicMetrics.pendingVendorPayments);
  const effectiveBudget = toDecimal(publicMetrics.effectiveBudget);

  const profitSoFar = revenue.minus(paidSoFar);
  const projectedTotalCost = Decimal.max(
    effectiveBudget,
    paidSoFar.plus(pendingVendorPayments),
  );
  const projectedProfit = revenue.minus(projectedTotalCost);

  const hasPositiveRevenue = revenue.gt(0);
  const profitMarginDecimal = hasPositiveRevenue
    ? profitSoFar.div(revenue).times(100)
    : null;
  const projectedMarginDecimal = hasPositiveRevenue
    ? projectedProfit.div(revenue).times(100)
    : null;

  const isCompleted = status === "COMPLETED";
  const isNegativeProfit = profitSoFar.lt(0);
  const isNegativeProjectedProfit = projectedProfit.lt(0);
  const isLowMargin =
    (profitMarginDecimal !== null && profitMarginDecimal.lt(10)) ||
    (projectedMarginDecimal !== null && projectedMarginDecimal.lt(10));

  return {
    profitSoFar: profitSoFar.toFixed(2),
    projectedProfit: projectedProfit.toFixed(2),
    isCompleted,
    profitLabel: isCompleted ? "Final profit" : "Profit so far (provisional)",
    projectedProfitLabel: "Projected profit",
    profitMarginPct: profitMarginDecimal !== null ? profitMarginDecimal.toFixed(1) : null,
    projectedMarginPct:
      projectedMarginDecimal !== null ? projectedMarginDecimal.toFixed(1) : null,
    isNegativeProfit,
    isNegativeProjectedProfit,
    isAtRisk:
      publicMetrics.isOverBudget ||
      isNegativeProfit ||
      isNegativeProjectedProfit ||
      isLowMargin,
  };
}

export interface DashboardEventFinanceInput {
  id: string;
  name: string;
  status: string;
  sellingAmount: DecimalInput;
  taxAmount?: DecimalInput;
  estimatedBudget: DecimalInput;
  assignments: Array<EventVendorAssignmentInput & { vendorId?: string }>;
  expenses: EventExpenseInput[];
  payments?: Array<{ amount: DecimalInput }>;
}

export interface DashboardPublicFinanceSummary {
  totalRevenue: string;
  totalExpensesPaid: string;
  pendingVendorPayments: string;
  pendingVendorsCount: number;
  balanceDue: string;
}

export interface DashboardRiskEvent {
  eventId: string;
  eventName: string;
  status: string;
  revenue: string;
  profitSoFar: string;
  projectedProfit: string;
  profitMarginPct: string | null;
  isOverBudget: boolean;
  reasons: string[];
}

export interface DashboardProfitFinanceSummary {
  actualProfit: string;
  projectedProfit: string;
  eventsAtRisk: DashboardRiskEvent[];
}

export function calculateDashboardPublicFinanceSummary(
  events: DashboardEventFinanceInput[],
): DashboardPublicFinanceSummary {
  let totalRevenue = new Decimal(0);
  let totalExpensesPaid = new Decimal(0);
  let pendingVendorPayments = new Decimal(0);
  let totalBalanceDue = new Decimal(0);
  const pendingVendorKeySet = new Set<string>();

  for (const ev of events) {
    if (ev.status === "CANCELLED") continue;
    const metrics = calculateEventMetrics({
      sellingAmount: ev.sellingAmount,
      taxAmount: ev.taxAmount,
      estimatedBudget: ev.estimatedBudget,
      assignments: ev.assignments,
      expenses: ev.expenses,
    });
    const paymentSummary = calculateCustomerPaymentsSummary(
      ev.sellingAmount,
      (ev.payments ?? []).map((p) => p.amount),
    );
    totalRevenue = totalRevenue.plus(toDecimal(metrics.revenue));
    totalExpensesPaid = totalExpensesPaid.plus(toDecimal(metrics.paidSoFar));
    pendingVendorPayments = pendingVendorPayments.plus(
      toDecimal(metrics.pendingVendorPayments),
    );
    totalBalanceDue = totalBalanceDue.plus(toDecimal(paymentSummary.balanceDue));
    metrics.vendorBreakdowns.forEach((vb, idx) => {
      if (toDecimal(vb.pendingAmount).gt(0)) {
        const key = ev.assignments[idx]?.vendorId ?? vb.eventVendorId;
        pendingVendorKeySet.add(key);
      }
    });
  }

  return {
    totalRevenue: totalRevenue.toFixed(2),
    totalExpensesPaid: totalExpensesPaid.toFixed(2),
    pendingVendorPayments: pendingVendorPayments.toFixed(2),
    pendingVendorsCount: pendingVendorKeySet.size,
    balanceDue: totalBalanceDue.toFixed(2),
  };
}

/**
 * Computes Dashboard Actual Profit (Profit so far sum), Projected Profit sum, and
 * Events at Risk across non-cancelled events. Call ONLY when `?profit=1`.
 */
export function calculateDashboardProfitSummary(
  events: DashboardEventFinanceInput[],
): DashboardProfitFinanceSummary {
  let actualProfit = new Decimal(0);
  let projectedProfit = new Decimal(0);
  const eventsAtRisk: DashboardRiskEvent[] = [];

  for (const ev of events) {
    if (ev.status === "CANCELLED") continue;
    const pub = calculateEventMetrics({
      sellingAmount: ev.sellingAmount,
      taxAmount: ev.taxAmount,
      estimatedBudget: ev.estimatedBudget,
      assignments: ev.assignments,
      expenses: ev.expenses,
    });
    const prof = calculateEventProfitMetrics(pub, ev.status);

    actualProfit = actualProfit.plus(toDecimal(prof.profitSoFar));
    projectedProfit = projectedProfit.plus(toDecimal(prof.projectedProfit));

    if (prof.isAtRisk) {
      const reasons: string[] = [];
      if (prof.isNegativeProfit || prof.isNegativeProjectedProfit) {
        reasons.push("Negative profit");
      }
      if (
        (prof.profitMarginPct !== null && Number(prof.profitMarginPct) < 10) ||
        (prof.projectedMarginPct !== null && Number(prof.projectedMarginPct) < 10)
      ) {
        reasons.push("Low margin (< 10%)");
      }
      if (pub.isOverBudget) {
        reasons.push("Over budget");
      }
      eventsAtRisk.push({
        eventId: ev.id,
        eventName: ev.name,
        status: ev.status,
        revenue: pub.revenue,
        profitSoFar: prof.profitSoFar,
        projectedProfit: prof.projectedProfit,
        profitMarginPct: prof.profitMarginPct,
        isOverBudget: pub.isOverBudget,
        reasons,
      });
    }
  }

  return {
    actualProfit: actualProfit.toFixed(2),
    projectedProfit: projectedProfit.toFixed(2),
    eventsAtRisk,
  };
}

// Legacy helpers preserved temporarily until Batch 4 switches Dashboard routes.
export interface EventFinancialSummary {
  sellingAmount: string;
  estimatedBudget: string;
  actualExpenses: string;
  estimatedProfit: string;
  actualProfit: string;
  agreedVendorCharges: string;
}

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
