export type PlanKey = "free" | "growth" | "pro";
export type BillingInterval = "EVERY_30_DAYS" | "ANNUAL";

export type PlanFeatureKey =
  | "vendorAvailability"
  | "defaultTasks"
  | "whatsapp"
  | "hideBadge"
  | "advancedMoney"
  | "customerPayments"
  | "calendar"
  | "printableSummary"
  | "csvExport"
  | "customTemplates";

export interface PlanDefinition {
  key: PlanKey;
  name: string;
  tagline: string;
  monthlyPriceUsd: number;
  yearlyPriceUsd: number;
  monthlyTrialDays: number;
  yearlyTrialDays: number;
  limits: {
    activeEvents: number | null;
    vendors: number | null;
  };
  features: Record<PlanFeatureKey, boolean>;
}

export const FOUNDING_DISCOUNT = {
  maxMerchants: 50,
  percentage: 0.3,
  percentLabel: 30,
  intervalsMonthly: 1,
  intervalsAnnual: 1,
} as const;

export const COMING_SOON_FEATURES: Record<PlanFeatureKey, boolean> = {
  vendorAvailability: false,
  defaultTasks: false,
  whatsapp: false,
  hideBadge: false,
  advancedMoney: false,
  customerPayments: false,
  calendar: false,
  printableSummary: false,
  csvExport: false,
  customTemplates: true,
};

export const PLAN_FEATURE_LABELS: Record<
  PlanFeatureKey,
  { label: string; description: string }
> = {
  vendorAvailability: {
    label: "Vendor availability & conflict check",
    description: "Automatic double-booking guard and booked dates view",
  },
  defaultTasks: {
    label: "Auto-created event task checklists",
    description: "Standard event prep tasks created automatically by event type",
  },
  whatsapp: {
    label: "One-click WhatsApp customer message",
    description: "Pre-filled WhatsApp reminders for bookings and events",
  },
  hideBadge: {
    label: "Remove Powered by EventFlow badge",
    description: "Clean storefront booking form without EventFlow branding",
  },
  advancedMoney: {
    label: "Projected profit, vendor dues & risk alerts",
    description:
      "Projected profit, per-vendor balances & pending payouts, and events-at-risk",
  },
  customerPayments: {
    label: "Customer payments & balance due tracking",
    description: "Log advance/balance receipts and track remaining balance",
  },
  calendar: {
    label: "Month Calendar view",
    description: "Visual event schedule across days and weeks",
  },
  printableSummary: {
    label: "Printable event summary",
    description: "Clean print sheet for staff and venue coordination",
  },
  csvExport: {
    label: "CSV export (Events & Expenses)",
    description: "Spreadsheet export respecting active filters",
  },
  customTemplates: {
    label: "Custom task & checklist templates",
    description: "Save your own reusable checklist templates per event type",
  },
};

export const PLAN_DEFINITIONS: Record<PlanKey, PlanDefinition> = {
  free: {
    key: "free",
    name: "Free",
    tagline: "Get started with your first bookings and core event tracking",
    monthlyPriceUsd: 0,
    yearlyPriceUsd: 0,
    monthlyTrialDays: 0,
    yearlyTrialDays: 0,
    limits: {
      activeEvents: 2,
      vendors: 10,
    },
    features: {
      vendorAvailability: false,
      defaultTasks: false,
      whatsapp: true,
      hideBadge: false,
      advancedMoney: false,
      customerPayments: false,
      calendar: true,
      printableSummary: true,
      csvExport: false,
      customTemplates: false,
    },
  },
  growth: {
    key: "growth",
    name: "Growth",
    tagline: "For active planners managing regular client bookings & vendors",
    monthlyPriceUsd: 49,
    yearlyPriceUsd: 490,
    monthlyTrialDays: 7,
    yearlyTrialDays: 30,
    limits: {
      activeEvents: 15,
      vendors: null,
    },
    features: {
      vendorAvailability: true,
      defaultTasks: true,
      whatsapp: true,
      hideBadge: false,
      advancedMoney: false,
      customerPayments: false,
      calendar: true,
      printableSummary: true,
      csvExport: false,
      customTemplates: false,
    },
  },
  pro: {
    key: "pro",
    name: "Pro",
    tagline: "Full financial visibility, calendar, exports, and unlimited events",
    monthlyPriceUsd: 99,
    yearlyPriceUsd: 990,
    monthlyTrialDays: 7,
    yearlyTrialDays: 30,
    limits: {
      activeEvents: null,
      vendors: null,
    },
    features: {
      vendorAvailability: true,
      defaultTasks: true,
      whatsapp: true,
      hideBadge: true,
      advancedMoney: true,
      customerPayments: true,
      calendar: true,
      printableSummary: true,
      csvExport: true,
      customTemplates: true,
    },
  },
};

export const PLAN_ORDER: PlanKey[] = ["free", "growth", "pro"];

const PLAN_KEY_SET = new Set<string>(PLAN_ORDER);

/**
 * Normalises a raw plan key string from DB or subscription name matching.
 */
export function normalizePlanKey(value: string | null | undefined): PlanKey {
  if (!value) return "free";
  const lower = value.trim().toLowerCase();
  if (PLAN_KEY_SET.has(lower)) {
    return lower as PlanKey;
  }
  return "free";
}

/**
 * Infers a PlanKey from a Shopify AppSubscription name such as
 * "EventFlow Growth (Monthly)" or "EventFlow Pro Annual".
 */
export function inferPlanKeyFromSubscriptionName(
  name: string | null | undefined,
): PlanKey | null {
  if (!name) return null;
  const lower = name.toLowerCase();
  if (lower.includes("pro")) return "pro";
  if (lower.includes("growth")) return "growth";
  return null;
}

/**
 * Shopify subscription statuses that entitle the merchant to paid plan features.
 * PENDING, DECLINED, EXPIRED, FROZEN, CANCELLED all fall back to Free limits.
 */
export const ENTITLED_SUBSCRIPTION_STATUSES = new Set<string>(["ACTIVE"]);

/**
 * Resolves the effective plan for server enforcement.
 * Any non-ACTIVE subscription (FROZEN, DECLINED, CANCELLED, EXPIRED, PENDING)
 * falls back to Free immediately.
 */
export function resolveEffectivePlanKey(
  cachedPlanKey: string | null | undefined,
  subscriptionStatus: string | null | undefined,
): PlanKey {
  const normalized = normalizePlanKey(cachedPlanKey);
  if (normalized === "free") {
    return "free";
  }
  if (!subscriptionStatus) {
    return "free";
  }
  const upperStatus = subscriptionStatus.trim().toUpperCase();
  if (!ENTITLED_SUBSCRIPTION_STATUSES.has(upperStatus)) {
    return "free";
  }
  return normalized;
}

export function getPlanDefinition(planKey: PlanKey): PlanDefinition {
  return PLAN_DEFINITIONS[planKey] ?? PLAN_DEFINITIONS.free;
}

export function isFeatureImplemented(feature: PlanFeatureKey): boolean {
  return !COMING_SOON_FEATURES[feature];
}

/**
 * Checks whether a plan currently has an implemented feature enabled.
 * Features marked as coming soon never resolve to true for enforcement.
 */
export function hasPlanFeature(
  planKey: PlanKey,
  feature: PlanFeatureKey,
): boolean {
  if (!isFeatureImplemented(feature)) {
    return false;
  }
  return Boolean(getPlanDefinition(planKey).features[feature]);
}

export type PlanFeatureFlags = Record<PlanFeatureKey, boolean>;

export function getPlanFeatureFlags(planKey: PlanKey): PlanFeatureFlags {
  return {
    vendorAvailability: hasPlanFeature(planKey, "vendorAvailability"),
    defaultTasks: hasPlanFeature(planKey, "defaultTasks"),
    whatsapp: hasPlanFeature(planKey, "whatsapp"),
    hideBadge: hasPlanFeature(planKey, "hideBadge"),
    advancedMoney: hasPlanFeature(planKey, "advancedMoney"),
    customerPayments: hasPlanFeature(planKey, "customerPayments"),
    calendar: hasPlanFeature(planKey, "calendar"),
    printableSummary: hasPlanFeature(planKey, "printableSummary"),
    csvExport: hasPlanFeature(planKey, "csvExport"),
    customTemplates: hasPlanFeature(planKey, "customTemplates"),
  };
}

/**
 * Resolves the effective PlanKey from an authenticated Shop context or raw Shop DB row.
 */
export function getShopPlanKey(shop: {
  planKey?: PlanKey | null;
  subscriptionPlanKey?: string | null;
  subscriptionStatus?: string | null;
}): PlanKey {
  if (shop.planKey) {
    return shop.planKey;
  }
  return resolveEffectivePlanKey(shop.subscriptionPlanKey, shop.subscriptionStatus);
}

/**
 * Defaults to test charges unless BILLING_TEST_MODE is explicitly set to "false".
 */
export function isBillingTestMode(
  envValue: string | undefined = process.env.BILLING_TEST_MODE,
): boolean {
  if (typeof envValue !== "string") return true;
  return envValue.trim().toLowerCase() !== "false";
}

/**
 * Computes discounted USD price for Founding Merchant 30% discount.
 */
export function getDiscountedPrice(
  basePriceUsd: number,
  discountEligible: boolean,
): number {
  if (!discountEligible || basePriceUsd <= 0) {
    return basePriceUsd;
  }
  return Number((basePriceUsd * (1 - FOUNDING_DISCOUNT.percentage)).toFixed(2));
}

export function getPlanPriceUsd(
  planKey: PlanKey,
  interval: BillingInterval,
): number {
  const plan = getPlanDefinition(planKey);
  return interval === "ANNUAL" ? plan.yearlyPriceUsd : plan.monthlyPriceUsd;
}

export function getPlanTrialDays(
  planKey: PlanKey,
  interval: BillingInterval,
): number {
  const plan = getPlanDefinition(planKey);
  return interval === "ANNUAL" ? plan.yearlyTrialDays : plan.monthlyTrialDays;
}

export interface SubscriptionOfferTerms {
  basePriceUsd: number;
  trialDays: number;
  discountApplied: boolean;
  discountPercentage: number | null;
  discountDurationLimitInIntervals: number | null;
}

/**
 * Computes subscription pricing & trial terms for a paid plan purchase based
 * on the shop's per-shop eligibility (7-day monthly / 30-day yearly trial & 30%
 * 1st-interval discount only on the first paid subscription; full price & 0
 * trial days afterwards).
 */
export function getSubscriptionOfferTerms(params: {
  planKey: Exclude<PlanKey, "free">;
  interval: BillingInterval;
  trialEligible: boolean;
  foundingEligible: boolean;
}): SubscriptionOfferTerms {
  const basePriceUsd = getPlanPriceUsd(params.planKey, params.interval);
  const trialDays = params.trialEligible
    ? getPlanTrialDays(params.planKey, params.interval)
    : 0;
  const discountApplied = params.foundingEligible;

  return {
    basePriceUsd,
    trialDays,
    discountApplied,
    discountPercentage: discountApplied ? FOUNDING_DISCOUNT.percentage : null,
    discountDurationLimitInIntervals: discountApplied
      ? params.interval === "ANNUAL"
        ? FOUNDING_DISCOUNT.intervalsAnnual
        : FOUNDING_DISCOUNT.intervalsMonthly
      : null,
  };
}

export function getSubscriptionDisplayName(
  planKey: Exclude<PlanKey, "free">,
  interval: BillingInterval,
): string {
  const plan = getPlanDefinition(planKey);
  const suffix = interval === "ANNUAL" ? "Annual" : "Monthly";
  return `EventFlow ${plan.name} (${suffix})`;
}

export interface UsageProgress {
  used: number;
  limit: number | null;
  percent: number;
  atLimit: boolean;
  nearLimit: boolean;
}

/**
 * Computes usage ratio and 80% warning threshold for Dashboard & Plans meters.
 */
export function getUsageProgress(
  used: number,
  limit: number | null,
): UsageProgress {
  if (limit === null || limit <= 0) {
    return {
      used,
      limit,
      percent: 0,
      atLimit: false,
      nearLimit: false,
    };
  }
  const rawPercent = Math.round((used / limit) * 100);
  const percent = Math.min(100, Math.max(0, rawPercent));
  return {
    used,
    limit,
    percent,
    atLimit: used >= limit,
    nearLimit: used < limit && percent >= 80,
  };
}

export interface EventLimitStatus {
  atEventLimit: boolean;
  activeEvents: number;
  eventLimit: number | null;
  planName: string;
}

export function buildEventLimitStatus(
  planName: string,
  activeEventsProgress: UsageProgress,
): EventLimitStatus {
  return {
    atEventLimit: activeEventsProgress.atLimit,
    activeEvents: activeEventsProgress.used,
    eventLimit: activeEventsProgress.limit,
    planName,
  };
}

export function formatEventLimitWarningBody(status: EventLimitStatus): string {
  return `Your ${status.planName} plan allows ${status.eventLimit ?? 0} active events and you have ${status.activeEvents}. You can confirm this booking but cannot convert it to an event until you upgrade or complete/cancel an event.`;
}

export interface PlanComparisonGroup {
  id: "all" | "growth" | "pro" | "comingSoon";
  heading: string;
  features: PlanFeatureKey[];
}

const FEATURE_LADDER_ORDER: PlanFeatureKey[] = [
  "calendar",
  "printableSummary",
  "whatsapp",
  "vendorAvailability",
  "defaultTasks",
  "advancedMoney",
  "customerPayments",
  "csvExport",
  "hideBadge",
  "customTemplates",
];

/**
 * Derives Feature Comparison table groups automatically from `PLAN_DEFINITIONS`
 * and `COMING_SOON_FEATURES` by the lowest plan tier that includes each feature.
 */
export function getPlanComparisonGroups(): PlanComparisonGroup[] {
  const buckets: Record<PlanComparisonGroup["id"], PlanFeatureKey[]> = {
    all: [],
    growth: [],
    pro: [],
    comingSoon: [],
  };

  const orderedKeys = Array.from(
    new Set<PlanFeatureKey>([
      ...FEATURE_LADDER_ORDER,
      ...(Object.keys(PLAN_FEATURE_LABELS) as PlanFeatureKey[]),
    ]),
  );

  for (const featureKey of orderedKeys) {
    if (COMING_SOON_FEATURES[featureKey]) {
      buckets.comingSoon.push(featureKey);
      continue;
    }
    const lowestPlan = PLAN_ORDER.find(
      (planKey) => PLAN_DEFINITIONS[planKey].features[featureKey],
    );
    if (lowestPlan === "free") {
      buckets.all.push(featureKey);
    } else if (lowestPlan === "growth") {
      buckets.growth.push(featureKey);
    } else if (lowestPlan === "pro") {
      buckets.pro.push(featureKey);
    } else {
      buckets.comingSoon.push(featureKey);
    }
  }

  const groups: PlanComparisonGroup[] = [
    { id: "all", heading: "Included in all plans", features: buckets.all },
    { id: "growth", heading: "Growth adds", features: buckets.growth },
    { id: "pro", heading: "Pro adds", features: buckets.pro },
    { id: "comingSoon", heading: "Coming soon", features: buckets.comingSoon },
  ];

  return groups.filter((group) => group.features.length > 0);
}
