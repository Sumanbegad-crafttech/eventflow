import { afterEach, describe, expect, it, vi } from "vitest";
import { loader as healthzLoader } from "../app/routes/healthz";
import {
  fetchProductTagsForWebhookPayload,
  syncRecentShopifyOrders,
} from "../app/services/orders.server";

describe("Phase 10 Vercel & Serverless Readiness", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("GET /healthz returns unauthenticated 200 OK JSON without customer data", async () => {
    const response = await healthzLoader({
      request: new Request("https://eventflow.example/healthz"),
      url: new URL("https://eventflow.example/healthz"),
      pattern: "/healthz",
      params: {},
      context: {},
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const body = await response.json();
    expect(body).toEqual({ ok: true, service: "eventflow" });
  });

  it("GET /healthz?check=db returns 200 when PostgreSQL responds", async () => {
    const response = await healthzLoader({
      request: new Request("https://eventflow.example/healthz?check=db"),
      url: new URL("https://eventflow.example/healthz?check=db"),
      pattern: "/healthz",
      params: {},
      context: {},
    });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ ok: true, service: "eventflow", database: "ok" });
  });

  it("fetchProductTagsForWebhookPayload skips GraphQL when _eventflow marker is present", async () => {
    const tags = await fetchProductTagsForWebhookPayload("test-shop.myshopify.com", {
      id: 9001,
      line_items: [
        {
          id: 1,
          product_id: 42,
          properties: [{ name: "_eventflow", value: "1" }],
        },
      ],
    });

    expect(tags).toEqual({});
  });

  it("syncRecentShopifyOrders stops pagination gracefully once maxDurationMs elapses", async () => {
    const graphql = vi.fn().mockResolvedValue({
      json: async () => ({
        data: {
          orders: {
            pageInfo: { hasNextPage: true, endCursor: "cursor-1" },
            nodes: [],
          },
        },
      }),
    });

    const result = await syncRecentShopifyOrders({
      shopDomain: "non-existent-shop.myshopify.com",
      admin: { graphql },
      maxPages: 4,
      maxDurationMs: 0,
    });

    expect(graphql).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      scannedOrders: 0,
      createdBookings: 0,
      existingBookings: 0,
    });
  });
});
