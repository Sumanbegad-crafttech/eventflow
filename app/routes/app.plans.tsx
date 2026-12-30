import { Fragment, useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useRouteError } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { formatDate } from "../lib/format";
import {
  COMING_SOON_FEATURES,
  PLAN_DEFINITIONS,
  PLAN_FEATURE_LABELS,
  PLAN_ORDER,
  getDiscountedPrice,
  getPlanComparisonGroups,
  getPlanPriceUsd,
  getPlanTrialDays,
  isBillingTestMode,
  type BillingInterval,
  type PlanKey,
} from "../lib/plans";
import {
  buildBillingReturnUrl,
  cancelToFreePlan,
  createPlanSubscription,
  getShopActiveUsage,
  syncShopSubscriptionState,
} from "../models/billing.server";
import { getShopBillingEligibility } from "../models/billing-history.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { ConfirmModal } from "../components/ConfirmModal";
import { PageHeaderBand, SectionHeader } from "../components/DesignPrimitives";
import { FormErrorBanner } from "../components/FormErrorBanner";

interface PlanActionResponse {
  ok: boolean;
  confirmationUrl?: string;
  toast?: string;
  formError?: string;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop, admin, billing: initialBilling } = await requireAuthenticatedShop(request);
  const url = new URL(request.url);
  const billingUpdated =
    url.searchParams.get("billing_updated") === "1" ||
    url.searchParams.has("charge_id");

  const billing = billingUpdated
    ? await syncShopSubscriptionState(shop.shopDomain, admin, prisma, { force: true })
    : initialBilling;

  const [usage, eligibility] = await Promise.all([
    getShopActiveUsage(shop.id, billing.planKey, prisma),
    getShopBillingEligibility(shop.shopDomain, prisma),
  ]);

  return {
    shop,
    billing,
    usage,
    trialEligible: eligibility.trialEligible,
    discountEligible: eligibility.foundingEligible,
    remainingFoundingSpots: eligibility.remainingFoundingSpots,
    testMode: isBillingTestMode(),
    billingUpdated,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, admin } = await requireAuthenticatedShop(request);
  const formData = await request.formData();
  const intent = String(formData.get("intent") ?? "");

  if (intent === "subscribe") {
    const rawPlan = String(formData.get("planKey") ?? "").trim().toLowerCase();
    const rawInterval = String(formData.get("interval") ?? "").trim().toUpperCase();

    if (rawPlan !== "growth" && rawPlan !== "pro") {
      return Response.json(
        { ok: false, formError: "Please select Growth or Pro to subscribe." } satisfies PlanActionResponse,
        { status: 400 },
      );
    }

    const interval: BillingInterval =
      rawInterval === "ANNUAL" ? "ANNUAL" : "EVERY_30_DAYS";

    try {
      const returnUrl = buildBillingReturnUrl(shop.shopDomain, request.url);
      const result = await createPlanSubscription({
        shopId: shop.id,
        shopDomain: shop.shopDomain,
        admin,
        planKey: rawPlan,
        interval,
        returnUrl,
      });

      console.info("[EventFlow] Created subscription confirmationUrl", {
        shopDomain: shop.shopDomain,
        planKey: rawPlan,
        interval,
        testMode: result.testMode,
        hasConfirmationUrl: Boolean(result.confirmationUrl),
      });

      return Response.json({
        ok: true,
        confirmationUrl: result.confirmationUrl,
      } satisfies PlanActionResponse);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Unable to create Shopify subscription.";
      console.error("[EventFlow] Subscribe action failed", {
        shopDomain: shop.shopDomain,
        planKey: rawPlan,
        interval,
        message,
      });
      return Response.json(
        { ok: false, formError: message } satisfies PlanActionResponse,
        { status: 400 },
      );
    }
  }

  if (intent === "cancelToFree") {
    try {
      await cancelToFreePlan({
        shopId: shop.id,
        shopDomain: shop.shopDomain,
        admin,
      });
      return Response.json({
        ok: true,
        toast: "Subscription cancelled. Your store is now on the Free plan.",
      } satisfies PlanActionResponse);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Unable to cancel Shopify subscription.";
      return Response.json(
        { ok: false, formError: message } satisfies PlanActionResponse,
        { status: 400 },
      );
    }
  }

  return Response.json(
    { ok: false, formError: "Unsupported action." } satisfies PlanActionResponse,
    { status: 400 },
  );
};

const PLAN_BENEFIT_BULLETS: Record<PlanKey, string[]> = {
  free: [
    "Manage up to 2 active events and 10 vendor contacts",
    "Capture storefront bookings and track tasks & expenses",
    "Collect and track customer payments & remaining balance due",
    "Share printable run-sheets, view Month Calendar, and message clients on WhatsApp",
  ],
  growth: [
    "Run up to 15 active events with unlimited vendor contacts",
    "Never double-book a vendor with automatic date conflict checks",
    "Launch events faster with auto-created task checklists",
  ],
  pro: [
    "Scale with unlimited active events and unlimited vendors",
    "Know exactly what each event earns with projected profit & risk alerts",
    "Track per-vendor balances and pending payouts before event completion",
    "Export filtered events and expenses to CSV anytime",
    "Optionally remove the \"Powered by EventFlow\" badge",
  ],
};

function formatUsdDisplay(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function getUsageToneClass(progress: {
  atLimit: boolean;
  nearLimit: boolean;
}): string {
  if (progress.atLimit) return "ef-progress-fill--critical";
  if (progress.nearLimit) return "ef-progress-fill--warning";
  return "ef-progress-fill--accent";
}

export default function PlansPage() {
  const {
    shop,
    billing,
    usage,
    trialEligible = true,
    discountEligible,
    testMode,
    billingUpdated,
  } = useLoaderData<typeof loader>();
  const growthFetcher = useFetcher<PlanActionResponse>();
  const proFetcher = useFetcher<PlanActionResponse>();
  const cancelFetcher = useFetcher<PlanActionResponse>();
  const shopify = useAppBridge();

  const [interval, setInterval] = useState<BillingInterval>(
    billing.subscriptionInterval === "ANNUAL" ? "ANNUAL" : "EVERY_30_DAYS",
  );
  const [pendingConfirmationUrl, setPendingConfirmationUrl] = useState<string | null>(
    null,
  );

  const navigateTopLevel = (url: string) => {
    setPendingConfirmationUrl(url);
    try {
      if (window.top && window.top !== window.self) {
        window.top.location.href = url;
      } else {
        window.location.href = url;
      }
    } catch {
      // Cross-origin fallback link stays visible in the banner below.
    }
  };

  useEffect(() => {
    if (
      growthFetcher.state === "idle" &&
      growthFetcher.data?.ok &&
      growthFetcher.data.confirmationUrl
    ) {
      navigateTopLevel(growthFetcher.data.confirmationUrl);
    }
  }, [growthFetcher.state, growthFetcher.data]);

  useEffect(() => {
    if (
      proFetcher.state === "idle" &&
      proFetcher.data?.ok &&
      proFetcher.data.confirmationUrl
    ) {
      navigateTopLevel(proFetcher.data.confirmationUrl);
    }
  }, [proFetcher.state, proFetcher.data]);

  useEffect(() => {
    if (
      cancelFetcher.state === "idle" &&
      cancelFetcher.data?.ok &&
      cancelFetcher.data.toast
    ) {
      shopify.toast.show(cancelFetcher.data.toast);
    }
  }, [cancelFetcher.state, cancelFetcher.data, shopify]);

  const currentPlan = PLAN_DEFINITIONS[billing.planKey];
  const activeIntervalTrialDays = getPlanTrialDays("growth", interval);
  const comparisonGroups = getPlanComparisonGroups();
  const isOverLimit =
    (usage.activeEventsProgress.limit !== null &&
      usage.activeEvents > usage.activeEventsProgress.limit) ||
    (usage.vendorsProgress.limit !== null &&
      usage.vendors > usage.vendorsProgress.limit);
  const trialEndsDate = billing.subscriptionTrialEndsAt
    ? new Date(billing.subscriptionTrialEndsAt)
    : null;
  const isTrialActive =
    billing.planKey !== "free" &&
    billing.subscriptionStatus === "ACTIVE" &&
    trialEndsDate !== null &&
    !Number.isNaN(trialEndsDate.getTime()) &&
    trialEndsDate.getTime() > Date.now();
  const trialEndsChipLabel =
    isTrialActive && billing.subscriptionTrialEndsAt
      ? `Trial ends ${formatDate(billing.subscriptionTrialEndsAt, shop.ianaTimezone)}`
      : null;
  const isCancelledFree =
    billing.planKey === "free" && billing.subscriptionStatus === "CANCELLED";
  const planStatusChipLabel = trialEndsChipLabel
    ? trialEndsChipLabel
    : isCancelledFree
      ? "Cancelled"
      : billing.planKey === "free"
        ? "Free"
        : "Active";
  const planStatusChipTone: "info" | "neutral" | "success" = trialEndsChipLabel
    ? "info"
    : isCancelledFree
      ? "info"
      : billing.planKey === "free"
        ? "neutral"
        : "success";
  const statusTooltip = `Subscription status: ${billing.subscriptionStatus}${
    billing.subscriptionTrialEndsAt
      ? ` · Trial ends ${formatDate(billing.subscriptionTrialEndsAt, shop.ianaTimezone)}`
      : ""
  }`;
  const isGrowthSubmitting = growthFetcher.state !== "idle";
  const isProSubmitting = proFetcher.state !== "idle";
  const isCancelSubmitting = cancelFetcher.state !== "idle";
  const isAnySubmitting =
    isGrowthSubmitting || isProSubmitting || isCancelSubmitting;

  const actionError =
    (growthFetcher.data && !growthFetcher.data.ok ? growthFetcher.data.formError : null) ??
    (proFetcher.data && !proFetcher.data.ok ? proFetcher.data.formError : null) ??
    (cancelFetcher.data && !cancelFetcher.data.ok ? cancelFetcher.data.formError : null);

  const startSubscription = (planKey: Exclude<PlanKey, "free">) => {
    setPendingConfirmationUrl(null);
    const fd = new FormData();
    fd.set("intent", "subscribe");
    fd.set("planKey", planKey);
    fd.set("interval", interval);
    if (planKey === "growth") {
      growthFetcher.submit(fd, { method: "post" });
    } else {
      proFetcher.submit(fd, { method: "post" });
    }
  };

  const confirmCancelToFree = () => {
    const fd = new FormData();
    fd.set("intent", "cancelToFree");
    cancelFetcher.submit(fd, { method: "post" });
  };

  const planActionLabel = (planKey: PlanKey): string => {
    if (planKey === "free") {
      return billing.planKey === "free" ? "Current plan" : "Downgrade to Free";
    }
    const targetRank = PLAN_ORDER.indexOf(planKey);
    const currentRank = PLAN_ORDER.indexOf(billing.planKey);
    if (planKey === billing.planKey) {
      if (billing.subscriptionInterval && billing.subscriptionInterval !== interval) {
        return interval === "ANNUAL" ? "Switch to Yearly" : "Switch to Monthly";
      }
      return "Current plan";
    }
    return targetRank > currentRank
      ? `Upgrade to ${PLAN_DEFINITIONS[planKey].name}`
      : `Downgrade to ${PLAN_DEFINITIONS[planKey].name}`;
  };

  const isCurrentSelection = (planKey: PlanKey): boolean => {
    if (planKey === "free") return billing.planKey === "free";
    if (billing.planKey !== planKey) return false;
    return !billing.subscriptionInterval || billing.subscriptionInterval === interval;
  };

  return (
    <s-page heading="Plans & Billing" inlineSize="large">
      <s-stack direction="block" gap="base">
        <FormErrorBanner
          heading="Subscription request failed"
          message={actionError}
        />

        {pendingConfirmationUrl ? (
          <s-banner tone="info" heading="Redirecting to Shopify billing approval">
            <s-paragraph>
              If the Shopify billing screen does not open automatically,{" "}
              <a href={pendingConfirmationUrl} target="_top" rel="noopener noreferrer">
                continue to approve your subscription
              </a>
              .
            </s-paragraph>
          </s-banner>
        ) : null}

        {billingUpdated ? (
          <s-banner tone="success" heading="Subscription updated">
            Your Shopify billing status has been synced. Current plan: {currentPlan.name}.
          </s-banner>
        ) : null}

        {testMode ? (
          <s-banner tone="info" heading="Test billing mode active">
            All upgrades run through Shopify test charges (`BILLING_TEST_MODE=true`). No real charges will be billed.
          </s-banner>
        ) : null}

        <PageHeaderBand
          eyebrow="Subscription & Limits"
          title="Plans & Billing"
          subtitle={`Current plan: ${currentPlan.name}`}
          secondaryActions={[{ label: "Back to Dashboard", href: "/app", icon: "home" }]}
        />

        {isCancelledFree ? (
          <s-banner tone="info" heading="Previous subscription cancelled">
            Your previous paid plan was cancelled (including automatically on uninstall). You are currently on the Free plan — choose a plan below to approve a new subscription.
          </s-banner>
        ) : null}

        {discountEligible ? (
          <div className="ef-founding-ribbon" role="status">
            <div className="ef-founding-ribbon-main">
              <s-badge tone="success" icon="discount">
                Founding 30% offer
              </s-badge>
              <span className="ef-founding-ribbon-title">
                Founding offer: 30% off on your first order. First 50 merchants.
              </span>
            </div>
          </div>
        ) : null}

        <section className="ef-card ef-plans-usage-strip" aria-label="Current Plan and Usage">
          <div className="ef-plans-strip-main">
            <div className="ef-plans-strip-left">
              <span className="ef-plans-strip-title">
                Current plan: {currentPlan.name}
              </span>
              <span className="ef-plans-strip-status-wrap" title={statusTooltip} aria-label={statusTooltip}>
                <s-badge tone={planStatusChipTone}>{planStatusChipLabel}</s-badge>
              </span>
            </div>

            <div className="ef-plans-strip-usage">
              <div className="ef-plans-usage-item">
                <div className="ef-plans-usage-row">
                  <span className="ef-plans-usage-label">
                    Active events
                    <button
                      type="button"
                      className="ef-plans-info-dot"
                      title="Active events exclude Completed and Cancelled events."
                      aria-label="Active events exclude Completed and Cancelled events."
                    >
                      i
                    </button>
                  </span>
                  <span className="ef-plans-usage-val ef-tabular">
                    {usage.activeEventsProgress.limit !== null ? (
                      `${usage.activeEvents} / ${usage.activeEventsProgress.limit}`
                    ) : (
                      <>
                        {usage.activeEvents} · <span className="ef-plans-unlimited">Unlimited</span>
                      </>
                    )}
                  </span>
                </div>
                {usage.activeEventsProgress.limit !== null ? (
                  <div
                    className="ef-plans-usage-track"
                    role="progressbar"
                    aria-label="Active events used"
                    aria-valuenow={usage.activeEvents}
                    aria-valuemin={0}
                    aria-valuemax={usage.activeEventsProgress.limit}
                  >
                    <div
                      className={`ef-progress-fill ${getUsageToneClass(usage.activeEventsProgress)}`}
                      style={{ width: `${usage.activeEventsProgress.percent}%` }}
                    />
                  </div>
                ) : null}
              </div>

              <div className="ef-plans-usage-item">
                <div className="ef-plans-usage-row">
                  <span className="ef-plans-usage-label">
                    Vendors
                    <button
                      type="button"
                      className="ef-plans-info-dot"
                      title="Growth and Pro include unlimited vendor contacts."
                      aria-label="Growth and Pro include unlimited vendor contacts."
                    >
                      i
                    </button>
                  </span>
                  <span className="ef-plans-usage-val ef-tabular">
                    {usage.vendorsProgress.limit !== null ? (
                      `${usage.vendors} / ${usage.vendorsProgress.limit}`
                    ) : (
                      <>
                        {usage.vendors} · <span className="ef-plans-unlimited">Unlimited</span>
                      </>
                    )}
                  </span>
                </div>
                {usage.vendorsProgress.limit !== null ? (
                  <div
                    className="ef-plans-usage-track"
                    role="progressbar"
                    aria-label="Vendors used"
                    aria-valuenow={usage.vendors}
                    aria-valuemin={0}
                    aria-valuemax={usage.vendorsProgress.limit}
                  >
                    <div
                      className={`ef-progress-fill ${getUsageToneClass(usage.vendorsProgress)}`}
                      style={{ width: `${usage.vendorsProgress.percent}%` }}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          {isOverLimit ? (
            <p className="ef-plans-overlimit-note">
              Over limit: existing events stay editable, new ones are blocked.
            </p>
          ) : null}
        </section>

        <section className="ef-card">
          <s-stack direction="block" gap="base">
            <div className="ef-plans-header-row">
              <SectionHeader
                title="Choose your plan"
                subtitle={
                  trialEligible
                    ? `${activeIntervalTrialDays}-day free trial on your first paid plan, cancel anytime. Existing events and bookings stay safe.`
                    : "Free trial already used. Switch or cancel anytime; existing events and bookings stay safe."
                }
                icon="credit-card"
              />
              <div className="ef-view-toggle" role="group" aria-label="Billing interval">
                <button
                  type="button"
                  className={
                    interval === "EVERY_30_DAYS"
                      ? "ef-view-toggle-btn ef-view-toggle-btn--active"
                      : "ef-view-toggle-btn"
                  }
                  onClick={() => setInterval("EVERY_30_DAYS")}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  className={
                    interval === "ANNUAL"
                      ? "ef-view-toggle-btn ef-view-toggle-btn--active"
                      : "ef-view-toggle-btn"
                  }
                  onClick={() => setInterval("ANNUAL")}
                >
                  Yearly
                </button>
              </div>
            </div>

            <div className="ef-plans-grid">
              {PLAN_ORDER.map((planKey) => {
                const plan = PLAN_DEFINITIONS[planKey];
                const planTrialDays = getPlanTrialDays(planKey, interval);
                const basePrice = getPlanPriceUsd(planKey, interval);
                const showDiscount = planKey !== "free" && discountEligible;
                const discountedPrice = getDiscountedPrice(basePrice, showDiscount);
                const isCurrent = isCurrentSelection(planKey);
                const isCurrentPlan = billing.planKey === planKey;
                const label = planActionLabel(planKey);
                const cardClassName = [
                  "ef-plan-card",
                  planKey === "growth" ? "ef-plan-card--popular" : "",
                  isCurrentPlan ? "ef-plan-card--current" : "",
                ]
                  .filter(Boolean)
                  .join(" ");

                return (
                  <div key={planKey} className={cardClassName}>
                    <s-stack direction="block" gap="small-200">
                      <div className="ef-plan-card-header">
                        <s-heading>{plan.name}</s-heading>
                        <div className="ef-plan-badges">
                          {planKey === "growth" ? (
                            <s-badge tone="info">Most popular</s-badge>
                          ) : null}
                          {planKey === "pro" ? (
                            <s-badge tone="success">Best for growing planners</s-badge>
                          ) : null}
                          {isCurrentPlan ? (
                            <s-badge tone="neutral">Current plan</s-badge>
                          ) : null}
                        </div>
                      </div>

                      <s-text color="subdued">{plan.tagline}</s-text>

                      <div className="ef-plan-price-row">
                        <span className="ef-plan-price">
                          ${formatUsdDisplay(showDiscount ? discountedPrice : basePrice)}
                        </span>
                        {showDiscount && basePrice > 0 ? (
                          <span className="ef-plan-strike">${basePrice}</span>
                        ) : null}
                        <s-text color="subdued">
                          {planKey === "free"
                            ? "forever"
                            : interval === "ANNUAL"
                              ? "/ year"
                              : "/ month"}
                        </s-text>
                      </div>

                      {planTrialDays > 0 ? (
                        <p className="ef-plan-trial">
                          {trialEligible
                            ? `${planTrialDays}-day free trial, cancel anytime`
                            : "Free trial already used"}
                        </p>
                      ) : (
                        <p className="ef-plan-trial">No credit card required</p>
                      )}

                      <ul className="ef-plan-feature-list">
                        {PLAN_BENEFIT_BULLETS[planKey].map((bullet) => (
                          <li key={bullet}>{bullet}</li>
                        ))}
                      </ul>
                    </s-stack>

                    {planKey === "free" ? (
                      billing.planKey === "free" ? (
                        <s-button variant="secondary" disabled>
                          Current plan
                        </s-button>
                      ) : (
                        <s-button
                          variant="secondary"
                          tone="critical"
                          disabled={isAnySubmitting}
                          loading={isCancelSubmitting}
                          commandFor="ef-cancel-to-free-modal"
                          command="--show"
                        >
                          {label}
                        </s-button>
                      )
                    ) : (
                      <s-button
                        variant={isCurrent ? "secondary" : "primary"}
                        disabled={isCurrent || isAnySubmitting}
                        loading={
                          planKey === "growth"
                            ? isGrowthSubmitting
                            : isProSubmitting
                        }
                        onClick={() => startSubscription(planKey)}
                      >
                        {label}
                      </s-button>
                    )}
                  </div>
                );
              })}
            </div>
          </s-stack>
        </section>

        <section className="ef-card">
          <s-stack direction="block" gap="base">
            <SectionHeader
              title="Feature Comparison"
              subtitle="What is included in each EventFlow plan"
              icon="list-bulleted"
            />
            <div className="ef-table-wrap ef-table-wrap--plans">
              <s-table>
                <s-table-header-row>
                  <s-table-header>Capability</s-table-header>
                  <s-table-header>Free</s-table-header>
                  <s-table-header>Growth</s-table-header>
                  <s-table-header>Pro</s-table-header>
                </s-table-header-row>
                <s-table-body>
                  <s-table-row>
                    <s-table-cell>
                      <span className="ef-table-group-heading">Limits</span>
                    </s-table-cell>
                    <s-table-cell />
                    <s-table-cell />
                    <s-table-cell />
                  </s-table-row>
                  <s-table-row>
                    <s-table-cell>Active events (excl. Completed &amp; Cancelled)</s-table-cell>
                    {PLAN_ORDER.map((planKey) => {
                      const limit = PLAN_DEFINITIONS[planKey].limits.activeEvents;
                      return (
                        <s-table-cell key={planKey}>
                          {limit !== null ? String(limit) : "Unlimited"}
                        </s-table-cell>
                      );
                    })}
                  </s-table-row>
                  <s-table-row>
                    <s-table-cell>Vendors</s-table-cell>
                    {PLAN_ORDER.map((planKey) => {
                      const limit = PLAN_DEFINITIONS[planKey].limits.vendors;
                      return (
                        <s-table-cell key={planKey}>
                          {limit !== null ? String(limit) : "Unlimited"}
                        </s-table-cell>
                      );
                    })}
                  </s-table-row>
                  {comparisonGroups.map((group) => (
                    <Fragment key={group.id}>
                      <s-table-row>
                        <s-table-cell>
                          <span className="ef-table-group-heading">{group.heading}</span>
                        </s-table-cell>
                        <s-table-cell />
                        <s-table-cell />
                        <s-table-cell />
                      </s-table-row>
                      {group.features.map((featureKey) => {
                        const meta = PLAN_FEATURE_LABELS[featureKey];
                        const isComingSoon = COMING_SOON_FEATURES[featureKey];
                        return (
                          <s-table-row key={featureKey}>
                            <s-table-cell>
                              <s-stack direction="block" gap="none">
                                <s-text>{meta.label}</s-text>
                                <s-text color="subdued">{meta.description}</s-text>
                              </s-stack>
                            </s-table-cell>
                            {PLAN_ORDER.map((planKey) => {
                              const enabledInConfig =
                                PLAN_DEFINITIONS[planKey].features[featureKey];
                              return (
                                <s-table-cell key={planKey}>
                                  {enabledInConfig ? (
                                    isComingSoon ? (
                                      <s-badge tone="info">Coming soon</s-badge>
                                    ) : (
                                      <s-badge tone="success" icon="check-circle">
                                        Included
                                      </s-badge>
                                    )
                                  ) : (
                                    <s-text color="subdued">—</s-text>
                                  )}
                                </s-table-cell>
                              );
                            })}
                          </s-table-row>
                        );
                      })}
                    </Fragment>
                  ))}
                </s-table-body>
              </s-table>
            </div>
          </s-stack>
        </section>
      </s-stack>

      <ConfirmModal
        id="ef-cancel-to-free-modal"
        heading="Downgrade to Free plan?"
        body={`Cancelling your paid subscription immediately switches your store to Free limits (${PLAN_DEFINITIONS.free.limits.activeEvents} active events, ${PLAN_DEFINITIONS.free.limits.vendors} vendors). Your existing events, bookings, and vendors remain viewable and editable.`}
        confirmLabel="Confirm downgrade to Free"
        loading={isCancelSubmitting}
        onConfirm={confirmCancelToFree}
      />
    </s-page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
