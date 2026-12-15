import type { JSX, ReactNode } from "react";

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
  subtitle?: string;
  eyebrow?: string;
  badges?: ReactNode;
  meta?: ReactNode;
  primaryAction?: HeaderBandAction;
  secondaryActions?: HeaderBandAction[];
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

export interface MoreMenuItem {
  label: string;
  href?: string;
  onClick?: () => void;
  commandForModalId?: string;
  tone?: "default" | "danger";
  disabled?: boolean;
}

export function MoreActionsMenu({
  label = "More",
  items,
  insideBand = true,
}: {
  label?: string;
  items: MoreMenuItem[];
  insideBand?: boolean;
}) {
  if (items.length === 0) return null;
  const triggerClass = insideBand ? "ef-band-btn ef-band-btn--secondary" : "ef-filter-toggle-btn";
  return (
    <details className="ef-more-details">
      <summary className={triggerClass} aria-haspopup="menu">
        <span>{label}</span>
        <s-icon type="chevron-down" size="small" />
      </summary>
      <div className="ef-more-popover" role="menu">
        {items.map((item) => {
          const itemClass =
            item.tone === "danger" ? "ef-more-item ef-more-item--danger" : "ef-more-item";
          if (item.commandForModalId) {
            return (
              <s-button
                key={item.label}
                variant="tertiary"
                tone={item.tone === "danger" ? "critical" : "auto"}
                commandFor={item.commandForModalId}
                command="--show"
              >
                {item.label}
              </s-button>
            );
          }
          if (item.href && !item.disabled) {
            return (
              <a key={item.label} href={item.href} className={itemClass} role="menuitem">
                {item.label}
              </a>
            );
          }
          return (
            <button
              key={item.label}
              type="button"
              className={itemClass}
              role="menuitem"
              disabled={item.disabled}
              onClick={item.onClick}
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </details>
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
  children,
}: PageHeaderBandProps) {
  const hasActions = Boolean(primaryAction || secondaryActions.length > 0 || extraActions);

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
