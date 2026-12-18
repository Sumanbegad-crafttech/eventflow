import {
  isRouteErrorResponse,
  Link,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useRouteError,
} from "react-router";
import eventflowStylesUrl from "./styles/eventflow.css?url";

export default function App() {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <link rel="preconnect" href="https://cdn.shopify.com/" />
        <link
          rel="stylesheet"
          href="https://cdn.shopify.com/static/fonts/inter/v4/styles.css"
        />
        <Meta />
        <Links />
      </head>
      <body>
        <Outlet />
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export function ErrorBoundary() {
  const error = useRouteError();

  let statusCode = 500;
  let heading = "Something went wrong";
  let message = "An unexpected error occurred. Return to EventFlow and try again.";

  if (isRouteErrorResponse(error)) {
    statusCode = error.status;
    if (error.status === 404) {
      heading = "Page not found";
      message = "The page you requested could not be found.";
    } else {
      heading = `Error ${error.status}`;
      if (
        typeof error.data === "string" &&
        error.data.trim().length > 0 &&
        !error.data.includes("<script") &&
        !error.data.includes("<html")
      ) {
        message = error.data;
      } else if (error.statusText) {
        message = error.statusText;
      }
    }
  } else if (error instanceof Error && error.message.trim().length > 0) {
    message = error.message;
  }

  return (
    <html lang="en" style={{ colorScheme: "light" }}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <title>{heading} · EventFlow</title>
        <link rel="preconnect" href="https://cdn.shopify.com/" />
        <link
          rel="stylesheet"
          href="https://cdn.shopify.com/static/fonts/inter/v4/styles.css"
        />
        <link rel="stylesheet" href={eventflowStylesUrl} />
        <Meta />
        <Links />
      </head>
      <body style={{ margin: 0, background: "#f3f4fa", color: "#181a2a" }}>
        <div className="ef-public-shell">
          <header className="ef-land-header">
            <div className="ef-land-header-inner">
              <Link to="/" className="ef-land-wordmark">
                <span>EventFlow</span>
              </Link>
              <nav className="ef-land-nav" aria-label="Support navigation">
                <Link to="/privacy" className="ef-land-nav-link">
                  Privacy Policy
                </Link>
                <Link to="/terms" className="ef-land-nav-link">
                  Terms of Service
                </Link>
                <Link to="/support" className="ef-land-nav-link">
                  Support
                </Link>
              </nav>
            </div>
          </header>

          <main className="ef-error-main">
            <div className="ef-header-band ef-header-band--compact">
              <p className="ef-header-band-eyebrow">EventFlow for Shopify</p>
              <h1 className="ef-header-band-title">{heading}</h1>
            </div>

            <section className="ef-card ef-error-card">
              <div className="ef-error-badge-row">
                <span className="ef-error-status-pill ef-tone-critical">
                  Status {statusCode}
                </span>
              </div>
              <div className="ef-section-bar">
                <h2 className="ef-error-heading">{heading}</h2>
                <p className="ef-error-message">{message}</p>
              </div>
              <div className="ef-error-actions">
                <Link to="/" className="ef-land-btn ef-land-btn--primary">
                  Back to EventFlow
                </Link>
                <Link to="/support" className="ef-land-btn ef-land-btn--secondary">
                  Contact Support
                </Link>
              </div>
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
        <Scripts />
      </body>
    </html>
  );
}
