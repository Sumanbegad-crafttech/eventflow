import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import type { EventStatus, TaskStatus } from "@prisma/client";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { sortTasksPendingFirst } from "../models/list-queries.server";
import {
  assignVendorToEvent,
  deleteEvent,
  removeVendorFromEvent,
  updateEventStatus,
  updateEventVendor,
} from "../models/event.server";
import { createTask, deleteTask, updateTask, updateTaskStatus } from "../models/task.server";
import { createExpense, deleteExpense, updateExpense } from "../models/expense.server";
import {
  assignVendorSchema,
  eventStatusEnum,
  expenseFormSchema,
  parseFormWithSchema,
  taskFormSchema,
  taskStatusEnum,
  updateEventVendorSchema,
} from "../lib/validation.server";
import { calculateEventFinancials } from "../lib/finance.server";
import {
  EVENT_STATUS_LABELS,
  EXPENSE_CATEGORY_LABELS,
  formatDate,
  formatMoney,
  getShopTodayStartUtc,
  getUtcDayBounds,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
} from "../lib/format";
import {
  EventStatusBadge,
  ExpenseCategoryBadge,
  OverdueBadge,
  TaskPriorityBadge,
  TaskStatusBadge,
  VendorCategoryBadge,
} from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { MoneyDisplay } from "../components/MoneyDisplay";
import { SummaryCard } from "../components/SummaryCard";
import { EmptyStateCard } from "../components/EmptyStateCard";
import { FormErrorBanner } from "../components/FormErrorBanner";
import { ConfirmModal } from "../components/ConfirmModal";

interface ActionResponse {
  ok: boolean;
  intent?: string;
  toast?: string;
  formError?: string;
  fieldErrors?: Record<string, string>;
}

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const eventId = params.id;
  if (!eventId) {
    throw new Response("Event not found", { status: 404 });
  }

  const [event, shopVendors] = await Promise.all([
    prisma.event.findFirst({
      where: { id: eventId, shopId: shop.id },
      include: {
        customer: true,
        booking: { select: { id: true, status: true } },
        eventVendors: {
          include: { vendor: true },
          orderBy: { createdAt: "asc" },
        },
        tasks: {
          orderBy: { dueDate: "asc" },
        },
        expenses: {
          orderBy: { expenseDate: "desc" },
        },
      },
    }),
    prisma.vendor.findMany({
      where: { shopId: shop.id },
      orderBy: { vendorName: "asc" },
      select: {
        id: true,
        vendorName: true,
        businessName: true,
        contactNumber: true,
        serviceCategory: true,
        charges: true,
        currencyCode: true,
      },
    }),
  ]);

  if (!event) {
    throw new Response("Event not found", { status: 404 });
  }

  const { dayStart, dayEnd } = getUtcDayBounds(event.eventDate);
  const sameDateAssignments =
    event.status !== "CANCELLED"
      ? await prisma.eventVendor.findMany({
          where: {
            shopId: shop.id,
            eventId: { not: event.id },
            event: {
              status: { not: "CANCELLED" },
              eventDate: { gte: dayStart, lte: dayEnd },
            },
          },
          orderBy: { createdAt: "asc" },
          select: {
            vendorId: true,
            event: { select: { name: true, eventDate: true } },
          },
        })
      : [];

  const conflictByVendorId = new Map<string, string>();
  for (const row of sameDateAssignments) {
    if (!conflictByVendorId.has(row.vendorId)) {
      conflictByVendorId.set(
        row.vendorId,
        `Booked for ${row.event.name} on ${formatDate(row.event.eventDate, shop.ianaTimezone)}`,
      );
    }
  }
  const assignedVendorIdSet = new Set(event.eventVendors.map((ev) => ev.vendorId));

  const todayStart = getShopTodayStartUtc(shop.ianaTimezone);
  const financials = calculateEventFinancials({
    sellingAmount: event.sellingAmount,
    estimatedBudget: event.estimatedBudget,
    expenseAmounts: event.expenses.map((ex) => ex.amount),
    agreedVendorCharges: event.eventVendors.map((ev) => ev.agreedCharge ?? ev.vendor.charges),
  });

  return {
    shop,
    shopVendors: shopVendors.map((v) => ({
      id: v.id,
      vendorName: v.vendorName,
      businessName: v.businessName,
      contactNumber: v.contactNumber,
      serviceCategory: v.serviceCategory,
      charges: v.charges.toFixed(2),
      currencyCode: v.currencyCode,
      isAlreadyAssigned: assignedVendorIdSet.has(v.id),
      conflictReason: conflictByVendorId.get(v.id) ?? null,
    })),
    event: {
      id: event.id,
      name: event.name,
      eventType: event.eventType,
      eventDate: event.eventDate.toISOString(),
      eventLocation: event.eventLocation,
      guestCount: event.guestCount,
      packageTitle: event.packageTitle,
      status: event.status,
      notes: event.notes,
      currencyCode: event.currencyCode,
      bookingId: event.booking?.id ?? null,
      customer: {
        id: event.customer.id,
        fullName: event.customer.fullName,
        email: event.customer.email,
        phone: event.customer.phone,
      },
      assignedVendors: event.eventVendors.map((ev) => ({
        id: ev.id,
        vendorId: ev.vendorId,
        vendorName: ev.vendor.vendorName,
        businessName: ev.vendor.businessName,
        contactNumber: ev.vendor.contactNumber,
        serviceCategory: ev.vendor.serviceCategory,
        agreedCharge: (ev.agreedCharge ?? ev.vendor.charges).toFixed(2),
        currencyCode: ev.currencyCode,
        notes: ev.notes ?? "",
      })),
      tasks: sortTasksPendingFirst(event.tasks, "asc").map((t) => ({
        id: t.id,
        title: t.title,
        description: t.description ?? "",
        dueDate: t.dueDate.toISOString(),
        dueDateYmd: t.dueDate.toISOString().slice(0, 10),
        priority: t.priority,
        status: t.status,
        isOverdue: t.status !== "COMPLETED" && t.dueDate < todayStart,
      })),
      expenses: event.expenses.map((ex) => ({
        id: ex.id,
        title: ex.title,
        category: ex.category,
        amount: ex.amount.toFixed(2),
        currencyCode: ex.currencyCode,
        expenseDate: ex.expenseDate.toISOString(),
        expenseDateYmd: ex.expenseDate.toISOString().slice(0, 10),
        description: ex.description ?? "",
      })),
      financials,
    },
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { shop, redirect } = await requireAuthenticatedShop(request);
  const eventId = params.id;
  if (!eventId) {
    throw new Response("Event not found", { status: 404 });
  }

  const formData = await request.formData();
  const intent = String(formData.get("intent") ?? "");

  if (intent === "deleteEvent") {
    const deleted = await deleteEvent(shop.id, eventId);
    if (!deleted) throw new Response("Event not found", { status: 404 });
    return redirect("/app/events");
  }

  if (intent === "updateEventStatus") {
    const parsed = eventStatusEnum.safeParse(String(formData.get("status") ?? ""));
    if (!parsed.success) {
      return Response.json(
        { ok: false, intent, formError: "Invalid event status." } satisfies ActionResponse,
        { status: 400 },
      );
    }
    const statusResult = await updateEventStatus(shop.id, eventId, parsed.data as EventStatus);
    if (statusResult.status === "not_found") {
      throw new Response("Event not found", { status: 404 });
    }
    if (statusResult.status === "vendor_date_conflict") {
      const conflictSummary = statusResult.conflicts
        .map(
          (c) =>
            `${c.vendorName} (Booked for ${c.conflictEventName} on ${formatDate(c.conflictEventDate, shop.ianaTimezone)})`,
        )
        .join("; ");
      return Response.json(
        {
          ok: false,
          intent,
          formError: `Cannot reactivate this event because assigned vendor(s) are now booked elsewhere on this date: ${conflictSummary}.`,
        } satisfies ActionResponse,
        { status: 400 },
      );
    }
    return Response.json({
      ok: true,
      intent,
      toast: "Event status updated.",
    } satisfies ActionResponse);
  }

  if (intent === "assignVendor") {
    const parsed = parseFormWithSchema(formData, assignVendorSchema);
    if (!parsed.ok) {
      return Response.json(
        { ok: false, intent, formError: parsed.formError, fieldErrors: parsed.fieldErrors } satisfies ActionResponse,
        { status: 400 },
      );
    }
    const result = await assignVendorToEvent(
      shop.id,
      shop.currencyCode ?? "INR",
      eventId,
      parsed.data,
    );
    if (result.status === "not_found") {
      return Response.json(
        { ok: false, intent, formError: "Event or vendor not found." } satisfies ActionResponse,
        { status: 404 },
      );
    }
    if (result.status === "already_assigned") {
      return Response.json(
        { ok: false, intent, formError: "This vendor is already assigned to the event." } satisfies ActionResponse,
        { status: 400 },
      );
    }
    if (result.status === "date_conflict") {
      const reason = `Booked for ${result.conflictEventName} on ${formatDate(result.conflictEventDate, shop.ianaTimezone)}`;
      return Response.json(
        {
          ok: false,
          intent,
          formError: `${result.vendorName} cannot be assigned: ${reason}.`,
          fieldErrors: { vendorId: reason },
        } satisfies ActionResponse,
        { status: 400 },
      );
    }
    return Response.json({ ok: true, intent, toast: "Vendor assigned to event." } satisfies ActionResponse);
  }

  if (intent === "updateEventVendor") {
    const parsed = parseFormWithSchema(formData, updateEventVendorSchema);
    if (!parsed.ok) {
      return Response.json(
        { ok: false, intent, formError: parsed.formError, fieldErrors: parsed.fieldErrors } satisfies ActionResponse,
        { status: 400 },
      );
    }
    const ok = await updateEventVendor(shop.id, eventId, parsed.data);
    if (!ok) {
      return Response.json(
        { ok: false, intent, formError: "Vendor assignment not found." } satisfies ActionResponse,
        { status: 404 },
      );
    }
    return Response.json({ ok: true, intent, toast: "Vendor assignment updated." } satisfies ActionResponse);
  }

  if (intent === "removeVendor") {
    const eventVendorId = String(formData.get("eventVendorId") ?? "").trim();
    const ok = await removeVendorFromEvent(shop.id, eventId, eventVendorId);
    if (!ok) {
      return Response.json(
        { ok: false, intent, formError: "Vendor assignment not found." } satisfies ActionResponse,
        { status: 404 },
      );
    }
    return Response.json({ ok: true, intent, toast: "Vendor removed from event." } satisfies ActionResponse);
  }

  if (intent === "createTask") {
    formData.set("eventId", eventId);
    const parsed = parseFormWithSchema(formData, taskFormSchema);
    if (!parsed.ok) {
      return Response.json(
        { ok: false, intent, formError: parsed.formError, fieldErrors: parsed.fieldErrors } satisfies ActionResponse,
        { status: 400 },
      );
    }
    const created = await createTask(shop.id, parsed.data);
    if (!created) throw new Response("Event not found", { status: 404 });
    return Response.json({ ok: true, intent, toast: "Task added." } satisfies ActionResponse);
  }

  if (intent === "updateTask") {
    formData.set("eventId", eventId);
    const taskId = String(formData.get("taskId") ?? "").trim();
    const parsed = parseFormWithSchema(formData, taskFormSchema);
    if (!parsed.ok) {
      return Response.json(
        { ok: false, intent, formError: parsed.formError, fieldErrors: parsed.fieldErrors } satisfies ActionResponse,
        { status: 400 },
      );
    }
    const updated = await updateTask(shop.id, taskId, parsed.data);
    if (!updated) {
      return Response.json({ ok: false, intent, formError: "Task not found." } satisfies ActionResponse, { status: 404 });
    }
    return Response.json({ ok: true, intent, toast: "Task updated." } satisfies ActionResponse);
  }

  if (intent === "updateTaskStatus") {
    const taskId = String(formData.get("taskId") ?? "").trim();
    const parsed = taskStatusEnum.safeParse(String(formData.get("status") ?? ""));
    if (!parsed.success) {
      return Response.json({ ok: false, intent, formError: "Invalid task status." } satisfies ActionResponse, { status: 400 });
    }
    const ok = await updateTaskStatus(shop.id, taskId, parsed.data as TaskStatus);
    if (!ok) {
      return Response.json({ ok: false, intent, formError: "Task not found." } satisfies ActionResponse, { status: 404 });
    }
    return Response.json({ ok: true, intent, toast: "Task status updated." } satisfies ActionResponse);
  }

  if (intent === "deleteTask") {
    const taskId = String(formData.get("taskId") ?? "").trim();
    const ok = await deleteTask(shop.id, taskId);
    if (!ok) {
      return Response.json({ ok: false, intent, formError: "Task not found." } satisfies ActionResponse, { status: 404 });
    }
    return Response.json({ ok: true, intent, toast: "Task deleted." } satisfies ActionResponse);
  }

  if (intent === "createExpense") {
    formData.set("eventId", eventId);
    const parsed = parseFormWithSchema(formData, expenseFormSchema);
    if (!parsed.ok) {
      return Response.json(
        { ok: false, intent, formError: parsed.formError, fieldErrors: parsed.fieldErrors } satisfies ActionResponse,
        { status: 400 },
      );
    }
    const created = await createExpense(shop.id, shop.currencyCode ?? "INR", parsed.data);
    if (!created) throw new Response("Event not found", { status: 404 });
    return Response.json({ ok: true, intent, toast: "Expense added." } satisfies ActionResponse);
  }

  if (intent === "updateExpense") {
    formData.set("eventId", eventId);
    const expenseId = String(formData.get("expenseId") ?? "").trim();
    const parsed = parseFormWithSchema(formData, expenseFormSchema);
    if (!parsed.ok) {
      return Response.json(
        { ok: false, intent, formError: parsed.formError, fieldErrors: parsed.fieldErrors } satisfies ActionResponse,
        { status: 400 },
      );
    }
    const updated = await updateExpense(shop.id, expenseId, parsed.data);
    if (!updated) {
      return Response.json({ ok: false, intent, formError: "Expense not found." } satisfies ActionResponse, { status: 404 });
    }
    return Response.json({ ok: true, intent, toast: "Expense updated." } satisfies ActionResponse);
  }

  if (intent === "deleteExpense") {
    const expenseId = String(formData.get("expenseId") ?? "").trim();
    const ok = await deleteExpense(shop.id, expenseId);
    if (!ok) {
      return Response.json({ ok: false, intent, formError: "Expense not found." } satisfies ActionResponse, { status: 404 });
    }
    return Response.json({ ok: true, intent, toast: "Expense deleted." } satisfies ActionResponse);
  }

  return Response.json({ ok: false, formError: "Unsupported action." } satisfies ActionResponse, { status: 400 });
};

export default function EventDetailPage() {
  const { shop, shopVendors, event } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionResponse>();
  const shopify = useAppBridge();

  const [eventStatus, setEventStatus] = useState(event.status);

  // Vendor assignment state
  const firstSelectableVendor =
    shopVendors.find((v) => !v.conflictReason && !v.isAlreadyAssigned) ?? null;
  const [showAssignVendor, setShowAssignVendor] = useState(false);
  const [editingEvId, setEditingEvId] = useState<string | null>(null);
  const [vendorId, setVendorId] = useState(firstSelectableVendor?.id ?? "");
  const [agreedCharge, setAgreedCharge] = useState("");
  const [vendorNotes, setVendorNotes] = useState("");
  const [removeVendorTarget, setRemoveVendorTarget] = useState<{ id: string; name: string } | null>(null);

  // Task inline state
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDescription, setTaskDescription] = useState("");
  const [taskDueDate, setTaskDueDate] = useState("");
  const [taskPriority, setTaskPriority] = useState("MEDIUM");
  const [taskStatus, setTaskStatus] = useState("TODO");
  const [deleteTaskTarget, setDeleteTaskTarget] = useState<{ id: string; title: string } | null>(null);

  // Expense inline state
  const [showExpenseForm, setShowExpenseForm] = useState(false);
  const [editingExpenseId, setEditingExpenseId] = useState<string | null>(null);
  const [expenseTitle, setExpenseTitle] = useState("");
  const [expenseCategory, setExpenseCategory] = useState("DECORATION");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expenseDate, setExpenseDate] = useState(new Date().toISOString().slice(0, 10));
  const [expenseDescription, setExpenseDescription] = useState("");
  const [deleteExpenseTarget, setDeleteExpenseTarget] = useState<{ id: string; title: string } | null>(null);

  useEffect(() => {
    setEventStatus(event.status);
  }, [event.status]);

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) {
      if (fetcher.data.toast) shopify.toast.show(fetcher.data.toast);
      if (fetcher.data.intent === "assignVendor" || fetcher.data.intent === "updateEventVendor") {
        setShowAssignVendor(false);
        setEditingEvId(null);
        setAgreedCharge("");
        setVendorNotes("");
      }
      if (fetcher.data.intent === "createTask" || fetcher.data.intent === "updateTask") {
        setShowTaskForm(false);
        setEditingTaskId(null);
        setTaskTitle("");
        setTaskDescription("");
        setTaskDueDate("");
      }
      if (fetcher.data.intent === "createExpense" || fetcher.data.intent === "updateExpense") {
        setShowExpenseForm(false);
        setEditingExpenseId(null);
        setExpenseTitle("");
        setExpenseAmount("");
        setExpenseDescription("");
      }
    }
  }, [fetcher.state, fetcher.data, shopify]);

  const isSubmitting = fetcher.state !== "idle";
  const fieldErrors = fetcher.data && !fetcher.data.ok ? fetcher.data.fieldErrors : undefined;
  const { financials } = event;

  const submitForm = (entries: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(entries)) fd.set(k, v);
    fetcher.submit(fd, { method: "post" });
  };

  return (
    <s-page heading={event.name} inlineSize="large">
      <s-button slot="primary-action" variant="primary" href={`/app/events/${event.id}/edit`}>
        Edit Event
      </s-button>
      <s-button slot="secondary-actions" href="/app/events">
        Back to Events
      </s-button>

      {fetcher.data && !fetcher.data.ok ? (
        <FormErrorBanner message={fetcher.data.formError} />
      ) : null}

      <s-section heading="Financial Summary">
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(170px, 1fr))" gap="base">
          <SummaryCard
            label="Selling Amount (Revenue)"
            value={formatMoney(financials.sellingAmount, event.currencyCode)}
          />
          <SummaryCard
            label="Estimated Budget"
            value={formatMoney(financials.estimatedBudget, event.currencyCode)}
          />
          <SummaryCard
            label="Actual Expenses"
            value={formatMoney(financials.actualExpenses, event.currencyCode)}
            subtitle="Sum of recorded expenses"
          />
          <SummaryCard
            label="Estimated Profit"
            value={formatMoney(financials.estimatedProfit, event.currencyCode)}
            subtitle="Selling − Estimated Budget"
          />
          <SummaryCard
            label="Actual Profit"
            value={formatMoney(financials.actualProfit, event.currencyCode)}
            subtitle="Selling − Actual Expenses"
          />
          <SummaryCard
            label="Agreed Vendor Charges"
            value={formatMoney(financials.agreedVendorCharges, event.currencyCode)}
            subtitle="Reference total (not auto-expensed)"
          />
        </s-grid>
      </s-section>

      <s-section heading="Event Information">
        <s-stack direction="block" gap="small-200">
          <s-stack direction="inline" gap="base" alignItems="end">
            <EventStatusBadge status={event.status} />
            <s-select
              label="Update Status"
              value={eventStatus}
              onChange={(e) => setEventStatus(e.currentTarget.value as EventStatus)}
            >
              {Object.entries(EVENT_STATUS_LABELS).map(([val, label]) => (
                <s-option key={val} value={val}>
                  {label}
                </s-option>
              ))}
            </s-select>
            <s-button
              variant="secondary"
              onClick={() => submitForm({ intent: "updateEventStatus", status: eventStatus })}
              {...(isSubmitting ? { loading: true } : {})}
            >
              Save Status
            </s-button>
            <s-button
              variant="tertiary"
              tone="critical"
              commandFor="delete-event-modal"
              command="--show"
            >
              Delete Event
            </s-button>
          </s-stack>
          <s-paragraph>
            <s-text>Event Type: </s-text>
            {event.eventType}
          </s-paragraph>
          <s-paragraph>
            <s-text>Event Date: </s-text>
            <DateDisplay value={event.eventDate} ianaTimezone={shop.ianaTimezone} />
          </s-paragraph>
          <s-paragraph>
            <s-text>Location: </s-text>
            {event.eventLocation}
          </s-paragraph>
          <s-paragraph>
            <s-text>Guest Count: </s-text>
            {event.guestCount}
          </s-paragraph>
          <s-paragraph>
            <s-text>Package: </s-text>
            {event.packageTitle || "Custom / Manual"}
          </s-paragraph>
          {event.bookingId ? (
            <s-paragraph>
              <s-text>Source Booking: </s-text>
              <s-link href={`/app/bookings/${event.bookingId}`}>View Booking</s-link>
            </s-paragraph>
          ) : null}
          {event.notes ? (
            <s-paragraph>
              <s-text>Notes: </s-text>
              {event.notes}
            </s-paragraph>
          ) : null}
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Customer Information">
        <s-stack direction="block" gap="small-100">
          <s-text>{event.customer.fullName}</s-text>
          <s-text color="subdued">{event.customer.email || "No email"}</s-text>
          <s-text color="subdued">{event.customer.phone || "No phone"}</s-text>
        </s-stack>
      </s-section>

      <s-section heading="Assigned Vendors">
        <s-stack direction="block" gap="base">
          {shopVendors.length > 0 ? (
            <s-stack direction="inline" gap="base">
              <s-button
                variant="secondary"
                onClick={() => {
                  setEditingEvId(null);
                  setVendorId(firstSelectableVendor?.id ?? "");
                  setAgreedCharge(firstSelectableVendor?.charges ?? "");
                  setVendorNotes("");
                  setShowAssignVendor(true);
                }}
              >
                Assign Vendor
              </s-button>
            </s-stack>
          ) : null}

          {showAssignVendor ? (
            <s-box padding="base" borderWidth="base" borderRadius="base" background="subdued">
              <s-stack direction="block" gap="base">
                <s-heading>{editingEvId ? "Edit Vendor Assignment" : "Assign Vendor"}</s-heading>
                {!editingEvId ? (
                  <>
                    {!firstSelectableVendor ? (
                      <s-banner tone="warning" heading="No free vendors available for this date">
                        Every vendor in your directory is either already assigned to this event or booked on this event&apos;s date.
                      </s-banner>
                    ) : null}
                    <s-select
                      label="Vendor"
                      value={vendorId}
                      onChange={(e) => {
                        const nextId = e.currentTarget.value ?? "";
                        setVendorId(nextId);
                        const v = shopVendors.find((item) => item.id === nextId);
                        if (v) setAgreedCharge(v.charges);
                      }}
                      error={fieldErrors?.vendorId}
                    >
                      {!firstSelectableVendor ? (
                        <s-option value="">No free vendor available</s-option>
                      ) : null}
                      {shopVendors.map((v) => {
                        const unavailableReason =
                          v.conflictReason ??
                          (v.isAlreadyAssigned ? "Already assigned to this event" : null);
                        return (
                          <s-option
                            key={v.id}
                            value={v.id}
                            disabled={Boolean(unavailableReason)}
                          >
                            {v.vendorName} — {v.businessName} · {v.contactNumber}{" "}
                            {unavailableReason
                              ? `(${unavailableReason})`
                              : `(${formatMoney(v.charges, v.currencyCode)})`}
                          </s-option>
                        );
                      })}
                    </s-select>
                  </>
                ) : null}
                <s-money-field
                  label="Agreed Charge"
                  autocomplete="off"
                  currencyCode={event.currencyCode as never}
                  value={agreedCharge}
                  onInput={(e) => setAgreedCharge(e.currentTarget.value ?? "")}
                  error={fieldErrors?.agreedCharge}
                />
                <s-text-field
                  label="Notes"
                  autocomplete="off"
                  value={vendorNotes}
                  onInput={(e) => setVendorNotes(e.currentTarget.value ?? "")}
                  error={fieldErrors?.notes}
                />
                <s-stack direction="inline" gap="base">
                  <s-button
                    variant="primary"
                    disabled={!editingEvId && !vendorId}
                    onClick={() =>
                      editingEvId
                        ? submitForm({
                            intent: "updateEventVendor",
                            eventVendorId: editingEvId,
                            agreedCharge,
                            notes: vendorNotes,
                          })
                        : submitForm({
                            intent: "assignVendor",
                            vendorId,
                            agreedCharge,
                            notes: vendorNotes,
                          })
                    }
                    {...(isSubmitting ? { loading: true } : {})}
                  >
                    {editingEvId ? "Save Assignment" : "Assign Vendor"}
                  </s-button>
                  <s-button
                    variant="tertiary"
                    onClick={() => {
                      setShowAssignVendor(false);
                      setEditingEvId(null);
                    }}
                  >
                    Cancel
                  </s-button>
                </s-stack>
              </s-stack>
            </s-box>
          ) : null}

          {event.assignedVendors.length === 0 ? (
            <EmptyStateCard
              heading="No vendors assigned"
              subheading={
                shopVendors.length === 0
                  ? "Add vendors in the Vendors directory first, then assign them here."
                  : "Assign vendors from your directory to track responsibilities and agreed charges."
              }
              actionLabel={shopVendors.length === 0 ? "Go to Vendors" : "Assign Vendor"}
              actionHref={shopVendors.length === 0 ? "/app/vendors" : undefined}
              onAction={
                shopVendors.length === 0
                  ? undefined
                  : () => {
                      setEditingEvId(null);
                      setVendorId(firstSelectableVendor?.id ?? "");
                      setAgreedCharge(firstSelectableVendor?.charges ?? "");
                      setVendorNotes("");
                      setShowAssignVendor(true);
                    }
              }
            />
          ) : (
            <s-table variant="auto">
              <s-table-header-row>
                <s-table-header>Vendor</s-table-header>
                <s-table-header>Business</s-table-header>
                <s-table-header>Category</s-table-header>
                <s-table-header>Contact</s-table-header>
                <s-table-header>Agreed Charge</s-table-header>
                <s-table-header>Notes</s-table-header>
                <s-table-header>Actions</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {event.assignedVendors.map((v) => (
                  <s-table-row key={v.id}>
                    <s-table-cell>{v.vendorName}</s-table-cell>
                    <s-table-cell>{v.businessName}</s-table-cell>
                    <s-table-cell>
                      <VendorCategoryBadge category={v.serviceCategory} />
                    </s-table-cell>
                    <s-table-cell>{v.contactNumber}</s-table-cell>
                    <s-table-cell>
                      <MoneyDisplay amount={v.agreedCharge} currencyCode={v.currencyCode} />
                    </s-table-cell>
                    <s-table-cell>{v.notes || "—"}</s-table-cell>
                    <s-table-cell>
                      <s-stack direction="inline" gap="small-100">
                        <s-button
                          variant="secondary"
                          onClick={() => {
                            setEditingEvId(v.id);
                            setAgreedCharge(v.agreedCharge);
                            setVendorNotes(v.notes);
                            setShowAssignVendor(true);
                          }}
                        >
                          Edit
                        </s-button>
                        <s-button
                          variant="tertiary"
                          tone="critical"
                          commandFor="remove-vendor-modal"
                          command="--show"
                          onClick={() => setRemoveVendorTarget({ id: v.id, name: v.vendorName })}
                        >
                          Remove
                        </s-button>
                      </s-stack>
                    </s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          )}
        </s-stack>
      </s-section>

      <s-section heading="Event Tasks">
        <s-stack direction="block" gap="base">
          <s-stack direction="inline" gap="base">
            <s-button
              variant="secondary"
              onClick={() => {
                setEditingTaskId(null);
                setTaskTitle("");
                setTaskDescription("");
                setTaskDueDate(event.eventDate.slice(0, 10));
                setTaskPriority("MEDIUM");
                setTaskStatus("TODO");
                setShowTaskForm(true);
              }}
            >
              Add Task
            </s-button>
          </s-stack>

          {showTaskForm ? (
            <s-box padding="base" borderWidth="base" borderRadius="base" background="subdued">
              <s-stack direction="block" gap="base">
                <s-heading>{editingTaskId ? "Edit Task" : "Add Task"}</s-heading>
                <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
                  <s-text-field
                    label="Task Title"
                    autocomplete="off"
                    value={taskTitle}
                    onInput={(e) => setTaskTitle(e.currentTarget.value ?? "")}
                    error={fieldErrors?.title}
                    required
                  />
                  <s-date-field
                    label="Due Date"
                    value={taskDueDate}
                    onChange={(e) => setTaskDueDate(e.currentTarget.value ?? "")}
                    error={fieldErrors?.dueDate}
                    required
                  />
                  <s-select
                    label="Priority"
                    value={taskPriority}
                    onChange={(e) => setTaskPriority(e.currentTarget.value ?? "MEDIUM")}
                  >
                    {Object.entries(TASK_PRIORITY_LABELS).map(([val, label]) => (
                      <s-option key={val} value={val}>
                        {label}
                      </s-option>
                    ))}
                  </s-select>
                  <s-select
                    label="Status"
                    value={taskStatus}
                    onChange={(e) => setTaskStatus(e.currentTarget.value ?? "TODO")}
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
                  value={taskDescription}
                  rows={2}
                  onInput={(e) => setTaskDescription(e.currentTarget.value ?? "")}
                />
                <s-stack direction="inline" gap="base">
                  <s-button
                    variant="primary"
                    onClick={() =>
                      submitForm({
                        intent: editingTaskId ? "updateTask" : "createTask",
                        ...(editingTaskId ? { taskId: editingTaskId } : {}),
                        title: taskTitle,
                        description: taskDescription,
                        dueDate: taskDueDate,
                        priority: taskPriority,
                        status: taskStatus,
                      })
                    }
                    {...(isSubmitting ? { loading: true } : {})}
                  >
                    {editingTaskId ? "Save Task" : "Create Task"}
                  </s-button>
                  <s-button variant="tertiary" onClick={() => setShowTaskForm(false)}>
                    Cancel
                  </s-button>
                </s-stack>
              </s-stack>
            </s-box>
          ) : null}

          {event.tasks.length === 0 ? (
            <EmptyStateCard
              heading="No tasks for this event"
              subheading="Create tasks for this event to track deadlines and progress."
              actionLabel="Add Task"
              onAction={() => {
                setEditingTaskId(null);
                setTaskDueDate(event.eventDate.slice(0, 10));
                setShowTaskForm(true);
              }}
            />
          ) : (
            <s-table variant="auto">
              <s-table-header-row>
                <s-table-header>Task</s-table-header>
                <s-table-header>Due Date</s-table-header>
                <s-table-header>Priority</s-table-header>
                <s-table-header>Status</s-table-header>
                <s-table-header>Actions</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {event.tasks.map((t) => (
                  <s-table-row key={t.id}>
                    <s-table-cell>{t.title}</s-table-cell>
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
                    <s-table-cell>
                      <s-stack direction="inline" gap="small-100">
                        {t.status !== "COMPLETED" ? (
                          <s-button
                            variant="secondary"
                            onClick={() =>
                              submitForm({
                                intent: "updateTaskStatus",
                                taskId: t.id,
                                status: "COMPLETED",
                              })
                            }
                          >
                            Complete
                          </s-button>
                        ) : null}
                        <s-button
                          variant="secondary"
                          onClick={() => {
                            setEditingTaskId(t.id);
                            setTaskTitle(t.title);
                            setTaskDescription(t.description);
                            setTaskDueDate(t.dueDateYmd);
                            setTaskPriority(t.priority);
                            setTaskStatus(t.status);
                            setShowTaskForm(true);
                          }}
                        >
                          Edit
                        </s-button>
                        <s-button
                          variant="tertiary"
                          tone="critical"
                          commandFor="delete-event-task-modal"
                          command="--show"
                          onClick={() => setDeleteTaskTarget({ id: t.id, title: t.title })}
                        >
                          Delete
                        </s-button>
                      </s-stack>
                    </s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          )}
        </s-stack>
      </s-section>

      <s-section heading="Event Expenses">
        <s-stack direction="block" gap="base">
          <s-stack direction="inline" gap="base">
            <s-button
              variant="secondary"
              onClick={() => {
                setEditingExpenseId(null);
                setExpenseTitle("");
                setExpenseCategory("DECORATION");
                setExpenseAmount("");
                setExpenseDate(new Date().toISOString().slice(0, 10));
                setExpenseDescription("");
                setShowExpenseForm(true);
              }}
            >
              Add Expense
            </s-button>
          </s-stack>

          {showExpenseForm ? (
            <s-box padding="base" borderWidth="base" borderRadius="base" background="subdued">
              <s-stack direction="block" gap="base">
                <s-heading>{editingExpenseId ? "Edit Expense" : "Add Expense"}</s-heading>
                <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
                  <s-text-field
                    label="Expense Title"
                    autocomplete="off"
                    value={expenseTitle}
                    onInput={(e) => setExpenseTitle(e.currentTarget.value ?? "")}
                    error={fieldErrors?.title}
                    required
                  />
                  <s-select
                    label="Category"
                    value={expenseCategory}
                    onChange={(e) => setExpenseCategory(e.currentTarget.value ?? "OTHER")}
                  >
                    {Object.entries(EXPENSE_CATEGORY_LABELS).map(([val, label]) => (
                      <s-option key={val} value={val}>
                        {label}
                      </s-option>
                    ))}
                  </s-select>
                  <s-money-field
                    label="Amount"
                    autocomplete="off"
                    currencyCode={event.currencyCode as never}
                    value={expenseAmount}
                    onInput={(e) => setExpenseAmount(e.currentTarget.value ?? "")}
                    error={fieldErrors?.amount}
                    required
                  />
                  <s-date-field
                    label="Expense Date"
                    value={expenseDate}
                    onChange={(e) => setExpenseDate(e.currentTarget.value ?? "")}
                    error={fieldErrors?.expenseDate}
                    required
                  />
                </s-grid>
                <s-text-area
                  label="Description"
                  autocomplete="off"
                  value={expenseDescription}
                  rows={2}
                  onInput={(e) => setExpenseDescription(e.currentTarget.value ?? "")}
                />
                <s-stack direction="inline" gap="base">
                  <s-button
                    variant="primary"
                    onClick={() =>
                      submitForm({
                        intent: editingExpenseId ? "updateExpense" : "createExpense",
                        ...(editingExpenseId ? { expenseId: editingExpenseId } : {}),
                        title: expenseTitle,
                        category: expenseCategory,
                        amount: expenseAmount,
                        expenseDate,
                        description: expenseDescription,
                      })
                    }
                    {...(isSubmitting ? { loading: true } : {})}
                  >
                    {editingExpenseId ? "Save Expense" : "Record Expense"}
                  </s-button>
                  <s-button variant="tertiary" onClick={() => setShowExpenseForm(false)}>
                    Cancel
                  </s-button>
                </s-stack>
              </s-stack>
            </s-box>
          ) : null}

          {event.expenses.length === 0 ? (
            <EmptyStateCard
              heading="No expenses recorded"
              subheading="Record event costs to calculate actual profit."
              actionLabel="Add Expense"
              onAction={() => {
                setEditingExpenseId(null);
                setShowExpenseForm(true);
              }}
            />
          ) : (
            <s-table variant="auto">
              <s-table-header-row>
                <s-table-header>Expense</s-table-header>
                <s-table-header>Category</s-table-header>
                <s-table-header>Date</s-table-header>
                <s-table-header>Amount</s-table-header>
                <s-table-header>Actions</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {event.expenses.map((ex) => (
                  <s-table-row key={ex.id}>
                    <s-table-cell>{ex.title}</s-table-cell>
                    <s-table-cell>
                      <ExpenseCategoryBadge category={ex.category} />
                    </s-table-cell>
                    <s-table-cell>
                      <DateDisplay value={ex.expenseDate} ianaTimezone={shop.ianaTimezone} />
                    </s-table-cell>
                    <s-table-cell>
                      <MoneyDisplay amount={ex.amount} currencyCode={ex.currencyCode} />
                    </s-table-cell>
                    <s-table-cell>
                      <s-stack direction="inline" gap="small-100">
                        <s-button
                          variant="secondary"
                          onClick={() => {
                            setEditingExpenseId(ex.id);
                            setExpenseTitle(ex.title);
                            setExpenseCategory(ex.category);
                            setExpenseAmount(ex.amount);
                            setExpenseDate(ex.expenseDateYmd);
                            setExpenseDescription(ex.description);
                            setShowExpenseForm(true);
                          }}
                        >
                          Edit
                        </s-button>
                        <s-button
                          variant="tertiary"
                          tone="critical"
                          commandFor="delete-event-expense-modal"
                          command="--show"
                          onClick={() => setDeleteExpenseTarget({ id: ex.id, title: ex.title })}
                        >
                          Delete
                        </s-button>
                      </s-stack>
                    </s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          )}
        </s-stack>
      </s-section>

      <ConfirmModal
        id="delete-event-modal"
        heading="Delete Event"
        body={`Deleting "${event.name}" will permanently delete all tasks, expenses, and vendor assignments for this event. Any linked booking will remain intact.`}
        confirmLabel="Delete Event"
        loading={isSubmitting}
        onConfirm={() => submitForm({ intent: "deleteEvent" })}
      />
      <ConfirmModal
        id="remove-vendor-modal"
        heading="Remove Vendor from Event"
        body={
          removeVendorTarget
            ? `Remove ${removeVendorTarget.name} from this event?`
            : "Remove this vendor from the event?"
        }
        confirmLabel="Remove Vendor"
        loading={isSubmitting}
        onConfirm={() =>
          removeVendorTarget &&
          submitForm({ intent: "removeVendor", eventVendorId: removeVendorTarget.id })
        }
      />
      <ConfirmModal
        id="delete-event-task-modal"
        heading="Delete Task"
        body={
          deleteTaskTarget
            ? `Permanently delete task "${deleteTaskTarget.title}"?`
            : "Permanently delete this task?"
        }
        confirmLabel="Delete Task"
        loading={isSubmitting}
        onConfirm={() =>
          deleteTaskTarget &&
          submitForm({ intent: "deleteTask", taskId: deleteTaskTarget.id })
        }
      />
      <ConfirmModal
        id="delete-event-expense-modal"
        heading="Delete Expense"
        body={
          deleteExpenseTarget
            ? `Permanently delete expense "${deleteExpenseTarget.title}"?`
            : "Permanently delete this expense?"
        }
        confirmLabel="Delete Expense"
        loading={isSubmitting}
        onConfirm={() =>
          deleteExpenseTarget &&
          submitForm({ intent: "deleteExpense", expenseId: deleteExpenseTarget.id })
        }
      />
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
