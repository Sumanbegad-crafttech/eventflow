import { useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import {
  buildShopPlanContext,
  getShopActiveUsage,
  PlanLimitError,
} from "../models/billing.server";
import { createEvent } from "../models/event.server";
import { createEventSchema, parseFormWithSchema } from "../lib/validation.server";
import {
  MIN_EVENT_ESTIMATED_BUDGET,
  validateEstimatedBudgetClient,
} from "../lib/event-form-validation";
import { EVENT_STATUS_LABELS } from "../lib/format";
import { FormErrorBanner } from "../components/FormErrorBanner";
import { PageHeaderBand, SectionHeader } from "../components/DesignPrimitives";
import { LimitReachedBanner } from "../components/PlanLock";

interface ActionResponse {
  ok: false;
  formError: string;
  fieldErrors?: Record<string, string>;
  upgradeUrl?: string;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const planContext = buildShopPlanContext(shop);
  const [customers, usage] = await Promise.all([
    prisma.customer.findMany({
      where: { shopId: shop.id },
      orderBy: { fullName: "asc" },
      select: { id: true, fullName: true, email: true },
    }),
    getShopActiveUsage(shop.id, planContext.planKey, prisma),
  ]);
  return {
    shop,
    customers,
    planContext,
    activeEventsUsage: usage.activeEventsProgress,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, redirect } = await requireAuthenticatedShop(request);
  if (!shop.currencyCode) {
    return Response.json(
      {
        ok: false,
        formError: "Store currency is not synced yet. Reload and try again.",
      } satisfies ActionResponse,
      { status: 400 },
    );
  }

  const formData = await request.formData();
  const parsed = parseFormWithSchema(formData, createEventSchema);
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

  try {
    const created = await createEvent(shop.id, shop.currencyCode, parsed.data);
    return redirect(`/app/events/${created.id}`);
  } catch (error) {
    if (error instanceof PlanLimitError) {
      return Response.json(
        {
          ok: false,
          formError: error.message,
          upgradeUrl: error.upgradeUrl,
        } satisfies ActionResponse,
        { status: 403 },
      );
    }
    throw error;
  }
};

export default function NewEventPage() {
  const { shop, customers, planContext, activeEventsUsage } =
    useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionResponse>();

  const [name, setName] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [eventType, setEventType] = useState("Wedding");
  const [eventDate, setEventDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [eventLocation, setEventLocation] = useState("");
  const [guestCount, setGuestCount] = useState("50");
  const [packageTitle, setPackageTitle] = useState("");
  const [sellingAmount, setSellingAmount] = useState("0.00");
  const [taxAmount, setTaxAmount] = useState("0.00");
  const [estimatedBudget, setEstimatedBudget] = useState("500.00");
  const [clientBudgetError, setClientBudgetError] = useState<string | undefined>();
  const [status, setStatus] = useState("NEW");
  const [notes, setNotes] = useState("");

  const isSubmitting = fetcher.state !== "idle";
  const fieldErrors = fetcher.data?.fieldErrors;
  const activeBudgetError = clientBudgetError ?? fieldErrors?.estimatedBudget;

  const handleSubmit = () => {
    const budgetErr = validateEstimatedBudgetClient(estimatedBudget);
    if (budgetErr) {
      setClientBudgetError(budgetErr);
      return;
    }
    setClientBudgetError(undefined);
    const fd = new FormData();
    fd.set("name", name);
    fd.set("customerId", customerId);
    fd.set("customerName", customerName);
    fd.set("customerEmail", customerEmail);
    fd.set("customerPhone", customerPhone);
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

  return (
    <s-page heading="Create Event" inlineSize="large">
      {clientBudgetError ? (
        <FormErrorBanner message={clientBudgetError} />
      ) : fetcher.data && !fetcher.data.ok ? (
        <FormErrorBanner
          message={fetcher.data.formError}
          actionHref={fetcher.data.upgradeUrl}
        />
      ) : null}

      <s-stack direction="block" gap="base">
        {activeEventsUsage.atLimit && activeEventsUsage.limit !== null ? (
          <LimitReachedBanner
            resourceLabel="active events"
            used={activeEventsUsage.used}
            limit={activeEventsUsage.limit}
            planName={planContext.planName}
          />
        ) : null}
        <PageHeaderBand
          eyebrow="New Event"
          title="Create Event"
          subtitle="Set up a new manual event with schedule, customer contact, and pricing"
          secondaryActions={[
            { label: "Back to Events", href: "/app/events", icon: "arrow-left" },
          ]}
          primaryAction={{
            label: "Create Event",
            icon: "check-circle",
            loading: isSubmitting,
            disabled: activeEventsUsage.atLimit,
            onClick: handleSubmit,
          }}
        />

        {/* Section 1: Event Details */}
        <div className="ef-card">
          <s-stack direction="block" gap="base">
            <SectionHeader
              title="Event Details"
              subtitle="Core event schedule, venue, and guest information"
              icon="calendar"
            />
              <s-grid gridTemplateColumns="repeat(auto-fit, minmax(240px, 1fr))" gap="base">
                <s-text-field
                  label="Event Name"
                  autocomplete="off"
                  value={name}
                  onInput={(e) => setName(e.currentTarget.value ?? "")}
                  error={fieldErrors?.name}
                  details="Shown across Dashboard, Events, Tasks, and Expenses"
                  required
                  placeholder="e.g. Sharma Wedding"
                />
                <s-text-field
                  label="Event Type"
                  autocomplete="off"
                  value={eventType}
                  onInput={(e) => setEventType(e.currentTarget.value ?? "")}
                  error={fieldErrors?.eventType}
                  details="Used for filtering and categorization"
                  required
                  placeholder="Wedding, Birthday, Corporate..."
                />
                <s-date-field
                  label="Event Date"
                  value={eventDate}
                  onChange={(e) => setEventDate(e.currentTarget.value ?? "")}
                  error={fieldErrors?.eventDate}
                  required
                />
                <div className="ef-native-field">
                  <label className="ef-native-label" htmlFor="ef-new-start-time">
                    Start Time (optional)
                  </label>
                  <input
                    id="ef-new-start-time"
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
                  placeholder="Venue / City"
                />
                <s-number-field
                  label="Guest Count"
                  autocomplete="off"
                  min={1}
                  value={guestCount}
                  onInput={(e) => setGuestCount(e.currentTarget.value ?? "")}
                  error={fieldErrors?.guestCount}
                  details="Estimated headcount"
                  required
                />
                <s-text-field
                  label="Selected Package"
                  autocomplete="off"
                  value={packageTitle}
                  onInput={(e) => setPackageTitle(e.currentTarget.value ?? "")}
                  error={fieldErrors?.packageTitle}
                  placeholder="Optional package name"
                />
                <s-select
                  label="Initial Status"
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

        {/* Section 2: Customer */}
        <div className="ef-card">
          <s-stack direction="block" gap="base">
            <SectionHeader
              title="Customer"
              subtitle="Link an existing customer or enter a new contact"
              icon="person"
            />
              <s-select
                label="Customer"
                value={customerId}
                onChange={(e) => setCustomerId(e.currentTarget.value ?? "")}
                error={fieldErrors?.customerId}
                details="Choose an existing customer or leave blank to create one below"
              >
                <s-option value="">Create new customer below</s-option>
                {customers.map((c) => (
                  <s-option key={c.id} value={c.id}>
                    {c.email ? `${c.fullName} (${c.email})` : c.fullName}
                  </s-option>
                ))}
              </s-select>
              {!customerId ? (
                <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
                  <s-text-field
                    label="New Customer Full Name"
                    autocomplete="name"
                    value={customerName}
                    onInput={(e) => setCustomerName(e.currentTarget.value ?? "")}
                    error={fieldErrors?.customerName}
                    placeholder="Full name"
                    required
                  />
                  <s-email-field
                    label="New Customer Email"
                    autocomplete="email"
                    value={customerEmail}
                    onInput={(e) => setCustomerEmail(e.currentTarget.value ?? "")}
                    error={fieldErrors?.customerEmail}
                    placeholder="name@example.com"
                  />
                  <s-text-field
                    label="New Customer Phone"
                    autocomplete="off"
                    value={customerPhone}
                    onInput={(e) => setCustomerPhone(e.currentTarget.value ?? "")}
                    error={fieldErrors?.customerPhone}
                    placeholder="+91 98765 43210"
                  />
                </s-grid>
              ) : null}
            </s-stack>
        </div>

        {/* Section 3: Money (Pricing & Budget) */}
        <div className="ef-card">
          <s-stack direction="block" gap="base">
            <SectionHeader
              title="Pricing & Budget"
              subtitle="Client selling price and internal estimated event budget"
              icon="money"
            />
              <s-grid gridTemplateColumns="repeat(auto-fit, minmax(240px, 1fr))" gap="base">
                <s-money-field
                  label="Selling Amount"
                  autocomplete="off"
                  currencyCode={(shop.currencyCode ?? "XXX") as never}
                  value={sellingAmount}
                  onInput={(e) => setSellingAmount(e.currentTarget.value ?? "")}
                  error={fieldErrors?.sellingAmount}
                  details="Total agreed price charged to customer (including any tax)"
                  required
                />
                <s-money-field
                  label="Tax included in price (GST)"
                  autocomplete="off"
                  currencyCode={(shop.currencyCode ?? "XXX") as never}
                  min={0}
                  value={taxAmount}
                  onInput={(e) => setTaxAmount(e.currentTarget.value ?? "")}
                  error={fieldErrors?.taxAmount}
                  details="Optional tax included in Selling Amount (Net revenue = Selling − Tax)"
                />
                <s-money-field
                  label="Estimated Budget"
                  autocomplete="off"
                  currencyCode={(shop.currencyCode ?? "XXX") as never}
                  min={MIN_EVENT_ESTIMATED_BUDGET}
                  details={`Minimum ${MIN_EVENT_ESTIMATED_BUDGET} when creating manually (booking conversions can leave 0 to use vendor charges as the budget)`}
                  value={estimatedBudget}
                  onInput={(e) => {
                    const val = e.currentTarget.value ?? "";
                    setEstimatedBudget(val);
                    if (clientBudgetError) {
                      setClientBudgetError(validateEstimatedBudgetClient(val));
                    }
                  }}
                  error={activeBudgetError}
                  required
                />
              </s-grid>
            </s-stack>
        </div>

        {/* Section 4: Notes */}
        <div className="ef-card">
          <s-stack direction="block" gap="base">
            <SectionHeader
              title="Notes"
              subtitle="Optional setup instructions, theme details, or special requests"
              icon="note"
            />
              <s-text-area
                label="Notes"
                autocomplete="off"
                value={notes}
                onInput={(e) => setNotes(e.currentTarget.value ?? "")}
                error={fieldErrors?.notes}
                rows={3}
                placeholder="Decor colors, venue access timings, special requirements..."
              />
            </s-stack>
        </div>

        <div className="ef-sticky-form-actions">
          <s-stack direction="inline" gap="base">
            <s-button
              variant="primary"
              icon="check-circle"
              disabled={activeEventsUsage.atLimit}
              onClick={handleSubmit}
              {...(isSubmitting ? { loading: true } : {})}
            >
              Create Event
            </s-button>
            <s-button variant="secondary" href="/app/events">
              Cancel
            </s-button>
          </s-stack>
        </div>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
