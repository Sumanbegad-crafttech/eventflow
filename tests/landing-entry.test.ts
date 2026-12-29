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
