type EmptyStateTone = "accent" | "info" | "success" | "warning" | "critical";

interface EmptyStateCardProps {
  heading: string;
  subheading: string;
  actionLabel?: string;
  actionHref?: string;
  onAction?: () => void;
  tone?: EmptyStateTone;
}

const TONE_VARS: Record<EmptyStateTone, { main: string; soft: string }> = {
  accent: { main: "var(--ef-accent)", soft: "var(--ef-accent-soft)" },
  info: { main: "var(--ef-accent)", soft: "var(--ef-accent-soft)" },
  success: { main: "var(--ef-success)", soft: "var(--ef-success-soft)" },
  warning: { main: "var(--ef-warning)", soft: "var(--ef-warning-soft)" },
  critical: { main: "var(--ef-critical)", soft: "var(--ef-critical-soft)" },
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
    <div className="ef-empty-card">
      <s-stack direction="block" gap="small-200" alignItems="center">
        <svg
          width="56"
          height="56"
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
        </svg>
        <h3 className="ef-section-title">{heading}</h3>
        <p className="ef-section-subtitle">{subheading}</p>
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
