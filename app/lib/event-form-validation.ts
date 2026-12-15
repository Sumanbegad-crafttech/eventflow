export const MIN_EVENT_ESTIMATED_BUDGET = 500;
const DECIMAL_PATTERN = /^\d+(\.\d{1,2})?$/;

function areDecimalStringsEqual(a: string, b: string): boolean {
  if (!DECIMAL_PATTERN.test(a) || !DECIMAL_PATTERN.test(b)) return false;
  const toPaise = (s: string) => {
    const [whole, frac = ""] = s.split(".");
    return `${BigInt(whole)}.${frac.padEnd(2, "0")}`;
  };
  return toPaise(a) === toPaise(b);
}

/**
 * Client-side Estimated Budget check matching server Zod rules.
 * - Create Event: requires >= 500.
 * - Edit Event: allows keeping the saved value unchanged (so 0.00 converted bookings can be edited),
 *   enforces >= 500 only when the user modifies the budget to another value.
 */
export function validateEstimatedBudgetClient(
  rawValue: string,
  options?: { isEdit?: boolean; savedValue?: string | null },
): string | undefined {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return "Estimated Budget is required";
  }
  if (!DECIMAL_PATTERN.test(trimmed)) {
    return "Estimated Budget must be a valid number with at most 2 decimal places";
  }
  if (
    options?.isEdit &&
    options.savedValue !== undefined &&
    options.savedValue !== null &&
    areDecimalStringsEqual(trimmed, options.savedValue.trim())
  ) {
    return undefined;
  }
  if (Number(trimmed) < MIN_EVENT_ESTIMATED_BUDGET) {
    return `Estimated Budget must be at least ${MIN_EVENT_ESTIMATED_BUDGET}`;
  }
  return undefined;
}
