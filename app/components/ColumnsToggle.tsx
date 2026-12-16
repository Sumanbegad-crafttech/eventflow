import { useEffect, useId, useRef, useState } from "react";

export interface OptionalColumnDef {
  key: string;
  label: string;
}

interface ColumnsToggleProps {
  columns: OptionalColumnDef[];
  visibleKeys: ReadonlySet<string>;
  onToggle: (key: string) => void;
  onReset?: () => void;
}

export function ColumnsToggle({
  columns,
  visibleKeys,
  onToggle,
  onReset,
}: ColumnsToggleProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();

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

  if (columns.length === 0) return null;

  return (
    <div ref={wrapRef} className="ef-more-wrap">
      <button
        type="button"
        className="ef-filter-toggle-btn"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((prev) => !prev)}
      >
        <s-icon type="columns-3" size="small" />
        <span>Columns</span>
        {visibleKeys.size > 0 ? (
          <span className="ef-filter-count-badge">+{visibleKeys.size}</span>
        ) : null}
      </button>

      <div id={panelId} className="ef-more-menu ef-columns-menu" hidden={!open}>
        <div className="ef-columns-menu-head">
          <span>Extra columns</span>
          {visibleKeys.size > 0 && onReset ? (
            <button
              type="button"
              className="ef-columns-reset-btn"
              onClick={onReset}
            >
              Reset
            </button>
          ) : null}
        </div>
        {columns.map((col) => {
          const checked = visibleKeys.has(col.key);
          return (
            <label key={col.key} className="ef-columns-option">
              <input
                type="checkbox"
                checked={checked}
                onChange={() => onToggle(col.key)}
              />
              <span>{col.label}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
