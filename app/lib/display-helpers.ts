import { getShopTodayStartUtc } from "./format";

export type AvatarTone =
  | "accent"
  | "warm"
  | "success"
  | "info"
  | "neutral";

const AVATAR_TONES: AvatarTone[] = ["accent", "warm", "success", "info", "neutral"];

export function getGreeting(ianaTimezone: string | null | undefined, now = new Date()): string {
  const tz = ianaTimezone || "UTC";
  let hour = now.getUTCHours();
  try {
    const formatted = new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      hour12: false,
      timeZone: tz,
    }).format(now);
    const parsed = Number.parseInt(formatted, 10);
    if (!Number.isNaN(parsed)) {
      hour = parsed % 24;
    }
  } catch {
    hour = now.getUTCHours();
  }

  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export function getInitials(name: string | null | undefined): string {
  const cleaned = (name ?? "").trim();
  if (!cleaned) return "?";
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0] ?? ""}${parts[parts.length - 1][0] ?? ""}`.toUpperCase();
}

export function getAvatarTone(name: string | null | undefined): AvatarTone {
  const str = (name ?? "").trim();
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) | 0;
  }
  const index = Math.abs(hash) % AVATAR_TONES.length;
  return AVATAR_TONES[index];
}

export function getDateBadgeParts(
  value: string | Date | null | undefined,
  ianaTimezone: string | null | undefined,
): { month: string; day: string; year: string } | null {
  if (!value) return null;
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return null;
  const tz = ianaTimezone || "UTC";
  try {
    const month = new Intl.DateTimeFormat("en-US", {
      month: "short",
      timeZone: tz,
    })
      .format(date)
      .toUpperCase();
    const day = new Intl.DateTimeFormat("en-US", {
      day: "numeric",
      timeZone: tz,
    }).format(date);
    const year = new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      timeZone: tz,
    }).format(date);
    return { month, day, year };
  } catch {
    return {
      month: date.toISOString().slice(5, 7),
      day: date.toISOString().slice(8, 10),
      year: date.toISOString().slice(0, 4),
    };
  }
}

function getDateCalendarStartUtc(
  value: Date | string,
  ianaTimezone: string | null | undefined,
): Date | null {
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return null;
  return getShopTodayStartUtc(ianaTimezone, date);
}

export function getDaysUntilLabel(
  eventDate: string | Date,
  status: string,
  ianaTimezone: string | null | undefined,
  now = new Date(),
): string | null {
  if (status === "CANCELLED" || status === "COMPLETED") return null;
  const todayStart = getShopTodayStartUtc(ianaTimezone, now);
  const eventStart = getDateCalendarStartUtc(eventDate, ianaTimezone);
  if (!eventStart) return null;

  const diffDays = Math.round(
    (eventStart.getTime() - todayStart.getTime()) / (24 * 60 * 60 * 1000),
  );
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Tomorrow";
  if (diffDays > 1) return `${diffDays} days to go`;
  if (diffDays === -1) return "Yesterday";
  return `${Math.abs(diffDays)} days ago`;
}

export function getRelativeDueLabel(
  dueDate: string | Date | null | undefined,
  status: string,
  ianaTimezone: string | null | undefined,
  now = new Date(),
): string | null {
  if (status === "COMPLETED" || !dueDate) return null;
  const todayStart = getShopTodayStartUtc(ianaTimezone, now);
  const dueStart = getDateCalendarStartUtc(dueDate, ianaTimezone);
  if (!dueStart) return null;

  const diffDays = Math.round(
    (dueStart.getTime() - todayStart.getTime()) / (24 * 60 * 60 * 1000),
  );
  if (diffDays < -1) return `${Math.abs(diffDays)} days overdue`;
  if (diffDays === -1) return "1 day overdue";
  if (diffDays === 0) return "Due today";
  if (diffDays === 1) return "Due tomorrow";
  return `Due in ${diffDays} days`;
}

export function computeVendorExpensePrefillAmount(
  agreedCharge: string,
  paidSoFar: string,
  pendingAmount: string | null,
): string {
  const agreedNum = Number(agreedCharge);
  const paidNum = Number(paidSoFar);
  if (!Number.isFinite(paidNum) || paidNum <= 0) {
    return Number.isFinite(agreedNum) && agreedNum > 0 ? agreedCharge : "";
  }
  if (pendingAmount !== null) {
    const pendingNum = Number(pendingAmount);
    return Number.isFinite(pendingNum) && pendingNum > 0 ? pendingAmount : "";
  }
  const remainingCents = Math.round((agreedNum - paidNum) * 100);
  if (!Number.isFinite(remainingCents) || remainingCents <= 0) {
    return "";
  }
  return (remainingCents / 100).toFixed(2);
}

export interface DashboardTaskOverride<T> {
  task: T;
  status: string;
}

/**
 * Merges revalidated pending tasks from the server loader with client-side
 * completed/undone overrides so newly ticked tasks stay visible (strikethrough
 * + Completed badge) at the bottom of the Dashboard list until page reload.
 */
export function mergeDashboardTasks<
  T extends { id: string; status: string; dueDate: string | null },
>(
  loaderTasks: T[],
  overrides: Record<string, DashboardTaskOverride<T>>,
): T[] {
  const byId = new Map<string, T>();
  for (const t of loaderTasks) {
    byId.set(t.id, t);
  }
  for (const [id, entry] of Object.entries(overrides)) {
    const base = byId.get(id) ?? entry.task;
    byId.set(id, { ...base, status: entry.status });
  }
  return Array.from(byId.values()).sort((a, b) => {
    const aCompleted = a.status === "COMPLETED" ? 1 : 0;
    const bCompleted = b.status === "COMPLETED" ? 1 : 0;
    if (aCompleted !== bCompleted) {
      return aCompleted - bCompleted;
    }
    if (aCompleted === 0) {
      if (!a.dueDate && !b.dueDate) return 0;
      if (!a.dueDate) return 1;
      if (!b.dueDate) return -1;
      return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
    }
    return 0;
  });
}

export interface CarouselArrowVisibility {
  showLeft: boolean;
  showRight: boolean;
}

/**
 * Computes left/right carousel arrow visibility from scroll geometry.
 * Starts hidden when cards fit without overflow; hides left at start
 * and hides right at the far end (with a 1px tolerance for fractional pixels).
 */
export function computeCarouselArrowVisibility({
  scrollLeft,
  scrollWidth,
  clientWidth,
  threshold = 1,
}: {
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
  threshold?: number;
}): CarouselArrowVisibility {
  const safeClientWidth = Number.isFinite(clientWidth) ? Math.max(0, clientWidth) : 0;
  const safeScrollWidth = Number.isFinite(scrollWidth) ? Math.max(0, scrollWidth) : 0;
  const maxScrollLeft = safeScrollWidth - safeClientWidth;
  if (maxScrollLeft <= threshold) {
    return { showLeft: false, showRight: false };
  }
  const clampedScrollLeft = Number.isFinite(scrollLeft)
    ? Math.min(maxScrollLeft, Math.max(0, scrollLeft))
    : 0;
  return {
    showLeft: clampedScrollLeft > threshold,
    showRight: clampedScrollLeft + safeClientWidth < safeScrollWidth - threshold,
  };
}

export interface CarouselObserverHost {
  scroller: {
    scrollLeft: number;
    scrollWidth: number;
    clientWidth: number;
    addEventListener(type: string, listener: () => void, options?: { passive?: boolean }): void;
    removeEventListener(type: string, listener: () => void): void;
  };
  content?: unknown;
  onMeasure: () => void;
  targetWindow?: {
    addEventListener(type: string, listener: () => void): void;
    removeEventListener(type: string, listener: () => void): void;
    requestAnimationFrame?(cb: () => void): number;
    cancelAnimationFrame?(id: number): void;
  };
  targetDocument?: {
    fonts?: {
      ready?: Promise<unknown>;
    };
  };
  ResizeObserverImpl?: new (cb: () => void) => {
    observe(target: unknown): void;
    disconnect(): void;
  };
}

/**
 * Binds scroll, scrollend, ResizeObserver (scroller + content), rAF, window resize/load,
 * and document.fonts.ready listeners to keep carousel arrows synced with layout.
 */
export function observeCarouselScroll({
  scroller,
  content,
  onMeasure,
  targetWindow,
  targetDocument,
  ResizeObserverImpl,
}: CarouselObserverHost): () => void {
  let disposed = false;
  const safeMeasure = () => {
    if (!disposed) {
      onMeasure();
    }
  };

  safeMeasure();

  let rafId: number | null = null;
  if (targetWindow?.requestAnimationFrame) {
    rafId = targetWindow.requestAnimationFrame(safeMeasure);
  }

  scroller.addEventListener("scroll", safeMeasure, { passive: true });
  scroller.addEventListener("scrollend", safeMeasure, { passive: true });
  targetWindow?.addEventListener("resize", safeMeasure);
  targetWindow?.addEventListener("load", safeMeasure);

  if (targetDocument?.fonts?.ready) {
    void targetDocument.fonts.ready.then(safeMeasure);
  }

  let observer: { observe(target: unknown): void; disconnect(): void } | null = null;
  if (ResizeObserverImpl) {
    observer = new ResizeObserverImpl(safeMeasure);
    observer.observe(scroller);
    if (content) {
      observer.observe(content);
    }
  }

  return () => {
    disposed = true;
    if (rafId !== null && targetWindow?.cancelAnimationFrame) {
      targetWindow.cancelAnimationFrame(rafId);
    }
    scroller.removeEventListener("scroll", safeMeasure);
    scroller.removeEventListener("scrollend", safeMeasure);
    targetWindow?.removeEventListener("resize", safeMeasure);
    targetWindow?.removeEventListener("load", safeMeasure);
    observer?.disconnect();
  };
}

/**
 * Computes smooth horizontal scroll step (~1 card width + gap) with a safe fallback.
 */
export function computeCarouselScrollStep(
  cardWidth: number | null | undefined,
  gapPx = 12,
  fallback = 222,
): number {
  if (typeof cardWidth !== "number" || !Number.isFinite(cardWidth) || cardWidth <= 0) {
    return fallback;
  }
  return Math.round(cardWidth + gapPx);
}

/**
 * Respects reduced-motion OS/browser preference for programmatic scrolling.
 */
export function getReducedMotionScrollBehavior(
  prefersReducedMotion: boolean,
): "auto" | "smooth" {
  return prefersReducedMotion ? "auto" : "smooth";
}
