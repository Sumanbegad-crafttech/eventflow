import type { Prisma } from "@prisma/client";
import prisma from "../db.server";
import {
  buildEventLimitStatus,
  getPlanFeatureFlags,
  getSubscriptionDisplayName,
  getSubscriptionOfferTerms,
  getUsageProgress,
  hasPlanFeature,
  inferPlanKeyFromSubscriptionName,
  isBillingTestMode,
  normalizePlanKey,
  resolveEffectivePlanKey,
  getPlanDefinition,
  type BillingInterval,
  type EventLimitStatus,
  type PlanFeatureFlags,
  type PlanKey,
  type UsageProgress,
} from "../lib/plans";
import {
  getShopBillingEligibility,
  recordFirstPaidActivationTx,
} from "./billing-history.server";
import type { AdminGraphqlClient } from "./shop-sync.server";

export type BillingGraphqlClient = AdminGraphqlClient & {
  graphql: (
    query: string,
    options?: { variables?: Record<string, unknown> },
  ) => Promise<{ json: () => Promise<unknown> }>;
};

const SUBSCRIPTION_SYNC_TTL_MS = 15 * 60 * 1000;

export interface ShopBillingState {
  planKey: PlanKey;
  rawPlanKey: string;
  subscriptionId: string | null;
  subscriptionStatus: string;
  subscriptionInterval: BillingInterval | null;
  subscriptionTrialEndsAt: Date | null;
  subscriptionCheckedAt: Date | null;
  foundingDiscountApplied: boolean;
}

export interface ShopActiveUsage {
  activeEvents: number;
  vendors: number;
  activeEventsProgress: UsageProgress;
  vendorsProgress: UsageProgress;
}

const ACTIVE_SUBSCRIPTIONS_QUERY = `#graphql
  query EventFlowActiveSubscriptions {
    currentAppInstallation {
      id
      metafield(namespace: "eventflow", key: "hide_badge") {
        value
      }
      activeSubscriptions {
        id
        name
        status
        test
        trialDays
        createdAt
        currentPeriodEnd
        lineItems {
          plan {
            pricingDetails {
              __typename
              ... on AppRecurringPricing {
                interval
              }
            }
          }
        }
      }
    }
  }
`;

const APP_INSTALLATION_BADGE_QUERY = `#graphql
  query EventFlowAppInstallationBadge {
    currentAppInstallation {
      id
      metafield(namespace: "eventflow", key: "hide_badge") {
        value
      }
    }
  }
`;

const SET_APP_DATA_METAFIELD_MUTATION = `#graphql
  mutation EventFlowSetHideBadgeMetafield($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      metafields {
        id
        namespace
        key
        value
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const APP_SUBSCRIPTION_CREATE_MUTATION = `#graphql
  mutation EventFlowAppSubscriptionCreate(
    $name: String!
    $returnUrl: URL!
    $test: Boolean!
    $trialDays: Int!
    $replacementBehavior: AppSubscriptionReplacementBehavior!
    $lineItems: [AppSubscriptionLineItemInput!]!
  ) {
    appSubscriptionCreate(
      name: $name
      returnUrl: $returnUrl
      test: $test
      trialDays: $trialDays
      replacementBehavior: $replacementBehavior
      lineItems: $lineItems
    ) {
      userErrors {
        field
        message
      }
      confirmationUrl
      appSubscription {
        id
        status
      }
    }
  }
`;

const APP_SUBSCRIPTION_CANCEL_MUTATION = `#graphql
  mutation EventFlowAppSubscriptionCancel($id: ID!) {
    appSubscriptionCancel(id: $id) {
      userErrors {
        field
        message
      }
      appSubscription {
        id
        status
      }
    }
  }
`;

interface GraphqlActiveSubscriptionNode {
  id: string;
  name: string;
  status: string;
  test?: boolean;
  trialDays?: number | null;
  createdAt?: string | null;
  currentPeriodEnd?: string | null;
  lineItems?: Array<{
    plan?: {
      pricingDetails?: {
        __typename?: string;
        interval?: string;
      } | null;
    } | null;
  }>;
}

interface ActiveSubscriptionsResponse {
  data?: {
    currentAppInstallation?: {
      id?: string | null;
      metafield?: { value?: string | null } | null;
      activeSubscriptions?: GraphqlActiveSubscriptionNode[];
    } | null;
  };
  errors?: Array<{ message?: string }>;
}

interface MetafieldsSetResponse {
  data?: {
    metafieldsSet?: {
      metafields?: Array<{ id?: string; namespace?: string; key?: string; value?: string }>;
      userErrors?: Array<{ field?: string[]; message?: string }>;
    } | null;
  };
  errors?: Array<{ message?: string }>;
}

/**
 * Computes whether the storefront "Powered by EventFlow" badge should actually be hidden:
 * requires an active Pro plan AND explicit merchant opt-in (`hideStorefrontBadge === true`).
 */
export function computeEffectiveHideBadge(
  planKey: PlanKey,
  hideStorefrontBadge = false,
): boolean {
  return hasPlanFeature(planKey, "hideBadge") && Boolean(hideStorefrontBadge);
}

export function shouldShowStorefrontBadge(
  planKey: PlanKey,
  hideStorefrontBadge = false,
): boolean {
  return !computeEffectiveHideBadge(planKey, hideStorefrontBadge);
}

/**
 * Writes the app-owned AppInstallation metafield (`eventflow.hide_badge`) so the
 * Theme App Extension hides "Powered by EventFlow" only on Pro when opted in,
 * without requiring extra scopes.
 */
export async function syncStorefrontBadgeMetafield(
  admin: BillingGraphqlClient,
  planKey: PlanKey,
  options?: {
    appInstallationId?: string | null;
    currentHideBadgeValue?: string | null;
    hideStorefrontBadge?: boolean;
    shopId?: string | null;
    shopDomain?: string | null;
    db?: typeof prisma;
  },
): Promise<{ synced: boolean; skipped?: boolean; hideBadge: boolean }> {
  let hideStorefrontBadge = options?.hideStorefrontBadge;
  if (hideStorefrontBadge === undefined) {
    const db = options?.db ?? prisma;
    if (options?.shopId) {
      const s = await db.shop.findUnique({
        where: { id: options.shopId },
        select: { hideStorefrontBadge: true },
      });
      hideStorefrontBadge = s?.hideStorefrontBadge ?? false;
    } else if (options?.shopDomain) {
      const s = await db.shop.findUnique({
        where: { shopDomain: options.shopDomain },
        select: { hideStorefrontBadge: true },
      });
      hideStorefrontBadge = s?.hideStorefrontBadge ?? false;
    } else {
      hideStorefrontBadge = false;
    }
  }

  const hideBadge = computeEffectiveHideBadge(planKey, hideStorefrontBadge);
  const targetValue = hideBadge ? "true" : "false";

  try {
    let appInstallationId = options?.appInstallationId ?? null;
    let currentValue = options?.currentHideBadgeValue ?? null;

    if (!appInstallationId && options?.appInstallationId === undefined) {
      const lookupRes = await admin.graphql(APP_INSTALLATION_BADGE_QUERY);
      const lookupJson = (await lookupRes?.json?.()) as ActiveSubscriptionsResponse | undefined;
      appInstallationId = lookupJson?.data?.currentAppInstallation?.id ?? null;
      currentValue =
        lookupJson?.data?.currentAppInstallation?.metafield?.value ?? null;
    }

    if (!appInstallationId) {
      return { synced: false, hideBadge };
    }

    if (currentValue === targetValue) {
      return { synced: true, skipped: true, hideBadge };
    }

    const writeRes = await admin.graphql(SET_APP_DATA_METAFIELD_MUTATION, {
      variables: {
        metafields: [
          {
            ownerId: appInstallationId,
            namespace: "eventflow",
            key: "hide_badge",
            type: "boolean",
            value: targetValue,
          },
        ],
      },
    });
    const writeJson = (await writeRes?.json?.()) as MetafieldsSetResponse | undefined;
    const userErrors = writeJson?.data?.metafieldsSet?.userErrors ?? [];
    if (userErrors.length > 0) {
      console.warn("[EventFlow] syncStorefrontBadgeMetafield userErrors", userErrors);
      return { synced: false, hideBadge };
    }

    return { synced: true, skipped: false, hideBadge };
  } catch (error) {
    console.warn("[EventFlow] Unable to sync storefront badge metafield:", error);
    return { synced: false, hideBadge };
  }
}

interface AppSubscriptionCreateResponse {
  data?: {
    appSubscriptionCreate?: {
      userErrors?: Array<{ field?: string[]; message?: string }>;
      confirmationUrl?: string | null;
      appSubscription?: { id?: string; status?: string } | null;
    };
  };
  errors?: Array<{ message?: string }>;
}

interface AppSubscriptionCancelResponse {
  data?: {
    appSubscriptionCancel?: {
      userErrors?: Array<{ field?: string[]; message?: string }>;
      appSubscription?: { id?: string; status?: string } | null;
    };
  };
  errors?: Array<{ message?: string }>;
}

function normalizeInterval(
  value: string | null | undefined,
): BillingInterval | null {
  if (!value) return null;
  const upper = value.trim().toUpperCase();
  if (upper === "ANNUAL" || upper === "EVERY_30_DAYS") {
    return upper;
  }
  return null;
}

export function computeTrialEndsAt(
  createdAtIsoOrDate: string | Date | null | undefined,
  trialDays: number | null | undefined,
): Date | null {
  if (!trialDays || trialDays <= 0 || !createdAtIsoOrDate) {
    return null;
  }
  const baseDate =
    createdAtIsoOrDate instanceof Date
      ? createdAtIsoOrDate
      : new Date(createdAtIsoOrDate);
  if (Number.isNaN(baseDate.getTime())) {
    return null;
  }
  return new Date(baseDate.getTime() + trialDays * 24 * 60 * 60 * 1000);
}

export function extractBillingStateFromShop(shop: {
  subscriptionId: string | null;
  subscriptionPlanKey: string;
  subscriptionStatus: string;
  subscriptionInterval: string | null;
  subscriptionTrialEndsAt: Date | null;
  subscriptionCheckedAt: Date | null;
  foundingDiscountApplied: boolean;
}): ShopBillingState {
  return {
    planKey: resolveEffectivePlanKey(
      shop.subscriptionPlanKey,
      shop.subscriptionStatus,
    ),
    rawPlanKey: shop.subscriptionPlanKey,
    subscriptionId: shop.subscriptionId,
    subscriptionStatus: shop.subscriptionStatus,
    subscriptionInterval: normalizeInterval(shop.subscriptionInterval),
    subscriptionTrialEndsAt: shop.subscriptionTrialEndsAt,
    subscriptionCheckedAt: shop.subscriptionCheckedAt,
    foundingDiscountApplied: shop.foundingDiscountApplied,
  };
}

/**
 * Checks whether a shop is eligible for the Founding Merchant 30% discount
 * (first 50 distinct shops, and only on that shop's first paid purchase).
 */
export async function isFoundingDiscountEligible(
  shopId: string,
  db: typeof prisma = prisma,
): Promise<boolean> {
  const existingShop = await db.shop.findUnique({
    where: { id: shopId },
    select: { shopDomain: true },
  });
  if (!existingShop) {
    return false;
  }
  const eligibility = await getShopBillingEligibility(
    existingShop.shopDomain,
    db,
  );
  return eligibility.foundingEligible;
}

/**
 * Counts active events (not Completed and not Cancelled) and vendors for a shop.
 */
export async function getShopActiveUsage(
  shopId: string,
  planKey: PlanKey,
  db: typeof prisma = prisma,
): Promise<ShopActiveUsage> {
  const [activeEvents, vendors] = await Promise.all([
    db.event.count({
      where: {
        shopId,
        status: { notIn: ["COMPLETED", "CANCELLED"] },
      },
    }),
    db.vendor.count({
      where: { shopId },
    }),
  ]);

  const plan = getPlanDefinition(planKey);
  return {
    activeEvents,
    vendors,
    activeEventsProgress: getUsageProgress(
      activeEvents,
      plan.limits.activeEvents,
    ),
    vendorsProgress: getUsageProgress(vendors, plan.limits.vendors),
  };
}

/**
 * Reads activeSubscriptions from Shopify Admin GraphQL (zero extra scopes)
 * and updates the cached subscription columns on Shop when stale or forced.
 */
export async function syncShopSubscriptionState(
  shopDomain: string,
  admin: BillingGraphqlClient,
  db: typeof prisma = prisma,
  options?: { force?: boolean; ttlMs?: number },
): Promise<ShopBillingState> {
  const existing = await db.shop.findUnique({
    where: { shopDomain },
    select: {
      id: true,
      subscriptionId: true,
      subscriptionPlanKey: true,
      subscriptionStatus: true,
      subscriptionInterval: true,
      subscriptionTrialEndsAt: true,
      subscriptionCheckedAt: true,
      foundingDiscountApplied: true,
      hideStorefrontBadge: true,
    },
  });

  const ttlMs = options?.ttlMs ?? SUBSCRIPTION_SYNC_TTL_MS;
  const isFresh =
    !options?.force &&
    Boolean(existing?.subscriptionCheckedAt) &&
    Date.now() - (existing?.subscriptionCheckedAt?.getTime() ?? 0) < ttlMs;

  if (existing && isFresh) {
    return extractBillingStateFromShop(existing);
  }

  try {
    const response = await admin.graphql(ACTIVE_SUBSCRIPTIONS_QUERY);
    const json = (await response.json()) as ActiveSubscriptionsResponse;
    if (json.errors && json.errors.length > 0) {
      throw new Error(
        json.errors.map((e) => e.message ?? "GraphQL error").join("; "),
      );
    }

    const currentInstallation = json.data?.currentAppInstallation ?? null;
    const appInstallationId = currentInstallation?.id ?? null;
    const currentHideBadgeValue = currentInstallation?.metafield?.value ?? null;
    const activeSubs = currentInstallation?.activeSubscriptions ?? [];
    const activeSub =
      activeSubs.find((s) => s.status?.toUpperCase() === "ACTIVE") ??
      activeSubs[0] ??
      null;

    const now = new Date();
    if (!activeSub) {
      const existingStatusUpper = existing?.subscriptionStatus?.toUpperCase() ?? "";
      const hadActivePaidPlan =
        existingStatusUpper === "ACTIVE" &&
        existing?.subscriptionPlanKey !== "free";
      const preservedNonActiveStatus = hadActivePaidPlan
        ? "CANCELLED"
        : ["CANCELLED", "FROZEN", "DECLINED", "EXPIRED"].includes(
              existingStatusUpper,
            )
          ? existingStatusUpper
          : "FREE";

      await syncStorefrontBadgeMetafield(admin, "free", {
        appInstallationId,
        currentHideBadgeValue,
        hideStorefrontBadge: existing?.hideStorefrontBadge ?? false,
      });

      if (!existing) {
        return {
          planKey: "free",
          rawPlanKey: "free",
          subscriptionId: null,
          subscriptionStatus: preservedNonActiveStatus,
          subscriptionInterval: null,
          subscriptionTrialEndsAt: null,
          subscriptionCheckedAt: now,
          foundingDiscountApplied: false,
        };
      }

      const updated = await db.shop.update({
        where: { id: existing.id },
        data: {
          subscriptionId: null,
          subscriptionPlanKey: "free",
          subscriptionStatus: preservedNonActiveStatus,
          subscriptionInterval: null,
          subscriptionTrialEndsAt: null,
          subscriptionCheckedAt: now,
        },
        select: {
          subscriptionId: true,
          subscriptionPlanKey: true,
          subscriptionStatus: true,
          subscriptionInterval: true,
          subscriptionTrialEndsAt: true,
          subscriptionCheckedAt: true,
          foundingDiscountApplied: true,
        },
      });
      return extractBillingStateFromShop(updated);
    }

    const status = (activeSub.status || "ACTIVE").toUpperCase();
    const inferredPlan = inferPlanKeyFromSubscriptionName(activeSub.name);
    const planKeyToCache = inferredPlan ?? "free";
    const interval = normalizeInterval(
      activeSub.lineItems?.[0]?.plan?.pricingDetails?.interval,
    );
    const trialEndsAt = computeTrialEndsAt(
      activeSub.createdAt,
      activeSub.trialDays,
    );

    const effectivePlanForBadge = resolveEffectivePlanKey(planKeyToCache, status);
    await syncStorefrontBadgeMetafield(admin, effectivePlanForBadge, {
      appInstallationId,
      currentHideBadgeValue,
      hideStorefrontBadge: existing?.hideStorefrontBadge ?? false,
    });

    const isActivePaid = status === "ACTIVE" && planKeyToCache !== "free";

    const updated = await db.$transaction(async (tx) => {
      let markFoundingClaimed = existing?.foundingDiscountApplied ?? false;
      if (isActivePaid) {
        const activation = await recordFirstPaidActivationTx(tx, {
          shopDomain,
          planKey: planKeyToCache,
          interval,
          now,
        });
        if (activation.recorded) {
          markFoundingClaimed = activation.foundingDiscountGranted;
        }
      }

      if (!existing) {
        return {
          subscriptionId: activeSub.id,
          subscriptionPlanKey: planKeyToCache,
          subscriptionStatus: status,
          subscriptionInterval: interval,
          subscriptionTrialEndsAt: trialEndsAt,
          subscriptionCheckedAt: now,
          foundingDiscountApplied: markFoundingClaimed,
        };
      }

      return tx.shop.update({
        where: { id: existing.id },
        data: {
          subscriptionId: activeSub.id,
          subscriptionPlanKey: planKeyToCache,
          subscriptionStatus: status,
          subscriptionInterval: interval,
          subscriptionTrialEndsAt: trialEndsAt,
          subscriptionCheckedAt: now,
          foundingDiscountApplied: markFoundingClaimed,
        },
        select: {
          subscriptionId: true,
          subscriptionPlanKey: true,
          subscriptionStatus: true,
          subscriptionInterval: true,
          subscriptionTrialEndsAt: true,
          subscriptionCheckedAt: true,
          foundingDiscountApplied: true,
        },
      });
    });

    return extractBillingStateFromShop(updated);
  } catch (error) {
    console.error(
      `[EventFlow] Failed to sync Shopify subscription state for ${shopDomain}:`,
      error,
    );
    if (existing) {
      return extractBillingStateFromShop(existing);
    }
    return {
      planKey: "free",
      rawPlanKey: "free",
      subscriptionId: null,
      subscriptionStatus: "FREE",
      subscriptionInterval: null,
      subscriptionTrialEndsAt: null,
      subscriptionCheckedAt: null,
      foundingDiscountApplied: false,
    };
  }
}

/**
 * Builds a valid HTTPS embedded return URL pointing back to /app/plans?billing_updated=1
 * so EventFlow re-syncs the active Shopify subscription upon return.
 */
export function buildBillingReturnUrl(
  shopDomain: string,
  requestUrl: string,
): string {
  const reqUrl = new URL(requestUrl);
  const hostParam = reqUrl.searchParams.get("host");
  const shopParam = reqUrl.searchParams.get("shop") || shopDomain;

  const appUrlRaw = process.env.SHOPIFY_APP_URL?.trim();
  if (appUrlRaw) {
    try {
      const appBase = new URL(appUrlRaw);
      if (appBase.protocol === "https:") {
        const target = new URL("/app/plans", appBase);
        target.searchParams.set("billing_updated", "1");
        if (shopParam) target.searchParams.set("shop", shopParam);
        if (hostParam) target.searchParams.set("host", hostParam);
        return target.toString();
      }
    } catch {
      // Fall through to admin URL / request URL fallback
    }
  }

  const apiKey = process.env.SHOPIFY_API_KEY?.trim();
  if (apiKey) {
    return `https://${shopDomain}/admin/apps/${apiKey}/app/plans?billing_updated=1`;
  }

  const fallback = new URL("/app/plans", reqUrl);
  fallback.protocol = "https:";
  fallback.searchParams.set("billing_updated", "1");
  return fallback.toString();
}

/**
 * Creates a Shopify AppSubscription for Growth or Pro (once-per-shop 7-day trial,
 * test mode controlled by BILLING_TEST_MODE, and Founding 30%
 * discount for the first billing interval on the shop's first paid purchase if 50 slots remain).
 */
export async function createPlanSubscription(params: {
  shopId: string;
  shopDomain: string;
  admin: BillingGraphqlClient;
  planKey: Exclude<PlanKey, "free">;
  interval: BillingInterval;
  returnUrl: string;
  db?: typeof prisma;
}): Promise<{
  confirmationUrl: string;
  appSubscriptionId: string | null;
  testMode: boolean;
  discountApplied: boolean;
  trialDays: number;
}> {
  const db = params.db ?? prisma;
  const eligibility = await getShopBillingEligibility(params.shopDomain, db);
  const offer = getSubscriptionOfferTerms({
    planKey: params.planKey,
    interval: params.interval,
    trialEligible: eligibility.trialEligible,
    foundingEligible: eligibility.foundingEligible,
  });
  const testMode = isBillingTestMode();
  const subscriptionName = getSubscriptionDisplayName(
    params.planKey,
    params.interval,
  );

  const recurringDetails: Record<string, unknown> = {
    price: { amount: offer.basePriceUsd, currencyCode: "USD" },
    interval: params.interval,
  };

  if (
    offer.discountApplied &&
    offer.discountPercentage !== null &&
    offer.discountDurationLimitInIntervals !== null
  ) {
    recurringDetails.discount = {
      durationLimitInIntervals: offer.discountDurationLimitInIntervals,
      value: {
        percentage: offer.discountPercentage,
      },
    };
  }

  const response = await params.admin.graphql(
    APP_SUBSCRIPTION_CREATE_MUTATION,
    {
      variables: {
        name: subscriptionName,
        returnUrl: params.returnUrl,
        test: testMode,
        trialDays: offer.trialDays,
        replacementBehavior: "APPLY_IMMEDIATELY",
        lineItems: [
          {
            plan: {
              appRecurringPricingDetails: recurringDetails,
            },
          },
        ],
      },
    },
  );

  const json = (await response.json()) as AppSubscriptionCreateResponse;
  if (json.errors && json.errors.length > 0) {
    const errorSummary = json.errors
      .map((e) => e.message ?? "GraphQL error")
      .join("; ");
    console.error("[EventFlow] appSubscriptionCreate GraphQL error", {
      shopDomain: params.shopDomain,
      planKey: params.planKey,
      interval: params.interval,
      testMode,
      errorSummary,
    });
    throw new Error(errorSummary);
  }

  const payload = json.data?.appSubscriptionCreate;
  const userErrors = payload?.userErrors ?? [];
  if (userErrors.length > 0) {
    const userErrorSummary = userErrors
      .map((e) => e.message ?? "Subscription error")
      .join("; ");
    console.warn("[EventFlow] appSubscriptionCreate returned userErrors", {
      shopDomain: params.shopDomain,
      planKey: params.planKey,
      interval: params.interval,
      testMode,
      userErrorsCount: userErrors.length,
      userErrorSummary,
    });
    throw new Error(userErrorSummary);
  }

  const confirmationUrl = payload?.confirmationUrl?.trim() ?? "";
  if (!confirmationUrl) {
    console.error("[EventFlow] appSubscriptionCreate returned empty confirmationUrl", {
      shopDomain: params.shopDomain,
      planKey: params.planKey,
      interval: params.interval,
      testMode,
      appSubscriptionStatus: payload?.appSubscription?.status ?? null,
    });
    throw new Error(
      "Shopify did not return a subscription confirmation URL. Please verify app billing settings and try again.",
    );
  }

  return {
    confirmationUrl,
    appSubscriptionId: payload?.appSubscription?.id ?? null,
    testMode,
    discountApplied: offer.discountApplied,
    trialDays: offer.trialDays,
  };
}

/**
 * Cancels the active paid Shopify subscription and downgrades the shop to Free.
 */
export async function cancelToFreePlan(params: {
  shopId: string;
  shopDomain: string;
  admin: BillingGraphqlClient;
  db?: typeof prisma;
}): Promise<ShopBillingState> {
  const db = params.db ?? prisma;
  const shop = await db.shop.findUnique({
    where: { id: params.shopId },
    select: { subscriptionId: true },
  });

  if (shop?.subscriptionId) {
    const response = await params.admin.graphql(
      APP_SUBSCRIPTION_CANCEL_MUTATION,
      {
        variables: { id: shop.subscriptionId },
      },
    );
    const json = (await response.json()) as AppSubscriptionCancelResponse;
    if (json.errors && json.errors.length > 0) {
      throw new Error(
        json.errors.map((e) => e.message ?? "GraphQL error").join("; "),
      );
    }
    const userErrors = json.data?.appSubscriptionCancel?.userErrors ?? [];
    if (userErrors.length > 0) {
      const msg = userErrors
        .map((e) => e.message ?? "Cancel error")
        .join("; ");
      // Ignore already-cancelled error so local state still syncs cleanly.
      if (!msg.toLowerCase().includes("not active")) {
        throw new Error(msg);
      }
    }
  }

  const now = new Date();
  const updated = await db.shop.update({
    where: { id: params.shopId },
    data: {
      subscriptionId: null,
      subscriptionPlanKey: "free",
      subscriptionStatus: "CANCELLED",
      subscriptionInterval: null,
      subscriptionTrialEndsAt: null,
      subscriptionCheckedAt: now,
    },
    select: {
      subscriptionId: true,
      subscriptionPlanKey: true,
      subscriptionStatus: true,
      subscriptionInterval: true,
      subscriptionTrialEndsAt: true,
      subscriptionCheckedAt: true,
      foundingDiscountApplied: true,
    },
  });

  await syncStorefrontBadgeMetafield(params.admin, "free", {
    hideStorefrontBadge: false,
  });

  return extractBillingStateFromShop(updated);
}

export interface SubscriptionWebhookPayload {
  app_subscription?: {
    admin_graphql_api_id?: string | null;
    id?: string | number | null;
    name?: string | null;
    status?: string | null;
    trial_days?: number | null;
    created_at?: string | null;
  } | null;
  admin_graphql_api_id?: string | null;
  id?: string | number | null;
  name?: string | null;
  status?: string | null;
  trial_days?: number | null;
  created_at?: string | null;
}

function toAppSubscriptionGid(id: string | number | null | undefined): string | null {
  if (id === null || id === undefined) return null;
  const raw = String(id).trim();
  if (!raw) return null;
  return raw.startsWith("gid://")
    ? raw
    : `gid://shopify/AppSubscription/${raw}`;
}

/**
 * Processes Shopify `app_subscriptions/update` webhooks idempotently.
 * Any non-ACTIVE status (FROZEN, DECLINED, CANCELLED, EXPIRED, PENDING)
 * immediately falls back to Free limits.
 */
export async function handleSubscriptionUpdateWebhook(params: {
  shopDomain: string;
  webhookId: string;
  shopifyEventId?: string | null;
  topic: string;
  payload: SubscriptionWebhookPayload;
  db?: typeof prisma;
}): Promise<{
  status: "processed" | "duplicate_webhook" | "shop_not_found";
  effectivePlanKey?: PlanKey;
  subscriptionStatus?: string;
  hideStorefrontBadge?: boolean;
}> {
  const db = params.db ?? prisma;
  const sub = params.payload.app_subscription ?? params.payload;
  const normalizedStatus = (sub?.status || "FREE").trim().toUpperCase();
  const subGid =
    sub?.admin_graphql_api_id?.trim() || toAppSubscriptionGid(sub?.id);
  const inferredPlan = inferPlanKeyFromSubscriptionName(sub?.name);
  const now = new Date();

  return db.$transaction(async (tx) => {
    try {
      await tx.processedWebhook.create({
        data: {
          webhookId: params.webhookId,
          shopifyEventId: params.shopifyEventId ?? null,
          topic: params.topic,
          shopDomain: params.shopDomain,
        },
      });
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { code?: string }).code === "P2002"
      ) {
        return { status: "duplicate_webhook" as const };
      }
      throw error;
    }

    const shop = await tx.shop.findUnique({
      where: { shopDomain: params.shopDomain },
      select: {
        id: true,
        subscriptionPlanKey: true,
        foundingDiscountApplied: true,
        hideStorefrontBadge: true,
      },
    });
    if (!shop) {
      return { status: "shop_not_found" as const };
    }

    const candidatePlan =
      inferredPlan ?? normalizePlanKey(shop.subscriptionPlanKey);
    const effectivePlan = resolveEffectivePlanKey(
      candidatePlan,
      normalizedStatus,
    );
    const paidPlanKey: Exclude<PlanKey, "free"> | null =
      normalizedStatus === "ACTIVE" && effectivePlan !== "free"
        ? effectivePlan
        : null;
    const isActivePaid = paidPlanKey !== null;

    let markFoundingClaimed = shop.foundingDiscountApplied;
    if (paidPlanKey) {
      const activation = await recordFirstPaidActivationTx(tx, {
        shopDomain: params.shopDomain,
        planKey: paidPlanKey,
        interval: null,
        now,
      });
      if (activation.recorded) {
        markFoundingClaimed = activation.foundingDiscountGranted;
      }
    }

    const trialEndsAt = isActivePaid
      ? computeTrialEndsAt(sub?.created_at, sub?.trial_days)
      : null;

    await tx.shop.update({
      where: { id: shop.id },
      data: {
        subscriptionId: isActivePaid ? subGid : null,
        subscriptionPlanKey: effectivePlan,
        subscriptionStatus: normalizedStatus,
        subscriptionInterval: isActivePaid
          ? undefined
          : null,
        subscriptionTrialEndsAt: trialEndsAt,
        subscriptionCheckedAt: now,
        foundingDiscountApplied: markFoundingClaimed,
      },
    });

    return {
      status: "processed" as const,
      effectivePlanKey: effectivePlan,
      subscriptionStatus: normalizedStatus,
      hideStorefrontBadge: shop.hideStorefrontBadge,
    };
  });
}

export type PlanLimitCode = "ACTIVE_EVENTS_LIMIT" | "VENDORS_LIMIT";

/**
 * Thrown by server models when a shop attempts to create or reopen a resource
 * past its current plan allowance.
 */
export class PlanLimitError extends Error {
  readonly code: PlanLimitCode;
  readonly planKey: PlanKey;
  readonly used: number;
  readonly limit: number;
  readonly upgradeUrl = "/app/plans";

  constructor(
    code: PlanLimitCode,
    planKey: PlanKey,
    used: number,
    limit: number,
    message: string,
  ) {
    super(message);
    this.name = "PlanLimitError";
    this.code = code;
    this.planKey = planKey;
    this.used = used;
    this.limit = limit;
  }
}

export type PlanLimitCheckResult =
  | { allowed: true; planKey: PlanKey; used: number; limit: number | null }
  | {
      allowed: false;
      planKey: PlanKey;
      used: number;
      limit: number;
      message: string;
    };

async function lockShopForLimitCheck(
  tx: Prisma.TransactionClient,
  shopId: string,
): Promise<PlanKey> {
  await tx.$queryRaw`SELECT id FROM "Shop" WHERE id = ${shopId} FOR UPDATE`;
  const shop = await tx.shop.findUnique({
    where: { id: shopId },
    select: {
      subscriptionPlanKey: true,
      subscriptionStatus: true,
    },
  });
  return resolveEffectivePlanKey(
    shop?.subscriptionPlanKey,
    shop?.subscriptionStatus,
  );
}

/**
 * Transaction-safe check for active events (not COMPLETED and not CANCELLED).
 */
export async function assertActiveEventLimitTx(
  tx: Prisma.TransactionClient,
  shopId: string,
): Promise<PlanLimitCheckResult> {
  const planKey = await lockShopForLimitCheck(tx, shopId);
  const planDef = getPlanDefinition(planKey);
  const limit = planDef.limits.activeEvents;
  const used = await tx.event.count({
    where: {
      shopId,
      status: { notIn: ["COMPLETED", "CANCELLED"] },
    },
  });

  if (limit !== null && used >= limit) {
    const nextPlan = planKey === "free" ? "Growth or Pro" : "Pro";
    return {
      allowed: false,
      planKey,
      used,
      limit,
      message: `Active event limit reached (${used} of ${limit} active events on the ${planDef.name} plan). Complete or cancel an existing event, or upgrade to ${nextPlan} to create more events.`,
    };
  }

  return { allowed: true, planKey, used, limit };
}

/**
 * Transaction-safe check for total vendors in a shop.
 */
export async function assertVendorLimitTx(
  tx: Prisma.TransactionClient,
  shopId: string,
): Promise<PlanLimitCheckResult> {
  const planKey = await lockShopForLimitCheck(tx, shopId);
  const planDef = getPlanDefinition(planKey);
  const limit = planDef.limits.vendors;
  const used = await tx.vendor.count({ where: { shopId } });

  if (limit !== null && used >= limit) {
    return {
      allowed: false,
      planKey,
      used,
      limit,
      message: `Vendor limit reached (${used} of ${limit} vendors on the ${planDef.name} plan). Upgrade to Growth or Pro to add unlimited vendors.`,
    };
  }

  return { allowed: true, planKey, used, limit };
}

export interface ShopPlanContext {
  planKey: PlanKey;
  planName: string;
  features: PlanFeatureFlags;
  limits: {
    activeEvents: number | null;
    vendors: number | null;
  };
}

export function buildShopPlanContext(shop: {
  planKey?: PlanKey | null;
  subscriptionPlanKey?: string | null;
  subscriptionStatus?: string | null;
}): ShopPlanContext {
  const planKey = shop.planKey
    ? shop.planKey
    : resolveEffectivePlanKey(shop.subscriptionPlanKey, shop.subscriptionStatus);
  const planDef = getPlanDefinition(planKey);
  return {
    planKey,
    planName: planDef.name,
    features: getPlanFeatureFlags(planKey),
    limits: planDef.limits,
  };
}

export async function getShopEventLimitStatus(
  shop: {
    id: string;
    planKey?: PlanKey | null;
    subscriptionPlanKey?: string | null;
    subscriptionStatus?: string | null;
  },
  db: typeof prisma = prisma,
): Promise<EventLimitStatus> {
  const planContext = buildShopPlanContext(shop);
  const usage = await getShopActiveUsage(shop.id, planContext.planKey, db);
  return buildEventLimitStatus(planContext.planName, usage.activeEventsProgress);
}
