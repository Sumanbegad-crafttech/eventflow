import type { LinksFunction, LoaderFunctionArgs } from "react-router";
import { Link, redirect } from "react-router";
import eventflowStylesUrl from "../../styles/eventflow.css?url";

export const links: LinksFunction = () => [
  { rel: "stylesheet", href: eventflowStylesUrl },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return null;
};

const FEATURES = [
  {
    title: "Booking form on your product page",
    description:
      "Customers pick event date and details when they buy a package.",
  },
  {
    title: "Bookings to events",
    description:
      "Confirm a booking, convert it to an event, track vendors, tasks and expenses.",
  },
  {
    title: "Plan your calendar",
    description:
      "See events, tasks and what is pending at a glance.",
  },
] as const;

export default function LandingPage() {
  return (
    <div className="ef-public-shell">
      <header className="ef-public-header">
        <div className="ef-public-header-inner">
          <Link to="/" className="ef-public-brand">
            EventFlow
          </Link>
          <nav className="ef-public-nav" aria-label="Legal and Support navigation">
            <Link to="/privacy" className="ef-public-nav-link">
              Privacy Policy
            </Link>
            <Link to="/terms" className="ef-public-nav-link">
              Terms of Service
            </Link>
            <Link to="/support" className="ef-public-nav-link">
              Support
            </Link>
          </nav>
        </div>
      </header>

      <main className="ef-public-main ef-landing-main">
        <section className="ef-public-card ef-landing-hero">
          <p className="ef-public-kicker">
            From Booking to Celebration. Manage every event with EventFlow.
          </p>
          <h1 className="ef-landing-title">EventFlow</h1>
          <p className="ef-landing-subtitle">
            A Shopify app for wedding planners, decorators, caterers and party
            organisers who sell event packages.
          </p>
          <p className="ef-landing-install-note">
            Install EventFlow from the Shopify App Store, then open it from your
            Shopify admin.
          </p>
        </section>

        <section
          className="ef-landing-features"
          aria-label="EventFlow capabilities"
        >
          {FEATURES.map((feature) => (
            <article key={feature.title} className="ef-landing-feature-card">
              <h2 className="ef-landing-feature-title">{feature.title}</h2>
              <p className="ef-landing-feature-desc">{feature.description}</p>
            </article>
          ))}
        </section>
      </main>

      <footer className="ef-public-footer">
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
