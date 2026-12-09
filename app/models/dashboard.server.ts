import prisma from "../db.server";
import { calculateDashboardEstimatedProfit, sumDecimals } from "../lib/finance.server";
import { getShopTodayStartUtc } from "../lib/format";

export async function getDashboardData(
  shopId: string,
  ianaTimezone: string | null | undefined,
  db = prisma,
  now = new Date(),
) {
  const todayStart = getShopTodayStartUtc(ianaTimezone, now);

  const [
    totalBookings,
    pendingBookings,
    totalEvents,
    upcomingEventsCount,
    completedEventsCount,
    pendingTasksCount,
    totalVendors,
    expenseAggregate,
    nonCancelledEventsForProfit,
    recentBookings,
    recentEvents,
    upcomingEvents,
    pendingTasks,
    recentExpenses,
  ] = await Promise.all([
    db.booking.count({ where: { shopId } }),
    db.booking.count({ where: { shopId, status: "PENDING" } }),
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
    db.vendor.count({ where: { shopId } }),
    db.expense.aggregate({
      where: { shopId },
      _sum: { amount: true },
    }),
    db.event.findMany({
      where: { shopId, status: { not: "CANCELLED" } },
      select: { status: true, sellingAmount: true, estimatedBudget: true },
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
  ]);

  const totalExpenses = sumDecimals([expenseAggregate._sum.amount]).toFixed(2);
  const estimatedProfit = calculateDashboardEstimatedProfit(nonCancelledEventsForProfit);

  return {
    todayIso: todayStart.toISOString(),
    stats: {
      totalBookings,
      totalEvents,
      upcomingEventsCount,
      completedEventsCount,
      pendingBookings,
      pendingTasksCount,
      totalVendors,
      totalExpenses,
      estimatedProfit,
    },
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
    })),
    pendingTasks: pendingTasks.map((t) => ({
      id: t.id,
      title: t.title,
      eventId: t.event.id,
      eventName: t.event.name,
      dueDate: t.dueDate.toISOString(),
      priority: t.priority,
      status: t.status,
      isOverdue: t.dueDate < todayStart,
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
