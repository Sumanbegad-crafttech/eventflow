import { getShopTodayStartUtc } from "./format";

export type CalendarView = "events" | "tasks" | "both";
export type CalendarTaskStatusFilter = "open" | "all" | "pending" | "overdue" | "completed";

export function normalizeCalendarView(value: string | null | undefined): CalendarView {
  const lower = (value ?? "").trim().toLowerCase();
  if (lower === "tasks" || lower === "both" || lower === "events") {
    return lower;
  }
  return "events";
}

export function normalizeCalendarTaskStatus(
  value: string | null | undefined,
): CalendarTaskStatusFilter {
  const lower = (value ?? "").trim().toLowerCase();
  if (
    lower === "all" ||
    lower === "pending" ||
    lower === "overdue" ||
    lower === "completed" ||
    lower === "open"
  ) {
    return lower;
  }
  return "open";
}

export function buildCalendarHref(params: {
  monthKey: string;
  view?: CalendarView;
  taskStatus?: CalendarTaskStatusFilter;
  includeCancelled?: boolean;
}): string {
  const qs = new URLSearchParams();
  qs.set("month", params.monthKey);
  if (params.view && params.view !== "events") {
    qs.set("view", params.view);
  }
  if (
    (params.view === "tasks" || params.view === "both") &&
    params.taskStatus &&
    params.taskStatus !== "open"
  ) {
    qs.set("taskStatus", params.taskStatus);
  }
  if (params.includeCancelled) {
    qs.set("includeCancelled", "1");
  }
  return `/app/calendar?${qs.toString()}`;
}

export interface CalendarDayCell {
  ymd: string;
  dayNumber: number;
  inCurrentMonth: boolean;
  isToday: boolean;
}

export interface CalendarMonthMeta {
  year: number;
  monthIndex: number; // 0..11
  monthKey: string; // YYYY-MM
  monthLabel: string; // e.g. "December 2026"
  prevMonthKey: string;
  nextMonthKey: string;
  currentShopMonthKey: string;
  todayYmd: string;
  monthStartUtc: Date;
  monthEndUtc: Date;
  weeks: CalendarDayCell[][];
}

function formatYearMonth(year: number, monthIndex: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
}

export function buildCalendarMonthMeta(
  monthParam: string | null | undefined,
  ianaTimezone: string | null | undefined,
  now = new Date(),
): CalendarMonthMeta {
  const todayStart = getShopTodayStartUtc(ianaTimezone, now);
  const todayYmd = todayStart.toISOString().slice(0, 10);
  const currentShopMonthKey = todayYmd.slice(0, 7);

  let year = todayStart.getUTCFullYear();
  let monthIndex = todayStart.getUTCMonth();

  const raw = (monthParam ?? "").trim();
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(raw);
  if (match) {
    year = Number.parseInt(match[1], 10);
    monthIndex = Number.parseInt(match[2], 10) - 1;
  }

  const monthKey = formatYearMonth(year, monthIndex);
  const prevDate = new Date(Date.UTC(year, monthIndex - 1, 1));
  const nextDate = new Date(Date.UTC(year, monthIndex + 1, 1));

  const monthStartUtc = new Date(Date.UTC(year, monthIndex, 1, 0, 0, 0, 0));
  const monthEndUtc = new Date(Date.UTC(year, monthIndex + 1, 0, 23, 59, 59, 999));

  const monthLabel = new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(monthStartUtc);

  const firstWeekday = monthStartUtc.getUTCDay(); // 0=Sun..6=Sat
  const daysInMonth = monthEndUtc.getUTCDate();
  const totalCells = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;

  const weeks: CalendarDayCell[][] = [];
  let currentWeek: CalendarDayCell[] = [];

  for (let cellIdx = 0; cellIdx < totalCells; cellIdx++) {
    const dayOffset = cellIdx - firstWeekday;
    const cellDate = new Date(Date.UTC(year, monthIndex, 1 + dayOffset));
    const ymd = cellDate.toISOString().slice(0, 10);
    currentWeek.push({
      ymd,
      dayNumber: cellDate.getUTCDate(),
      inCurrentMonth: cellDate.getUTCMonth() === monthIndex,
      isToday: ymd === todayYmd,
    });
    if (currentWeek.length === 7) {
      weeks.push(currentWeek);
      currentWeek = [];
    }
  }

  return {
    year,
    monthIndex,
    monthKey,
    monthLabel,
    prevMonthKey: formatYearMonth(prevDate.getUTCFullYear(), prevDate.getUTCMonth()),
    nextMonthKey: formatYearMonth(nextDate.getUTCFullYear(), nextDate.getUTCMonth()),
    currentShopMonthKey,
    todayYmd,
    monthStartUtc,
    monthEndUtc,
    weeks,
  };
}
