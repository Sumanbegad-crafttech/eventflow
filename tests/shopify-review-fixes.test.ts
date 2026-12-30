import { describe, expect, it } from "vitest";
import { formatDate, formatDateBlockParts } from "../app/lib/format";

describe("Shopify App Store review regression fixes", () => {
  it("2.1.4: formats midnight-UTC event dates accurately across negative and positive timezones", () => {
    for (const tz of ["America/New_York", "America/Los_Angeles", "UTC", "Asia/Kolkata"]) {
      expect(formatDate("2027-01-15T00:00:00.000Z", tz)).toBe("Jan 15, 2027");
      expect(formatDate("2027-01-15", tz)).toBe("Jan 15, 2027");
      expect(formatDate(new Date("2027-01-15T00:00:00.000Z"), tz)).toBe("Jan 15, 2027");
      expect(formatDateBlockParts("2027-01-15T00:00:00.000Z", tz)).toEqual({
        month: "Jan, 27",
        day: "15",
        year: "2027",
      });
    }
  });

  it("2.1.4: still formats non-midnight timestamps in the shop timezone", () => {
    // 2027-01-15T02:00:00Z is Jan 14, 9:00 PM in America/New_York
    expect(formatDate("2027-01-15T02:00:00.000Z", "America/New_York")).toBe("Jan 14, 2027");
    expect(formatDate("2027-01-15T02:00:00.000Z", "Asia/Kolkata")).toBe("Jan 15, 2027");
  });
});
