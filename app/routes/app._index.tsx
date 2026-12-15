import { useEffect, useState } from "react";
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
import { EventStatusBadge, OverdueBadge } from "../components/StatusBadge";
import { EmptyStateCard } from "../components/EmptyStateCard";
import { PageHeaderBand, ProgressBar, SectionHeader } from "../components/DesignPrimitives";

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
    stats,
    profitStats,
    upcomingCalendarEvents,
    pendingTasks,
  } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<{ ok: boolean; toast?: string; formError?: string }>();
  const shopify = useAppBridge();
  const [setupExpanded, setSetupExpanded] = useState(false);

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
  const nextSetupStep = setupChecklist.steps.find((s) => !s.done);
  const overdueTasks = pendingTasks.filter((t) => t.isOverdue);
  const upcomingFive = upcomingCalendarEvents.slice(0, 5);
  const riskEvents = includeProfit && profitStats ? profitStats.eventsAtRisk : [];

  const attentionCount =
    overdueTasks.length +
    (stats.pendingVendorsCount > 0 ? 1 : 0) +
    (attention.pendingBookingsCount > 0 ? 1 : 0) +
    riskEvents.length;

  return (
    <s-page heading="EventFlow Dashboard" inlineSize="large">
      {!shop.metadataSyncedAt ? (
        <s-banner tone="warning" heading="Store currency & timezone pending sync">
          EventFlow could not fetch your store currency and timezone from Shopify Admin yet. Reload the page to retry.
        </s-banner>
      ) : null}

      <s-stack direction="block" gap="large">
        <PageHeaderBand
          eyebrow="EventFlow Overview"
          title={`${greeting}, ${shopDisplayName}`}
          subtitle={summaryLine}
          primaryAction={{ label: "Create Event", href: "/app/events/new", icon: "plus" }}
          secondaryActions={[{ label: "View Bookings", href: "/app/bookings", icon: "order" }]}
        />

        {!setupChecklist.dismissed && !setupChecklist.allDone ? (
          <section className="ef-card" style={{ padding: "14px 20px" }}>
            <s-stack direction="block" gap="base">
              <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
                <s-stack direction="inline" alignItems="center" gap="small-200">
                  <s-badge tone="info" icon="check-circle">
                    Setup {setupChecklist.completedCount}/{setupChecklist.totalCount}
                  </s-badge>
                  <span className="ef-section-title">
                    {nextSetupStep ? `Next: ${nextSetupStep.title}` : "Finish store setup"}
                  </span>
                </s-stack>
                <s-stack direction="inline" alignItems="center" gap="small-200">
                  <s-button
                    variant="secondary"
                    onClick={() => setSetupExpanded((prev) => !prev)}
                  >
                    {setupExpanded ? "Hide" : "Continue"}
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
                </s-stack>
              </s-stack>

              {setupExpanded ? (
                <s-stack direction="block" gap="small-200">
                  <ProgressBar
                    value={setupChecklist.completedCount}
                    max={setupChecklist.totalCount}
                    label={`${setupChecklist.completedCount} of ${setupChecklist.totalCount} steps complete`}
                    tone="accent"
                  />
                  {setupChecklist.steps.map((step, idx) => (
                    <div key={step.id} className="ef-compact-row">
                      <div className="ef-compact-row-main">
                        <span className="ef-compact-row-title">
                          {idx + 1}. {step.title}
                        </span>
                        <span className="ef-compact-row-meta">{step.description}</span>
                      </div>
                      <s-stack direction="inline" alignItems="center" gap="small-100">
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
                            {step.done ? "Undo" : "Done"}
                          </s-button>
                        ) : (
                          <s-badge tone={step.done ? "success" : "warning"}>
                            {step.done ? "Done" : "Pending"}
                          </s-badge>
                        )}
                      </s-stack>
                    </div>
                  ))}
                </s-stack>
              ) : null}
            </s-stack>
          </section>
        ) : null}

        {/* Top Row: Max 4 KPI Cards */}
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(210px, 1fr))" gap="base">
          <SummaryCard
            label="Bookings to review"
            value={stats.pendingBookings}
            subtitle="Pending confirmation"
            href="/app/bookings?status=PENDING"
            tone={stats.pendingBookings > 0 ? "warning" : "accent"}
          />
          <SummaryCard
            label="Upcoming events"
            value={stats.upcomingEventsCount}
            subtitle="Scheduled today or later"
            href="/app/events?upcoming=1"
          />
          <SummaryCard
            label="Pending vendor payments"
            value={formatMoney(stats.pendingVendorPayments, shop.currencyCode)}
            subtitle={`${stats.pendingVendorsCount} vendor${stats.pendingVendorsCount === 1 ? "" : "s"}`}
            href="/app/vendors?status=PENDING_PAYMENTS"
          />
          <SummaryCard
            label="Balance due"
            value={formatMoney(stats.balanceDue, shop.currencyCode)}
            subtitle="Receivable from customers"
            href="/app/events"
          />
        </s-grid>

        {/* Financial Snapshot: ONE compact block with Calculate profit */}
        <section className="ef-card">
          <s-stack direction="block" gap="base">
            <SectionHeader
              title="Revenue & Profit"
              subtitle="Non-cancelled events"
              rightSlot={
                includeProfit ? (
                  <s-link href="/app">Hide profit</s-link>
                ) : (
                  <s-button variant="primary" icon="money" href="/app?profit=1">
                    Calculate profit
                  </s-button>
                )
              }
            />
            <div className="ef-compact-stat-grid">
              <a href="/app/events" className="ef-compact-stat" style={{ textDecoration: "none" }}>
                <span className="ef-kpi-label">Revenue (net)</span>
                <span className="ef-compact-stat-value">
                  {formatMoney(stats.revenue, shop.currencyCode)}
                </span>
              </a>
              <a href="/app/expenses" className="ef-compact-stat" style={{ textDecoration: "none" }}>
                <span className="ef-kpi-label">Total expenses paid</span>
                <span className="ef-compact-stat-value">
                  {formatMoney(stats.totalExpensesPaid, shop.currencyCode)}
                </span>
              </a>
              {includeProfit && profitStats ? (
                <>
                  <a
                    href="/app/events?profit=1"
                    className="ef-compact-stat"
                    style={{ textDecoration: "none" }}
                  >
                    <span className="ef-kpi-label">Actual profit</span>
                    <span
                      className={`ef-compact-stat-value ${
                        Number(profitStats.actualProfit) >= 0
                          ? "ef-money-positive"
                          : "ef-money-negative"
                      }`}
                    >
                      {formatMoney(profitStats.actualProfit, shop.currencyCode)}
                    </span>
                  </a>
                  <a
                    href="/app/events?profit=1"
                    className="ef-compact-stat"
                    style={{ textDecoration: "none" }}
                  >
                    <span className="ef-kpi-label">Projected profit</span>
                    <span
                      className={`ef-compact-stat-value ${
                        Number(profitStats.projectedProfit) >= 0
                          ? "ef-money-positive"
                          : "ef-money-negative"
                      }`}
                    >
                      {formatMoney(profitStats.projectedProfit, shop.currencyCode)}
                    </span>
                  </a>
                </>
              ) : null}
            </div>
          </s-stack>
        </section>

        {/* Two Columns: Upcoming Events + Needs Attention */}
        <div className="ef-two-col-even">
          <section className="ef-card">
            <s-stack direction="block" gap="base">
              <SectionHeader
                title="Upcoming events"
                subtitle="Next 5 in the coming 14 days"
                actionHref="/app/calendar"
                actionLabel="View calendar"
              />
              {upcomingFive.length === 0 ? (
                <EmptyStateCard
                  heading="No upcoming events"
                  subheading="Nothing scheduled in the next 14 days."
                  actionLabel="Create Event"
                  actionHref="/app/events/new"
                />
              ) : (
                <div className="ef-compact-list">
                  {upcomingFive.map((ev) => (
                    <a
                      key={ev.id}
                      href={`/app/events/${ev.id}`}
                      className="ef-compact-row"
                    >
                      <div className="ef-compact-row-main">
                        <span className="ef-compact-row-title">{ev.name}</span>
                        <span className="ef-compact-row-meta">
                          {ev.dateFormatted}
                          {ev.startTimeFormatted ? ` · ${ev.startTimeFormatted}` : ""}
                        </span>
                      </div>
                      <EventStatusBadge status={ev.status} />
                    </a>
                  ))}
                </div>
              )}
            </s-stack>
          </section>

          <section className="ef-card">
            <s-stack direction="block" gap="base">
              <SectionHeader
                title="Needs attention"
                subtitle="Overdue tasks, unpaid vendors, pending bookings"
                actionHref="/app/tasks?status=OVERDUE"
                actionLabel="Tasks"
              />
              {attentionCount === 0 ? (
                <EmptyStateCard
                  heading="All caught up"
                  subheading="No overdue tasks, pending vendors, or urgent bookings right now."
                  tone="success"
                />
              ) : (
                <div className="ef-compact-list">
                  {attention.pendingBookingsCount > 0 ? (
                    <a href="/app/bookings?status=PENDING" className="ef-compact-row">
                      <div className="ef-compact-row-main">
                        <span className="ef-compact-row-title">
                          {attention.pendingBookingsCount} pending booking
                          {attention.pendingBookingsCount === 1 ? "" : "s"} to review
                        </span>
                        <span className="ef-compact-row-meta">Bookings</span>
                      </div>
                      <s-badge tone="warning" icon="clock">Pending</s-badge>
                    </a>
                  ) : null}

                  {stats.pendingVendorsCount > 0 ? (
                    <a href="/app/vendors?status=PENDING_PAYMENTS" className="ef-compact-row">
                      <div className="ef-compact-row-main">
                        <span className="ef-compact-row-title">
                          {stats.pendingVendorsCount} vendor
                          {stats.pendingVendorsCount === 1 ? "" : "s"} with unpaid balance
                        </span>
                        <span className="ef-compact-row-meta">
                          {formatMoney(stats.pendingVendorPayments, shop.currencyCode)} unpaid
                        </span>
                      </div>
                      <s-badge tone="warning" icon="money">Unpaid</s-badge>
                    </a>
                  ) : null}

                  {overdueTasks.map((t) => (
                    <a key={t.id} href="/app/tasks?status=OVERDUE" className="ef-compact-row">
                      <div className="ef-compact-row-main">
                        <span className="ef-compact-row-title">{t.title}</span>
                        <span className="ef-compact-row-meta">{t.eventName}</span>
                      </div>
                      <OverdueBadge />
                    </a>
                  ))}

                  {riskEvents.map((ev) => (
                    <a
                      key={ev.eventId}
                      href={`/app/events/${ev.eventId}?profit=1`}
                      className="ef-compact-row"
                    >
                      <div className="ef-compact-row-main">
                        <span className="ef-compact-row-title">{ev.eventName}</span>
                        <span className="ef-compact-row-meta">{ev.reasons.join(" · ")}</span>
                      </div>
                      <s-badge tone="critical" icon="alert-triangle">At risk</s-badge>
                    </a>
                  ))}
                </div>
              )}
            </s-stack>
          </section>
        </div>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
