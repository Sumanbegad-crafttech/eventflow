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
import {
  AttentionChip,
  DateBlockBadge,
  InitialsAvatar,
  SectionHeader,
} from "../components/DesignPrimitives";
import {
  CategoryBreakdownChart,
  MonthlyBarChart,
  StatusBreakdownChart,
} from "../components/MiniCharts";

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
    greeting,
    attention,
    charts,
    stats,
    recentBookings,
    recentEvents,
    upcomingEvents,
    pendingTasks,
    recentExpenses,
  } = useLoaderData<typeof loader>();

  const profitNumber = Number(stats.estimatedProfit);
  const shopDisplayName = shop.name || shop.shopDomain.replace(".myshopify.com", "");
  const summaryLine = `${attention.eventsNext7DaysCount} event(s) in the next 7 days · ${attention.overdueTasksCount} task(s) overdue · ${attention.pendingBookingsCount} pending booking(s)`;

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

      <s-stack direction="block" gap="base">
      <div className="ef-hero ef-card--bookings">
        <s-stack direction="block" gap="base">
          <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
            <div>
              <h2 className="ef-hero-title">
                {greeting}, {shopDisplayName}
              </h2>
              <p className="ef-hero-subtitle">{summaryLine}</p>
            </div>
            <s-stack direction="inline" gap="small-200">
              <s-button variant="primary" href="/app/events/new" icon="plus">
                Create Event
              </s-button>
              <s-button variant="secondary" href="/app/bookings" icon="order">
                View Bookings
              </s-button>
            </s-stack>
          </s-stack>

          <div>
            <div className="ef-attention-strip" aria-label="Needs attention">
              <AttentionChip
                href="/app/bookings?status=PENDING"
                label="Pending Bookings"
                count={attention.pendingBookingsCount}
                tone="warning"
                icon="clock"
              />
              <AttentionChip
                href="/app/tasks?status=OPEN"
                label="Overdue Tasks"
                count={attention.overdueTasksCount}
                tone="critical"
                icon="alert-triangle"
              />
              <AttentionChip
                href="/app/events?upcoming=1"
                label="Next 7 Days Events"
                count={attention.eventsNext7DaysCount}
                tone="accent"
                icon="calendar-check"
              />
            </div>
          </div>
        </s-stack>
      </div>

      <section className="ef-card ef-card--neutral">
        <s-stack direction="block" gap="base">
          <SectionHeader
            title="Business Overview"
            subtitle="Live counts and estimated financial health across your store"
            icon="money"
            topic="neutral"
          />
          <s-grid gridTemplateColumns="repeat(auto-fit, minmax(195px, 1fr))" gap="base">
            <SummaryCard
              label="Total Bookings"
              value={stats.totalBookings}
              href="/app/bookings"
              icon="order"
              tone="bookings"
            />
            <SummaryCard
              label="Pending Bookings"
              value={stats.pendingBookings}
              href="/app/bookings?status=PENDING"
              icon="clock"
              tone="warning"
            />
            <SummaryCard
              label="Total Events"
              value={stats.totalEvents}
              href="/app/events"
              icon="calendar"
              tone="events"
            />
            <SummaryCard
              label="Upcoming Events"
              value={stats.upcomingEventsCount}
              href="/app/events?upcoming=1"
              icon="calendar-check"
              tone="events"
            />
            <SummaryCard
              label="Completed Events"
              value={stats.completedEventsCount}
              href="/app/events?status=COMPLETED"
              icon="check-circle"
              tone="success"
            />
            <SummaryCard
              label="Pending Tasks"
              value={stats.pendingTasksCount}
              href="/app/tasks?status=OPEN"
              icon="clipboard-checklist"
              tone="tasks"
            />
            <SummaryCard
              label="Total Vendors"
              value={stats.totalVendors}
              href="/app/vendors"
              icon="team"
              tone="vendors"
            />
            <SummaryCard
              label="Total Expenses"
              value={formatMoney(stats.totalExpenses, shop.currencyCode)}
              subtitle="Recorded expenses"
              href="/app/expenses"
              icon="receipt-rupee"
              tone="expenses"
            />
            <SummaryCard
              label="Estimated Profit"
              value={formatMoney(stats.estimatedProfit, shop.currencyCode)}
              subtitle="Selling − Estimated Budget (non-cancelled)"
              href="/app/events"
              icon="money"
              tone={profitNumber >= 0 ? "profit" : "critical"}
            />
          </s-grid>
        </s-stack>
      </section>

      <section className="ef-card ef-card--neutral">
        <s-stack direction="block" gap="base">
          <SectionHeader
            title="Activity & Breakdown"
            subtitle="Booking trends, spending mix, and event lifecycle"
            icon="calendar-check"
            topic="bookings"
          />
          <div className="ef-chart-grid">
            <MonthlyBarChart
              title="Bookings per Month"
              subtitle="Last 6 months"
              data={charts.bookingsByMonth}
            />
            <CategoryBreakdownChart
              title="Expenses by Category"
              subtitle="Recorded spend share"
              data={charts.expensesByCategory}
              currencyCode={shop.currencyCode}
              topic="expenses"
            />
            <StatusBreakdownChart
              title="Event Status Breakdown"
              subtitle="All events across statuses"
              data={charts.eventStatusBreakdown}
            />
          </div>
        </s-stack>
      </section>

      <section className="ef-card ef-card--events">
        <s-stack direction="block" gap="base">
          <SectionHeader
            title="Upcoming Events"
            subtitle="Non-cancelled, non-completed events dated today or later"
            icon="calendar-check"
            topic="events"
            actionHref="/app/events?upcoming=1"
            actionLabel="View all"
          />
          {upcomingEvents.length === 0 ? (
            <EmptyStateCard
              heading="No upcoming events"
              subheading="Convert a confirmed booking or create an event manually to track vendors, tasks, and expenses."
              actionLabel="Create Event"
              actionHref="/app/events/new"
              tone="accent"
            />
          ) : (
            <s-stack direction="block" gap="small-200">
              {upcomingEvents.map((ev, idx) => (
                <div key={ev.id} className="ef-list-card ef-card--events">
                  <s-stack
                    direction="inline"
                    justifyContent="space-between"
                    alignItems="center"
                    gap="base"
                  >
                    <s-stack direction="inline" alignItems="center" gap="base">
                      <span className="ef-tabular" style={{ minWidth: "20px", fontWeight: 600 }}>
                        {idx + 1}.
                      </span>
                      <DateBlockBadge value={ev.eventDate} ianaTimezone={shop.ianaTimezone} />
                      <s-stack direction="block" gap="small-100">
                        <s-link href={`/app/events/${ev.id}`}>{ev.name}</s-link>
                        <s-stack direction="inline" alignItems="center" gap="small-200">
                          <s-stack direction="inline" alignItems="center" gap="small-100">
                            <s-icon type="person" tone="neutral" />
                            <s-text color="subdued">{ev.customerName}</s-text>
                          </s-stack>
                          <s-stack direction="inline" alignItems="center" gap="small-100">
                            <s-icon type="location" tone="neutral" />
                            <s-text color="subdued">{ev.eventLocation}</s-text>
                          </s-stack>
                        </s-stack>
                      </s-stack>
                    </s-stack>
                    <s-stack direction="inline" alignItems="center" gap="small-200">
                      {ev.daysUntilLabel ? (
                        <s-badge tone="info" icon="clock">
                          {ev.daysUntilLabel}
                        </s-badge>
                      ) : null}
                      <EventStatusBadge status={ev.status} />
                    </s-stack>
                  </s-stack>
                </div>
              ))}
            </s-stack>
          )}
        </s-stack>
      </section>

      <section className="ef-card ef-card--bookings">
        <s-stack direction="block" gap="base">
          <SectionHeader
            title="Recent Bookings"
            subtitle="Latest storefront & manual bookings"
            icon="order"
            topic="bookings"
            actionHref="/app/bookings"
            actionLabel="View all"
          />
          {recentBookings.length === 0 ? (
            <EmptyStateCard
              heading="No bookings yet"
              subheading="Bookings created from Shopify storefront orders will appear here automatically."
              actionLabel="Go to Bookings"
              actionHref="/app/bookings"
              tone="accent"
            />
          ) : (
            <div className="ef-table-wrap ef-topic--bookings">
              <s-table variant="auto">
                <s-table-header-row>
                  <s-table-header>#</s-table-header>
                  <s-table-header>Customer</s-table-header>
                  <s-table-header>Order</s-table-header>
                  <s-table-header>Event Type</s-table-header>
                  <s-table-header>Date</s-table-header>
                  <s-table-header format="numeric">Amount</s-table-header>
                  <s-table-header>Status</s-table-header>
                </s-table-header-row>
                <s-table-body>
                  {recentBookings.map((b, idx) => (
                    <s-table-row key={b.id}>
                      <s-table-cell>
                        <span className="ef-tabular">{idx + 1}</span>
                      </s-table-cell>
                      <s-table-cell>
                        <s-stack direction="inline" alignItems="center" gap="small-200">
                          <InitialsAvatar name={b.customerName} />
                          <s-link href={`/app/bookings/${b.id}`}>{b.customerName}</s-link>
                        </s-stack>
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
            </div>
          )}
        </s-stack>
      </section>

      <section className="ef-card ef-card--events">
        <s-stack direction="block" gap="base">
          <SectionHeader
            title="Recent Events"
            subtitle="Latest created events (all statuses, including manual events)"
            icon="calendar"
            topic="events"
            actionHref="/app/events"
            actionLabel="View all"
          />
          {recentEvents.length === 0 ? (
            <EmptyStateCard
              heading="No events yet"
              subheading="Create an event manually or convert a confirmed booking to track it here."
              actionLabel="Create Event"
              actionHref="/app/events/new"
              tone="accent"
            />
          ) : (
            <div className="ef-table-wrap ef-topic--events">
              <s-table variant="auto">
                <s-table-header-row>
                  <s-table-header>#</s-table-header>
                  <s-table-header>Event</s-table-header>
                  <s-table-header>Customer</s-table-header>
                  <s-table-header>Type</s-table-header>
                  <s-table-header>Date</s-table-header>
                  <s-table-header format="numeric">Amount</s-table-header>
                  <s-table-header>Source</s-table-header>
                  <s-table-header>Status</s-table-header>
                </s-table-header-row>
                <s-table-body>
                  {recentEvents.map((ev, idx) => (
                    <s-table-row key={ev.id}>
                      <s-table-cell>
                        <span className="ef-tabular">{idx + 1}</span>
                      </s-table-cell>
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
                      <s-table-cell>
                        <s-badge tone={ev.source === "Booking" ? "info" : "neutral"}>
                          {ev.source}
                        </s-badge>
                      </s-table-cell>
                      <s-table-cell>
                        <EventStatusBadge status={ev.status} />
                      </s-table-cell>
                    </s-table-row>
                  ))}
                </s-table-body>
              </s-table>
            </div>
          )}
        </s-stack>
      </section>

      <section className="ef-card ef-card--tasks">
        <s-stack direction="block" gap="base">
          <SectionHeader
            title="Pending Tasks"
            subtitle="Overdue tasks shown first"
            icon="clipboard-checklist"
            topic="tasks"
            actionHref="/app/tasks?status=OPEN"
            actionLabel="View all"
          />
          {pendingTasks.length === 0 ? (
            <EmptyStateCard
              heading="No pending tasks"
              subheading="Create tasks for your events to stay ahead of deadlines."
              actionLabel="View Tasks"
              actionHref="/app/tasks"
              tone="warning"
            />
          ) : (
            <div className="ef-table-wrap ef-topic--tasks">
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
                      <s-table-cell>
                        <span className="ef-tabular">{idx + 1}</span>
                      </s-table-cell>
                      <s-table-cell>
                        <s-stack direction="inline" alignItems="center" gap="small-100">
                          {t.isOverdue ? <OverdueBadge /> : null}
                          <s-link href="/app/tasks">{t.title}</s-link>
                        </s-stack>
                      </s-table-cell>
                      <s-table-cell>
                        <s-link href={`/app/events/${t.eventId}`}>{t.eventName}</s-link>
                      </s-table-cell>
                      <s-table-cell>
                        <DateDisplay value={t.dueDate} ianaTimezone={shop.ianaTimezone} />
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
            </div>
          )}
        </s-stack>
      </section>

      <section className="ef-card ef-card--expenses">
        <s-stack direction="block" gap="base">
          <SectionHeader
            title="Recent Expenses"
            subtitle="Newest recorded event expenses"
            icon="receipt-rupee"
            topic="expenses"
            actionHref="/app/expenses"
            actionLabel="View all"
          />
          {recentExpenses.length === 0 ? (
            <EmptyStateCard
              heading="No expenses recorded"
              subheading="Record event expenses to compare estimated budget against actual spending."
              actionLabel="Go to Expenses"
              actionHref="/app/expenses"
              tone="warning"
            />
          ) : (
            <div className="ef-table-wrap ef-topic--expenses">
              <s-table variant="auto">
                <s-table-header-row>
                  <s-table-header>#</s-table-header>
                  <s-table-header>Expense</s-table-header>
                  <s-table-header>Event</s-table-header>
                  <s-table-header>Category</s-table-header>
                  <s-table-header>Date</s-table-header>
                  <s-table-header format="numeric">Amount</s-table-header>
                </s-table-header-row>
                <s-table-body>
                  {recentExpenses.map((ex, idx) => (
                    <s-table-row key={ex.id}>
                      <s-table-cell>
                        <span className="ef-tabular">{idx + 1}</span>
                      </s-table-cell>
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
            </div>
          )}
        </s-stack>
      </section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
