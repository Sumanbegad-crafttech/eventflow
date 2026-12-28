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

export default function SupportPage() {
  const {
    supportEmail,
    supportEmailIsPlaceholder,
    legalEntityName,
  } = useLoaderData<typeof loader>();

  return (
    <PublicPageLayout
      title="EventFlow Support & Setup Help"
      subtitle="Setup guide, troubleshooting answers, and merchant contact details for EventFlow."
      activePath="/support"
      entityName={legalEntityName}
      supportEmail={supportEmail}
      supportEmailIsPlaceholder={supportEmailIsPlaceholder}
    >
      <h2>Contact Support</h2>
      <p>
        <strong>Operator:</strong> {legalEntityName}
        <br />
        <strong>Address:</strong> H-13 Gandhinagar, Naka Madar, Ajmer
        <br />
        <strong>Support Email:</strong>{" "}
        {supportEmailIsPlaceholder ? (
          <span>Contact us through the Shopify admin</span>
        ) : (
          <a href={`mailto:${supportEmail}`}>{supportEmail}</a>
        )}
        <br />
        <strong>Support Hours:</strong> Mon-Fri 10 AM to 6 PM IST
        <br />
        <strong>Typical Response Time:</strong> Within 2 business days
      </p>
      <p>
        When emailing support, please include your store name, a
        short description of the issue, and any relevant order number (for example <code>#1001</code>)
        — never include Shopify API secrets or passwords.
      </p>

      <h2>Quick Setup Checklist</h2>
      <ol>
        <li>
          <strong>Tag Package Products:</strong> In Shopify Admin &rarr; Products, add the tag{" "}
          <code>eventflow-package</code> to each event or package product.
        </li>
        <li>
          <strong>Enable the Storefront Booking Form:</strong> Open Online Store &rarr; Themes &rarr;
          Customize &rarr; Default product template, add the{" "}
          <strong>EventFlow Booking Form</strong> app block, and save. You can also place the
          block on any page (home, landing) and choose the Product to book in the block settings.
        </li>
        <li>
          <strong>Review &amp; Convert Bookings:</strong> Storefront checkout orders appear
          automatically under <strong>Bookings</strong> (or use <strong>Sync Shopify orders</strong>{" "}
          to import recent orders). Confirm a booking, then click <strong>Convert to Event</strong>.
        </li>
      </ol>

      <h2>Frequently Asked Questions</h2>
      <ul>
        <li>
          <strong>Why are profit columns hidden until clicked?</strong> Profit so far, Projected
          profit, Margin %, and Events at Risk are calculated only when you click{" "}
          <em>Calculate profit</em> so financial summaries remain clean during vendor/staff review.
        </li>
        <li>
          <strong>How do default tasks work?</strong> Newly created or converted events automatically
          receive 8–9 standard checklist items for their event type with future due dates. You can
          turn this on or off anytime under <strong>Settings</strong>.
        </li>
        <li>
          <strong>How do CSV exports handle currency symbols and regional characters?</strong> Events
          and Expenses CSV exports include a UTF-8 BOM for Excel compatibility and formula-injection
          protection, capped at 2,000 rows per export.
        </li>
      </ul>

      <h2>Privacy &amp; Compliance Requests</h2>
      <p>
        Read our <a href="/privacy">Privacy Policy</a> and <a href="/terms">Terms of Service</a> for
        details on data access (<code>read_orders</code>, <code>read_products</code>), hosting on
        Vercel &amp; Neon PostgreSQL, and Shopify GDPR compliance webhooks.
      </p>
    </PublicPageLayout>
  );
}
