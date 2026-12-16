import type { JSX, ReactNode } from "react";
import { Link } from "react-router";
import { MoreActionsMenu, type MoreActionItem } from "./MoreActionsMenu";

type PolarisIconName = JSX.IntrinsicElements["s-icon"]["type"];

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
  subtitle?: ReactNode;
  eyebrow?: string;
  badges?: ReactNode;
  meta?: ReactNode;
  primaryAction?: HeaderBandAction;
  secondaryActions?: HeaderBandAction[];
  moreActions?: MoreActionItem[];
  moreLabel?: string;
  extraActions?: ReactNode;
  children?: ReactNode;
}

function BandActionButton({ action }: { action: HeaderBandAction }) {
  const variantClass =
    action.variant === "secondary" ? "ef-band-btn--secondary" : "ef-band-btn--primary";

  const content = (
    <>
      {action.icon ? <s-icon type={action.icon} size="small" /> : null}
      <span>{action.loading ? "Working..." : action.label}</span>
    </>
  );

  if (action.href && !action.disabled) {
    if (action.target !== "_blank" && action.href.startsWith("/")) {
      return (
        <Link to={action.href} className={`ef-band-btn ${variantClass}`}>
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
  moreActions = [],
  moreLabel = "More",
  extraActions,
  children,
}: PageHeaderBandProps) {
  const hasActions = Boolean(
    primaryAction || secondaryActions.length > 0 || moreActions.length > 0 || extraActions,
  );

  return (
    <header className="ef-header-band">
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
            {moreActions.length > 0 ? (
              <MoreActionsMenu items={moreActions} label={moreLabel} variant="band" />
            ) : null}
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
