import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { BookingStatusBadge, ShopifyPaymentBadge } from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { MoneyDisplay } from "../components/MoneyDisplay";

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

export default function BookingDetailPage() {
  const { shop, booking } = useLoaderData<typeof loader>();

  return (
    <s-page heading={`Booking: ${booking.customerName}`} inlineSize="large">
      <s-button slot="secondary-actions" href="/app/bookings">
        Back to Bookings
      </s-button>
      {booking.event ? (
        <s-button slot="primary-action" variant="primary" href={`/app/events/${booking.event.id}`}>
          View Linked Event
        </s-button>
      ) : null}

      {booking.hasMissingDetails ? (
        <s-banner tone="warning" heading="Missing storefront booking details">
          This booking came from an eligible package without complete storefront form details. Please follow up with the customer.
        </s-banner>
      ) : null}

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
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
