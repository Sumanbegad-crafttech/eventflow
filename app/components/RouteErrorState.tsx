import { isRouteErrorResponse, Link } from "react-router";

/**
 * Checks whether a thrown Response is a Shopify App Bridge bounce / auth HTML
 * response that must be handled by `boundary.error(error)`.
 */
export function isShopifyAuthBounceError(error: unknown): boolean {
  return (
    isRouteErrorResponse(error) &&
    typeof error.data === "string" &&
    (error.data.includes("app-bridge") || error.data.includes("<script"))
  );
}

/**
 * Renders a readable in-app error state instead of letting errors render a
 * blank page inside the embedded Admin iframe.
 */
export function RouteErrorState({
  error,
  backHref = "/app/events",
  backLabel = "Back to Events",
}: {
  error: unknown;
  backHref?: string;
  backLabel?: string;
}) {
  let heading = "Something went wrong";
  let message = "Could not load this page. Please go back and try again.";

  if (isRouteErrorResponse(error)) {
    heading = error.status === 404 ? "Not found" : `Error (${error.status})`;
    if (typeof error.data === "string" && error.data.trim().length > 0) {
      message = error.data;
    } else if (error.statusText) {
      message = error.statusText;
    }
  } else if (error instanceof Error && error.message.trim().length > 0) {
    message = error.message;
  }

  return (
    <div style={{ maxWidth: "720px", margin: "24px auto", padding: "0 16px" }}>
      <section className="ef-card">
        <s-stack direction="block" gap="base">
          <s-banner tone="critical" heading={heading}>
            <s-paragraph>{message}</s-paragraph>
          </s-banner>
          <div>
            <Link
              to={backHref}
              className="ef-band-btn ef-band-btn--primary"
              style={{ borderColor: "var(--ef-border-strong)" }}
            >
              {backLabel}
            </Link>
          </div>
        </s-stack>
      </section>
    </div>
  );
}
