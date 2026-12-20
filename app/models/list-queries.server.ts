import type { EventStatus, ExpenseCategory, Prisma, TaskPriority, TaskStatus } from "@prisma/client";
import {
  EVENT_STATUS_LABELS,
  EXPENSE_CATEGORY_LABELS,
  getShopTodayStartUtc,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
} from "../lib/format";

const VALID_EVENT_STATUSES = new Set(Object.keys(EVENT_STATUS_LABELS));
const VALID_TASK_STATUSES = new Set(Object.keys(TASK_STATUS_LABELS));
const VALID_TASK_PRIORITIES = new Set(Object.keys(TASK_PRIORITY_LABELS));
const VALID_EXPENSE_CATEGORIES = new Set(Object.keys(EXPENSE_CATEGORY_LABELS));

export function buildEventsListQuery(params: {
  shopId: string;
  ianaTimezone: string | null | undefined;
  q?: string;
  status?: string;
  upcoming?: string;
  eventType?: string;
  from?: string;
  to?: string;
  now?: Date;
}) {
  const q = params.q?.trim() ?? "";
  const status = params.status?.trim() ?? "";
  const upcoming = params.upcoming?.trim() === "1";
  const eventType = params.eventType?.trim() ?? "";
  const from = params.from?.trim() ?? "";
  const to = params.to?.trim() ?? "";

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
    { eventDate: "asc" },
    { createdAt: "desc" },
  ];

  return { where, orderBy, upcoming };
}

export function buildBookingsOrderBy(): Prisma.BookingOrderByWithRelationInput[] {
  return [
    { eventDate: { sort: "asc", nulls: "last" } },
    { createdAt: "desc" },
  ];
}

export function buildExpensesOrderBy(): Prisma.ExpenseOrderByWithRelationInput[] {
  return [{ expenseDate: "desc" }, { createdAt: "desc" }];
}

export function buildVendorsOrderBy(): Prisma.VendorOrderByWithRelationInput[] {
  return [{ vendorName: "asc" }, { createdAt: "asc" }];
}

export function buildTasksWhere(params: {
  shopId: string;
  q?: string;
  status?: string;
  priority?: string;
  eventId?: string;
  todayStart?: Date;
}): Prisma.TaskWhereInput {
  const q = params.q?.trim() ?? "";
  const status = params.status?.trim() ?? "";
  const priority = params.priority?.trim() ?? "";
  const eventId = params.eventId?.trim() ?? "";

  const where: Prisma.TaskWhereInput = {
    shopId: params.shopId,
    event: { status: { not: "CANCELLED" } },
  };
  if (status === "OPEN") {
    where.status = { in: ["TODO", "IN_PROGRESS"] };
  } else if (status === "PENDING" && params.todayStart) {
    where.status = { in: ["TODO", "IN_PROGRESS"] };
    where.OR = [{ dueDate: null }, { dueDate: { gte: params.todayStart } }];
  } else if (status === "OVERDUE" && params.todayStart) {
    where.status = { not: "COMPLETED" };
    where.dueDate = { lt: params.todayStart };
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
    const searchOr: Prisma.TaskWhereInput[] = [
      { title: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
      { event: { name: { contains: q, mode: "insensitive" } } },
    ];
    if (where.OR) {
      where.AND = [{ OR: where.OR }, { OR: searchOr }];
      delete where.OR;
    } else {
      where.OR = searchOr;
    }
  }

  return where;
}

export type TaskSortOption = "due_date" | "priority" | "recent";

const TASK_PRIORITY_RANK: Record<string, number> = {
  HIGH: 0,
  MEDIUM: 1,
  LOW: 2,
};

export function normalizeTaskSort(raw?: string | null): TaskSortOption {
  const value = raw?.trim();
  if (value === "due_date") return "due_date";
  if (value === "recent") return "recent";
  return "priority";
}

function compareDueDateAsc(aDue: Date | null, bDue: Date | null): number {
  if (!aDue && !bDue) return 0;
  if (!aDue) return 1;
  if (!bDue) return -1;
  return aDue.getTime() - bDue.getTime();
}

export function sortTasksPendingFirst<T extends { status: string; dueDate: Date | null }>(
  tasks: T[],
): T[] {
  return [...tasks].sort((a, b) => {
    const aCompleted = a.status === "COMPLETED" ? 1 : 0;
    const bCompleted = b.status === "COMPLETED" ? 1 : 0;
    if (aCompleted !== bCompleted) {
      return aCompleted - bCompleted;
    }
    return compareDueDateAsc(a.dueDate, b.dueDate);
  });
}

export function sortTasks<
  T extends {
    status: string;
    dueDate: Date | null;
    priority?: string;
    createdAt?: Date;
  },
>(tasks: T[], sort: TaskSortOption): T[] {
  if (sort === "due_date") {
    return sortTasksPendingFirst(tasks);
  }

  if (sort === "priority") {
    return [...tasks].sort((a, b) => {
      const aCompleted = a.status === "COMPLETED" ? 1 : 0;
      const bCompleted = b.status === "COMPLETED" ? 1 : 0;
      if (aCompleted !== bCompleted) {
        return aCompleted - bCompleted;
      }
      const aRank = TASK_PRIORITY_RANK[a.priority ?? "MEDIUM"] ?? 1;
      const bRank = TASK_PRIORITY_RANK[b.priority ?? "MEDIUM"] ?? 1;
      if (aRank !== bRank) {
        return aRank - bRank;
      }
      const dueDiff = compareDueDateAsc(a.dueDate, b.dueDate);
      if (dueDiff !== 0) {
        return dueDiff;
      }
      if (a.createdAt && b.createdAt) {
        return a.createdAt.getTime() - b.createdAt.getTime();
      }
      return 0;
    });
  }

  // "recent": newest createdAt first, tie-breaking by dueDate asc
  return [...tasks].sort((a, b) => {
    const aTime = a.createdAt ? a.createdAt.getTime() : 0;
    const bTime = b.createdAt ? b.createdAt.getTime() : 0;
    if (aTime !== bTime) {
      return bTime - aTime;
    }
    return compareDueDateAsc(a.dueDate, b.dueDate);
  });
}

export function buildExpensesListWhere(params: {
  shopId: string;
  q?: string;
  category?: string;
  eventId?: string;
  vendorId?: string;
  from?: string;
  to?: string;
}): Prisma.ExpenseWhereInput {
  const q = params.q?.trim() ?? "";
  const category = params.category?.trim() ?? "";
  const eventId = params.eventId?.trim() ?? "";
  const vendorId = params.vendorId?.trim() ?? "";
  const from = params.from?.trim() ?? "";
  const to = params.to?.trim() ?? "";

  const where: Prisma.ExpenseWhereInput = { shopId: params.shopId };
  if (VALID_EXPENSE_CATEGORIES.has(category)) {
    where.category = category as ExpenseCategory;
  }
  if (eventId) {
    where.eventId = eventId;
  }
  if (vendorId) {
    where.eventVendor = { vendorId };
  }
  if (from || to) {
    where.expenseDate = {
      ...(from ? { gte: new Date(`${from}T00:00:00.000Z`) } : {}),
      ...(to ? { lte: new Date(`${to}T23:59:59.999Z`) } : {}),
    };
  }
  if (q) {
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
      { event: { name: { contains: q, mode: "insensitive" } } },
      { eventVendor: { vendor: { vendorName: { contains: q, mode: "insensitive" } } } },
    ];
  }

  return where;
}
