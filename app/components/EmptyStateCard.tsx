type EmptyStateTone = "accent" | "info" | "success" | "warning" | "critical";

interface EmptyStateCardProps {
  heading: string;
  subheading: string;
  actionLabel?: string;
  actionHref?: string;
  onAction?: () => void;
  tone?: EmptyStateTone;
}

const TONE_VARS: Record<EmptyStateTone, { topic: string; main: string; soft: string }> = {
  accent: { topic: "ef-topic--bookings", main: "var(--ef-accent)", soft: "var(--ef-accent-soft)" },
  info: { topic: "ef-topic--customer", main: "var(--ef-info)", soft: "var(--ef-info-soft)" },
  success: { topic: "ef-topic--profit", main: "var(--ef-success)", soft: "var(--ef-success-soft)" },
  warning: { topic: "ef-topic--tasks", main: "var(--ef-warning)", soft: "var(--ef-warning-soft)" },
  critical: { topic: "ef-topic--critical", main: "var(--ef-critical)", soft: "var(--ef-critical-soft)" },
};

export function EmptyStateCard({
  heading,
  subheading,
  actionLabel,
  actionHref,
  onAction,
  tone = "accent",
}: EmptyStateCardProps) {
  const palette = TONE_VARS[tone] ?? TONE_VARS.accent;

  return (
    <div className={`ef-empty-card ${palette.topic}`}>
      <s-stack direction="block" gap="small-200" alignItems="center">
        <svg
          width="64"
          height="64"
          viewBox="0 0 64 64"
          fill="none"
          aria-hidden="true"
        >
          <circle cx="32" cy="32" r="28" fill={palette.soft} />
          <rect
            x="17"
            y="20"
            width="30"
            height="26"
            rx="5"
            fill="var(--ef-surface)"
            stroke={palette.main}
            strokeWidth="2"
          />
          <path
            d="M24 16v7M40 16v7M17 28h30"
            stroke={palette.main}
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
