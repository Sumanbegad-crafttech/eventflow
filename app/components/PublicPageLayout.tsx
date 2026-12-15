import type { ReactNode } from "react";

interface PublicPageLayoutProps {
  title: string;
  subtitle: string;
  activePath: "/privacy" | "/terms" | "/support";
  entityName: string;
  supportEmail: string;
  supportEmailIsPlaceholder: boolean;
  children: ReactNode;
}

export function PublicPageLayout({
  title,
  subtitle,
  activePath,
  entityName,
  supportEmail,
  supportEmailIsPlaceholder,
  children,
}: PublicPageLayoutProps) {
  return (
    <div className="ef-public-shell">
      <header className="ef-public-header">
        <div className="ef-public-header-inner">
          <a href="/support" className="ef-public-brand">
            EventFlow
          </a>
          <nav className="ef-public-nav" aria-label="Legal and Support navigation">
            <a
              href="/privacy"
              className={`ef-public-nav-link ${activePath === "/privacy" ? "is-active" : ""}`}
            >
              Privacy Policy
            </a>
            <a
              href="/terms"
              className={`ef-public-nav-link ${activePath === "/terms" ? "is-active" : ""}`}
            >
              Terms of Service
            </a>
            <a
              href="/support"
              className={`ef-public-nav-link ${activePath === "/support" ? "is-active" : ""}`}
            >
              Support
            </a>
          </nav>
        </div>
      </header>

      <main className="ef-public-main">
        <div className="ef-public-draft-banner" role="note">
          <strong>DRAFT DOCUMENT — Legal Review Recommended:</strong> Business details for{" "}
          <strong>{entityName}</strong> are included below. Set <code>SUPPORT_EMAIL</code> in
          your environment variables and have legal counsel review final wording before Shopify
          App Store submission.
        </div>

        <article className="ef-public-card">
          <div className="ef-public-title-block">
            <p className="ef-public-kicker">EventFlow for Shopify · Public Documentation</p>
            <h1 className="ef-public-title">{title}</h1>
            <p className="ef-public-subtitle">{subtitle}</p>
          </div>
          <div className="ef-public-prose">{children}</div>
        </article>
      </main>

      <footer className="ef-public-footer">
        <div>
          <span>Operator: {entityName}</span>
          {" · "}
          <span>
            Contact:{" "}
            {supportEmailIsPlaceholder ? (
              <code>{supportEmail}</code>
            ) : (
              <a href={`mailto:${supportEmail}`}>{supportEmail}</a>
            )}
          </span>
        </div>
        <div className="ef-public-footer-links">
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms</a>
          <a href="/support">Support</a>
        </div>
      </footer>
    </div>
  );
}
