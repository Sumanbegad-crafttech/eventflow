import type { JSX, ReactNode } from "react";
import { Link } from "react-router";

type PolarisIconName = JSX.IntrinsicElements["s-icon"]["type"];

export function HeaderBandIcon({ name }: { name: PolarisIconName }) {
  const common = {
    width: 14,
    height: 14,
    viewBox: "0 0 20 20",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.85,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className: "ef-band-icon",
    "aria-hidden": true as const,
  };

  switch (name) {
    case "arrow-left":
      return (
        <svg {...common}>
          <path d="M15.5 10H4.5" />
          <path d="M9.5 5l-5 5 5 5" />
        </svg>
      );
    case "calendar":
      return (
        <svg {...common}>
          <rect x="3" y="4.5" width="14" height="12.5" rx="2" />
          <path d="M3 8.5h14" />
          <path d="M6.5 2.5v3M13.5 2.5v3" />
        </svg>
      );
    case "location":
      return (
        <svg {...common}>
          <path d="M10 17s5.5-4.7 5.5-9a5.5 5.5 0 1 0-11 0c0 4.3 5.5 9 5.5 9Z" />
          <circle cx="10" cy="8" r="1.9" />
        </svg>
      );
    case "person":
      return (
        <svg {...common}>
          <circle cx="10" cy="6.5" r="3" />
          <path d="M4.5 16.5c.8-2.9 3-4.3 5.5-4.3s4.7 1.4 5.5 4.3" />
        </svg>
      );
    case "print":
      return (
        <svg {...common}>
          <path d="M6 7V3.5h8V7" />
          <rect x="3.5" y="7" width="13" height="6" rx="1.5" />
          <path d="M6 11.5h8v5H6z" />
        </svg>
      );
    case "edit":
      return (
        <svg {...common}>
          <path d="M13.8 3.6a1.7 1.7 0 0 1 2.4 2.4L7 15.2 3.5 16.5 4.8 13l9-9.4Z" />
        </svg>
      );
    case "plus":
      return (
        <svg {...common}>
          <path d="M10 4.2v11.6M4.2 10h11.6" />
        </svg>
      );
    case "check-circle":
      return (
        <svg {...common}>
          <circle cx="10" cy="10" r="7" />
          <path d="M7 10.2l2 2 4-4.2" />
        </svg>
      );
    case "order":
      return (
        <svg {...common}>
          <rect x="4" y="3" width="12" height="14" rx="1.8" />
          <path d="M7 7.5h6M7 10.5h6M7 13.5h4" />
        </svg>
      );
    case "list-bulleted":
      return (
        <svg {...common}>
          <path d="M7.5 5.5h9M7.5 10h9M7.5 14.5h9" />
          <circle cx="4" cy="5.5" r=".9" fill="currentColor" stroke="none" />
          <circle cx="4" cy="10" r=".9" fill="currentColor" stroke="none" />
          <circle cx="4" cy="14.5" r=".9" fill="currentColor" stroke="none" />
        </svg>
      );
    case "filter":
      return (
        <svg {...common}>
          <path d="M3.5 5h13L11.5 11v4.5l-3-1.5V11L3.5 5Z" />
        </svg>
      );
    case "refresh":
      return (
        <svg {...common}>
          <path d="M16 7.5A6.5 6.5 0 0 0 5.3 5.5L3.8 7" />
          <path d="M3.8 3.8V7H7" />
          <path d="M4 12.5A6.5 6.5 0 0 0 14.7 14.5L16.2 13" />
          <path d="M16.2 16.2V13H13" />
        </svg>
      );
    case "home":
      return (
        <svg {...common}>
          <path d="M3.5 9.5 10 4l6.5 5.5" />
          <path d="M5.5 8.5v7.5h9V8.5" />
        </svg>
      );
    default:
      return <s-icon type={name} size="small" />;
  }
}

export interface HeaderBandAction {
  label: string;
  href?: string;
  onClick?: () => void;
  variant?: "primary" | "secondary";
  icon?: PolarisIconName;
  disabled?: boolean;
  loading?: boolean;
  target?: string;
}

interface PageHeaderBandProps {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  badges?: ReactNode;
  meta?: ReactNode;
  primaryAction?: HeaderBandAction;
  secondaryActions?: HeaderBandAction[];
  extraActions?: ReactNode;
  compact?: boolean;
  children?: ReactNode;
}

function BandActionButton({ action }: { action: HeaderBandAction }) {
  const variantClass =
    action.variant === "secondary" ? "ef-band-btn--secondary" : "ef-band-btn--primary";

  const content = (
    <>
      {action.icon ? <HeaderBandIcon name={action.icon} /> : null}
      <span>{action.loading ? "Working..." : action.label}</span>
    </>
  );

  if (action.href && !action.disabled) {
    if (action.target !== "_blank" && action.href.startsWith("/")) {
      return (
        <Link to={action.href} prefetch="intent" className={`ef-band-btn ${variantClass}`}>
          {content}
        </Link>
      );
    }
    return (
      <a
        href={action.href}
        className={`ef-band-btn ${variantClass}`}
        target={action.target}
        rel={action.target === "_blank" ? "noopener noreferrer" : undefined}
      >
        {content}
      </a>
    );
  }

  return (
    <button
      type="button"
      className={`ef-band-btn ${variantClass}`}
      disabled={Boolean(action.disabled || action.loading)}
      onClick={action.onClick}
    >
      {content}
    </button>
  );
}

export function PageHeaderBand({
  title,
  subtitle,
  eyebrow,
  badges,
  meta,
  primaryAction,
  secondaryActions = [],
  extraActions,
  compact = false,
  children,
}: PageHeaderBandProps) {
  const hasActions = Boolean(primaryAction || secondaryActions.length > 0 || extraActions);

  return (
    <header className={compact ? "ef-header-band ef-header-band--compact" : "ef-header-band"}>
      <div className="ef-header-band-top">
        <div className="ef-header-band-main">
          {eyebrow ? <p className="ef-header-band-eyebrow">{eyebrow}</p> : null}
          <div className="ef-header-band-title-row">
            <h1 className="ef-header-band-title">{title}</h1>
            {badges ? <div className="ef-header-band-badges">{badges}</div> : null}
          </div>
          {subtitle ? <p className="ef-header-band-subtitle">{subtitle}</p> : null}
          {meta ? <div className="ef-header-band-meta">{meta}</div> : null}
        </div>

        {hasActions ? (
          <div className="ef-band-actions">
            {secondaryActions.map((act) => (
              <BandActionButton key={act.label} action={{ ...act, variant: "secondary" }} />
            ))}
            {extraActions}
            {primaryAction ? (
              <BandActionButton action={{ ...primaryAction, variant: primaryAction.variant ?? "primary" }} />
            ) : null}
          </div>
        ) : null}
      </div>

      {children ? <div className="ef-header-band-extra">{children}</div> : null}
    </header>
  );
}
