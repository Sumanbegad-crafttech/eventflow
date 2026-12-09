export const MIN_EVENT_ESTIMATED_BUDGET = 500;
const DECIMAL_PATTERN = /^\d+(\.\d{1,2})?$/;

/**
 * Client-side Estimated Budget check matching server Zod rules (Create/Edit Event forms).
 */
export function validateEstimatedBudgetClient(rawValue: string): string | undefined {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return "Estimated Budget is required";
  }
  if (!DECIMAL_PATTERN.test(trimmed)) {
    return "Estimated Budget must be a valid number with at most 2 decimal places";
  }
  if (Number(trimmed) < MIN_EVENT_ESTIMATED_BUDGET) {
    return `Estimated Budget must be at least ${MIN_EVENT_ESTIMATED_BUDGET}`;
  }
  return undefined;
}
