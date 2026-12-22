import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

interface VariantInfo {
  id: number | string;
  title: string;
  price: string;
}

interface BookingPopupHelpers {
  BOOK_HASH: string;
  shouldOpenFromHash: (hash: string | null | undefined) => boolean;
  formatPackageTitle: (productTitle: string, variantTitle?: string | null) => string;
  findVariantInfo: (
    variantsData: { productTitle?: string; variants?: VariantInfo[] } | null,
    variantId: string | number | null | undefined,
  ) => VariantInfo | null;
  validateBookingFields: (
    fields: Record<string, string>,
    options?: { requirePhone?: boolean; todayYmd?: string },
  ) => { valid: boolean; errors: Record<string, string>; guestsNum: number };
  buildBookingProperties: (fields: Record<string, string | number>) => Record<string, string>;
  buildCartRedirectUrl: (root: string, redirectTarget: string) => string;
  resolvePreferredWidgetIndex: (entries: Array<{ role?: string }>) => number;
}

function loadBookingHelpers(): BookingPopupHelpers {
  const scriptPath = path.resolve(
    process.cwd(),
    "extensions/eventflow-booking/assets/eventflow-booking.js",
  );
  const source = fs.readFileSync(scriptPath, "utf8");
  const mod: { exports: Partial<BookingPopupHelpers> } = { exports: {} };
  const context = vm.createContext({
    module: mod,
    exports: mod.exports,
    URLSearchParams,
    Number,
    String,
    Object,
    Array,
    Date,
    Boolean,
  });
  vm.runInContext(source, context, { filename: scriptPath });
  return mod.exports as BookingPopupHelpers;
}

const helpers = loadBookingHelpers();

describe("Storefront booking popup helpers and Liquid contract", () => {
  it("matches #eventflow-book hash opener reliably", () => {
    expect(helpers.BOOK_HASH).toBe("#eventflow-book");
    expect(helpers.shouldOpenFromHash("#eventflow-book")).toBe(true);
    expect(helpers.shouldOpenFromHash("#EVENTFLOW-BOOK")).toBe(true);
    expect(helpers.shouldOpenFromHash(" #eventflow-book ")).toBe(true);
    expect(helpers.shouldOpenFromHash("#other")).toBe(false);
    expect(helpers.shouldOpenFromHash("")).toBe(false);
    expect(helpers.shouldOpenFromHash(null)).toBe(false);
  });

  it("formats package title and resolves selected variants", () => {
    expect(helpers.formatPackageTitle("Royal Wedding", "Default Title")).toBe("Royal Wedding");
    expect(helpers.formatPackageTitle("Royal Wedding", "")).toBe("Royal Wedding");
    expect(helpers.formatPackageTitle("Royal Wedding", "Gold Tier")).toBe(
      "Royal Wedding \u2014 Gold Tier",
    );

    const data = {
      productTitle: "Royal Wedding",
      variants: [
        { id: 101, title: "Silver Tier", price: "₹50,000.00" },
        { id: 102, title: "Gold Tier", price: "₹75,000.00" },
      ],
    };
    expect(helpers.findVariantInfo(data, "102")).toEqual({
      id: 102,
      title: "Gold Tier",
      price: "₹75,000.00",
    });
    expect(helpers.findVariantInfo(data, 101)?.price).toBe("₹50,000.00");
    expect(helpers.findVariantInfo(data, "999")).toBeNull();
    expect(helpers.findVariantInfo(null, "101")).toBeNull();
  });

  it("validates booking fields identically to the form contract", () => {
    const ok = helpers.validateBookingFields(
      {
        fullName: "Priya Sharma",
        email: "priya@example.com",
        phone: "+91 98765 43210",
        eventType: "Wedding",
        eventDate: "2027-01-15",
        eventLocation: "Jaipur Palace",
        guestsRaw: "150",
      },
      { requirePhone: true, todayYmd: "2026-12-19" },
    );
    expect(ok).toEqual({ valid: true, errors: {}, guestsNum: 150 });

    const optionalPhoneOk = helpers.validateBookingFields(
      {
        fullName: "Priya Sharma",
        email: "priya@example.com",
        phone: "",
        eventType: "Wedding",
        eventDate: "2026-12-19",
        eventLocation: "Jaipur",
        guestsRaw: "50",
      },
      { requirePhone: false, todayYmd: "2026-12-19" },
    );
    expect(optionalPhoneOk.valid).toBe(true);

    const bad = helpers.validateBookingFields(
      {
        fullName: "",
        email: "invalid-email",
        phone: "",
        eventType: "",
        eventDate: "2026-12-18",
        eventLocation: "",
        guestsRaw: "0",
      },
      { requirePhone: true, todayYmd: "2026-12-19" },
    );
    expect(bad.valid).toBe(false);
    expect(Object.keys(bad.errors).sort()).toEqual([
      "email",
      "event_date",
      "event_location",
      "event_type",
      "full_name",
      "guests",
      "phone",
    ]);
  });

  it("preserves exact cart line item properties and redirect URLs", () => {
    const props = helpers.buildBookingProperties({
      eventType: "Wedding",
      eventDate: "2027-01-15",
      eventLocation: "Jaipur",
      guestsNum: 150,
      fullName: "Priya Sharma",
      email: "priya@example.com",
      phone: "+91 98765 43210",
      startTime: "18:30",
      requirements: "Floral stage",
    });

    expect(props).toEqual({
      "Event Type": "Wedding",
      "Event Date": "2027-01-15",
      "Event Location": "Jaipur",
      Guests: "150",
      _eventflow: "1",
      _ef_version: "1",
      _ef_name: "Priya Sharma",
      _ef_email: "priya@example.com",
      _ef_phone: "+91 98765 43210",
      _ef_start_time: "18:30",
      _ef_requirements: "Floral stage",
    });

    expect(helpers.buildCartRedirectUrl("/", "cart")).toBe("/cart");
    expect(helpers.buildCartRedirectUrl("/en", "checkout")).toBe("/en/checkout");
    expect(helpers.buildCartRedirectUrl("/en/", "cart")).toBe("/en/cart");
  });

  it("prefers section booking block over floating embed and skips cart on checkout redirect", () => {
    expect(helpers.resolvePreferredWidgetIndex([])).toBe(-1);
    expect(helpers.resolvePreferredWidgetIndex([{ role: "embed" }])).toBe(0);
    expect(
      helpers.resolvePreferredWidgetIndex([{ role: "embed" }, { role: "section" }]),
    ).toBe(1);
    expect(
      helpers.resolvePreferredWidgetIndex([{ role: "section" }, { role: "embed" }]),
    ).toBe(0);
    expect(helpers.buildCartRedirectUrl("/", "checkout")).toBe("/checkout");
    expect(helpers.buildCartRedirectUrl("/en/", "checkout")).toBe("/en/checkout");
  });

  it("defines popup default schema settings, product picker, floating embed, and accessibility/fallback markup", () => {
    const blockPath = path.resolve(
      process.cwd(),
      "extensions/eventflow-booking/blocks/booking-form.liquid",
    );
    const embedPath = path.resolve(
      process.cwd(),
      "extensions/eventflow-booking/blocks/floating-booking.liquid",
    );
    const snippetPath = path.resolve(
      process.cwd(),
      "extensions/eventflow-booking/snippets/booking-widget.liquid",
    );
    const blockLiquid = fs.readFileSync(blockPath, "utf8");
    const embedLiquid = fs.readFileSync(embedPath, "utf8");
    const snippetLiquid = fs.readFileSync(snippetPath, "utf8");

    const schemaMatch = blockLiquid.match(/\{%\s*schema\s*%\}([\s\S]*?)\{%\s*endschema\s*%\}/);
    expect(schemaMatch).not.toBeNull();
    const schema = JSON.parse(schemaMatch![1]) as {
      settings: Array<{ id: string; type?: string; default?: unknown; options?: Array<{ value: string }> }>;
    };

    const byId = new Map(schema.settings.map((s) => [s.id, s]));
    expect(byId.get("product")?.type).toBe("product");
    expect(byId.get("display_mode")?.default).toBe("popup");
    expect(byId.get("display_mode")?.options?.map((o) => o.value)).toEqual(["popup", "inline"]);
    expect(byId.get("opener_label")?.default).toBe("Book this package");
    expect(byId.get("opener_style")?.default).toBe("solid");
    expect(byId.get("opener_width")?.default).toBe("full");
    expect(byId.has("opener_helper")).toBe(true);
    expect(byId.get("opener_helper")?.default).toBeUndefined();
    expect(byId.get("post_add_redirect")?.options?.map((o) => o.value)).toEqual([
      "cart",
      "checkout",
    ]);

    // Existing settings stay intact
    for (const existingId of [
      "heading",
      "subtitle",
      "accent_color",
      "corner_radius",
      "button_label",
      "event_types",
      "require_phone",
      "post_add_redirect",
    ]) {
      expect(byId.has(existingId)).toBe(true);
    }

    // Merchant-only hint off product pages when no product picked
    expect(blockLiquid).toContain("elsif request.design_mode");
    expect(blockLiquid).toContain("render 'booking-widget'");

    // Floating app embed targets body, hidden on cart & checkout
    const embedSchemaMatch = embedLiquid.match(/\{%\s*schema\s*%\}([\s\S]*?)\{%\s*endschema\s*%\}/);
    expect(embedSchemaMatch).not.toBeNull();
    const embedSchema = JSON.parse(embedSchemaMatch![1]) as {
      target: string;
      settings: Array<{ id: string; type?: string }>;
    };
    expect(embedSchema.target).toBe("body");
    const embedById = new Map(embedSchema.settings.map((s) => [s.id, s]));
    expect(embedById.get("product")?.type).toBe("product");
    expect(embedById.has("opener_label")).toBe(true);
    expect(embedById.has("corner")).toBe(true);
    expect(embedById.has("accent_color")).toBe(true);
    expect(embedLiquid).toContain("request.page_type == 'cart' or request.page_type == 'checkout'");

    // Shared snippet accessibility, fallback, and variant lock flag
    expect(snippetLiquid).toContain('aria-modal="true"');
    expect(snippetLiquid).toContain('aria-labelledby="ef-dialog-title-');
    expect(snippetLiquid).toContain("<noscript>");
    expect(snippetLiquid).toContain("ef-fallback-on-error");
    expect(snippetLiquid).toContain("data-ef-variants");
    expect(snippetLiquid).toContain("data-use-page-product=");
    expect(snippetLiquid).toContain("data-ef-role=");
  });
});
