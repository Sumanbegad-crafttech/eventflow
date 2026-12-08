import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { EVENT_STATUS_LABELS } from "../lib/format";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const customers = await prisma.customer.findMany({
    where: { shopId: shop.id },
    orderBy: { fullName: "asc" },
    select: { id: true, fullName: true, email: true },
  });
  return { shop, customers };
};

export default function NewEventPage() {
  const { shop, customers } = useLoaderData<typeof loader>();

  return (
    <s-page heading="Create Event" inlineSize="base">
      <s-button slot="secondary-actions" href="/app/events">
        Back to Events
      </s-button>

      <s-banner tone="info" heading="Form ready for Phase 4">
        Event creation and customer inline-creation actions will be connected to PostgreSQL in Phase 4.
      </s-banner>

      <s-section heading="Event Details">
        <s-stack direction="block" gap="base">
          <s-text-field label="Event Name" name="name" required placeholder="e.g. Sharma Wedding" />
          <s-select label="Customer" name="customerId">
            <s-option value="">Create new customer below</s-option>
            {customers.map((c) => (
              <s-option key={c.id} value={c.id}>
                {c.fullName} {c.email ? `(${c.email})` : ""}
              </s-option>
            ))}
          </s-select>
          <s-text-field label="New Customer Full Name" name="customerName" placeholder="Full name if new customer" />
          <s-email-field label="New Customer Email" name="customerEmail" placeholder="name@example.com" />
          <s-text-field label="New Customer Phone" name="customerPhone" placeholder="+1 555 0100" />
          <s-text-field label="Event Type" name="eventType" required placeholder="Wedding, Birthday, Corporate..." />
          <s-date-field label="Event Date" name="eventDate" required />
          <s-text-field label="Event Location" name="eventLocation" required placeholder="Venue / City" />
          <s-number-field label="Guest Count" name="guestCount" min={1} defaultValue="50" required />
          <s-text-field label="Selected Package" name="packageTitle" placeholder="Optional package name" />
          <s-money-field
            label="Selling Amount"
            name="sellingAmount"
            currencyCode={(shop.currencyCode ?? "XXX") as never}
            defaultValue="0.00"
            required
          />
          <s-money-field
            label="Estimated Budget"
            name="estimatedBudget"
            currencyCode={(shop.currencyCode ?? "XXX") as never}
            defaultValue="0.00"
            required
          />
          <s-select label="Status" name="status" value="NEW">
            {Object.entries(EVENT_STATUS_LABELS).map(([val, label]) => (
              <s-option key={val} value={val}>
                {label}
              </s-option>
            ))}
          </s-select>
          <s-text-area label="Notes" name="notes" rows={3} />
          <s-stack direction="inline" gap="base">
            <s-button href="/app/events">Cancel</s-button>
          </s-stack>
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
