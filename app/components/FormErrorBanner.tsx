export function FormErrorBanner({
  heading = "Please fix the following errors",
  message,
  errors,
  actionHref,
  actionLabel = "View Plans & Upgrade",
}: {
  heading?: string;
  message?: string | null;
  errors?: string[];
  actionHref?: string | null;
  actionLabel?: string;
}) {
  if (!message && (!errors || errors.length === 0)) return null;

  return (
    <s-banner tone="critical" heading={heading}>
      {message ? <s-paragraph>{message}</s-paragraph> : null}
      {errors && errors.length > 0 ? (
        <s-unordered-list>
          {errors.map((err, idx) => (
            <s-list-item key={idx}>{err}</s-list-item>
          ))}
        </s-unordered-list>
      ) : null}
      {actionHref ? (
        <div style={{ marginTop: "8px" }}>
          <s-button variant="secondary" href={actionHref}>
            {actionLabel}
          </s-button>
        </div>
      ) : null}
    </s-banner>
  );
}
