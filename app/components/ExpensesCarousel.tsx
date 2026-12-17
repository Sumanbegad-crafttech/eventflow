import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import {
  computeCarouselArrowVisibility,
  computeCarouselScrollStep,
  getReducedMotionScrollBehavior,
  observeCarouselScroll,
} from "../lib/display-helpers";
import { formatMoney } from "../lib/format";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface ExpenseVendorCardItem {
  id: string;
  vendorName: string;
  categoryLabel: string;
  totalPaid: string;
}

export interface ExpenseEventCardItem {
  id: string;
  name: string;
  dateFormatted: string;
  totalExpenses: string;
}

interface ExpensesCarouselProps {
  view: "vendor" | "event";
  activeVendorId: string;
  activeEventId: string;
  resetKey: string;
  allExpensesTotal: string;
  currencyCode: string | null | undefined;
  vendorCards: ExpenseVendorCardItem[];
  eventCards: ExpenseEventCardItem[];
  buildHref: (overrides: Record<string, string>) => string;
  onViewToggleClick: () => void;
  onCardClick: () => void;
}

export function ExpensesCarousel({
  view,
  activeVendorId,
  activeEventId,
  resetKey,
  allExpensesTotal,
  currencyCode,
  vendorCards,
  eventCards,
  buildHref,
  onViewToggleClick,
  onCardClick,
}: ExpensesCarouselProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [arrowVisibility, setArrowVisibility] = useState({
    showLeft: false,
    showRight: false,
  });

  const measureArrows = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) {
      setArrowVisibility({ showLeft: false, showRight: false });
      return;
    }
    const next = computeCarouselArrowVisibility({
      scrollLeft: el.scrollLeft,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    });
    setArrowVisibility((prev) =>
      prev.showLeft === next.showLeft && prev.showRight === next.showRight ? prev : next,
    );
  }, []);

  // Reset horizontal start position ONLY on mount, view toggle, or filter navigation
  useIsomorphicLayoutEffect(() => {
    const el = scrollerRef.current;
    if (el) {
      el.scrollLeft = 0;
    }
    measureArrows();
  }, [resetKey, measureArrows]);

  // Keep arrows synchronized with scroller + inner card strip layout changes
  useIsomorphicLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    return observeCarouselScroll({
      scroller,
      content: contentRef.current,
      onMeasure: measureArrows,
      targetWindow: typeof window !== "undefined" ? window : undefined,
      targetDocument: typeof document !== "undefined" ? document : undefined,
      ResizeObserverImpl: typeof ResizeObserver !== "undefined" ? ResizeObserver : undefined,
    });
  }, [measureArrows, view, vendorCards.length, eventCards.length]);

  const scrollByDirection = (direction: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    const firstCard = el.querySelector<HTMLElement>(".ef-carousel-card");
    const step = computeCarouselScrollStep(firstCard?.offsetWidth);
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({
      left: direction * step,
      behavior: getReducedMotionScrollBehavior(prefersReducedMotion),
    });
  };

  return (
    <div className="ef-expense-carousel-section">
      <div className="ef-expense-carousel-header">
        <div className="ef-view-toggle" role="group" aria-label="View expenses by">
          <span className="ef-view-toggle-label">View by:</span>
          <Link
            to={buildHref({ view: "vendor", eventId: "" })}
            preventScrollReset
            onClick={onViewToggleClick}
            className={`ef-view-toggle-btn ${view === "vendor" ? "ef-view-toggle-btn--active" : ""}`}
            aria-current={view === "vendor" ? "page" : undefined}
          >
            Vendor
          </Link>
          <Link
            to={buildHref({ view: "event", vendorId: "" })}
            preventScrollReset
            onClick={onViewToggleClick}
            className={`ef-view-toggle-btn ${view === "event" ? "ef-view-toggle-btn--active" : ""}`}
            aria-current={view === "event" ? "page" : undefined}
          >
            Event
          </Link>
        </div>
      </div>

      <div
        className={`ef-carousel-viewport ${arrowVisibility.showLeft ? "ef-carousel-viewport--fade-left" : ""} ${arrowVisibility.showRight ? "ef-carousel-viewport--fade-right" : ""}`}
      >
        <button
          type="button"
          className={`ef-carousel-edge-btn ef-carousel-edge-btn--prev ${arrowVisibility.showLeft ? "" : "ef-carousel-edge-btn--hidden"}`}
          aria-label="Previous"
          title="Previous"
          aria-hidden={!arrowVisibility.showLeft}
          tabIndex={arrowVisibility.showLeft ? 0 : -1}
          onClick={() => scrollByDirection(-1)}
        >
          ‹
        </button>

        <div
          ref={scrollerRef}
          className="ef-carousel-track"
          role="region"
          aria-label={view === "vendor" ? "Vendor expense cards" : "Event expense cards"}
          onScroll={measureArrows}
        >
          <div ref={contentRef} className="ef-carousel-track-inner">
            {view === "vendor" ? (
              <>
                <Link
                  to={buildHref({ view: "vendor", vendorId: "", eventId: "" })}
                  preventScrollReset
                  onClick={onCardClick}
                  className={`ef-carousel-card ${!activeVendorId ? "ef-carousel-card--active" : ""}`}
                >
                  <span className="ef-carousel-card-title">All vendors</span>
                  <span className="ef-carousel-card-sub">All categories</span>
                  <span className="ef-carousel-card-amount ef-tabular">
                    {formatMoney(allExpensesTotal, currencyCode)}
                  </span>
                </Link>
                {vendorCards.map((vc) => {
                  const isActive = activeVendorId === vc.id;
                  return (
                    <Link
                      key={vc.id}
                      to={buildHref({ view: "vendor", vendorId: vc.id, eventId: "" })}
                      preventScrollReset
                      onClick={onCardClick}
                      className={`ef-carousel-card ${isActive ? "ef-carousel-card--active" : ""}`}
                    >
                      <span className="ef-carousel-card-title">{vc.vendorName}</span>
                      <span className="ef-carousel-card-sub">{vc.categoryLabel}</span>
                      <span className="ef-carousel-card-amount ef-tabular">
                        {formatMoney(vc.totalPaid, currencyCode)}
                      </span>
                    </Link>
                  );
                })}
              </>
            ) : (
              <>
                <Link
                  to={buildHref({ view: "event", eventId: "", vendorId: "" })}
                  preventScrollReset
                  onClick={onCardClick}
                  className={`ef-carousel-card ${!activeEventId ? "ef-carousel-card--active" : ""}`}
                >
                  <span className="ef-carousel-card-title">All events</span>
                  <span className="ef-carousel-card-sub">All dates</span>
                  <span className="ef-carousel-card-amount ef-tabular">
                    {formatMoney(allExpensesTotal, currencyCode)}
                  </span>
                </Link>
                {eventCards.map((ec) => {
                  const isActive = activeEventId === ec.id;
                  return (
                    <Link
                      key={ec.id}
                      to={buildHref({ view: "event", eventId: ec.id, vendorId: "" })}
                      preventScrollReset
                      onClick={onCardClick}
                      className={`ef-carousel-card ${isActive ? "ef-carousel-card--active" : ""}`}
                    >
                      <span className="ef-carousel-card-title">{ec.name}</span>
                      <span className="ef-carousel-card-sub">{ec.dateFormatted}</span>
                      <span className="ef-carousel-card-amount ef-tabular">
                        {formatMoney(ec.totalExpenses, currencyCode)}
                      </span>
                    </Link>
                  );
                })}
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          className={`ef-carousel-edge-btn ef-carousel-edge-btn--next ${arrowVisibility.showRight ? "" : "ef-carousel-edge-btn--hidden"}`}
          aria-label="Next"
          title="Next"
          aria-hidden={!arrowVisibility.showRight}
          tabIndex={arrowVisibility.showRight ? 0 : -1}
          onClick={() => scrollByDirection(1)}
        >
          ›
        </button>
      </div>
    </div>
  );
}
