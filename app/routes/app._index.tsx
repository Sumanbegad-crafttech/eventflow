import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { getDashboardData } from "../models/dashboard.server";
import { updateShopSetupChecklist } from "../models/shop-setup.server";
import { shouldRevealProfit } from "../lib/finance.server";
import {
  parseFormWithSchema,
  setupChecklistDismissSchema,
  setupChecklistStepSchema,
} from "../lib/validation.server";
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
  ProgressBar,
  SectionHeader,
} from "../components/DesignPrimitives";
import {
  CategoryBreakdownChart,
  MonthlyBarChart,
  StatusBreakdownChart,
} from "../components/MiniCharts";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const includeProfit = shouldRevealProfit(request);
  const data = await getDashboardData(shop.id, shop.ianaTimezone, undefined, new Date(), {
    includeProfit,
  });

  return {
    shop,
    ...data,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const formData = await request.formData();
  const intent = String(formData.get("intent") ?? "");

  if (intent === "dismissChecklist") {
    const parsed = parseFormWithSchema(formData, setupChecklistDismissSchema);
    if (!parsed.ok) {
      return Response.json(
        { ok: false, formError: parsed.formError },
        { status: 400 },
      );
    }
    await updateShopSetupChecklist(shop.id, {
      intent: "dismissChecklist",
      dismissed: parsed.data.dismissed,
    });
    return Response.json({
      ok: true,
      toast: parsed.data.dismissed ? "Setup checklist hidden." : "Setup checklist restored.",
    });
  }

  if (intent === "toggleChecklistStep") {
    const parsed = parseFormWithSchema(formData, setupChecklistStepSchema);
    if (!parsed.ok) {
      return Response.json(
        { ok: false, formError: parsed.formError },
        { status: 400 },
      );
    }
    await updateShopSetupChecklist(shop.id, {
      intent: "toggleChecklistStep",
      step: parsed.data.step,
      done: parsed.data.done,
    });
    return Response.json({
      ok: true,
      toast: parsed.data.done ? "Step marked complete." : "Step marked incomplete.",
    });
  }

  return Response.json({ ok: false, formError: "Unsupported action." }, { status: 400 });
};

export default function DashboardPage() {
  const {
    shop,
    greeting,
    setupChecklist,
    attention,
    includeProfit,
    charts,
    stats,
    profitStats,
    recentBookings,
    recentEvents,
    upcomingEvents,
    pendingTasks,
    recentExpenses,
  } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<{ ok: boolean; toast?: string; formError?: string }>();
  const shopify = useAppBridge();

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok && fetcher.data.toast) {
      shopify.toast.show(fetcher.data.toast);
    }
  }, [fetcher.state, fetcher.data, shopify]);

  const submitSetup = (entries: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(entries)) fd.set(k, v);
    fetcher.submit(fd, { method: "post" });
  };
  const isUpdatingSetup = fetcher.state !== "idle";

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

      {!setupChecklist.dismissed ? (
        <section className="ef-card ef-card--bookings">
          <s-stack direction="block" gap="base">
            <s-stack direction="inline" justifyContent="space-between" alignItems="start" gap="base">
              <SectionHeader
                title="Get started with EventFlow"
                subtitle="Complete these 4 quick steps to accept bookings from your Shopify storefront"
                icon="check-circle"
                topic="bookings"
              />
              <s-button
                variant="tertiary"
                disabled={isUpdatingSetup}
                onClick={() =>
                  submitSetup({ intent: "dismissChecklist", dismissed: "true" })
                }
              >
                Dismiss
              </s-button>
            </s-stack>

            <ProgressBar
              value={setupChecklist.completedCount}
              max={setupChecklist.totalCount}
              label={`${setupChecklist.completedCount} of ${setupChecklist.totalCount} steps complete`}
              tone={setupChecklist.allDone ? "success" : "accent"}
            />

            <s-stack direction="block" gap="small-200">
              {setupChecklist.steps.map((step, idx) => (
                <div
                  key={step.id}
                  className={`ef-list-card ${step.done ? "ef-card--profit" : "ef-card--neutral"}`}
                >
                  <s-stack
                    direction="inline"
                    justifyContent="space-between"
                    alignItems="center"
                    gap="base"
                  >
                    <s-stack direction="block" gap="small-100">
                      <s-stack direction="inline" alignItems="center" gap="small-200">
                        <s-badge
                          tone={step.done ? "success" : "warning"}
                          icon={step.done ? "check-circle" : "clock"}
                        >
                          {step.done
                            ? step.autoDetected
                              ? "Auto-detected"
                              : "Done"
                            : `Step ${idx + 1}`}
                        </s-badge>
                        <s-heading>{step.title}</s-heading>
                      </s-stack>
                      <s-text color="subdued">{step.description}</s-text>
                    </s-stack>

                    <s-stack direction="inline" alignItems="center" gap="small-200">
                      <s-button
                        variant="secondary"
                        href={step.actionHref}
                        {...(step.isExternal ? { target: "_blank" } : {})}
                      >
                        {step.actionLabel}
                      </s-button>
                      {step.canManualToggle ? (
                        <s-button
                          variant={step.done ? "tertiary" : "primary"}
                          disabled={isUpdatingSetup}
                          onClick={() =>
                            submitSetup({
                              intent: "toggleChecklistStep",
                              step: step.id,
                              done: step.done ? "false" : "true",
                            })
                          }
                        >
                          {step.done ? "Mark undone" : "Mark as done"}
                        </s-button>
                      ) : null}
                    </s-stack>
                  </s-stack>
                </div>
              ))}
            </s-stack>
          </s-stack>
        </section>
      ) : null}

      <section className="ef-card ef-card--neutral">
        <s-stack direction="block" gap="base">
          <SectionHeader
            title="Business Overview"
            subtitle="Live counts and financial health across non-cancelled events"
            icon="money"
            topic="neutral"
            actionHref={includeProfit ? "/app" : undefined}
            actionLabel={includeProfit ? "Hide profit" : undefined}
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
              label="Revenue"
              value={formatMoney(stats.revenue, shop.currencyCode)}
              subtitle="Net revenue (non-cancelled)"
              href="/app/events"
              icon="money"
              tone="accent"
            />
            <SummaryCard
              label="Balance due"
              value={formatMoney(stats.balanceDue, shop.currencyCode)}
              subtitle="Gross selling − received (non-cancelled)"
              href="/app/events"
              icon="money"
              tone={Number(stats.balanceDue) > 0 ? "customer" : "profit"}
            />
            <SummaryCard
              label="Total Expenses"
              value={formatMoney(stats.totalExpensesPaid, shop.currencyCode)}
              subtitle="Paid across non-cancelled events"
              href="/app/expenses"
              icon="receipt-rupee"
              tone="expenses"
            />
            <SummaryCard
              label="Pending Vendor Payments"
              value={formatMoney(stats.pendingVendorPayments, shop.currencyCode)}
              subtitle={`${stats.pendingVendorsCount} vendor${stats.pendingVendorsCount === 1 ? "" : "s"} pending`}
              href="/app/vendors?status=PENDING_PAYMENTS"
              icon="clock"
              tone="vendors"
            />
            {includeProfit && profitStats ? (
              <SummaryCard
                label="Actual Profit"
                value={formatMoney(profitStats.actualProfit, shop.currencyCode)}
                subtitle="Profit so far (non-cancelled)"
                href="/app/events?profit=1"
                icon="money"
                tone={Number(profitStats.actualProfit) >= 0 ? "profit" : "critical"}
              />
            ) : (
              <div className="ef-kpi-card ef-topic--profit">
                <s-box padding="base" borderRadius="base">
                  <s-stack direction="block" gap="small-200">
                    <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="small-100">
                      <span className="ef-kpi-label">Actual Profit</span>
                      <span className="ef-kpi-icon ef-tone-profit" aria-hidden="true">
                        <s-icon type="money" />
                      </span>
                    </s-stack>
                    <span className="ef-kpi-sub">Hidden until calculated</span>
                    <div>
                      <s-button variant="primary" icon="money" href="/app?profit=1">
                        Calculate profit
                      </s-button>
                    </div>
                  </s-stack>
                </s-box>
              </div>
            )}
            {includeProfit && profitStats ? (
              <SummaryCard
                label="Projected Profit"
                value={formatMoney(profitStats.projectedProfit, shop.currencyCode)}
                subtitle="After committed & budget"
                href="/app/events?profit=1"
                icon="money"
                tone={Number(profitStats.projectedProfit) >= 0 ? "profit" : "critical"}
              />
            ) : (
              <div className="ef-kpi-card ef-topic--profit">
                <s-box padding="base" borderRadius="base">
                  <s-stack direction="block" gap="small-200">
                    <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="small-100">
                      <span className="ef-kpi-label">Projected Profit</span>
                      <span className="ef-kpi-icon ef-tone-profit" aria-hidden="true">
                        <s-icon type="money" />
                      </span>
                    </s-stack>
                    <span className="ef-kpi-sub">Hidden until calculated</span>
                    <div>
                      <s-button variant="primary" icon="money" href="/app?profit=1">
                        Calculate profit
                      </s-button>
                    </div>
                  </s-stack>
                </s-box>
              </div>
            )}
          </s-grid>
        </s-stack>
      </section>

      <section
        className={
          includeProfit && profitStats
            ? profitStats.eventsAtRisk.length > 0
              ? "ef-card ef-card--negative"
              : "ef-card ef-card--profit"
            : "ef-card ef-card--neutral"
        }
      >
        <s-stack direction="block" gap="base">
          <SectionHeader
            title="Events at Risk"
            subtitle="Negative profit, low margin (below 10%), or spending over effective budget"
            icon="alert-triangle"
            topic={includeProfit && profitStats && profitStats.eventsAtRisk.length === 0 ? "profit" : "tasks"}
            actionHref="/app/events?profit=1"
            actionLabel={includeProfit ? "View Events with Profit" : undefined}
          />
          {!includeProfit || !profitStats ? (
            <div className="ef-muted-panel">
              <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
                <s-text color="subdued">
                  Events at risk depend on profit and margin calculations and are hidden until requested.
                </s-text>
                <s-button variant="primary" icon="money" href="/app?profit=1">
                  Calculate profit
                </s-button>
              </s-stack>
            </div>
          ) : profitStats.eventsAtRisk.length === 0 ? (
            <EmptyStateCard
              heading="No events at risk"
              subheading="All non-cancelled events are within budget with at least 10% projected and actual margin."
              actionLabel="View Events"
              actionHref="/app/events?profit=1"
              tone="success"
            />
          ) : (
            <div className="ef-table-wrap ef-topic--expenses">
              <s-table variant="auto">
                <s-table-header-row>
                  <s-table-header>#</s-table-header>
                  <s-table-header>Event</s-table-header>
                  <s-table-header>Risk Factors</s-table-header>
                  <s-table-header format="numeric">Revenue</s-table-header>
                  <s-table-header format="numeric">Profit So Far</s-table-header>
                  <s-table-header format="numeric">Projected Profit</s-table-header>
                  <s-table-header format="numeric">Margin</s-table-header>
                </s-table-header-row>
                <s-table-body>
                  {profitStats.eventsAtRisk.map((ev, idx) => (
                    <s-table-row key={ev.eventId}>
                      <s-table-cell>
                        <span className="ef-tabular">{idx + 1}</span>
                      </s-table-cell>
                      <s-table-cell>
                        <s-stack direction="inline" alignItems="center" gap="small-100">
                          <s-link href={`/app/events/${ev.eventId}?profit=1`}>{ev.eventName}</s-link>
                          <EventStatusBadge status={ev.status} />
                        </s-stack>
                      </s-table-cell>
                      <s-table-cell>
                        <s-stack direction="inline" gap="small-100">
                          {ev.reasons.map((reason) => (
                            <s-badge
                              key={reason}
                              tone={reason.includes("Negative") || reason.includes("Over budget") ? "critical" : "warning"}
                              icon="alert-triangle"
                            >
                              {reason}
                            </s-badge>
                          ))}
                        </s-stack>
                      </s-table-cell>
                      <s-table-cell>
                        <MoneyDisplay amount={ev.revenue} currencyCode={shop.currencyCode} />
                      </s-table-cell>
                      <s-table-cell>
                        <MoneyDisplay
                          amount={ev.profitSoFar}
                          currencyCode={shop.currencyCode}
                          emphasis={Number(ev.profitSoFar) < 0 ? "negative" : "default"}
                        />
                      </s-table-cell>
                      <s-table-cell>
                        <MoneyDisplay
                          amount={ev.projectedProfit}
                          currencyCode={shop.currencyCode}
                          emphasis={Number(ev.projectedProfit) < 0 ? "negative" : "default"}
                        />
                      </s-table-cell>
                      <s-table-cell>
                        <span className="ef-tabular">
                          {ev.profitMarginPct !== null ? `${ev.profitMarginPct}%` : "N/A"}
                        </span>
                      </s-table-cell>
                    </s-table-row>
                  ))}
                </s-table-body>
              </s-table>
            </div>
          )}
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

      <section className="ef-card ef-card--customer">
        <s-stack direction="block" gap="base">
          <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
            <SectionHeader
              title="How to set up EventFlow"
              subtitle="Quick store setup guide (works with read_orders and read_products only)"
              icon="info"
              topic="customer"
            />
            {setupChecklist.dismissed ? (
              <s-button
                variant="secondary"
                disabled={isUpdatingSetup}
                onClick={() =>
                  submitSetup({ intent: "dismissChecklist", dismissed: "false" })
                }
              >
                Show Get Started Checklist
              </s-button>
            ) : null}
          </s-stack>
          <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
            <div className="ef-muted-panel">
              <s-stack direction="block" gap="small-100">
                <s-heading>1. Tag your package</s-heading>
                <s-text color="subdued">
                  In Shopify Products, add the tag <code>eventflow-package</code> to each service/event product.
                </s-text>
              </s-stack>
            </div>
            <div className="ef-muted-panel">
              <s-stack direction="block" gap="small-100">
                <s-heading>2. Add Theme Block</s-heading>
                <s-text color="subdued">
                  In Theme Editor &rarr; Default Product template, add the <strong>EventFlow Booking Form</strong> app block and save.
                </s-text>
              </s-stack>
            </div>
            <div className="ef-muted-panel">
              <s-stack direction="block" gap="small-100">
                <s-heading>3. Test &amp; Sync</s-heading>
                <s-text color="subdued">
                  Place a storefront test order; EventFlow creates the booking automatically (or click <strong>Sync Shopify orders</strong> on Bookings).
                </s-text>
              </s-stack>
            </div>
            <div className="ef-muted-panel">
              <s-stack direction="block" gap="small-100">
                <s-heading>4. Convert &amp; Manage</s-heading>
                <s-text color="subdued">
                  Confirm the booking and click <strong>Convert to Event</strong> to manage vendors, tasks, expenses, and customer payments.
                </s-text>
              </s-stack>
            </div>
          </s-grid>
        </s-stack>
      </section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
