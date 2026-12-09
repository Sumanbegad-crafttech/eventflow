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
