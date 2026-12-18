import type { Prisma } from "@prisma/client";
import prisma from "../db.server";
import {
  FOUNDING_DISCOUNT,
  isBillingTestMode,
  type BillingInterval,
  type PlanKey,
} from "../lib/plans";

// PostgreSQL transaction-scoped advisory lock ID to serialize Founding 50-slot claims.
const FOUNDING_GRANT_ADVISORY_LOCK_KEY = 918273645;

export interface ShopBillingEligibility {
  trialEligible: boolean;
  foundingEligible: boolean;
  hasPriorPaidSubscription: boolean;
  remainingFoundingSpots: number;
}

export interface FirstPaidActivationResult {
  recorded: boolean;
  trialGranted: boolean;
  foundingDiscountGranted: boolean;
}

function buildFoundingClaimedWhere(
  testMode: boolean,
): Prisma.ShopBillingHistoryWhereInput {
  return testMode
    ? { foundingDiscountGrantedAt: { not: null } }
    : { foundingDiscountGrantedAt: { not: null }, isTest: false };
}

/**
 * Evaluates per-shop free trial and Founding 30% discount eligibility from persistent
 * shopDomain-scoped billing history (survives uninstalls; deleted only on shop/redact).
 *
 * When BILLING_TEST_MODE=true, both test and non-test rows count so rules can be exercised.
 * When BILLING_TEST_MODE=false, isTest rows are ignored for eligibility and the 50-shop cap.
 */
export async function getShopBillingEligibility(
  shopDomain: string,
  db: typeof prisma = prisma,
  options?: { testMode?: boolean },
): Promise<ShopBillingEligibility> {
  const testMode = options?.testMode ?? isBillingTestMode();
  const [row, claimedCount] = await Promise.all([
    db.shopBillingHistory.findUnique({ where: { shopDomain } }),
    db.shopBillingHistory.count({ where: buildFoundingClaimedWhere(testMode) }),
  ]);

  const effectiveRow = row && (testMode || !row.isTest) ? row : null;
  const hasPriorPaidSubscription = Boolean(effectiveRow);
  const remainingFoundingSpots = Math.max(
    0,
    FOUNDING_DISCOUNT.maxMerchants - claimedCount,
  );

  return {
    trialEligible: !hasPriorPaidSubscription,
    foundingEligible:
      !hasPriorPaidSubscription && claimedCount < FOUNDING_DISCOUNT.maxMerchants,
    hasPriorPaidSubscription,
    remainingFoundingSpots,
  };
}

/**
 * Records a shop's first confirmed paid subscription activation inside a transaction,
 * enforcing the 1st-purchase-only trial & Founding discount rule and a race-safe
 * 50-shop cap on the Founding discount via a transaction-level PostgreSQL advisory lock.
 *
 * Must only be invoked when a paid subscription is confirmed/ACTIVE (webhook or sync),
 * never when creating a confirmationUrl or viewing /app/plans.
 */
export async function recordFirstPaidActivationTx(
  tx: Prisma.TransactionClient,
  params: {
    shopDomain: string;
    planKey: Exclude<PlanKey, "free">;
    interval?: BillingInterval | null;
    isTest?: boolean;
    now?: Date;
  },
): Promise<FirstPaidActivationResult> {
  const testMode = params.isTest ?? isBillingTestMode();
  const now = params.now ?? new Date();

  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${FOUNDING_GRANT_ADVISORY_LOCK_KEY})`;

  const existing = await tx.shopBillingHistory.findUnique({
    where: { shopDomain: params.shopDomain },
  });

  if (existing && (testMode || !existing.isTest)) {
    return {
      recorded: false,
      trialGranted: false,
      foundingDiscountGranted: false,
    };
  }

  const claimedCount = await tx.shopBillingHistory.count({
    where: buildFoundingClaimedWhere(testMode),
  });
  const foundingDiscountGranted = claimedCount < FOUNDING_DISCOUNT.maxMerchants;

  const data = {
    firstTrialStartedAt: now,
    foundingDiscountGrantedAt: foundingDiscountGranted ? now : null,
    firstPaidPlanKey: params.planKey,
    interval: params.interval ?? null,
    isTest: testMode,
  };

  if (existing) {
    await tx.shopBillingHistory.update({
      where: { shopDomain: params.shopDomain },
      data,
    });
  } else {
    await tx.shopBillingHistory.create({
      data: {
        shopDomain: params.shopDomain,
        ...data,
      },
    });
  }

  return {
    recorded: true,
    trialGranted: true,
    foundingDiscountGranted,
  };
}
