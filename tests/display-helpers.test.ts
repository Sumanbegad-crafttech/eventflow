import { describe, expect, it } from "vitest";
import {
  computeCarouselArrowVisibility,
  computeCarouselScrollStep,
  getAvatarTone,
  getDateBadgeParts,
  getDaysUntilLabel,
  getGreeting,
  getInitials,
  getReducedMotionScrollBehavior,
  getRelativeDueLabel,
} from "../app/lib/display-helpers";

describe("Phase 7 Display Helpers", () => {
  it("computes timezone-aware greetings", () => {
    // 03:30 UTC -> 09:00 IST
    expect(getGreeting("Asia/Kolkata", new Date("2026-12-10T03:30:00.000Z"))).toBe(
      "Good morning",
    );
    // 08:30 UTC -> 14:00 IST
    expect(getGreeting("Asia/Kolkata", new Date("2026-12-10T08:30:00.000Z"))).toBe(
      "Good afternoon",
    );
    // 14:00 UTC -> 19:30 IST
    expect(getGreeting("Asia/Kolkata", new Date("2026-12-10T14:00:00.000Z"))).toBe(
      "Good evening",
    );
  });

  it("extracts initials and deterministic avatar tones", () => {
    expect(getInitials("Priya Sharma")).toBe("PS");
    expect(getInitials("sumo")).toBe("SU");
    expect(getInitials("   ")).toBe("?");
    expect(getAvatarTone("Priya Sharma")).toBe(getAvatarTone("Priya Sharma"));
  });

  it("formats calendar date badge parts and countdown / relative due labels", () => {
    expect(
      getDateBadgeParts("2026-12-17T00:00:00.000Z", "Asia/Kolkata"),
    ).toEqual({ month: "Dec, 26", day: "17", year: "2026" });
    expect(getDateBadgeParts(null, "Asia/Kolkata")).toBeNull();

    const now = new Date("2026-12-10T06:00:00.000Z"); // 11:30 IST on Dec 10
    expect(
      getDaysUntilLabel("2026-12-10T00:00:00.000Z", "CONFIRMED", "Asia/Kolkata", now),
    ).toBe("Today");
    expect(
      getDaysUntilLabel("2026-12-11T00:00:00.000Z", "NEW", "Asia/Kolkata", now),
    ).toBe("Tomorrow");
    expect(
      getDaysUntilLabel("2026-12-17T00:00:00.000Z", "CONFIRMED", "Asia/Kolkata", now),
    ).toBe("7 days to go");
    expect(
      getDaysUntilLabel("2026-12-17T00:00:00.000Z", "CANCELLED", "Asia/Kolkata", now),
    ).toBeNull();

    expect(
      getRelativeDueLabel("2026-12-08T00:00:00.000Z", "TODO", "Asia/Kolkata", now),
    ).toBe("2 days overdue");
    expect(
      getRelativeDueLabel("2026-12-11T00:00:00.000Z", "IN_PROGRESS", "Asia/Kolkata", now),
    ).toBe("Due tomorrow");
    expect(
      getRelativeDueLabel("2026-12-08T00:00:00.000Z", "COMPLETED", "Asia/Kolkata", now),
    ).toBeNull();
  });

  it("computes carousel arrow visibility, scroll step, and reduced-motion behavior", () => {
    // At start (scrollLeft = 0) with overflowing cards: only right arrow visible
    expect(
      computeCarouselArrowVisibility({ scrollLeft: 0, scrollWidth: 900, clientWidth: 400 }),
    ).toEqual({ showLeft: false, showRight: true });

    // In the middle: both arrows visible
    expect(
      computeCarouselArrowVisibility({ scrollLeft: 200, scrollWidth: 900, clientWidth: 400 }),
    ).toEqual({ showLeft: true, showRight: true });

    // At far right end (and within 1px tolerance): only left arrow visible
    expect(
      computeCarouselArrowVisibility({ scrollLeft: 500, scrollWidth: 900, clientWidth: 400 }),
    ).toEqual({ showLeft: true, showRight: false });
    expect(
      computeCarouselArrowVisibility({ scrollLeft: 499.2, scrollWidth: 900, clientWidth: 400 }),
    ).toEqual({ showLeft: true, showRight: false });

    // Cards fit inside viewport: neither arrow visible
    expect(
      computeCarouselArrowVisibility({ scrollLeft: 0, scrollWidth: 400, clientWidth: 400 }),
    ).toEqual({ showLeft: false, showRight: false });
    expect(
      computeCarouselArrowVisibility({ scrollLeft: 0, scrollWidth: 401, clientWidth: 400 }),
    ).toEqual({ showLeft: false, showRight: false });

    // Scroll step & reduced-motion preference
    expect(computeCarouselScrollStep(210)).toBe(222);
    expect(computeCarouselScrollStep(null)).toBe(222);
    expect(getReducedMotionScrollBehavior(false)).toBe("smooth");
    expect(getReducedMotionScrollBehavior(true)).toBe("auto");
  });
});
