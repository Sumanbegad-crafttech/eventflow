import type { JSX } from "react";
import {
  BOOKING_STATUS_LABELS,
  EVENT_STATUS_LABELS,
  EXPENSE_CATEGORY_LABELS,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  VENDOR_CATEGORY_LABELS,
} from "../lib/format";

type BadgeTone =
  | "auto"
  | "neutral"
  | "info"
  | "success"
  | "caution"
  | "warning"
  | "critical";

type PolarisIconName = JSX.IntrinsicElements["s-icon"]["type"];

const BOOKING_TONES: Record<string, BadgeTone> = {
  PENDING: "warning",
  CONFIRMED: "success",
  CANCELLED: "neutral",
};

const BOOKING_ICONS: Record<string, PolarisIconName> = {
  PENDING: "clock",
  CONFIRMED: "check-circle",
  CANCELLED: "x-circle",
};

const EVENT_TONES: Record<string, BadgeTone> = {
  NEW: "neutral",
  CONFIRMED: "success",
  IN_PROGRESS: "info",
  COMPLETED: "success",
  CANCELLED: "neutral",
};

const EVENT_ICONS: Record<string, PolarisIconName> = {
  NEW: "star",
  CONFIRMED: "check-circle",
  IN_PROGRESS: "in-progress",
  COMPLETED: "check-circle-filled",
  CANCELLED: "x-circle",
};

const TASK_STATUS_TONES: Record<string, BadgeTone> = {
  TODO: "neutral",
  IN_PROGRESS: "info",
  COMPLETED: "success",
};

const TASK_STATUS_ICONS: Record<string, PolarisIconName> = {
  TODO: "circle",
  IN_PROGRESS: "in-progress",
  COMPLETED: "check-circle-filled",
};

const TASK_PRIORITY_TONES: Record<string, BadgeTone> = {
  LOW: "neutral",
  MEDIUM: "warning",
  HIGH: "critical",
};

const TASK_PRIORITY_ICONS: Record<string, PolarisIconName> = {
  LOW: "minus-circle",
  MEDIUM: "clock",
  HIGH: "alert-circle",
};

const EXPENSE_TONES: Record<string, BadgeTone> = {
  DECORATION: "neutral",
  CATERING: "neutral",
  PHOTOGRAPHY: "neutral",
  TRANSPORTATION: "neutral",
  VENUE: "neutral",
  OTHER: "neutral",
};

const EXPENSE_ICONS: Record<string, PolarisIconName> = {
  DECORATION: "flower",
  CATERING: "food",
  PHOTOGRAPHY: "camera",
  TRANSPORTATION: "delivery",
  VENUE: "store",
  OTHER: "receipt-rupee",
};

export function BookingStatusBadge({ status }: { status: string }) {
  return (
    <s-badge
      tone={BOOKING_TONES[status] ?? "neutral"}
      icon={BOOKING_ICONS[status] ?? "info"}
    >
      {BOOKING_STATUS_LABELS[status] ?? status}
    </s-badge>
  );
}

export function ShopifyPaymentBadge({
  status,
  amount,
}: {
  status: string | null | undefined;
  amount?: string | number | null;
}) {
  if (!status) {
    return (
      <s-badge tone="neutral" icon="note">
        Manual
      </s-badge>
    );
  }
  const normalized = status.toUpperCase();
  const numericAmount =
    amount === undefined || amount === null || amount === ""
      ? null
      : Number(amount);
  const isZeroPaid =
    normalized === "PAID" &&
    numericAmount !== null &&
    Number.isFinite(numericAmount) &&
    numericAmount === 0;
  if (isZeroPaid) {
    return (
      <s-badge tone="neutral" icon="info">
        No amount set
      </s-badge>
    );
  }
  const tone: BadgeTone =
    normalized === "PAID"
      ? "success"
      : normalized === "REFUNDED" || normalized === "VOIDED"
        ? "critical"
        : "warning";
  const icon: PolarisIconName =
    normalized === "PAID"
      ? "check-circle"
      : normalized === "REFUNDED" || normalized === "VOIDED"
        ? "x-circle"
        : "clock";
  return (
    <s-badge tone={tone} icon={icon}>
      {normalized}
    </s-badge>
  );
}

export function EventStatusBadge({ status }: { status: string }) {
  return (
    <s-badge
      tone={EVENT_TONES[status] ?? "neutral"}
      icon={EVENT_ICONS[status] ?? "calendar"}
      color={status === "COMPLETED" ? "strong" : "base"}
    >
      {EVENT_STATUS_LABELS[status] ?? status}
    </s-badge>
  );
}

export function EventStatusIconOnly({ status }: { status: string }) {
  const label = EVENT_STATUS_LABELS[status] ?? status;
  const icon = EVENT_ICONS[status] ?? "calendar";
  const tone = EVENT_TONES[status] ?? "neutral";
  return (
    <span
      className={`ef-status-icon-only ef-status-icon-only--${tone}`}
      role="img"
      aria-label={label}
      title={label}
    >
      <s-icon type={icon} tone={tone} size="small" />
    </span>
  );
}

export function TaskStatusBadge({ status }: { status: string }) {
  return (
    <s-badge
      tone={TASK_STATUS_TONES[status] ?? "neutral"}
      icon={TASK_STATUS_ICONS[status] ?? "clipboard-checklist"}
      color={status === "COMPLETED" ? "strong" : "base"}
    >
      {TASK_STATUS_LABELS[status] ?? status}
    </s-badge>
  );
}

export function TaskPriorityBadge({ priority }: { priority: string }) {
  return (
    <s-badge
      tone={TASK_PRIORITY_TONES[priority] ?? "neutral"}
      icon={TASK_PRIORITY_ICONS[priority] ?? "info"}
    >
      {TASK_PRIORITY_LABELS[priority] ?? priority}
    </s-badge>
  );
}

export function OverdueBadge() {
  return (
    <s-badge tone="critical" icon="alert-triangle" color="strong">
      Overdue
    </s-badge>
  );
}

export function AvailabilityBadge({ isBooked }: { isBooked: boolean }) {
  return isBooked ? (
    <s-badge tone="warning" icon="calendar-time">
      Booked
    </s-badge>
  ) : (
    <s-badge tone="success" icon="check-circle">
      Free
    </s-badge>
  );
}

export function VendorCategoryBadge({ category }: { category: string }) {
  return (
    <s-badge tone="neutral" icon="team">
      {VENDOR_CATEGORY_LABELS[category] ?? category}
    </s-badge>
  );
}

export function ExpenseCategoryBadge({ category }: { category: string }) {
  return (
    <s-badge
      tone={EXPENSE_TONES[category] ?? "neutral"}
      icon={EXPENSE_ICONS[category] ?? "receipt-rupee"}
    >
      {EXPENSE_CATEGORY_LABELS[category] ?? category}
    </s-badge>
  );
}
