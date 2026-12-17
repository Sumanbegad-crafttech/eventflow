import prisma from "../db.server";
import { getDaysUntilLabel, getGreeting } from "../lib/display-helpers";
import {
  getPlanDefinition,
  getPlanFeatureFlags,
  getUsageProgress,
  resolveEffectivePlanKey,
} from "../lib/plans";
import { buildSetupChecklist } from "./shop-setup.server";
import {
  calculateDashboardProfitSummary,
  calculateDashboardPublicFinanceSummary,
  type DashboardEventFinanceInput,
} from "../lib/finance.server";
import {
  EVENT_STATUS_LABELS,
  EXPENSE_CATEGORY_LABELS,
  formatDate,
  formatStartTime,
  getShopTodayStartUtc,
} from "../lib/format";
import type { CategoryDatum, MonthlyDatum, StatusDatum } from "../components/MiniCharts";

const EXPENSE_CHART_TONES: Record<string, CategoryDatum["tone"]> = {
  DECORATION: "info",
  CATERING: "warm",
  PHOTOGRAPHY: "accent",
  TRANSPORTATION: "warning",
  VENUE: "success",
  OTHER: "neutral",
};

const EVENT_STATUS_CHART_COLORS: Record<string, string> = {
  NEW: "var(--ef-border-strong)",
  CONFIRMED: "var(--ef-accent)",
  IN_PROGRESS: "var(--ef-info)",
  COMPLETED: "var(--ef-success)",
  CANCELLED: "var(--ef-neutral)",
};

function buildLastSixMonthBuckets(todayStart: Date): Array<{ key: string; label: string }> {
  const buckets: Array<{ key: string; label: string }> = [];
  const baseYear = todayStart.getUTCFullYear();
  const baseMonth = todayStart.getUTCMonth();

  for (let offset = 5; offset >= 0; offset--) {
    const d = new Date(Date.UTC(baseYear, baseMonth - offset, 1));
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    const label = new Intl.DateTimeFormat("en-US", {
      month: "short",
      timeZone: "UTC",
    }).format(d);
    buckets.push({ key, label });
  }
  return buckets;
}

function getMonthKeyInTimezone(date: Date, ianaTimezone: string | null | undefined): string {
  const tz = ianaTimezone || "UTC";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      timeZone: tz,
    }).formatToParts(date);
    const y = parts.find((p) => p.type === "year")?.value ?? "1970";
    const m = parts.find((p) => p.type === "month")?.value ?? "01";
    return `${y}-${m}`;
  } catch {
    return date.toISOString().slice(0, 7);
  }
}

export async function getDashboardData(
  shopId: string,
  ianaTimezone: string | null | undefined,
  db = prisma,
  now = new Date(),
  options: { includeProfit?: boolean } = {},
) {
  const includeProfit = options.includeProfit === true;
  const todayStart = getShopTodayStartUtc(ianaTimezone, now);
  const next7DaysEnd = new Date(todayStart.getTime() + 7 * 24 * 60 * 60 * 1000);
  const next14DaysEnd = new Date(todayStart.getTime() + 14 * 24 * 60 * 60 * 1000);
  const monthBuckets = buildLastSixMonthBuckets(todayStart);
  const sixMonthsStart = new Date(`${monthBuckets[0].key}-01T00:00:00.000Z`);

  const [
    shopRow,
    totalBookings,
    pendingBookings,
    reviewedBookingsCount,
    totalEvents,
    upcomingEventsCount,
    completedEventsCount,
    pendingTasksCount,
    overdueTasksCount,
    eventsNext7DaysCount,
    totalVendors,
    activeEventsUsageCount,
    nonCancelledEventsFinance,
    recentBookings,
    recentEvents,
    upcomingEvents,
    upcomingCalendarEvents,
    pendingTasks,
    recentExpenses,
    bookingsLast6Months,
    expensesGroupedByCategory,
    eventsGroupedByStatus,
    pendingBookingsPreview,
  ] = await Promise.all([
    db.shop.findUnique({
      where: { id: shopId },
      select: {
        shopDomain: true,
        setupDismissed: true,
        setupThemeBlockDone: true,
        setupProductTaggedDone: true,
        setupTestOrderDone: true,
        subscriptionPlanKey: true,
        subscriptionStatus: true,
        subscriptionInterval: true,
        subscriptionTrialEndsAt: true,
      },
    }),
    db.booking.count({ where: { shopId } }),
    db.booking.count({ where: { shopId, status: "PENDING" } }),
    db.booking.count({ where: { shopId, status: { not: "PENDING" } } }),
    db.event.count({ where: { shopId } }),
    db.event.count({
      where: {
        shopId,
        eventDate: { gte: todayStart },
        status: { notIn: ["COMPLETED", "CANCELLED"] },
      },
    }),
    db.event.count({ where: { shopId, status: "COMPLETED" } }),
    db.task.count({ where: { shopId, status: { not: "COMPLETED" } } }),
    db.task.count({
      where: { shopId, status: { not: "COMPLETED" }, dueDate: { lt: todayStart } },
    }),
    db.event.count({
      where: {
        shopId,
        eventDate: { gte: todayStart, lt: next7DaysEnd },
        status: { notIn: ["COMPLETED", "CANCELLED"] },
      },
    }),
    db.vendor.count({ where: { shopId } }),
    db.event.count({
      where: {
        shopId,
        status: { notIn: ["COMPLETED", "CANCELLED"] },
      },
    }),
    db.event.findMany({
      where: { shopId, status: { not: "CANCELLED" } },
      select: {
        id: true,
        name: true,
        status: true,
        sellingAmount: true,
        taxAmount: true,
        estimatedBudget: true,
        eventVendors: {
          select: {
            id: true,
            vendorId: true,
            agreedCharge: true,
            vendor: { select: { charges: true } },
          },
        },
        expenses: {
          select: {
            amount: true,
            eventVendorId: true,
          },
        },
        eventPayments: {
          select: {
            amount: true,
          },
        },
      },
    }),
    db.booking.findMany({
      where: { shopId },
      orderBy: { createdAt: "desc" },
      take: 5,
      include: { shopifyOrder: { select: { orderName: true } } },
    }),
    db.event.findMany({
      where: { shopId },
      orderBy: { createdAt: "desc" },
      take: 5,
      include: { customer: { select: { fullName: true } } },
    }),
    db.event.findMany({
      where: {
        shopId,
        eventDate: { gte: todayStart },
        status: { notIn: ["COMPLETED", "CANCELLED"] },
      },
      orderBy: { eventDate: "asc" },
      take: 10,
      include: { customer: { select: { fullName: true } } },
    }),
    db.event.findMany({
      where: {
        shopId,
        eventDate: { gte: todayStart, lt: next14DaysEnd },
        status: { not: "CANCELLED" },
      },
      orderBy: [{ eventDate: "asc" }, { createdAt: "asc" }],
      take: 6,
      select: {
        id: true,
        name: true,
        eventDate: true,
        startTime: true,
        status: true,
      },
    }),
    db.task.findMany({
      where: { shopId, status: { not: "COMPLETED" } },
      orderBy: [{ dueDate: "asc" }],
      take: 8,
      include: { event: { select: { id: true, name: true } } },
    }),
    db.expense.findMany({
      where: { shopId },
      orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }],
      take: 5,
      include: { event: { select: { id: true, name: true } } },
    }),
    db.booking.findMany({
      where: { shopId, createdAt: { gte: sixMonthsStart } },
      select: { createdAt: true },
    }),
    db.expense.groupBy({
      by: ["category"],
      where: { shopId },
      _sum: { amount: true },
    }),
    db.event.groupBy({
      by: ["status"],
      where: { shopId },
      _count: { _all: true },
    }),
    db.booking.findMany({
      where: { shopId, status: "PENDING" },
      orderBy: { createdAt: "desc" },
      take: 3,
      select: {
        id: true,
        customerName: true,
        eventType: true,
        packageTitle: true,
        eventDate: true,
      },
    }),
  ]);

  const financeInputs: DashboardEventFinanceInput[] = nonCancelledEventsFinance.map((ev) => ({
    id: ev.id,
    name: ev.name,
    status: ev.status,
    sellingAmount: ev.sellingAmount,
    taxAmount: ev.taxAmount,
    estimatedBudget: ev.estimatedBudget,
    assignments: ev.eventVendors.map((evVendor) => ({
      id: evVendor.id,
      vendorId: evVendor.vendorId,
      agreedCharge: evVendor.agreedCharge,
      vendorCharges: evVendor.vendor.charges,
    })),
    expenses: ev.expenses.map((ex) => ({
      amount: ex.amount,
      eventVendorId: ex.eventVendorId,
    })),
    payments: ev.eventPayments.map((p) => ({
      amount: p.amount,
    })),
  }));

  const publicFinance = calculateDashboardPublicFinanceSummary(financeInputs);
  const rawProfitStats = includeProfit ? calculateDashboardProfitSummary(financeInputs) : null;

  const monthCountMap = new Map<string, number>();
  for (const b of bookingsLast6Months) {
    const k = getMonthKeyInTimezone(b.createdAt, ianaTimezone);
    monthCountMap.set(k, (monthCountMap.get(k) ?? 0) + 1);
  }
  const bookingsByMonth: MonthlyDatum[] = monthBuckets.map((bucket) => ({
    key: bucket.key,
    label: bucket.label,
    count: monthCountMap.get(bucket.key) ?? 0,
  }));

  const expensesByCategory: CategoryDatum[] = expensesGroupedByCategory
    .map((row) => ({
      key: row.category,
      label: EXPENSE_CATEGORY_LABELS[row.category] ?? row.category,
      amount: Number(row._sum.amount?.toFixed(2) ?? "0"),
      tone: EXPENSE_CHART_TONES[row.category] ?? "neutral",
    }))
    .filter((row) => row.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  const statusCountMap = new Map<string, number>();
  for (const row of eventsGroupedByStatus) {
    statusCountMap.set(row.status, row._count._all);
  }
  const eventStatusBreakdown: StatusDatum[] = [
    "NEW",
    "CONFIRMED",
    "IN_PROGRESS",
    "COMPLETED",
    "CANCELLED",
  ].map((statusKey) => ({
    key: statusKey,
    label: EVENT_STATUS_LABELS[statusKey] ?? statusKey,
    count: statusCountMap.get(statusKey) ?? 0,
    colorVar: EVENT_STATUS_CHART_COLORS[statusKey] ?? "var(--ef-neutral)",
  }));

  const setupChecklist = buildSetupChecklist(
    shopRow ?? {
      shopDomain: "",
      setupDismissed: false,
      setupThemeBlockDone: false,
      setupProductTaggedDone: false,
      setupTestOrderDone: false,
    },
    { totalBookings, reviewedBookingsCount, totalEvents },
  );

  const effectivePlanKey = resolveEffectivePlanKey(
    shopRow?.subscriptionPlanKey,
    shopRow?.subscriptionStatus,
  );
  const planDef = getPlanDefinition(effectivePlanKey);
  const features = getPlanFeatureFlags(effectivePlanKey);

  const profitStats =
    rawProfitStats !== null
      ? {
          actualProfit: rawProfitStats.actualProfit,
          projectedProfit: features.advancedMoney ? rawProfitStats.projectedProfit : null,
          eventsAtRisk: features.advancedMoney ? rawProfitStats.eventsAtRisk : null,
        }
      : null;

  return {
    todayIso: todayStart.toISOString(),
    greeting: getGreeting(ianaTimezone, now),
    setupChecklist,
    planUsage: {
      planKey: effectivePlanKey,
      planName: planDef.name,
      subscriptionStatus: shopRow?.subscriptionStatus ?? "FREE",
      subscriptionTrialEndsAt:
        shopRow?.subscriptionTrialEndsAt?.toISOString() ?? null,
      features,
      activeEvents: getUsageProgress(
        activeEventsUsageCount,
        planDef.limits.activeEvents,
      ),
      vendors: getUsageProgress(totalVendors, planDef.limits.vendors),
    },
    attention: {
      pendingBookingsCount: pendingBookings,
      overdueTasksCount,
      eventsNext7DaysCount,
    },
    includeProfit,
    charts: {
      bookingsByMonth,
      expensesByCategory,
      eventStatusBreakdown,
    },
    stats: {
      totalBookings,
      totalEvents,
      upcomingEventsCount,
      completedEventsCount,
      pendingBookings,
      pendingTasksCount,
      totalVendors,
      revenue: publicFinance.totalRevenue,
      totalExpensesPaid: publicFinance.totalExpensesPaid,
      pendingVendorPayments: features.advancedMoney
        ? publicFinance.pendingVendorPayments
        : null,
      pendingVendorsCount: features.advancedMoney
        ? publicFinance.pendingVendorsCount
        : null,
      balanceDue: features.customerPayments ? publicFinance.balanceDue : null,
    },
    profitStats,
    recentBookings: recentBookings.map((b) => ({
      id: b.id,
      customerName: b.customerName,
      eventType: b.eventType,
      eventDate: b.eventDate?.toISOString() ?? null,
      bookingAmount: b.bookingAmount.toFixed(2),
      currencyCode: b.currencyCode,
      status: b.status,
      orderName: b.shopifyOrder?.orderName ?? "Manual",
    })),
    pendingBookingsPreview: pendingBookingsPreview.map((b) => ({
      id: b.id,
      customerName: b.customerName,
      eventLabel: b.eventType || b.packageTitle || "Event Booking",
      eventDate: b.eventDate?.toISOString() ?? null,
    })),
    recentEvents: recentEvents.map((e) => ({
      id: e.id,
      name: e.name,
      customerName: e.customer.fullName,
      eventType: e.eventType,
      eventDate: e.eventDate.toISOString(),
      sellingAmount: e.sellingAmount.toFixed(2),
      currencyCode: e.currencyCode,
      status: e.status,
      source: e.bookingId ? "Booking" : "Manual",
    })),
    upcomingEvents: upcomingEvents.map((e) => ({
      id: e.id,
      name: e.name,
      customerName: e.customer.fullName,
      eventDate: e.eventDate.toISOString(),
      eventLocation: e.eventLocation,
      status: e.status,
      daysUntilLabel: getDaysUntilLabel(e.eventDate, e.status, ianaTimezone, now),
    })),
    upcomingCalendarEvents: upcomingCalendarEvents.map((e) => ({
      id: e.id,
      name: e.name,
      eventDate: e.eventDate.toISOString(),
      dateFormatted: formatDate(e.eventDate, ianaTimezone),
      startTimeFormatted: formatStartTime(e.startTime, ianaTimezone),
      status: e.status,
    })),
    pendingTasks: pendingTasks.map((t) => ({
      id: t.id,
      title: t.title,
      eventId: t.event.id,
      eventName: t.event.name,
      dueDate: t.dueDate?.toISOString() ?? null,
      priority: t.priority,
      status: t.status,
      isOverdue: Boolean(t.dueDate && t.dueDate < todayStart),
    })),
    recentExpenses: recentExpenses.map((ex) => ({
      id: ex.id,
      title: ex.title,
      category: ex.category,
      eventId: ex.event.id,
      eventName: ex.event.name,
      amount: ex.amount.toFixed(2),
      currencyCode: ex.currencyCode,
      expenseDate: ex.expenseDate.toISOString(),
    })),
  };
}
