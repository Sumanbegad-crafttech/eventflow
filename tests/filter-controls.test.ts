import { describe, expect, it } from "vitest";
import {
  countActiveExtraFilters,
  findActiveTabId,
  formatResultRange,
  isValidIsoDateOrEmpty,
  resolveSelectOptionValue,
  serializeFormEntries,
  shouldAutoSubmitDateChange,
  shouldAutoSubmitSelectChange,
  type StatusTabItem,
} from "../app/lib/filter-controls";

describe("ListFiltersBar Auto-Submit Filter Controls", () => {
  it("validates complete ISO dates and empty values while rejecting half-typed or invalid dates", () => {
    expect(isValidIsoDateOrEmpty("")).toBe(true);
    expect(isValidIsoDateOrEmpty("2026-12-17")).toBe(true);
    expect(isValidIsoDateOrEmpty("2024-02-29")).toBe(true);

    // Half-typed inputs must not submit
    expect(isValidIsoDateOrEmpty("2")).toBe(false);
    expect(isValidIsoDateOrEmpty("2026")).toBe(false);
    expect(isValidIsoDateOrEmpty("2026-")).toBe(false);
    expect(isValidIsoDateOrEmpty("2026-12")).toBe(false);
    expect(isValidIsoDateOrEmpty("2026-12-1")).toBe(false);

    // Invalid calendar dates must not submit
    expect(isValidIsoDateOrEmpty("2026-02-30")).toBe(false);
    expect(isValidIsoDateOrEmpty("2026-13-01")).toBe(false);
    expect(isValidIsoDateOrEmpty("17-12-2026")).toBe(false);
  });

  it("prevents initial-load / duplicate date submits and triggers only on valid changes or clears", () => {
    expect(shouldAutoSubmitDateChange("", "")).toBe(false);
    expect(shouldAutoSubmitDateChange("2026-12-17", "2026-12-17")).toBe(false);
    expect(shouldAutoSubmitDateChange("2026-12-", "")).toBe(false);
    expect(shouldAutoSubmitDateChange("2026-02-30", "2026-12-17")).toBe(false);

    expect(shouldAutoSubmitDateChange("2026-12-17", "")).toBe(true);
    expect(shouldAutoSubmitDateChange("2026-12-20", "2026-12-17")).toBe(true);
    expect(shouldAutoSubmitDateChange("", "2026-12-17")).toBe(true);
  });

  it("prevents initial-load select submits and triggers immediately on real option changes", () => {
    expect(shouldAutoSubmitSelectChange("", "")).toBe(false);
    expect(shouldAutoSubmitSelectChange("PENDING", "PENDING")).toBe(false);
    expect(shouldAutoSubmitSelectChange("1", "1")).toBe(false);

    expect(shouldAutoSubmitSelectChange("CONFIRMED", "")).toBe(true);
    expect(shouldAutoSubmitSelectChange("", "CONFIRMED")).toBe(true);
    expect(shouldAutoSubmitSelectChange("desc", "asc")).toBe(true);
  });

  it("serializes all sibling filters and search together without carrying stale page number or sort", () => {
    const qs = serializeFormEntries([
      ["q", "chulbul"],
      ["status", "CONFIRMED"],
      ["upcoming", "1"],
      ["eventType", "Wedding"],
      ["from", "2026-12-01"],
      ["to", "2026-12-31"],
    ]);
    const params = new URLSearchParams(qs);
    expect(params.get("q")).toBe("chulbul");
    expect(params.get("status")).toBe("CONFIRMED");
    expect(params.get("upcoming")).toBe("1");
    expect(params.get("eventType")).toBe("Wedding");
    expect(params.get("from")).toBe("2026-12-01");
    expect(params.get("to")).toBe("2026-12-31");
    expect(params.has("sort")).toBe(false);
    expect(params.has("page")).toBe(false);
  });

  it("maps Polaris fallback label text back to empty value when All option is selected", () => {
    const options = [
      { value: "", label: "All priorities" },
      { value: "HIGH", label: "High" },
      { value: "LOW", label: "Low" },
    ];
    expect(resolveSelectOptionValue("All priorities", options)).toBe("");
    expect(resolveSelectOptionValue("HIGH", options)).toBe("HIGH");
    expect(resolveSelectOptionValue("", options)).toBe("");
  });

  it("formats result ranges accurately across pages and empty states", () => {
    expect(formatResultRange({ totalCount: 0, itemCount: 0, nounPlural: "bookings" })).toBe(
      "Showing 0 of 0 bookings",
    );
    expect(
      formatResultRange({
        totalCount: 24,
        page: 1,
        pageSize: 10,
        itemCount: 10,
        nounPlural: "events",
      }),
    ).toBe("Showing 1 to 10 of 24 events");
    expect(
      formatResultRange({
        totalCount: 24,
        page: 3,
        pageSize: 10,
        itemCount: 4,
        nounPlural: "events",
      }),
    ).toBe("Showing 21 to 24 of 24 events");
  });

  it("counts active extra filters and resolves active status tabs cleanly", () => {
    expect(countActiveExtraFilters(["", undefined, "   ", null])).toBe(0);
    expect(countActiveExtraFilters(["Wedding", "2026-12-01", ""])).toBe(2);

    const eventTabs: StatusTabItem[] = [
      { id: "upcoming", label: "Upcoming", params: { status: "", upcoming: "1" } },
      { id: "in_progress", label: "In Progress", params: { status: "IN_PROGRESS", upcoming: "" } },
      { id: "completed", label: "Completed", params: { status: "COMPLETED", upcoming: "" } },
      { id: "cancelled", label: "Cancelled", params: { status: "CANCELLED", upcoming: "" } },
      { id: "all", label: "All", params: { status: "", upcoming: "" } },
    ];
    expect(findActiveTabId(eventTabs, { status: "", upcoming: "1" })).toBe("upcoming");
    expect(findActiveTabId(eventTabs, { status: "COMPLETED", upcoming: "" })).toBe("completed");
    expect(findActiveTabId(eventTabs, { status: "", upcoming: "" })).toBe("all");
    expect(findActiveTabId(eventTabs, { status: "NEW", upcoming: "" })).toBeUndefined();
  });
});
