import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { convertBookingToEvent, transitionBookingStatus } from "../models/booking.server";
import { BookingStatusBadge, ShopifyPaymentBadge } from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { MoneyDisplay } from "../components/MoneyDisplay";
import { FormErrorBanner } from "../components/FormErrorBanner";
import { ConfirmModal } from "../components/ConfirmModal";

interface ActionResponse {
  ok: boolean;
  intent?: string;
  toast?: string;
  formError?: string;
}

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const bookingId = params.id;
  if (!bookingId) {
    throw new Response("Booking not found", { status: 404 });
  }

  const booking = await prisma.booking.findFirst({
    where: { id: bookingId, shopId: shop.id },
    include: {
      customer: true,
      shopifyOrder: true,
      event: { select: { id: true, name: true, status: true } },
    },
  });

  if (!booking) {
    throw new Response("Booking not found", { status: 404 });
  }

  return {
    shop,
    booking: {
      id: booking.id,
      customerName: booking.customerName,
      customerEmail: booking.customerEmail,
      customerPhone: booking.customerPhone,
      eventType: booking.eventType,
      eventDate: booking.eventDate?.toISOString() ?? null,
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
      return Response.json(
        { ok: false, intent, formError: result.message } satisfies ActionResponse,
        { status: result.code === "NOT_FOUND" ? 404 : 400 },
      );
    }

    return redirect(`/app/events/${result.eventId}`);
  }

  return Response.json(
    { ok: false, formError: "Unsupported action." } satisfies ActionResponse,
    { status: 400 },
  );
};

export default function BookingDetailPage() {
  const { shop, booking } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionResponse>();
  const shopify = useAppBridge();
  const [fallbackEventDate, setFallbackEventDate] = useState("");

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok && fetcher.data.toast) {
      shopify.toast.show(fetcher.data.toast);
    }
  }, [fetcher.state, fetcher.data, shopify]);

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
      <s-button slot="secondary-actions" href="/app/bookings">
        Back to Bookings
      </s-button>
      {booking.event ? (
        <s-button slot="primary-action" variant="primary" href={`/app/events/${booking.event.id}`}>
          View Linked Event
        </s-button>
      ) : booking.status === "CONFIRMED" ? (
        <s-button
          slot="primary-action"
          variant="primary"
          onClick={() =>
            submitIntent("convert", fallbackEventDate ? { fallbackEventDate } : undefined)
          }
          {...(isSubmitting ? { loading: true } : {})}
        >
          Convert to Event
        </s-button>
      ) : null}

      {fetcher.data && !fetcher.data.ok ? (
        <FormErrorBanner message={fetcher.data.formError} />
      ) : null}

      {booking.hasMissingDetails ? (
        <s-banner tone="warning" heading="Missing storefront booking details">
          This booking came from an eligible package without complete storefront form details. Please follow up with the customer.
        </s-banner>
      ) : null}

      <s-section heading="Booking Actions">
        <s-stack direction="block" gap="base">
          <s-stack direction="inline" gap="base">
            {booking.status === "PENDING" ? (
              <s-button
                variant="primary"
                commandFor="confirm-booking-modal"
                command="--show"
              >
                Confirm Booking
              </s-button>
            ) : null}
            {booking.status === "PENDING" || booking.status === "CONFIRMED" ? (
              <s-button
                variant="tertiary"
                tone="critical"
                commandFor="cancel-booking-modal"
                command="--show"
              >
                Cancel Booking
              </s-button>
            ) : null}
            {booking.status === "CONFIRMED" && !booking.event ? (
              <s-button
                variant="secondary"
                onClick={() =>
                  submitIntent("convert", fallbackEventDate ? { fallbackEventDate } : undefined)
                }
                {...(isSubmitting ? { loading: true } : {})}
              >
                Convert to Event
              </s-button>
            ) : null}
            {booking.event ? (
              <s-link href={`/app/events/${booking.event.id}`}>
                Converted to Event: {booking.event.name}
              </s-link>
            ) : null}
          </s-stack>

          {booking.status === "CONFIRMED" && !booking.event && !booking.eventDate ? (
            <s-date-field
              label="Event Date (required to convert)"
              value={fallbackEventDate}
              onChange={(e) => setFallbackEventDate(e.currentTarget.value ?? "")}
            />
          ) : null}
        </s-stack>
      </s-section>

      <s-section heading="Booking Summary">
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-stack direction="block" gap="small-100">
              <s-text color="subdued">Booking ID</s-text>
              <s-text>{booking.id}</s-text>
            </s-stack>
          </s-box>
          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-stack direction="block" gap="small-100">
              <s-text color="subdued">Booking Status</s-text>
              <BookingStatusBadge status={booking.status} />
            </s-stack>
          </s-box>
          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-stack direction="block" gap="small-100">
              <s-text color="subdued">Shopify Payment Status</s-text>
              <ShopifyPaymentBadge status={booking.shopifyOrder?.financialStatus} />
            </s-stack>
          </s-box>
          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-stack direction="block" gap="small-100">
              <s-text color="subdued">Booking Amount</s-text>
              <MoneyDisplay amount={booking.bookingAmount} currencyCode={booking.currencyCode} />
            </s-stack>
          </s-box>
        </s-grid>
      </s-section>

      <s-section heading="Customer & Event Details">
        <s-stack direction="block" gap="small-200">
          <s-paragraph>
            <s-text>Customer Name: </s-text>
            {booking.customerName}
          </s-paragraph>
          <s-paragraph>
            <s-text>Email: </s-text>
            {booking.customerEmail || "Not provided"}
          </s-paragraph>
          <s-paragraph>
            <s-text>Phone: </s-text>
            {booking.customerPhone || "Not provided"}
          </s-paragraph>
          <s-paragraph>
            <s-text>Event Type: </s-text>
            {booking.eventType}
          </s-paragraph>
          <s-paragraph>
            <s-text>Event Date: </s-text>
            <DateDisplay value={booking.eventDate} ianaTimezone={shop.ianaTimezone} />
          </s-paragraph>
          <s-paragraph>
            <s-text>Event Location: </s-text>
            {booking.eventLocation || "Not provided"}
          </s-paragraph>
          <s-paragraph>
            <s-text>Number of Guests: </s-text>
            {booking.guestCount}
          </s-paragraph>
          <s-paragraph>
            <s-text>Selected Package: </s-text>
            {booking.packageTitle}
          </s-paragraph>
          <s-paragraph>
            <s-text>Additional Requirements: </s-text>
            {booking.additionalRequirements || "None"}
          </s-paragraph>
        </s-stack>
      </s-section>

      {booking.shopifyOrder ? (
        <s-section slot="aside" heading="Shopify Order Mirror">
          <s-stack direction="block" gap="small-100">
            <s-text>Order: {booking.shopifyOrder.orderName}</s-text>
            <s-text color="subdued">ID: {booking.shopifyOrder.shopifyOrderId}</s-text>
            <s-text>Fulfillment: {booking.shopifyOrder.fulfillmentStatus}</s-text>
          </s-stack>
        </s-section>
      ) : null}

      <ConfirmModal
        id="confirm-booking-modal"
        heading="Confirm Booking"
        body={`Confirm booking for ${booking.customerName}? Once confirmed, you can convert it into an event.`}
        confirmLabel="Confirm Booking"
        tone="primary"
        loading={isSubmitting}
        onConfirm={() => submitIntent("confirm")}
      />
      <ConfirmModal
        id="cancel-booking-modal"
        heading="Cancel EventFlow Booking"
        body="Are you sure you want to cancel this EventFlow booking? Cancelling this booking will NOT cancel, refund, or modify the Shopify order."
        confirmLabel="Cancel Booking"
        tone="critical"
        loading={isSubmitting}
        onConfirm={() => submitIntent("cancel")}
      />
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
