import { describe, expect, it } from "vitest";
import {
  formatDate,
  formatDateBlockParts,
  getShopTodayStartUtc,
  getUtcDateKey,
} from "../app/lib/format";
import { getDaysUntilLabel, getRelativeDueLabel } from "../app/lib/display-helpers";
import {
  extractValidatedBookingData,
  type NormalizedLineItem,
} from "../app/services/orders.server";

const REVIEW_TIMEZONES = [
  "America/New_York",
  "America/Los_Angeles",
  "Asia/Kolkata",
  "Pacific/Auckland",
] as const;

describe("Shopify App Store review regression fixes", () => {
  it("2.1.4: formats midnight-UTC calendar dates as Jan 15, 2027 across all 4 review timezones", () => {
    for (const tz of REVIEW_TIMEZONES) {
      expect(formatDate("2027-01-15T00:00:00.000Z", tz)).toBe("Jan 15, 2027");
      expect(formatDate("2027-01-15", tz)).toBe("Jan 15, 2027");
      expect(formatDate(new Date("2027-01-15T00:00:00.000Z"), tz)).toBe("Jan 15, 2027");
      expect(getUtcDateKey("2027-01-15T00:00:00.000Z")).toBe("2027-01-15");
      expect(formatDateBlockParts("2027-01-15T00:00:00.000Z", tz)).toEqual({
        month: "Jan, 27",
        day: "15",
        year: "2027",
      });
    }
  });

  it("2.1.4: computes days-to-go and relative due labels consistently using UTC calendar date and shop-timezone today", () => {
    const now = new Date("2027-01-10T12:00:00.000Z"); // Jan 10 in all 4 zones except Auckland Jan 11
    for (const tz of REVIEW_TIMEZONES) {
      const todayStart = getShopTodayStartUtc(tz, now);
      const expectedDiff = Math.round(
        (Date.UTC(2027, 0, 15) - todayStart.getTime()) / (24 * 60 * 60 * 1000),
      );
      expect(
        getDaysUntilLabel("2027-01-15T00:00:00.000Z", "CONFIRMED", tz, now),
      ).toBe(`${expectedDiff} days to go`);
      expect(
        getRelativeDueLabel("2027-01-15T00:00:00.000Z", "TODO", tz, now),
      ).toBe(`Due in ${expectedDiff} days`);
    }
  });

  it("2.1.4: still formats non-midnight timestamps in the shop timezone", () => {
    // 2027-01-15T02:00:00Z is Jan 14, 9:00 PM in America/New_York
    expect(formatDate("2027-01-15T02:00:00.000Z", "America/New_York")).toBe("Jan 14, 2027");
    expect(formatDate("2027-01-15T02:00:00.000Z", "Asia/Kolkata")).toBe("Jan 15, 2027");
  });

  it("1.1.2: does not flag missing details when buyer name or phone is omitted", () => {
    const lineItem: NormalizedLineItem = {
      shopifyLineItemId: "gid://shopify/LineItem/1",
      productId: "gid://shopify/Product/1",
      variantId: "gid://shopify/ProductVariant/1",
      title: "Wedding Package",
      variantTitle: "Gold",
      quantity: 1,
      discountedLineTotal: "50000.00",
      taxAmount: "0.00",
      productTags: ["eventflow-package"],
      properties: {
        _eventflow: "1",
        "Event Type": "Wedding",
        "Event Date": "2027-01-15",
        "Event Location": "Jaipur Palace",
        Guests: "150",
      },
    };

    const parsed = extractValidatedBookingData(lineItem, {
      shopifyCustomerId: null,
      fullName: "",
      email: "buyer@example.com",
      phone: null,
    });
    expect(parsed.customerName).toBe("Customer");
    expect(parsed.customerEmail).toBe("buyer@example.com");
    expect(parsed.customerPhone).toBe("");
    expect(parsed.hasMissingDetails).toBe(false);
    expect(parsed.eventDate?.toISOString()).toBe("2027-01-15T00:00:00.000Z");
  });

  it("1.1.2: still reads legacy _ef_name/_ef_email/_ef_phone properties on older orders", () => {
    const legacyItem: NormalizedLineItem = {
      shopifyLineItemId: "gid://shopify/LineItem/2",
      productId: "gid://shopify/Product/1",
      variantId: "gid://shopify/ProductVariant/1",
      title: "Wedding Package",
      variantTitle: "Default Title",
      quantity: 1,
      discountedLineTotal: "25000.00",
      taxAmount: "0.00",
      productTags: ["eventflow-package"],
      properties: {
        _eventflow: "1",
        _ef_name: "Legacy Guest",
        _ef_email: "legacy@example.com",
        _ef_phone: "+91 98765 00000",
        "Event Type": "Birthday",
        "Event Date": "2027-01-15",
        "Event Location": "Mumbai",
        Guests: "50",
      },
    };

    const parsed = extractValidatedBookingData(legacyItem, {
      shopifyCustomerId: null,
      fullName: "",
      email: null,
      phone: null,
    });
    expect(parsed.customerName).toBe("Legacy Guest");
    expect(parsed.customerEmail).toBe("legacy@example.com");
    expect(parsed.customerPhone).toBe("+91 98765 00000");
    expect(parsed.hasMissingDetails).toBe(false);
  });
});
