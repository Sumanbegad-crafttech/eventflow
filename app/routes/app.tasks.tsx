import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import type { TaskStatus } from "@prisma/client";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import {
  buildTasksWhere,
  sortTasksPendingFirst,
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
  TaskStatusBadge,
} from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { EmptyStateCard } from "../components/EmptyStateCard";
import { FormErrorBanner } from "../components/FormErrorBanner";
import { ConfirmModal } from "../components/ConfirmModal";
import { SectionHeader } from "../components/DesignPrimitives";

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

  const orderedTasks = sortTasksPendingFirst(tasks);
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
    filters: { q, status: statusParam, priority: priorityParam, eventId: eventIdParam },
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
    const parsedStatus = taskStatusEnum.safeParse(String(formData.get("status") ?? ""));
    if (!parsedStatus.success) {
      return Response.json(
        { ok: false, intent, formError: "Invalid task status." } satisfies ActionResponse,
        { status: 400 },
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
      toast: "Task status updated.",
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

export default function TasksPage() {
  const { shop, events, filters, overdueTasks, tasks } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionResponse>();
  const shopify = useAppBridge();

  const [eventFilter, setEventFilter] = useState(filters.eventId);
  const [priorityFilter, setPriorityFilter] = useState(filters.priority);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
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
      if (fetcher.data.intent === "create" || fetcher.data.intent === "update") {
        setShowForm(false);
        setEditingId(null);
        setTitle("");
        setDescription("");
        setDueDate("");
      }
      if (fetcher.data.intent === "delete") {
        setDeleteTarget(null);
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
  };

  const submitForm = (entries: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(entries)) fd.set(k, v);
    fetcher.submit(fd, { method: "post" });
  };

  const renderTaskRows = (rows: typeof tasks, modalId: string) => (
    <s-stack direction="block" gap="small-200">
      {rows.map((t, idx) => {
        const isDone = t.status === "COMPLETED";
        return (
                <div
                  key={t.id}
                  className={`ef-list-card ${t.isOverdue ? "ef-list-card--overdue" : "ef-card--tasks"}`}
                  style={isDone ? { opacity: 0.72 } : undefined}
                >
            <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
              <s-stack direction="inline" alignItems="start" gap="small-200">
                {!isDone ? (
                  <s-button
                    variant="secondary"
                    icon="check-circle"
                    accessibilityLabel={`Mark ${t.title} complete`}
                    onClick={() =>
                      submitForm({
                        intent: "updateStatus",
                        taskId: t.id,
                        status: "COMPLETED",
                      })
                    }
                  >
                    Complete
                  </s-button>
                ) : (
                  <s-badge tone="success" icon="check-circle">
                    Done
                  </s-badge>
                )}

                <s-stack direction="block" gap="small-100">
                  <s-stack direction="inline" alignItems="center" gap="small-200">
                    <s-text color="subdued">#{idx + 1}</s-text>
                    <span className={isDone ? "ef-strikethrough ef-muted" : undefined}>
                      <s-heading>{t.title}</s-heading>
                    </span>
                    {t.isOverdue ? <OverdueBadge /> : null}
                    <TaskPriorityBadge priority={t.priority} />
                    <TaskStatusBadge status={t.status} />
                  </s-stack>

                  <s-stack direction="inline" alignItems="center" gap="base">
                    <s-stack direction="inline" alignItems="center" gap="small-100">
                      <s-icon type="calendar" size="small" />
                      <s-link href={`/app/events/${t.eventId}`}>{t.eventName}</s-link>
                    </s-stack>
                    <s-stack direction="inline" alignItems="center" gap="small-100">
                      <s-icon type="clock" size="small" />
                      <DateDisplay value={t.dueDate} ianaTimezone={shop.ianaTimezone} />
                      {t.relativeDueLabel ? (
                        <s-text color="subdued">({t.relativeDueLabel})</s-text>
                      ) : null}
                    </s-stack>
                  </s-stack>

                  {t.description ? <s-text color="subdued">{t.description}</s-text> : null}
                </s-stack>
              </s-stack>

              <s-stack direction="inline" gap="small-100">
                <s-button variant="secondary" icon="edit" onClick={() => openEditForm(t)}>
                  Edit
                </s-button>
                <s-button
                  variant="tertiary"
                  tone="critical"
                  commandFor={modalId}
                  command="--show"
                  onClick={() => setDeleteTarget({ id: t.id, title: t.title })}
                >
                  Delete
                </s-button>
              </s-stack>
            </s-stack>
          </div>
        );
      })}
    </s-stack>
  );

  return (
    <s-page heading="Tasks" inlineSize="large">
      {events.length > 0 ? (
        <s-button slot="primary-action" variant="primary" icon="plus" onClick={openCreateForm}>
          Add Task
        </s-button>
      ) : (
        <s-button slot="primary-action" variant="primary" icon="plus" href="/app/events/new">
          Create Event First
        </s-button>
      )}

      {fetcher.data && !fetcher.data.ok ? (
        <FormErrorBanner message={fetcher.data.formError} />
      ) : null}

      <s-stack direction="block" gap="base">
        <div className="ef-hero ef-card--tasks">
          <SectionHeader
            title="Tasks & Deadlines"
            subtitle="Track overdue items first, manage priorities, and complete event milestones"
            icon="clipboard-checklist"
            topic="tasks"
          />
        </div>

        {showForm ? (
          <div className="ef-card ef-card--tasks">
            <s-stack direction="block" gap="base">
              <SectionHeader
                title={editingId ? "Edit Task" : "Add New Task"}
                subtitle="Assign task deadlines, priorities, and linked event"
                icon="clipboard-checklist"
                topic="tasks"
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
              <s-stack direction="inline" gap="base">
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
                <s-button variant="tertiary" onClick={() => setShowForm(false)}>
                  Cancel
                </s-button>
              </s-stack>
            </s-stack>
          </div>
        ) : null}

        <div
          className={`ef-card ${overdueTasks.length > 0 ? "ef-card--negative" : "ef-card--positive"}`}
        >
          <s-stack direction="block" gap="small-200">
            <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="small-200">
              <SectionHeader
                title="Overdue Tasks"
                subtitle="Incomplete tasks past their due date in your store timezone"
                icon="alert-circle"
                topic={overdueTasks.length > 0 ? "expenses" : "profit"}
              />
              <s-badge
                tone={overdueTasks.length > 0 ? "critical" : "success"}
                icon={overdueTasks.length > 0 ? "alert-circle" : "check-circle"}
              >
                {overdueTasks.length} overdue
              </s-badge>
            </s-stack>
            {overdueTasks.length > 0
              ? renderTaskRows(overdueTasks, "delete-task-modal")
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
          topic="tasks"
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

        <section className="ef-card ef-card--tasks">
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
                tone="warning"
                onAction={
                  !hasActiveFilters && events.length > 0 ? openCreateForm : undefined
                }
              />
            ) : (
              renderTaskRows(tasks, "delete-task-modal")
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
