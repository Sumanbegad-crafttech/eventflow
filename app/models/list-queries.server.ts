import type { EventStatus, Prisma, TaskPriority, TaskStatus } from "@prisma/client";
import {
  EVENT_STATUS_LABELS,
  getShopTodayStartUtc,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
} from "../lib/format";

export type SortDirection = "asc" | "desc";

const VALID_EVENT_STATUSES = new Set(Object.keys(EVENT_STATUS_LABELS));
const VALID_TASK_STATUSES = new Set(Object.keys(TASK_STATUS_LABELS));
const VALID_TASK_PRIORITIES = new Set(Object.keys(TASK_PRIORITY_LABELS));

export function parseSortDirection(
  value: string | null | undefined,
  defaultDir: SortDirection,
): SortDirection {
  if (value === "asc" || value === "desc") {
    return value;
  }
  return defaultDir;
}

export function buildEventsListQuery(params: {
  shopId: string;
  ianaTimezone: string | null | undefined;
  q?: string;
  status?: string;
  upcoming?: string;
  eventType?: string;
  from?: string;
  to?: string;
  sort?: string;
  now?: Date;
}) {
  const q = params.q?.trim() ?? "";
  const status = params.status?.trim() ?? "";
  const upcoming = params.upcoming?.trim() === "1";
  const eventType = params.eventType?.trim() ?? "";
  const from = params.from?.trim() ?? "";
  const to = params.to?.trim() ?? "";
  const sort = parseSortDirection(params.sort, "asc");

  const where: Prisma.EventWhereInput = { shopId: params.shopId };

  if (VALID_EVENT_STATUSES.has(status)) {
    where.status = status as EventStatus;
  } else if (upcoming) {
    where.status = { notIn: ["COMPLETED", "CANCELLED"] };
  }

  if (eventType) {
    where.eventType = { contains: eventType, mode: "insensitive" };
  }

  const todayStart = upcoming
    ? getShopTodayStartUtc(params.ianaTimezone ?? "UTC", params.now)
    : null;
  const fromDate = from ? new Date(`${from}T00:00:00.000Z`) : null;
  const effectiveGte =
    todayStart && fromDate
      ? todayStart > fromDate
        ? todayStart
        : fromDate
      : (todayStart ?? fromDate);

  if (effectiveGte || to) {
    where.eventDate = {
      ...(effectiveGte ? { gte: effectiveGte } : {}),
      ...(to ? { lte: new Date(`${to}T23:59:59.999Z`) } : {}),
    };
  }

  if (q) {
    where.OR = [
      { name: { contains: q, mode: "insensitive" } },
      { eventLocation: { contains: q, mode: "insensitive" } },
      { customer: { fullName: { contains: q, mode: "insensitive" } } },
    ];
  }

  const orderBy: Prisma.EventOrderByWithRelationInput[] = [
    { eventDate: sort },
    { createdAt: "desc" },
  ];

  return { where, orderBy, upcoming, sort };
}

export function buildBookingsOrderBy(
  sortInput: string | null | undefined,
): { orderBy: Prisma.BookingOrderByWithRelationInput[]; sort: SortDirection } {
  const sort = parseSortDirection(sortInput, "asc");
  return {
    sort,
    orderBy: [
      { eventDate: { sort, nulls: "last" } },
      { createdAt: "desc" },
    ],
  };
}

export function buildExpensesOrderBy(
  sortInput: string | null | undefined,
): { orderBy: Prisma.ExpenseOrderByWithRelationInput[]; sort: SortDirection } {
  const sort = parseSortDirection(sortInput, "desc");
  return {
    sort,
    orderBy: [{ expenseDate: sort }, { createdAt: "desc" }],
  };
}

export function buildTasksWhere(params: {
  shopId: string;
  q?: string;
  status?: string;
  priority?: string;
  eventId?: string;
}): Prisma.TaskWhereInput {
  const q = params.q?.trim() ?? "";
  const status = params.status?.trim() ?? "";
  const priority = params.priority?.trim() ?? "";
  const eventId = params.eventId?.trim() ?? "";

  const where: Prisma.TaskWhereInput = { shopId: params.shopId };
  if (status === "OPEN") {
    where.status = { in: ["TODO", "IN_PROGRESS"] };
  } else if (VALID_TASK_STATUSES.has(status)) {
    where.status = status as TaskStatus;
  }

  if (VALID_TASK_PRIORITIES.has(priority)) {
    where.priority = priority as TaskPriority;
  }
  if (eventId) {
    where.eventId = eventId;
  }
  if (q) {
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
      { event: { name: { contains: q, mode: "insensitive" } } },
    ];
  }

  return where;
}

export function sortTasksPendingFirst<T extends { status: string; dueDate: Date }>(
  tasks: T[],
  sortDir: SortDirection = "asc",
): T[] {
  const factor = sortDir === "desc" ? -1 : 1;
  return [...tasks].sort((a, b) => {
    const aCompleted = a.status === "COMPLETED" ? 1 : 0;
    const bCompleted = b.status === "COMPLETED" ? 1 : 0;
    if (aCompleted !== bCompleted) {
      return aCompleted - bCompleted;
    }
    return (a.dueDate.getTime() - b.dueDate.getTime()) * factor;
  });
}
