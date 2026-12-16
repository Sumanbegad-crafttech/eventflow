import type { ReactNode } from "react";
import { useId, useState } from "react";

interface CollapsibleSectionProps {
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  rightSlot?: ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onToggle?: (nextOpen: boolean) => void;
  variant?: "card" | "inline";
  children: ReactNode;
}

export function CollapsibleSection({
  title,
  subtitle,
  badge,
  rightSlot,
  defaultOpen = false,
  open: controlledOpen,
  onToggle,
  variant = "card",
  children,
}: CollapsibleSectionProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const bodyId = useId();
  const isOpen = controlledOpen !== undefined ? controlledOpen : uncontrolledOpen;

  const handleToggle = () => {
    const next = !isOpen;
    if (controlledOpen === undefined) {
      setUncontrolledOpen(next);
    }
    onToggle?.(next);
  };

  const content = (
    <>
      <div className="ef-collapsible-header">
        <button
          type="button"
          className="ef-collapsible-trigger"
          aria-expanded={isOpen}
          aria-controls={bodyId}
          onClick={handleToggle}
        >
          <span className="ef-collapsible-title-wrap">
            <span className="ef-section-bar">
              <span className="ef-section-title">{title}</span>
              {subtitle ? <span className="ef-section-subtitle">{subtitle}</span> : null}
            </span>
            {badge}
          </span>
          <span className="ef-collapsible-chevron" aria-hidden="true">
            <s-icon type={isOpen ? "chevron-up" : "chevron-down"} size="small" />
            <span>{isOpen ? "Hide" : "Show"}</span>
          </span>
        </button>
        {rightSlot ? <div className="ef-collapsible-right">{rightSlot}</div> : null}
      </div>

      <div id={bodyId} className="ef-collapsible-body" hidden={!isOpen}>
        {children}
      </div>
    </>
  );

  if (variant === "inline") {
    return <div className="ef-collapsible-inline">{content}</div>;
  }

  return <section className="ef-card ef-collapsible-card">{content}</section>;
}
