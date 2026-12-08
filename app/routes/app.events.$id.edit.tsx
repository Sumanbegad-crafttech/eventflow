import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { EVENT_STATUS_LABELS } from "../lib/format";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const eventId = params.id;
  if (!eventId) {
    throw new Response("Event not found", { status: 404 });
  }

  const event = await prisma.event.findFirst({
    where: { id: eventId, shopId: shop.id },
  });
  if (!event) {
    throw new Response("Event not found", { status: 404 });
  }

  return {
    shop,
    event: {
      id: event.id,
      name: event.name,
      eventType: event.eventType,
      eventDate: event.eventDate.toISOString().slice(0, 10),
      eventLocation: event.eventLocation,
      guestCount: String(event.guestCount),
      packageTitle: event.packageTitle ?? "",
      sellingAmount: event.sellingAmount.toFixed(2),
      estimatedBudget: event.estimatedBudget.toFixed(2),
      currencyCode: event.currencyCode,
      status: event.status,
      notes: event.notes ?? "",
    },
  };
};

export default function EditEventPage() {
  const { event } = useLoaderData<typeof loader>();

  return (
    <s-page heading={`Edit Event: ${event.name}`} inlineSize="base">
      <s-button slot="secondary-actions" href={`/app/events/${event.id}`}>
        Back to Event
      </s-button>

      <s-banner tone="info" heading="Form ready for Phase 4">
        Saving edits and deleting events will be connected to PostgreSQL in Phase 4.
      </s-banner>

      <s-section heading="Event Details">
        <s-stack direction="block" gap="base">
          <s-text-field label="Event Name" name="name" defaultValue={event.name} required />
          <s-text-field label="Event Type" name="eventType" defaultValue={event.eventType} required />
          <s-date-field label="Event Date" name="eventDate" defaultValue={event.eventDate} required />
          <s-text-field label="Event Location" name="eventLocation" defaultValue={event.eventLocation} required />
          <s-number-field label="Guest Count" name="guestCount" defaultValue={event.guestCount} min={1} required />
          <s-text-field label="Selected Package" name="packageTitle" defaultValue={event.packageTitle} />
          <s-money-field
            label="Selling Amount"
            name="sellingAmount"
            currencyCode={event.currencyCode as never}
            defaultValue={event.sellingAmount}
            required
          />
          <s-money-field
            label="Estimated Budget"
            name="estimatedBudget"
            currencyCode={event.currencyCode as never}
            defaultValue={event.estimatedBudget}
            required
          />
          <s-select label="Status" name="status" value={event.status}>
            {Object.entries(EVENT_STATUS_LABELS).map(([val, label]) => (
              <s-option key={val} value={val}>
                {label}
              </s-option>
            ))}
          </s-select>
          <s-text-area label="Notes" name="notes" defaultValue={event.notes} rows={3} />
          <s-stack direction="inline" gap="base">
            <s-button href={`/app/events/${event.id}`}>Cancel</s-button>
          </s-stack>
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
