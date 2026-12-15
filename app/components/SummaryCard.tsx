import type { JSX } from "react";

type PolarisIconName = JSX.IntrinsicElements["s-icon"]["type"];

export type SummaryCardTone =
  | "bookings"
  | "events"
  | "vendors"
  | "tasks"
  | "expenses"
  | "profit"
  | "customer"
  | "accent"
  | "warm"
  | "success"
  | "warning"
  | "info"
  | "critical"
  | "neutral";

interface SummaryCardProps {
  label: string;
  value: string | number;
  subtitle?: string;
  href?: string;
  icon?: PolarisIconName;
  tone?: SummaryCardTone;
}

export function SummaryCard({
  label,
  value,
  subtitle,
  href,
  tone = "accent",
}: SummaryCardProps) {
  const valueClass =
    tone === "critical"
      ? "ef-kpi-value ef-kpi-value--negative"
      : tone === "profit" || tone === "success"
        ? "ef-kpi-value ef-kpi-value--positive"
        : tone === "warning"
          ? "ef-kpi-value ef-kpi-value--warning"
          : "ef-kpi-value";

  const body = (
    <s-stack direction="block" gap="small-200">
      <div className="ef-kpi-header">
        <span className="ef-kpi-label">{label}</span>
        {href ? <s-icon type="arrow-right" tone="neutral" /> : null}
      </div>
      <div className={valueClass}>{String(value)}</div>
      {subtitle || href ? (
        <span className="ef-kpi-sub">{subtitle ?? "View details"}</span>
      ) : null}
    </s-stack>
  );

  if (href) {
    return (
      <div className="ef-kpi-card ef-kpi-card--interactive">
        <s-clickable
          href={href}
          accessibilityLabel={`${label}: ${value}`}
          padding="base"
          borderRadius="base"
          inlineSize="100%"
        >
          {body}
        </s-clickable>
      </div>
    );
  }

  return (
    <div className="ef-kpi-card">
      <s-box padding="base" borderRadius="base">
        {body}
      </s-box>
    </div>
  );
}
