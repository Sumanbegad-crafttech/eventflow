import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Link, useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { logPersonalDataAccess } from "../lib/access-log.server";
import { buildShopPlanContext, getShopActiveUsage } from "../models/billing.server";
import {
  buildEventLimitStatus,
  formatEventLimitWarningBody,
} from "../lib/plans";
import {
  convertBookingToEvent,
  deleteBooking,
  markBookingAsPaid,
  transitionBookingStatus,
  updateBookingDetails,
} from "../models/booking.server";
import {
  bookingDetailsSchema,
  deleteBookingSchema,
  markBookingPaidSchema,
  parseFormWithSchema,
} from "../lib/validation.server";
import { formatDate, formatStartTime } from "../lib/format";
import { buildWhatsAppUrl } from "../lib/whatsapp";
import { BookingStatusBadge, ShopifyPaymentBadge } from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { MoneyDisplay } from "../components/MoneyDisplay";
import { FormErrorBanner } from "../components/FormErrorBanner";
import { ConfirmModal } from "../components/ConfirmModal";
import {
  DateBlockBadge,
  InitialsAvatar,
  PageHeaderBand,
  SectionHeader,
} from "../components/DesignPrimitives";
import { LimitReachedBanner, LockedInlineCue } from "../components/PlanLock";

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
  const bookingId = params.id;
  if (!bookingId) {
    throw new Response("Booking not found", { status: 404 });
  }

  const [booking, usage] = await Promise.all([
    prisma.booking.findFirst({
      where: { id: bookingId, shopId: shop.id },
      include: {
        customer: true,
        shopifyOrder: true,
        event: { select: { id: true, name: true, status: true } },
      },
    }),
    getShopActiveUsage(shop.id, planContext.planKey, prisma),
  ]);

  if (!booking) {
    throw new Response("Booking not found", { status: 404 });
  }

  logPersonalDataAccess({
    route: "/app/bookings/:id",
    shopId: shop.id,
    recordCount: 1,
  });

  const whatsappUrl = planContext.features.whatsapp
    ? buildWhatsAppUrl({
        phone: booking.customerPhone,
        customerName: booking.customerName,
        eventName: `${booking.eventType} (${booking.packageTitle})`,
        eventDateFormatted: booking.eventDate
          ? formatDate(booking.eventDate, shop.ianaTimezone)
          : null,
      })
    : null;

  return {
    shop,
    planContext,
    activeEventsUsage: usage.activeEventsProgress,
    eventLimitStatus: buildEventLimitStatus(
      planContext.planName,
      usage.activeEventsProgress,
    ),
    booking: {
      id: booking.id,
      customerName: booking.customerName,
      customerEmail: booking.customerEmail,
      customerPhone: booking.customerPhone,
      whatsappUrl,
      eventType: booking.eventType,
      eventDate: booking.eventDate?.toISOString() ?? null,
      eventDateYmd: booking.eventDate ? booking.eventDate.toISOString().slice(0, 10) : "",
      startTime: booking.startTime ?? "",
      startTimeFormatted: formatStartTime(booking.startTime, shop.ianaTimezone),
      eventLocation: booking.eventLocation,
      guestCount: booking.guestCount,
      packageTitle: booking.packageTitle,
      bookingAmount: booking.bookingAmount.toFixed(2),
      currencyCode: booking.currencyCode,
      additionalRequirements: booking.additionalRequirements,
      hasMissingDetails: booking.hasMissingDetails,
      status: booking.status,
      createdAt: booking.createdAt.toISOString(),
      shopifyOrder: booking.shopifyOrder
        ? {
            shopifyOrderId: booking.shopifyOrder.shopifyOrderId,
            orderName: booking.shopifyOrder.orderName,
            financialStatus: booking.shopifyOrder.financialStatus,
            fulfillmentStatus: booking.shopifyOrder.fulfillmentStatus,
          }
        : null,
      event: booking.event,
    },
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { shop, redirect } = await requireAuthenticatedShop(request);
  const bookingId = params.id;
  if (!bookingId) {
    throw new Response("Booking not found", { status: 404 });
  }

  const formData = await request.formData();
  const intent = String(formData.get("intent") ?? "");

  if (intent === "confirm") {
    const result = await transitionBookingStatus(shop.id, bookingId, "CONFIRMED");
    if (!result.ok) {
      return Response.json(
        { ok: false, intent, formError: result.message } satisfies ActionResponse,
        { status: result.code === "NOT_FOUND" ? 404 : 400 },
      );
    }
    return Response.json({
      ok: true,
      intent,
      toast: "Booking confirmed.",
    } satisfies ActionResponse);
  }

  if (intent === "cancel") {
    const result = await transitionBookingStatus(shop.id, bookingId, "CANCELLED");
    if (!result.ok) {
      return Response.json(
        { ok: false, intent, formError: result.message } satisfies ActionResponse,
        { status: result.code === "NOT_FOUND" ? 404 : 400 },
      );
    }
    return Response.json({
      ok: true,
      intent,
      toast: "Booking cancelled (Shopify order unchanged).",
    } satisfies ActionResponse);
  }

  if (intent === "updateDetails") {
    const parsed = parseFormWithSchema(formData, bookingDetailsSchema);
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
    const updated = await updateBookingDetails(shop.id, bookingId, parsed.data);
    if (!updated) {
      return Response.json(
        { ok: false, intent, formError: "Booking not found." } satisfies ActionResponse,
        { status: 404 },
      );
    }
    return Response.json({
      ok: true,
      intent,
      toast: "Booking details updated.",
    } satisfies ActionResponse);
  }

  if (intent === "convert") {
    const rawFallbackDate = String(formData.get("fallbackEventDate") ?? "").trim();
    let fallbackDate: Date | undefined;
    if (rawFallbackDate) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(rawFallbackDate)) {
        return Response.json(
          { ok: false, intent, formError: "Please enter a valid YYYY-MM-DD date." } satisfies ActionResponse,
          { status: 400 },
        );
      }
      fallbackDate = new Date(`${rawFallbackDate}T00:00:00.000Z`);
    }

    const result = await convertBookingToEvent(shop.id, bookingId, fallbackDate);
    if (!result.ok) {
      if (result.code === "PLAN_LIMIT_REACHED") {
        return Response.json(
          {
            ok: false,
            intent,
            formError: result.message,
            upgradeUrl: "/app/plans",
          } satisfies ActionResponse,
          { status: 403 },
        );
      }
      return Response.json(
        { ok: false, intent, formError: result.message } satisfies ActionResponse,
        { status: result.code === "NOT_FOUND" ? 404 : 400 },
      );
    }

    return redirect(`/app/events/${result.eventId}`);
  }

  if (intent === "markPaid") {
    const paidForm = new FormData();
    paidForm.set("bookingId", String(formData.get("bookingId") ?? bookingId));
    const parsed = parseFormWithSchema(paidForm, markBookingPaidSchema);
    if (!parsed.ok) {
      return Response.json(
        { ok: false, intent, formError: parsed.formError } satisfies ActionResponse,
        { status: 400 },
      );
    }
    const result = await markBookingAsPaid(shop.id, parsed.data.bookingId);
    if (!result.ok) {
      return Response.json(
        { ok: false, intent, formError: result.message } satisfies ActionResponse,
        { status: result.code === "NOT_FOUND" ? 404 : 400 },
      );
    }
    return Response.json({
      ok: true,
      intent,
      toast: result.alreadyPaid
        ? "Booking is already marked as paid."
        : "Booking marked as paid.",
    } satisfies ActionResponse);
  }

  if (intent === "delete") {
    const deleteForm = new FormData();
    deleteForm.set("bookingId", String(formData.get("bookingId") ?? bookingId));
    const parsed = parseFormWithSchema(deleteForm, deleteBookingSchema);
    if (!parsed.ok) {
      return Response.json(
        { ok: false, intent, formError: parsed.formError } satisfies ActionResponse,
        { status: 400 },
      );
    }
    const result = await deleteBooking(shop.id, parsed.data.bookingId);
    if (!result.ok) {
      return Response.json(
        { ok: false, intent, formError: result.message } satisfies ActionResponse,
        { status: result.code === "NOT_FOUND" ? 404 : 409 },
      );
    }
    return redirect("/app/bookings?deleted=1");
  }

  return Response.json(
    { ok: false, formError: "Unsupported action." } satisfies ActionResponse,
    { status: 400 },
  );
};

export default function BookingDetailPage() {
  const { shop, planContext, activeEventsUsage, eventLimitStatus, booking } =
    useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionResponse>();
  const shopify = useAppBridge();
  const [fallbackEventDate, setFallbackEventDate] = useState("");
  const [showEditForm, setShowEditForm] = useState(false);
  const [editEventDate, setEditEventDate] = useState(booking.eventDateYmd);
  const [editStartTime, setEditStartTime] = useState(booking.startTime);
  const [editEventLocation, setEditEventLocation] = useState(booking.eventLocation);
  const [editGuestCount, setEditGuestCount] = useState(String(booking.guestCount));
  const [editBookingAmount, setEditBookingAmount] = useState(booking.bookingAmount);
  const [editNotes, setEditNotes] = useState(booking.additionalRequirements ?? "");
  const [copiedField, setCopiedField] = useState<"email" | "phone" | null>(null);

  const copyContactValue = async (value: string, field: "email" | "phone") => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(value);
      } else {
        throw new Error("Clipboard API unavailable");
      }
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = value;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
    }
    setCopiedField(field);
    shopify.toast.show(field === "email" ? "Email copied." : "Phone copied.");
    window.setTimeout(() => {
      setCopiedField((current) => (current === field ? null : current));
    }, 2000);
  };

  useEffect(() => {
    setEditEventDate(booking.eventDateYmd);
    setEditStartTime(booking.startTime);
    setEditEventLocation(booking.eventLocation);
    setEditGuestCount(String(booking.guestCount));
    setEditBookingAmount(booking.bookingAmount);
    setEditNotes(booking.additionalRequirements ?? "");
  }, [
    booking.eventDateYmd,
    booking.startTime,
    booking.eventLocation,
    booking.guestCount,
    booking.bookingAmount,
    booking.additionalRequirements,
  ]);

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) {
      if (fetcher.data.toast) shopify.toast.show(fetcher.data.toast);
      if (fetcher.data.intent === "updateDetails") {
        setShowEditForm(false);
      }
    }
  }, [fetcher.state, fetcher.data, shopify]);

  const fieldErrors = fetcher.data && !fetcher.data.ok ? fetcher.data.fieldErrors : undefined;

  const isSubmitting = fetcher.state !== "idle";

  const submitIntent = (intent: string, extra?: Record<string, string>) => {
    const fd = new FormData();
    fd.set("intent", intent);
    if (extra) {
      for (const [k, v] of Object.entries(extra)) fd.set(k, v);
    }
    fetcher.submit(fd, { method: "post" });
  };

  return (
    <s-page heading={`Booking: ${booking.customerName}`} inlineSize="large">
      {fetcher.data && !fetcher.data.ok ? (
        <FormErrorBanner
          message={fetcher.data.formError}
          actionHref={fetcher.data.upgradeUrl}
        />
      ) : null}

      {booking.hasMissingDetails ? (
        <s-banner tone="warning" heading="Missing storefront booking details">
          This booking came from an eligible package without complete storefront form details. Please follow up with the customer.
        </s-banner>
      ) : null}

      {booking.status === "CONFIRMED" && !booking.event && activeEventsUsage.atLimit && activeEventsUsage.limit !== null ? (
        <LimitReachedBanner
          resourceLabel="active events"
          used={activeEventsUsage.used}
          limit={activeEventsUsage.limit}
          planName={planContext.planName}
        />
      ) : null}

      {/* Top Summary & Status Progress Stepper */}
      <s-stack direction="block" gap="base">
        <PageHeaderBand
          compact
          title={booking.customerName}
          secondaryActions={[
            { label: "Back to Bookings", href: "/app/bookings", icon: "arrow-left" },
          ]}
          primaryAction={
            booking.event
              ? {
                  label: "View Linked Event",
                  href: `/app/events/${booking.event.id}`,
                  icon: "calendar",
                }
              : booking.status === "CONFIRMED"
                ? {
                    label: "Convert to Event",
                    icon: "calendar",
                    disabled: activeEventsUsage.atLimit,
                    loading: isSubmitting,
                    onClick: () =>
                      submitIntent("convert", fallbackEventDate ? { fallbackEventDate } : undefined),
                  }
                : undefined
          }
        >
          <div className="ef-stepper" aria-label="Booking progress">
            {booking.status === "CANCELLED" ? (
              <>
                <div className="ef-step-item ef-step-item--cancelled">
                  <span className="ef-step-dot">1</span>
                  <span>Booked</span>
                </div>
                <span className="ef-stepper-arrow" aria-hidden="true">→</span>
                <div className="ef-step-item ef-step-item--cancelled ef-step-item--active">
                  <span className="ef-step-dot">×</span>
                  <span>Cancelled</span>
                </div>
              </>
            ) : (
              <>
                <div className="ef-step-item ef-step-item--done">
                  <span className="ef-step-dot">1</span>
                  <span>Booked</span>
                </div>
                <span className="ef-stepper-arrow" aria-hidden="true">→</span>
                <div
                  className={`ef-step-item ${
                    booking.status === "CONFIRMED" || booking.event
                      ? "ef-step-item--done"
                      : "ef-step-item--active"
                  }`}
                >
                  <span className="ef-step-dot">2</span>
                  <span>Confirmed</span>
                </div>
                <span className="ef-stepper-arrow" aria-hidden="true">→</span>
                <div
                  className={`ef-step-item ${
                    booking.event
                      ? "ef-step-item--done"
                      : booking.status === "CONFIRMED"
                        ? "ef-step-item--active"
                        : ""
                  }`}
                >
                  <span className="ef-step-dot">3</span>
                  <span>Converted to Event</span>
                </div>
              </>
            )}
          </div>
        </PageHeaderBand>

        <div className="ef-two-col">
        {/* Left Column: Event Details, Customer Contact, Shopify Order Mirror */}
        <s-stack direction="block" gap="base">
          <div className="ef-card">
            <s-stack direction="block" gap="base">
              <SectionHeader
                title="Event Details"
                subtitle="Package, date, venue, and customer notes"
                icon="calendar"
                rightSlot={
                  <s-button
                    variant="secondary"
                    icon="edit"
                    onClick={() => setShowEditForm((prev) => !prev)}
                  >
                    {showEditForm ? "Close Edit" : "Edit"}
                  </s-button>
                }
              />
              {showEditForm ? (
                <s-box padding="base" borderWidth="base" borderRadius="base" background="subdued">
                  <s-stack direction="block" gap="base">
                    <s-grid gridTemplateColumns="repeat(auto-fit, minmax(180px, 1fr))" gap="base">
                      <s-date-field
                        label="Event Date"
                        value={editEventDate}
                        onInput={(e) => setEditEventDate(e.currentTarget.value ?? "")}
                        onChange={(e) => setEditEventDate(e.currentTarget.value ?? "")}
                        error={fieldErrors?.eventDate}
                      />
                      <s-text-field
                        label="Start Time (HH:MM)"
                        autocomplete="off"
                        value={editStartTime}
                        onInput={(e) => setEditStartTime(e.currentTarget.value ?? "")}
                        error={fieldErrors?.startTime}
                      />
                      <s-text-field
                        label="Event Location"
                        autocomplete="off"
                        value={editEventLocation}
                        onInput={(e) => setEditEventLocation(e.currentTarget.value ?? "")}
                        error={fieldErrors?.eventLocation}
                        required
                      />
                      <s-number-field
                        label="Guests"
                        autocomplete="off"
                        min={1}
                        value={editGuestCount}
                        onInput={(e) => setEditGuestCount(e.currentTarget.value ?? "1")}
                        error={fieldErrors?.guestCount}
                        required
                      />
                      <s-text-field
                        label={`Booking Amount (${booking.currencyCode})`}
                        autocomplete="off"
                        value={editBookingAmount}
                        onInput={(e) => setEditBookingAmount(e.currentTarget.value ?? "")}
                        error={fieldErrors?.bookingAmount}
                      />
                    </s-grid>
                    <s-text-area
                      label="Additional Requirements"
                      autocomplete="off"
                      rows={2}
                      value={editNotes}
                      onInput={(e) => setEditNotes(e.currentTarget.value ?? "")}
                    />
                    <s-stack direction="inline" gap="base">
                      <s-button
                        variant="primary"
                        onClick={() =>
                          submitIntent("updateDetails", {
                            eventDate: editEventDate,
                            startTime: editStartTime,
                            eventLocation: editEventLocation,
                            guestCount: editGuestCount,
                            bookingAmount: editBookingAmount,
                            additionalRequirements: editNotes,
                          })
                        }
                        {...(isSubmitting ? { loading: true } : {})}
                      >
                        Save Changes
                      </s-button>
                      <s-button variant="tertiary" onClick={() => setShowEditForm(false)}>
                        Cancel
                      </s-button>
                    </s-stack>
                  </s-stack>
                </s-box>
              ) : null}
              <s-grid gridTemplateColumns="repeat(auto-fit, minmax(190px, 1fr))" gap="base">
                <s-stack direction="inline" alignItems="center" gap="small-200">
                  <DateBlockBadge value={booking.eventDate} ianaTimezone={shop.ianaTimezone} />
                  <s-stack direction="block" gap="small-100">
                    <s-text color="subdued">Event Date</s-text>
                    {booking.startTimeFormatted ? (
                      <s-text color="subdued">{booking.startTimeFormatted}</s-text>
                    ) : null}
                  </s-stack>
                </s-stack>
                <s-stack direction="block" gap="small-100">
                  <s-text color="subdued">Event Type</s-text>
                  <s-badge tone="neutral" icon="calendar">
                    {booking.eventType}
                  </s-badge>
                </s-stack>
                <s-stack direction="block" gap="small-100">
                  <s-text color="subdued">Location</s-text>
                  <s-stack direction="inline" alignItems="center" gap="small-100">
                    <s-icon type="location" size="small" />
                    <s-text>{booking.eventLocation || "Not provided"}</s-text>
                  </s-stack>
                </s-stack>
                <s-stack direction="block" gap="small-100">
                  <s-text color="subdued">Guests</s-text>
                  <s-stack direction="inline" alignItems="center" gap="small-100">
                    <s-icon type="person" size="small" />
                    <s-text>{booking.guestCount} guests</s-text>
                  </s-stack>
                </s-stack>
                <s-stack direction="block" gap="small-100">
                  <s-text color="subdued">Selected Package</s-text>
                  <s-text>{booking.packageTitle}</s-text>
                </s-stack>
              </s-grid>

              <s-stack direction="block" gap="small-100">
                <s-text color="subdued">Additional Requirements</s-text>
                <div className="ef-quote-box">
                  {booking.additionalRequirements ? (
                    <span>&ldquo;{booking.additionalRequirements}&rdquo;</span>
                  ) : (
                    <span className="ef-muted">No additional requirements specified.</span>
                  )}
                </div>
              </s-stack>
            </s-stack>
          </div>

          <div className="ef-card">
            <s-stack direction="block" gap="base">
              <SectionHeader
                title="Customer Details"
                subtitle="Direct contact information"
                icon="person"
              />
              <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
                <s-stack direction="inline" alignItems="center" gap="base">
                  <InitialsAvatar name={booking.customerName} />
                  <s-stack direction="block" gap="small-100">
                    <s-heading>{booking.customerName}</s-heading>
                    <s-text color="subdued">
                      <span style={{ userSelect: "text" }}>
                        {booking.customerEmail || "Email not provided"}
                      </span>
                    </s-text>
                    <s-text color="subdued">
                      <span style={{ userSelect: "text" }}>
                        {booking.customerPhone || "Phone not provided"}
                      </span>
                    </s-text>
                  </s-stack>
                </s-stack>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    flexWrap: "nowrap",
                    flexShrink: 0,
                  }}
                >
                  {booking.customerEmail ? (
                    <s-button
                      variant="secondary"
                      icon="clipboard"
                      onClick={() => void copyContactValue(booking.customerEmail, "email")}
                    >
                      {copiedField === "email" ? "Copied" : "Copy email"}
                    </s-button>
                  ) : null}
                  {booking.customerPhone ? (
                    <s-button
                      variant="secondary"
                      icon="clipboard"
                      onClick={() => void copyContactValue(booking.customerPhone, "phone")}
                    >
                      {copiedField === "phone" ? "Copied" : "Copy phone"}
                    </s-button>
                  ) : null}
                  {booking.whatsappUrl ? (
                    <s-button
                      variant="secondary"
                      icon="chat"
                      href={booking.whatsappUrl}
                      target="_blank"
                    >
                      WhatsApp
                    </s-button>
                  ) : !planContext.features.whatsapp && booking.customerPhone ? (
                    <LockedInlineCue label="WhatsApp" requiredPlan="Growth/Pro" />
                  ) : null}
                </div>
              </s-stack>
            </s-stack>
          </div>

          {booking.shopifyOrder ? (
            <div className="ef-card">
              <s-stack direction="block" gap="base">
                <SectionHeader
                  title="Shopify Order Mirror"
                  subtitle="Synced order reference from your Shopify store"
                  icon="order"
                />
                <s-grid gridTemplateColumns="repeat(auto-fit, minmax(170px, 1fr))" gap="base">
                  <s-stack direction="block" gap="small-100">
                    <s-text color="subdued">Order Number</s-text>
                    <s-text>{booking.shopifyOrder.orderName}</s-text>
                  </s-stack>
                  <s-stack direction="block" gap="small-100">
                    <s-text color="subdued">Shopify Order ID</s-text>
                    <span style={{ wordBreak: "break-all" }}>
                      <s-text color="subdued">{booking.shopifyOrder.shopifyOrderId}</s-text>
                    </span>
                  </s-stack>
                  <s-stack direction="block" gap="small-100">
                    <s-text color="subdued">Fulfillment Status</s-text>
                    <s-badge tone="neutral" icon="order">
                      {booking.shopifyOrder.fulfillmentStatus}
                    </s-badge>
                  </s-stack>
                </s-grid>
              </s-stack>
            </div>
          ) : null}
        </s-stack>

        {/* Right Sticky Column: Amount, Statuses & Primary Actions */}
        <div className="ef-sticky-card">
          <div className="ef-card">
            <s-stack direction="block" gap="base">
              <SectionHeader title="Booking Summary" icon="money" />
              <s-stack direction="block" gap="small-100">
                <span className="ef-kpi-label">Booking Amount</span>
                <div className="ef-kpi-value">
                  <MoneyDisplay
                    amount={booking.bookingAmount}
                    currencyCode={booking.currencyCode}
                    emphasis="strong"
                  />
                </div>
              </s-stack>

              <s-divider />

              <s-stack direction="block" gap="small-200">
                <s-stack direction="inline" justifyContent="space-between" alignItems="center">
                  <s-text color="subdued">Booking Status</s-text>
                  <BookingStatusBadge status={booking.status} />
                </s-stack>
                <s-stack direction="inline" justifyContent="space-between" alignItems="center">
                  <s-text color="subdued">Payment Status</s-text>
                  <ShopifyPaymentBadge
                    status={booking.shopifyOrder?.financialStatus}
                    amount={booking.bookingAmount}
                  />
                </s-stack>
                <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="small-200">
                  <s-text color="subdued">Booking ID</s-text>
                  <code style={{ fontSize: "0.78rem", wordBreak: "break-all" }}>{booking.id}</code>
                </s-stack>
                <s-stack direction="inline" justifyContent="space-between" alignItems="center">
                  <s-text color="subdued">Created</s-text>
                  <DateDisplay value={booking.createdAt} ianaTimezone={shop.ianaTimezone} />
                </s-stack>
                {!booking.shopifyOrder ? (
                  <s-stack direction="inline" justifyContent="space-between" alignItems="center">
                    <s-text color="subdued">Source</s-text>
                    <s-text>Manual Booking</s-text>
                  </s-stack>
                ) : null}
              </s-stack>

              {booking.status === "CONFIRMED" && !booking.event && !booking.eventDate ? (
                <>
                  <s-divider />
                  <s-date-field
                    label="Event Date (required to convert)"
                    value={fallbackEventDate}
                    onChange={(e) => setFallbackEventDate(e.currentTarget.value ?? "")}
                  />
                </>
              ) : null}

              <s-divider />

              <s-stack direction="block" gap="small-200">
                {booking.status === "PENDING" ? (
                  eventLimitStatus.atEventLimit ? (
                    <s-button
                      variant="primary"
                      icon="check-circle"
                      commandFor="confirm-booking-modal"
                      command="--show"
                    >
                      Confirm Booking
                    </s-button>
                  ) : (
                    <s-button
                      variant="primary"
                      icon="check-circle"
                      disabled={isSubmitting}
                      {...(isSubmitting ? { loading: true } : {})}
                      onClick={() => submitIntent("confirm")}
                    >
                      Confirm Booking
                    </s-button>
                  )
                ) : null}
                {booking.status === "CANCELLED" ? (
                  eventLimitStatus.atEventLimit ? (
                    <s-button
                      variant="primary"
                      icon="check-circle"
                      disabled={isSubmitting}
                      {...(isSubmitting ? { loading: true } : {})}
                      commandFor="confirm-booking-modal"
                      command="--show"
                    >
                      Accept booking
                    </s-button>
                  ) : (
                    <s-button
                      variant="primary"
                      icon="check-circle"
                      disabled={isSubmitting}
                      {...(isSubmitting ? { loading: true } : {})}
                      onClick={() => submitIntent("confirm")}
                    >
                      Accept booking
                    </s-button>
                  )
                ) : null}
                {booking.status === "CONFIRMED" && !booking.event ? (
                  <>
                    <s-button
                      variant="primary"
                      icon="calendar"
                      disabled={eventLimitStatus.atEventLimit}
                      onClick={() =>
                        submitIntent("convert", fallbackEventDate ? { fallbackEventDate } : undefined)
                      }
                      {...(isSubmitting ? { loading: true } : {})}
                    >
                      Convert to Event
                    </s-button>
                    {eventLimitStatus.atEventLimit && eventLimitStatus.eventLimit !== null ? (
                      <s-text color="subdued">
                        {eventLimitStatus.planName} limit ({eventLimitStatus.activeEvents}/
                        {eventLimitStatus.eventLimit} active events) reached.{" "}
                        <Link to="/app/plans" className="ef-inline-link">
                          Upgrade plan
                        </Link>
                      </s-text>
                    ) : null}
                  </>
                ) : null}
                {booking.event ? (
                  <s-button
                    variant="primary"
                    icon="calendar"
                    href={`/app/events/${booking.event.id}`}
                  >
                    Open Event: {booking.event.name}
                  </s-button>
                ) : null}
                {booking.status !== "CANCELLED" &&
                booking.shopifyOrder?.financialStatus?.toUpperCase() === "PENDING" ? (
                  <s-button
                    variant="secondary"
                    icon="money"
                    disabled={isSubmitting}
                    commandFor="mark-paid-booking-modal"
                    command="--show"
                  >
                    Mark as paid
                  </s-button>
                ) : null}
                {booking.status === "PENDING" || booking.status === "CONFIRMED" ? (
                  <s-button
                    variant="tertiary"
                    tone="critical"
                    icon="x-circle"
                    commandFor="cancel-booking-modal"
                    command="--show"
                  >
                    Cancel Booking
                  </s-button>
                ) : null}
                <s-button
                  variant="tertiary"
                  tone="critical"
                  icon="delete"
                  disabled={isSubmitting}
                  commandFor="delete-booking-modal"
                  command="--show"
                >
                  Delete Booking
                </s-button>
              </s-stack>
            </s-stack>
          </div>
        </div>
      </div>
      </s-stack>

      {eventLimitStatus.atEventLimit ? (
        <ConfirmModal
          id="confirm-booking-modal"
          heading="Event limit reached"
          body={formatEventLimitWarningBody(eventLimitStatus)}
          confirmLabel="Confirm anyway"
          cancelLabel="Cancel"
          primaryLink={{ label: "Upgrade plan", to: "/app/plans" }}
          tone="primary"
          loading={isSubmitting}
          onConfirm={() => submitIntent("confirm")}
        />
      ) : null}
      <ConfirmModal
        id="cancel-booking-modal"
        heading="Cancel this booking?"
        body="This will mark the booking as cancelled in EventFlow. Your Shopify order will not be changed or refunded. You can re-accept it later."
        cancelLabel="Keep booking"
        confirmLabel="Yes, cancel booking"
        tone="critical"
        loading={isSubmitting}
        onConfirm={() => submitIntent("cancel")}
      />
      <ConfirmModal
        id="mark-paid-booking-modal"
        heading="Mark booking as paid?"
        body="Mark this booking as paid? This only updates EventFlow. The Shopify order is not changed."
        cancelLabel="Cancel"
        confirmLabel="Mark as paid"
        tone="primary"
        loading={isSubmitting}
        onConfirm={() => submitIntent("markPaid", { bookingId: booking.id })}
      />
      <ConfirmModal
        id="delete-booking-modal"
        heading="Delete booking?"
        body="Delete this booking permanently? This cannot be undone. The Shopify order is not changed or refunded."
        cancelLabel="Cancel"
        confirmLabel="Delete booking"
        tone="critical"
        loading={isSubmitting}
        onConfirm={() => submitIntent("delete", { bookingId: booking.id })}
      />
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
