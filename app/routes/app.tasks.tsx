import { useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Link, useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import type { TaskPriority, TaskStatus } from "@prisma/client";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import {
  buildTasksWhere,
  normalizeTaskSort,
  sortTasks,
} from "../models/list-queries.server";
import { createTask, deleteTask, updateTask, updateTaskStatus } from "../models/task.server";
import { parseFormWithSchema, taskFormSchema, taskStatusEnum } from "../lib/validation.server";
import { getRelativeDueLabel } from "../lib/display-helpers";
import {
  getShopTodayStartUtc,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
} from "../lib/format";
import { FilterSelectField, ListFiltersBar } from "../components/ListFiltersBar";
import {
  countActiveExtraFilters,
  findActiveTabId,
  formatResultRange,
  type ActiveFilterChip,
  type StatusTabItem,
} from "../lib/filter-controls";
import {
  OverdueBadge,
  TaskPriorityBadge,
} from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { EmptyStateCard } from "../components/EmptyStateCard";
import { FormErrorBanner } from "../components/FormErrorBanner";
import { ConfirmModal } from "../components/ConfirmModal";
import { PageHeaderBand, SectionHeader } from "../components/DesignPrimitives";

interface ActionResponse {
  ok: boolean;
  intent?: string;
  toast?: string;
  formError?: string;
  fieldErrors?: Record<string, string>;
}

const TASK_TABS: StatusTabItem[] = [
  { id: "all", label: "All", params: { status: "" } },
  { id: "OPEN", label: "Pending", params: { status: "OPEN" } },
  { id: "OVERDUE", label: "Overdue", params: { status: "OVERDUE" } },
  { id: "COMPLETED", label: "Completed", params: { status: "COMPLETED" } },
];

const TASK_TAB_STATUS_LABELS: Record<string, string> = {
  OPEN: "Pending",
  PENDING: "Pending (not overdue)",
  OVERDUE: "Overdue",
  ...TASK_STATUS_LABELS,
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const statusParam = url.searchParams.get("status")?.trim() ?? "";
  const priorityParam = url.searchParams.get("priority")?.trim() ?? "";
  const eventIdParam = url.searchParams.get("eventId")?.trim() ?? "";
  const sort = normalizeTaskSort(url.searchParams.get("sort"));

  const todayStart = getShopTodayStartUtc(shop.ianaTimezone);

  const where = buildTasksWhere({
    shopId: shop.id,
    q,
    status: statusParam,
    priority: priorityParam,
    eventId: eventIdParam,
    todayStart,
  });

  const [events, tasks] = await Promise.all([
    prisma.event.findMany({
      where: { shopId: shop.id },
      orderBy: { eventDate: "asc" },
      select: { id: true, name: true },
    }),
    prisma.task.findMany({
      where,
      orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
      include: { event: { select: { id: true, name: true } } },
    }),
  ]);

  const orderedTasks = sortTasks(tasks, sort);
  const serialized = orderedTasks.map((t) => ({
    id: t.id,
    title: t.title,
    description: t.description ?? "",
    eventId: t.event.id,
    eventName: t.event.name,
    dueDate: t.dueDate?.toISOString() ?? null,
    dueDateYmd: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : "",
    priority: t.priority,
    status: t.status,
    isOverdue: t.status !== "COMPLETED" && t.dueDate !== null && t.dueDate < todayStart,
    relativeDueLabel: getRelativeDueLabel(t.dueDate, t.status, shop.ianaTimezone),
  }));

  return {
    shop,
    events,
    filters: { q, status: statusParam, priority: priorityParam, eventId: eventIdParam, sort },
    overdueTasks: serialized.filter((t) => t.isOverdue),
    tasks: serialized,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const formData = await request.formData();
  const intent = String(formData.get("intent") ?? "");

  if (intent === "delete") {
    const taskId = String(formData.get("taskId") ?? "").trim();
    const ok = await deleteTask(shop.id, taskId);
    if (!ok) {
      return Response.json(
        { ok: false, intent, formError: "Task not found." } satisfies ActionResponse,
        { status: 404 },
      );
    }
    return Response.json({ ok: true, intent, toast: "Task deleted." } satisfies ActionResponse);
  }

  if (intent === "updateStatus") {
    const taskId = String(formData.get("taskId") ?? "").trim();
    const source = String(formData.get("source") ?? "").trim();
    const parsedStatus = taskStatusEnum.safeParse(String(formData.get("status") ?? ""));
    if (!parsedStatus.success) {
      return Response.json(
        { ok: false, intent, formError: "Invalid task status." } satisfies ActionResponse,
        { status: 400 },
      );
    }
    const existing = await prisma.task.findFirst({
      where: { id: taskId, shopId: shop.id },
      select: { id: true, status: true },
    });
    if (!existing) {
      return Response.json(
        { ok: false, intent, formError: "Task not found." } satisfies ActionResponse,
        { status: 404 },
      );
    }
    if (
      existing.status === "COMPLETED" &&
      parsedStatus.data !== "COMPLETED" &&
      source !== "dashboard"
    ) {
      return Response.json(
        {
          ok: false,
          intent,
          formError:
            "Completed tasks are locked in the list. Open the task and click \"Mark as not done\" to reopen it.",
        } satisfies ActionResponse,
        { status: 409 },
      );
    }
    const ok = await updateTaskStatus(shop.id, taskId, parsedStatus.data as TaskStatus);
    if (!ok) {
      return Response.json(
        { ok: false, intent, formError: "Task not found." } satisfies ActionResponse,
        { status: 404 },
      );
    }
    return Response.json({
      ok: true,
      intent,
      toast: parsedStatus.data === "COMPLETED" ? "Task marked done." : "Task marked pending.",
    } satisfies ActionResponse);
  }

  if (intent === "reopenTask") {
    const taskId = String(formData.get("taskId") ?? "").trim();
    const ok = await updateTaskStatus(shop.id, taskId, "TODO");
    if (!ok) {
      return Response.json(
        { ok: false, intent, formError: "Task not found." } satisfies ActionResponse,
        { status: 404 },
      );
    }
    return Response.json({
      ok: true,
      intent,
      toast: "Task marked as not done.",
    } satisfies ActionResponse);
  }

  const parsed = parseFormWithSchema(formData, taskFormSchema);
  if (!parsed.ok) {
    return Response.json(
      {
        ok: false,
        intent,
        formError: parsed.formError,
        fieldErrors: parsed.fieldErrors,
      } satisfies ActionResponse,
      { status: 400 },
    );
  }

  if (intent === "create") {
    const created = await createTask(shop.id, parsed.data);
    if (!created) {
      return Response.json(
        { ok: false, intent, formError: "Selected event not found." } satisfies ActionResponse,
        { status: 404 },
      );
    }
    return Response.json({ ok: true, intent, toast: "Task created." } satisfies ActionResponse);
  }

  if (intent === "update") {
    const taskId = String(formData.get("taskId") ?? "").trim();
    const updated = await updateTask(shop.id, taskId, parsed.data);
    if (!updated) {
      return Response.json(
        { ok: false, intent, formError: "Task or selected event not found." } satisfies ActionResponse,
        { status: 404 },
      );
    }
    return Response.json({ ok: true, intent, toast: "Task updated." } satisfies ActionResponse);
  }

  return Response.json(
    { ok: false, formError: "Unsupported action." } satisfies ActionResponse,
    { status: 400 },
  );
};

interface SerializedTaskRow {
  id: string;
  title: string;
  description: string;
  eventId: string;
  eventName: string;
  dueDate: string | null;
  dueDateYmd: string;
  priority: TaskPriority;
  status: TaskStatus;
  isOverdue: boolean;
  relativeDueLabel: string | null;
}

function TaskRowItem({
  task,
  index,
  ianaTimezone,
  onEdit,
  onActionError,
}: {
  task: SerializedTaskRow;
  index: number;
  ianaTimezone: string | null | undefined;
  onEdit: (task: SerializedTaskRow) => void;
  onActionError: (message: string | null) => void;
}) {
  const rowFetcher = useFetcher<ActionResponse>();
  const shopify = useAppBridge();

  useEffect(() => {
    if (rowFetcher.state !== "idle") return;
    if (rowFetcher.data?.ok && rowFetcher.data.toast) {
      onActionError(null);
      shopify.toast.show(rowFetcher.data.toast);
    } else if (rowFetcher.data && !rowFetcher.data.ok && rowFetcher.data.formError) {
      onActionError(rowFetcher.data.formError);
      shopify.toast.show(rowFetcher.data.formError, { isError: true });
    }
  }, [rowFetcher.state, rowFetcher.data, shopify, onActionError]);

  const submittedStatus = rowFetcher.formData?.get("status");
  const displayStatus =
    typeof submittedStatus === "string" && submittedStatus ? submittedStatus : task.status;
  const isDone = displayStatus === "COMPLETED";
  const isOverdue = task.isOverdue && !isDone;

  return (
    <tr
      className={`ef-tasks-tr ${isOverdue ? "ef-tasks-tr--overdue" : ""} ${isDone ? "ef-tasks-tr--done" : ""}`}
    >
      <td className="ef-task-col-num ef-tabular">#{index + 1}</td>

      <td className="ef-task-col-title">
        <button
          type="button"
          className={`ef-task-title-btn ${isDone ? "ef-strikethrough ef-muted" : ""}`}
          onClick={() => onEdit(task)}
          title={`Open "${task.title}"`}
        >
          {task.title}
        </button>

        <div className="ef-task-mobile-meta">
          <span className="ef-tabular ef-muted">#{index + 1}</span>
          <Link to={`/app/events/${task.eventId}`} className="ef-task-event-link">
            {task.eventName}
          </Link>
          <span className={`ef-task-due ${isOverdue ? "ef-task-due--overdue" : ""}`}>
            <DateDisplay value={task.dueDate} ianaTimezone={ianaTimezone} />
            {task.relativeDueLabel ? <span>({task.relativeDueLabel})</span> : null}
          </span>
          {!isDone ? (
            isOverdue ? (
              <OverdueBadge />
            ) : (
              <s-badge tone="neutral" icon="clock">
                Pending
              </s-badge>
            )
          ) : null}
        </div>
      </td>

      <td className="ef-task-col-event">
        <Link to={`/app/events/${task.eventId}`} className="ef-task-event-link">
          {task.eventName}
        </Link>
      </td>

      <td className="ef-task-col-due">
        <span className={`ef-task-due ${isOverdue ? "ef-task-due--overdue" : ""}`}>
          <DateDisplay value={task.dueDate} ianaTimezone={ianaTimezone} />
          {task.relativeDueLabel ? <span>({task.relativeDueLabel})</span> : null}
        </span>
      </td>

      <td className="ef-task-col-priority">
        <TaskPriorityBadge priority={task.priority} />
      </td>

      <td className="ef-task-col-status">
        {isDone ? (
          <span className="ef-muted">—</span>
        ) : isOverdue ? (
          <OverdueBadge />
        ) : (
          <s-badge tone="neutral" icon="clock">
            Pending
          </s-badge>
        )}
      </td>

      <td className="ef-task-col-done">
        {isDone ? (
          <span
            className="ef-task-done-control ef-task-done-control--locked"
            title="Completed. Open task to mark as not done."
            aria-label={`${task.title} completed and locked`}
          >
            <input
              type="checkbox"
              className="ef-task-checkbox"
              checked
              disabled
              readOnly
              aria-label={`${task.title} completed (locked)`}
            />
            <s-icon type="lock" size="small" />
          </span>
        ) : (
          <label className="ef-task-done-control" title="Mark task done">
            <input
              type="checkbox"
              className="ef-task-checkbox"
              checked={false}
              disabled={rowFetcher.state !== "idle"}
              aria-label={`Mark ${task.title} done`}
              onChange={(e) => {
                if (!e.currentTarget.checked) return;
                onActionError(null);
                rowFetcher.submit(
                  { intent: "updateStatus", taskId: task.id, status: "COMPLETED" },
                  { method: "post" },
                );
              }}
            />
            <span>Done</span>
          </label>
        )}
      </td>
    </tr>
  );
}

export default function TasksPage() {
  const { shop, events, filters, overdueTasks, tasks } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionResponse>();
  const shopify = useAppBridge();

  const [eventFilter, setEventFilter] = useState(filters.eventId);
  const [priorityFilter, setPriorityFilter] = useState(filters.priority);
  const [rowActionError, setRowActionError] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const formCardRef = useRef<HTMLDivElement | null>(null);
  const [eventId, setEventId] = useState(events[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [priority, setPriority] = useState("MEDIUM");
  const [status, setStatus] = useState("TODO");
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string } | null>(null);

  useEffect(() => {
    setEventFilter(filters.eventId);
    setPriorityFilter(filters.priority);
  }, [filters.eventId, filters.priority]);

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) {
      if (fetcher.data.toast) shopify.toast.show(fetcher.data.toast);
      if (
        fetcher.data.intent === "create" ||
        fetcher.data.intent === "update" ||
        fetcher.data.intent === "reopenTask"
      ) {
        setShowForm(false);
        setEditingId(null);
        setTitle("");
        setDescription("");
        setDueDate("");
      }
      if (fetcher.data.intent === "delete") {
        setDeleteTarget(null);
        setShowForm(false);
        setEditingId(null);
      }
    }
  }, [fetcher.state, fetcher.data, shopify]);

  const isSubmitting = fetcher.state !== "idle";
  const fieldErrors = fetcher.data && !fetcher.data.ok ? fetcher.data.fieldErrors : undefined;
  const hasActiveFilters = Boolean(
    filters.q || filters.status || filters.priority || filters.eventId,
  );
  const extraFilterCount = countActiveExtraFilters([filters.eventId, filters.priority]);
  const activeTabId =
    findActiveTabId(TASK_TABS, { status: filters.status }) ?? (filters.status ? undefined : "all");
  const eventNameById = new Map(events.map((ev) => [ev.id, ev.name]));
  const chips: ActiveFilterChip[] = [
    ...(filters.q ? [{ key: "q", label: "Search", valueLabel: filters.q, clearKeys: ["q"] }] : []),
    ...(filters.status
      ? [
          {
            key: "status",
            label: "Status",
            valueLabel: TASK_TAB_STATUS_LABELS[filters.status] ?? filters.status,
            clearKeys: ["status"],
          },
        ]
      : []),
    ...(filters.eventId
      ? [
          {
            key: "eventId",
            label: "Event",
            valueLabel: eventNameById.get(filters.eventId) ?? filters.eventId,
            clearKeys: ["eventId"],
          },
        ]
      : []),
    ...(filters.priority
      ? [
          {
            key: "priority",
            label: "Priority",
            valueLabel: TASK_PRIORITY_LABELS[filters.priority] ?? filters.priority,
            clearKeys: ["priority"],
          },
        ]
      : []),
  ];

  const openCreateForm = () => {
    setEditingId(null);
    setEventId(events[0]?.id ?? "");
    setTitle("");
    setDescription("");
    setDueDate("");
    setPriority("MEDIUM");
    setStatus("TODO");
    setShowForm(true);
  };

  const openEditForm = (t: (typeof tasks)[number]) => {
    setEditingId(t.id);
    setEventId(t.eventId);
    setTitle(t.title);
    setDescription(t.description);
    setDueDate(t.dueDateYmd);
    setPriority(t.priority);
    setStatus(t.status);
    setShowForm(true);
    requestAnimationFrame(() => {
      const reduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      formCardRef.current?.scrollIntoView({
        behavior: reduced ? "auto" : "smooth",
        block: "nearest",
      });
    });
  };

  const submitForm = (entries: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(entries)) fd.set(k, v);
    fetcher.submit(fd, { method: "post" });
  };

  const renderTaskRows = (rows: typeof tasks) => (
    <div className="ef-tasks-table-wrap">
      <table className="ef-tasks-table">
        <thead>
          <tr>
            <th className="ef-task-col-num">#</th>
            <th className="ef-task-col-title">Task</th>
            <th className="ef-task-col-event">Event</th>
            <th className="ef-task-col-due">Due date</th>
            <th className="ef-task-col-priority">Priority</th>
            <th className="ef-task-col-status">Status</th>
            <th className="ef-task-col-done">Done</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t, idx) => (
            <TaskRowItem
              key={t.id}
              task={t}
              index={idx}
              ianaTimezone={shop.ianaTimezone}
              onEdit={openEditForm}
              onActionError={setRowActionError}
            />
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <s-page heading="Tasks" inlineSize="large">
      {fetcher.data && !fetcher.data.ok ? (
        <FormErrorBanner message={fetcher.data.formError} />
      ) : null}
      {rowActionError ? <FormErrorBanner message={rowActionError} /> : null}

      <s-stack direction="block" gap="base">
        <PageHeaderBand
          eyebrow="Tasks"
          title="Tasks & Deadlines"
          subtitle="Track overdue items first, manage priorities, and complete event milestones"
          primaryAction={
            events.length > 0
              ? { label: "Add Task", icon: "plus", onClick: openCreateForm }
              : { label: "Create Event First", icon: "plus", href: "/app/events/new" }
          }
        />

        {showForm ? (
          <div ref={formCardRef} className="ef-card">
            <s-stack direction="block" gap="base">
              <SectionHeader
                title={editingId ? "Edit Task" : "Add New Task"}
                subtitle="Assign task deadlines, priorities, and linked event"
                icon="clipboard-checklist"
              />
              <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
                <s-text-field
                  label="Task Title"
                  autocomplete="off"
                  value={title}
                  onInput={(e) => setTitle(e.currentTarget.value ?? "")}
                  error={fieldErrors?.title}
                  required
                />
                <s-select
                  label="Related Event"
                  value={eventId}
                  onChange={(e) => setEventId(e.currentTarget.value ?? "")}
                  error={fieldErrors?.eventId}
                >
                  {events.map((ev) => (
                    <s-option key={ev.id} value={ev.id}>
                      {ev.name}
                    </s-option>
                  ))}
                </s-select>
                <s-date-field
                  label="Due Date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.currentTarget.value ?? "")}
                  error={fieldErrors?.dueDate}
                  details="Leave blank for no due date"
                />
                <s-select
                  label="Priority"
                  value={priority}
                  onChange={(e) => setPriority(e.currentTarget.value ?? "MEDIUM")}
                >
                  {Object.entries(TASK_PRIORITY_LABELS).map(([val, label]) => (
                    <s-option key={val} value={val}>
                      {label}
                    </s-option>
                  ))}
                </s-select>
                <s-select
                  label="Status"
                  value={status}
                  onChange={(e) => setStatus(e.currentTarget.value ?? "TODO")}
                >
                  {Object.entries(TASK_STATUS_LABELS).map(([val, label]) => (
                    <s-option key={val} value={val}>
                      {label}
                    </s-option>
                  ))}
                </s-select>
              </s-grid>
              <s-text-area
                label="Description"
                autocomplete="off"
                value={description}
                rows={2}
                onInput={(e) => setDescription(e.currentTarget.value ?? "")}
              />
              <s-stack direction="inline" gap="base" alignItems="center">
                <s-button
                  variant="primary"
                  icon="check-circle"
                  onClick={() =>
                    submitForm({
                      intent: editingId ? "update" : "create",
                      ...(editingId ? { taskId: editingId } : {}),
                      eventId,
                      title,
                      description,
                      dueDate,
                      priority,
                      status,
                    })
                  }
                  {...(isSubmitting ? { loading: true } : {})}
                >
                  {editingId ? "Save Changes" : "Create Task"}
                </s-button>
                {editingId && status === "COMPLETED" ? (
                  <s-button
                    variant="secondary"
                    icon="undo"
                    disabled={isSubmitting}
                    onClick={() =>
                      submitForm({
                        intent: "reopenTask",
                        taskId: editingId,
                      })
                    }
                  >
                    Mark as not done
                  </s-button>
                ) : null}
                {editingId ? (
                  <s-button
                    variant="tertiary"
                    tone="critical"
                    commandFor="delete-task-modal"
                    command="--show"
                    onClick={() =>
                      setDeleteTarget({ id: editingId, title })
                    }
                  >
                    Delete
                  </s-button>
                ) : null}
                <s-button variant="tertiary" onClick={() => setShowForm(false)}>
                  Cancel
                </s-button>
              </s-stack>
            </s-stack>
          </div>
        ) : null}

        <div className="ef-card">
          <s-stack direction="block" gap="small-200">
            <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="small-200">
              <SectionHeader
                title="Overdue Tasks"
                subtitle="Incomplete tasks past their due date in your store timezone"
                icon="alert-circle"
              />
              <s-badge
                tone={overdueTasks.length > 0 ? "critical" : "success"}
                icon={overdueTasks.length > 0 ? "alert-circle" : "check-circle"}
              >
                {overdueTasks.length} overdue
              </s-badge>
            </s-stack>
            {overdueTasks.length > 0
              ? renderTaskRows(overdueTasks)
              : null}
          </s-stack>
        </div>

        <ListFiltersBar
          action="/app/tasks"
          searchPlaceholder="Search task title or event..."
          searchValue={filters.q}
          clearHref="/app/tasks"
          hasActiveFilters={hasActiveFilters}
          tabs={TASK_TABS}
          activeTabId={activeTabId}
          hiddenParams={{ status: filters.status }}
          extraFilterCount={extraFilterCount}
          chips={chips}
          sortControl={{
            name: "sort",
            label: "Sort",
            value: filters.sort,
            options: [
              { value: "priority", label: "Priority (default)" },
              { value: "due_date", label: "Due date" },
              { value: "recent", label: "Recently added" },
            ],
          }}
          onClearChip={(keys) => {
            if (keys.includes("eventId")) setEventFilter("");
            if (keys.includes("priority")) setPriorityFilter("");
          }}
        >
          <FilterSelectField
            name="eventId"
            label="Event"
            value={eventFilter}
            committedValue={filters.eventId}
            onValueChange={setEventFilter}
          >
            <s-option value="">All events</s-option>
            {events.map((ev) => (
              <s-option key={ev.id} value={ev.id}>
                {ev.name}
              </s-option>
            ))}
          </FilterSelectField>
          <FilterSelectField
            name="priority"
            label="Priority"
            value={priorityFilter}
            committedValue={filters.priority}
            onValueChange={setPriorityFilter}
          >
            <s-option value="">All priorities</s-option>
            {Object.entries(TASK_PRIORITY_LABELS).map(([val, label]) => (
              <s-option key={val} value={val}>
                {label}
              </s-option>
            ))}
          </FilterSelectField>
        </ListFiltersBar>

        <section className="ef-card">
          <s-stack direction="block" gap="base">
            <div className="ef-result-bar">
              <s-text color="subdued">
                {formatResultRange({
                  totalCount: tasks.length,
                  page: 1,
                  pageSize: tasks.length || 1,
                  itemCount: tasks.length,
                  nounPlural: "tasks",
                })}
              </s-text>
            </div>

            {tasks.length === 0 ? (
              <EmptyStateCard
                heading="No tasks found"
                subheading={
                  hasActiveFilters
                    ? "No tasks match your current filters."
                    : events.length === 0
                      ? "Create an event first, then add tasks for that event."
                      : "Create your first event task to track deadlines."
                }
                actionLabel={
                  hasActiveFilters
                    ? "Clear filters"
                    : events.length === 0
                      ? "Create Event"
                      : "Add Task"
                }
                actionHref={
                  hasActiveFilters
                    ? "/app/tasks"
                    : events.length === 0
                      ? "/app/events/new"
                      : undefined
                }
                tone="accent"
                onAction={
                  !hasActiveFilters && events.length > 0 ? openCreateForm : undefined
                }
              />
            ) : (
              renderTaskRows(tasks)
            )}
          </s-stack>
        </section>
      </s-stack>

      <ConfirmModal
        id="delete-task-modal"
        heading="Delete Task"
        body={
          deleteTarget
            ? `Are you sure you want to permanently delete "${deleteTarget.title}"?`
            : "Are you sure you want to delete this task?"
        }
        confirmLabel="Delete Task"
        loading={isSubmitting}
        onConfirm={() =>
          deleteTarget && submitForm({ intent: "delete", taskId: deleteTarget.id })
        }
      />
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
