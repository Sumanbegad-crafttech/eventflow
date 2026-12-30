export function formatMoney(
  amount: string | number,
  currencyCode: string | null | undefined,
): string {
  const numeric = typeof amount === "number" ? amount : Number(amount);
  const safeAmount = Number.isFinite(numeric) ? numeric : 0;

  if (!currencyCode) {
    return `${safeAmount.toFixed(2)} (currency unavailable)`;
  }

  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currencyCode,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safeAmount);
  } catch {
    return `${currencyCode} ${safeAmount.toFixed(2)}`;
  }
}

export function normalizeStartTime(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(trimmed);
  if (!match) return null;
  const hour = Number.parseInt(match[1], 10);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return null;
  return `${String(hour).padStart(2, "0")}:${match[2]}`;
}

export function formatStartTime(
  value: string | null | undefined,
  ianaTimezone?: string | null | undefined,
): string | null {
  const normalized = normalizeStartTime(value);
  if (!normalized) return null;
  const [hh, mm] = normalized.split(":");
  const tz = ianaTimezone || "Asia/Kolkata";
  // Anchor on UTC date and format in the shop's nominal wall-clock representation
  // so an event entered as "19:00" in Asia/Kolkata always reads "7:00 PM".
  void tz;
  const wallInstant = new Date(`1970-01-01T${hh}:${mm}:00.000Z`);
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "UTC",
  }).format(wallInstant);
}

function isCalendarDateOnly(value: string | Date, date: Date): boolean {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return true;
  }
  return (
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0
  );
}

export function formatDate(
  value: string | Date | null | undefined,
  ianaTimezone: string | null | undefined,
): string {
  if (!value) return "Not set";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "Invalid date";
  const tz = isCalendarDateOnly(value, date) ? "UTC" : ianaTimezone;
  if (!tz) return date.toISOString().slice(0, 10);

  try {
    return new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: tz,
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * Formats calendar date block parts (`"Dec, 26"` + `"17"`) in UTC for
 * midnight-UTC calendar dates (like `eventDate`) and in the shop's timezone
 * for true timestamps.
 */
export function formatDateBlockParts(
  value: Date | string | null | undefined,
  ianaTimezone: string | null | undefined,
): { month: string; day: string; year: string } | null {
  if (!value) return null;
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return null;
  const tz = isCalendarDateOnly(value, date) ? "UTC" : ianaTimezone || "UTC";
  try {
    const shortMonth = new Intl.DateTimeFormat("en-US", {
      month: "short",
      timeZone: tz,
    }).format(date);
    const shortYear = new Intl.DateTimeFormat("en-US", {
      year: "2-digit",
      timeZone: tz,
    }).format(date);
    const day = new Intl.DateTimeFormat("en-US", {
      day: "numeric",
      timeZone: tz,
    }).format(date);
    const year = new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      timeZone: tz,
    }).format(date);
    return { month: `${shortMonth}, ${shortYear}`, day, year };
  } catch {
    const iso = date.toISOString();
    return {
      month: `${iso.slice(5, 7)}, ${iso.slice(2, 4)}`,
      day: iso.slice(8, 10),
      year: iso.slice(0, 4),
    };
  }
}

/**
 * Returns today's start-of-day UTC Date matching the calendar date in the shop's timezone,
 * used for consistent date-only comparisons (upcoming events, overdue tasks).
 */
export function getShopTodayStartUtc(
  ianaTimezone: string | null | undefined,
  now = new Date(),
): Date {
  let ymd: string;
  const tz = ianaTimezone || "UTC";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone: tz,
    }).formatToParts(now);
    const year = parts.find((p) => p.type === "year")?.value ?? "1970";
    const month = parts.find((p) => p.type === "month")?.value ?? "01";
    const day = parts.find((p) => p.type === "day")?.value ?? "01";
    ymd = `${year}-${month}-${day}`;
  } catch {
    ymd = now.toISOString().slice(0, 10);
  }
  return new Date(`${ymd}T00:00:00.000Z`);
}

/**
 * Returns YYYY-MM-DD calendar key in UTC for stored Event calendar dates.
 */
export function getUtcDateKey(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return date.toISOString().slice(0, 10);
}

/**
 * Returns full UTC day bounds [00:00:00.000Z, 23:59:59.999Z] for matching calendar dates.
 */
export function getUtcDayBounds(date: Date | string): { dayStart: Date; dayEnd: Date } {
  const ymd = getUtcDateKey(date);
  return {
    dayStart: new Date(`${ymd}T00:00:00.000Z`),
    dayEnd: new Date(`${ymd}T23:59:59.999Z`),
  };
}

export const BOOKING_STATUS_LABELS: Record<string, string> = {
  PENDING: "Pending",
  CONFIRMED: "Confirmed",
  CANCELLED: "Cancelled",
};

export const EVENT_STATUS_LABELS: Record<string, string> = {
  NEW: "New",
  CONFIRMED: "Confirmed",
  IN_PROGRESS: "In Progress",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

export const VENDOR_CATEGORY_LABELS: Record<string, string> = {
  PHOTOGRAPHER: "Photographer",
  DECORATOR: "Decorator",
  CATERER: "Caterer",
  DJ: "DJ",
  FLORIST: "Florist",
  MAKEUP_ARTIST: "Makeup Artist",
  TRANSPORTATION: "Transportation",
  OTHER: "Other",
};

export const TASK_PRIORITY_LABELS: Record<string, string> = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
};

export const TASK_STATUS_LABELS: Record<string, string> = {
  TODO: "To Do",
  IN_PROGRESS: "In Progress",
  COMPLETED: "Completed",
};

export const EXPENSE_CATEGORY_LABELS: Record<string, string> = {
  DECORATION: "Decoration",
  CATERING: "Catering",
  PHOTOGRAPHY: "Photography",
  TRANSPORTATION: "Transportation",
  VENUE: "Venue",
  OTHER: "Other",
};

export function mapVendorCategoryToExpenseCategory(category: string): string {
  switch (category) {
    case "PHOTOGRAPHER":
      return "PHOTOGRAPHY";
    case "DECORATOR":
    case "FLORIST":
      return "DECORATION";
    case "CATERER":
      return "CATERING";
    case "TRANSPORTATION":
      return "TRANSPORTATION";
    default:
      return "OTHER";
  }
}
