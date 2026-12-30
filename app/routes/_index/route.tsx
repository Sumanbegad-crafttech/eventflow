import { useEffect } from "react";
import type { LinksFunction, LoaderFunctionArgs } from "react-router";
import { Link, redirect, useLoaderData } from "react-router";
import eventflowStylesUrl from "../../styles/eventflow.css?url";
import {
  FOUNDING_DISCOUNT,
  PLAN_DEFINITIONS,
  PLAN_ORDER,
  getPlanTrialDays,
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

const SHOPIFY_APP_CLIENT_ID = "9d624b5944a07dd860beddf32dd43168";

function extractShopHandle(raw: string): string | null {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/\.myshopify\.com$/, "");
  if (!/^[a-z0-9][a-z0-9-]*$/.test(cleaned)) return null;
  return cleaned;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const shopParam = url.searchParams.get("shop");
  const isManualForm = url.searchParams.get("manual") === "1";

  if (shopParam && isManualForm) {
    const handle = extractShopHandle(shopParam);
    if (handle) {
      throw redirect(
        `https://admin.shopify.com/store/${handle}/oauth/install?client_id=${SHOPIFY_APP_CLIENT_ID}`,
      );
    }
  }

  const isShopifyLaunch =
    Boolean(shopParam) ||
    url.searchParams.has("host") ||
    url.searchParams.has("embedded") ||
    url.searchParams.has("id_token") ||
    url.searchParams.has("hmac") ||
    request.headers.get("Sec-Fetch-Dest") === "iframe";

  if (isShopifyLaunch) {
    const qs = url.searchParams.toString();
    throw redirect(qs ? `/app?${qs}` : "/app");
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
      "Customer payments & balance due tracking",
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
    "CSV export for events and expenses",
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

const SHOPIFY_ADMIN_URL = "https://admin.shopify.com";

function InstallCta({
  installUrl,
  size = "default",
  variant = "primary",
}: {
  installUrl: string | null;
  size?: "compact" | "default";
  variant?: "primary" | "onDark" | "pricing";
}) {
  const href = installUrl ?? SHOPIFY_ADMIN_URL;
  const openClassName =
    variant === "onDark"
      ? `ef-band-btn ef-band-btn--primary ef-land-band-cta ${
          size === "compact" ? "ef-land-btn--compact" : ""
        }`
      : `ef-land-btn ${
          variant === "pricing" ? "ef-land-btn--dark" : "ef-land-btn--primary"
        } ${size === "compact" ? "ef-land-btn--compact" : ""}`;

  return (
    <a href={href} className={openClassName} rel={installUrl ? "noopener" : undefined}>
      Open EventFlow
    </a>
  );
}

export default function LandingPage() {
  const { installUrl } = useLoaderData<typeof loader>();
  const trialDays = getPlanTrialDays("growth", "EVERY_30_DAYS");

  useEffect(() => {
    if (typeof window !== "undefined" && window.top && window.top !== window.self) {
      window.location.replace(`/app${window.location.search}`);
    }
  }, []);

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

      <main className="ef-land-main-wrap">
        <div className="ef-land-container">
          <section className="ef-header-band ef-land-hero-band">
            <div className="ef-land-hero-grid">
              <div className="ef-land-hero-copy">
                <p className="ef-header-band-eyebrow">Shopify Event Management</p>
                <h1 className="ef-land-hero-title">
                  From booking to celebration, in one place.
                </h1>
                <p className="ef-land-hero-subtitle">
                  EventFlow helps wedding planners, decorators, caterers and party
                  organisers turn Shopify orders into organised events: bookings,
                  vendors, tasks and expenses.
                </p>

                <form method="get" action="/" className="ef-land-shop-form">
                  <input type="hidden" name="manual" value="1" />
                  <label htmlFor="ef-land-shop-input" className="ef-land-shop-label">
                    Shop domain
                  </label>
                  <div className="ef-land-shop-input-wrap">
                    <svg
                      className="ef-land-shop-icon"
                      viewBox="0 0 20 20"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M3 8.5L4.5 3.5h11L17 8.5" />
                      <path d="M3 8.5a2.2 2.2 0 0 0 4.4 0 2.2 2.2 0 0 0 4.4 0 2.2 2.2 0 0 0 5.2 0" />
                      <path d="M4.5 10.5V16.5h11v-6" />
                      <path d="M8.5 16.5v-4h3v4" />
                    </svg>
                    <input
                      id="ef-land-shop-input"
                      name="shop"
                      type="text"
                      required
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="your-store.myshopify.com"
                      className="ef-land-shop-input"
                    />
                  </div>
                  <p className="ef-land-shop-hint">e.g. your-store.myshopify.com</p>
                  <div className="ef-land-shop-actions">
                    <button type="submit" className="ef-land-shop-submit">
                      Open in Shopify Admin <span aria-hidden="true">→</span>
                    </button>
                    <a
                      href="#how-it-works"
                      className="ef-band-btn ef-band-btn--secondary ef-land-hero-sec-btn"
                    >
                      See how it works
                    </a>
                  </div>
                </form>

                <p className="ef-land-trust">
                  Built for Shopify. Designed for event teams and planners.
                </p>
              </div>

            <div
              className="ef-land-mock"
              aria-label="Sample preview of the EventFlow dashboard"
            >
              <div className="ef-land-mock-topbar">
                <span className="ef-land-mock-brand">Dashboard Preview</span>
                <span className="ef-land-mock-sample-pill ef-tone-accent">
                  Sample data
                </span>
              </div>

              <div className="ef-header-band ef-header-band--compact ef-land-mock-band">
                <div className="ef-land-mock-band-row">
                  <div>
                    <p className="ef-header-band-eyebrow">Overview</p>
                    <p className="ef-land-mock-band-greeting">Good afternoon</p>
                  </div>
                  <div className="ef-land-mock-band-btns" aria-hidden="true">
                    <span className="ef-band-btn ef-band-btn--primary ef-land-mock-btn">
                      Create Event
                    </span>
                    <span className="ef-band-btn ef-band-btn--secondary ef-land-mock-btn">
                      View Bookings
                    </span>
                  </div>
                </div>
              </div>

              <div className="ef-land-mock-usage">
                <div className="ef-land-mock-usage-left">
                  <span className="ef-land-mock-usage-plan">Event overview</span>
                </div>
                <div className="ef-land-mock-usage-meters" aria-hidden="true">
                  <div className="ef-land-mock-meter">
                    <span>Active events 1 / 2</span>
                    <div className="ef-plans-usage-track">
                      <div className="ef-progress-fill ef-progress-fill--accent" style={{ width: "50%" }} />
                    </div>
                  </div>
                  <div className="ef-land-mock-meter">
                    <span>Vendors 6 / 10</span>
                    <div className="ef-plans-usage-track">
                      <div className="ef-progress-fill ef-progress-fill--accent" style={{ width: "60%" }} />
                    </div>
                  </div>
                </div>
              </div>

              <div className="ef-land-mock-kpis">
                <div className="ef-kpi-card ef-land-mock-kpi">
                  <span className="ef-kpi-label">Bookings to review</span>
                  <span className="ef-kpi-value ef-land-mock-kpi-val">3</span>
                </div>
                <div className="ef-kpi-card ef-land-mock-kpi">
                  <span className="ef-kpi-label">Upcoming events</span>
                  <span className="ef-kpi-value ef-land-mock-kpi-val">6</span>
                </div>
                <div className="ef-kpi-card ef-land-mock-kpi">
                  <span className="ef-kpi-label">Pending vendor payments</span>
                  <span className="ef-kpi-value ef-kpi-value--warning ef-land-mock-kpi-val">
                    ₹24,000
                  </span>
                </div>
                <div className="ef-kpi-card ef-land-mock-kpi">
                  <span className="ef-kpi-label">Balance due</span>
                  <span className="ef-kpi-value ef-land-mock-kpi-val">₹45,000</span>
                </div>
              </div>

              <div className="ef-card ef-land-mock-pipeline">
                <div className="ef-section-bar ef-land-mock-pipeline-head">
                  <span className="ef-section-title">Booking pipeline</span>
                  <span className="ef-kpi-sub ef-tabular">14 total</span>
                </div>
                <div className="ef-land-mock-stacked" aria-hidden="true">
                  <span className="ef-land-mock-seg--pending" style={{ width: "21%" }} />
                  <span className="ef-land-mock-seg--confirmed" style={{ width: "29%" }} />
                  <span className="ef-land-mock-seg--converted" style={{ width: "43%" }} />
                  <span className="ef-land-mock-seg--cancelled" style={{ width: "7%" }} />
                </div>
                <div className="ef-land-mock-chips">
                  <span className="ef-land-mock-chip">
                    <i className="ef-land-mock-dot ef-land-mock-dot--pending" aria-hidden="true" />
                    Pending 3
                  </span>
                  <span className="ef-land-mock-chip">
                    <i className="ef-land-mock-dot ef-land-mock-dot--confirmed" aria-hidden="true" />
                    Confirmed 4
                  </span>
                  <span className="ef-land-mock-chip">
                    <i className="ef-land-mock-dot ef-land-mock-dot--converted" aria-hidden="true" />
                    Converted 6
                  </span>
                  <span className="ef-land-mock-chip">
                    <i className="ef-land-mock-dot ef-land-mock-dot--cancelled" aria-hidden="true" />
                    Cancelled 1
                  </span>
                </div>
              </div>
              </div>
            </div>
          </section>
        </div>

        <section className="ef-land-section ef-land-section--tight">
          <div className="ef-land-container">
            <div className="ef-card ef-land-problem-card">
              <p className="ef-land-problem-q">
                Bookings in chats, vendors in notebooks, payments in your head?
              </p>
              <p className="ef-land-problem-a">
                EventFlow puts it all in one dashboard.
              </p>
            </div>
          </div>
        </section>

        <section id="how-it-works" className="ef-land-section">
          <div className="ef-land-container">
            <div className="ef-card ef-land-section-shell">
              <div className="ef-section-bar ef-land-section-head">
                <h2 className="ef-section-title ef-land-section-title">How it works</h2>
                <p className="ef-section-subtitle">
                  Go from a storefront package order to an organised event timeline in three steps.
                </p>
              </div>
              <div className="ef-land-steps-grid">
                {HOW_IT_WORKS_STEPS.map((item) => (
                  <article key={item.step} className="ef-kpi-card ef-kpi-card--interactive ef-land-step-card">
                    <div className="ef-land-step-top">
                      <span className="ef-land-step-circle">{item.step}</span>
                      <span className="ef-land-icon-chip">
                        <LandingIcon name={item.icon} />
                      </span>
                    </div>
                    <h3 className="ef-land-card-title">{item.title}</h3>
                    <p className="ef-land-card-desc">{item.description}</p>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section id="features" className="ef-land-section">
          <div className="ef-land-container">
            <div className="ef-card ef-land-section-shell">
              <div className="ef-section-bar ef-land-section-head">
                <h2 className="ef-section-title ef-land-section-title">
                  Built for event teams on Shopify
                </h2>
                <p className="ef-section-subtitle">
                  Every workflow required from storefront inquiry through post-event accounting.
                </p>
              </div>
              <div className="ef-land-features-grid">
                {FEATURES.map((feature) => (
                  <article key={feature.title} className="ef-kpi-card ef-kpi-card--interactive ef-land-feature-card">
                    <div className="ef-land-feature-head">
                      <span className="ef-land-icon-chip">
                        <LandingIcon name={feature.icon} />
                      </span>
                      {feature.proOnly ? (
                        <span className="ef-land-pro-tag ef-tone-accent">Pro</span>
                      ) : null}
                    </div>
                    <h3 className="ef-land-card-title">{feature.title}</h3>
                    <p className="ef-land-card-desc">{feature.description}</p>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section id="pricing" className="ef-land-section">
          <div className="ef-land-container">
            <div className="ef-card ef-land-section-shell">
              <div className="ef-section-bar ef-land-section-head">
                <h2 className="ef-section-title ef-land-section-title">
                  Simple, transparent plans
                </h2>
                <p className="ef-section-subtitle">
                  {trialDays}-day free trial on paid plans, cancel anytime.
                </p>
              </div>

              <div className="ef-land-founding-ribbon" role="note">
                <span className="ef-land-founding-badge ef-tone-success">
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
                      className={`ef-card ef-land-price-card ${
                        isGrowth ? "ef-land-price-card--popular" : ""
                      }`}
                    >
                      <div>
                        <div className="ef-land-price-head">
                          <h3>{plan.name}</h3>
                          {isGrowth ? (
                            <span className="ef-land-popular-badge ef-tone-accent">
                              Most popular
                            </span>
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
                        <InstallCta installUrl={installUrl} variant="pricing" />
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        <section id="faq" className="ef-land-section">
          <div className="ef-land-container ef-land-faq-wrap">
            <div className="ef-card ef-land-section-shell">
              <div className="ef-section-bar ef-land-section-head">
                <h2 className="ef-section-title ef-land-section-title">
                  Frequently asked questions
                </h2>
                <p className="ef-section-subtitle">
                  Clear answers on orders, permissions, billing, and storefront setup.
                </p>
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
          </div>
        </section>

        <section className="ef-land-section ef-land-section--tight">
          <div className="ef-land-container">
            <div className="ef-header-band ef-land-final-cta">
              <div className="ef-land-final-cta-inner">
                <h2>Ready to organise every event booking from checkout to celebration?</h2>
                <p>Start on Free or try Growth and Pro with a {trialDays}-day trial.</p>
                <div className="ef-land-final-cta-btn">
                  <InstallCta installUrl={installUrl} variant="onDark" />
                </div>
              </div>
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
