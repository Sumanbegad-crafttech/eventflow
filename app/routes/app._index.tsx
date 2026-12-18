import { useCallback, useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Link, useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { requireAuthenticatedShop } from "../models/shop.server";
import {
  getDashboardData,
  type BookingMonthlyHistory,
} from "../models/dashboard.server";
import { updateShopSetupChecklist } from "../models/shop-setup.server";
import { shouldRevealProfit } from "../lib/finance.server";
import {
  mergeDashboardTasks,
  type DashboardTaskOverride,
} from "../lib/display-helpers";
import {
  parseFormWithSchema,
  setupChecklistDismissSchema,
  setupChecklistStepSchema,
} from "../lib/validation.server";
import { formatDate, formatMoney } from "../lib/format";
import { SummaryCard } from "../components/SummaryCard";
import {
  BookingStatusBadge,
  EventStatusBadge,
  EventStatusIconOnly,
  ExpenseCategoryBadge,
  OverdueBadge,
  TaskPriorityBadge,
  TaskStatusBadge,
} from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { MoneyDisplay } from "../components/MoneyDisplay";
import { EmptyStateCard } from "../components/EmptyStateCard";
import { FormErrorBanner } from "../components/FormErrorBanner";
import {
  AttentionChip,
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
  RankedBarChart,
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

interface DashboardTaskItem {
  id: string;
  title: string;
  eventId: string;
  eventName: string;
  dueDate: string | null;
  priority: string;
  status: string;
  isOverdue: boolean;
}

function DashboardPendingTaskRow({
  task,
  index,
  ianaTimezone,
  onOptimisticStatus,
  onStatusConfirmed,
  onStatusFailed,
  onTaskError,
}: {
  task: DashboardTaskItem;
  index: number;
  ianaTimezone: string | null | undefined;
  onOptimisticStatus: (task: DashboardTaskItem, nextStatus: string) => void;
  onStatusConfirmed: (taskId: string, confirmedStatus: string) => void;
  onStatusFailed: (taskId: string, message: string) => void;
  onTaskError: (message: string | null) => void;
}) {
  const rowFetcher = useFetcher<{ ok: boolean; toast?: string; formError?: string }>();
  const shopify = useAppBridge();
  const pendingSubmittedRef = useRef<string | null>(null);

  useEffect(() => {
    if (rowFetcher.state !== "idle" || pendingSubmittedRef.current === null) return;
    const submittedStatus = pendingSubmittedRef.current;
    pendingSubmittedRef.current = null;

    if (rowFetcher.data?.ok) {
      onStatusConfirmed(task.id, submittedStatus);
      onTaskError(null);
      if (rowFetcher.data.toast) {
        shopify.toast.show(rowFetcher.data.toast);
      }
    } else {
      const msg = rowFetcher.data?.formError ?? "Could not update task status.";
      onStatusFailed(task.id, msg);
      shopify.toast.show(msg, { isError: true });
    }
  }, [
    rowFetcher.state,
    rowFetcher.data,
    task.id,
    shopify,
    onStatusConfirmed,
    onStatusFailed,
    onTaskError,
  ]);

  const displayStatus = task.status;
  const isDone = displayStatus === "COMPLETED";
  const isOverdue = task.isOverdue && !isDone;

  return (
    <s-table-row>
      <s-table-cell>
        <span className="ef-tabular">{index + 1}</span>
      </s-table-cell>
      <s-table-cell>
        <s-stack direction="inline" alignItems="center" gap="small-100">
          {isOverdue ? <OverdueBadge /> : null}
          <span className={isDone ? "ef-strikethrough ef-muted" : undefined}>
            <Link to="/app/tasks" className="ef-inline-link">
              {task.title}
            </Link>
          </span>
        </s-stack>
      </s-table-cell>
      <s-table-cell>
        <Link to={`/app/events/${task.eventId}`} className="ef-inline-link">
          {task.eventName}
        </Link>
      </s-table-cell>
      <s-table-cell>
        <span className={isOverdue ? "ef-task-due--overdue" : undefined}>
          <DateDisplay value={task.dueDate} ianaTimezone={ianaTimezone} />
        </span>
      </s-table-cell>
      <s-table-cell>
        <TaskPriorityBadge priority={task.priority} />
      </s-table-cell>
      <s-table-cell>
        <TaskStatusBadge status={displayStatus} />
      </s-table-cell>
      <s-table-cell>
        <label
          className={`ef-task-done-control ${isDone ? "ef-task-done-control--checked" : ""}`}
          title={isDone ? "Click to undo completion" : "Mark task done"}
        >
          <input
            type="checkbox"
            className="ef-task-checkbox"
            checked={isDone}
            aria-label={isDone ? `Undo ${task.title}` : `Mark ${task.title} done`}
            onChange={(e) => {
              const nextStatus = e.currentTarget.checked ? "COMPLETED" : "TODO";
              pendingSubmittedRef.current = nextStatus;
              onTaskError(null);
              onOptimisticStatus(task, nextStatus);
              rowFetcher.submit(
                { intent: "updateStatus", taskId: task.id, status: nextStatus },
                { method: "post", action: "/app/tasks" },
              );
            }}
          />
          <span>{isDone ? "Done" : "Mark done"}</span>
        </label>
      </s-table-cell>
    </s-table-row>
  );
}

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
    pendingBookingsPreview,
    recentEvents,
    upcomingCalendarEvents,
    pendingTasks,
    recentExpenses,
  } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<{ ok: boolean; toast?: string; formError?: string }>();
  const historyFetcher = useFetcher<BookingMonthlyHistory>();
  const [taskRowError, setTaskRowError] = useState<string | null>(null);
  const [taskOverrides, setTaskOverrides] = useState<
    Record<string, DashboardTaskOverride<DashboardTaskItem>>
  >({});
  const [showPendingPopup, setShowPendingPopup] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const shopify = useAppBridge();
  const pendingPopupStorageKey = `ef_pending_booking_popup_seen:${shop.id}`;

  useEffect(() => {
    if (!historyOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setHistoryOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [historyOpen]);

  const openHistoryModal = () => {
    setHistoryOpen(true);
    historyFetcher.load("/app/bookings-history");
  };

  useEffect(() => {
    if (attention.pendingBookingsCount <= 0 || pendingBookingsPreview.length === 0) {
      setShowPendingPopup(false);
      return;
    }
    try {
      const seen = window.sessionStorage.getItem(pendingPopupStorageKey);
      if (!seen) {
        window.sessionStorage.setItem(pendingPopupStorageKey, "1");
        setShowPendingPopup(true);
      }
    } catch {
      setShowPendingPopup(true);
    }
  }, [pendingPopupStorageKey, attention.pendingBookingsCount, pendingBookingsPreview.length]);

  const handleOptimisticTaskStatus = useCallback(
    (task: DashboardTaskItem, nextStatus: string) => {
      setTaskOverrides((prev) => ({
        ...prev,
        [task.id]: { task, status: nextStatus },
      }));
    },
    [],
  );

  const handleTaskStatusConfirmed = useCallback(
    (taskId: string, confirmedStatus: string) => {
      if (confirmedStatus !== "COMPLETED") {
        setTaskOverrides((prev) => {
          const next = { ...prev };
          delete next[taskId];
          return next;
        });
      }
    },
    [],
  );

  const handleTaskStatusFailed = useCallback((taskId: string, message: string) => {
    setTaskOverrides((prev) => {
      const next = { ...prev };
      delete next[taskId];
      return next;
    });
    setTaskRowError(message);
  }, []);

  const displayedPendingTasks = mergeDashboardTasks(pendingTasks, taskOverrides);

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

  return (
    <s-page heading="EventFlow Dashboard" inlineSize="large">
      {showPendingPopup && attention.pendingBookingsCount > 0 && pendingBookingsPreview.length > 0 ? (
        <aside
          className="ef-pending-popup"
          role="status"
          aria-live="polite"
          aria-label="Pending bookings notification"
        >
          <div className="ef-pending-popup-header">
            <div className="ef-pending-popup-title">
              <s-icon type="clock" tone="warning" size="small" />
              <span>{attention.pendingBookingsCount} pending booking(s)</span>
            </div>
            <button
              type="button"
              className="ef-pending-popup-close"
              aria-label="Dismiss pending bookings notification"
              onClick={() => setShowPendingPopup(false)}
            >
              ×
            </button>
          </div>
          <div className="ef-pending-popup-list">
            {pendingBookingsPreview.map((b) => (
              <Link
                key={b.id}
                to={`/app/bookings/${b.id}`}
                className="ef-pending-popup-row"
                onClick={() => setShowPendingPopup(false)}
              >
                <span className="ef-pending-popup-customer">{b.customerName}</span>
                <span className="ef-pending-popup-meta">
                  {b.eventLabel} ·{" "}
                  {b.eventDate ? formatDate(b.eventDate, shop.ianaTimezone) : "Date TBD"}
                </span>
              </Link>
            ))}
          </div>
          <div className="ef-pending-popup-footer">
            <Link
              to="/app/bookings?status=PENDING"
              className="ef-inline-link"
              onClick={() => setShowPendingPopup(false)}
            >
              View all
            </Link>
          </div>
        </aside>
      ) : null}

      {!shop.metadataSyncedAt ? (
        <s-banner tone="warning" heading="Store currency & timezone pending sync">
          EventFlow could not fetch your store currency and timezone from Shopify Admin yet. Reload the page to retry.
        </s-banner>
      ) : null}

      <s-stack direction="block" gap="base">
      <PageHeaderBand
        eyebrow="EventFlow Overview"
        title={greeting}
        primaryAction={{ label: "Create Event", href: "/app/events/new", icon: "plus" }}
        secondaryActions={[{ label: "View Bookings", href: "/app/bookings", icon: "order" }]}
      >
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
      </PageHeaderBand>

      {!setupChecklist.dismissed ? (
        <section className="ef-card">
          <s-stack direction="block" gap="base">
            <s-stack direction="inline" justifyContent="space-between" alignItems="start" gap="base">
              <SectionHeader
                title="Get started with EventFlow"
                subtitle="Complete these 4 quick steps to accept bookings from your Shopify storefront"
                icon="check-circle"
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
                <div key={step.id} className="ef-list-card">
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

      <section className="ef-card">
        <s-stack direction="block" gap="base">
          <SectionHeader
            title="Business Overview"
            subtitle="Live counts and financial health across non-cancelled events"
            icon="money"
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
            <SummaryCard
              label="Total Expenses"
              value={formatMoney(stats.totalExpensesPaid, shop.currencyCode)}
              subtitle="Paid across non-cancelled events"
              href="/app/expenses"
              icon="receipt-rupee"
              tone="expenses"
            />
            {stats.pendingVendorPayments !== null ? (
              <SummaryCard
                label="Pending Vendor Payments"
                value={formatMoney(stats.pendingVendorPayments, shop.currencyCode)}
                subtitle={`${stats.pendingVendorsCount ?? 0} vendor${stats.pendingVendorsCount === 1 ? "" : "s"} pending`}
                href="/app/vendors?status=PENDING_PAYMENTS"
                icon="clock"
                tone="vendors"
              />
            ) : (
              <LockedFeatureCard
                title="Pending Vendor Payments"
                description="Track unpaid vendor dues across all active events."
                requiredPlan="Pro"
                compact
              />
            )}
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
        </s-stack>
      </section>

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

      <section className="ef-card">
        <s-stack direction="block" gap="base">
          <SectionHeader
            title="Activity & Breakdown"
            subtitle="Booking pipeline, task health, top vendors, and monthly bookings"
            icon="calendar-check"
          />
          <div className="ef-chart-grid ef-chart-grid--2x2">
            <StatusBreakdownChart
              title="Booking pipeline"
              subtitle="Click any stage to view matching bookings"
              unitLabel="booking(s)"
              emptyHeading="No bookings yet"
              emptySubheading="Storefront and manual bookings will appear here."
              data={charts.bookingPipelineBreakdown}
            />
            <StatusBreakdownChart
              title="Task health"
              subtitle="Completed, pending, and overdue tasks"
              unitLabel="task(s)"
              emptyHeading="No tasks yet"
              emptySubheading="Tasks across your events will appear here."
              data={charts.taskHealthBreakdown}
            />
            <MonthlyBarChart
              title="Bookings per Month"
              subtitle="Last 6 months · Click to view up to 24 months"
              data={charts.bookingsByMonth}
              onOpenDetails={openHistoryModal}
              detailsLabel="View history"
              detailsAriaLabel="Open Bookings per Month full history"
            />
            <RankedBarChart
              title={
                charts.topVendorsByEvents.length > 0
                  ? `Top ${charts.topVendorsByEvents.length} vendors by events`
                  : "Top vendors by events"
              }
              subtitle="Vendors with the most events"
              data={charts.topVendorsByEvents}
            />
          </div>

          <details className="ef-more-charts">
            <summary className="ef-more-charts-summary">
              <span className="ef-more-charts-title">More charts</span>
              <span className="ef-more-charts-hint">
                Next 30 days, Expenses by Category, Event Status Breakdown
              </span>
            </summary>
            <div className="ef-chart-grid ef-more-charts-grid">
              <MonthlyBarChart
                title="Next 30 days"
                subtitle="Events per week"
                unitLabel="upcoming"
                emptyHeading="No events in the next 30 days"
                emptySubheading="Upcoming events over the next 4 weeks will appear here."
                data={charts.upcomingEventsByWeek}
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
          </details>
        </s-stack>
      </section>

      <section className="ef-card">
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
                      {ev.startTimeFormatted ? (
                        <span className="ef-cal-strip-meta">{ev.startTimeFormatted}</span>
                      ) : null}
                    </div>
                  </div>
                  <div className="ef-cal-strip-status">
                    <EventStatusIconOnly status={ev.status} />
                  </div>
                </Link>
              ))}
            </div>
          )}
        </s-stack>
      </section>

      <section className="ef-card">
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
                  <s-table-header>Action</s-table-header>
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
                      <s-table-cell>
                        <s-link href={`/app/bookings/${b.id}`}>Edit</s-link>
                      </s-table-cell>
                    </s-table-row>
                  ))}
                </s-table-body>
              </s-table>
            </div>
          )}
        </s-stack>
      </section>

      <section className="ef-card">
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
                  <s-table-header>Action</s-table-header>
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
                      <s-table-cell>
                        <s-link href={`/app/events/${ev.id}/edit`}>Edit</s-link>
                      </s-table-cell>
                    </s-table-row>
                  ))}
                </s-table-body>
              </s-table>
            </div>
          )}
        </s-stack>
      </section>

      <section className="ef-card">
        <s-stack direction="block" gap="base">
          <SectionHeader
            title="Pending Tasks"
            subtitle="Overdue tasks shown first"
            icon="clipboard-checklist"
            actionHref="/app/tasks?status=OPEN"
            actionLabel="View all"
          />
          {taskRowError ? <FormErrorBanner message={taskRowError} /> : null}
          {displayedPendingTasks.length === 0 ? (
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
                  <s-table-header>Done</s-table-header>
                </s-table-header-row>
                <s-table-body>
                  {displayedPendingTasks.map((t, idx) => (
                    <DashboardPendingTaskRow
                      key={t.id}
                      task={t}
                      index={idx}
                      ianaTimezone={shop.ianaTimezone}
                      onOptimisticStatus={handleOptimisticTaskStatus}
                      onStatusConfirmed={handleTaskStatusConfirmed}
                      onStatusFailed={handleTaskStatusFailed}
                      onTaskError={setTaskRowError}
                    />
                  ))}
                </s-table-body>
              </s-table>
            </div>
          )}
        </s-stack>
      </section>

      <section className="ef-card">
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

      <section className="ef-card">
        <s-stack direction="block" gap="base">
          <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
            <SectionHeader
              title="How to set up EventFlow"
              subtitle="Quick store setup guide (works with read_orders and read_products only)"
              icon="info"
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

      {historyOpen ? (
        <div
          className="ef-vendor-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setHistoryOpen(false);
            }
          }}
        >
          <div
            className="ef-vendor-modal ef-history-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ef-bookings-history-title"
          >
            <div className="ef-vendor-modal-header">
              <div>
                <h2 id="ef-bookings-history-title" className="ef-section-title">
                  Bookings per Month
                </h2>
                <p className="ef-section-subtitle">
                  All months with bookings (up to last 24 months, store timezone)
                </p>
              </div>
              <button
                type="button"
                className="ef-vendor-modal-close"
                aria-label="Close"
                onClick={() => setHistoryOpen(false)}
              >
                ✕
              </button>
            </div>

            <div className="ef-history-modal-body">
              {historyFetcher.state !== "idle" && !historyFetcher.data ? (
                <p className="ef-muted ef-history-loading">Loading booking history...</p>
              ) : !historyFetcher.data || historyFetcher.data.months.length === 0 ? (
                <EmptyStateCard
                  heading="No bookings yet"
                  subheading="Bookings will appear here by month once created."
                  tone="info"
                />
              ) : (
                <>
                  <div className="ef-history-busiest" role="status">
                    <span className="ef-history-busiest-label">
                      Busiest month:{" "}
                      {historyFetcher.data.busiestMonths.map((m) => m.label).join(", ")} (
                      {historyFetcher.data.busiestCount}{" "}
                      {historyFetcher.data.busiestCount === 1 ? "booking" : "bookings"}
                      {historyFetcher.data.busiestMonths.length > 1 ? " each" : ""})
                    </span>
                    <span className="ef-kpi-sub ef-tabular">
                      {historyFetcher.data.totalBookings} total across{" "}
                      {historyFetcher.data.months.length}{" "}
                      {historyFetcher.data.months.length === 1 ? "month" : "months"}
                    </span>
                  </div>

                  <div className="ef-history-section">
                    <h3 className="ef-history-subheading">Top 3 busiest months</h3>
                    <div className="ef-history-top-grid">
                      {historyFetcher.data.topMonths.map((item) => (
                        <div key={`top-${item.key}`} className="ef-history-top-chip">
                          <span className="ef-history-top-rank ef-tabular">#{item.rank}</span>
                          <span className="ef-history-top-month">{item.label}</span>
                          <span className="ef-history-top-count ef-tabular">
                            {item.count} {item.count === 1 ? "booking" : "bookings"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="ef-history-section">
                    <h3 className="ef-history-subheading">Monthly breakdown (oldest to newest)</h3>
                    <div className="ef-history-months-scroll">
                      {historyFetcher.data.months.map((item) => {
                        const pct =
                          historyFetcher.data && historyFetcher.data.busiestCount > 0
                            ? Math.max(
                                6,
                                Math.round(
                                  (item.count / historyFetcher.data.busiestCount) * 100,
                                ),
                              )
                            : 0;
                        const isBusiest = item.count === historyFetcher.data?.busiestCount;
                        return (
                          <div key={item.key} className="ef-history-month-row">
                            <span className="ef-history-month-label">{item.label}</span>
                            <div className="ef-history-month-bar-track" aria-hidden="true">
                              <div
                                className={`ef-history-month-bar-fill ${
                                  isBusiest ? "ef-history-month-bar-fill--busiest" : ""
                                }`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="ef-history-month-count ef-tabular">
                              {item.count}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
