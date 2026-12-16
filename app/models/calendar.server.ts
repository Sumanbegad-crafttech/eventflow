import type { Prisma } from "@prisma/client";
import prisma from "../db.server";
import {
  buildCalendarMonthMeta,
  normalizeCalendarTaskStatus,
  normalizeCalendarView,
  type CalendarMonthMeta,
  type CalendarTaskStatusFilter,
  type CalendarView,
} from "../lib/calendar";
import {
  EVENT_STATUS_LABELS,
  formatDate,
  formatStartTime,
  getShopTodayStartUtc,
  TASK_STATUS_LABELS,
} from "../lib/format";
import { sortTasksPendingFirst } from "./list-queries.server";

export interface CalendarEventItem {
  id: string;
  name: string;
  eventType: string;
  eventDateIso: string;
  ymd: string;
  dateFormatted: string;
  startTimeFormatted: string | null;
  eventLocation: string;
  guestCount: number;
  status: string;
  statusLabel: string;
  customerName: string;
}

export type CalendarTaskVisualState = "pending" | "overdue" | "completed";

export interface CalendarTaskItem {
  id: string;
  title: string;
  eventId: string;
  eventName: string;
  dueDateIso: string;
  ymd: string;
  dueDateFormatted: string;
  priority: string;
  status: string;
  statusLabel: string;
  visualState: CalendarTaskVisualState;
  isOverdue: boolean;
}

export interface CalendarDataResult {
  view: CalendarView;
  taskStatus: CalendarTaskStatusFilter;
  includeCancelled: boolean;
  calendar: CalendarMonthMeta;
  events: CalendarEventItem[];
  tasks: CalendarTaskItem[];
  noDueDateTasksCount: number;
}

function buildTaskDueRangeWhere(
  monthStartUtc: Date,
  monthEndUtc: Date,
  todayStart: Date,
  taskStatus: CalendarTaskStatusFilter,
): { impossibleRange: boolean; dueDateFilter?: Prisma.DateTimeNullableFilter; statusFilter?: Prisma.EnumTaskStatusFilter | "COMPLETED" } {
  if (taskStatus === "completed") {
    return {
      impossibleRange: false,
      statusFilter: "COMPLETED",
      dueDateFilter: { gte: monthStartUtc, lte: monthEndUtc },
    };
  }
  if (taskStatus === "all") {
    return {
      impossibleRange: false,
      dueDateFilter: { gte: monthStartUtc, lte: monthEndUtc },
    };
  }
  if (taskStatus === "overdue") {
    if (todayStart <= monthStartUtc) {
      return { impossibleRange: true };
    }
    return {
      impossibleRange: false,
      statusFilter: { not: "COMPLETED" },
      dueDateFilter: { gte: monthStartUtc, lte: monthEndUtc, lt: todayStart },
    };
  }
  if (taskStatus === "pending") {
    if (todayStart > monthEndUtc) {
      return { impossibleRange: true };
    }
    const gte = todayStart > monthStartUtc ? todayStart : monthStartUtc;
    return {
      impossibleRange: false,
      statusFilter: { not: "COMPLETED" },
      dueDateFilter: { gte, lte: monthEndUtc },
    };
  }
  // "open" = Pending + Overdue
  return {
    impossibleRange: false,
    statusFilter: { not: "COMPLETED" },
    dueDateFilter: { gte: monthStartUtc, lte: monthEndUtc },
  };
}

function buildNoDueDateStatusWhere(
  taskStatus: CalendarTaskStatusFilter,
): { skip: boolean; statusFilter?: Prisma.EnumTaskStatusFilter | "COMPLETED" } {
  if (taskStatus === "overdue") {
    return { skip: true };
  }
  if (taskStatus === "completed") {
    return { skip: false, statusFilter: "COMPLETED" };
  }
  if (taskStatus === "all") {
    return { skip: false };
  }
  return { skip: false, statusFilter: { not: "COMPLETED" } };
}

/**
 * Loads month-bounded, shop-scoped Calendar events and/or tasks (strictly zero money/profit fields).
 */
export async function getCalendarPageData(params: {
  shopId: string;
  ianaTimezone: string | null | undefined;
  monthParam?: string | null;
  viewParam?: string | null;
  taskStatusParam?: string | null;
  includeCancelled?: boolean;
  db?: typeof prisma;
  now?: Date;
}): Promise<CalendarDataResult> {
  const db = params.db ?? prisma;
  const now = params.now ?? new Date();
  const view = normalizeCalendarView(params.viewParam);
  const taskStatus = normalizeCalendarTaskStatus(params.taskStatusParam);
  const includeCancelled = Boolean(params.includeCancelled);

  const calendar = buildCalendarMonthMeta(params.monthParam, params.ianaTimezone, now);
  const todayStart = getShopTodayStartUtc(params.ianaTimezone, now);

  const loadEvents = view === "events" || view === "both";
  const loadTasks = view === "tasks" || view === "both";

  const eventQuery = loadEvents
    ? db.event.findMany({
        where: {
          shopId: params.shopId,
          ...(includeCancelled ? {} : { status: { not: "CANCELLED" } }),
          eventDate: {
            gte: calendar.monthStartUtc,
            lte: calendar.monthEndUtc,
          },
        },
        orderBy: [{ eventDate: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          name: true,
          eventType: true,
          eventDate: true,
          startTime: true,
          eventLocation: true,
          guestCount: true,
          status: true,
          customer: { select: { fullName: true } },
        },
      })
    : Promise.resolve([]);

  const dueRange = buildTaskDueRangeWhere(
    calendar.monthStartUtc,
    calendar.monthEndUtc,
    todayStart,
    taskStatus,
  );
  const noDueConfig = buildNoDueDateStatusWhere(taskStatus);

  const taskEventScope: Prisma.EventWhereInput = {
    shopId: params.shopId,
    ...(includeCancelled ? {} : { status: { not: "CANCELLED" } }),
  };

  const tasksQuery =
    loadTasks && !dueRange.impossibleRange
      ? db.task.findMany({
          where: {
            shopId: params.shopId,
            event: taskEventScope,
            ...(dueRange.statusFilter ? { status: dueRange.statusFilter } : {}),
            dueDate: dueRange.dueDateFilter,
          },
          orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
          select: {
            id: true,
            title: true,
            dueDate: true,
            priority: true,
            status: true,
            eventId: true,
            event: { select: { id: true, name: true } },
          },
        })
      : Promise.resolve([]);

  const noDueCountQuery =
    loadTasks && !noDueConfig.skip
      ? db.task.count({
          where: {
            shopId: params.shopId,
            dueDate: null,
            event: taskEventScope,
            ...(noDueConfig.statusFilter ? { status: noDueConfig.statusFilter } : {}),
          },
        })
      : Promise.resolve(0);

  const [rawEvents, rawTasks, noDueDateTasksCount] = await Promise.all([
    eventQuery,
    tasksQuery,
    noDueCountQuery,
  ]);

  const events: CalendarEventItem[] = rawEvents.map((ev) => ({
    id: ev.id,
    name: ev.name,
    eventType: ev.eventType,
    eventDateIso: ev.eventDate.toISOString(),
    ymd: ev.eventDate.toISOString().slice(0, 10),
    dateFormatted: formatDate(ev.eventDate, params.ianaTimezone),
    startTimeFormatted: formatStartTime(ev.startTime, params.ianaTimezone),
    eventLocation: ev.eventLocation,
    guestCount: ev.guestCount,
    status: ev.status,
    statusLabel: EVENT_STATUS_LABELS[ev.status] ?? ev.status,
    customerName: ev.customer.fullName,
  }));

  const orderedTasks = sortTasksPendingFirst(rawTasks).filter(
    (t): t is typeof t & { dueDate: Date } => t.dueDate !== null,
  );

  const tasks: CalendarTaskItem[] = orderedTasks.map((t) => {
    const isCompleted = t.status === "COMPLETED";
    const isOverdue = !isCompleted && t.dueDate < todayStart;
    const visualState: CalendarTaskVisualState = isCompleted
      ? "completed"
      : isOverdue
        ? "overdue"
        : "pending";
    return {
      id: t.id,
      title: t.title,
      eventId: t.event.id,
      eventName: t.event.name,
      dueDateIso: t.dueDate.toISOString(),
      ymd: t.dueDate.toISOString().slice(0, 10),
      dueDateFormatted: formatDate(t.dueDate, params.ianaTimezone),
      priority: t.priority,
      status: t.status,
      statusLabel: isOverdue
        ? "Overdue"
        : (TASK_STATUS_LABELS[t.status] ?? t.status),
      visualState,
      isOverdue,
    };
  });

  return {
    view,
    taskStatus,
    includeCancelled,
    calendar,
    events,
    tasks,
    noDueDateTasksCount,
  };
}
