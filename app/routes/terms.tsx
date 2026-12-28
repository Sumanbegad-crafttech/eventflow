import type { LinksFunction } from "react-router";
import { useLoaderData } from "react-router";
import eventflowStylesUrl from "../styles/eventflow.css?url";
import { FOUNDING_DISCOUNT, getPlanTrialDays } from "../lib/plans";
import { getPublicLegalConfig } from "../lib/legal.server";
import { PublicPageLayout } from "../components/PublicPageLayout";

export const links: LinksFunction = () => [
  { rel: "stylesheet", href: eventflowStylesUrl },
];

export const loader = async () => {
  return getPublicLegalConfig();
};

export default function TermsOfServicePage() {
  const {
    supportEmail,
    supportEmailIsPlaceholder,
    legalEntityName,
  } = useLoaderData<typeof loader>();
  const trialDays = getPlanTrialDays("growth", "EVERY_30_DAYS");

  return (
    <PublicPageLayout
      title="Terms of Service"
      subtitle="Terms governing merchant use of the EventFlow Shopify application and storefront booking extension."
      activePath="/terms"
      entityName={legalEntityName}
      supportEmail={supportEmail}
      supportEmailIsPlaceholder={supportEmailIsPlaceholder}
    >
      <p>
        <strong>Effective Date:</strong> 15 December 2026
        <br />
        <strong>Service Operator:</strong> {legalEntityName}
        <br />
        <strong>Address:</strong> H-13 Gandhinagar, Naka Madar, Ajmer
        <br />
        <strong>Support Contact:</strong>{" "}
        {supportEmailIsPlaceholder ? (
          <span>Contact us through the Shopify admin</span>
        ) : (
          <a href={`mailto:${supportEmail}`}>{supportEmail}</a>
        )}
      </p>

      <h2>1. Acceptance &amp; Scope of Service</h2>
      <p>
        By installing or using EventFlow on a Shopify store, you (&ldquo;Merchant&rdquo;) agree to
        these Terms of Service. EventFlow provides embedded booking intake, event scheduling,
        vendor availability tracking, task checklists, expense and customer payment tracking,
        printable summaries, and CSV exports.
      </p>

      <h2>2. Shopify Store &amp; Merchant Responsibilities</h2>
      <ul>
        <li>
          You are responsible for obtaining any required customer notices and consents on your
          storefront when collecting booking details through the EventFlow Booking Form block.
        </li>
        <li>
          You remain solely responsible for order fulfillment, refunds, cancellations, event delivery,
          vendor contracts, and customer terms displayed on your store.
        </li>
        <li>
          EventFlow does not issue customer refunds or manage store-level booking cancellations;
          each merchant sets and handles refund and cancellation terms directly with their
          customers.
        </li>
      </ul>

      <h2>3. Financial &amp; Tax Calculation Disclaimer</h2>
      <p>
        EventFlow displays revenue, tax amounts, vendor balances, expenses, customer payments
        received, balance due, and optional profit estimates strictly as operational bookkeeping
        aids. EventFlow does not modify Shopify orders, process refunds, or provide legal,
        accounting, or tax advice. You are responsible for verifying figures with your accountant
        before tax filing.
      </p>

      <h2>4. Acceptable Use</h2>
      <p>
        You agree not to misuse the application, attempt unauthorized cross-store data access,
        bypass Shopify authentication, or upload malicious formulas/content into exported reports.
      </p>

      <h2>5. Plans and Billing</h2>
      <p>
        Available plans and prices are shown on the Plans page and in the Shopify admin. Paid plans
        are billed through Shopify Billing. A {trialDays}-day free trial applies once per shop on
        the first paid plan. A Founding offer of {FOUNDING_DISCOUNT.percentLabel}% off applies to
        the first paid purchase for the first {FOUNDING_DISCOUNT.maxMerchants} shops. You can
        cancel anytime from the Plans page. Existing data is never deleted when you downgrade; only
        creating items beyond plan limits is blocked.
      </p>

      <h2>6. Availability, Termination &amp; Data Deletion</h2>
      <p>
        You may uninstall EventFlow from Shopify Admin at any time. Upon uninstallation and receipt
        of Shopify&apos;s <code>shop/redact</code> compliance webhook, stored merchant and customer
        records for your shop are permanently deleted in accordance with our{" "}
        <a href="/privacy">Privacy Policy</a>.
      </p>

      <h2>7. Disclaimers &amp; Limitation of Liability</h2>
      <p>
        To the maximum extent permitted by applicable law, EventFlow is provided on an &ldquo;AS
        IS&rdquo; and &ldquo;AS AVAILABLE&rdquo; basis without warranties of uninterrupted
        availability, and {legalEntityName} is not liable for indirect, incidental, or
        consequential damages arising from store operations. Liability is limited to the maximum
        extent permitted by applicable law.
      </p>

      <h2>8. Governing Law &amp; Disputes</h2>
      <p>
        These Terms are governed by the laws of India, and the courts of Ajmer shall have
        jurisdiction, without regard to conflict-of-law rules.
      </p>
    </PublicPageLayout>
  );
}
