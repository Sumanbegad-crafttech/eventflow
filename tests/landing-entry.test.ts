import { describe, expect, it } from "vitest";
import { loader } from "../app/routes/_index/route";

describe("Landing page entry loader", () => {
  it("redirects to /app preserving the full query string when shop param is present", async () => {
    const request = new Request(
      "https://eventflow.example/?shop=example.myshopify.com&host=abc123&embedded=1&id_token=tok",
    );

    let thrown: unknown;
    try {
      await loader({ request, params: {}, context: {} } as never);
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(Response);
    const res = thrown as Response;
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(
      "/app?shop=example.myshopify.com&host=abc123&embedded=1&id_token=tok",
    );
  });

  it("redirects manual shop domain form submit straight into Shopify oauth/install", async () => {
    const request = new Request(
      "https://eventflow.example/?manual=1&shop=example.myshopify.com",
    );

    let thrown: unknown;
    try {
      await loader({ request, params: {}, context: {} } as never);
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(Response);
    const res = thrown as Response;
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe(
      "https://admin.shopify.com/store/example/oauth/install?client_id=9d624b5944a07dd860beddf32dd43168",
    );
  });

  it("redirects iframe / embedded launches to /app even without shop param", async () => {
    const reqEmbedded = new Request("https://eventflow.example/?embedded=1&host=xyz");
    let thrown1: unknown;
    try {
      await loader({ request: reqEmbedded, params: {}, context: {} } as never);
    } catch (err) {
      thrown1 = err;
    }
    expect((thrown1 as Response).status).toBe(302);
    expect((thrown1 as Response).headers.get("Location")).toBe("/app?embedded=1&host=xyz");

    const reqIframe = new Request("https://eventflow.example/", {
      headers: { "Sec-Fetch-Dest": "iframe" },
    });
    let thrown2: unknown;
    try {
      await loader({ request: reqIframe, params: {}, context: {} } as never);
    } catch (err) {
      thrown2 = err;
    }
    expect((thrown2 as Response).status).toBe(302);
    expect((thrown2 as Response).headers.get("Location")).toBe("/app");
  });

  it("renders landing page data when no shop param is present", async () => {
    const prev = process.env.APP_INSTALL_URL;
    try {
      delete process.env.APP_INSTALL_URL;
      const result = await loader({
        request: new Request("https://eventflow.example/"),
        params: {},
        context: {},
      } as never);
      expect(result).toEqual({ installUrl: null });
    } finally {
      if (prev === undefined) delete process.env.APP_INSTALL_URL;
      else process.env.APP_INSTALL_URL = prev;
    }
  });
});
