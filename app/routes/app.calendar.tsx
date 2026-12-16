import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useEffect, useState } from "react";
import { Link, useLoaderData, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { buildShopPlanContext } from "../models/billing.server";
import {
  buildCalendarHref,
  buildCalendarMonthMeta,
  normalizeCalendarTaskStatus,
  normalizeCalendarView,
  type CalendarTaskStatusFilter,
  type CalendarView,
} from "../lib/calendar";
import {
  getCalendarPageData,
  type CalendarEventItem,
  type CalendarTaskItem,
} from "../models/calendar.server";
import { EventStatusBadge, OverdueBadge, TaskStatusBadge } from "../components/StatusBadge";
import { EmptyStateCard } from "../components/EmptyStateCard";
import { DateBlockBadge, PageHeaderBand } from "../components/DesignPrimitives";
import { LockedFeatureCard } from "../components/PlanLock";
import {
  isShopifyAuthBounceError,
  RouteErrorState,
} from "../components/RouteErrorState";

const WEEKDAY_HEADERS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const STATUS_PILL_CLASS: Record<string, string> = {
  NEW: "ef-cal-event--new",
  CONFIRMED: "ef-cal-event--confirmed",
  IN_PROGRESS: "ef-cal-event--progress",
  COMPLETED: "ef-cal-event--completed",
  CANCELLED: "ef-cal-event--cancelled",
};

const TASK_PILL_CLASS: Record<CalendarTaskItem["visualState"], string> = {
  pending: "ef-cal-task--pending",
  overdue: "ef-cal-task--overdue",
  completed: "ef-cal-task--completed",
};

const VIEW_OPTIONS: Array<{ value: CalendarView; label: string }> = [
  { value: "events", label: "Events" },
  { value: "tasks", label: "Tasks" },
  { value: "both", label: "Both" },
];

const TASK_STATUS_OPTIONS: Array<{ value: CalendarTaskStatusFilter; label: string }> = [
  { value: "open", label: "Pending + Overdue" },
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "overdue", label: "Overdue" },
  { value: "completed", label: "Completed" },
];

type DayEntry =
  | { kind: "event"; key: string; ymd: string; event: CalendarEventItem }
  | { kind: "task"; key: string; ymd: string; task: CalendarTaskItem };

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const planContext = buildShopPlanContext(shop);
  const url = new URL(request.url);
  const monthParam = url.searchParams.get("month");
  const viewParam = url.searchParams.get("view");
  const taskStatusParam = url.searchParams.get("taskStatus");
  const includeCancelled = url.searchParams.get("includeCancelled") === "1";

  if (!planContext.features.calendar) {
    return {
      shop,
      planContext,
      locked: true as const,
      view: normalizeCalendarView(viewParam),
      taskStatus: normalizeCalendarTaskStatus(taskStatusParam),
      includeCancelled: false,
      calendar: buildCalendarMonthMeta(monthParam, shop.ianaTimezone),
      events: [] as CalendarEventItem[],
      tasks: [] as CalendarTaskItem[],
      noDueDateTasksCount: 0,
    };
  }

  const data = await getCalendarPageData({
    shopId: shop.id,
    ianaTimezone: shop.ianaTimezone,
    monthParam,
    viewParam,
    taskStatusParam,
    includeCancelled,
  });

  return {
    shop,
    planContext,
    locked: false as const,
    ...data,
  };
};

function renderTaskMarker(task: CalendarTaskItem) {
  return (
    <span className="ef-cal-task-marker" aria-hidden="true">
      {task.visualState === "completed" ? "✓" : ""}
    </span>
  );
}

function renderTaskStatusIndicator(task: CalendarTaskItem) {
  if (task.isOverdue) {
    return <OverdueBadge />;
  }
  return <TaskStatusBadge status={task.status} />;
}

export default function CalendarPage() {
  const {
    shop,
    locked,
    view,
    taskStatus,
    includeCancelled,
    calendar,
    events,
    tasks,
    noDueDateTasksCount,
  } = useLoaderData<typeof loader>();
  const [selectedYmd, setSelectedYmd] = useState<string | null>(null);

  useEffect(() => {
    setSelectedYmd(null);
  }, [calendar.monthKey, view, taskStatus, includeCancelled]);

  if (locked) {
    return (
      <s-page heading="Calendar" inlineSize="large">
        <s-stack direction="block" gap="base">
          <PageHeaderBand
            eyebrow="Schedule"
            title="Events Calendar"
            subtitle="Month Calendar view is available on the Pro plan"
            secondaryActions={[
              { label: "Events List", href: "/app/events", icon: "list-bulleted" },
            ]}
          />
          <section className="ef-card">
            <LockedFeatureCard
              title="Month Calendar view"
              description="Upgrade to Pro to view all your events on a monthly calendar with quick day drawers and schedule navigation."
              requiredPlan="Pro"
            />
          </section>
        </s-stack>
      </s-page>
    );
  }

  const showEvents = view === "events" || view === "both";
  const showTasks = view === "tasks" || view === "both";
  const maxCellItems = view === "both" ? 3 : 2;

  const eventsByYmd = new Map<string, CalendarEventItem[]>();
  for (const ev of events) {
    const list = eventsByYmd.get(ev.ymd) ?? [];
    list.push(ev);
    eventsByYmd.set(ev.ymd, list);
  }

  const tasksByYmd = new Map<string, CalendarTaskItem[]>();
  for (const task of tasks) {
    const list = tasksByYmd.get(task.ymd) ?? [];
    list.push(task);
    tasksByYmd.set(task.ymd, list);
  }

  const selectedDayEvents = selectedYmd ? eventsByYmd.get(selectedYmd) ?? [] : [];
  const selectedDayTasks = selectedYmd ? tasksByYmd.get(selectedYmd) ?? [] : [];
  const selectedDayCount = selectedDayEvents.length + selectedDayTasks.length;
  const selectedDayLabel =
    selectedDayEvents[0]?.dateFormatted ??
    selectedDayTasks[0]?.dueDateFormatted ??
    selectedYmd ??
    "";

  const agendaEntries: DayEntry[] = [
    ...events.map(
      (ev): DayEntry => ({ kind: "event", key: `ev-${ev.id}`, ymd: ev.ymd, event: ev }),
    ),
    ...tasks.map(
      (task): DayEntry => ({ kind: "task", key: `task-${task.id}`, ymd: task.ymd, task }),
    ),
  ].sort((a, b) => {
    if (a.ymd !== b.ymd) return a.ymd.localeCompare(b.ymd);
    if (a.kind !== b.kind) return a.kind === "event" ? -1 : 1;
    return 0;
  });

  const buildNavHref = (overrides: {
    monthKey?: string;
    view?: CalendarView;
    taskStatus?: CalendarTaskStatusFilter;
    includeCancelled?: boolean;
  }) =>
    buildCalendarHref({
      monthKey: overrides.monthKey ?? calendar.monthKey,
      view: overrides.view ?? view,
      taskStatus: overrides.taskStatus ?? taskStatus,
      includeCancelled: overrides.includeCancelled ?? includeCancelled,
    });

  const countLabel =
    view === "events"
      ? `${events.length} event${events.length === 1 ? "" : "s"}`
      : view === "tasks"
        ? `${tasks.length} task${tasks.length === 1 ? "" : "s"}`
        : `${events.length} event${events.length === 1 ? "" : "s"} · ${tasks.length} task${tasks.length === 1 ? "" : "s"}`;

  const totalItems = events.length + tasks.length;

  return (
    <s-page heading="Calendar" inlineSize="large">
      <s-stack direction="block" gap="base">
        <PageHeaderBand
          eyebrow="Schedule"
          title="Events Calendar"
          subtitle={`Schedule in ${shop.ianaTimezone || "store timezone"} · Non-cancelled events shown by default`}
          secondaryActions={[
            {
              label: includeCancelled ? "Hide cancelled" : "Show cancelled",
              href: buildNavHref({ includeCancelled: !includeCancelled }),
              icon: "filter",
            },
            { label: "Events List", href: "/app/events", icon: "list-bulleted" },
          ]}
          primaryAction={{
            label: "Create Event",
            href: "/app/events/new",
            icon: "plus",
          }}
        />

        <section className="ef-card ef-cal-card">
          <div className="ef-cal-shell">
            <div className="ef-cal-toolbar">
              <div className="ef-cal-nav-group">
                <s-button
                  variant="secondary"
                  icon="chevron-left"
                  href={buildNavHref({ monthKey: calendar.prevMonthKey })}
                >
                  Previous
                </s-button>
                <s-button
                  variant={calendar.monthKey === calendar.currentShopMonthKey ? "primary" : "secondary"}
                  href={buildNavHref({ monthKey: calendar.currentShopMonthKey })}
                >
                  Today
                </s-button>
                <s-button
                  variant="secondary"
                  icon="chevron-right"
                  href={buildNavHref({ monthKey: calendar.nextMonthKey })}
                >
                  Next
                </s-button>
              </div>
              <h2 className="ef-cal-month-title">{calendar.monthLabel}</h2>
              <div className="ef-cal-count-badge">
                <s-badge tone="info" icon={view === "tasks" ? "clipboard-checklist" : "calendar"}>
                  {countLabel}
                </s-badge>
              </div>
            </div>

            <div className="ef-cal-controls-row">
              <div className="ef-cal-segmented" role="navigation" aria-label="Calendar view filter">
                {VIEW_OPTIONS.map((opt) => (
                  <Link
                    key={opt.value}
                    to={buildNavHref({ view: opt.value })}
                    aria-current={view === opt.value ? "page" : undefined}
                    className={`ef-cal-seg-btn ${view === opt.value ? "ef-cal-seg-btn--active" : ""}`}
                  >
                    {opt.label}
                  </Link>
                ))}
              </div>

              {showTasks ? (
                <div className="ef-cal-task-filters" role="navigation" aria-label="Task status filter">
                  {TASK_STATUS_OPTIONS.map((opt) => (
                    <Link
                      key={opt.value}
                      to={buildNavHref({ taskStatus: opt.value })}
                      aria-current={taskStatus === opt.value ? "page" : undefined}
                      className={`ef-cal-task-filter-chip ${
                        taskStatus === opt.value ? "ef-cal-task-filter-chip--active" : ""
                      }`}
                    >
                      {opt.label}
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>

            {showTasks && noDueDateTasksCount > 0 ? (
              <p className="ef-cal-nodue-note">
                {`${noDueDateTasksCount} ${
                  noDueDateTasksCount === 1 ? "task has" : "tasks have"
                } no due date`}
              </p>
            ) : null}

            {totalItems === 0 ? (
              <EmptyStateCard
                heading={
                  view === "tasks"
                    ? `No matching tasks due in ${calendar.monthLabel}`
                    : view === "both"
                      ? `No events or matching tasks in ${calendar.monthLabel}`
                      : `No events scheduled in ${calendar.monthLabel}`
                }
                subheading={
                  view === "tasks"
                    ? "Try switching task status or jumping to another month."
                    : "Create a new event or jump to another month to view upcoming bookings."
                }
                actionLabel={view === "tasks" ? "View All Tasks" : "Create Event"}
                actionHref={view === "tasks" ? "/app/tasks" : "/app/events/new"}
                tone="accent"
              />
            ) : null}

            {/* Desktop Compact Month Grid */}
            <div className="ef-cal-desktop" role="region" aria-label={`${calendar.monthLabel} calendar`}>
              <div className="ef-cal-grid-header">
                {WEEKDAY_HEADERS.map((day) => (
                  <div key={day} className="ef-cal-weekday">
                    {day}
                  </div>
                ))}
              </div>
              <div className="ef-cal-grid">
                {calendar.weeks.flat().map((cell) => {
                  const dayEvents = showEvents ? eventsByYmd.get(cell.ymd) ?? [] : [];
                  const dayTasks = showTasks ? tasksByYmd.get(cell.ymd) ?? [] : [];
                  const dayItems: DayEntry[] = [
                    ...dayEvents.map(
                      (ev): DayEntry => ({
                        kind: "event",
                        key: `ev-${ev.id}`,
                        ymd: cell.ymd,
                        event: ev,
                      }),
                    ),
                    ...dayTasks.map(
                      (task): DayEntry => ({
                        kind: "task",
                        key: `task-${task.id}`,
                        ymd: cell.ymd,
                        task,
                      }),
                    ),
                  ];
                  const visibleItems = dayItems.slice(0, maxCellItems);
                  const hiddenCount = dayItems.length - visibleItems.length;
                  const isSelected = selectedYmd === cell.ymd;
                  return (
                    <div
                      key={cell.ymd}
                      className={`ef-cal-cell ${
                        cell.inCurrentMonth ? "" : "ef-cal-cell--outside"
                      } ${cell.isToday ? "ef-cal-cell--today" : ""} ${
                        isSelected ? "ef-cal-cell--selected" : ""
                      }`}
                    >
                      <div className="ef-cal-day-row">
                        <span className="ef-cal-day-num">{cell.dayNumber}</span>
                        {cell.isToday ? (
                          <span className="ef-cal-today-tag">Today</span>
                        ) : null}
                      </div>
                      <div className="ef-cal-day-events">
                        {visibleItems.map((entry) =>
                          entry.kind === "event" ? (
                            <Link
                              key={entry.key}
                              to={`/app/events/${entry.event.id}`}
                              className={`ef-cal-event-pill ${STATUS_PILL_CLASS[entry.event.status] ?? ""}`}
                              title={`${entry.event.name}${entry.event.startTimeFormatted ? ` (${entry.event.startTimeFormatted})` : ""} · ${entry.event.statusLabel}`}
                            >
                              <span className="ef-cal-event-dot" aria-hidden="true" />
                              <span className="ef-cal-event-title">{entry.event.name}</span>
                            </Link>
                          ) : (
                            <Link
                              key={entry.key}
                              to={`/app/events/${entry.task.eventId}`}
                              className={`ef-cal-task-pill ${TASK_PILL_CLASS[entry.task.visualState]}`}
                              title={`${entry.task.title} · ${entry.task.eventName} · ${entry.task.statusLabel}`}
                            >
                              {renderTaskMarker(entry.task)}
                              <span className="ef-cal-task-title">{entry.task.title}</span>
                              <span className="ef-cal-task-event">{entry.task.eventName}</span>
                            </Link>
                          ),
                        )}
                        {hiddenCount > 0 ? (
                          <button
                            type="button"
                            className="ef-cal-more-btn"
                            aria-expanded={isSelected}
                            onClick={() =>
                              setSelectedYmd((prev) => (prev === cell.ymd ? null : cell.ymd))
                            }
                          >
                            +{hiddenCount} more
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>

              {selectedDayCount > 0 ? (
                <div className="ef-cal-day-drawer" aria-live="polite">
                  <div className="ef-cal-day-drawer-head">
                    <span className="ef-cal-day-drawer-title">
                      {selectedDayLabel}
                      {selectedDayEvents.length > 0
                        ? ` · ${selectedDayEvents.length} event${selectedDayEvents.length === 1 ? "" : "s"}`
                        : ""}
                      {selectedDayTasks.length > 0
                        ? ` · ${selectedDayTasks.length} task${selectedDayTasks.length === 1 ? "" : "s"}`
                        : ""}
                    </span>
                    <button
                      type="button"
                      className="ef-cal-day-drawer-close"
                      onClick={() => setSelectedYmd(null)}
                    >
                      Close
                    </button>
                  </div>
                  <div className="ef-cal-day-drawer-list">
                    {selectedDayEvents.map((ev) => (
                      <Link
                        key={`drawer-ev-${ev.id}`}
                        to={`/app/events/${ev.id}`}
                        className="ef-cal-day-drawer-item"
                      >
                        <div className="ef-cal-day-drawer-main">
                          <span className="ef-cal-day-drawer-name">{ev.name}</span>
                          <span className="ef-cal-day-drawer-meta">
                            {ev.startTimeFormatted ? `${ev.startTimeFormatted} · ` : ""}
                            {ev.customerName}
                            {ev.eventLocation ? ` · ${ev.eventLocation}` : ""}
                          </span>
                        </div>
                        <EventStatusBadge status={ev.status} />
                      </Link>
                    ))}
                    {selectedDayTasks.map((task) => (
                      <Link
                        key={`drawer-task-${task.id}`}
                        to={`/app/events/${task.eventId}`}
                        className="ef-cal-day-drawer-item"
                      >
                        <div className="ef-cal-day-drawer-main">
                          <span className="ef-cal-day-drawer-name">
                            {task.visualState === "completed" ? "[x] " : "[ ] "}
                            {task.title}
                          </span>
                          <span className="ef-cal-day-drawer-meta">
                            {task.eventName}
                          </span>
                        </div>
                        {renderTaskStatusIndicator(task)}
                      </Link>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            {/* Mobile 390px Tight Agenda List */}
            <div className="ef-cal-mobile" role="region" aria-label={`${calendar.monthLabel} agenda`}>
              {agendaEntries.length > 0 ? (
                <div className="ef-cal-agenda-list">
                  {agendaEntries.map((entry) =>
                    entry.kind === "event" ? (
                      <Link
                        key={entry.key}
                        to={`/app/events/${entry.event.id}`}
                        className="ef-cal-agenda-link"
                      >
                        <div className="ef-list-card ef-cal-agenda-card">
                          <div className="ef-cal-agenda-row">
                            <div className="ef-cal-agenda-left">
                              <DateBlockBadge
                                value={entry.event.eventDateIso}
                                ianaTimezone={shop.ianaTimezone}
                              />
                              <div className="ef-cal-agenda-info">
                                <span className="ef-cal-agenda-title">{entry.event.name}</span>
                                <span className="ef-cal-agenda-meta">
                                  {entry.event.startTimeFormatted
                                    ? `${entry.event.startTimeFormatted} · `
                                    : ""}
                                  {entry.event.customerName}
                                  {entry.event.eventLocation
                                    ? ` · ${entry.event.eventLocation}`
                                    : ""}
                                </span>
                              </div>
                            </div>
                            <div className="ef-cal-agenda-status">
                              <EventStatusBadge status={entry.event.status} />
                            </div>
                          </div>
                        </div>
                      </Link>
                    ) : (
                      <Link
                        key={entry.key}
                        to={`/app/events/${entry.task.eventId}`}
                        className="ef-cal-agenda-link"
                      >
                        <div className="ef-list-card ef-cal-agenda-card">
                          <div className="ef-cal-agenda-row">
                            <div className="ef-cal-agenda-left">
                              <DateBlockBadge
                                value={entry.task.dueDateIso}
                                ianaTimezone={shop.ianaTimezone}
                              />
                              <div className="ef-cal-agenda-info">
                                <span className="ef-cal-agenda-title">
                                  {entry.task.visualState === "completed" ? "☑ " : "☐ "}
                                  {entry.task.title}
                                </span>
                                <span className="ef-cal-agenda-meta">
                                  {entry.task.eventName}
                                </span>
                              </div>
                            </div>
                            <div className="ef-cal-agenda-status">
                              {renderTaskStatusIndicator(entry.task)}
                            </div>
                          </div>
                        </div>
                      </Link>
                    ),
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </section>
      </s-stack>
    </s-page>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  if (isShopifyAuthBounceError(error)) {
    return boundary.error(error);
  }
  return (
    <RouteErrorState
      error={error}
      backHref="/app/events"
      backLabel="Back to Events"
    />
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
