import type { JSX } from "react";

type PolarisIconName = JSX.IntrinsicElements["s-icon"]["type"];

export type SummaryCardTone =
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
  icon,
  tone = "accent",
}: SummaryCardProps) {
  const body = (
    <s-stack direction="block" gap="small-200">
      <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="small-100">
        <span className="ef-kpi-label">{label}</span>
        <s-stack direction="inline" alignItems="center" gap="small-100">
          {icon ? (
            <span className={`ef-kpi-icon ef-tone-${tone}`} aria-hidden="true">
              <s-icon type={icon} />
            </span>
          ) : null}
        </s-stack>
      </s-stack>
      <div className="ef-kpi-value">{String(value)}</div>
      {subtitle || href ? (
        <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="small-100">
          <span className="ef-kpi-sub">{subtitle ?? "View details"}</span>
          {href ? <s-icon type="arrow-right" tone="neutral" /> : null}
        </s-stack>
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
