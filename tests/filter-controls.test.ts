import { describe, expect, it } from "vitest";
import {
  isValidIsoDateOrEmpty,
  resolveSelectOptionValue,
  serializeFormEntries,
  shouldAutoSubmitDateChange,
  shouldAutoSubmitSelectChange,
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

  it("serializes all sibling filters and search together without carrying stale page number", () => {
    const qs = serializeFormEntries([
      ["q", "chulbul"],
      ["status", "CONFIRMED"],
      ["upcoming", "1"],
      ["eventType", "Wedding"],
      ["from", "2026-12-01"],
      ["to", "2026-12-31"],
      ["sort", "desc"],
    ]);
    const params = new URLSearchParams(qs);
    expect(params.get("q")).toBe("chulbul");
    expect(params.get("status")).toBe("CONFIRMED");
    expect(params.get("upcoming")).toBe("1");
    expect(params.get("eventType")).toBe("Wedding");
    expect(params.get("from")).toBe("2026-12-01");
    expect(params.get("to")).toBe("2026-12-31");
    expect(params.get("sort")).toBe("desc");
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
});
