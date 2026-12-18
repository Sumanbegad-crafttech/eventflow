import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildBillingReturnUrl } from "../app/models/billing.server";
import { resolveTestDatabaseUrl } from "./globalSetup";

const mockState = vi.hoisted(() => ({
  shop: null as null | {
    id: string;
    shopDomain: string;
    name: string;
    currencyCode: string | null;
    ianaTimezone: string | null;
    metadataSyncedAt: Date | null;
  },
  graphqlMock: vi.fn(),
  db: null as unknown as PrismaClient,
}));

vi.mock("../app/db.server", () => ({
  get default() {
    return mockState.db;
  },
}));

vi.mock("../app/models/shop.server", () => ({
  requireAuthenticatedShop: async () => ({
    shop: mockState.shop,
    admin: { graphql: mockState.graphqlMock },
    redirect: (to: string) => new Response(null, { status: 302, headers: { Location: to } }),
  }),
}));

import { action as plansAction } from "../app/routes/app.plans";

const testDbUrl = resolveTestDatabaseUrl();

describe("Phase 11 Batch 2 Bug Fix: Plans action result shape & returnUrl", () => {
  const prisma = new PrismaClient({
    datasources: { db: { url: testDbUrl } },
  });

  beforeAll(async () => {
    mockState.db = prisma;
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.$transaction([
      prisma.shopBillingHistory.deleteMany({ where: { shopDomain: "phase11-action-test.myshopify.com" } }),
      prisma.shop.deleteMany({ where: { shopDomain: "phase11-action-test.myshopify.com" } }),
    ]);
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    mockState.graphqlMock.mockReset();
    await prisma.shopBillingHistory.deleteMany({
      where: { shopDomain: "phase11-action-test.myshopify.com" },
    });
    await prisma.shop.deleteMany({
      where: { shopDomain: "phase11-action-test.myshopify.com" },
    });
    const shop = await prisma.shop.create({
      data: {
        shopDomain: "phase11-action-test.myshopify.com",
        name: "Action Test Shop",
        currencyCode: "INR",
        ianaTimezone: "Asia/Kolkata",
      },
    });
    mockState.shop = shop;
  });

  it("builds an HTTPS embedded app returnUrl that preserves host and triggers re-sync", () => {
    const prevAppUrl = process.env.SHOPIFY_APP_URL;
    process.env.SHOPIFY_APP_URL = "https://eventflow-example.trycloudflare.com";
    try {
      const returnUrl = buildBillingReturnUrl(
        "phase11-action-test.myshopify.com",
        "https://eventflow-example.trycloudflare.com/app/plans?host=abc123&shop=phase11-action-test.myshopify.com",
      );
      const parsed = new URL(returnUrl);
      expect(parsed.protocol).toBe("https:");
      expect(parsed.origin).toBe("https://eventflow-example.trycloudflare.com");
      expect(parsed.pathname).toBe("/app/plans");
      expect(parsed.searchParams.get("billing_updated")).toBe("1");
      expect(parsed.searchParams.get("host")).toBe("abc123");
    } finally {
      process.env.SHOPIFY_APP_URL = prevAppUrl;
    }
  });

  it("returns ok: true and confirmationUrl when appSubscriptionCreate succeeds", async () => {
    const prevAppUrl = process.env.SHOPIFY_APP_URL;
    const prevBillingTest = process.env.BILLING_TEST_MODE;
    process.env.SHOPIFY_APP_URL = "https://eventflow-example.trycloudflare.com";
    process.env.BILLING_TEST_MODE = "true";

    let capturedVariables: Record<string, unknown> | undefined;
    mockState.graphqlMock.mockImplementation(
      async (_query: string, opts?: { variables?: Record<string, unknown> }) => {
        capturedVariables = opts?.variables;
        return {
          json: async () => ({
            data: {
              appSubscriptionCreate: {
                userErrors: [],
                confirmationUrl:
                  "https://admin.shopify.com/store/phase11-action-test/charges/123/confirm_recurring",
                appSubscription: {
                  id: "gid://shopify/AppSubscription/123",
                  status: "PENDING",
                },
              },
            },
          }),
        };
      },
    );

    try {
      const fd = new FormData();
      fd.set("intent", "subscribe");
      fd.set("planKey", "growth");
      fd.set("interval", "EVERY_30_DAYS");

      const req = new Request("https://eventflow-example.trycloudflare.com/app/plans", {
        method: "POST",
        body: fd,
      });

      const response = (await plansAction({ request: req } as never)) as Response;
      expect(response.status).toBe(200);
      const body = (await response.json()) as { ok: boolean; confirmationUrl?: string; formError?: string };
      expect(body).toEqual({
        ok: true,
        confirmationUrl:
          "https://admin.shopify.com/store/phase11-action-test/charges/123/confirm_recurring",
      });
      expect(capturedVariables?.test).toBe(true);
      expect(String(capturedVariables?.returnUrl)).toMatch(
        /^https:\/\/eventflow-example\.trycloudflare\.com\/app\/plans\?billing_updated=1/,
      );
    } finally {
      process.env.SHOPIFY_APP_URL = prevAppUrl;
      process.env.BILLING_TEST_MODE = prevBillingTest;
    }
  });

  it("returns readable 400 error shape when appSubscriptionCreate returns userErrors or empty confirmationUrl", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      mockState.graphqlMock.mockResolvedValueOnce({
        json: async () => ({
          data: {
            appSubscriptionCreate: {
              userErrors: [{ field: ["lineItems"], message: "Custom apps cannot use the Billing API" }],
              confirmationUrl: null,
              appSubscription: null,
            },
          },
        }),
      });

      const fd1 = new FormData();
      fd1.set("intent", "subscribe");
      fd1.set("planKey", "growth");
      fd1.set("interval", "EVERY_30_DAYS");

      const resp1 = (await plansAction({
        request: new Request("https://eventflow-example.trycloudflare.com/app/plans", {
          method: "POST",
          body: fd1,
        }),
      } as never)) as Response;

      expect(resp1.status).toBe(400);
      const body1 = (await resp1.json()) as { ok: boolean; formError?: string; confirmationUrl?: string };
      expect(body1.ok).toBe(false);
      expect(body1.confirmationUrl).toBeUndefined();
      expect(body1.formError).toContain("Custom apps cannot use the Billing API");
      expect(warnSpy).toHaveBeenCalled();

      mockState.graphqlMock.mockResolvedValueOnce({
        json: async () => ({
          data: {
            appSubscriptionCreate: {
              userErrors: [],
              confirmationUrl: "",
              appSubscription: { id: "gid://shopify/AppSubscription/999", status: "PENDING" },
            },
          },
        }),
      });

      const fd2 = new FormData();
      fd2.set("intent", "subscribe");
      fd2.set("planKey", "pro");
      fd2.set("interval", "ANNUAL");

      const resp2 = (await plansAction({
        request: new Request("https://eventflow-example.trycloudflare.com/app/plans", {
          method: "POST",
          body: fd2,
        }),
      } as never)) as Response;

      expect(resp2.status).toBe(400);
      const body2 = (await resp2.json()) as { ok: boolean; formError?: string };
      expect(body2.ok).toBe(false);
      expect(body2.formError).toContain("confirmation URL");
      expect(errSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      errSpy.mockRestore();
    }
  });
});
