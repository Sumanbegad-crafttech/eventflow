import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useRouteError } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { formatDate } from "../lib/format";
import {
  COMING_SOON_FEATURES,
  FOUNDING_DISCOUNT,
  PLAN_DEFINITIONS,
  PLAN_FEATURE_LABELS,
  PLAN_ORDER,
  getDiscountedPrice,
  getPlanPriceUsd,
  isBillingTestMode,
  type BillingInterval,
  type PlanFeatureKey,
  type PlanKey,
} from "../lib/plans";
import {
  buildBillingReturnUrl,
  cancelToFreePlan,
  createPlanSubscription,
  getShopActiveUsage,
  isFoundingDiscountEligible,
  syncShopSubscriptionState,
} from "../models/billing.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { ConfirmModal } from "../components/ConfirmModal";
import { PageHeaderBand, ProgressBar, SectionHeader } from "../components/DesignPrimitives";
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

  const [usage, discountEligible, claimedCount] = await Promise.all([
    getShopActiveUsage(shop.id, billing.planKey, prisma),
    isFoundingDiscountEligible(shop.id, prisma),
    prisma.shop.count({ where: { foundingDiscountApplied: true } }),
  ]);

  const remainingFoundingSpots = Math.max(
    0,
    FOUNDING_DISCOUNT.maxMerchants - claimedCount,
  );

  return {
    shop,
    billing,
    usage,
    discountEligible,
    remainingFoundingSpots,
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

const FEATURE_KEYS = Object.keys(PLAN_FEATURE_LABELS) as PlanFeatureKey[];

export default function PlansPage() {
  const {
    shop,
    billing,
    usage,
    discountEligible,
    remainingFoundingSpots,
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
          subtitle={`Current plan: ${currentPlan.name} · Every paid plan includes a 14-day free trial`}
          secondaryActions={[{ label: "Back to Dashboard", href: "/app", icon: "home" }]}
        />

        {discountEligible || billing.foundingDiscountApplied ? (
          <s-banner
            tone="success"
            heading={`Founding Merchant Offer: ${FOUNDING_DISCOUNT.percentLabel}% off for ${FOUNDING_DISCOUNT.months} months`}
          >
            {billing.foundingDiscountApplied
              ? "Your store has locked in the 30% Founding Merchant discount for the first 12 months."
              : `First ${FOUNDING_DISCOUNT.maxMerchants} merchants get ${FOUNDING_DISCOUNT.percentLabel}% off Growth or Pro for their first ${FOUNDING_DISCOUNT.months} months (${remainingFoundingSpots} spot(s) remaining). Applied automatically at checkout.`}
          </s-banner>
        ) : null}

        <section className="ef-card">
          <s-stack direction="block" gap="base">
            <SectionHeader
              title="Current Plan & Usage"
              subtitle={`Subscription status: ${billing.subscriptionStatus}${
                billing.subscriptionTrialEndsAt
                  ? ` · Trial ends ${formatDate(billing.subscriptionTrialEndsAt, shop.ianaTimezone)}`
                  : ""
              }`}
              icon="chart-vertical"
            />
            <s-grid gridTemplateColumns="repeat(auto-fit, minmax(240px, 1fr))" gap="base">
              <div className="ef-list-card">
                <s-stack direction="block" gap="small-200">
                  <s-heading>Active events</s-heading>
                  <s-text>
                    {usage.activeEventsProgress.limit !== null
                      ? `${usage.activeEvents} of ${usage.activeEventsProgress.limit} active events`
                      : `${usage.activeEvents} active events (Unlimited)`}
                  </s-text>
                  {usage.activeEventsProgress.limit !== null ? (
                    <ProgressBar
                      value={usage.activeEvents}
                      max={usage.activeEventsProgress.limit}
                      label="Active events used"
                      valueLabel={`${usage.activeEventsProgress.percent}%`}
                      tone={
                        usage.activeEventsProgress.atLimit
                          ? "critical"
                          : usage.activeEventsProgress.nearLimit
                            ? "warning"
                            : "accent"
                      }
                    />
                  ) : null}
                  <s-text color="subdued">
                    Active events exclude Completed and Cancelled events.
                  </s-text>
                </s-stack>
              </div>

              <div className="ef-list-card">
                <s-stack direction="block" gap="small-200">
                  <s-heading>Vendors</s-heading>
                  <s-text>
                    {usage.vendorsProgress.limit !== null
                      ? `${usage.vendors} of ${usage.vendorsProgress.limit} vendors`
                      : `${usage.vendors} vendors (Unlimited)`}
                  </s-text>
                  {usage.vendorsProgress.limit !== null ? (
                    <ProgressBar
                      value={usage.vendors}
                      max={usage.vendorsProgress.limit}
                      label="Vendors used"
                      valueLabel={`${usage.vendorsProgress.percent}%`}
                      tone={
                        usage.vendorsProgress.atLimit
                          ? "critical"
                          : usage.vendorsProgress.nearLimit
                            ? "warning"
                            : "accent"
                      }
                    />
                  ) : null}
                  <s-text color="subdued">
                    Growth and Pro include unlimited vendor contacts.
                  </s-text>
                </s-stack>
              </div>
            </s-grid>
          </s-stack>
        </section>

        <section className="ef-card">
          <s-stack direction="block" gap="base">
            <s-stack
              direction="inline"
              justifyContent="space-between"
              alignItems="center"
              gap="base"
            >
              <SectionHeader
                title="Choose your plan"
                subtitle="Upgrade or downgrade anytime. Existing events and bookings are always preserved."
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
                  Yearly (save ~17%)
                </button>
              </div>
            </s-stack>

            <div className="ef-plans-grid">
              {PLAN_ORDER.map((planKey) => {
                const plan = PLAN_DEFINITIONS[planKey];
                const basePrice = getPlanPriceUsd(planKey, interval);
                const showDiscount =
                  planKey !== "free" &&
                  (discountEligible || billing.foundingDiscountApplied);
                const discountedPrice = getDiscountedPrice(basePrice, showDiscount);
                const isCurrent = isCurrentSelection(planKey);
                const label = planActionLabel(planKey);

                return (
                  <div
                    key={planKey}
                    className={
                      billing.planKey === planKey
                        ? "ef-plan-card ef-plan-card--current"
                        : "ef-plan-card"
                    }
                  >
                    <s-stack direction="block" gap="small-200">
                      <s-stack
                        direction="inline"
                        justifyContent="space-between"
                        alignItems="center"
                        gap="small-200"
                      >
                        <s-heading>{plan.name}</s-heading>
                        {billing.planKey === planKey ? (
                          <s-badge tone="info">Current plan</s-badge>
                        ) : plan.trialDays > 0 ? (
                          <s-badge tone="success">{plan.trialDays}-day free trial</s-badge>
                        ) : null}
                      </s-stack>

                      <s-text color="subdued">{plan.tagline}</s-text>

                      <div className="ef-plan-price-row">
                        <span className="ef-plan-price">
                          $
                          {Number.isInteger(showDiscount ? discountedPrice : basePrice)
                            ? String(showDiscount ? discountedPrice : basePrice)
                            : (showDiscount ? discountedPrice : basePrice).toFixed(2)}
                        </span>
                        {showDiscount && basePrice > 0 ? (
                          <span className="ef-plan-strike">${basePrice}</span>
                        ) : null}
                        <s-text color="subdued">
                          {planKey === "free"
                            ? "forever"
                            : interval === "ANNUAL"
                              ? "/ year (first 12 mos)"
                              : "/ month (first 12 mos)"}
                        </s-text>
                      </div>

                      <ul className="ef-plan-feature-list">
                        <li>
                          {plan.limits.activeEvents !== null
                            ? `Up to ${plan.limits.activeEvents} active events`
                            : "Unlimited active events"}
                        </li>
                        <li>
                          {plan.limits.vendors !== null
                            ? `Up to ${plan.limits.vendors} vendors`
                            : "Unlimited vendors"}
                        </li>
                        {planKey === "free" ? (
                          <>
                            <li>Core bookings, events, tasks &amp; expenses</li>
                            <li>Month calendar, printable summary &amp; WhatsApp</li>
                          </>
                        ) : null}
                        {planKey === "growth" ? (
                          <>
                            <li>Everything in Free</li>
                            <li>Vendor availability &amp; conflict blocking</li>
                            <li>Auto-created event tasks</li>
                            <li>No Powered by EventFlow storefront badge</li>
                          </>
                        ) : null}
                        {planKey === "pro" ? (
                          <>
                            <li>Everything in Growth</li>
                            <li>Projected profit, vendor dues &amp; risk alerts</li>
                            <li>Customer payments &amp; CSV export</li>
                          </>
                        ) : null}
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
            <div className="ef-table-wrap">
              <s-table>
                <s-table-header-row>
                  <s-table-header>Capability</s-table-header>
                  <s-table-header>Free</s-table-header>
                  <s-table-header>Growth</s-table-header>
                  <s-table-header>Pro</s-table-header>
                </s-table-header-row>
                <s-table-body>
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
                  {FEATURE_KEYS.map((featureKey) => {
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
