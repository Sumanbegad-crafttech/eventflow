import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Link, useFetcher, useLoaderData } from "react-router";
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
  CollapsibleSection,
  DateBlockBadge,
  InitialsAvatar,
  PageHeaderBand,
  ProgressBar,
  SectionHeader,
} from "../components/DesignPrimitives";
import { LockedFeatureCard, LockedInlineCue } from "../components/PlanLock";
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
    planUsage,
    attention,
    includeProfit,
    charts,
    stats,
    profitStats,
    recentBookings,
    recentEvents,
    upcomingCalendarEvents,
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

  const [setupExpanded, setSetupExpanded] = useState(false);
  const [moreStatsOpen, setMoreStatsOpen] = useState(includeProfit);
  const [activeListTab, setActiveListTab] = useState<
    "upcoming" | "bookings" | "events" | "tasks" | "expenses"
  >("upcoming");

  useEffect(() => {
    if (includeProfit) setMoreStatsOpen(true);
  }, [includeProfit]);

  const shopDisplayName = shop.name || shop.shopDomain.replace(".myshopify.com", "");
  const summaryNode = (
    <>
      <Link to="/app/events?upcoming=1" className="ef-band-summary-link">
        {attention.eventsNext7DaysCount} event(s) in the next 7 days
      </Link>
      {" · "}
      <Link to="/app/tasks?status=OPEN" className="ef-band-summary-link">
        {attention.overdueTasksCount} task(s) overdue
      </Link>
      {" · "}
      <Link to="/app/bookings?status=PENDING" className="ef-band-summary-link">
        {attention.pendingBookingsCount} pending booking(s)
      </Link>
    </>
  );

  return (
    <s-page heading="EventFlow Dashboard" inlineSize="large">
      {!shop.metadataSyncedAt ? (
        <s-banner tone="warning" heading="Store currency & timezone pending sync">
          EventFlow could not fetch your store currency and timezone from Shopify Admin yet. Reload the page to retry.
        </s-banner>
      ) : null}

      <div className="ef-stack-16">
      <PageHeaderBand
        eyebrow="EventFlow Overview"
        title={`${greeting}, ${shopDisplayName}`}
        subtitle={summaryNode}
        primaryAction={{ label: "Create Event", href: "/app/events/new", icon: "plus" }}
        moreActions={[
          { label: "View Bookings", href: "/app/bookings", icon: "order" },
          {
            label: "Calendar View",
            href: "/app/calendar",
            icon: "calendar",
            lockLabel: !planUsage.features.calendar ? "Available on Pro" : undefined,
          },
          {
            label: includeProfit ? "Hide profit" : "Calculate profit",
            href: includeProfit ? "/app" : "/app?profit=1",
            icon: "money",
          },
        ]}
      />

      {!setupChecklist.dismissed ? (
        <section className="ef-card ef-setup-bar" aria-label="Setup checklist">
          <div className="ef-setup-bar-row">
            <div className="ef-setup-bar-left">
              <s-badge tone={setupChecklist.allDone ? "success" : "info"} icon="check-circle">
                Setup {setupChecklist.completedCount}/{setupChecklist.totalCount}
              </s-badge>
              <s-text>
                {setupChecklist.allDone
                  ? "All setup steps complete — your store is ready for bookings."
                  : "Get started: complete 4 quick steps to accept storefront bookings."}
              </s-text>
            </div>
            <div className="ef-setup-bar-actions">
              <s-button
                variant="secondary"
                onClick={() => setSetupExpanded((prev) => !prev)}
              >
                {setupExpanded ? "Hide checklist" : "Show checklist"}
              </s-button>
              <s-button
                variant="tertiary"
                disabled={isUpdatingSetup}
                onClick={() =>
                  submitSetup({ intent: "dismissChecklist", dismissed: "true" })
                }
              >
                Dismiss
              </s-button>
            </div>
          </div>

          <div className="ef-collapsible-body" hidden={!setupExpanded}>
            <s-stack direction="block" gap="base">
              <ProgressBar
                value={setupChecklist.completedCount}
                max={setupChecklist.totalCount}
                label={`${setupChecklist.completedCount} of ${setupChecklist.totalCount} steps complete`}
                tone={setupChecklist.allDone ? "success" : "accent"}
              />
              <div className="ef-flat-list">
                {setupChecklist.steps.map((step, idx) => (
                  <div key={step.id} className="ef-flat-row">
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
              </div>
            </s-stack>
          </div>
        </section>
      ) : null}

      {planUsage ? (
        <section className="ef-card ef-usage-strip" aria-label="Plan usage">
          <s-stack
            direction="inline"
            justifyContent="space-between"
            alignItems="center"
            gap="base"
          >
            <div style={{ flex: "1 1 280px", minWidth: 0 }}>
              <s-stack direction="block" gap="small-200">
                <s-stack direction="inline" alignItems="center" gap="small-200">
                  <s-badge
                    tone={
                      planUsage.activeEvents.atLimit
                        ? "critical"
                        : planUsage.activeEvents.nearLimit ||
                            planUsage.vendors.nearLimit ||
                            planUsage.vendors.atLimit
                          ? "warning"
                          : "info"
                    }
                  >
                    {planUsage.planName} plan
                  </s-badge>
                  <s-text>
                    {planUsage.activeEvents.limit !== null
                      ? `${planUsage.activeEvents.used} of ${planUsage.activeEvents.limit} active events`
                      : `${planUsage.activeEvents.used} active events (Unlimited)`}
                    {" · "}
                    {planUsage.vendors.limit !== null
                      ? `${planUsage.vendors.used} of ${planUsage.vendors.limit} vendors`
                      : `${planUsage.vendors.used} vendors (Unlimited)`}
                  </s-text>
                </s-stack>
                {planUsage.activeEvents.limit !== null ? (
                  <ProgressBar
                    value={planUsage.activeEvents.used}
                    max={planUsage.activeEvents.limit}
                    label="Active events capacity"
                    valueLabel={`${planUsage.activeEvents.used}/${planUsage.activeEvents.limit}`}
                    tone={
                      planUsage.activeEvents.atLimit
                        ? "critical"
                        : planUsage.activeEvents.nearLimit
                          ? "warning"
                          : "accent"
                    }
                  />
                ) : null}
                {planUsage.activeEvents.atLimit ||
                planUsage.activeEvents.nearLimit ||
                planUsage.vendors.atLimit ||
                planUsage.vendors.nearLimit ? (
                  <s-text tone="caution">
                    {planUsage.activeEvents.atLimit || planUsage.vendors.atLimit
                      ? "You reached your plan limit. Upgrade to add more events or vendors."
                      : "You have used 80%+ of your current plan capacity. Upgrade early to avoid interruptions."}
                  </s-text>
                ) : null}
              </s-stack>
            </div>
            <s-button
              variant={
                planUsage.activeEvents.atLimit || planUsage.activeEvents.nearLimit
                  ? "primary"
                  : "secondary"
              }
              href="/app/plans"
            >
              {planUsage.planKey === "free" ? "Upgrade plan" : "Manage plan"}
            </s-button>
          </s-stack>
        </section>
      ) : null}

      {/* 4 Main KPI Cards */}
      <s-grid gridTemplateColumns="repeat(auto-fit, minmax(210px, 1fr))" gap="base">
        <SummaryCard
          label="Bookings to review"
          value={stats.pendingBookings}
          subtitle="Pending bookings"
          href="/app/bookings?status=PENDING"
          icon="clock"
          tone="warning"
        />
        <SummaryCard
          label="Upcoming events"
          value={stats.upcomingEventsCount}
          subtitle="Scheduled ahead"
          href="/app/events?upcoming=1"
          icon="calendar-check"
          tone="events"
        />
        {stats.pendingVendorPayments !== null ? (
          <SummaryCard
            label="Pending vendor payments"
            value={formatMoney(stats.pendingVendorPayments, shop.currencyCode)}
            subtitle={`${stats.pendingVendorsCount ?? 0} vendor${stats.pendingVendorsCount === 1 ? "" : "s"} pending`}
            href="/app/vendors?status=PENDING_PAYMENTS"
            icon="clock"
            tone="vendors"
          />
        ) : (
          <LockedFeatureCard
            title="Pending vendor payments"
            description="Track unpaid vendor dues across all active events."
            requiredPlan="Pro"
            compact
          />
        )}
        {stats.balanceDue !== null ? (
          <SummaryCard
            label="Balance due"
            value={formatMoney(stats.balanceDue, shop.currencyCode)}
            subtitle="Gross selling − received (non-cancelled)"
            href="/app/events"
            icon="money"
            tone={Number(stats.balanceDue) > 0 ? "customer" : "profit"}
          />
        ) : (
          <LockedFeatureCard
            title="Balance due"
            description="Track customer payments received and remaining balance due."
            requiredPlan="Pro"
            compact
          />
        )}
      </s-grid>

      {/* Collapsible More Stats (all other KPIs + Profit + Events at Risk) */}
      <div className="ef-stack-16">
        <div className="ef-summary-strip">
          <button
            type="button"
            className="ef-collapsible-trigger"
            aria-expanded={moreStatsOpen}
            aria-controls="ef-more-stats-panel"
            onClick={() => setMoreStatsOpen((prev) => !prev)}
          >
            <span className="ef-collapsible-title-wrap">
              <span className="ef-section-bar">
                <span className="ef-section-title">More stats</span>
                <span className="ef-section-subtitle">
                  Counts, revenue, expenses, profit &amp; events at risk
                </span>
              </span>
            </span>
            <span className="ef-collapsible-chevron" aria-hidden="true">
              <s-icon type={moreStatsOpen ? "chevron-up" : "chevron-down"} size="small" />
              <span>{moreStatsOpen ? "Hide" : "Show"}</span>
            </span>
          </button>
          <div className="ef-summary-strip-actions">
            {includeProfit ? (
              <s-button variant="secondary" icon="money" href="/app">
                Hide profit
              </s-button>
            ) : (
              <s-button variant="primary" icon="money" href="/app?profit=1">
                Calculate profit
              </s-button>
            )}
          </div>
        </div>

        <div id="ef-more-stats-panel" className="ef-stack-16" hidden={!moreStatsOpen}>
          <s-grid gridTemplateColumns="repeat(auto-fit, minmax(195px, 1fr))" gap="base">
            <SummaryCard
              label="Total Bookings"
              value={stats.totalBookings}
              href="/app/bookings"
              icon="order"
              tone="bookings"
            />
            <SummaryCard
              label="Total Events"
              value={stats.totalEvents}
              href="/app/events"
              icon="calendar"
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
              label="Total Expenses"
              value={formatMoney(stats.totalExpensesPaid, shop.currencyCode)}
              subtitle="Paid across non-cancelled events"
              href="/app/expenses"
              icon="receipt-rupee"
              tone="expenses"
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
              <div className="ef-kpi-card">
                <s-box padding="base" borderRadius="base">
                  <s-stack direction="block" gap="small-200">
                    <div className="ef-kpi-header">
                      <span className="ef-kpi-label">Actual Profit</span>
                    </div>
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
            {planUsage.features.advancedMoney ? (
              includeProfit && profitStats && profitStats.projectedProfit !== null ? (
                <SummaryCard
                  label="Projected Profit"
                  value={formatMoney(profitStats.projectedProfit, shop.currencyCode)}
                  subtitle="After committed & budget"
                  href="/app/events?profit=1"
                  icon="money"
                  tone={Number(profitStats.projectedProfit) >= 0 ? "profit" : "critical"}
                />
              ) : (
                <div className="ef-kpi-card">
                  <s-box padding="base" borderRadius="base">
                    <s-stack direction="block" gap="small-200">
                      <div className="ef-kpi-header">
                        <span className="ef-kpi-label">Projected Profit</span>
                      </div>
                      <span className="ef-kpi-sub">Hidden until calculated</span>
                      <div>
                        <s-button variant="primary" icon="money" href="/app?profit=1">
                          Calculate profit
                        </s-button>
                      </div>
                    </s-stack>
                  </s-box>
                </div>
              )
            ) : (
              <LockedFeatureCard
                title="Projected Profit"
                description="Forecast profit after committed vendor costs and budgets."
                requiredPlan="Pro"
                compact
              />
            )}
          </s-grid>

          <section className="ef-card">
            <s-stack direction="block" gap="base">
              <SectionHeader
                title="Events at Risk"
                subtitle="Negative profit, low margin (below 10%), or spending over effective budget"
                icon="alert-triangle"
                actionHref={planUsage.features.advancedMoney ? "/app/events?profit=1" : undefined}
                actionLabel={
                  planUsage.features.advancedMoney && includeProfit
                    ? "View Events with Profit"
                    : undefined
                }
              />
              {!planUsage.features.advancedMoney ? (
                <LockedFeatureCard
                  title="Events at Risk alerts"
                  description="Identify events with negative profit, low margin (<10%), or spending over budget."
                  requiredPlan="Pro"
                />
              ) : !includeProfit || !profitStats || !profitStats.eventsAtRisk ? (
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
                <div className="ef-table-wrap">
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
                              <Link to={`/app/events/${ev.eventId}?profit=1`} className="ef-cell-link">
                                {ev.eventName}
                              </Link>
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
        </div>
      </div>

      {/* Compact Tabbed Lists: Upcoming / Recent Bookings / Recent Events / Pending Tasks / Recent Expenses */}
      <section className="ef-card" aria-label="Activity lists">
        <s-stack direction="block" gap="base">
          <div className="ef-status-tabs" role="tablist" aria-label="Dashboard activity tabs">
            <button
              type="button"
              role="tab"
              aria-selected={activeListTab === "upcoming"}
              className={`ef-tab-btn ${activeListTab === "upcoming" ? "ef-tab-btn--active" : ""}`}
              onClick={() => setActiveListTab("upcoming")}
            >
              Upcoming ({upcomingCalendarEvents.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeListTab === "bookings"}
              className={`ef-tab-btn ${activeListTab === "bookings" ? "ef-tab-btn--active" : ""}`}
              onClick={() => setActiveListTab("bookings")}
            >
              Recent Bookings ({recentBookings.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeListTab === "events"}
              className={`ef-tab-btn ${activeListTab === "events" ? "ef-tab-btn--active" : ""}`}
              onClick={() => setActiveListTab("events")}
            >
              Recent Events ({recentEvents.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeListTab === "tasks"}
              className={`ef-tab-btn ${activeListTab === "tasks" ? "ef-tab-btn--active" : ""}`}
              onClick={() => setActiveListTab("tasks")}
            >
              Pending Tasks ({pendingTasks.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeListTab === "expenses"}
              className={`ef-tab-btn ${activeListTab === "expenses" ? "ef-tab-btn--active" : ""}`}
              onClick={() => setActiveListTab("expenses")}
            >
              Recent Expenses ({recentExpenses.length})
            </button>
          </div>

          <div role="tabpanel" className="ef-tab-panel" hidden={activeListTab !== "upcoming"}>
            <s-stack direction="block" gap="base">
              <SectionHeader
                title="Upcoming Events"
                subtitle="Next 14 days · Non-cancelled events (tap to open)"
                icon="calendar-check"
                actionHref={planUsage.features.calendar ? "/app/calendar" : undefined}
                actionLabel={planUsage.features.calendar ? "View full calendar" : undefined}
                rightSlot={
                  !planUsage.features.calendar ? (
                    <LockedInlineCue label="Month Calendar" requiredPlan="Pro" />
                  ) : undefined
                }
              />
              {upcomingCalendarEvents.length === 0 ? (
                <EmptyStateCard
                  heading="No events in the next 14 days"
                  subheading="Your schedule for the next two weeks is clear. Open the calendar or create an event."
                  actionLabel="View full calendar"
                  actionHref="/app/calendar"
                  tone="accent"
                />
              ) : (
                <div className="ef-cal-strip">
                  {upcomingCalendarEvents.map((ev) => (
                    <Link
                      key={ev.id}
                      to={`/app/events/${ev.id}`}
                      className="ef-cal-strip-row"
                    >
                      <div className="ef-cal-strip-main">
                        <DateBlockBadge value={ev.eventDate} ianaTimezone={shop.ianaTimezone} />
                        <div className="ef-cal-strip-info">
                          <span className="ef-cal-strip-title">{ev.name}</span>
                          <span className="ef-cal-strip-meta">
                            {ev.dateFormatted}
                            {ev.startTimeFormatted ? ` · ${ev.startTimeFormatted}` : ""}
                          </span>
                        </div>
                      </div>
                      <div className="ef-cal-strip-status">
                        <EventStatusBadge status={ev.status} />
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </s-stack>
          </div>

          <div role="tabpanel" className="ef-tab-panel" hidden={activeListTab !== "bookings"}>
            <s-stack direction="block" gap="base">
              <SectionHeader
                title="Recent Bookings"
                subtitle="Latest storefront & manual bookings"
                icon="order"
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
                <div className="ef-table-wrap">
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
                              <Link to={`/app/bookings/${b.id}`} className="ef-cell-link">
                                {b.customerName}
                              </Link>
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
          </div>

          <div role="tabpanel" className="ef-tab-panel" hidden={activeListTab !== "events"}>
            <s-stack direction="block" gap="base">
              <SectionHeader
                title="Recent Events"
                subtitle="Latest created events (all statuses, including manual events)"
                icon="calendar"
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
                <div className="ef-table-wrap">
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
                            <Link to={`/app/events/${ev.id}`} className="ef-cell-link">
                              {ev.name}
                            </Link>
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
          </div>

          <div role="tabpanel" className="ef-tab-panel" hidden={activeListTab !== "tasks"}>
            <s-stack direction="block" gap="base">
              <SectionHeader
                title="Pending Tasks"
                subtitle="Overdue tasks shown first"
                icon="clipboard-checklist"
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
                <div className="ef-table-wrap">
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
                              <Link to="/app/tasks" className="ef-cell-link">
                                {t.title}
                              </Link>
                            </s-stack>
                          </s-table-cell>
                          <s-table-cell>
                            <Link to={`/app/events/${t.eventId}`} className="ef-cell-link">
                              {t.eventName}
                            </Link>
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
          </div>

          <div role="tabpanel" className="ef-tab-panel" hidden={activeListTab !== "expenses"}>
            <s-stack direction="block" gap="base">
              <SectionHeader
                title="Recent Expenses"
                subtitle="Newest recorded event expenses"
                icon="receipt-rupee"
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
                <div className="ef-table-wrap">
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
                            <Link to="/app/expenses" className="ef-cell-link">
                              {ex.title}
                            </Link>
                          </s-table-cell>
                          <s-table-cell>
                            <Link to={`/app/events/${ex.eventId}`} className="ef-cell-link">
                              {ex.eventName}
                            </Link>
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
          </div>
        </s-stack>
      </section>

      {/* Charts in a collapsible */}
      <CollapsibleSection
        title="Activity & Breakdown"
        subtitle="Booking trends, spending mix, and event lifecycle"
        defaultOpen={false}
      >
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
          />
          <StatusBreakdownChart
            title="Event Status Breakdown"
            subtitle="All events across statuses"
            data={charts.eventStatusBreakdown}
          />
        </div>
      </CollapsibleSection>

      {/* Setup guide in a collapsible */}
      <CollapsibleSection
        title="How to set up EventFlow"
        subtitle="Quick store setup guide (works with read_orders and read_products only)"
        defaultOpen={false}
        rightSlot={
          setupChecklist.dismissed ? (
            <s-button
              variant="secondary"
              disabled={isUpdatingSetup}
              onClick={() =>
                submitSetup({ intent: "dismissChecklist", dismissed: "false" })
              }
            >
              Show Get Started Checklist
            </s-button>
          ) : undefined
        }
      >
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
      </CollapsibleSection>
      </div>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
