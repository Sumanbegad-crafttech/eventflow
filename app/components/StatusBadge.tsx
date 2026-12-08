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

const BOOKING_TONES: Record<string, BadgeTone> = {
  PENDING: "warning",
  CONFIRMED: "success",
  CANCELLED: "critical",
};

const EVENT_TONES: Record<string, BadgeTone> = {
  NEW: "info",
  CONFIRMED: "success",
  IN_PROGRESS: "caution",
  COMPLETED: "success",
  CANCELLED: "critical",
};

const TASK_STATUS_TONES: Record<string, BadgeTone> = {
  TODO: "neutral",
  IN_PROGRESS: "info",
  COMPLETED: "success",
};

const TASK_PRIORITY_TONES: Record<string, BadgeTone> = {
  LOW: "neutral",
  MEDIUM: "caution",
  HIGH: "critical",
};

export function BookingStatusBadge({ status }: { status: string }) {
  return (
    <s-badge tone={BOOKING_TONES[status] ?? "neutral"}>
      {BOOKING_STATUS_LABELS[status] ?? status}
    </s-badge>
  );
}

export function ShopifyPaymentBadge({ status }: { status: string | null | undefined }) {
  if (!status) return <s-badge tone="neutral">Manual</s-badge>;
  const normalized = status.toUpperCase();
  const tone: BadgeTone =
    normalized === "PAID"
      ? "success"
      : normalized === "REFUNDED" || normalized === "VOIDED"
        ? "critical"
        : "caution";
  return <s-badge tone={tone}>{normalized}</s-badge>;
}

export function EventStatusBadge({ status }: { status: string }) {
  return (
    <s-badge tone={EVENT_TONES[status] ?? "neutral"}>
      {EVENT_STATUS_LABELS[status] ?? status}
    </s-badge>
  );
}

export function TaskStatusBadge({ status }: { status: string }) {
  return (
    <s-badge tone={TASK_STATUS_TONES[status] ?? "neutral"}>
      {TASK_STATUS_LABELS[status] ?? status}
    </s-badge>
  );
}

export function TaskPriorityBadge({ priority }: { priority: string }) {
  return (
    <s-badge tone={TASK_PRIORITY_TONES[priority] ?? "neutral"}>
      {TASK_PRIORITY_LABELS[priority] ?? priority}
    </s-badge>
  );
}

export function OverdueBadge() {
  return <s-badge tone="critical">Overdue</s-badge>;
}

export function VendorCategoryBadge({ category }: { category: string }) {
  return (
    <s-badge tone="info">
      {VENDOR_CATEGORY_LABELS[category] ?? category}
    </s-badge>
  );
}

export function ExpenseCategoryBadge({ category }: { category: string }) {
  return (
    <s-badge tone="neutral">
      {EXPENSE_CATEGORY_LABELS[category] ?? category}
    </s-badge>
  );
}
