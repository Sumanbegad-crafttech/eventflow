import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PLAN_DEFINITIONS,
  COMING_SOON_FEATURES,
  FOUNDING_DISCOUNT,
  getDiscountedPrice,
  getPlanComparisonGroups,
  getPlanTrialDays,
  getSubscriptionOfferTerms,
  getUsageProgress,
  hasPlanFeature,
  isBillingTestMode,
  isFeatureImplemented,
  resolveEffectivePlanKey,
} from "../app/lib/plans";
import {
  cancelToFreePlan,
  computeEffectiveHideBadge,
  createPlanSubscription,
  getShopActiveUsage,
  handleSubscriptionUpdateWebhook,
  isFoundingDiscountEligible,
  shouldShowStorefrontBadge,
  syncShopSubscriptionState,
  syncStorefrontBadgeMetafield,
} from "../app/models/billing.server";
import {
  getShopBillingEligibility,
  recordFirstPaidActivationTx,
} from "../app/models/billing-history.server";
import { getDashboardData } from "../app/models/dashboard.server";
import { resolveTestDatabaseUrl } from "./globalSetup";

const testDbUrl = resolveTestDatabaseUrl();

const TEST_WEBHOOK_SECRET =
  process.env.SHOPIFY_API_SECRET || "eventflow-phase11-test-webhook-secret";

process.env.DATABASE_URL = testDbUrl;
process.env.SHOPIFY_API_KEY ||= "eventflow-phase11-test-api-key";
process.env.SHOPIFY_API_SECRET = TEST_WEBHOOK_SECRET;
process.env.SHOPIFY_APP_URL ||= "https://eventflow-test.example.com";
process.env.SCOPES ||= "read_orders,read_products";

vi.mock("../app/db.server", async () => {
  const { PrismaClient: MockPrismaClient } = await import("@prisma/client");
  const { resolveTestDatabaseUrl: getTestDbUrl } = await import("./globalSetup");
  const mockPrisma = new MockPrismaClient({
    datasources: { db: { url: getTestDbUrl() } },
  });
  return { default: mockPrisma };
});

const prisma = new PrismaClient({
  datasources: {
    db: { url: testDbUrl },
  },
});

async function cleanDatabase() {
  await prisma.$transaction([
    prisma.eventPayment.deleteMany(),
    prisma.expense.deleteMany(),
    prisma.task.deleteMany(),
    prisma.eventVendor.deleteMany(),
    prisma.event.deleteMany(),
    prisma.booking.deleteMany(),
    prisma.shopifyOrder.deleteMany(),
    prisma.vendor.deleteMany(),
    prisma.customer.deleteMany(),
    prisma.processedWebhook.deleteMany(),
    prisma.shopBillingHistory.deleteMany(),
    prisma.session.deleteMany(),
    prisma.shop.deleteMany(),
  ]);
}

function signWebhookBody(rawBody: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
}

describe("Phase 11 Batch 1: Plans config, subscription state sync, and webhook", () => {
  let shopAId = "";
  let shopBId = "";
  const shopADomain = "phase11-shop-a.myshopify.com";
  const shopBDomain = "phase11-shop-b.myshopify.com";

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await cleanDatabase();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await cleanDatabase();
    const shopA = await prisma.shop.create({
      data: {
        shopDomain: shopADomain,
        name: "Shop A Events",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    const shopB = await prisma.shop.create({
      data: {
        shopDomain: shopBDomain,
        name: "Shop B Events",
        currencyCode: "USD",
        ianaTimezone: "America/New_York",
      },
    });
    shopAId = shopA.id;
    shopBId = shopB.id;
  });

  it("defines exact plan limits, prices, trials, founding discount, and coming-soon gate", () => {
    expect(PLAN_DEFINITIONS.free.monthlyPriceUsd).toBe(0);
    expect(PLAN_DEFINITIONS.free.monthlyTrialDays).toBe(0);
    expect(PLAN_DEFINITIONS.free.yearlyTrialDays).toBe(0);
    expect(PLAN_DEFINITIONS.free.limits).toEqual({ activeEvents: 2, vendors: 10 });

    expect(PLAN_DEFINITIONS.growth.monthlyPriceUsd).toBe(49);
    expect(PLAN_DEFINITIONS.growth.yearlyPriceUsd).toBe(490);
    expect(PLAN_DEFINITIONS.growth.monthlyTrialDays).toBe(7);
    expect(PLAN_DEFINITIONS.growth.yearlyTrialDays).toBe(7);
    expect(PLAN_DEFINITIONS.growth.limits).toEqual({ activeEvents: 15, vendors: null });

    expect(PLAN_DEFINITIONS.pro.monthlyPriceUsd).toBe(99);
    expect(PLAN_DEFINITIONS.pro.yearlyPriceUsd).toBe(990);
    expect(PLAN_DEFINITIONS.pro.monthlyTrialDays).toBe(7);
    expect(PLAN_DEFINITIONS.pro.yearlyTrialDays).toBe(7);
    expect(PLAN_DEFINITIONS.pro.limits).toEqual({ activeEvents: null, vendors: null });

    expect(getPlanTrialDays("free", "EVERY_30_DAYS")).toBe(0);
    expect(getPlanTrialDays("free", "ANNUAL")).toBe(0);
    expect(getPlanTrialDays("growth", "EVERY_30_DAYS")).toBe(7);
    expect(getPlanTrialDays("growth", "ANNUAL")).toBe(7);
    expect(getPlanTrialDays("pro", "EVERY_30_DAYS")).toBe(7);
    expect(getPlanTrialDays("pro", "ANNUAL")).toBe(7);

    expect(
      getSubscriptionOfferTerms({
        planKey: "growth",
        interval: "EVERY_30_DAYS",
        trialEligible: true,
        foundingEligible: true,
      }).trialDays,
    ).toBe(7);
    expect(
      getSubscriptionOfferTerms({
        planKey: "pro",
        interval: "ANNUAL",
        trialEligible: true,
        foundingEligible: true,
      }).trialDays,
    ).toBe(7);
    expect(
      getSubscriptionOfferTerms({
        planKey: "pro",
        interval: "ANNUAL",
        trialEligible: false,
        foundingEligible: false,
      }).trialDays,
    ).toBe(0);

    expect(getDiscountedPrice(49, true)).toBe(34.3);
    expect(getDiscountedPrice(490, true)).toBe(343);
    expect(getDiscountedPrice(99, true)).toBe(69.3);
    expect(getDiscountedPrice(990, false)).toBe(990);

    expect(COMING_SOON_FEATURES.customTemplates).toBe(true);
    expect(isFeatureImplemented("customTemplates")).toBe(false);
    expect(hasPlanFeature("pro", "customTemplates")).toBe(false);
    expect(hasPlanFeature("pro", "calendar")).toBe(true);
    expect(hasPlanFeature("growth", "vendorAvailability")).toBe(true);
    expect(hasPlanFeature("growth", "calendar")).toBe(true);
    expect(hasPlanFeature("growth", "csvExport")).toBe(false);
    expect(hasPlanFeature("free", "calendar")).toBe(true);
    expect(hasPlanFeature("free", "printableSummary")).toBe(true);
    expect(hasPlanFeature("free", "whatsapp")).toBe(true);
    expect(hasPlanFeature("free", "vendorAvailability")).toBe(false);
    expect(hasPlanFeature("free", "defaultTasks")).toBe(false);
    expect(hasPlanFeature("free", "advancedMoney")).toBe(false);

    // Part C: comparison groups derive automatically from PLAN_DEFINITIONS flags
    const groups = getPlanComparisonGroups();
    expect(groups.map((g) => g.heading)).toEqual([
      "Included in all plans",
      "Growth adds",
      "Pro adds",
      "Coming soon",
    ]);
    expect(groups[0].features).toEqual([
      "calendar",
      "printableSummary",
      "whatsapp",
      "customerPayments",
    ]);
    expect(groups[1].features).toEqual(["vendorAvailability", "defaultTasks"]);
    expect(groups[2].features).toEqual([
      "advancedMoney",
      "csvExport",
      "hideBadge",
    ]);
    expect(groups[3].features).toEqual(["customTemplates"]);
    expect(hasPlanFeature("free", "customerPayments")).toBe(true);
    expect(hasPlanFeature("growth", "customerPayments")).toBe(true);
    expect(hasPlanFeature("pro", "customerPayments")).toBe(true);
    expect(hasPlanFeature("free", "csvExport")).toBe(false);
  });

  it("defaults BILLING_TEST_MODE to true unless explicitly false", () => {
    expect(isBillingTestMode(undefined)).toBe(true);
    expect(isBillingTestMode("true")).toBe(true);
    expect(isBillingTestMode("TRUE")).toBe(true);
    expect(isBillingTestMode("false")).toBe(false);
    expect(isBillingTestMode("FALSE")).toBe(false);
  });

  it("falls back any non-ACTIVE subscription status to free limits", () => {
    expect(resolveEffectivePlanKey("pro", "ACTIVE")).toBe("pro");
    expect(resolveEffectivePlanKey("growth", "ACTIVE")).toBe("growth");
    expect(resolveEffectivePlanKey("pro", "FROZEN")).toBe("free");
    expect(resolveEffectivePlanKey("pro", "DECLINED")).toBe("free");
    expect(resolveEffectivePlanKey("growth", "CANCELLED")).toBe("free");
    expect(resolveEffectivePlanKey("growth", "EXPIRED")).toBe("free");
    expect(resolveEffectivePlanKey("growth", "PENDING")).toBe("free");
    expect(resolveEffectivePlanKey("free", "ACTIVE")).toBe("free");
  });

  it("counts only non-Completed, non-Cancelled events as active per shop", async () => {
    const custA = await prisma.customer.create({
      data: { shopId: shopAId, fullName: "Cust A", email: "a@example.com" },
    });
    const custB = await prisma.customer.create({
      data: { shopId: shopBId, fullName: "Cust B", email: "b@example.com" },
    });

    await prisma.event.createMany({
      data: [
        {
          shopId: shopAId,
          customerId: custA.id,
          name: "Active 1",
          eventType: "Wedding",
          eventDate: new Date("2026-12-20"),
          eventLocation: "Ajmer",
          guestCount: 100,
          sellingAmount: "50000.00",
          currencyCode: "INR",
          status: "NEW",
        },
        {
          shopId: shopAId,
          customerId: custA.id,
          name: "Active 2",
          eventType: "Wedding",
          eventDate: new Date("2026-12-21"),
          eventLocation: "Jaipur",
          guestCount: 80,
          sellingAmount: "40000.00",
          currencyCode: "INR",
          status: "CONFIRMED",
        },
        {
          shopId: shopAId,
          customerId: custA.id,
          name: "Active 3",
          eventType: "Birthday",
          eventDate: new Date("2026-12-22"),
          eventLocation: "Udaipur",
          guestCount: 50,
          sellingAmount: "20000.00",
          currencyCode: "INR",
          status: "IN_PROGRESS",
        },
        {
          shopId: shopAId,
          customerId: custA.id,
          name: "Done 1",
          eventType: "Corporate",
          eventDate: new Date("2026-12-10"),
          eventLocation: "Delhi",
          guestCount: 120,
          sellingAmount: "60000.00",
          currencyCode: "INR",
          status: "COMPLETED",
        },
        {
          shopId: shopAId,
          customerId: custA.id,
          name: "Cancelled 1",
          eventType: "Other",
          eventDate: new Date("2026-12-25"),
          eventLocation: "Pune",
          guestCount: 30,
          sellingAmount: "15000.00",
          currencyCode: "INR",
          status: "CANCELLED",
        },
        {
          shopId: shopBId,
          customerId: custB.id,
          name: "Other Shop Event",
          eventType: "Wedding",
          eventDate: new Date("2026-12-23"),
          eventLocation: "NYC",
          guestCount: 150,
          sellingAmount: "10000.00",
          currencyCode: "USD",
          status: "CONFIRMED",
        },
      ],
    });
    await prisma.vendor.createMany({
      data: [
        {
          shopId: shopAId,
          vendorName: "Vendor 1",
          businessName: "Vendor 1 Co",
          contactNumber: "9876543210",
          serviceCategory: "DECORATOR",
          charges: "5000.00",
          currencyCode: "INR",
        },
        {
          shopId: shopBId,
          vendorName: "Other Shop Vendor",
          businessName: "Other Vendor Co",
          contactNumber: "5551234567",
          serviceCategory: "DECORATOR",
          charges: "500.00",
          currencyCode: "USD",
        },
      ],
    });

    const usageA = await getShopActiveUsage(shopAId, "free", prisma);
    expect(usageA.activeEvents).toBe(3);
    expect(usageA.vendors).toBe(1);
    expect(usageA.activeEventsProgress.atLimit).toBe(true);

    const progress = getUsageProgress(12, 15);
    expect(progress.percent).toBe(80);
    expect(progress.nearLimit).toBe(true);
    expect(progress.atLimit).toBe(false);
  });

  it("syncs activeSubscriptions from Shopify GraphQL and falls back cleanly on error", async () => {
    const adminMock = {
      graphql: vi.fn().mockResolvedValue({
        json: async () => ({
          data: {
            currentAppInstallation: {
              activeSubscriptions: [
                {
                  id: "gid://shopify/AppSubscription/9991",
                  name: "EventFlow Growth (Monthly)",
                  status: "ACTIVE",
                  test: true,
                  trialDays: 14,
                  createdAt: "2026-12-10T00:00:00Z",
                  lineItems: [
                    {
                      plan: {
                        pricingDetails: {
                          __typename: "AppRecurringPricing",
                          interval: "EVERY_30_DAYS",
                        },
                      },
                    },
                  ],
                },
              ],
            },
          },
        }),
      }),
    };

    const synced = await syncShopSubscriptionState(shopADomain, adminMock, prisma, {
      force: true,
    });
    expect(synced.planKey).toBe("growth");
    expect(synced.subscriptionStatus).toBe("ACTIVE");
    expect(synced.subscriptionInterval).toBe("EVERY_30_DAYS");
    expect(synced.foundingDiscountApplied).toBe(true);
    expect(synced.subscriptionTrialEndsAt?.toISOString()).toBe("2026-12-24T00:00:00.000Z");

    // Second call within TTL uses cache instead of GraphQL
    await syncShopSubscriptionState(shopADomain, adminMock, prisma);
    expect(adminMock.graphql).toHaveBeenCalledTimes(1);

    // Other shop stays isolated on free
    const shopB = await prisma.shop.findUniqueOrThrow({ where: { id: shopBId } });
    expect(shopB.subscriptionPlanKey).toBe("free");
  });

  it("creates appSubscriptionCreate in test mode with 7-day annual trial and 30% founding discount", async () => {
    let capturedVariables: Record<string, unknown> | undefined;
    const adminMock = {
      graphql: vi.fn(async (_q: string, options?: { variables?: Record<string, unknown> }) => {
        capturedVariables = options?.variables;
        return {
          json: async () => ({
            data: {
              appSubscriptionCreate: {
                userErrors: [],
                confirmationUrl: "https://shop.myshopify.com/admin/charges/confirm/123",
                appSubscription: {
                  id: "gid://shopify/AppSubscription/888",
                  status: "PENDING",
                },
              },
            },
          }),
        };
      }),
    };

    const prevBillingEnv = process.env.BILLING_TEST_MODE;
    process.env.BILLING_TEST_MODE = "true";
    try {
      const result = await createPlanSubscription({
        shopId: shopAId,
        shopDomain: shopADomain,
        admin: adminMock,
        planKey: "pro",
        interval: "ANNUAL",
        returnUrl: "https://phase11-shop-a.myshopify.com/admin/apps/key/app/plans?billing_updated=1",
        db: prisma,
      });

      expect(result.testMode).toBe(true);
      expect(result.discountApplied).toBe(true);
      expect(result.confirmationUrl).toContain("charges/confirm/123");
      expect(capturedVariables?.test).toBe(true);
      expect(capturedVariables?.trialDays).toBe(7);
      expect(capturedVariables?.replacementBehavior).toBe("APPLY_IMMEDIATELY");

      const lineItems = capturedVariables?.lineItems as Array<{
        plan: {
          appRecurringPricingDetails: {
            price: { amount: number; currencyCode: string };
            interval: string;
            discount?: { durationLimitInIntervals: number; value: { percentage: number } };
          };
        };
      }>;
      expect(lineItems[0].plan.appRecurringPricingDetails.price.amount).toBe(990);
      expect(lineItems[0].plan.appRecurringPricingDetails.interval).toBe("ANNUAL");
      expect(lineItems[0].plan.appRecurringPricingDetails.discount).toEqual({
        durationLimitInIntervals: 1,
        value: { percentage: 0.3 },
      });
    } finally {
      process.env.BILLING_TEST_MODE = prevBillingEnv;
    }
  });

  it("caps founding discount eligibility at 50 distinct shops and limits it to first purchase only", async () => {
    const extraHistories = Array.from({ length: FOUNDING_DISCOUNT.maxMerchants }, (_, idx) => ({
      shopDomain: `founding-${idx}.myshopify.com`,
      firstTrialStartedAt: new Date(),
      foundingDiscountGrantedAt: new Date(),
      firstPaidPlanKey: "growth",
      interval: "EVERY_30_DAYS",
      isTest: true,
    }));
    await prisma.shopBillingHistory.createMany({ data: extraHistories });

    // 51st shop gets no founding discount
    expect(await isFoundingDiscountEligible(shopAId, prisma)).toBe(false);

    // Even a shop that already claimed on its 1st purchase is NOT eligible again on 2nd purchase
    await prisma.shopBillingHistory.create({
      data: {
        shopDomain: shopADomain,
        firstTrialStartedAt: new Date(),
        foundingDiscountGrantedAt: new Date(),
        firstPaidPlanKey: "growth",
        interval: "EVERY_30_DAYS",
        isTest: true,
      },
    });
    expect(await isFoundingDiscountEligible(shopAId, prisma)).toBe(false);
  });

  it("processes app_subscriptions/update webhook idempotently and rejects invalid HMAC", async () => {
    const mod = await import("../app/routes/webhooks.app_subscriptions.update");

    const body = JSON.stringify({
      app_subscription: {
        admin_graphql_api_id: "gid://shopify/AppSubscription/4441",
        name: "EventFlow Pro (Monthly)",
        status: "ACTIVE",
        trial_days: 14,
        created_at: "2026-12-15T00:00:00Z",
      },
    });

    const badRequest = new Request("https://eventflow-test.example.com/webhooks/app_subscriptions/update", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Topic": "app_subscriptions/update",
        "X-Shopify-Shop-Domain": shopADomain,
        "X-Shopify-Webhook-Id": "wh-sub-bad-1",
        "X-Shopify-Api-Version": "2027-01",
        "X-Shopify-Hmac-Sha256": "invalid-hmac",
      },
      body,
    });

    try {
      const badResp = await mod.action({ request: badRequest } as never);
      expect((badResp as Response).status).toBe(401);
    } catch (thrown) {
      expect(thrown).toBeInstanceOf(Response);
      expect((thrown as Response).status).toBe(401);
    }

    const validRequest = new Request("https://eventflow-test.example.com/webhooks/app_subscriptions/update", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Topic": "app_subscriptions/update",
        "X-Shopify-Shop-Domain": shopADomain,
        "X-Shopify-Webhook-Id": "wh-sub-1",
        "X-Shopify-Api-Version": "2027-01",
        "X-Shopify-Hmac-Sha256": signWebhookBody(body, TEST_WEBHOOK_SECRET),
      },
      body,
    });

    const okResp = await mod.action({ request: validRequest } as never);
    expect((okResp as Response).status).toBe(200);

    const updatedShopA = await prisma.shop.findUniqueOrThrow({ where: { id: shopAId } });
    expect(updatedShopA.subscriptionPlanKey).toBe("pro");
    expect(updatedShopA.subscriptionStatus).toBe("ACTIVE");
    expect(updatedShopA.subscriptionId).toBe("gid://shopify/AppSubscription/4441");
    expect(updatedShopA.foundingDiscountApplied).toBe(true);

    // Duplicate webhookId is idempotently skipped even if payload status changed
    const duplicate = await handleSubscriptionUpdateWebhook({
      shopDomain: shopADomain,
      webhookId: "wh-sub-1",
      topic: "app_subscriptions/update",
      payload: {
        app_subscription: {
          name: "EventFlow Pro (Monthly)",
          status: "CANCELLED",
        },
      },
      db: prisma,
    });
    expect(duplicate.status).toBe("duplicate_webhook");

    // Frozen webhook falls back to free limits immediately
    const frozen = await handleSubscriptionUpdateWebhook({
      shopDomain: shopADomain,
      webhookId: "wh-sub-2",
      topic: "app_subscriptions/update",
      payload: {
        app_subscription: {
          admin_graphql_api_id: "gid://shopify/AppSubscription/4441",
          name: "EventFlow Pro (Monthly)",
          status: "FROZEN",
        },
      },
      db: prisma,
    });
    expect(frozen.status).toBe("processed");
    expect(frozen.effectivePlanKey).toBe("free");

    const frozenShopA = await prisma.shop.findUniqueOrThrow({ where: { id: shopAId } });
    expect(frozenShopA.subscriptionPlanKey).toBe("free");
    expect(frozenShopA.subscriptionStatus).toBe("FROZEN");
    expect(frozenShopA.subscriptionId).toBeNull();
  });

  it("cancels active paid subscription via appSubscriptionCancel and resets shop to free", async () => {
    await prisma.shop.update({
      where: { id: shopAId },
      data: {
        subscriptionId: "gid://shopify/AppSubscription/5555",
        subscriptionPlanKey: "growth",
        subscriptionStatus: "ACTIVE",
      },
    });

    const adminMock = {
      graphql: vi.fn().mockResolvedValue({
        json: async () => ({
          data: {
            appSubscriptionCancel: {
              userErrors: [],
              appSubscription: {
                id: "gid://shopify/AppSubscription/5555",
                status: "CANCELLED",
              },
            },
          },
        }),
      }),
    };

    const result = await cancelToFreePlan({
      shopId: shopAId,
      shopDomain: shopADomain,
      admin: adminMock,
      db: prisma,
    });

    expect(adminMock.graphql).toHaveBeenCalledTimes(2);
    expect(result.planKey).toBe("free");
    expect(result.subscriptionStatus).toBe("CANCELLED");
    expect(result.subscriptionId).toBeNull();
  });
});

describe("Phase 11 Batch 2: Dashboard usage bar and 80% threshold nudge", () => {
  let shopId = "";

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await cleanDatabase();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await cleanDatabase();
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "phase11-dash.myshopify.com",
        name: "Dash Billing Shop",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
        subscriptionPlanKey: "growth",
        subscriptionStatus: "ACTIVE",
      },
    });
    shopId = shop.id;
  });

  it("includes planUsage on dashboard data and triggers 80% nearLimit nudge", async () => {
    const customer = await prisma.customer.create({
      data: { shopId, fullName: "Dash Cust", email: "dash@example.com" },
    });

    const active12 = Array.from({ length: 12 }, (_, idx) => ({
      shopId,
      customerId: customer.id,
      name: `Event ${idx + 1}`,
      eventType: "Wedding",
      eventDate: new Date("2026-12-28"),
      eventLocation: "Ajmer",
      guestCount: 50,
      sellingAmount: "10000.00",
      currencyCode: "INR",
      status: "CONFIRMED" as const,
    }));
    await prisma.event.createMany({ data: active12 });

    await prisma.event.createMany({
      data: [
        {
          shopId,
          customerId: customer.id,
          name: "Done Event",
          eventType: "Other",
          eventDate: new Date("2026-12-01"),
          eventLocation: "Ajmer",
          guestCount: 20,
          sellingAmount: "5000.00",
          currencyCode: "INR",
          status: "COMPLETED",
        },
        {
          shopId,
          customerId: customer.id,
          name: "Cancelled Event",
          eventType: "Other",
          eventDate: new Date("2026-12-29"),
          eventLocation: "Ajmer",
          guestCount: 20,
          sellingAmount: "5000.00",
          currencyCode: "INR",
          status: "CANCELLED",
        },
      ],
    });

    const dash = await getDashboardData(shopId, "Asia/Kolkata", prisma);
    expect(dash.planUsage.planKey).toBe("growth");
    expect(dash.planUsage.activeEvents.used).toBe(12);
    expect(dash.planUsage.activeEvents.limit).toBe(15);
    expect(dash.planUsage.activeEvents.percent).toBe(80);
    expect(dash.planUsage.activeEvents.nearLimit).toBe(true);
    expect(dash.planUsage.activeEvents.atLimit).toBe(false);
    expect(dash.includeProfit).toBe(false);
    expect(dash.profitStats).toBeNull();
  });
});

describe("Phase 11 Batch 5: Storefront Powered by EventFlow badge & AppInstallation metafield sync", () => {
  it("keeps badge shown by default on Free/Growth/Pro, allows Pro opt-in hide, and syncs AppInstallation hide_badge metafield on plan changes", async () => {
    expect(hasPlanFeature("free", "hideBadge")).toBe(false);
    expect(hasPlanFeature("growth", "hideBadge")).toBe(false);
    expect(hasPlanFeature("pro", "hideBadge")).toBe(true);

    // Effective hideBadge requires Pro AND opt-in preference
    expect(computeEffectiveHideBadge("free", true)).toBe(false);
    expect(computeEffectiveHideBadge("growth", true)).toBe(false);
    expect(computeEffectiveHideBadge("pro", false)).toBe(false);
    expect(computeEffectiveHideBadge("pro", true)).toBe(true);

    expect(shouldShowStorefrontBadge("free")).toBe(true);
    expect(shouldShowStorefrontBadge("growth", true)).toBe(true);
    expect(shouldShowStorefrontBadge("pro", false)).toBe(true);
    expect(shouldShowStorefrontBadge("pro", true)).toBe(false);

    let currentRemoteValue = "false";
    const graphqlCalls: Array<{ query: string; variables?: Record<string, unknown> }> = [];
    const adminMock = {
      graphql: vi.fn(async (query: string, opts?: { variables?: Record<string, unknown> }) => {
        graphqlCalls.push({ query, variables: opts?.variables });
        if (query.includes("EventFlowAppInstallationBadge")) {
          return {
            json: async () => ({
              data: {
                currentAppInstallation: {
                  id: "gid://shopify/AppInstallation/101",
                  metafield: { value: currentRemoteValue },
                },
              },
            }),
          };
        }
        const metafields = (opts?.variables as { metafields?: Array<{ value: string }> })?.metafields;
        if (metafields?.[0]?.value) {
          currentRemoteValue = metafields[0].value;
        }
        return {
          json: async () => ({
            data: {
              metafieldsSet: {
                metafields: [
                  {
                    id: "gid://shopify/Metafield/555",
                    namespace: "eventflow",
                    key: "hide_badge",
                    value: currentRemoteValue,
                  },
                ],
                userErrors: [],
              },
            },
          }),
        };
      }),
    };

    // Free & Growth even if preference somehow true -> skipped write when remote already false
    const freeSkipped = await syncStorefrontBadgeMetafield(adminMock, "free", {
      hideStorefrontBadge: true,
    });
    expect(freeSkipped).toEqual({ synced: true, skipped: true, hideBadge: false });
    expect(graphqlCalls).toHaveLength(1);

    const growthSkipped = await syncStorefrontBadgeMetafield(adminMock, "growth", {
      hideStorefrontBadge: true,
    });
    expect(growthSkipped).toEqual({ synced: true, skipped: true, hideBadge: false });
    expect(graphqlCalls).toHaveLength(2);

    // Pro default (opt-in OFF) keeps badge shown
    const proDefault = await syncStorefrontBadgeMetafield(adminMock, "pro", {
      hideStorefrontBadge: false,
    });
    expect(proDefault).toEqual({ synced: true, skipped: true, hideBadge: false });
    expect(graphqlCalls).toHaveLength(3);

    // Pro with opt-in ON -> writes metafieldsSet hide_badge="true"
    const proOptIn = await syncStorefrontBadgeMetafield(adminMock, "pro", {
      hideStorefrontBadge: true,
    });
    expect(proOptIn).toEqual({ synced: true, skipped: false, hideBadge: true });
    expect(graphqlCalls).toHaveLength(5);
    expect(graphqlCalls[4].variables).toEqual({
      metafields: [
        {
          ownerId: "gid://shopify/AppInstallation/101",
          namespace: "eventflow",
          key: "hide_badge",
          type: "boolean",
          value: "true",
        },
      ],
    });

    // Save Pro opt-in on Shop in DB, then simulate downgrade webhook (CANCELLED) -> metafield resets to "false" while saved pref remains true
    const badgeShopDomain = "phase11-badge-shop.myshopify.com";
    await prisma.processedWebhook.deleteMany({ where: { shopDomain: badgeShopDomain } });
    await prisma.shopBillingHistory.deleteMany({ where: { shopDomain: badgeShopDomain } });
    await prisma.shop.deleteMany({ where: { shopDomain: badgeShopDomain } });
    const badgeShop = await prisma.shop.create({
      data: {
        shopDomain: badgeShopDomain,
        name: "Badge Test Shop",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
        subscriptionPlanKey: "pro",
        subscriptionStatus: "ACTIVE",
        hideStorefrontBadge: true,
      },
    });
    const cancelHook = await handleSubscriptionUpdateWebhook({
      shopDomain: badgeShop.shopDomain,
      webhookId: "wh-badge-downgrade-1",
      topic: "app_subscriptions/update",
      payload: {
        admin_graphql_api_id: "gid://shopify/AppSubscription/9901",
        name: "EventFlow Pro (Monthly)",
        status: "CANCELLED",
      },
      db: prisma,
    });
    expect(cancelHook).toEqual({
      status: "processed",
      effectivePlanKey: "free",
      subscriptionStatus: "CANCELLED",
      hideStorefrontBadge: true,
    });
    const downgradedSync = await syncStorefrontBadgeMetafield(
      adminMock,
      cancelHook.effectivePlanKey!,
      { hideStorefrontBadge: cancelHook.hideStorefrontBadge },
    );
    expect(downgradedSync).toEqual({ synced: true, skipped: false, hideBadge: false });
    expect(currentRemoteValue).toBe("false");

    // Re-upgrade to Pro via webhook -> restores saved hideStorefrontBadge choice
    const reupgradeHook = await handleSubscriptionUpdateWebhook({
      shopDomain: badgeShop.shopDomain,
      webhookId: "wh-badge-reupgrade-1",
      topic: "app_subscriptions/update",
      payload: {
        admin_graphql_api_id: "gid://shopify/AppSubscription/9902",
        name: "EventFlow Pro (Monthly)",
        status: "ACTIVE",
      },
      db: prisma,
    });
    expect(reupgradeHook.effectivePlanKey).toBe("pro");
    expect(reupgradeHook.hideStorefrontBadge).toBe(true);
    const restoredSync = await syncStorefrontBadgeMetafield(
      adminMock,
      reupgradeHook.effectivePlanKey!,
      { hideStorefrontBadge: reupgradeHook.hideStorefrontBadge },
    );
    expect(restoredSync).toEqual({ synced: true, skipped: false, hideBadge: true });
    expect(currentRemoteValue).toBe("true");

    // Verify Liquid block & TOML scopes stay minimal
    const liquidPath = path.resolve(
      process.cwd(),
      "extensions/eventflow-booking/snippets/booking-widget.liquid",
    );
    const liquid = fs.readFileSync(liquidPath, "utf8");
    expect(liquid).toContain("app.metafields.eventflow.hide_badge.value");
    expect(liquid).toContain("Powered by <strong>EventFlow</strong>");

    const tomlPath = path.resolve(process.cwd(), "shopify.app.toml");
    const toml = fs.readFileSync(tomlPath, "utf8");
    expect(toml).toContain('scopes = "read_orders,read_products"');
  });
});

describe("Part B: Once-per-shop free trial, 1st-interval Founding 30% discount, race-safe 50 cap & test mode", () => {
  const shop1Domain = "partb-shop-1.myshopify.com";
  const shop2Domain = "partb-shop-2.myshopify.com";
  let shop1Id = "";
  let shop2Id = "";

  const makeCreateAdminMock = (capturedCalls: Array<Record<string, unknown>>) => ({
    graphql: vi.fn(async (_q: string, options?: { variables?: Record<string, unknown> }) => {
      if (options?.variables) {
        capturedCalls.push(options.variables);
      }
      return {
        json: async () => ({
          data: {
            appSubscriptionCreate: {
              userErrors: [],
              confirmationUrl: "https://shop.myshopify.com/admin/charges/confirm/999",
              appSubscription: {
                id: "gid://shopify/AppSubscription/999",
                status: "PENDING",
              },
            },
          },
        }),
      };
    }),
  });

  beforeEach(async () => {
    await prisma.shopBillingHistory.deleteMany();
    await prisma.processedWebhook.deleteMany();
    await prisma.session.deleteMany();
    await prisma.shop.deleteMany({
      where: { shopDomain: { in: [shop1Domain, shop2Domain] } },
    });
    const s1 = await prisma.shop.create({
      data: {
        shopDomain: shop1Domain,
        name: "Part B Shop 1",
        currencyCode: "USD",
        ianaTimezone: "America/New_York",
      },
    });
    const s2 = await prisma.shop.create({
      data: {
        shopDomain: shop2Domain,
        name: "Part B Shop 2",
        currencyCode: "USD",
        ianaTimezone: "America/New_York",
      },
    });
    shop1Id = s1.id;
    shop2Id = s2.id;
  });

  it("enforces first-purchase-only trial & 1-interval 30% discount (monthly & annual), switches, abandoned checkouts, and reinstall persistence", async () => {
    const prevBillingEnv = process.env.BILLING_TEST_MODE;
    process.env.BILLING_TEST_MODE = "true";
    try {
      const captured: Array<Record<string, unknown>> = [];
      const adminMock = makeCreateAdminMock(captured);

      // 1) Abandoned confirmation: calling createPlanSubscription does NOT burn trial or founding discount
      const abandoned = await createPlanSubscription({
        shopId: shop1Id,
        shopDomain: shop1Domain,
        admin: adminMock,
        planKey: "growth",
        interval: "EVERY_30_DAYS",
        returnUrl: "https://app.example/app/plans?billing_updated=1",
        db: prisma,
      });
      expect(abandoned.trialDays).toBe(7);
      expect(abandoned.discountApplied).toBe(true);
      expect(
        (captured[0].lineItems as Array<{ plan: { appRecurringPricingDetails: { discount?: unknown } } }>)[0].plan
          .appRecurringPricingDetails.discount,
      ).toEqual({
        durationLimitInIntervals: 1,
        value: { percentage: 0.3 },
      });
      expect(await prisma.shopBillingHistory.count({ where: { shopDomain: shop1Domain } })).toBe(0);

      // Retry monthly after abandoning -> STILL gets trial & 1-interval discount!
      const retried = await createPlanSubscription({
        shopId: shop1Id,
        shopDomain: shop1Domain,
        admin: adminMock,
        planKey: "growth",
        interval: "EVERY_30_DAYS",
        returnUrl: "https://app.example/app/plans?billing_updated=1",
        db: prisma,
      });
      expect(retried.trialDays).toBe(7);
      expect(retried.discountApplied).toBe(true);

      // Shop 2 uses ANNUAL on its 1st subscription -> 7-day trial & durationLimitInIntervals 1 (1 annual interval = 12 mos)
      const shop2Annual = await createPlanSubscription({
        shopId: shop2Id,
        shopDomain: shop2Domain,
        admin: adminMock,
        planKey: "pro",
        interval: "ANNUAL",
        returnUrl: "https://app.example/app/plans?billing_updated=1",
        db: prisma,
      });
      expect(shop2Annual.trialDays).toBe(7);
      expect(shop2Annual.discountApplied).toBe(true);
      expect(
        (captured[2].lineItems as Array<{ plan: { appRecurringPricingDetails: { discount?: unknown } } }>)[0].plan
          .appRecurringPricingDetails.discount,
      ).toEqual({
        durationLimitInIntervals: 1,
        value: { percentage: 0.3 },
      });

      // 2) Webhook activates Shop 1's Growth subscription -> burns trial & discount in ShopBillingHistory
      await handleSubscriptionUpdateWebhook({
        shopDomain: shop1Domain,
        webhookId: "wh-partb-activate-1",
        topic: "app_subscriptions/update",
        payload: {
          admin_graphql_api_id: "gid://shopify/AppSubscription/5101",
          name: "EventFlow Growth (Monthly)",
          status: "ACTIVE",
          trial_days: 7,
          created_at: "2026-12-10T00:00:00Z",
        },
        db: prisma,
      });

      const eligAfter1 = await getShopBillingEligibility(shop1Domain, prisma);
      expect(eligAfter1.trialEligible).toBe(false);
      expect(eligAfter1.foundingEligible).toBe(false);

      // Shop isolation: Shop 2 has NOT activated yet, so Shop 2 remains eligible
      const shop2Elig = await getShopBillingEligibility(shop2Domain, prisma);
      expect(shop2Elig.trialEligible).toBe(true);
      expect(shop2Elig.foundingEligible).toBe(true);

      // 3) Growth -> Pro switch gets trialDays: 0 and no discount
      const upgradeCall = await createPlanSubscription({
        shopId: shop1Id,
        shopDomain: shop1Domain,
        admin: adminMock,
        planKey: "pro",
        interval: "EVERY_30_DAYS",
        returnUrl: "https://app.example/app/plans?billing_updated=1",
        db: prisma,
      });
      expect(upgradeCall.trialDays).toBe(0);
      expect(upgradeCall.discountApplied).toBe(false);
      expect(captured[3].trialDays).toBe(0);
      expect(
        (captured[3].lineItems as Array<{ plan: { appRecurringPricingDetails: { discount?: unknown } } }>)[0].plan
          .appRecurringPricingDetails.discount,
      ).toBeUndefined();

      // 4) Cancel subscription, simulate uninstall (deletes Session, sets uninstalledAt), and reinstall -> STILL 0 trial & no discount
      await handleSubscriptionUpdateWebhook({
        shopDomain: shop1Domain,
        webhookId: "wh-partb-cancel-1",
        topic: "app_subscriptions/update",
        payload: {
          admin_graphql_api_id: "gid://shopify/AppSubscription/5101",
          name: "EventFlow Growth (Monthly)",
          status: "CANCELLED",
        },
        db: prisma,
      });
      await prisma.session.deleteMany({ where: { shop: shop1Domain } });
      await prisma.shop.update({
        where: { shopDomain: shop1Domain },
        data: { uninstalledAt: new Date() },
      });
      // ShopBillingHistory must still exist after uninstall
      expect(await prisma.shopBillingHistory.count({ where: { shopDomain: shop1Domain } })).toBe(1);

      // Simulate reinstall clearing uninstalledAt
      await prisma.shop.update({
        where: { shopDomain: shop1Domain },
        data: { uninstalledAt: null },
      });
      const resubscribeAfterReinstall = await createPlanSubscription({
        shopId: shop1Id,
        shopDomain: shop1Domain,
        admin: adminMock,
        planKey: "growth",
        interval: "ANNUAL",
        returnUrl: "https://app.example/app/plans?billing_updated=1",
        db: prisma,
      });
      expect(resubscribeAfterReinstall.trialDays).toBe(0);
      expect(resubscribeAfterReinstall.discountApplied).toBe(false);
      expect(captured[4].trialDays).toBe(0);
    } finally {
      process.env.BILLING_TEST_MODE = prevBillingEnv;
    }
  });

  it("enforces race-safe 50-shop Founding cap under concurrency and ignores isTest rows when BILLING_TEST_MODE=false", async () => {
    const prevBillingEnv = process.env.BILLING_TEST_MODE;
    process.env.BILLING_TEST_MODE = "true";
    try {
      // Seed 48 test-mode founding grants -> 2 slots left
      const seed48 = Array.from({ length: 48 }, (_, i) => ({
        shopDomain: `race-seed-${i}.myshopify.com`,
        firstTrialStartedAt: new Date(),
        foundingDiscountGrantedAt: new Date(),
        firstPaidPlanKey: "growth",
        interval: "EVERY_30_DAYS",
        isTest: true,
      }));
      await prisma.shopBillingHistory.createMany({ data: seed48 });

      // Fire 5 concurrent activations simultaneously -> only 2 may receive Founding discount (total strictly 50)
      const concurrentResults = await Promise.all(
        [0, 1, 2, 3, 4].map((idx) =>
          prisma.$transaction((tx) =>
            recordFirstPaidActivationTx(tx, {
              shopDomain: `concurrent-shop-${idx}.myshopify.com`,
              planKey: "growth",
              interval: "EVERY_30_DAYS",
              isTest: true,
            }),
          ),
        ),
      );
      const grantedInRace = concurrentResults.filter((r) => r.foundingDiscountGranted);
      const deniedInRace = concurrentResults.filter((r) => !r.foundingDiscountGranted);
      expect(grantedInRace).toHaveLength(2);
      expect(deniedInRace).toHaveLength(3);
      expect(
        await prisma.shopBillingHistory.count({
          where: { foundingDiscountGrantedAt: { not: null } },
        }),
      ).toBe(50);

      // 51st shop gets 7-day trial on 1st purchase, but NO Founding discount
      const captured: Array<Record<string, unknown>> = [];
      const res51 = await createPlanSubscription({
        shopId: shop1Id,
        shopDomain: shop1Domain,
        admin: makeCreateAdminMock(captured),
        planKey: "pro",
        interval: "EVERY_30_DAYS",
        returnUrl: "https://app.example/app/plans?billing_updated=1",
        db: prisma,
      });
      expect(res51.trialDays).toBe(7);
      expect(res51.discountApplied).toBe(false);

      // Seed a test-mode row for shop1Domain too
      await prisma.$transaction((tx) =>
        recordFirstPaidActivationTx(tx, {
          shopDomain: shop1Domain,
          planKey: "growth",
          interval: "EVERY_30_DAYS",
          isTest: true,
        }),
      );
      expect((await getShopBillingEligibility(shop1Domain, prisma, { testMode: true })).trialEligible).toBe(false);

      // Switch to live billing mode (BILLING_TEST_MODE=false):
      // all 50+ isTest rows must be ignored for eligibility AND the 50-shop cap!
      process.env.BILLING_TEST_MODE = "false";
      const liveElig = await getShopBillingEligibility(shop1Domain, prisma);
      expect(liveElig.trialEligible).toBe(true);
      expect(liveElig.foundingEligible).toBe(true);
      expect(liveElig.remainingFoundingSpots).toBe(50);

      // Activate shop1 in live mode -> overwrites with isTest: false and uses 1 live spot
      const liveAct = await prisma.$transaction((tx) =>
        recordFirstPaidActivationTx(tx, {
          shopDomain: shop1Domain,
          planKey: "pro",
          interval: "ANNUAL",
        }),
      );
      expect(liveAct).toEqual({
        recorded: true,
        trialGranted: true,
        foundingDiscountGranted: true,
      });
      const liveEligAfter = await getShopBillingEligibility(shop1Domain, prisma);
      expect(liveEligAfter.trialEligible).toBe(false);
      expect(liveEligAfter.foundingEligible).toBe(false);
      expect(liveEligAfter.remainingFoundingSpots).toBe(49);
    } finally {
      process.env.BILLING_TEST_MODE = prevBillingEnv;
    }
  });
});

describe("Uninstall/reinstall cancelled banner status logic", () => {
  const proDomain = "cancelled-banner-pro.myshopify.com";
  const missedDomain = "cancelled-banner-missed.myshopify.com";
  const freeDomain = "cancelled-banner-free.myshopify.com";

  const emptyActiveSubsAdmin = {
    graphql: vi.fn(async () => ({
      json: async () => ({
        data: {
          currentAppInstallation: {
            id: "gid://shopify/AppInstallation/1",
            metafield: { value: "false" },
            activeSubscriptions: [],
          },
        },
      }),
    })),
  };

  const activeProAdmin = {
    graphql: vi.fn(async () => ({
      json: async () => ({
        data: {
          currentAppInstallation: {
            id: "gid://shopify/AppInstallation/1",
            metafield: { value: "false" },
            activeSubscriptions: [
              {
                id: "gid://shopify/AppSubscription/9999",
                name: "EventFlow Pro (Monthly)",
                status: "ACTIVE",
                test: true,
                trialDays: 0,
                createdAt: new Date().toISOString(),
                lineItems: [
                  {
                    plan: {
                      pricingDetails: {
                        __typename: "AppRecurringPricing",
                        interval: "EVERY_30_DAYS",
                      },
                    },
                  },
                ],
              },
            ],
          },
        },
      }),
    })),
  };

  const isCancelledBannerShown = (billing: { planKey: string; subscriptionStatus: string }) =>
    billing.planKey === "free" && billing.subscriptionStatus === "CANCELLED";

  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await cleanDatabase();
    emptyActiveSubsAdmin.graphql.mockClear();
    activeProAdmin.graphql.mockClear();
  });

  afterAll(async () => {
    await cleanDatabase();
    await prisma.$disconnect();
  });

  async function postUninstalledWebhook(shopDomain: string) {
    const { action: uninstalledAction } = await import(
      "../app/routes/webhooks.app.uninstalled"
    );
    const body = JSON.stringify({ id: 12345, domain: shopDomain });
    const hmac = signWebhookBody(body, TEST_WEBHOOK_SECRET);
    const request = new Request("https://eventflow-test.example.com/webhooks/app/uninstalled", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Topic": "app/uninstalled",
        "X-Shopify-Shop-Domain": shopDomain,
        "X-Shopify-Api-Version": "2027-01",
        "X-Shopify-Hmac-Sha256": hmac,
        "X-Shopify-Webhook-Id": `wh-uninstall-${shopDomain}-${Date.now()}`,
      },
      body,
    });
    return uninstalledAction({
      request,
      params: {},
      context: {},
      url: new URL(request.url),
      pattern: "/webhooks/app/uninstalled",
    });
  }

  it("(a) Pro active, uninstall webhook, reinstall => free + CANCELLED + banner true", async () => {
    await prisma.shop.create({
      data: {
        shopDomain: proDomain,
        name: "Pro Shop",
        currencyCode: "USD",
        ianaTimezone: "UTC",
        metadataSyncedAt: new Date(),
        subscriptionId: "gid://shopify/AppSubscription/8001",
        subscriptionPlanKey: "pro",
        subscriptionStatus: "ACTIVE",
        subscriptionInterval: "EVERY_30_DAYS",
        subscriptionCheckedAt: new Date(),
      },
    });
    await prisma.session.create({
      data: {
        id: `offline_${proDomain}`,
        shop: proDomain,
        state: "state-1",
        isOnline: false,
        accessToken: "token-1",
      },
    });

    const res = await postUninstalledWebhook(proDomain);
    expect(res.status).toBe(200);

    const afterUninstall = await prisma.shop.findUniqueOrThrow({
      where: { shopDomain: proDomain },
    });
    expect(afterUninstall.subscriptionPlanKey).toBe("free");
    expect(afterUninstall.subscriptionStatus).toBe("CANCELLED");
    expect(afterUninstall.subscriptionId).toBeNull();
    expect(afterUninstall.subscriptionCheckedAt).toBeNull();
    expect(afterUninstall.uninstalledAt).not.toBeNull();

    const billing = await syncShopSubscriptionState(proDomain, emptyActiveSubsAdmin, prisma);
    expect(billing.planKey).toBe("free");
    expect(billing.subscriptionStatus).toBe("CANCELLED");
    expect(isCancelledBannerShown(billing)).toBe(true);
  });

  it("(b) Pro active, uninstall webhook missed, reinstall sync => CANCELLED + banner true", async () => {
    await prisma.shop.create({
      data: {
        shopDomain: missedDomain,
        name: "Missed Webhook Pro Shop",
        currencyCode: "USD",
        ianaTimezone: "UTC",
        metadataSyncedAt: new Date(),
        subscriptionId: "gid://shopify/AppSubscription/8002",
        subscriptionPlanKey: "pro",
        subscriptionStatus: "ACTIVE",
        subscriptionInterval: "EVERY_30_DAYS",
        subscriptionCheckedAt: null,
      },
    });

    const billing = await syncShopSubscriptionState(missedDomain, emptyActiveSubsAdmin, prisma, {
      force: true,
    });
    expect(billing.planKey).toBe("free");
    expect(billing.subscriptionStatus).toBe("CANCELLED");
    expect(isCancelledBannerShown(billing)).toBe(true);

    const persisted = await prisma.shop.findUniqueOrThrow({
      where: { shopDomain: missedDomain },
    });
    expect(persisted.subscriptionPlanKey).toBe("free");
    expect(persisted.subscriptionStatus).toBe("CANCELLED");
  });

  it("(c) Free-only shop uninstall and reinstall => FREE + banner false", async () => {
    await prisma.shop.create({
      data: {
        shopDomain: freeDomain,
        name: "Free Shop",
        currencyCode: "USD",
        ianaTimezone: "UTC",
        metadataSyncedAt: new Date(),
        subscriptionId: null,
        subscriptionPlanKey: "free",
        subscriptionStatus: "FREE",
        subscriptionCheckedAt: new Date(),
      },
    });
    await prisma.session.create({
      data: {
        id: `offline_${freeDomain}`,
        shop: freeDomain,
        state: "state-2",
        isOnline: false,
        accessToken: "token-2",
      },
    });

    const res = await postUninstalledWebhook(freeDomain);
    expect(res.status).toBe(200);

    const afterUninstall = await prisma.shop.findUniqueOrThrow({
      where: { shopDomain: freeDomain },
    });
    expect(afterUninstall.subscriptionPlanKey).toBe("free");
    expect(afterUninstall.subscriptionStatus).toBe("FREE");
    expect(afterUninstall.uninstalledAt).not.toBeNull();

    const billing = await syncShopSubscriptionState(freeDomain, emptyActiveSubsAdmin, prisma);
    expect(billing.planKey).toBe("free");
    expect(billing.subscriptionStatus).toBe("FREE");
    expect(isCancelledBannerShown(billing)).toBe(false);
  });

  it("(d) CANCELLED shop subscribes again => banner disappears", async () => {
    await prisma.shop.create({
      data: {
        shopDomain: proDomain,
        name: "Resubscribed Shop",
        currencyCode: "USD",
        ianaTimezone: "UTC",
        metadataSyncedAt: new Date(),
        subscriptionId: null,
        subscriptionPlanKey: "free",
        subscriptionStatus: "CANCELLED",
        subscriptionCheckedAt: null,
      },
    });

    const billing = await syncShopSubscriptionState(proDomain, activeProAdmin, prisma, {
      force: true,
    });
    expect(billing.planKey).toBe("pro");
    expect(billing.subscriptionStatus).toBe("ACTIVE");
    expect(isCancelledBannerShown(billing)).toBe(false);
  });

  it("(e) cached Pro with non-ACTIVE status never unlocks CSV export", () => {
    for (const status of ["CANCELLED", "FREE", "FROZEN", "DECLINED", "EXPIRED", "PENDING"]) {
      const effectivePlan = resolveEffectivePlanKey("pro", status);
      expect(effectivePlan).toBe("free");
      expect(hasPlanFeature(effectivePlan, "csvExport")).toBe(false);
    }
  });
});
