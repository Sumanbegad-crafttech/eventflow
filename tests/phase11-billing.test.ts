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
    expect(PLAN_DEFINITIONS.free.limits).toEqual({ activeEvents: 2, vendors: 10 });

    expect(PLAN_DEFINITIONS.growth.monthlyPriceUsd).toBe(49);
    expect(PLAN_DEFINITIONS.growth.yearlyPriceUsd).toBe(490);
    expect(PLAN_DEFINITIONS.growth.trialDays).toBe(14);
    expect(PLAN_DEFINITIONS.growth.limits).toEqual({ activeEvents: 15, vendors: null });

    expect(PLAN_DEFINITIONS.pro.monthlyPriceUsd).toBe(99);
    expect(PLAN_DEFINITIONS.pro.yearlyPriceUsd).toBe(990);
    expect(PLAN_DEFINITIONS.pro.trialDays).toBe(14);
    expect(PLAN_DEFINITIONS.pro.limits).toEqual({ activeEvents: null, vendors: null });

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
    expect(hasPlanFeature("free", "customerPayments")).toBe(false);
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

  it("creates appSubscriptionCreate in test mode with 14-day trial and 30% founding discount", async () => {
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
      expect(capturedVariables?.trialDays).toBe(14);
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

  it("caps founding discount eligibility at 50 distinct shops", async () => {
    const extraShops = Array.from({ length: FOUNDING_DISCOUNT.maxMerchants }, (_, idx) => ({
      shopDomain: `founding-${idx}.myshopify.com`,
      name: `Founding ${idx}`,
      foundingDiscountApplied: true,
    }));
    await prisma.shop.createMany({ data: extraShops });

    expect(await isFoundingDiscountEligible(shopAId, prisma)).toBe(false);
    // An existing shop that already claimed remains eligible
    await prisma.shop.update({
      where: { id: shopAId },
      data: { foundingDiscountApplied: true },
    });
    expect(await isFoundingDiscountEligible(shopAId, prisma)).toBe(true);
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
    await prisma.shop.update({
      where: { id: shopAId },
      data: {
        subscriptionPlanKey: "pro",
        subscriptionStatus: "ACTIVE",
        hideStorefrontBadge: true,
      },
    });
    const cancelHook = await handleSubscriptionUpdateWebhook({
      shopDomain: shopADomain,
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
      shopDomain: shopADomain,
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
      "extensions/eventflow-booking/blocks/booking-form.liquid",
    );
    const liquid = fs.readFileSync(liquidPath, "utf8");
    expect(liquid).toContain("app.metafields.eventflow.hide_badge.value");
    expect(liquid).toContain("Powered by <strong>EventFlow</strong>");

    const tomlPath = path.resolve(process.cwd(), "shopify.app.toml");
    const toml = fs.readFileSync(tomlPath, "utf8");
    expect(toml).toContain('scopes = "read_orders,read_products"');
  });
});
