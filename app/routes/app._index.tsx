import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { calculateDashboardEstimatedProfit, sumDecimals } from "../lib/finance.server";
import { formatMoney, getShopTodayStartUtc } from "../lib/format";
import { SummaryCard } from "../components/SummaryCard";
import {
  BookingStatusBadge,
  EventStatusBadge,
  ExpenseCategoryBadge,
  OverdueBadge,
  TaskPriorityBadge,
  TaskStatusBadge,
} from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { MoneyDisplay } from "../components/MoneyDisplay";
import { EmptyStateCard } from "../components/EmptyStateCard";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const todayStart = getShopTodayStartUtc(shop.ianaTimezone);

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
    upcomingEvents,
    pendingTasks,
    recentExpenses,
  ] = await Promise.all([
    prisma.booking.count({ where: { shopId: shop.id } }),
    prisma.booking.count({ where: { shopId: shop.id, status: "PENDING" } }),
    prisma.event.count({ where: { shopId: shop.id } }),
    prisma.event.count({
      where: {
        shopId: shop.id,
        eventDate: { gte: todayStart },
        status: { notIn: ["COMPLETED", "CANCELLED"] },
      },
    }),
    prisma.event.count({ where: { shopId: shop.id, status: "COMPLETED" } }),
    prisma.task.count({ where: { shopId: shop.id, status: { not: "COMPLETED" } } }),
    prisma.vendor.count({ where: { shopId: shop.id } }),
    prisma.expense.aggregate({
      where: { shopId: shop.id },
      _sum: { amount: true },
    }),
    prisma.event.findMany({
      where: { shopId: shop.id, status: { not: "CANCELLED" } },
      select: { status: true, sellingAmount: true, estimatedBudget: true },
    }),
    prisma.booking.findMany({
      where: { shopId: shop.id },
      orderBy: { createdAt: "desc" },
      take: 5,
      include: { shopifyOrder: { select: { orderName: true } } },
    }),
    prisma.event.findMany({
      where: {
        shopId: shop.id,
        eventDate: { gte: todayStart },
        status: { notIn: ["COMPLETED", "CANCELLED"] },
      },
      orderBy: { eventDate: "asc" },
      take: 5,
      include: { customer: { select: { fullName: true } } },
    }),
    prisma.task.findMany({
      where: { shopId: shop.id, status: { not: "COMPLETED" } },
      orderBy: [{ dueDate: "asc" }],
      take: 8,
      include: { event: { select: { id: true, name: true } } },
    }),
    prisma.expense.findMany({
      where: { shopId: shop.id },
      orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }],
      take: 5,
      include: { event: { select: { id: true, name: true } } },
    }),
  ]);

  const totalExpenses = sumDecimals([expenseAggregate._sum.amount]).toFixed(2);
  const estimatedProfit = calculateDashboardEstimatedProfit(nonCancelledEventsForProfit);

  return {
    shop,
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
};

export default function DashboardPage() {
  const { shop, stats, recentBookings, upcomingEvents, pendingTasks, recentExpenses } =
    useLoaderData<typeof loader>();

  return (
    <s-page heading="EventFlow Dashboard" inlineSize="large">
      <s-button slot="primary-action" variant="primary" href="/app/events/new">
        Create Event
      </s-button>
      <s-button slot="secondary-actions" href="/app/bookings">
        View Bookings
      </s-button>

      {!shop.metadataSyncedAt ? (
        <s-banner tone="warning" heading="Store currency & timezone pending sync">
          EventFlow could not fetch your store currency and timezone from Shopify Admin yet. Reload the page to retry.
        </s-banner>
      ) : null}

      <s-section heading="Business Overview">
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(190px, 1fr))" gap="base">
          <SummaryCard label="Total Bookings" value={stats.totalBookings} />
          <SummaryCard label="Pending Bookings" value={stats.pendingBookings} />
          <SummaryCard label="Total Events" value={stats.totalEvents} />
          <SummaryCard label="Upcoming Events" value={stats.upcomingEventsCount} />
          <SummaryCard label="Completed Events" value={stats.completedEventsCount} />
          <SummaryCard label="Pending Tasks" value={stats.pendingTasksCount} />
          <SummaryCard label="Total Vendors" value={stats.totalVendors} />
          <SummaryCard
            label="Total Expenses"
            value={formatMoney(stats.totalExpenses, shop.currencyCode)}
            subtitle="Recorded expenses"
          />
          <SummaryCard
            label="Estimated Profit"
            value={formatMoney(stats.estimatedProfit, shop.currencyCode)}
            subtitle="Selling − Estimated Budget (non-cancelled)"
          />
        </s-grid>
      </s-section>

      <s-section heading="Recent Bookings">
        {recentBookings.length === 0 ? (
          <EmptyStateCard
            heading="No bookings yet"
            subheading="Bookings created from Shopify storefront orders will appear here automatically."
            actionLabel="Go to Bookings"
            actionHref="/app/bookings"
          />
        ) : (
          <s-table variant="auto">
            <s-table-header-row>
              <s-table-header>Customer</s-table-header>
              <s-table-header>Order</s-table-header>
              <s-table-header>Event Type</s-table-header>
              <s-table-header>Date</s-table-header>
              <s-table-header>Amount</s-table-header>
              <s-table-header>Status</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {recentBookings.map((b) => (
                <s-table-row key={b.id}>
                  <s-table-cell>
                    <s-link href={`/app/bookings/${b.id}`}>{b.customerName}</s-link>
                  </s-table-cell>
                  <s-table-cell>{b.orderName}</s-table-cell>
                  <s-table-cell>{b.eventType}</s-table-cell>
                  <s-table-cell>
                    <DateDisplay value={b.eventDate} ianaTimezone={shop.ianaTimezone} />
                  </s-table-cell>
                  <s-table-cell>
                    <MoneyDisplay amount={b.bookingAmount} currencyCode={b.currencyCode} />
                  </s-table-cell>
                  <s-table-cell>
                    <BookingStatusBadge status={b.status} />
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>

      <s-section heading="Upcoming Events">
        {upcomingEvents.length === 0 ? (
          <EmptyStateCard
            heading="No upcoming events"
            subheading="Convert a confirmed booking or create an event manually to track vendors, tasks, and expenses."
            actionLabel="Create Event"
            actionHref="/app/events/new"
          />
        ) : (
          <s-table variant="auto">
            <s-table-header-row>
              <s-table-header>Event</s-table-header>
              <s-table-header>Customer</s-table-header>
              <s-table-header>Date</s-table-header>
              <s-table-header>Location</s-table-header>
              <s-table-header>Status</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {upcomingEvents.map((ev) => (
                <s-table-row key={ev.id}>
                  <s-table-cell>
                    <s-link href={`/app/events/${ev.id}`}>{ev.name}</s-link>
                  </s-table-cell>
                  <s-table-cell>{ev.customerName}</s-table-cell>
                  <s-table-cell>
                    <DateDisplay value={ev.eventDate} ianaTimezone={shop.ianaTimezone} />
                  </s-table-cell>
                  <s-table-cell>{ev.eventLocation}</s-table-cell>
                  <s-table-cell>
                    <EventStatusBadge status={ev.status} />
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>

      <s-section heading="Pending Tasks">
        {pendingTasks.length === 0 ? (
          <EmptyStateCard
            heading="No pending tasks"
            subheading="Create tasks for your events to stay ahead of deadlines."
            actionLabel="View Tasks"
            actionHref="/app/tasks"
          />
        ) : (
          <s-table variant="auto">
            <s-table-header-row>
              <s-table-header>Task</s-table-header>
              <s-table-header>Event</s-table-header>
              <s-table-header>Due Date</s-table-header>
              <s-table-header>Priority</s-table-header>
              <s-table-header>Status</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {pendingTasks.map((t) => (
                <s-table-row key={t.id}>
                  <s-table-cell>
                    <s-link href="/app/tasks">{t.title}</s-link>
                  </s-table-cell>
                  <s-table-cell>
                    <s-link href={`/app/events/${t.eventId}`}>{t.eventName}</s-link>
                  </s-table-cell>
                  <s-table-cell>
                    <s-stack direction="inline" gap="small-100" alignItems="center">
                      <DateDisplay value={t.dueDate} ianaTimezone={shop.ianaTimezone} />
                      {t.isOverdue ? <OverdueBadge /> : null}
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    <TaskPriorityBadge priority={t.priority} />
                  </s-table-cell>
                  <s-table-cell>
                    <TaskStatusBadge status={t.status} />
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>

      <s-section heading="Recent Expenses">
        {recentExpenses.length === 0 ? (
          <EmptyStateCard
            heading="No expenses recorded"
            subheading="Record event expenses to compare estimated budget against actual spending."
            actionLabel="Go to Expenses"
            actionHref="/app/expenses"
          />
        ) : (
          <s-table variant="auto">
            <s-table-header-row>
              <s-table-header>Expense</s-table-header>
              <s-table-header>Event</s-table-header>
              <s-table-header>Category</s-table-header>
              <s-table-header>Date</s-table-header>
              <s-table-header>Amount</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {recentExpenses.map((ex) => (
                <s-table-row key={ex.id}>
                  <s-table-cell>
                    <s-link href="/app/expenses">{ex.title}</s-link>
                  </s-table-cell>
                  <s-table-cell>
                    <s-link href={`/app/events/${ex.eventId}`}>{ex.eventName}</s-link>
                  </s-table-cell>
                  <s-table-cell>
                    <ExpenseCategoryBadge category={ex.category} />
                  </s-table-cell>
                  <s-table-cell>
                    <DateDisplay value={ex.expenseDate} ianaTimezone={shop.ianaTimezone} />
                  </s-table-cell>
                  <s-table-cell>
                    <MoneyDisplay amount={ex.amount} currencyCode={ex.currencyCode} />
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
