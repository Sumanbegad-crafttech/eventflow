import type { LinksFunction } from "react-router";
import { useLoaderData } from "react-router";
import eventflowStylesUrl from "../styles/eventflow.css?url";
import { getPublicLegalConfig } from "../lib/legal.server";
import { PublicPageLayout } from "../components/PublicPageLayout";

export const links: LinksFunction = () => [
  { rel: "stylesheet", href: eventflowStylesUrl },
];

export const loader = async () => {
  return getPublicLegalConfig();
};

export default function PrivacyPolicyPage() {
  const {
    supportEmail,
    supportEmailIsPlaceholder,
    legalEntityName,
  } = useLoaderData<typeof loader>();

  return (
    <PublicPageLayout
      title="Privacy Policy (Draft)"
      subtitle="How EventFlow collects, stores, processes, and deletes Shopify merchant and booking customer information."
      activePath="/privacy"
      entityName={legalEntityName}
      supportEmail={supportEmail}
      supportEmailIsPlaceholder={supportEmailIsPlaceholder}
    >
      <p>
        <strong>Effective Date:</strong> 15 December 2026
        <br />
        <strong>Service Operator:</strong> {legalEntityName} (&ldquo;EventFlow&rdquo;,
        &ldquo;we&rdquo;, &ldquo;us&rdquo;)
        <br />
        <strong>Registered Address:</strong> H-13 Gandhinagar, Naka Madar, Ajmer
      </p>

      <h2>1. Shopify API Scopes &amp; Information We Access</h2>
      <p>
        EventFlow operates under minimal Shopify Admin permissions (
        <code>read_orders</code> and <code>read_products</code> only):
      </p>
      <ul>
        <li>
          <strong>Products (<code>read_products</code>):</strong> We read product tags (specifically
          products tagged <code>eventflow-package</code>) and basic product/variant titles to
          identify event booking packages.
        </li>
        <li>
          <strong>Orders (<code>read_orders</code>):</strong> When a store receives an order via
          Shopify webhooks (<code>orders/create</code>, <code>orders/updated</code>) or when a
          merchant clicks <em>Sync Shopify orders</em>, we read order identifiers, order status,
          financial/fulfillment status, tax totals, line items, and booking properties submitted
          through the EventFlow storefront booking form.
        </li>
      </ul>

      <h2>2. Personal &amp; Business Data Stored</h2>
      <ul>
        <li>
          <strong>Merchant Shop Information:</strong> Shop domain, store display name, currency
          code, IANA timezone, app session records, and onboarding/automation settings.
        </li>
        <li>
          <strong>Customer &amp; Booking Details:</strong> Customer full name, email address, phone
          number, event type, event date, optional start time, venue/location, guest count, selected
          package title, additional requirements, and booking/tax amounts.
        </li>
        <li>
          <strong>Event Operations Data (Merchant-Entered):</strong> Events, vendor directory
          contacts, vendor charges, tasks, expenses, and customer payments received.
        </li>
      </ul>

      <h2>3. How We Use Information &amp; No Selling of Data</h2>
      <p>
        We use stored information solely to provide event planning, booking-to-event conversion,
        vendor scheduling, expense tracking, printable run-sheets, and CSV exports to the merchant
        whose store owns the data. <strong>EventFlow does not sell, rent, or trade merchant or
        customer personal data to third parties or data brokers.</strong>
      </p>
      <p>
        Optional WhatsApp contact buttons inside EventFlow Admin open a standard{" "}
        <code>wa.me</code> link in the merchant&apos;s own browser using phone numbers already stored
        on that booking or event; EventFlow does not send automated WhatsApp messages or transfer
        contact lists to external messaging servers.
      </p>

      <h2>4. Infrastructure &amp; Subprocessors</h2>
      <ul>
        <li>
          <strong>Application Hosting:</strong> Vercel (serverless web application and webhook
          endpoints).
        </li>
        <li>
          <strong>Database Storage:</strong> Neon PostgreSQL (encrypted TLS connections for shop,
          booking, event, vendor, task, expense, payment, and session records).
        </li>
      </ul>

      <h2>5. Data Retention, Deletion &amp; Shopify Compliance Webhooks</h2>
      <p>EventFlow implements Shopify&apos;s mandatory privacy and lifecycle webhooks:</p>
      <ul>
        <li>
          <strong><code>customers/data_request</code>:</strong> Compiles a summary of the
          customer&apos;s stored bookings and events for the requesting store.
        </li>
        <li>
          <strong><code>customers/redact</code>:</strong> Permanently anonymizes or deletes customer
          personal identifiers (name, email, phone, notes) across customer and booking records,
          while preserving anonymized financial ledger totals only where needed for non-PII business
          accounting.
        </li>
        <li>
          <strong><code>shop/redact</code> &amp; <code>app/uninstalled</code>:</strong> Marks the
          shop uninstalled immediately upon app removal and permanently deletes all shop sessions,
          bookings, events, customers, vendors, tasks, expenses, and payments upon receiving
          Shopify&apos;s shop redaction webhook.
        </li>
      </ul>

      <h2>6. Your Privacy Rights &amp; Contact</h2>
      <p>
        Customers seeking access, correction, or deletion of their event booking details should
        contact the merchant store directly or contact us at{" "}
        {supportEmailIsPlaceholder ? <code>{supportEmail}</code> : <a href={`mailto:${supportEmail}`}>{supportEmail}</a>}.
        Merchants may also request account assistance using the same contact email.
      </p>
      <p>
        <strong>Governing Jurisdiction &amp; Regional Disclosures:</strong> Operated under the laws
        of India (courts of Ajmer). Any region-specific statutory privacy notices (such as India
        DPDP Act, GDPR, or CCPA disclosures, if applicable to your target merchant regions) remain
        subject to legal counsel review.
      </p>
    </PublicPageLayout>
  );
}
