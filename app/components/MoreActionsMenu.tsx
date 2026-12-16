import type { JSX } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";

type PolarisIconName = JSX.IntrinsicElements["s-icon"]["type"];

export interface MoreActionItem {
  label: string;
  href?: string;
  target?: string;
  onClick?: () => void;
  commandFor?: string;
  command?: string;
  icon?: PolarisIconName;
  tone?: "default" | "critical";
  disabled?: boolean;
  loading?: boolean;
  lockLabel?: string;
}

interface MoreActionsMenuProps {
  items: MoreActionItem[];
  label?: string;
  variant?: "band" | "surface";
}

export function MoreActionsMenu({
  items,
  label = "More",
  variant = "surface",
}: MoreActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  if (items.length === 0) return null;

  const triggerClass =
    variant === "band" ? "ef-band-btn ef-band-btn--secondary" : "ef-filter-toggle-btn";

  return (
    <div ref={wrapRef} className="ef-more-wrap">
      <button
        type="button"
        className={triggerClass}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((prev) => !prev)}
      >
        <s-icon type="menu-horizontal" size="small" />
        <span>{label}</span>
      </button>

      <div id={menuId} role="menu" className="ef-more-menu" hidden={!open}>
        {items.map((item) => {
          const itemClass = `ef-more-item ${item.tone === "critical" ? "ef-more-item--critical" : ""}`;
          const inner = (
            <>
              <span className="ef-more-item-main">
                {item.icon ? <s-icon type={item.icon} size="small" /> : null}
                <span>{item.loading ? "Working..." : item.label}</span>
              </span>
              {item.lockLabel ? (
                <span className="ef-more-item-lock">{item.lockLabel}</span>
              ) : null}
            </>
          );

          if (item.commandFor) {
            return (
              <s-button
                key={item.label}
                variant="tertiary"
                tone={item.tone === "critical" ? "critical" : "auto"}
                commandFor={item.commandFor}
                command={(item.command ?? "--show") as never}
                disabled={Boolean(item.disabled || item.loading)}
                onClick={() => {
                  item.onClick?.();
                  setOpen(false);
                }}
              >
                {item.label}
              </s-button>
            );
          }

          if (item.href && !item.disabled) {
            if (item.target !== "_blank" && item.href.startsWith("/")) {
              return (
                <Link
                  key={item.label}
                  to={item.href}
                  role="menuitem"
                  className={itemClass}
                  onClick={() => setOpen(false)}
                >
                  {inner}
                </Link>
              );
            }
            return (
              <a
                key={item.label}
                href={item.href}
                role="menuitem"
                className={itemClass}
                target={item.target}
                rel={item.target === "_blank" ? "noopener noreferrer" : undefined}
                onClick={() => setOpen(false)}
              >
                {inner}
              </a>
            );
          }

          return (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={itemClass}
              disabled={Boolean(item.disabled || item.loading)}
              onClick={() => {
                item.onClick?.();
                setOpen(false);
              }}
            >
              {inner}
            </button>
          );
        })}
      </div>
    </div>
  );
}
