interface EmptyStateCardProps {
  heading: string;
  subheading: string;
  actionLabel?: string;
  actionHref?: string;
  onAction?: () => void;
}

export function EmptyStateCard({
  heading,
  subheading,
  actionLabel,
  actionHref,
  onAction,
}: EmptyStateCardProps) {
  return (
    <div className="ef-kpi-card" style={{ padding: "24px 20px" }}>
      <s-stack direction="block" gap="small-200" alignItems="center">
        <svg
          width="64"
          height="64"
          viewBox="0 0 64 64"
          fill="none"
          aria-hidden="true"
        >
          <circle cx="32" cy="32" r="28" fill="var(--ef-accent-soft)" />
          <rect
            x="17"
            y="20"
            width="30"
            height="26"
            rx="5"
            fill="var(--ef-surface)"
            stroke="var(--ef-accent)"
            strokeWidth="2"
          />
          <path
            d="M24 16v7M40 16v7M17 28h30"
            stroke="var(--ef-accent)"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="46" cy="44" r="9" fill="var(--ef-warm-soft)" />
          <path
            d="M46 39v10M41 44h10"
            stroke="var(--ef-warm)"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
        <s-heading>{heading}</s-heading>
        <s-text color="subdued">{subheading}</s-text>
        {actionLabel && actionHref ? (
          <s-button variant="primary" href={actionHref}>
            {actionLabel}
          </s-button>
        ) : actionLabel && onAction ? (
          <s-button variant="primary" onClick={onAction}>
            {actionLabel}
          </s-button>
        ) : null}
      </s-stack>
    </div>
  );
}
