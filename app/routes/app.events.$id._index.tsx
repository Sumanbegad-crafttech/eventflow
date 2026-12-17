import { useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useRouteError } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import type { EventStatus, TaskStatus } from "@prisma/client";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { buildShopPlanContext, getShopActiveUsage } from "../models/billing.server";
import { sortTasksPendingFirst } from "../models/list-queries.server";
import {
  assignVendorToEvent,
  deleteEvent,
  removeVendorFromEventWithSummary,
  updateEventNotes,
  updateEventStatus,
  updateEventVendor,
} from "../models/event.server";
import { createTask, deleteTask, updateTask, updateTaskStatus } from "../models/task.server";
import { createExpense, deleteExpense, updateExpense } from "../models/expense.server";
import { createEventPayment, deleteEventPayment } from "../models/event-payment.server";
import {
  assignVendorSchema,
  eventNotesSchema,
  eventPaymentFormSchema,
  eventStatusEnum,
  expenseFormSchema,
  parseFormWithSchema,
  taskFormSchema,
  taskStatusEnum,
  updateEventVendorSchema,
} from "../lib/validation.server";
import { buildWhatsAppUrl } from "../lib/whatsapp";
import {
  calculateCustomerPaymentsSummary,
  calculateEventMetrics,
  calculateEventProfitMetrics,
  shouldRevealProfit,
} from "../lib/finance.server";
import {
  computeVendorExpensePrefillAmount,
  getDaysUntilLabel,
  getRelativeDueLabel,
} from "../lib/display-helpers";
import {
  EVENT_STATUS_LABELS,
  EXPENSE_CATEGORY_LABELS,
  formatDate,
  formatMoney,
  formatStartTime,
  getShopTodayStartUtc,
  getUtcDayBounds,
  mapVendorCategoryToExpenseCategory,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  VENDOR_CATEGORY_LABELS,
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
import { EmptyStateCard } from "../components/EmptyStateCard";
import { FormErrorBanner } from "../components/FormErrorBanner";
import { ConfirmModal } from "../components/ConfirmModal";
import {
  HeaderBandIcon,
  InitialsAvatar,
  PageHeaderBand,
  ProgressBar,
  SectionHeader,
} from "../components/DesignPrimitives";
import { LockedFeatureCard, LockedInlineCue } from "../components/PlanLock";
import { CategoryBreakdownChart, type CategoryDatum } from "../components/MiniCharts";
import { resolveSelectOptionValue } from "../lib/filter-controls";
import {
  isShopifyAuthBounceError,
  RouteErrorState,
} from "../components/RouteErrorState";

const EXPENSE_TONE_MAP: Record<string, CategoryDatum["tone"]> = {
  DECORATION: "accent",
  CATERING: "warm",
  PHOTOGRAPHY: "info",
  VIDEOGRAPHY: "info",
  VENUE: "success",
  SOUND_LIGHTING: "warning",
  TRANSPORT: "neutral",
  STAFF: "accent",
  OTHER: "neutral",
};

interface ActionResponse {
  ok: boolean;
  intent?: string;
  toast?: string;
  formError?: string;
  fieldErrors?: Record<string, string>;
  upgradeUrl?: string;
}

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const planContext = buildShopPlanContext(shop);
  const { features } = planContext;
  const eventId = params.id;
  if (!eventId) {
    throw new Response("Event not found", { status: 404 });
  }

  const [event, shopVendors, usage] = await Promise.all([
    prisma.event.findFirst({
      where: { id: eventId, shopId: shop.id },
      include: {
        customer: true,
        booking: {
          select: {
            id: true,
            status: true,
            shopifyOrder: {
              select: { orderName: true, financialStatus: true, cancelledAt: true },
            },
          },
        },
        eventVendors: {
          include: { vendor: true },
          orderBy: { createdAt: "asc" },
        },
        tasks: {
          orderBy: { dueDate: "asc" },
        },
        expenses: {
          include: {
            eventVendor: {
              select: {
                id: true,
                vendor: { select: { id: true, vendorName: true } },
              },
            },
          },
          orderBy: { expenseDate: "desc" },
        },
        ...(features.customerPayments
          ? {
              eventPayments: {
                orderBy: [{ receivedDate: "desc" }, { createdAt: "desc" }],
              },
            }
          : {}),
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
    getShopActiveUsage(shop.id, planContext.planKey, prisma),
  ]);

  if (!event) {
    throw new Response("Event not found", { status: 404 });
  }

  const { dayStart, dayEnd } = getUtcDayBounds(event.eventDate);
  const sameDateAssignments =
    features.vendorAvailability && event.status !== "CANCELLED"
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
  const includeProfit = shouldRevealProfit(request);
  const rawFinancials = calculateEventMetrics({
    sellingAmount: event.sellingAmount,
    taxAmount: event.taxAmount,
    estimatedBudget: event.estimatedBudget,
    assignments: event.eventVendors.map((ev) => ({
      id: ev.id,
      agreedCharge: ev.agreedCharge,
      vendorCharges: ev.vendor.charges,
    })),
    expenses: event.expenses.map((ex) => ({
      amount: ex.amount,
      eventVendorId: ex.eventVendorId,
    })),
  });
  const rawProfitFinancials = includeProfit
    ? calculateEventProfitMetrics(rawFinancials, event.status)
    : null;
  const eventPaymentsList =
    features.customerPayments && "eventPayments" in event && Array.isArray(event.eventPayments)
      ? (event.eventPayments as Array<{
          id: string;
          amount: { toFixed(n: number): string };
          receivedDate: Date;
          note: string | null;
        }>)
      : [];
  const paymentSummary = features.customerPayments
    ? calculateCustomerPaymentsSummary(
        event.sellingAmount,
        eventPaymentsList.map((p) => p.amount as never),
      )
    : null;

  const showVendorPaidStatus = planContext.planKey !== "free";
  const financials = {
    ...rawFinancials,
    pendingVendorPayments: features.advancedMoney
      ? rawFinancials.pendingVendorPayments
      : null,
    vendorBreakdowns: rawFinancials.vendorBreakdowns.map((vb) => ({
      eventVendorId: vb.eventVendorId,
      agreedCharge: vb.agreedCharge,
      paidSoFar: vb.paidSoFar,
      pendingAmount: features.advancedMoney ? vb.pendingAmount : null,
      linkedExpensesCount: vb.linkedExpensesCount,
      ...(showVendorPaidStatus ? { isFullyPaid: vb.isFullyPaid } : {}),
    })),
  };
  const profitFinancials = rawProfitFinancials
    ? {
        ...rawProfitFinancials,
        projectedProfit: features.advancedMoney
          ? rawProfitFinancials.projectedProfit
          : null,
        projectedProfitLabel: features.advancedMoney
          ? rawProfitFinancials.projectedProfitLabel
          : null,
        projectedMarginPct: features.advancedMoney
          ? rawProfitFinancials.projectedMarginPct
          : null,
        isNegativeProjectedProfit: features.advancedMoney
          ? rawProfitFinancials.isNegativeProjectedProfit
          : false,
      }
    : null;
  const whatsappUrl = features.whatsapp
    ? buildWhatsAppUrl({
        phone: event.customer.phone,
        customerName: event.customer.fullName,
        eventName: event.name,
        eventDateFormatted: formatDate(event.eventDate, shop.ianaTimezone),
      })
    : null;

  const expenseTotalsByCategory = new Map<string, number>();
  for (const ex of event.expenses) {
    expenseTotalsByCategory.set(
      ex.category,
      (expenseTotalsByCategory.get(ex.category) ?? 0) + Number(ex.amount.toString()),
    );
  }
  const expenseBreakdown: CategoryDatum[] = Array.from(expenseTotalsByCategory.entries())
    .map(([key, amount]) => ({
      key,
      label: EXPENSE_CATEGORY_LABELS[key as keyof typeof EXPENSE_CATEGORY_LABELS] ?? key,
      amount,
      tone: EXPENSE_TONE_MAP[key] ?? "neutral",
    }))
    .sort((a, b) => b.amount - a.amount);

  const daysUntilLabel = getDaysUntilLabel(
    event.eventDate,
    event.status,
    shop.ianaTimezone,
  );

  const vendorBreakdownMap = new Map(
    rawFinancials.vendorBreakdowns.map((vb) => [vb.eventVendorId, vb]),
  );

  const shopifyOrder = event.booking?.shopifyOrder;
  const orderFinancialUpper = (shopifyOrder?.financialStatus ?? "").toUpperCase();
  const isShopifyOrderRefundedOrCancelled = Boolean(
    shopifyOrder &&
      (shopifyOrder.cancelledAt !== null ||
        orderFinancialUpper === "REFUNDED" ||
        orderFinancialUpper === "PARTIALLY_REFUNDED" ||
        orderFinancialUpper === "VOIDED"),
  );
  const shopifyOrderNotice = isShopifyOrderRefundedOrCancelled && shopifyOrder
    ? `Shopify order ${shopifyOrder.orderName} is refunded/cancelled in Shopify (status: ${shopifyOrder.financialStatus}). EventFlow amounts are unchanged.`
    : null;

  return {
    shop,
    planContext,
    activeEventsUsage: usage.activeEventsProgress,
    todayYmd: todayStart.toISOString().slice(0, 10),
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
      startTimeFormatted: formatStartTime(event.startTime, shop.ianaTimezone),
      daysUntilLabel,
      eventLocation: event.eventLocation,
      guestCount: event.guestCount,
      packageTitle: event.packageTitle,
      status: event.status,
      notes: event.notes,
      currencyCode: event.currencyCode,
      bookingId: event.booking?.id ?? null,
      shopifyOrderNotice,
      customer: {
        id: event.customer.id,
        fullName: event.customer.fullName,
        email: event.customer.email,
        phone: event.customer.phone,
        whatsappUrl,
      },
      assignedVendors: event.eventVendors.map((ev) => {
        const vb = vendorBreakdownMap.get(ev.id);
        return {
          id: ev.id,
          vendorId: ev.vendorId,
          vendorName: ev.vendor.vendorName,
          businessName: ev.vendor.businessName,
          contactNumber: ev.vendor.contactNumber,
          serviceCategory: ev.vendor.serviceCategory,
          agreedCharge: vb?.agreedCharge ?? (ev.agreedCharge ?? ev.vendor.charges).toFixed(2),
          paidSoFar: vb?.paidSoFar ?? "0.00",
          pendingAmount: features.advancedMoney
            ? (vb?.pendingAmount ?? (ev.agreedCharge ?? ev.vendor.charges).toFixed(2))
            : null,
          linkedExpensesCount: vb?.linkedExpensesCount ?? 0,
          ...(showVendorPaidStatus ? { isFullyPaid: vb?.isFullyPaid ?? false } : {}),
          currencyCode: ev.currencyCode,
          notes: ev.notes ?? "",
        };
      }),
      tasks: sortTasksPendingFirst(event.tasks).map((t) => ({
        id: t.id,
        title: t.title,
        description: t.description ?? "",
        dueDate: t.dueDate?.toISOString() ?? null,
        dueDateYmd: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : "",
        priority: t.priority,
        status: t.status,
        isOverdue: t.status !== "COMPLETED" && t.dueDate !== null && t.dueDate < todayStart,
        relativeDueLabel: getRelativeDueLabel(t.dueDate, t.status, shop.ianaTimezone),
      })),
      expenses: event.expenses.map((ex) => ({
        id: ex.id,
        eventVendorId: ex.eventVendorId ?? "",
        vendorName: ex.eventVendor?.vendor.vendorName ?? null,
        title: ex.title,
        category: ex.category,
        amount: ex.amount.toFixed(2),
        currencyCode: ex.currencyCode,
        expenseDate: ex.expenseDate.toISOString(),
        expenseDateYmd: ex.expenseDate.toISOString().slice(0, 10),
        description: ex.description ?? "",
      })),
      expenseBreakdown,
      financials,
      profitFinancials,
      paymentSummary,
      payments: eventPaymentsList.map((p) => ({
        id: p.id,
        amount: p.amount.toFixed(2),
        receivedDate: p.receivedDate.toISOString(),
        receivedDateYmd: p.receivedDate.toISOString().slice(0, 10),
        note: p.note ?? "",
      })),
    },
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { shop, redirect } = await requireAuthenticatedShop(request);
  const planContext = buildShopPlanContext(shop);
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
    if (statusResult.status === "plan_limit_reached") {
      return Response.json(
        {
          ok: false,
          intent,
          formError: statusResult.message,
          upgradeUrl: "/app/plans",
        } satisfies ActionResponse,
        { status: 403 },
      );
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

  if (intent === "updateNotes") {
    const parsed = parseFormWithSchema(formData, eventNotesSchema);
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
    const ok = await updateEventNotes(shop.id, eventId, parsed.data.notes);
    if (!ok) {
      throw new Response("Event not found", { status: 404 });
    }
    return Response.json({
      ok: true,
      intent,
      toast: "Event notes saved.",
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
    const res = await removeVendorFromEventWithSummary(shop.id, eventId, eventVendorId);
    if (!res.removed) {
      return Response.json(
        { ok: false, intent, formError: "Vendor assignment not found." } satisfies ActionResponse,
        { status: 404 },
      );
    }
    return Response.json({
      ok: true,
      intent,
      toast:
        res.preservedExpensesCount > 0
          ? `Vendor removed. ${res.preservedExpensesCount} linked expense(s) kept on this event.`
          : "Vendor removed from event.",
    } satisfies ActionResponse);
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
    if (!created) {
      return Response.json(
        {
          ok: false,
          intent,
          formError: "Could not save expense: event or linked vendor assignment was not found.",
        } satisfies ActionResponse,
        { status: 400 },
      );
    }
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

  if (intent === "createPayment") {
    if (!planContext.features.customerPayments) {
      return Response.json(
        {
          ok: false,
          intent,
          formError: "Customer payments & balance due tracking is available on the Pro plan.",
          upgradeUrl: "/app/plans",
        } satisfies ActionResponse,
        { status: 403 },
      );
    }
    formData.set("eventId", eventId);
    const parsed = parseFormWithSchema(formData, eventPaymentFormSchema);
    if (!parsed.ok) {
      return Response.json(
        { ok: false, intent, formError: parsed.formError, fieldErrors: parsed.fieldErrors } satisfies ActionResponse,
        { status: 400 },
      );
    }
    const created = await createEventPayment(shop.id, parsed.data);
    if (!created) {
      return Response.json(
        { ok: false, intent, formError: "Event not found." } satisfies ActionResponse,
        { status: 404 },
      );
    }
    return Response.json({ ok: true, intent, toast: "Customer payment recorded." } satisfies ActionResponse);
  }

  if (intent === "deletePayment") {
    if (!planContext.features.customerPayments) {
      return Response.json(
        {
          ok: false,
          intent,
          formError: "Customer payments & balance due tracking is available on the Pro plan.",
          upgradeUrl: "/app/plans",
        } satisfies ActionResponse,
        { status: 403 },
      );
    }
    const paymentId = String(formData.get("paymentId") ?? "").trim();
    const ok = await deleteEventPayment(shop.id, paymentId, eventId);
    if (!ok) {
      return Response.json({ ok: false, intent, formError: "Payment not found." } satisfies ActionResponse, { status: 404 });
    }
    return Response.json({ ok: true, intent, toast: "Payment deleted." } satisfies ActionResponse);
  }

  return Response.json({ ok: false, formError: "Unsupported action." } satisfies ActionResponse, { status: 400 });
};

export default function EventDetailPage() {
  const { shop, planContext, activeEventsUsage, todayYmd, shopVendors, event } =
    useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionResponse>();
  const shopify = useAppBridge();

  const [eventStatus, setEventStatus] = useState(event.status);
  const [eventNotesInput, setEventNotesInput] = useState(event.notes ?? "");
  const [activeTab, setActiveTab] = useState<
    "all" | "overview" | "financials" | "payments" | "vendors" | "tasks" | "expenses"
  >("all");

  // Vendor assignment state
  const firstSelectableVendor =
    shopVendors.find((v) => !v.conflictReason && !v.isAlreadyAssigned) ?? null;
  const [showAssignVendor, setShowAssignVendor] = useState(false);
  const [editingEvId, setEditingEvId] = useState<string | null>(null);
  const [vendorId, setVendorId] = useState(firstSelectableVendor?.id ?? "");
  const [agreedCharge, setAgreedCharge] = useState("");
  const [vendorNotes, setVendorNotes] = useState("");
  const [removeVendorTarget, setRemoveVendorTarget] = useState<{
    id: string;
    name: string;
    linkedExpensesCount: number;
    paidSoFar: string;
  } | null>(null);
  const [selectedVendorId, setSelectedVendorId] = useState<string | null>(null);
  const triggerVendorRef = useRef<HTMLElement | null>(null);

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
  const [expenseVendorId, setExpenseVendorId] = useState("");
  const [expenseTitle, setExpenseTitle] = useState("");
  const [expenseCategory, setExpenseCategory] = useState("DECORATION");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expenseDate, setExpenseDate] = useState(todayYmd);
  const [expenseDescription, setExpenseDescription] = useState("");
  const [deleteExpenseTarget, setDeleteExpenseTarget] = useState<{ id: string; title: string } | null>(null);
  const [expenseFocusTick, setExpenseFocusTick] = useState(0);
  const expenseFormRef = useRef<HTMLDivElement | null>(null);
  const expenseAmountFieldRef = useRef<(HTMLElement & { focus?: () => void }) | null>(null);

  // Customer payments inline state
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentDate, setPaymentDate] = useState(todayYmd);
  const [paymentNote, setPaymentNote] = useState("");
  const [deletePaymentTarget, setDeletePaymentTarget] = useState<{ id: string; amount: string } | null>(null);

  useEffect(() => {
    setEventStatus(event.status);
  }, [event.status]);

  useEffect(() => {
    setEventNotesInput(event.notes ?? "");
  }, [event.notes]);

  const selectedVendor = selectedVendorId
    ? event.assignedVendors.find((v) => v.id === selectedVendorId) ?? null
    : null;

  useEffect(() => {
    if (!selectedVendor) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setSelectedVendorId(null);
        triggerVendorRef.current?.focus({ preventScroll: true });
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedVendor]);

  useEffect(() => {
    if (expenseFocusTick === 0 || !showExpenseForm) return;
    let timerId: number | undefined;
    const rafId = requestAnimationFrame(() => {
      expenseFormRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      timerId = window.setTimeout(() => {
        const field = expenseAmountFieldRef.current;
        if (!field) return;
        const innerInput =
          field.querySelector<HTMLInputElement>("input") ??
          field.shadowRoot?.querySelector<HTMLInputElement>("input");
        if (innerInput) {
          innerInput.focus({ preventScroll: true });
        } else if (typeof field.focus === "function") {
          field.focus();
        }
      }, 60);
    });
    return () => {
      cancelAnimationFrame(rafId);
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
      }
    };
  }, [expenseFocusTick, showExpenseForm]);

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
        setExpenseVendorId("");
        setExpenseTitle("");
        setExpenseAmount("");
        setExpenseDescription("");
      }
      if (fetcher.data.intent === "createPayment") {
        setShowPaymentForm(false);
        setPaymentAmount("");
        setPaymentDate(todayYmd);
        setPaymentNote("");
      }
      if (fetcher.data.intent === "deletePayment") {
        setDeletePaymentTarget(null);
      }
    } else if (fetcher.state === "idle" && fetcher.data && !fetcher.data.ok && fetcher.data.formError) {
      shopify.toast.show(fetcher.data.formError, { isError: true });
    }
  }, [fetcher.state, fetcher.data, shopify, todayYmd]);

  const isSubmitting = fetcher.state !== "idle";
  const fieldErrors = fetcher.data && !fetcher.data.ok ? fetcher.data.fieldErrors : undefined;
  const getFormErrorFor = (...intents: string[]) =>
    fetcher.data &&
    !fetcher.data.ok &&
    (!fetcher.data.intent || intents.includes(fetcher.data.intent))
      ? fetcher.data
      : null;
  const getFieldErrorsFor = (...intents: string[]) =>
    getFormErrorFor(...intents)?.fieldErrors;
  const expenseFormError = getFormErrorFor("createExpense", "updateExpense");
  const expenseFieldErrors = getFieldErrorsFor("createExpense", "updateExpense");
  const taskFormError = getFormErrorFor("createTask", "updateTask");
  const vendorFormError = getFormErrorFor("assignVendor", "updateEventVendor");
  const paymentFormError = getFormErrorFor("createPayment");

  const openCreateExpenseForm = () => {
    setEditingExpenseId(null);
    setExpenseVendorId("");
    setExpenseTitle("");
    setExpenseCategory("DECORATION");
    setExpenseAmount("");
    setExpenseDate(todayYmd);
    setExpenseDescription("");
    setShowExpenseForm(true);
  };

  const expenseCategoryOptions = Object.entries(EXPENSE_CATEGORY_LABELS).map(
    ([val, label]) => ({ value: val, label }),
  );
  const linkedVendorOptions = [
    { value: "", label: "None (general event expense)" },
    ...event.assignedVendors.map((v) => ({
      value: v.id,
      label: `${v.vendorName} — ${v.businessName}`,
    })),
  ];
  const { financials, profitFinancials } = event;
  const completedTasksCount = event.tasks.filter((t) => t.status === "COMPLETED").length;
  const effectiveBudgetNum = Number(financials.effectiveBudget);
  const paidSoFarNum = Number(financials.paidSoFar);
  const budgetTone =
    effectiveBudgetNum > 0 && paidSoFarNum > effectiveBudgetNum
      ? "critical"
      : effectiveBudgetNum > 0 && paidSoFarNum / effectiveBudgetNum >= 0.8
        ? "warning"
        : "success";
  const profitSoFarNum = profitFinancials ? Number(profitFinancials.profitSoFar) : 0;
  const projectedProfitNum = profitFinancials ? Number(profitFinancials.projectedProfit) : 0;

  const showOverview = activeTab === "all" || activeTab === "overview";
  const showFinancials = activeTab === "all" || activeTab === "financials";
  const showPayments = activeTab === "all" || activeTab === "payments";
  const showVendors = activeTab === "all" || activeTab === "vendors";
  const showTasks = activeTab === "all" || activeTab === "tasks";
  const showExpenses = activeTab === "all" || activeTab === "expenses";

  const submitForm = (entries: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(entries)) fd.set(k, v);
    fetcher.submit(fd, { method: "post" });
  };

  return (
    <s-page heading={event.name} inlineSize="large">
      {fetcher.data && !fetcher.data.ok ? (
        <FormErrorBanner
          message={fetcher.data.formError}
          actionHref={fetcher.data.upgradeUrl}
        />
      ) : null}

      {/* Hero Header Band */}
      <s-stack direction="block" gap="base">
        <PageHeaderBand
          eyebrow={event.eventType}
          title={event.name}
          badges={
            <>
              <EventStatusBadge status={event.status} />
              {event.daysUntilLabel ? (
                <span className="ef-header-band-pill">{event.daysUntilLabel}</span>
              ) : null}
            </>
          }
          meta={
            <>
              <span className="ef-header-band-meta-item">
                <HeaderBandIcon name="calendar" />
                <time
                  className="ef-header-band-meta-time"
                  dateTime={typeof event.eventDate === "string" ? event.eventDate : undefined}
                >
                  {formatDate(event.eventDate, shop.ianaTimezone)}
                </time>
                {event.startTimeFormatted ? ` · ${event.startTimeFormatted}` : ""}
              </span>
              <span className="ef-header-band-meta-item">
                <HeaderBandIcon name="location" />
                <span>{event.eventLocation}</span>
              </span>
              <span className="ef-header-band-meta-item">
                <HeaderBandIcon name="person" />
                <span>{event.guestCount} guests</span>
              </span>
            </>
          }
          secondaryActions={[
            { label: "Back to Events", href: "/app/events", icon: "arrow-left" },
            {
              label: planContext.features.printableSummary
                ? "Print summary"
                : "Print summary (Pro)",
              href: `/app/events/${event.id}/print`,
              icon: "print",
            },
          ]}
          primaryAction={{
            label: "Edit Event",
            href: `/app/events/${event.id}/edit`,
            icon: "edit",
          }}
        />

        <div className="ef-card" style={{ padding: "14px 20px" }}>
          <s-stack direction="block" gap="small-200">
            <s-stack direction="inline" justifyContent="space-between" alignItems="end" gap="base">
              <s-stack direction="inline" gap="small-200" alignItems="end">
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
              </s-stack>
              <s-button
                variant="tertiary"
                tone="critical"
                commandFor="delete-event-modal"
                command="--show"
              >
                Delete Event
              </s-button>
            </s-stack>

            {(event.status === "COMPLETED" || event.status === "CANCELLED") &&
            activeEventsUsage.atLimit &&
            activeEventsUsage.limit !== null ? (
              <s-banner
                tone="warning"
                heading={`Active event limit reached (${activeEventsUsage.used} of ${activeEventsUsage.limit})`}
              >
                <s-paragraph>
                  This event stays editable, but reopening it to New, Confirmed, or In Progress
                  requires upgrading your plan or closing another active event.
                </s-paragraph>
                <div style={{ marginTop: "8px" }}>
                  <s-button variant="secondary" icon="plan" href="/app/plans">
                    View plans
                  </s-button>
                </div>
              </s-banner>
            ) : null}

            {/* Section Tabs */}
            <div className="ef-status-tabs" role="tablist" aria-label="Event sections">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "all"}
                className={`ef-tab-btn ${activeTab === "all" ? "ef-tab-btn--active" : ""}`}
                onClick={() => setActiveTab("all")}
              >
                All Sections
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "overview"}
                className={`ef-tab-btn ${activeTab === "overview" ? "ef-tab-btn--active" : ""}`}
                onClick={() => setActiveTab("overview")}
              >
                Overview
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "financials"}
                className={`ef-tab-btn ${activeTab === "financials" ? "ef-tab-btn--active" : ""}`}
                onClick={() => setActiveTab("financials")}
              >
                Financial Summary
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "payments"}
                className={`ef-tab-btn ${activeTab === "payments" ? "ef-tab-btn--active" : ""}`}
                onClick={() => setActiveTab("payments")}
              >
                Payments ({event.payments.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "vendors"}
                className={`ef-tab-btn ${activeTab === "vendors" ? "ef-tab-btn--active" : ""}`}
                onClick={() => setActiveTab("vendors")}
              >
                Vendors ({event.assignedVendors.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "tasks"}
                className={`ef-tab-btn ${activeTab === "tasks" ? "ef-tab-btn--active" : ""}`}
                onClick={() => setActiveTab("tasks")}
              >
                Tasks ({completedTasksCount}/{event.tasks.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "expenses"}
                className={`ef-tab-btn ${activeTab === "expenses" ? "ef-tab-btn--active" : ""}`}
                onClick={() => setActiveTab("expenses")}
              >
                Expenses ({event.expenses.length})
              </button>
            </div>
          </s-stack>
        </div>

      {showFinancials ? (
          <div className="ef-card">
            <s-stack direction="block" gap="base">
              <SectionHeader
                title="Financial Summary"
                subtitle="Plan, Actual, and Forecast breakdown for this event"
                icon="money"
              />

              {event.shopifyOrderNotice ? (
                <s-banner tone="warning" heading="Shopify order refunded/cancelled">
                  {event.shopifyOrderNotice}
                </s-banner>
              ) : null}

              {financials.isOverBudget ? (
                <s-banner tone="warning" heading="Over budget">
                  Paid so far ({formatMoney(financials.paidSoFar, event.currencyCode)}) exceeds Effective budget ({formatMoney(financials.effectiveBudget, event.currencyCode)}).
                </s-banner>
              ) : null}

              {event.status === "COMPLETED" &&
              financials.pendingVendorPayments !== null &&
              Number(financials.pendingVendorPayments) > 0 ? (
                <s-banner tone="warning" heading="Pending vendor payments">
                  {formatMoney(financials.pendingVendorPayments, event.currencyCode)} is still unpaid to vendors, final profit may change.
                </s-banner>
              ) : null}

              {profitFinancials &&
              (profitFinancials.isNegativeProfit ||
                (profitFinancials.isNegativeProjectedProfit &&
                  profitFinancials.projectedProfit !== null)) ? (
                <div
                  className="ef-list-card ef-list-card--overdue"
                  role="alert"
                  style={{ padding: "12px 14px" }}
                >
                  <s-stack direction="inline" alignItems="center" gap="small-200">
                    <s-icon type="alert-triangle" tone="critical" />
                    <span className="ef-money-negative">
                      Negative profit alert:{" "}
                      {profitFinancials.isNegativeProfit || profitFinancials.projectedProfit === null
                        ? `${profitFinancials.profitLabel} is ${formatMoney(profitFinancials.profitSoFar, event.currencyCode)}`
                        : `Projected profit is ${formatMoney(profitFinancials.projectedProfit, event.currencyCode)}`}
                      .
                    </span>
                  </s-stack>
                </div>
              ) : null}

              <s-stack direction="block" gap="small-200">
                <s-text color="subdued">Plan</s-text>
                <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
                  {financials.hasTax ? (
                    <>
                      <div className="ef-kpi-card" style={{ padding: "16px" }}>
                        <div className="ef-kpi-header">
                          <span className="ef-kpi-label">Selling amount (incl. tax)</span>
                          <s-badge tone="neutral" icon="money">Gross</s-badge>
                        </div>
                        <div className="ef-kpi-value">
                          <MoneyDisplay
                            amount={financials.sellingAmount}
                            currencyCode={event.currencyCode}
                            emphasis="strong"
                          />
                        </div>
                        <span className="ef-kpi-sub">Agreed client price</span>
                      </div>

                      <div className="ef-kpi-card" style={{ padding: "16px" }}>
                        <div className="ef-kpi-header">
                          <span className="ef-kpi-label">Tax</span>
                          <s-badge tone="neutral" icon="info">GST</s-badge>
                        </div>
                        <div className="ef-kpi-value">
                          <MoneyDisplay
                            amount={financials.taxAmount}
                            currencyCode={event.currencyCode}
                            emphasis="strong"
                          />
                        </div>
                        <span className="ef-kpi-sub">Tax included in selling price</span>
                      </div>

                      <div className="ef-kpi-card" style={{ padding: "16px" }}>
                        <div className="ef-kpi-header">
                          <span className="ef-kpi-label">Net revenue</span>
                          <s-badge tone="neutral" icon="money">Revenue</s-badge>
                        </div>
                        <div className="ef-kpi-value">
                          <MoneyDisplay
                            amount={financials.revenue}
                            currencyCode={event.currencyCode}
                            emphasis="strong"
                          />
                        </div>
                        <span className="ef-kpi-sub">Selling amount − Tax</span>
                      </div>
                    </>
                  ) : (
                    <div className="ef-kpi-card" style={{ padding: "16px" }}>
                      <div className="ef-kpi-header">
                        <span className="ef-kpi-label">Revenue</span>
                        <s-badge tone="neutral" icon="money">Revenue</s-badge>
                      </div>
                      <div className="ef-kpi-value">
                        <MoneyDisplay
                          amount={financials.revenue}
                          currencyCode={event.currencyCode}
                          emphasis="strong"
                        />
                      </div>
                      <span className="ef-kpi-sub">Agreed client price</span>
                    </div>
                  )}

                  <div className="ef-kpi-card" style={{ padding: "16px" }}>
                    <div className="ef-kpi-header">
                      <span className="ef-kpi-label">Effective budget</span>
                      <s-badge tone="neutral" icon="info">
                        {financials.budgetSourceLabel}
                      </s-badge>
                    </div>
                    <div className="ef-kpi-value">
                      <MoneyDisplay
                        amount={financials.effectiveBudget}
                        currencyCode={event.currencyCode}
                        emphasis="strong"
                      />
                    </div>
                    <span className="ef-kpi-sub">{financials.budgetSourceLabel}</span>
                  </div>

                  <div className="ef-kpi-card" style={{ padding: "16px" }}>
                    <div className="ef-kpi-header">
                      <span className="ef-kpi-label">Committed vendor cost</span>
                      <s-badge tone="neutral" icon="team">Vendors</s-badge>
                    </div>
                    <div className="ef-kpi-value">
                      <MoneyDisplay
                        amount={financials.committedVendorCost}
                        currencyCode={event.currencyCode}
                        emphasis="strong"
                      />
                    </div>
                    <span className="ef-kpi-sub">Sum of assigned vendor charges</span>
                  </div>
                </s-grid>
              </s-stack>

              <s-stack direction="block" gap="small-200">
                <s-text color="subdued">Actual</s-text>
                <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
                  <div className="ef-kpi-card" style={{ padding: "16px" }}>
                    <div className="ef-kpi-header">
                      <span className="ef-kpi-label">Paid so far</span>
                      <s-badge tone="neutral" icon="receipt-rupee">Actual</s-badge>
                    </div>
                    <div className="ef-kpi-value">
                      <MoneyDisplay
                        amount={financials.paidSoFar}
                        currencyCode={event.currencyCode}
                        emphasis="strong"
                      />
                    </div>
                    <span className="ef-kpi-sub">Sum of recorded expenses</span>
                  </div>

                  {financials.pendingVendorPayments !== null ? (
                    <div className="ef-kpi-card" style={{ padding: "16px" }}>
                      <div className="ef-kpi-header">
                        <span className="ef-kpi-label">Pending vendor payments</span>
                        <s-badge tone={Number(financials.pendingVendorPayments) > 0 ? "warning" : "success"} icon="clock">
                          {Number(financials.pendingVendorPayments) > 0 ? "Unpaid" : "Settled"}
                        </s-badge>
                      </div>
                      <div className="ef-kpi-value">
                        <MoneyDisplay
                          amount={financials.pendingVendorPayments}
                          currencyCode={event.currencyCode}
                          emphasis="strong"
                        />
                      </div>
                      <span className="ef-kpi-sub">Agreed vendor cost − linked paid</span>
                    </div>
                  ) : (
                    <LockedFeatureCard
                      title="Pending vendor payments"
                      description="Track agreed vs. paid vendor dues on this event."
                      requiredPlan="Pro"
                      compact
                    />
                  )}

                  {event.paymentSummary ? (
                    <>
                      <div className="ef-kpi-card" style={{ padding: "16px" }}>
                        <div className="ef-kpi-header">
                          <span className="ef-kpi-label">Received</span>
                          <s-badge tone="success" icon="check-circle">Customer</s-badge>
                        </div>
                        <div className="ef-kpi-value">
                          <MoneyDisplay
                            amount={event.paymentSummary.receivedAmount}
                            currencyCode={event.currencyCode}
                            emphasis="strong"
                          />
                        </div>
                        <span className="ef-kpi-sub">Customer payments received</span>
                      </div>

                      <div className="ef-kpi-card" style={{ padding: "16px" }}>
                        <div className="ef-kpi-header">
                          <span className="ef-kpi-label">Balance due</span>
                          <s-badge
                            tone={Number(event.paymentSummary.balanceDue) > 0 ? "warning" : "success"}
                            icon={Number(event.paymentSummary.balanceDue) > 0 ? "clock" : "check-circle"}
                          >
                            {Number(event.paymentSummary.balanceDue) > 0 ? "Due" : "Settled"}
                          </s-badge>
                        </div>
                        <div className="ef-kpi-value">
                          <MoneyDisplay
                            amount={event.paymentSummary.balanceDue}
                            currencyCode={event.currencyCode}
                            emphasis="strong"
                          />
                        </div>
                        <span className="ef-kpi-sub">Gross selling amount − Received</span>
                      </div>
                    </>
                  ) : (
                    <LockedFeatureCard
                      title="Customer payments & Balance due"
                      description="Record advance/balance receipts and track remaining balance due."
                      requiredPlan="Pro"
                      compact
                    />
                  )}

                  {profitFinancials ? (
                    <div className="ef-kpi-card" style={{ padding: "16px" }}>
                      <div className="ef-kpi-header">
                        <span className="ef-kpi-label">{profitFinancials.profitLabel}</span>
                        <s-badge
                          tone={profitSoFarNum >= 0 ? "success" : "critical"}
                          icon={profitSoFarNum >= 0 ? "money" : "alert-triangle"}
                        >
                          {profitFinancials.profitMarginPct !== null
                            ? `${profitFinancials.profitMarginPct}% margin`
                            : "Actual"}
                        </s-badge>
                      </div>
                      <div className="ef-kpi-value">
                        <MoneyDisplay
                          amount={profitFinancials.profitSoFar}
                          currencyCode={event.currencyCode}
                          emphasis={profitSoFarNum >= 0 ? "positive" : "negative"}
                        />
                      </div>
                      <span className="ef-kpi-sub">Revenue − Paid so far</span>
                    </div>
                  ) : (
                    <div className="ef-kpi-card" style={{ padding: "16px" }}>
                      <div className="ef-kpi-header">
                        <span className="ef-kpi-label">Actual profit &amp; margin</span>
                        <s-badge tone="neutral" icon="money">Hidden</s-badge>
                      </div>
                      <s-stack direction="block" gap="small-200">
                        <span className="ef-kpi-sub">
                          Calculated on request only.
                        </span>
                        <s-button
                          variant="primary"
                          icon="money"
                          href={`/app/events/${event.id}?profit=1`}
                        >
                          Calculate profit
                        </s-button>
                      </s-stack>
                    </div>
                  )}
                </s-grid>
              </s-stack>

              <s-stack direction="block" gap="small-200">
                <s-text color="subdued">Forecast</s-text>
                <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
                  {!planContext.features.advancedMoney ? (
                    <LockedFeatureCard
                      title="Projected profit & margin"
                      description="Forecast profit after committed vendor costs and effective budget."
                      requiredPlan="Pro"
                      compact
                    />
                  ) : profitFinancials && profitFinancials.projectedProfit !== null ? (
                    <div className="ef-kpi-card" style={{ padding: "16px" }}>
                      <div className="ef-kpi-header">
                        <span className="ef-kpi-label">
                          {profitFinancials.projectedProfitLabel ?? "Projected profit"}
                        </span>
                        <s-badge
                          tone={projectedProfitNum >= 0 ? "success" : "critical"}
                          icon={projectedProfitNum >= 0 ? "info" : "alert-triangle"}
                        >
                          {profitFinancials.projectedMarginPct !== null
                            ? `${profitFinancials.projectedMarginPct}% margin`
                            : "Forecast"}
                        </s-badge>
                      </div>
                      <div className="ef-kpi-value">
                        <MoneyDisplay
                          amount={profitFinancials.projectedProfit}
                          currencyCode={event.currencyCode}
                          emphasis={projectedProfitNum >= 0 ? "positive" : "negative"}
                        />
                      </div>
                      <span className="ef-kpi-sub">
                        Revenue − max(Effective budget, Paid + Pending)
                      </span>
                    </div>
                  ) : (
                    <div className="ef-kpi-card" style={{ padding: "16px" }}>
                      <div className="ef-kpi-header">
                        <span className="ef-kpi-label">Projected profit</span>
                        <s-badge tone="neutral" icon="info">Hidden</s-badge>
                      </div>
                      <span className="ef-kpi-sub">
                        Click &ldquo;Calculate profit&rdquo; above to compute Forecast profit and margin %.
                      </span>
                    </div>
                  )}
                </s-grid>
              </s-stack>

              <ProgressBar
                value={paidSoFarNum}
                max={effectiveBudgetNum > 0 ? effectiveBudgetNum : paidSoFarNum || 1}
                label="Budget Used (Paid so far vs Effective budget)"
                valueLabel={
                  effectiveBudgetNum > 0
                    ? `${formatMoney(financials.paidSoFar, event.currencyCode)} of ${formatMoney(financials.effectiveBudget, event.currencyCode)} (${Math.round((paidSoFarNum / effectiveBudgetNum) * 100)}%)`
                    : `${formatMoney(financials.paidSoFar, event.currencyCode)} recorded (no budget set)`
                }
                tone={budgetTone}
              />
            </s-stack>
          </div>
      ) : null}

      {showOverview ? (
          <div className="ef-two-col">
            <div className="ef-card">
              <s-stack direction="block" gap="base">
                <SectionHeader
                  title="Overview"
                  subtitle="Event details, package, and planning notes"
                  icon="calendar"
                />
                <s-grid gridTemplateColumns="repeat(auto-fit, minmax(175px, 1fr))" gap="base">
                  <s-stack direction="block" gap="small-100">
                    <s-text color="subdued">Event Type</s-text>
                    <s-badge tone="neutral" icon="calendar">{event.eventType}</s-badge>
                  </s-stack>
                  <s-stack direction="block" gap="small-100">
                    <s-text color="subdued">Event Date</s-text>
                    <DateDisplay value={event.eventDate} ianaTimezone={shop.ianaTimezone} />
                    {event.startTimeFormatted ? (
                      <s-text color="subdued">Start time: {event.startTimeFormatted}</s-text>
                    ) : null}
                  </s-stack>
                  <s-stack direction="block" gap="small-100">
                    <s-text color="subdued">Location</s-text>
                    <s-stack direction="inline" alignItems="center" gap="small-100">
                      <s-icon type="location" size="small" />
                      <s-text>{event.eventLocation}</s-text>
                    </s-stack>
                  </s-stack>
                  <s-stack direction="block" gap="small-100">
                    <s-text color="subdued">Guest Count</s-text>
                    <s-stack direction="inline" alignItems="center" gap="small-100">
                      <s-icon type="person" size="small" />
                      <s-text>{event.guestCount} guests</s-text>
                    </s-stack>
                  </s-stack>
                  <s-stack direction="block" gap="small-100">
                    <s-text color="subdued">Package</s-text>
                    <s-text>{event.packageTitle || "Custom / Manual"}</s-text>
                  </s-stack>
                  {event.bookingId ? (
                    <s-stack direction="block" gap="small-100">
                      <s-text color="subdued">Source Booking</s-text>
                      <s-link href={`/app/bookings/${event.bookingId}`}>View Booking</s-link>
                    </s-stack>
                  ) : null}
                </s-grid>

                <s-stack direction="block" gap="small-200">
                  <s-text-area
                    label="Event Notes"
                    autocomplete="off"
                    value={eventNotesInput}
                    rows={4}
                    maxLength={2000}
                    details="Add planning details, timing notes, or venue instructions (max 2,000 characters)."
                    error={
                      fetcher.data && !fetcher.data.ok && fetcher.data.intent === "updateNotes"
                        ? fieldErrors?.notes
                        : undefined
                    }
                    onInput={(e) => setEventNotesInput(e.currentTarget.value ?? "")}
                  />
                  <div>
                    <s-button
                      variant="secondary"
                      icon="check-circle"
                      onClick={() =>
                        submitForm({ intent: "updateNotes", notes: eventNotesInput })
                      }
                      {...(isSubmitting && fetcher.formData?.get("intent") === "updateNotes"
                        ? { loading: true }
                        : {})}
                    >
                      Save Notes
                    </s-button>
                  </div>
                </s-stack>
              </s-stack>
            </div>

            <div className="ef-card">
              <s-stack direction="block" gap="base">
                <SectionHeader
                  title="Customer Information"
                  subtitle="Event contact"
                  icon="person"
                />
                <s-stack direction="inline" alignItems="center" gap="base">
                  <InitialsAvatar name={event.customer.fullName} />
                  <s-stack direction="block" gap="small-100">
                    <s-heading>{event.customer.fullName}</s-heading>
                    <s-text color="subdued">{event.customer.email || "No email"}</s-text>
                    <s-text color="subdued">{event.customer.phone || "No phone"}</s-text>
                  </s-stack>
                </s-stack>
                {event.customer.email || event.customer.phone ? (
                  <s-stack direction="inline" gap="small-200">
                    {event.customer.email ? (
                      <s-button
                        variant="secondary"
                        icon="email"
                        href={`mailto:${event.customer.email}`}
                      >
                        Email
                      </s-button>
                    ) : null}
                    {event.customer.phone ? (
                      <s-button
                        variant="secondary"
                        icon="phone"
                        href={`tel:${event.customer.phone}`}
                      >
                        Call
                      </s-button>
                    ) : null}
                    {event.customer.whatsappUrl ? (
                      <s-button
                        variant="secondary"
                        icon="chat"
                        href={event.customer.whatsappUrl}
                        target="_blank"
                      >
                        WhatsApp
                      </s-button>
                    ) : !planContext.features.whatsapp && event.customer.phone ? (
                      <LockedInlineCue label="WhatsApp" requiredPlan="Growth/Pro" />
                    ) : null}
                  </s-stack>
                ) : null}
              </s-stack>
            </div>
          </div>
      ) : null}

      {showPayments && !planContext.features.customerPayments ? (
        <div className="ef-card">
          <s-stack direction="block" gap="base">
            <SectionHeader
              title="Payments Received"
              subtitle="Track advance and balance payments received from the customer"
              icon="money"
            />
            <LockedFeatureCard
              title="Customer Payments & Balance Due"
              description="Record advance and balance payments received from your client without altering profit calculations."
              requiredPlan="Pro"
            />
          </s-stack>
        </div>
      ) : null}

      {showPayments && event.paymentSummary ? (
        <div className="ef-card">
          <s-stack direction="block" gap="base">
            <SectionHeader
              title={`Payments Received (${event.payments.length})`}
              subtitle="Track advance and balance payments received from the customer"
              icon="money"
            />
            <s-stack direction="inline" gap="base">
              <s-button
                variant="secondary"
                icon="plus"
                onClick={() => {
                  setPaymentAmount(
                    event.paymentSummary && Number(event.paymentSummary.balanceDue) > 0
                      ? event.paymentSummary.balanceDue
                      : "",
                  );
                  setPaymentDate(todayYmd);
                  setPaymentNote("");
                  setShowPaymentForm(true);
                }}
              >
                Add Payment
              </s-button>
            </s-stack>

            {showPaymentForm ? (
              <s-box padding="base" borderWidth="base" borderRadius="base" background="subdued">
                <s-stack direction="block" gap="base">
                  <s-heading>Record Customer Payment</s-heading>
                  {paymentFormError ? (
                    <FormErrorBanner
                      message={paymentFormError.formError}
                      actionHref={paymentFormError.upgradeUrl}
                    />
                  ) : null}
                  <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
                    <s-money-field
                      label="Amount"
                      autocomplete="off"
                      currencyCode={event.currencyCode as never}
                      value={paymentAmount}
                      onInput={(e) => setPaymentAmount(e.currentTarget.value ?? "")}
                      error={fieldErrors?.amount}
                      required
                    />
                    <s-date-field
                      label="Received Date"
                      value={paymentDate}
                      onChange={(e) => setPaymentDate(e.currentTarget.value ?? "")}
                      error={fieldErrors?.receivedDate}
                      required
                    />
                    <s-text-field
                      label="Note (optional)"
                      autocomplete="off"
                      value={paymentNote}
                      onInput={(e) => setPaymentNote(e.currentTarget.value ?? "")}
                      error={fieldErrors?.note}
                    />
                  </s-grid>
                  <s-stack direction="inline" gap="base">
                    <s-button
                      variant="primary"
                      icon="check-circle"
                      onClick={() =>
                        submitForm({
                          intent: "createPayment",
                          amount: paymentAmount,
                          receivedDate: paymentDate,
                          note: paymentNote,
                        })
                      }
                      {...(isSubmitting ? { loading: true } : {})}
                    >
                      Save Payment
                    </s-button>
                    <s-button variant="tertiary" onClick={() => setShowPaymentForm(false)}>
                      Cancel
                    </s-button>
                  </s-stack>
                </s-stack>
              </s-box>
            ) : null}

            {event.payments.length === 0 ? (
              <EmptyStateCard
                heading="No customer payments recorded"
                subheading="Record advance or balance payments received for this event. Profit formulas do not depend on payments received."
                actionLabel="Add Payment"
                tone="info"
                onAction={() => {
                  setPaymentAmount(
                    event.paymentSummary && Number(event.paymentSummary.balanceDue) > 0
                      ? event.paymentSummary.balanceDue
                      : "",
                  );
                  setPaymentDate(todayYmd);
                  setPaymentNote("");
                  setShowPaymentForm(true);
                }}
              />
            ) : (
              <div className="ef-table-wrap">
                <s-table variant="auto">
                  <s-table-header-row>
                    <s-table-header>#</s-table-header>
                    <s-table-header>Received Date</s-table-header>
                    <s-table-header>Note</s-table-header>
                    <s-table-header format="numeric">Amount</s-table-header>
                    <s-table-header>Actions</s-table-header>
                  </s-table-header-row>
                  <s-table-body>
                    {event.payments.map((p, idx) => (
                      <s-table-row key={p.id}>
                        <s-table-cell>{idx + 1}</s-table-cell>
                        <s-table-cell>
                          <DateDisplay value={p.receivedDate} ianaTimezone={shop.ianaTimezone} />
                        </s-table-cell>
                        <s-table-cell>
                          {p.note || <s-text color="subdued">—</s-text>}
                        </s-table-cell>
                        <s-table-cell>
                          <MoneyDisplay
                            amount={p.amount}
                            currencyCode={event.currencyCode}
                            emphasis="strong"
                          />
                        </s-table-cell>
                        <s-table-cell>
                          <s-button
                            variant="tertiary"
                            tone="critical"
                            commandFor="delete-event-payment-modal"
                            command="--show"
                            onClick={() =>
                              setDeletePaymentTarget({ id: p.id, amount: p.amount })
                            }
                          >
                            Delete
                          </s-button>
                        </s-table-cell>
                      </s-table-row>
                    ))}
                  </s-table-body>
                </s-table>
              </div>
            )}
          </s-stack>
        </div>
      ) : null}

      {showVendors ? (
          <div className="ef-card">
            <s-stack direction="block" gap="base">
              <SectionHeader
                title={`Assigned Vendors (${event.assignedVendors.length})`}
                subtitle="Vendors booked for this event with contact links and agreed charges"
                icon="team"
                rightSlot={
                  !planContext.features.vendorAvailability ? (
                    <LockedInlineCue label="Conflict guard" requiredPlan="Growth/Pro" />
                  ) : !planContext.features.advancedMoney ? (
                    <LockedInlineCue label="Vendor pending dues" requiredPlan="Pro" />
                  ) : undefined
                }
              />
              {shopVendors.length > 0 ? (
                <s-stack direction="inline" gap="base">
                  <s-button
                    variant="secondary"
                    icon="plus"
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
                {vendorFormError ? (
                  <FormErrorBanner
                    message={vendorFormError.formError}
                    actionHref={vendorFormError.upgradeUrl}
                  />
                ) : null}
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
              tone="info"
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
            <div className="ef-vendor-compact-grid">
              {event.assignedVendors.map((v) => (
                <div
                  key={v.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`View details for ${v.vendorName}`}
                  className="ef-list-card ef-vendor-compact-card"
                  onClick={(e) => {
                    const target = e.target as HTMLElement | null;
                    if (target?.closest("a, s-link, button")) return;
                    triggerVendorRef.current = e.currentTarget;
                    setSelectedVendorId(v.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      triggerVendorRef.current = e.currentTarget;
                      setSelectedVendorId(v.id);
                    }
                  }}
                >
                  <div className="ef-vendor-compact-header">
                    <div className="ef-vendor-compact-identity">
                      <InitialsAvatar name={v.vendorName} />
                      <div className="ef-vendor-compact-name">{v.vendorName}</div>
                    </div>
                    <VendorCategoryBadge category={v.serviceCategory} />
                  </div>

                  <div className="ef-vendor-compact-footer">
                    {planContext.planKey !== "free" ? (
                      <div>
                        {v.isFullyPaid ? (
                          <s-badge tone="success" icon="check-circle">
                            Fully paid
                          </s-badge>
                        ) : v.pendingAmount !== null ? (
                          <span className="ef-vendor-balance-line ef-tabular">
                            Balance {formatMoney(v.pendingAmount, v.currencyCode)} to pay
                          </span>
                        ) : (
                          <LockedInlineCue label="Balance" requiredPlan="Pro" />
                        )}
                      </div>
                    ) : null}
                    <span className="ef-vendor-details-hint" aria-hidden="true">
                      <span>Details</span>
                      <s-icon type="chevron-right" size="small" />
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
            </s-stack>
          </div>
      ) : null}

      {selectedVendor ? (
        <div
          className="ef-vendor-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedVendorId(null);
              triggerVendorRef.current?.focus({ preventScroll: true });
            }
          }}
        >
          <div
            className="ef-vendor-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ef-vendor-modal-title"
          >
            <s-stack direction="block" gap="base">
              <div className="ef-vendor-modal-header">
                <s-stack direction="inline" alignItems="center" gap="small-200">
                  <InitialsAvatar name={selectedVendor.vendorName} />
                  <s-stack direction="block" gap="small-100">
                    <h2 id="ef-vendor-modal-title" className="ef-section-title">
                      {selectedVendor.vendorName}
                    </h2>
                    <s-text color="subdued">{selectedVendor.businessName}</s-text>
                  </s-stack>
                </s-stack>
                <s-stack direction="inline" alignItems="center" gap="small-100">
                  <VendorCategoryBadge category={selectedVendor.serviceCategory} />
                  <button
                    type="button"
                    className="ef-vendor-modal-close"
                    aria-label="Close vendor details"
                    onClick={() => {
                      setSelectedVendorId(null);
                      triggerVendorRef.current?.focus({ preventScroll: true });
                    }}
                  >
                    ×
                  </button>
                </s-stack>
              </div>

              <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="small-200">
                <s-button
                  variant="secondary"
                  icon="phone"
                  href={`tel:${selectedVendor.contactNumber}`}
                >
                  {selectedVendor.contactNumber}
                </s-button>
                {selectedVendor.isFullyPaid ? (
                  <s-badge tone="success" icon="check-circle">
                    Fully paid
                  </s-badge>
                ) : null}
              </s-stack>

              <div className="ef-vendor-metrics-row">
                <span className="ef-vendor-metric-label">Agreed charge</span>
                <span className="ef-vendor-metric-label">Paid so far</span>
                <span className="ef-vendor-metric-label">Balance to pay</span>

                <div className="ef-vendor-metric-value">
                  <MoneyDisplay
                    amount={selectedVendor.agreedCharge}
                    currencyCode={selectedVendor.currencyCode}
                    emphasis="strong"
                  />
                </div>
                <div className="ef-vendor-metric-value">
                  <MoneyDisplay
                    amount={selectedVendor.paidSoFar}
                    currencyCode={selectedVendor.currencyCode}
                  />
                </div>
                <div className="ef-vendor-metric-value">
                  {selectedVendor.pendingAmount !== null ? (
                    <MoneyDisplay
                      amount={selectedVendor.pendingAmount}
                      currencyCode={selectedVendor.currencyCode}
                      emphasis={selectedVendor.isFullyPaid ? "positive" : "strong"}
                    />
                  ) : (
                    <LockedInlineCue label="Balance" requiredPlan="Pro" />
                  )}
                </div>
              </div>

              {selectedVendor.notes ? (
                <s-text color="subdued">{selectedVendor.notes}</s-text>
              ) : null}

              <s-divider />

              <s-stack direction="inline" justifyContent="end" gap="small-100">
                <s-button
                  variant="secondary"
                  icon="receipt-rupee"
                  onClick={() => {
                    const targetVendor = selectedVendor;
                    setSelectedVendorId(null);
                    setEditingExpenseId(null);
                    setExpenseVendorId(targetVendor.id);
                    setExpenseTitle(
                      `${targetVendor.vendorName} - ${VENDOR_CATEGORY_LABELS[targetVendor.serviceCategory] ?? targetVendor.serviceCategory}`,
                    );
                    setExpenseCategory(
                      mapVendorCategoryToExpenseCategory(targetVendor.serviceCategory),
                    );
                    setExpenseAmount(
                      computeVendorExpensePrefillAmount(
                        targetVendor.agreedCharge,
                        targetVendor.paidSoFar,
                        targetVendor.pendingAmount,
                      ),
                    );
                    setExpenseDate(todayYmd);
                    setExpenseDescription("");
                    setShowExpenseForm(true);
                    if (activeTab !== "all") {
                      setActiveTab("expenses");
                    }
                    setExpenseFocusTick((prev) => prev + 1);
                  }}
                >
                  Add expense
                </s-button>
                <s-button
                  variant="secondary"
                  icon="edit"
                  onClick={() => {
                    const targetVendor = selectedVendor;
                    setSelectedVendorId(null);
                    setEditingEvId(targetVendor.id);
                    setAgreedCharge(targetVendor.agreedCharge);
                    setVendorNotes(targetVendor.notes);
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
                  onClick={() => {
                    const targetVendor = selectedVendor;
                    setRemoveVendorTarget({
                      id: targetVendor.id,
                      name: targetVendor.vendorName,
                      linkedExpensesCount: targetVendor.linkedExpensesCount,
                      paidSoFar: targetVendor.paidSoFar,
                    });
                    requestAnimationFrame(() => setSelectedVendorId(null));
                  }}
                >
                  Remove
                </s-button>
              </s-stack>
            </s-stack>
          </div>
        </div>
      ) : null}

      {showTasks ? (
          <div className="ef-card">
            <s-stack direction="block" gap="base">
              <SectionHeader
                title={`Event Tasks (${event.tasks.length})`}
                subtitle="Track milestones, priorities, and overdue tasks"
                icon="clipboard-checklist"
              />
              {event.tasks.length > 0 ? (
                <ProgressBar
                  value={completedTasksCount}
                  max={event.tasks.length}
                  label="Task Progress"
                  valueLabel={`${completedTasksCount} of ${event.tasks.length} done`}
                  tone={completedTasksCount === event.tasks.length ? "success" : "accent"}
                />
              ) : null}
              <s-stack direction="inline" gap="base">
                <s-button
                  variant="secondary"
                  icon="plus"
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
                {taskFormError ? (
                  <FormErrorBanner
                    message={taskFormError.formError}
                    actionHref={taskFormError.upgradeUrl}
                  />
                ) : null}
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
                    details="Leave blank for no due date"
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
              tone="warning"
              onAction={() => {
                setEditingTaskId(null);
                setTaskDueDate(event.eventDate.slice(0, 10));
                setShowTaskForm(true);
              }}
            />
          ) : (
            <s-stack direction="block" gap="small-200">
              {event.tasks.map((t) => {
                const isDone = t.status === "COMPLETED";
                return (
                  <div
                    key={t.id}
                    className={`ef-list-card ${t.isOverdue ? "ef-list-card--overdue" : ""}`}
                  >
                    <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
                      <s-stack direction="block" gap="small-100">
                        <s-stack direction="inline" alignItems="center" gap="small-200">
                          <span className={isDone ? "ef-strikethrough ef-muted" : undefined}>
                            <s-heading>{t.title}</s-heading>
                          </span>
                          {t.isOverdue ? <OverdueBadge /> : null}
                          <TaskPriorityBadge priority={t.priority} />
                          <TaskStatusBadge status={t.status} />
                        </s-stack>
                        <s-stack direction="inline" alignItems="center" gap="small-200">
                          <DateDisplay value={t.dueDate} ianaTimezone={shop.ianaTimezone} />
                          {t.relativeDueLabel ? (
                            <s-text color={t.isOverdue ? "subdued" : "subdued"}>
                              ({t.relativeDueLabel})
                            </s-text>
                          ) : null}
                        </s-stack>
                        {t.description ? <s-text color="subdued">{t.description}</s-text> : null}
                      </s-stack>

                      <s-stack direction="inline" gap="small-100">
                        {!isDone ? (
                          <s-button
                            variant="secondary"
                            icon="check-circle"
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
                          icon="edit"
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
                    </s-stack>
                  </div>
                );
              })}
            </s-stack>
          )}
            </s-stack>
          </div>
      ) : null}

      {showExpenses ? (
          <div className="ef-card">
            <s-stack direction="block" gap="base">
              <SectionHeader
                title={`Event Expenses (${event.expenses.length})`}
                subtitle="Recorded costs and category breakdown"
                icon="receipt-rupee"
              />
              {event.expenseBreakdown.length > 0 ? (
                <CategoryBreakdownChart
                  title="Expense Breakdown by Category"
                  data={event.expenseBreakdown}
                  currencyCode={event.currencyCode}
                />
              ) : null}
              <s-stack direction="inline" gap="base">
                <s-button
                  variant="secondary"
                  icon="plus"
                  onClick={openCreateExpenseForm}
                >
                  Add Expense
                </s-button>
              </s-stack>

          {showExpenseForm ? (
            <div ref={expenseFormRef}>
              <s-box padding="base" borderWidth="base" borderRadius="base" background="subdued">
                <s-stack direction="block" gap="base">
                  <s-heading>{editingExpenseId ? "Edit Expense" : "Record Expense"}</s-heading>
                  {expenseFormError ? (
                    <FormErrorBanner
                      message={expenseFormError.formError}
                      actionHref={expenseFormError.upgradeUrl}
                    />
                  ) : null}
                  <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
                    <s-text-field
                      label="Expense Title"
                      autocomplete="off"
                      value={expenseTitle}
                      onInput={(e) => setExpenseTitle(e.currentTarget.value ?? "")}
                      onChange={(e) => setExpenseTitle(e.currentTarget.value ?? "")}
                      error={expenseFieldErrors?.title}
                      required
                    />
                    <s-select
                      label="Category"
                      value={expenseCategory}
                      onChange={(e) => {
                        const raw = e.currentTarget.value ?? "OTHER";
                        setExpenseCategory(
                          resolveSelectOptionValue(raw, expenseCategoryOptions) || "OTHER",
                        );
                      }}
                    >
                      {Object.entries(EXPENSE_CATEGORY_LABELS).map(([val, label]) => (
                        <s-option key={val} value={val}>
                          {label}
                        </s-option>
                      ))}
                    </s-select>
                    <s-money-field
                      ref={expenseAmountFieldRef as never}
                      label="Amount"
                      autocomplete="off"
                      currencyCode={event.currencyCode as never}
                      value={expenseAmount}
                      onInput={(e) => setExpenseAmount(e.currentTarget.value ?? "")}
                      onChange={(e) => setExpenseAmount(e.currentTarget.value ?? "")}
                      error={expenseFieldErrors?.amount}
                      required
                    />
                  <s-date-field
                    label="Expense Date"
                    value={expenseDate}
                    onInput={(e) => setExpenseDate(e.currentTarget.value ?? "")}
                    onChange={(e) => setExpenseDate(e.currentTarget.value ?? "")}
                    error={expenseFieldErrors?.expenseDate}
                    required
                  />
                  <s-select
                    label="Linked Vendor (optional)"
                    value={expenseVendorId}
                    onChange={(e) => {
                      const raw = e.currentTarget.value ?? "";
                      setExpenseVendorId(
                        resolveSelectOptionValue(raw, linkedVendorOptions),
                      );
                    }}
                    error={expenseFieldErrors?.eventVendorId}
                  >
                    <s-option value="">None (general event expense)</s-option>
                    {event.assignedVendors.map((v) => (
                      <s-option key={v.id} value={v.id}>
                        {v.vendorName} — {v.businessName}
                      </s-option>
                    ))}
                  </s-select>
                </s-grid>
                <s-text-area
                  label="Description"
                  autocomplete="off"
                  value={expenseDescription}
                  rows={2}
                  onInput={(e) => setExpenseDescription(e.currentTarget.value ?? "")}
                  onChange={(e) => setExpenseDescription(e.currentTarget.value ?? "")}
                />
                <s-stack direction="inline" gap="base">
                  <s-button
                    variant="primary"
                    onClick={() =>
                      submitForm({
                        intent: editingExpenseId ? "updateExpense" : "createExpense",
                        ...(editingExpenseId ? { expenseId: editingExpenseId } : {}),
                        eventVendorId: resolveSelectOptionValue(
                          expenseVendorId,
                          linkedVendorOptions,
                        ),
                        title: expenseTitle,
                        category: resolveSelectOptionValue(
                          expenseCategory,
                          expenseCategoryOptions,
                        ),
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
            </div>
          ) : null}

          {event.expenses.length === 0 ? (
            <EmptyStateCard
              heading="No expenses recorded"
              subheading="Record event costs to calculate actual profit."
              actionLabel="Add Expense"
              tone="warning"
              onAction={openCreateExpenseForm}
            />
          ) : (
            <div className="ef-table-wrap">
              <s-table variant="auto">
                <s-table-header-row>
                  <s-table-header>Expense</s-table-header>
                  <s-table-header>Category</s-table-header>
                  <s-table-header>Linked Vendor</s-table-header>
                  <s-table-header>Date</s-table-header>
                  <s-table-header format="numeric">Amount</s-table-header>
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
                        {ex.vendorName ? (
                          <s-badge tone="neutral" icon="team">
                            {ex.vendorName}
                          </s-badge>
                        ) : (
                          <s-text color="subdued">—</s-text>
                        )}
                      </s-table-cell>
                      <s-table-cell>
                        <DateDisplay value={ex.expenseDate} ianaTimezone={shop.ianaTimezone} />
                      </s-table-cell>
                      <s-table-cell>
                        <MoneyDisplay
                          amount={ex.amount}
                          currencyCode={ex.currencyCode}
                          emphasis="strong"
                        />
                      </s-table-cell>
                      <s-table-cell>
                        <s-stack direction="inline" gap="small-100">
                          <s-button
                            variant="secondary"
                            icon="edit"
                            onClick={() => {
                              setEditingExpenseId(ex.id);
                              setExpenseVendorId(ex.eventVendorId);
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
            </div>
          )}
            </s-stack>
          </div>
      ) : null}
      </s-stack>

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
            ? removeVendorTarget.linkedExpensesCount > 0
              ? `Remove ${removeVendorTarget.name} from this event? ${removeVendorTarget.linkedExpensesCount} recorded expense(s) totaling ${formatMoney(removeVendorTarget.paidSoFar, event.currencyCode)} are linked to this vendor and will be kept on this event.`
              : `Remove ${removeVendorTarget.name} from this event?`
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
      <ConfirmModal
        id="delete-event-payment-modal"
        heading="Delete Customer Payment"
        body={
          deletePaymentTarget
            ? `Remove recorded payment of ${formatMoney(deletePaymentTarget.amount, event.currencyCode)}?`
            : "Remove this recorded payment?"
        }
        confirmLabel="Delete Payment"
        loading={isSubmitting}
        onConfirm={() =>
          deletePaymentTarget &&
          submitForm({ intent: "deletePayment", paymentId: deletePaymentTarget.id })
        }
      />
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
