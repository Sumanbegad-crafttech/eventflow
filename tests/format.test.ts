import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { formatDate, formatMoney, getShopTodayStartUtc } from "../app/lib/format";
import { syncShopMetadata } from "../app/models/shop-sync.server";
import { resolveTestDatabaseUrl } from "./globalSetup";

const testDbUrl = resolveTestDatabaseUrl();

const prisma = new PrismaClient({
  datasources: {
    db: { url: testDbUrl },
  },
});

describe("Currency & Timezone Formatting", () => {
  it("formats INR amounts with the ₹ symbol and avoids silent USD fallback", () => {
    expect(formatMoney(0, "INR")).toBe("₹0.00");
    expect(formatMoney("1250.50", "INR")).toBe("₹1,250.50");
    expect(formatMoney("-45.25", "INR")).toBe("-₹45.25");

    expect(formatMoney(0, "USD")).toBe("$0.00");

    const missingCurrency = formatMoney(0, null);
    expect(missingCurrency).not.toContain("$");
    expect(missingCurrency).not.toContain("USD");
    expect(missingCurrency).toContain("0.00");
  });

  it("formats dates and computes today start in the shop timezone (Asia/Kolkata)", () => {
    // 2026-12-08 19:00:00 UTC == 2026-12-09 00:30:00 IST (Asia/Kolkata)
    const utcInstant = new Date("2026-12-08T19:00:00.000Z");

    expect(formatDate(utcInstant, "Asia/Kolkata")).toBe("Dec 9, 2026");
    expect(formatDate(utcInstant, "UTC")).toBe("Dec 8, 2026");

    expect(getShopTodayStartUtc("Asia/Kolkata", utcInstant).toISOString()).toBe(
      "2026-12-09T00:00:00.000Z",
    );
    expect(getShopTodayStartUtc("UTC", utcInstant).toISOString()).toBe(
      "2026-12-08T00:00:00.000Z",
    );
  });
});

describe("Shop Metadata Sync via Admin GraphQL", () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await prisma.shop.deleteMany({
      where: { shopDomain: "sync-test.myshopify.com" },
    });
  });

  afterAll(async () => {
    await prisma.shop.deleteMany({
      where: { shopDomain: "sync-test.myshopify.com" },
    });
    await prisma.$disconnect();
  });

  it("fetches INR and Asia/Kolkata via Admin GraphQL and retries on next load if fetch fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    // 1. First load fails -> logs error, stores null currency/timezone & metadataSyncedAt = null (no silent USD)
    const failingAdmin = {
      graphql: vi.fn().mockRejectedValue(new Error("Network timeout")),
    };
    const failedShop = await syncShopMetadata("sync-test.myshopify.com", failingAdmin, prisma);
    expect(errorSpy).toHaveBeenCalled();
    expect(failedShop.currencyCode).toBeNull();
    expect(failedShop.ianaTimezone).toBeNull();
    expect(failedShop.metadataSyncedAt).toBeNull();

    // 2. Next load retries automatically because metadataSyncedAt is null -> saves INR & Asia/Kolkata
    const succeedingAdmin = {
      graphql: vi.fn().mockResolvedValue({
        json: async () => ({
          data: {
            shop: {
              name: "EventFlow India",
              currencyCode: "INR",
              ianaTimezone: "Asia/Kolkata",
            },
          },
        }),
      }),
    };
    const syncedShop = await syncShopMetadata("sync-test.myshopify.com", succeedingAdmin, prisma);
    expect(succeedingAdmin.graphql).toHaveBeenCalledTimes(1);
    expect(syncedShop.name).toBe("EventFlow India");
    expect(syncedShop.currencyCode).toBe("INR");
    expect(syncedShop.ianaTimezone).toBe("Asia/Kolkata");
    expect(syncedShop.metadataSyncedAt).not.toBeNull();

    errorSpy.mockRestore();
  });
});
