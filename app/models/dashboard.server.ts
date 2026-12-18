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
  VENDOR_CATEGORY_LABELS,
} from "../lib/format";
import type {
  CategoryDatum,
  MonthlyDatum,
  RankedDatum,
  StatusDatum,
} from "../components/MiniCharts";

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

function getZonedYearMonth(
  date: Date,
  ianaTimezone: string | null | undefined,
): { year: number; month: number } {
  const tz = ianaTimezone || "UTC";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      timeZone: tz,
    }).formatToParts(date);
    const year = Number.parseInt(parts.find((p) => p.type === "year")?.value ?? "1970", 10);
    const month = Number.parseInt(parts.find((p) => p.type === "month")?.value ?? "1", 10);
    return { year, month };
  } catch {
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
  }
}

function getZonedMonthStartUtc(
  year: number,
  month: number,
  ianaTimezone: string | null | undefined,
): Date {
  const tz = ianaTimezone || "UTC";
  const utcGuess = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0));
  const readZonedOffsetMs = (target: Date): number => {
    const parts = new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
      timeZone: tz,
    }).formatToParts(target);
    const get = (type: string) =>
      Number.parseInt(parts.find((p) => p.type === type)?.value ?? "0", 10);
    const zonedAsUtc = Date.UTC(
      get("year"),
      get("month") - 1,
      get("day"),
      get("hour") % 24,
      get("minute"),
      get("second"),
    );
    return zonedAsUtc - target.getTime();
  };

  try {
    const firstApprox = new Date(utcGuess.getTime() - readZonedOffsetMs(utcGuess));
    const refinedOffsetMs = readZonedOffsetMs(firstApprox);
    return new Date(utcGuess.getTime() - refinedOffsetMs);
  } catch {
    return utcGuess;
  }
}

function buildLastSixMonthBuckets(
  now: Date,
  ianaTimezone: string | null | undefined,
): {
  buckets: Array<{
    key: string;
    shortMonth: string;
    year: number;
    label: string;
    isCurrent: boolean;
  }>;
  earliestStartUtc: Date;
  nextMonthStartUtc: Date;
} {
  const { year: baseYear, month: baseMonth } = getZonedYearMonth(now, ianaTimezone);
  const buckets: Array<{
    key: string;
    shortMonth: string;
    year: number;
    label: string;
    isCurrent: boolean;
  }> = [];

  for (let idx = 0; idx < 6; idx++) {
    const offset = 5 - idx;
    const d = new Date(Date.UTC(baseYear, baseMonth - 1 - offset, 1));
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth() + 1;
    const key = `${year}-${String(month).padStart(2, "0")}`;
    const shortMonth = new Intl.DateTimeFormat("en-US", {
      month: "short",
      timeZone: "UTC",
    }).format(d);
    const showYear = idx === 0 || month === 1;
    buckets.push({
      key,
      shortMonth,
      year,
      label: showYear ? `${shortMonth} ${year}` : shortMonth,
      isCurrent: idx === 5,
    });
  }

  const nextMonthRef = new Date(Date.UTC(baseYear, baseMonth, 1));
  const earliestRef = new Date(Date.UTC(baseYear, baseMonth - 6, 1));
  return {
    buckets,
    earliestStartUtc: getZonedMonthStartUtc(
      earliestRef.getUTCFullYear(),
      earliestRef.getUTCMonth() + 1,
      ianaTimezone,
    ),
    nextMonthStartUtc: getZonedMonthStartUtc(
      nextMonthRef.getUTCFullYear(),
      nextMonthRef.getUTCMonth() + 1,
      ianaTimezone,
    ),
  };
}

function getMonthKeyInTimezone(date: Date, ianaTimezone: string | null | undefined): string {
  const { year, month } = getZonedYearMonth(date, ianaTimezone);
  return `${year}-${String(month).padStart(2, "0")}`;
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
  const next30DaysEnd = new Date(todayStart.getTime() + 30 * 24 * 60 * 60 * 1000);
  const {
    buckets: monthBuckets,
    earliestStartUtc: sixMonthsStartUtc,
    nextMonthStartUtc: currentMonthEndUtc,
  } = buildLastSixMonthBuckets(now, ianaTimezone);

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
    completedTasksCount,
    eventsNext7DaysCount,
    totalVendors,
    activeEventsUsageCount,
    nonCancelledEventsFinance,
    recentBookings,
    recentEvents,
    upcomingEvents,
    upcomingCalendarEvents,
    eventsNext30Days,
    pendingTasks,
    recentExpenses,
    bookingsLast6Months,
    allBookingsPipeline,
    expensesGroupedByCategory,
    eventsGroupedByStatus,
    vendorEventAssignments,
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
    db.task.count({
      where: {
        shopId,
        status: { not: "COMPLETED" },
        event: { status: { not: "CANCELLED" } },
      },
    }),
    db.task.count({
      where: {
        shopId,
        status: { not: "COMPLETED" },
        dueDate: { lt: todayStart },
        event: { status: { not: "CANCELLED" } },
      },
    }),
    db.task.count({
      where: {
        shopId,
        status: "COMPLETED",
        event: { status: { not: "CANCELLED" } },
      },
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
    db.event.findMany({
      where: {
        shopId,
        eventDate: { gte: todayStart, lt: next30DaysEnd },
        status: { not: "CANCELLED" },
      },
      select: { eventDate: true },
    }),
    db.task.findMany({
      where: {
        shopId,
        status: { not: "COMPLETED" },
        event: { status: { not: "CANCELLED" } },
      },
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
      where: {
        shopId,
        createdAt: { gte: sixMonthsStartUtc, lt: currentMonthEndUtc },
      },
      select: { createdAt: true },
    }),
    db.booking.findMany({
      where: { shopId },
      select: {
        status: true,
        event: { select: { id: true } },
      },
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
    db.eventVendor.findMany({
      where: {
        shopId,
        event: { status: { not: "CANCELLED" } },
      },
      select: {
        eventId: true,
        vendor: {
          select: {
            id: true,
            vendorName: true,
            serviceCategory: true,
          },
        },
      },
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
  const bookingsByMonth: MonthlyDatum[] = monthBuckets.map((bucket) => {
    const count = monthCountMap.get(bucket.key) ?? 0;
    return {
      key: bucket.key,
      label: bucket.label,
      count,
      isCurrent: bucket.isCurrent,
      tooltip: `${bucket.shortMonth} ${bucket.year}: ${count} ${count === 1 ? "booking" : "bookings"}`,
    };
  });

  const expensesByCategory: CategoryDatum[] = expensesGroupedByCategory
    .map((row) => ({
      key: row.category,
      label: EXPENSE_CATEGORY_LABELS[row.category] ?? row.category,
      amount: Number(row._sum.amount?.toFixed(2) ?? "0"),
      tone: EXPENSE_CHART_TONES[row.category] ?? "neutral",
    }))
    .filter((row) => row.amount > 0)
    .sort((a, b) => b.amount - a.amount);

  const weekCounts = [0, 0, 0, 0];
  const dayMs = 24 * 60 * 60 * 1000;
  for (const ev of eventsNext30Days) {
    const evDayStart = getShopTodayStartUtc(ianaTimezone, ev.eventDate);
    const diffDays = Math.floor((evDayStart.getTime() - todayStart.getTime()) / dayMs);
    if (diffDays >= 0 && diffDays < 30) {
      const weekIdx = Math.min(3, Math.floor(diffDays / 7));
      weekCounts[weekIdx] += 1;
    }
  }
  const upcomingEventsByWeek: MonthlyDatum[] = [
    { key: "week-1", label: "Wk 1", count: weekCounts[0] },
    { key: "week-2", label: "Wk 2", count: weekCounts[1] },
    { key: "week-3", label: "Wk 3", count: weekCounts[2] },
    { key: "week-4", label: "Wk 4", count: weekCounts[3] },
  ];

  let pipelinePending = 0;
  let pipelineConfirmed = 0;
  let pipelineConverted = 0;
  let pipelineCancelled = 0;
  for (const b of allBookingsPipeline) {
    if (b.event) {
      pipelineConverted += 1;
    } else if (b.status === "PENDING") {
      pipelinePending += 1;
    } else if (b.status === "CONFIRMED") {
      pipelineConfirmed += 1;
    } else if (b.status === "CANCELLED") {
      pipelineCancelled += 1;
    }
  }
  const bookingPipelineBreakdown: StatusDatum[] = [
    {
      key: "PENDING",
      label: "Pending",
      count: pipelinePending,
      colorVar: "var(--ef-warning)",
      href: "/app/bookings?status=PENDING",
    },
    {
      key: "CONFIRMED",
      label: "Confirmed",
      count: pipelineConfirmed,
      colorVar: "var(--ef-accent)",
      href: "/app/bookings?status=CONFIRMED",
    },
    {
      key: "CONVERTED",
      label: "Converted",
      count: pipelineConverted,
      colorVar: "var(--ef-success)",
      href: "/app/bookings?status=CONVERTED",
    },
    {
      key: "CANCELLED",
      label: "Cancelled",
      count: pipelineCancelled,
      colorVar: "var(--ef-neutral)",
      href: "/app/bookings?status=CANCELLED",
    },
  ];

  const onTimePendingTasksCount = Math.max(0, pendingTasksCount - overdueTasksCount);
  const taskHealthBreakdown: StatusDatum[] = [
    {
      key: "COMPLETED",
      label: "Completed",
      count: completedTasksCount,
      colorVar: "var(--ef-success)",
      href: "/app/tasks?status=COMPLETED",
    },
    {
      key: "PENDING",
      label: "Pending",
      count: onTimePendingTasksCount,
      colorVar: "var(--ef-accent)",
      href: "/app/tasks?status=PENDING",
    },
    {
      key: "OVERDUE",
      label: "Overdue",
      count: overdueTasksCount,
      colorVar: overdueTasksCount > 0 ? "var(--ef-critical)" : "var(--ef-neutral)",
      href: "/app/tasks?status=OVERDUE",
      emphasize: overdueTasksCount > 0,
    },
  ];

  const vendorDistinctEvents = new Map<
    string,
    { id: string; vendorName: string; serviceCategory: string; eventIds: Set<string> }
  >();
  for (const row of vendorEventAssignments) {
    let entry = vendorDistinctEvents.get(row.vendor.id);
    if (!entry) {
      entry = {
        id: row.vendor.id,
        vendorName: row.vendor.vendorName,
        serviceCategory: row.vendor.serviceCategory,
        eventIds: new Set<string>(),
      };
      vendorDistinctEvents.set(row.vendor.id, entry);
    }
    entry.eventIds.add(row.eventId);
  }
  const topVendorsByEvents: RankedDatum[] = Array.from(vendorDistinctEvents.values())
    .sort((a, b) => {
      const diff = b.eventIds.size - a.eventIds.size;
      if (diff !== 0) return diff;
      return a.vendorName.localeCompare(b.vendorName);
    })
    .slice(0, 5)
    .map((v) => ({
      key: v.id,
      label: v.vendorName,
      sublabel: VENDOR_CATEGORY_LABELS[v.serviceCategory] ?? v.serviceCategory,
      count: v.eventIds.size,
      href: `/app/vendors?q=${encodeURIComponent(v.vendorName)}`,
    }));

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
      upcomingEventsByWeek,
      bookingPipelineBreakdown,
      taskHealthBreakdown,
      expensesByCategory,
      eventStatusBreakdown,
      topVendorsByEvents,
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

export interface BookingHistoryMonth {
  key: string;
  label: string;
  count: number;
}

export interface RankedBookingHistoryMonth extends BookingHistoryMonth {
  rank: number;
}

export interface BookingMonthlyHistory {
  months: BookingHistoryMonth[];
  totalBookings: number;
  busiestCount: number;
  busiestMonths: BookingHistoryMonth[];
  topMonths: RankedBookingHistoryMonth[];
}

function resolveSafeIanaTimezone(ianaTimezone: string | null | undefined): string {
  const candidate = (ianaTimezone ?? "").trim();
  if (!candidate) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch {
    return "UTC";
  }
}

function formatMonthKeyLabel(monthKey: string): string {
  const [yearStr, monthStr] = monthKey.split("-");
  const year = Number.parseInt(yearStr ?? "", 10);
  const month = Number.parseInt(monthStr ?? "", 10);
  if (Number.isNaN(year) || Number.isNaN(month) || month < 1 || month > 12) {
    return monthKey;
  }
  const ref = new Date(Date.UTC(year, month - 1, 1));
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(ref);
}

/**
 * Lazily queries up to 24 calendar months of booking counts by `createdAt` in the
 * shop's timezone using a single aggregated SQL GROUP BY query (no money/profit).
 */
export async function getBookingMonthlyHistory(
  shopId: string,
  ianaTimezone: string | null | undefined,
  db: typeof prisma = prisma,
  now = new Date(),
): Promise<BookingMonthlyHistory> {
  const tz = resolveSafeIanaTimezone(ianaTimezone);
  const { year: baseYear, month: baseMonth } = getZonedYearMonth(now, tz);
  const earliestRef = new Date(Date.UTC(baseYear, baseMonth - 24, 1));
  const nextMonthRef = new Date(Date.UTC(baseYear, baseMonth, 1));

  const earliestStartUtc = getZonedMonthStartUtc(
    earliestRef.getUTCFullYear(),
    earliestRef.getUTCMonth() + 1,
    tz,
  );
  const nextMonthStartUtc = getZonedMonthStartUtc(
    nextMonthRef.getUTCFullYear(),
    nextMonthRef.getUTCMonth() + 1,
    tz,
  );

  const rows = await db.$queryRaw<Array<{ monthKey: string; count: number }>>`
    SELECT
      to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz}, 'YYYY-MM') AS "monthKey",
      COUNT(*)::int AS "count"
    FROM "Booking"
    WHERE "shopId" = ${shopId}
      AND "createdAt" >= ${earliestStartUtc}
      AND "createdAt" < ${nextMonthStartUtc}
    GROUP BY 1
    ORDER BY 1 ASC
  `;

  const months: BookingHistoryMonth[] = rows
    .filter((r) => r.count > 0)
    .map((r) => ({
      key: r.monthKey,
      label: formatMonthKeyLabel(r.monthKey),
      count: Number(r.count),
    }));

  if (months.length === 0) {
    return {
      months: [],
      totalBookings: 0,
      busiestCount: 0,
      busiestMonths: [],
      topMonths: [],
    };
  }

  const totalBookings = months.reduce((sum, m) => sum + m.count, 0);
  const busiestCount = Math.max(...months.map((m) => m.count));
  const busiestMonths = months.filter((m) => m.count === busiestCount);

  const sortedDesc = [...months].sort(
    (a, b) => b.count - a.count || b.key.localeCompare(a.key),
  );
  const topCutoffCount = sortedDesc[Math.min(2, sortedDesc.length - 1)].count;
  const topCandidates = sortedDesc.filter((m) => m.count >= topCutoffCount);

  let prevCount: number | null = null;
  let currentRank = 0;
  const topMonths: RankedBookingHistoryMonth[] = topCandidates.map((m, idx) => {
    if (m.count !== prevCount) {
      currentRank = idx + 1;
      prevCount = m.count;
    }
    return { ...m, rank: currentRank };
  });

  return {
    months,
    totalBookings,
    busiestCount,
    busiestMonths,
    topMonths,
  };
}
