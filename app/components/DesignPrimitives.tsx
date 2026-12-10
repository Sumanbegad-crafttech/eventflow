import type { JSX, ReactNode } from "react";
import { getAvatarTone, getDateBadgeParts, getInitials } from "../lib/display-helpers";

type PolarisIconName = JSX.IntrinsicElements["s-icon"]["type"];

export type TopicTone =
  | "bookings"
  | "events"
  | "vendors"
  | "tasks"
  | "expenses"
  | "profit"
  | "customer"
  | "neutral";

export function InitialsAvatar({ name }: { name: string | null | undefined }) {
  const initials = getInitials(name);
  const tone = getAvatarTone(name);
  return (
    <span className={`ef-avatar ef-tone-${tone}`} aria-hidden="true">
      {initials}
    </span>
  );
}

export function DateBlockBadge({
  value,
  ianaTimezone,
}: {
  value: string | Date | null | undefined;
  ianaTimezone: string | null | undefined;
}) {
  const parts = getDateBadgeParts(value, ianaTimezone);
  if (!parts) {
    return (
      <span className="ef-date-block" aria-label="Date not set">
        <span className="ef-date-block-month">TBD</span>
        <span className="ef-date-block-day">—</span>
      </span>
    );
  }
  return (
    <span className="ef-date-block" title={`${parts.month} ${parts.day}, ${parts.year}`}>
      <span className="ef-date-block-month">{parts.month}</span>
      <span className="ef-date-block-day">{parts.day}</span>
    </span>
  );
}

export function ProgressBar({
  value,
  max,
  label,
  valueLabel,
  tone = "accent",
}: {
  value: number;
  max: number;
  label: string;
  valueLabel?: string;
  tone?: "accent" | "success" | "warning" | "critical";
}) {
  const safeMax = max > 0 ? max : 1;
  const pct = Math.max(0, Math.min(100, Math.round((value / safeMax) * 100)));
  return (
    <div className="ef-progress-wrap">
      <div className="ef-progress-header">
        <s-text>{label}</s-text>
        <s-text color="subdued">
          <span className="ef-tabular">{valueLabel ?? `${pct}%`}</span>
        </s-text>
      </div>
      <div
        className="ef-progress-track"
        role="progressbar"
        aria-label={label}
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={`ef-progress-fill ef-progress-fill--${tone}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function SectionHeader({
  title,
  subtitle,
  icon,
  topic,
  actionHref,
  actionLabel,
  rightSlot,
}: {
  title: string;
  subtitle?: string;
  icon?: PolarisIconName;
  topic?: TopicTone;
  actionHref?: string;
  actionLabel?: string;
  rightSlot?: ReactNode;
}) {
  return (
    <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
      <s-stack direction="inline" alignItems="center" gap="small-200">
        {icon ? (
          <span
            className={`ef-section-icon ${topic ? `ef-tone-${topic}` : "ef-tone-accent"}`}
            aria-hidden="true"
          >
            <s-icon type={icon} />
          </span>
        ) : null}
        <s-stack direction="block" gap="small-100">
          <s-heading>{title}</s-heading>
          {subtitle ? <s-text color="subdued">{subtitle}</s-text> : null}
        </s-stack>
      </s-stack>
      <s-stack direction="inline" alignItems="center" gap="small-200">
        {rightSlot}
        {actionHref && actionLabel ? <s-link href={actionHref}>{actionLabel}</s-link> : null}
      </s-stack>
    </s-stack>
  );
}

export function AttentionChip({
  href,
  label,
  count,
  tone,
  icon,
}: {
  href: string;
  label: string;
  count: number;
  tone: "warning" | "critical" | "accent" | "success";
  icon: PolarisIconName;
}) {
  return (
    <div className="ef-chip-link-wrap">
      <s-clickable
        href={href}
        accessibilityLabel={`${label}: ${count}`}
        borderWidth="base"
        borderRadius="base"
        background="base"
        paddingBlock="small-100"
        paddingInline="small-200"
      >
        <span className="ef-chip-inner">
          <s-icon type={icon} tone={tone === "accent" ? "info" : tone} />
          <span>{label}</span>
          <span className={`ef-chip-count ef-tone-${tone}`}>{count}</span>
        </span>
      </s-clickable>
    </div>
  );
}

export function SkeletonCard({ lines = 3 }: { lines?: number }) {
  return (
    <div className="ef-kpi-card" style={{ padding: "16px" }} aria-hidden="true">
      <s-stack direction="block" gap="small-200">
        {Array.from({ length: lines }).map((_, idx) => (
          <div
            key={idx}
            className="ef-skeleton"
            style={{ width: idx === 0 ? "45%" : idx === lines - 1 ? "70%" : "95%" }}
          />
        ))}
      </s-stack>
    </div>
  );
}
