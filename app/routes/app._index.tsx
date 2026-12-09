import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { getDashboardData } from "../models/dashboard.server";
import { formatMoney } from "../lib/format";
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
  const data = await getDashboardData(shop.id, shop.ianaTimezone);

  return {
    shop,
    ...data,
  };
};

export default function DashboardPage() {
  const {
    shop,
    stats,
    recentBookings,
    recentEvents,
    upcomingEvents,
    pendingTasks,
    recentExpenses,
  } = useLoaderData<typeof loader>();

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
          <SummaryCard label="Total Bookings" value={stats.totalBookings} href="/app/bookings" />
          <SummaryCard
            label="Pending Bookings"
            value={stats.pendingBookings}
            href="/app/bookings?status=PENDING"
          />
          <SummaryCard label="Total Events" value={stats.totalEvents} href="/app/events" />
          <SummaryCard
            label="Upcoming Events"
            value={stats.upcomingEventsCount}
            href="/app/events?upcoming=1"
          />
          <SummaryCard
            label="Completed Events"
            value={stats.completedEventsCount}
            href="/app/events?status=COMPLETED"
          />
          <SummaryCard
            label="Pending Tasks"
            value={stats.pendingTasksCount}
            href="/app/tasks?status=OPEN"
          />
          <SummaryCard label="Total Vendors" value={stats.totalVendors} href="/app/vendors" />
          <SummaryCard
            label="Total Expenses"
            value={formatMoney(stats.totalExpenses, shop.currencyCode)}
            subtitle="Recorded expenses"
            href="/app/expenses"
          />
          <SummaryCard
            label="Estimated Profit"
            value={formatMoney(stats.estimatedProfit, shop.currencyCode)}
            subtitle="Selling − Estimated Budget (non-cancelled)"
            href="/app/events"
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
              <s-table-header>#</s-table-header>
              <s-table-header>Customer</s-table-header>
              <s-table-header>Order</s-table-header>
              <s-table-header>Event Type</s-table-header>
              <s-table-header>Date</s-table-header>
              <s-table-header>Amount</s-table-header>
              <s-table-header>Status</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {recentBookings.map((b, idx) => (
                <s-table-row key={b.id}>
                  <s-table-cell>{idx + 1}</s-table-cell>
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

      <s-section heading="Recent Events">
        <s-stack direction="block" gap="small-200">
          <s-stack direction="inline" justifyContent="space-between" alignItems="center">
            <s-text color="subdued">Latest created events (all statuses, including manual events)</s-text>
            <s-link href="/app/events">View all</s-link>
          </s-stack>
          {recentEvents.length === 0 ? (
            <EmptyStateCard
              heading="No events yet"
              subheading="Create an event manually or convert a confirmed booking to track it here."
              actionLabel="Create Event"
              actionHref="/app/events/new"
            />
          ) : (
            <s-table variant="auto">
              <s-table-header-row>
                <s-table-header>#</s-table-header>
                <s-table-header>Event</s-table-header>
                <s-table-header>Customer</s-table-header>
                <s-table-header>Type</s-table-header>
                <s-table-header>Date</s-table-header>
                <s-table-header>Amount</s-table-header>
                <s-table-header>Source</s-table-header>
                <s-table-header>Status</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {recentEvents.map((ev, idx) => (
                  <s-table-row key={ev.id}>
                    <s-table-cell>{idx + 1}</s-table-cell>
                    <s-table-cell>
                      <s-link href={`/app/events/${ev.id}`}>{ev.name}</s-link>
                    </s-table-cell>
                    <s-table-cell>{ev.customerName}</s-table-cell>
                    <s-table-cell>{ev.eventType}</s-table-cell>
                    <s-table-cell>
                      <DateDisplay value={ev.eventDate} ianaTimezone={shop.ianaTimezone} />
                    </s-table-cell>
                    <s-table-cell>
                      <MoneyDisplay amount={ev.sellingAmount} currencyCode={ev.currencyCode} />
                    </s-table-cell>
                    <s-table-cell>{ev.source}</s-table-cell>
                    <s-table-cell>
                      <EventStatusBadge status={ev.status} />
                    </s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          )}
        </s-stack>
      </s-section>

      <s-section heading="Upcoming Events">
        <s-stack direction="block" gap="small-200">
          <s-stack direction="inline" justifyContent="space-between" alignItems="center">
            <s-text color="subdued">
              Non-cancelled, non-completed events dated today or later (sorted by date)
            </s-text>
            <s-link href="/app/events?upcoming=1">View all</s-link>
          </s-stack>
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
                <s-table-header>#</s-table-header>
                <s-table-header>Event</s-table-header>
                <s-table-header>Customer</s-table-header>
                <s-table-header>Date</s-table-header>
                <s-table-header>Location</s-table-header>
                <s-table-header>Status</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {upcomingEvents.map((ev, idx) => (
                  <s-table-row key={ev.id}>
                    <s-table-cell>{idx + 1}</s-table-cell>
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
        </s-stack>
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
              <s-table-header>#</s-table-header>
              <s-table-header>Task</s-table-header>
              <s-table-header>Event</s-table-header>
              <s-table-header>Due Date</s-table-header>
              <s-table-header>Priority</s-table-header>
              <s-table-header>Status</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {pendingTasks.map((t, idx) => (
                <s-table-row key={t.id}>
                  <s-table-cell>{idx + 1}</s-table-cell>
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
              <s-table-header>#</s-table-header>
              <s-table-header>Expense</s-table-header>
              <s-table-header>Event</s-table-header>
              <s-table-header>Category</s-table-header>
              <s-table-header>Date</s-table-header>
              <s-table-header>Amount</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {recentExpenses.map((ex, idx) => (
                <s-table-row key={ex.id}>
                  <s-table-cell>{idx + 1}</s-table-cell>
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
