import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import type { Prisma, TaskPriority, TaskStatus } from "@prisma/client";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import {
  getShopTodayStartUtc,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
} from "../lib/format";
import { ListFiltersBar } from "../components/ListFiltersBar";
import {
  OverdueBadge,
  TaskPriorityBadge,
  TaskStatusBadge,
} from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { EmptyStateCard } from "../components/EmptyStateCard";

const VALID_STATUSES = new Set(Object.keys(TASK_STATUS_LABELS));
const VALID_PRIORITIES = new Set(Object.keys(TASK_PRIORITY_LABELS));

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const statusParam = url.searchParams.get("status")?.trim() ?? "";
  const priorityParam = url.searchParams.get("priority")?.trim() ?? "";
  const eventIdParam = url.searchParams.get("eventId")?.trim() ?? "";

  const where: Prisma.TaskWhereInput = { shopId: shop.id };
  if (VALID_STATUSES.has(statusParam)) {
    where.status = statusParam as TaskStatus;
  }
  if (VALID_PRIORITIES.has(priorityParam)) {
    where.priority = priorityParam as TaskPriority;
  }
  if (eventIdParam) {
    where.eventId = eventIdParam;
  }
  if (q) {
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
      { event: { name: { contains: q, mode: "insensitive" } } },
    ];
  }

  const todayStart = getShopTodayStartUtc(shop.ianaTimezone);

  const [events, tasks] = await Promise.all([
    prisma.event.findMany({
      where: { shopId: shop.id },
      orderBy: { eventDate: "asc" },
      select: { id: true, name: true },
    }),
    prisma.task.findMany({
      where,
      orderBy: { dueDate: "asc" },
      include: { event: { select: { id: true, name: true } } },
    }),
  ]);

  const serialized = tasks.map((t) => ({
    id: t.id,
    title: t.title,
    description: t.description,
    eventId: t.event.id,
    eventName: t.event.name,
    dueDate: t.dueDate.toISOString(),
    priority: t.priority,
    status: t.status,
    isOverdue: t.status !== "COMPLETED" && t.dueDate < todayStart,
  }));

  return {
    shop,
    events,
    filters: { q, status: statusParam, priority: priorityParam, eventId: eventIdParam },
    overdueTasks: serialized.filter((t) => t.isOverdue),
    tasks: serialized,
  };
};

export default function TasksPage() {
  const { shop, events, filters, overdueTasks, tasks } = useLoaderData<typeof loader>();
  const hasActiveFilters = Boolean(
    filters.q || filters.status || filters.priority || filters.eventId,
  );

  return (
    <s-page heading="Tasks" inlineSize="large">
      <s-section heading="Overdue Tasks">
        {overdueTasks.length === 0 ? (
          <EmptyStateCard
            heading="No overdue tasks"
            subheading="Tasks whose due date has passed (in your store's timezone) and are not Completed appear here."
          />
        ) : (
          <s-table variant="auto">
            <s-table-header-row>
              <s-table-header>Task</s-table-header>
              <s-table-header>Related Event</s-table-header>
              <s-table-header>Due Date</s-table-header>
              <s-table-header>Priority</s-table-header>
              <s-table-header>Status</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {overdueTasks.map((t) => (
                <s-table-row key={t.id}>
                  <s-table-cell>{t.title}</s-table-cell>
                  <s-table-cell>
                    <s-link href={`/app/events/${t.eventId}`}>{t.eventName}</s-link>
                  </s-table-cell>
                  <s-table-cell>
                    <s-stack direction="inline" gap="small-100" alignItems="center">
                      <DateDisplay value={t.dueDate} ianaTimezone={shop.ianaTimezone} />
                      <OverdueBadge />
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    <TaskPriorityBadge priority={t.priority} />
                  </s-table-cell>
                  <s-table-cell>
                    <TaskStatusBadge status={t.status} />
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>

      <s-section heading="All Tasks">
        <s-stack direction="block" gap="base">
          <ListFiltersBar
            action="/app/tasks"
            searchPlaceholder="Search task title or event..."
            searchValue={filters.q}
            clearHref="/app/tasks"
            hasActiveFilters={hasActiveFilters}
          >
            <s-select name="eventId" label="Event" value={filters.eventId}>
              <s-option value="">All events</s-option>
              {events.map((ev) => (
                <s-option key={ev.id} value={ev.id}>
                  {ev.name}
                </s-option>
              ))}
            </s-select>
            <s-select name="status" label="Status" value={filters.status}>
              <s-option value="">All statuses</s-option>
              {Object.entries(TASK_STATUS_LABELS).map(([val, label]) => (
                <s-option key={val} value={val}>
                  {label}
                </s-option>
              ))}
            </s-select>
            <s-select name="priority" label="Priority" value={filters.priority}>
              <s-option value="">All priorities</s-option>
              {Object.entries(TASK_PRIORITY_LABELS).map(([val, label]) => (
                <s-option key={val} value={val}>
                  {label}
                </s-option>
              ))}
            </s-select>
          </ListFiltersBar>

          {tasks.length === 0 ? (
            <EmptyStateCard
              heading="No tasks found"
              subheading={
                hasActiveFilters
                  ? "No tasks match your current filters."
                  : "Task creation and status updates will be activated in Phase 4."
              }
              actionLabel={hasActiveFilters ? "Clear filters" : undefined}
              actionHref={hasActiveFilters ? "/app/tasks" : undefined}
            />
          ) : (
            <s-table variant="auto">
              <s-table-header-row>
                <s-table-header>Task</s-table-header>
                <s-table-header>Related Event</s-table-header>
                <s-table-header>Due Date</s-table-header>
                <s-table-header>Priority</s-table-header>
                <s-table-header>Status</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {tasks.map((t) => (
                  <s-table-row key={t.id}>
                    <s-table-cell>{t.title}</s-table-cell>
                    <s-table-cell>
                      <s-link href={`/app/events/${t.eventId}`}>{t.eventName}</s-link>
                    </s-table-cell>
                    <s-table-cell>
                      <s-stack direction="inline" gap="small-100" alignItems="center">
                        <DateDisplay value={t.dueDate} ianaTimezone={shop.ianaTimezone} />
                        {t.isOverdue ? <OverdueBadge /> : null}
                      </s-stack>
                    </s-table-cell>
                    <s-table-cell>
                      <TaskPriorityBadge priority={t.priority} />
                    </s-table-cell>
                    <s-table-cell>
                      <TaskStatusBadge status={t.status} />
                    </s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          )}
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
