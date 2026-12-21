import {
  Prisma,
  type BookingStatus,
  type EventStatus,
  type ExpenseCategory,
  type PrismaClient,
  type TaskPriority,
  type TaskStatus,
} from "@prisma/client";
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

const VALID_BOOKING_STATUSES = new Set(["PENDING", "CONFIRMED", "CANCELLED"]);

export interface BookingsListRow {
  id: string;
  orderName: string;
  financialStatus: string | null;
  customerName: string;
  customerEmail: string;
  eventType: string;
  eventDate: string | null;
  packageTitle: string;
  bookingAmount: string;
  currencyCode: string;
  status: BookingStatus;
  hasMissingDetails: boolean;
  eventId: string | null;
}

interface RawBookingListRow {
  id: string;
  orderName: string | null;
  financialStatus: string | null;
  customerName: string;
  customerEmail: string;
  eventType: string;
  eventDate: Date | null;
  packageTitle: string;
  bookingAmount: Prisma.Decimal | string;
  currencyCode: string;
  status: BookingStatus;
  hasMissingDetails: boolean;
  eventId: string | null;
}

export async function listBookingsForPage(
  params: {
    shopId: string;
    q?: string;
    status?: string;
    eventType?: string;
    from?: string;
    to?: string;
    page: number;
    pageSize: number;
  },
  db: PrismaClient,
): Promise<{ totalCount: number; bookings: BookingsListRow[] }> {
  const q = params.q?.trim() ?? "";
  const statusParam = params.status?.trim() ?? "";
  const eventType = params.eventType?.trim() ?? "";
  const from = params.from?.trim() ?? "";
  const to = params.to?.trim() ?? "";
  const page = Math.max(1, params.page);
  const pageSize = Math.max(1, params.pageSize);
  const offset = (page - 1) * pageSize;

  const conditions: Prisma.Sql[] = [Prisma.sql`b."shopId" = ${params.shopId}`];

  if (statusParam === "CONVERTED") {
    conditions.push(Prisma.sql`e."id" IS NOT NULL`);
  } else if (VALID_BOOKING_STATUSES.has(statusParam)) {
    conditions.push(Prisma.sql`b."status"::text = ${statusParam}`);
    conditions.push(Prisma.sql`e."id" IS NULL`);
  }

  if (eventType) {
    conditions.push(
      Prisma.sql`STRPOS(LOWER(b."eventType"), LOWER(${eventType})) > 0`,
    );
  }

  if (from) {
    const fromDate = new Date(`${from}T00:00:00.000Z`);
    if (!Number.isNaN(fromDate.getTime())) {
      conditions.push(Prisma.sql`b."eventDate" >= ${fromDate}`);
    }
  }

  if (to) {
    const toDate = new Date(`${to}T23:59:59.999Z`);
    if (!Number.isNaN(toDate.getTime())) {
      conditions.push(Prisma.sql`b."eventDate" <= ${toDate}`);
    }
  }

  if (q) {
    conditions.push(
      Prisma.sql`(
        STRPOS(LOWER(b."customerName"), LOWER(${q})) > 0
        OR STRPOS(LOWER(b."customerEmail"), LOWER(${q})) > 0
        OR STRPOS(LOWER(b."customerPhone"), LOWER(${q})) > 0
        OR STRPOS(LOWER(COALESCE(so."orderName", '')), LOWER(${q})) > 0
      )`,
    );
  }

  const whereSql = Prisma.join(conditions, " AND ");

  const [countRows, rows] = await Promise.all([
    db.$queryRaw<Array<{ totalCount: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS "totalCount"
      FROM "Booking" b
      LEFT JOIN "ShopifyOrder" so ON so."id" = b."shopifyOrderDbId"
      LEFT JOIN "Event" e ON e."bookingId" = b."id"
      WHERE ${whereSql}
    `),
    db.$queryRaw<RawBookingListRow[]>(Prisma.sql`
      SELECT
        b."id",
        so."orderName" AS "orderName",
        so."financialStatus" AS "financialStatus",
        b."customerName",
        b."customerEmail",
        b."eventType",
        b."eventDate",
        b."packageTitle",
        b."bookingAmount",
        b."currencyCode",
        b."status"::text AS "status",
        b."hasMissingDetails",
        e."id" AS "eventId"
      FROM "Booking" b
      LEFT JOIN "ShopifyOrder" so ON so."id" = b."shopifyOrderDbId"
      LEFT JOIN "Event" e ON e."bookingId" = b."id"
      WHERE ${whereSql}
      ORDER BY
        CASE WHEN b."status"::text = 'CANCELLED' THEN 1 ELSE 0 END ASC,
        b."createdAt" DESC,
        b."id" DESC
      LIMIT ${pageSize}
      OFFSET ${offset}
    `),
  ]);

  const totalCount = countRows[0]?.totalCount ?? 0;
  return {
    totalCount,
    bookings: rows.map((b) => ({
      id: b.id,
      orderName: b.orderName ?? "Manual / Dev",
      financialStatus: b.financialStatus ?? null,
      customerName: b.customerName,
      customerEmail: b.customerEmail,
      eventType: b.eventType,
      eventDate: b.eventDate ? b.eventDate.toISOString() : null,
      packageTitle: b.packageTitle,
      bookingAmount: new Prisma.Decimal(b.bookingAmount).toFixed(2),
      currencyCode: b.currencyCode,
      status: b.status,
      hasMissingDetails: b.hasMissingDetails,
      eventId: b.eventId ?? null,
    })),
  };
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
