const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Returns true if value is empty (cleared) or a complete, valid YYYY-MM-DD calendar date.
 * Rejects half-typed dates like "2026-" or invalid calendar dates like "2026-02-30".
 */
export function isValidIsoDateOrEmpty(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === "") return true;
  if (!ISO_DATE_PATTERN.test(trimmed)) return false;
  const parsed = new Date(`${trimmed}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === trimmed;
}

export function shouldAutoSubmitSelectChange(
  nextValue: string,
  currentValue: string,
): boolean {
  return nextValue !== currentValue;
}

export function shouldAutoSubmitDateChange(
  nextValue: string,
  currentValue: string,
): boolean {
  const trimmedNext = nextValue.trim();
  if (!isValidIsoDateOrEmpty(trimmedNext)) {
    return false;
  }
  return trimmedNext !== currentValue.trim();
}

export function serializeFormEntries(entries: Array<[string, string]>): string {
  const params = new URLSearchParams();
  for (const [key, value] of entries) {
    params.append(key, value);
  }
  return params.toString();
}

/**
 * Polaris <s-select> may emit the option's label text when an <s-option value="">
 * is cloned into an internal native <option> without an empty value attribute.
 * Resolve matching value attributes first, falling back to label match.
 */
export function resolveSelectOptionValue(
  rawValue: string,
  options: Array<{ value: string | null; label: string }>,
): string {
  const byValue = options.find((opt) => opt.value === rawValue);
  if (byValue && byValue.value !== null) {
    return byValue.value;
  }
  const trimmed = rawValue.trim();
  const byLabel = options.find((opt) => opt.label.trim() === trimmed);
  if (byLabel && byLabel.value !== null) {
    return byLabel.value;
  }
  return rawValue;
}

export interface StatusTabItem {
  id: string;
  label: string;
  params: Record<string, string>;
}

export interface ActiveFilterChip {
  key: string;
  label: string;
  valueLabel: string;
  clearKeys: string[];
}

/**
 * Formats a human-readable result range line above list tables,
 * e.g. "Showing 1 to 10 of 24 bookings" or "Showing 0 of 0 bookings".
 */
export function formatResultRange(params: {
  totalCount: number;
  page?: number;
  pageSize?: number;
  itemCount: number;
  nounPlural?: string;
}): string {
  const { totalCount, page = 1, pageSize = 20, itemCount, nounPlural } = params;
  const suffix = nounPlural ? ` ${nounPlural}` : "";
  if (totalCount <= 0 || itemCount <= 0) {
    return `Showing 0 of 0${suffix}`;
  }
  const safePage = Math.max(1, page);
  const start = (safePage - 1) * pageSize + 1;
  const end = Math.min(totalCount, start + itemCount - 1);
  return `Showing ${start} to ${end} of ${totalCount}${suffix}`;
}

/**
 * Counts how many secondary/extra filter values inside the collapsible panel are active.
 */
export function countActiveExtraFilters(
  values: Array<string | null | undefined>,
): number {
  return values.filter((val) => Boolean(val && val.trim().length > 0)).length;
}

/**
 * Finds the matching status tab ID for the current query parameters.
 */
export function findActiveTabId(
  tabs: StatusTabItem[],
  currentParams: Record<string, string>,
): string | undefined {
  for (const tab of tabs) {
    const matches = Object.entries(tab.params).every(
      ([k, expected]) => (currentParams[k] ?? "") === expected,
    );
    if (matches) {
      return tab.id;
    }
  }
  return undefined;
}

