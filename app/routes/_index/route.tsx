import type { LinksFunction, LoaderFunctionArgs } from "react-router";
import { Link, redirect, useLoaderData } from "react-router";
import eventflowStylesUrl from "../../styles/eventflow.css?url";
import {
  FOUNDING_DISCOUNT,
  PLAN_DEFINITIONS,
  PLAN_ORDER,
  type PlanKey,
} from "../../lib/plans";

export const links: LinksFunction = () => [
  { rel: "stylesheet", href: eventflowStylesUrl },
];

function resolveHttpsInstallUrl(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return {
    installUrl: resolveHttpsInstallUrl(process.env.APP_INSTALL_URL),
  };
};

interface FeatureItem {
  title: string;
  description: string;
  proOnly?: boolean;
  icon:
    | "form"
    | "convert"
    | "vendors"
    | "tasks"
    | "expense"
    | "calendar"
    | "print"
    | "message"
    | "payments"
    | "profit"
    | "export";
}

const FEATURES: FeatureItem[] = [
  {
    title: "Storefront booking form",
    description: "Collect event date, type, location, and guest count right on product pages.",
    icon: "form",
  },
  {
    title: "Booking to event conversion",
    description: "Confirm Shopify bookings and convert them into full managed events.",
    icon: "convert",
  },
  {
    title: "Vendors with availability checks",
    description: "Spot double-bookings before assigning decorators, caterers, or photographers.",
    icon: "vendors",
  },
  {
    title: "Auto-created task checklists",
    description: "Start events with tailored task checklists and track overdue items clearly.",
    icon: "tasks",
  },
  {
    title: "Expense tracking per vendor",
    description: "Record vendor payouts against agreed charges and view event spending totals.",
    icon: "expense",
  },
  {
    title: "Month calendar with tasks",
    description: "See scheduled events, tasks, and pending milestones across the month.",
    icon: "calendar",
  },
  {
    title: "Printable event summary",
    description: "Generate clean, money-free run sheets for team and venue coordination.",
    icon: "print",
  },
  {
    title: "WhatsApp message button",
    description: "Open pre-filled WhatsApp client messages directly from bookings and events.",
    icon: "message",
  },
  {
    title: "Customer payments and balance due",
    description: "Log customer advance and balance receipts and track remaining dues.",
    proOnly: true,
    icon: "payments",
  },
  {
    title: "Profit and risk view on demand",
    description: "Reveal projected profit, pending vendor payouts, and events at risk when needed.",
    proOnly: true,
    icon: "profit",
  },
  {
    title: "CSV export",
    description: "Download filtered events and expenses as spreadsheet-ready CSV files.",
    proOnly: true,
    icon: "export",
  },
];

const HOW_IT_WORKS_STEPS = [
  {
    step: "1",
    title: "Add the booking form to packages",
    description:
      "Add the EventFlow booking form block to your package product page in the Theme Editor.",
    icon: "form" as const,
  },
  {
    step: "2",
    title: "Customers book at Shopify checkout",
    description:
      "Customers pick their date and pay at Shopify checkout; the booking lands in EventFlow.",
    icon: "convert" as const,
  },
  {
    step: "3",
    title: "Manage the entire event",
    description:
      "Confirm, convert to an event, and assign vendors, tasks, and expenses in one place.",
    icon: "calendar" as const,
  },
];

function getLandingPlanBullets(planKey: PlanKey): string[] {
  const plan = PLAN_DEFINITIONS[planKey];
  const eventLimitLabel =
    plan.limits.activeEvents === null
      ? "Unlimited active events"
      : `Up to ${plan.limits.activeEvents} active events`;
  const vendorLimitLabel =
    plan.limits.vendors === null
      ? "Unlimited vendors"
      : `Up to ${plan.limits.vendors} vendors`;

  if (planKey === "free") {
    return [
      `${eventLimitLabel} and ${vendorLimitLabel.toLowerCase()}`,
      "Storefront booking form & Shopify order sync",
      "Month calendar, printable run-sheets & WhatsApp button",
    ];
  }
  if (planKey === "growth") {
    return [
      `${eventLimitLabel} and ${vendorLimitLabel.toLowerCase()}`,
      "Vendor availability & double-booking checks",
      "Auto-created event task checklists",
      "Calendar, printable summary & WhatsApp messages",
    ];
  }
  return [
    `${eventLimitLabel} and ${vendorLimitLabel.toLowerCase()}`,
    "Projected profit, vendor dues & risk alerts",
    "Customer payments, balance due & CSV export",
    "Optional removal of Powered by EventFlow badge",
  ];
}

function LandingIcon({ name }: { name: FeatureItem["icon"] }) {
  const common = {
    width: 20,
    height: 20,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.9,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };

  switch (name) {
    case "form":
      return (
        <svg {...common}>
          <rect x="4" y="3" width="16" height="18" rx="2" />
          <path d="M8 8h8M8 12h8M8 16h5" />
        </svg>
      );
    case "convert":
      return (
        <svg {...common}>
          <path d="M7 7h10l-3-3M17 17H7l3 3" />
          <path d="M17 7v4M7 17v-4" />
        </svg>
      );
    case "vendors":
      return (
        <svg {...common}>
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="3" />
          <path d="M16 11l2 2 4-4" />
        </svg>
      );
    case "tasks":
      return (
        <svg {...common}>
          <path d="M9 11l3 3L22 4" />
          <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
        </svg>
      );
    case "expense":
      return (
        <svg {...common}>
          <path d="M4 3h16v18l-3-2-2.5 2-2.5-2-2.5 2-2.5-2L4 21V3z" />
          <path d="M8 8h8M8 12h6" />
        </svg>
      );
    case "calendar":
      return (
        <svg {...common}>
          <rect x="3" y="4" width="18" height="17" rx="2" />
          <path d="M8 2v4M16 2v4M3 10h18" />
        </svg>
      );
    case "print":
      return (
        <svg {...common}>
          <path d="M6 9V3h12v6" />
          <rect x="3" y="9" width="18" height="8" rx="2" />
          <rect x="6" y="14" width="12" height="7" />
        </svg>
      );
    case "message":
      return (
        <svg {...common}>
          <path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20l1.1-5.1A8.5 8.5 0 1 1 21 11.5z" />
        </svg>
      );
    case "payments":
      return (
        <svg {...common}>
          <rect x="2" y="5" width="20" height="14" rx="2" />
          <path d="M2 10h20M7 15h4" />
        </svg>
      );
    case "profit":
      return (
        <svg {...common}>
          <path d="M3 3v18h18" />
          <path d="M7 15l4-4 4 3 5-6" />
        </svg>
      );
    case "export":
      return (
        <svg {...common}>
          <path d="M12 3v12m0 0l-4-4m4 4l4-4" />
          <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
        </svg>
      );
  }
}

function InstallCta({
  installUrl,
  size = "default",
  variant = "primary",
}: {
  installUrl: string | null;
  size?: "compact" | "default";
  variant?: "primary" | "onDark";
}) {
  if (!installUrl) {
    return (
      <span
        className={`ef-land-pill-soon ${
          size === "compact" ? "ef-land-pill-soon--compact" : ""
        } ${variant === "onDark" ? "ef-land-pill-soon--dark" : ""}`}
        aria-disabled="true"
      >
        Coming soon to the Shopify App Store
      </span>
    );
  }

  return (
    <a
      href={installUrl}
      rel="noopener"
      className={`ef-land-btn ${
        variant === "onDark" ? "ef-land-btn--light" : "ef-land-btn--primary"
      } ${size === "compact" ? "ef-land-btn--compact" : ""}`}
    >
      Install EventFlow
    </a>
  );
}

export default function LandingPage() {
  const { installUrl } = useLoaderData<typeof loader>();
  const trialDays = PLAN_DEFINITIONS.growth.trialDays;

  return (
    <div className="ef-public-shell ef-land-shell">
      <header className="ef-land-header">
        <div className="ef-land-header-inner">
          <Link to="/" className="ef-land-wordmark">
            <span className="ef-land-logo-mark" aria-hidden="true">
              <LandingIcon name="calendar" />
            </span>
            <span>EventFlow</span>
          </Link>

          <nav className="ef-land-nav" aria-label="Landing page sections">
            <a href="#features" className="ef-land-nav-link">
              Features
            </a>
            <a href="#how-it-works" className="ef-land-nav-link">
              How it works
            </a>
            <a href="#pricing" className="ef-land-nav-link">
              Pricing
            </a>
            <a href="#faq" className="ef-land-nav-link">
              FAQ
            </a>
          </nav>

          <div className="ef-land-header-cta">
            <InstallCta installUrl={installUrl} size="compact" />
          </div>
        </div>
      </header>

      <main>
        <section className="ef-land-hero-band">
          <div className="ef-land-container ef-land-hero-grid">
            <div className="ef-land-hero-copy">
              <span className="ef-land-eyebrow">Shopify Event Management</span>
              <h1 className="ef-land-hero-title">
                From booking to celebration, in one place.
              </h1>
              <p className="ef-land-hero-subtitle">
                EventFlow helps wedding planners, decorators, caterers and party
                organisers turn Shopify orders into organised events: bookings,
                vendors, tasks and expenses.
              </p>

              <div className="ef-land-hero-actions">
                <InstallCta installUrl={installUrl} variant="onDark" />
                <a href="#how-it-works" className="ef-land-btn ef-land-btn--ghost">
                  See how it works
                </a>
              </div>

              <p className="ef-land-trust">
                Built for Shopify. Free plan available. {trialDays}-day free
                trial on paid plans.
              </p>
            </div>

            <div
              className="ef-land-mock"
              aria-label="Sample preview of the EventFlow dashboard"
            >
              <div className="ef-land-mock-topbar">
                <span className="ef-land-mock-brand">EventFlow Dashboard</span>
                <span className="ef-land-mock-sample-pill">Sample data</span>
              </div>

              <div className="ef-land-mock-kpis">
                <div className="ef-land-mock-kpi">
                  <span className="ef-land-mock-kpi-label">Upcoming Events</span>
                  <span className="ef-land-mock-kpi-val">6</span>
                </div>
                <div className="ef-land-mock-kpi">
                  <span className="ef-land-mock-kpi-label">Pending Bookings</span>
                  <span className="ef-land-mock-kpi-val">3</span>
                </div>
                <div className="ef-land-mock-kpi">
                  <span className="ef-land-mock-kpi-label">Open Tasks</span>
                  <span className="ef-land-mock-kpi-val">8</span>
                </div>
              </div>

              <div className="ef-land-mock-panel">
                <div className="ef-land-mock-panel-head">
                  <span>Upcoming schedule</span>
                  <span className="ef-land-mock-badge">Confirmed</span>
                </div>
                <div className="ef-land-mock-event-row">
                  <div className="ef-land-mock-date">
                    <span className="ef-land-mock-date-m">Dec, 26</span>
                    <span className="ef-land-mock-date-d">17</span>
                  </div>
                  <div className="ef-land-mock-event-info">
                    <strong>Royal Mandap Wedding</strong>
                    <span>Grand Courtyard · 250 guests · 6:00 PM</span>
                  </div>
                </div>
              </div>

              <div className="ef-land-mock-panel">
                <div className="ef-land-mock-panel-head">
                  <span>Task checklist</span>
                  <span>2 of 3</span>
                </div>
                <ul className="ef-land-mock-tasks">
                  <li className="is-done">
                    <span className="ef-land-mock-check" aria-hidden="true">✓</span>
                    <span>Confirm floral arch delivery</span>
                  </li>
                  <li>
                    <span className="ef-land-mock-box" aria-hidden="true" />
                    <span>Finalise catering headcount</span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        <section className="ef-land-problem-strip">
          <div className="ef-land-container ef-land-problem-inner">
            <p className="ef-land-problem-q">
              Bookings in chats, vendors in notebooks, payments in your head?
            </p>
            <p className="ef-land-problem-a">
              EventFlow puts it all in one dashboard.
            </p>
          </div>
        </section>

        <section id="how-it-works" className="ef-land-section">
          <div className="ef-land-container">
            <div className="ef-land-section-head">
              <h2>How it works</h2>
              <p>Go from a storefront package order to an organised event timeline in three steps.</p>
            </div>
            <div className="ef-land-steps-grid">
              {HOW_IT_WORKS_STEPS.map((item) => (
                <article key={item.step} className="ef-land-card ef-land-step-card">
                  <div className="ef-land-step-top">
                    <span className="ef-land-step-num">Step {item.step}</span>
                    <span className="ef-land-icon-chip">
                      <LandingIcon name={item.icon} />
                    </span>
                  </div>
                  <h3>{item.title}</h3>
                  <p>{item.description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="features" className="ef-land-section ef-land-section--alt">
          <div className="ef-land-container">
            <div className="ef-land-section-head">
              <h2>Built for event teams on Shopify</h2>
              <p>Every workflow required from storefront inquiry through post-event accounting.</p>
            </div>
            <div className="ef-land-features-grid">
              {FEATURES.map((feature) => (
                <article key={feature.title} className="ef-land-card ef-land-feature-card">
                  <div className="ef-land-feature-head">
                    <span className="ef-land-icon-chip">
                      <LandingIcon name={feature.icon} />
                    </span>
                    {feature.proOnly ? (
                      <span className="ef-land-pro-tag">Pro</span>
                    ) : null}
                  </div>
                  <h3>{feature.title}</h3>
                  <p>{feature.description}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="pricing" className="ef-land-section">
          <div className="ef-land-container">
            <div className="ef-land-section-head">
              <h2>Simple, transparent plans</h2>
              <p>{trialDays}-day free trial on paid plans, cancel anytime.</p>
            </div>

            <div className="ef-land-founding-ribbon" role="note">
              <span className="ef-land-founding-badge">
                Founding {FOUNDING_DISCOUNT.percentLabel}% off
              </span>
              <span>
                Founding offer: {FOUNDING_DISCOUNT.percentLabel}% off your first order for the first{" "}
                {FOUNDING_DISCOUNT.maxMerchants} merchants
              </span>
            </div>

            <div className="ef-land-pricing-grid">
              {PLAN_ORDER.map((planKey) => {
                const plan = PLAN_DEFINITIONS[planKey];
                const isGrowth = planKey === "growth";
                const bullets = getLandingPlanBullets(planKey);
                return (
                  <article
                    key={planKey}
                    className={`ef-land-card ef-land-price-card ${
                      isGrowth ? "ef-land-price-card--popular" : ""
                    }`}
                  >
                    <div>
                      <div className="ef-land-price-head">
                        <h3>{plan.name}</h3>
                        {isGrowth ? (
                          <span className="ef-land-popular-badge">Most popular</span>
                        ) : null}
                      </div>
                      <p className="ef-land-price-tagline">{plan.tagline}</p>

                      <div className="ef-land-price-amount-row">
                        <span className="ef-land-price-amount">
                          ${plan.monthlyPriceUsd}
                        </span>
                        <span className="ef-land-price-unit">
                          {plan.monthlyPriceUsd === 0 ? "forever" : "/ month"}
                        </span>
                      </div>

                      <p className="ef-land-price-limits">
                        {plan.limits.activeEvents === null
                          ? "Unlimited active events"
                          : `${plan.limits.activeEvents} active events`}{" "}
                        ·{" "}
                        {plan.limits.vendors === null
                          ? "Unlimited vendors"
                          : `${plan.limits.vendors} vendors`}
                      </p>

                      <ul className="ef-land-price-list">
                        {bullets.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="ef-land-price-cta">
                      <InstallCta installUrl={installUrl} />
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section id="faq" className="ef-land-section ef-land-section--alt">
          <div className="ef-land-container ef-land-faq-wrap">
            <div className="ef-land-section-head">
              <h2>Frequently asked questions</h2>
              <p>Clear answers on orders, permissions, billing, and storefront setup.</p>
            </div>

            <div className="ef-land-faq-list">
              <details className="ef-land-faq-item">
                <summary>Does EventFlow change my Shopify orders?</summary>
                <p>
                  No. Cancelling or updating a booking inside EventFlow never modifies,
                  cancels, or refunds the underlying Shopify order.
                </p>
              </details>

              <details className="ef-land-faq-item">
                <summary>What data do you access?</summary>
                <p>
                  EventFlow uses only <code>read_orders</code> and{" "}
                  <code>read_products</code> to sync event package bookings into your
                  dashboard. Read our <Link to="/privacy">Privacy Policy</Link> for full
                  details.
                </p>
              </details>

              <details className="ef-land-faq-item">
                <summary>Can I try it free? What happens if I downgrade?</summary>
                <p>
                  Yes — the Free plan stays free within its limits, and paid plans include a{" "}
                  {trialDays}-day free trial for first-time stores. If you downgrade later,
                  all existing data stays editable; only creating new items beyond the plan
                  limit is blocked.
                </p>
              </details>

              <details className="ef-land-faq-item">
                <summary>Do I need to change my theme?</summary>
                <p>
                  No theme code edits are required. Add the EventFlow Booking Form app
                  block directly in the Shopify Theme Editor on your package product
                  template.
                </p>
              </details>
            </div>
          </div>
        </section>

        <section className="ef-land-final-cta">
          <div className="ef-land-container ef-land-final-cta-inner">
            <h2>Ready to organise every event booking from checkout to celebration?</h2>
            <p>Start on Free or try Growth and Pro with a {trialDays}-day trial.</p>
            <div className="ef-land-final-cta-btn">
              <InstallCta installUrl={installUrl} variant="onDark" />
            </div>
          </div>
        </section>
      </main>

      <footer className="ef-public-footer ef-land-footer">
        <span>EventFlow for Shopify</span>
        <div className="ef-public-footer-links">
          <Link to="/privacy">Privacy Policy</Link>
          <Link to="/terms">Terms of Service</Link>
          <Link to="/support">Support</Link>
        </div>
      </footer>
    </div>
  );
}
