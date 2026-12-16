import { useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { buildShopPlanContext, getShopActiveUsage } from "../models/billing.server";
import { deleteEvent, updateEvent } from "../models/event.server";
import { parseUpdateEventWithSavedBudget } from "../lib/validation.server";
import {
  MIN_EVENT_ESTIMATED_BUDGET,
  validateEstimatedBudgetClient,
} from "../lib/event-form-validation";
import { EVENT_STATUS_LABELS, formatDate } from "../lib/format";
import { FormErrorBanner } from "../components/FormErrorBanner";
import { ConfirmModal } from "../components/ConfirmModal";
import { PageHeaderBand, SectionHeader } from "../components/DesignPrimitives";
import { LimitReachedBanner } from "../components/PlanLock";

interface ActionResponse {
  ok: false;
  formError: string;
  fieldErrors?: Record<string, string>;
  upgradeUrl?: string;
}

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const planContext = buildShopPlanContext(shop);
  const eventId = params.id;
  if (!eventId) {
    throw new Response("Event not found", { status: 404 });
  }

  const [event, usage] = await Promise.all([
    prisma.event.findFirst({
      where: { id: eventId, shopId: shop.id },
    }),
    getShopActiveUsage(shop.id, planContext.planKey, prisma),
  ]);
  if (!event) {
    throw new Response("Event not found", { status: 404 });
  }

  return {
    shop,
    planContext,
    activeEventsUsage: usage.activeEventsProgress,
    event: {
      id: event.id,
      name: event.name,
      eventType: event.eventType,
      eventDate: event.eventDate.toISOString().slice(0, 10),
      startTime: event.startTime ?? "",
      eventLocation: event.eventLocation,
      guestCount: String(event.guestCount),
      packageTitle: event.packageTitle ?? "",
      sellingAmount: event.sellingAmount.toFixed(2),
      taxAmount: event.taxAmount.toFixed(2),
      estimatedBudget: event.estimatedBudget.toFixed(2),
      currencyCode: event.currencyCode,
      status: event.status,
      notes: event.notes ?? "",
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
  const intent = String(formData.get("intent") ?? "update");

  if (intent === "delete") {
    const deleted = await deleteEvent(shop.id, eventId);
    if (!deleted) {
      throw new Response("Event not found", { status: 404 });
    }
    return redirect("/app/events");
  }

  const existing = await prisma.event.findFirst({
    where: { id: eventId, shopId: shop.id },
    select: { estimatedBudget: true },
  });
  if (!existing) {
    throw new Response("Event not found", { status: 404 });
  }

  const parsed = parseUpdateEventWithSavedBudget(
    formData,
    existing.estimatedBudget.toFixed(2),
  );
  if (!parsed.ok) {
    return Response.json(
      {
        ok: false,
        formError: parsed.formError,
        fieldErrors: parsed.fieldErrors,
      } satisfies ActionResponse,
      { status: 400 },
    );
  }

  const result = await updateEvent(shop.id, eventId, parsed.data);
  if (result.status === "not_found") {
    throw new Response("Event not found", { status: 404 });
  }
  if (result.status === "plan_limit_reached") {
    return Response.json(
      {
        ok: false,
        formError: result.message,
        upgradeUrl: "/app/plans",
      } satisfies ActionResponse,
      { status: 403 },
    );
  }
  if (result.status === "vendor_date_conflict") {
    const targetDateLabel = formatDate(parsed.data.eventDate, shop.ianaTimezone);
    const conflictSummary = result.conflicts
      .map(
        (c) =>
          `${c.vendorName} (Booked for ${c.conflictEventName} on ${formatDate(c.conflictEventDate, shop.ianaTimezone)})`,
      )
      .join("; ");
    return Response.json(
      {
        ok: false,
        formError: `Cannot save event on ${targetDateLabel} because assigned vendor(s) are already booked: ${conflictSummary}. Remove the conflicting vendor(s) or choose another date.`,
        fieldErrors: {
          eventDate: `Vendor conflict on ${targetDateLabel}: ${conflictSummary}`,
        },
      } satisfies ActionResponse,
      { status: 400 },
    );
  }

  return redirect(`/app/events/${result.event.id}`);
};

export default function EditEventPage() {
  const { shop, planContext, activeEventsUsage, event } =
    useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionResponse>();

  const [name, setName] = useState(event.name);
  const [eventType, setEventType] = useState(event.eventType);
  const [eventDate, setEventDate] = useState(event.eventDate);
  const [startTime, setStartTime] = useState(event.startTime);
  const [eventLocation, setEventLocation] = useState(event.eventLocation);
  const [guestCount, setGuestCount] = useState(event.guestCount);
  const [packageTitle, setPackageTitle] = useState(event.packageTitle);
  const [sellingAmount, setSellingAmount] = useState(event.sellingAmount);
  const [taxAmount, setTaxAmount] = useState(event.taxAmount);
  const [estimatedBudget, setEstimatedBudget] = useState(event.estimatedBudget);
  const [clientBudgetError, setClientBudgetError] = useState<string | undefined>();
  const [status, setStatus] = useState<string>(event.status);
  const [notes, setNotes] = useState(event.notes);

  const isSubmitting = fetcher.state !== "idle";
  const fieldErrors = fetcher.data?.fieldErrors;
  const activeBudgetError = clientBudgetError ?? fieldErrors?.estimatedBudget;
  const startedBelowMinimum = Number(event.estimatedBudget) < MIN_EVENT_ESTIMATED_BUDGET;

  const handleSave = () => {
    const budgetErr = validateEstimatedBudgetClient(estimatedBudget, {
      isEdit: true,
      savedValue: event.estimatedBudget,
    });
    if (budgetErr) {
      setClientBudgetError(budgetErr);
      return;
    }
    setClientBudgetError(undefined);
    const fd = new FormData();
    fd.set("intent", "update");
    fd.set("name", name);
    fd.set("eventType", eventType);
    fd.set("eventDate", eventDate);
    fd.set("startTime", startTime);
    fd.set("eventLocation", eventLocation);
    fd.set("guestCount", guestCount);
    fd.set("packageTitle", packageTitle);
    fd.set("sellingAmount", sellingAmount);
    fd.set("taxAmount", taxAmount);
    fd.set("estimatedBudget", estimatedBudget);
    fd.set("status", status);
    fd.set("notes", notes);
    fetcher.submit(fd, { method: "post" });
  };

  const handleDelete = () => {
    const fd = new FormData();
    fd.set("intent", "delete");
    fetcher.submit(fd, { method: "post" });
  };

  return (
    <s-page heading={`Edit Event: ${event.name}`} inlineSize="large">
      {clientBudgetError ? (
        <FormErrorBanner message={clientBudgetError} />
      ) : fetcher.data && !fetcher.data.ok ? (
        <FormErrorBanner
          message={fetcher.data.formError}
          actionHref={fetcher.data.upgradeUrl}
        />
      ) : null}

      <s-stack direction="block" gap="base">
        {(event.status === "COMPLETED" || event.status === "CANCELLED") &&
        activeEventsUsage.atLimit &&
        activeEventsUsage.limit !== null ? (
          <LimitReachedBanner
            resourceLabel="active events"
            used={activeEventsUsage.used}
            limit={activeEventsUsage.limit}
            planName={planContext.planName}
          />
        ) : null}
        <PageHeaderBand
          eyebrow="Edit Event"
          title={`Edit: ${event.name}`}
          subtitle="Update schedule, pricing, budget, or planning notes"
          secondaryActions={[
            { label: "Back to Event", href: `/app/events/${event.id}`, icon: "arrow-left" },
          ]}
          primaryAction={{
            label: "Save Changes",
            icon: "check-circle",
            loading: isSubmitting,
            onClick: handleSave,
          }}
        />

        {/* Section 1: Event Details */}
        <div className="ef-card">
          <s-stack direction="block" gap="base">
            <SectionHeader
              title="Event Details"
              subtitle="Update event title, date, location, status, and guest count"
              icon="calendar"
            />
              <s-grid gridTemplateColumns="repeat(auto-fit, minmax(240px, 1fr))" gap="base">
                <s-text-field
                  label="Event Name"
                  autocomplete="off"
                  value={name}
                  onInput={(e) => setName(e.currentTarget.value ?? "")}
                  error={fieldErrors?.name}
                  required
                />
                <s-text-field
                  label="Event Type"
                  autocomplete="off"
                  value={eventType}
                  onInput={(e) => setEventType(e.currentTarget.value ?? "")}
                  error={fieldErrors?.eventType}
                  required
                />
                <s-date-field
                  label="Event Date"
                  value={eventDate}
                  onChange={(e) => setEventDate(e.currentTarget.value ?? "")}
                  error={fieldErrors?.eventDate}
                  details="Changing the date validates assigned vendor availability"
                  required
                />
                <div className="ef-native-field">
                  <label className="ef-native-label" htmlFor="ef-edit-start-time">
                    Start Time (optional)
                  </label>
                  <input
                    id="ef-edit-start-time"
                    className="ef-native-input"
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.currentTarget.value)}
                  />
                  {fieldErrors?.startTime ? (
                    <span className="ef-native-error">{fieldErrors.startTime}</span>
                  ) : (
                    <span className="ef-native-hint">
                      Shown in store timezone ({shop.ianaTimezone || "Asia/Kolkata"})
                    </span>
                  )}
                </div>
                <s-text-field
                  label="Event Location"
                  autocomplete="off"
                  value={eventLocation}
                  onInput={(e) => setEventLocation(e.currentTarget.value ?? "")}
                  error={fieldErrors?.eventLocation}
                  required
                />
                <s-number-field
                  label="Guest Count"
                  autocomplete="off"
                  value={guestCount}
                  min={1}
                  onInput={(e) => setGuestCount(e.currentTarget.value ?? "")}
                  error={fieldErrors?.guestCount}
                  required
                />
                <s-text-field
                  label="Selected Package"
                  autocomplete="off"
                  value={packageTitle}
                  onInput={(e) => setPackageTitle(e.currentTarget.value ?? "")}
                  error={fieldErrors?.packageTitle}
                />
                <s-select
                  label="Status"
                  value={status}
                  onChange={(e) => setStatus(e.currentTarget.value ?? "NEW")}
                  error={fieldErrors?.status}
                >
                  {Object.entries(EVENT_STATUS_LABELS).map(([val, label]) => (
                    <s-option key={val} value={val}>
                      {label}
                    </s-option>
                  ))}
                </s-select>
              </s-grid>
            </s-stack>
        </div>

        {/* Section 2: Pricing & Budget */}
        <div className="ef-card">
          <s-stack direction="block" gap="base">
            <SectionHeader
              title="Pricing & Budget"
              subtitle="Client selling amount and estimated budget"
              icon="money"
            />
              <s-grid gridTemplateColumns="repeat(auto-fit, minmax(240px, 1fr))" gap="base">
                <s-money-field
                  label="Selling Amount"
                  autocomplete="off"
                  currencyCode={event.currencyCode as never}
                  value={sellingAmount}
                  onInput={(e) => setSellingAmount(e.currentTarget.value ?? "")}
                  error={fieldErrors?.sellingAmount}
                  details="Total agreed price charged to customer (including any tax)"
                  required
                />
                <s-money-field
                  label="Tax included in price (GST)"
                  autocomplete="off"
                  currencyCode={event.currencyCode as never}
                  min={0}
                  value={taxAmount}
                  onInput={(e) => setTaxAmount(e.currentTarget.value ?? "")}
                  error={fieldErrors?.taxAmount}
                  details="Optional tax included in Selling Amount (Net revenue = Selling − Tax)"
                />
                <s-money-field
                  label="Estimated Budget"
                  autocomplete="off"
                  currencyCode={event.currencyCode as never}
                  min={
                    startedBelowMinimum &&
                    Number(estimatedBudget || 0) === Number(event.estimatedBudget)
                      ? 0
                      : MIN_EVENT_ESTIMATED_BUDGET
                  }
                  details="Leave 0 to use vendor charges as the budget (minimum 500 when setting a manual budget)"
                  value={estimatedBudget}
                  onInput={(e) => {
                    const val = e.currentTarget.value ?? "";
                    setEstimatedBudget(val);
                    if (clientBudgetError) {
                      setClientBudgetError(
                        validateEstimatedBudgetClient(val, {
                          isEdit: true,
                          savedValue: event.estimatedBudget,
                        }),
                      );
                    }
                  }}
                  error={activeBudgetError}
                  required
                />
              </s-grid>
            </s-stack>
        </div>

        {/* Section 3: Notes */}
        <div className="ef-card">
          <s-stack direction="block" gap="base">
            <SectionHeader
              title="Notes"
              subtitle="Internal planning details for your team"
              icon="note"
            />
              <s-text-area
                label="Notes"
                autocomplete="off"
                value={notes}
                onInput={(e) => setNotes(e.currentTarget.value ?? "")}
                error={fieldErrors?.notes}
                rows={3}
              />
            </s-stack>
        </div>

        <div className="ef-sticky-form-actions">
          <s-stack direction="inline" gap="base">
            <s-button
              variant="primary"
              icon="check-circle"
              onClick={handleSave}
              {...(isSubmitting ? { loading: true } : {})}
            >
              Save Changes
            </s-button>
            <s-button variant="secondary" href={`/app/events/${event.id}`}>
              Cancel
            </s-button>
            <s-button
              variant="tertiary"
              tone="critical"
              commandFor="delete-event-edit-modal"
              command="--show"
            >
              Delete Event
            </s-button>
          </s-stack>
        </div>
      </s-stack>

      <ConfirmModal
        id="delete-event-edit-modal"
        heading="Delete Event"
        body={`Deleting "${event.name}" will permanently delete all tasks, expenses, and vendor assignments for this event. Any linked booking will remain intact.`}
        confirmLabel="Delete Event"
        loading={isSubmitting}
        onConfirm={handleDelete}
      />
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
