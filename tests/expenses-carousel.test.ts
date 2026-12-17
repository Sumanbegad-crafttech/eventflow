import React from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { ExpensesCarousel } from "../app/components/ExpensesCarousel";
import {
  computeCarouselArrowVisibility,
  observeCarouselScroll,
} from "../app/lib/display-helpers";

class MockDomNode extends EventTarget {
  scrollLeft = 0;
  scrollWidth = 0;
  clientWidth = 0;
}

describe("ExpensesCarousel DOM & Scroll Observer", () => {
  it("tracks initial right-only arrow, shows left on scroll, and hides right at far end", async () => {
    const scroller = new MockDomNode();
    const content = {};
    const targetWindow = new EventTarget() as EventTarget & {
      requestAnimationFrame: (cb: () => void) => number;
      cancelAnimationFrame: (id: number) => void;
    };
    const pendingRafs = new Map<number, () => void>();
    let rafCounter = 0;
    targetWindow.requestAnimationFrame = (cb) => {
      const id = ++rafCounter;
      pendingRafs.set(id, cb);
      return id;
    };
    targetWindow.cancelAnimationFrame = (id) => {
      pendingRafs.delete(id);
    };

    let resolveFonts!: () => void;
    const fontsReady = new Promise<void>((resolve) => {
      resolveFonts = resolve;
    });

    const observedTargets: unknown[] = [];
    const resizeCallbacks: Array<() => void> = [];
    let disconnected = false;
    class MockResizeObserver {
      constructor(cb: () => void) {
        resizeCallbacks.push(cb);
      }
      observe(target: unknown) {
        observedTargets.push(target);
      }
      disconnect() {
        disconnected = true;
      }
    }

    // Start before layout metrics settle (clientWidth=400, scrollWidth=400)
    scroller.scrollLeft = 0;
    scroller.clientWidth = 400;
    scroller.scrollWidth = 400;

    let state = { showLeft: false, showRight: false };
    const measure = () => {
      state = computeCarouselArrowVisibility({
        scrollLeft: scroller.scrollLeft,
        scrollWidth: scroller.scrollWidth,
        clientWidth: scroller.clientWidth,
      });
    };

    const cleanup = observeCarouselScroll({
      scroller,
      content,
      onMeasure: measure,
      targetWindow,
      targetDocument: { fonts: { ready: fontsReady } },
      ResizeObserverImpl: MockResizeObserver,
    });

    // Observes both scroller and inner card strip
    expect(observedTargets).toEqual([scroller, content]);
    expect(state).toEqual({ showLeft: false, showRight: false });

    // Layout settles -> rAF / ResizeObserver fires: initial right-only
    scroller.scrollWidth = 960;
    for (const cb of pendingRafs.values()) cb();
    expect(state).toEqual({ showLeft: false, showRight: true });

    // User scrolls right -> left arrow appears alongside right arrow
    scroller.scrollLeft = 220;
    scroller.dispatchEvent(new Event("scroll"));
    expect(state).toEqual({ showLeft: true, showRight: true });

    // User scrolls to far right end (within 1px fractional pixel tolerance) -> right hides
    scroller.scrollLeft = 559.4;
    scroller.dispatchEvent(new Event("scroll"));
    expect(state).toEqual({ showLeft: true, showRight: false });

    // Scroll back to start -> left hides again, right appears
    scroller.scrollLeft = 0.5;
    scroller.dispatchEvent(new Event("scroll"));
    expect(state).toEqual({ showLeft: false, showRight: true });

    // ResizeObserver updates when content shrinks below viewport
    scroller.scrollLeft = 0;
    scroller.scrollWidth = 380;
    for (const cb of resizeCallbacks) cb();
    expect(state).toEqual({ showLeft: false, showRight: false });

    // Fonts ready triggers re-measure cleanly while mounted
    scroller.scrollWidth = 900;
    resolveFonts();
    await Promise.resolve();
    expect(state).toEqual({ showLeft: false, showRight: true });

    // Cleanup disconnects observer & listeners
    cleanup();
    expect(disconnected).toBe(true);
    scroller.scrollLeft = 200;
    scroller.dispatchEvent(new Event("scroll"));
    expect(state).toEqual({ showLeft: false, showRight: true });
  });

  it("always renders both Previous and Next buttons in DOM with hidden class on SSR", () => {
    const html = renderToString(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(ExpensesCarousel, {
          view: "vendor",
          activeVendorId: "",
          activeEventId: "",
          resetKey: "vendor||||||0",
          allExpensesTotal: "15000.00",
          currencyCode: "INR",
          vendorCards: [
            { id: "v1", vendorName: "Raj Florals", categoryLabel: "Florist", totalPaid: "8000.00" },
            { id: "v2", vendorName: "Beats DJ", categoryLabel: "DJ", totalPaid: "7000.00" },
          ],
          eventCards: [],
          buildHref: (overrides) => `/app/expenses?${new URLSearchParams(overrides).toString()}`,
          onViewToggleClick: () => {},
          onCardClick: () => {},
        }),
      ),
    );

    expect(html).toContain('aria-label="Previous"');
    expect(html).toContain('aria-label="Next"');
    expect(html).toContain("ef-carousel-edge-btn--hidden");
    expect(html).toContain("ef-carousel-track-inner");
  });
});
