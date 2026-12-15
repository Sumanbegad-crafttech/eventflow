import type { Prisma, TaskPriority } from "@prisma/client";
import { getShopTodayStartUtc } from "../lib/format";

export type DefaultTaskEventCategory =
  | "wedding"
  | "birthday"
  | "corporate"
  | "anniversary"
  | "baby_shower"
  | "other";

export interface DefaultTaskTemplate {
  title: string;
  description: string;
  daysBeforeEvent: number;
  priority: TaskPriority;
}

export const DEFAULT_TASK_TEMPLATES: Record<
  DefaultTaskEventCategory,
  DefaultTaskTemplate[]
> = {
  wedding: [
    {
      title: "Confirm venue booking & floor plan",
      description: "Verify hall access hours, power backup, and seating layout.",
      daysBeforeEvent: 60,
      priority: "HIGH",
    },
    {
      title: "Lock photography & videography team",
      description: "Share ceremony schedule and must-capture family shot list.",
      daysBeforeEvent: 45,
      priority: "HIGH",
    },
    {
      title: "Finalize catering menu & guest tasting",
      description: "Confirm veg/non-veg counters, dessert stalls, and buffet timings.",
      daysBeforeEvent: 30,
      priority: "HIGH",
    },
    {
      title: "Approve stage & mandap decor theme",
      description: "Lock floral colors, lighting mood, and entrance signage.",
      daysBeforeEvent: 21,
      priority: "MEDIUM",
    },
    {
      title: "Confirm DJ, sound & entertainment lineup",
      description: "Verify mic setup, Baraat music, and sangeet playlist.",
      daysBeforeEvent: 14,
      priority: "MEDIUM",
    },
    {
      title: "Confirm guest count & VIP hospitality",
      description: "Lock final plate count and VIP family coordinator contacts.",
      daysBeforeEvent: 7,
      priority: "HIGH",
    },
    {
      title: "Share run-sheet with all assigned vendors",
      description: "Send arrival times, gate pass info, and load-in slots.",
      daysBeforeEvent: 3,
      priority: "HIGH",
    },
    {
      title: "Final venue walkthrough & setup check",
      description: "Inspect stage rigging, lighting test, and welcome desk readiness.",
      daysBeforeEvent: 1,
      priority: "HIGH",
    },
    {
      title: "Event-day vendor coordination & handover",
      description: "Verify all vendor check-ins and timely ceremony execution.",
      daysBeforeEvent: 0,
      priority: "HIGH",
    },
  ],
  birthday: [
    {
      title: "Confirm venue & party timings",
      description: "Lock venue reservation, table setup, and cleanup window.",
      daysBeforeEvent: 21,
      priority: "HIGH",
    },
    {
      title: "Order custom birthday cake & desserts",
      description: "Confirm cake flavor, weight, message, and delivery slot.",
      daysBeforeEvent: 14,
      priority: "HIGH",
    },
    {
      title: "Finalize balloon & backdrop decor theme",
      description: "Confirm backdrop banner, color palette, and table props.",
      daysBeforeEvent: 10,
      priority: "MEDIUM",
    },
    {
      title: "Confirm catering snacks & beverages",
      description: "Lock kids menu, live counters, and beverage service.",
      daysBeforeEvent: 7,
      priority: "HIGH",
    },
    {
      title: "Book photographer / candid coverage",
      description: "Confirm arrival time before cake cutting and key family photos.",
      daysBeforeEvent: 5,
      priority: "MEDIUM",
    },
    {
      title: "Arrange games, host or music playlist",
      description: "Confirm sound speaker check and activity props.",
      daysBeforeEvent: 3,
      priority: "LOW",
    },
    {
      title: "Pack return favors & welcome signage",
      description: "Count gift bags by final RSVP guest count.",
      daysBeforeEvent: 1,
      priority: "MEDIUM",
    },
    {
      title: "Party setup check & cake table readiness",
      description: "Verify backdrop, cake arrival, and guest reception on event day.",
      daysBeforeEvent: 0,
      priority: "HIGH",
    },
  ],
  corporate: [
    {
      title: "Confirm venue contract & seating layout",
      description: "Lock conference, theater, or banquet layout and VIP holding room.",
      daysBeforeEvent: 30,
      priority: "HIGH",
    },
    {
      title: "Finalize AV, projector & stage branding",
      description: "Verify LED backdrop dimensions, wireless mics, and clicker.",
      daysBeforeEvent: 21,
      priority: "HIGH",
    },
    {
      title: "Lock catering breaks & lunch/dinner menu",
      description: "Confirm tea/coffee stations, dietary meals, and service schedule.",
      daysBeforeEvent: 14,
      priority: "HIGH",
    },
    {
      title: "Confirm event photography & highlight reel",
      description: "Brief photographer on keynote speakers, awards, and group shot.",
      daysBeforeEvent: 10,
      priority: "MEDIUM",
    },
    {
      title: "Approve registration desk & attendee badges",
      description: "Confirm check-in counter staffing, lanyards, and signage.",
      daysBeforeEvent: 7,
      priority: "MEDIUM",
    },
    {
      title: "Collect presentation decks & stage cue sheet",
      description: "Test slide aspect ratios, videos, and speaker intro notes.",
      daysBeforeEvent: 3,
      priority: "HIGH",
    },
    {
      title: "Send final vendor arrival schedule",
      description: "Share loading bay rules and point-of-contact numbers.",
      daysBeforeEvent: 2,
      priority: "MEDIUM",
    },
    {
      title: "Pre-event AV & lighting dry run",
      description: "Test mics, stage lighting, and registration flow before doors open.",
      daysBeforeEvent: 1,
      priority: "HIGH",
    },
    {
      title: "Live event run-sheet execution",
      description: "Coordinate speaker timings, meal breaks, and wrap-up check.",
      daysBeforeEvent: 0,
      priority: "HIGH",
    },
  ],
  anniversary: [
    {
      title: "Confirm venue & romantic seating plan",
      description: "Lock dinner tables, lounge seating, and couple photo spot.",
      daysBeforeEvent: 30,
      priority: "HIGH",
    },
    {
      title: "Finalize floral, candle & photo memory decor",
      description: "Collect family photos for memory wall and confirm lighting tone.",
      daysBeforeEvent: 14,
      priority: "MEDIUM",
    },
    {
      title: "Confirm dinner catering & anniversary cake",
      description: "Lock buffet or plated service and cake flavor.",
      daysBeforeEvent: 10,
      priority: "HIGH",
    },
    {
      title: "Book photographer & candid videographer",
      description: "Share couple family list and toast schedule.",
      daysBeforeEvent: 7,
      priority: "MEDIUM",
    },
    {
      title: "Confirm acoustic music / DJ & mic check",
      description: "Verify playlist for couple entry and family tributes.",
      daysBeforeEvent: 5,
      priority: "MEDIUM",
    },
    {
      title: "Confirm final guest count & welcome gifts",
      description: "Verify RSVP count and table cards.",
      daysBeforeEvent: 3,
      priority: "MEDIUM",
    },
    {
      title: "Final setup & AV check with venue",
      description: "Inspect floral freshness, slideshow playback, and lighting.",
      daysBeforeEvent: 1,
      priority: "HIGH",
    },
    {
      title: "Event-day couple reception coordination",
      description: "Confirm cake arrival, vendor check-ins, and toast cue.",
      daysBeforeEvent: 0,
      priority: "HIGH",
    },
  ],
  baby_shower: [
    {
      title: "Confirm venue & comfortable guest seating",
      description: "Lock shaded or indoor space and dedicated gift table.",
      daysBeforeEvent: 21,
      priority: "HIGH",
    },
    {
      title: "Finalize pastel decor & balloon arch",
      description: "Confirm backdrop wording, florals, and photo props.",
      daysBeforeEvent: 14,
      priority: "MEDIUM",
    },
    {
      title: "Order themed cake & sweet treats",
      description: "Confirm flavor, cupcakes, and safe delivery timing.",
      daysBeforeEvent: 10,
      priority: "HIGH",
    },
    {
      title: "Lock catering snacks & mocktail counter",
      description: "Confirm daytime menu, fruit counters, and beverages.",
      daysBeforeEvent: 7,
      priority: "HIGH",
    },
    {
      title: "Book photographer for family portraits",
      description: "Plan pre-guest couple portraits and ritual shots.",
      daysBeforeEvent: 5,
      priority: "MEDIUM",
    },
    {
      title: "Prepare shower games & prize hampers",
      description: "Print game cards and arrange return favors.",
      daysBeforeEvent: 3,
      priority: "LOW",
    },
    {
      title: "Confirm vendor setup window",
      description: "Share venue entry time with decorator and cake vendor.",
      daysBeforeEvent: 1,
      priority: "MEDIUM",
    },
    {
      title: "Day-of setup & guest welcome check",
      description: "Inspect backdrop, cake placement, and seating comfort.",
      daysBeforeEvent: 0,
      priority: "HIGH",
    },
  ],
  other: [
    {
      title: "Confirm event venue & schedule",
      description: "Lock access timings, floor layout, and venue point of contact.",
      daysBeforeEvent: 21,
      priority: "HIGH",
    },
    {
      title: "Finalize decor & staging setup",
      description: "Confirm color theme, signage, and lighting requirements.",
      daysBeforeEvent: 14,
      priority: "MEDIUM",
    },
    {
      title: "Confirm catering & refreshments",
      description: "Lock menu counters, guest headcount, and service timings.",
      daysBeforeEvent: 10,
      priority: "HIGH",
    },
    {
      title: "Book photography / event coverage",
      description: "Share key moments and arrival timing with photographer.",
      daysBeforeEvent: 7,
      priority: "MEDIUM",
    },
    {
      title: "Verify sound, mic & AV setup",
      description: "Confirm speaker placement, mics, and playlist/presentations.",
      daysBeforeEvent: 5,
      priority: "MEDIUM",
    },
    {
      title: "Confirm final guest count & vendor run-sheet",
      description: "Send final guest count and arrival checklist to vendors.",
      daysBeforeEvent: 3,
      priority: "HIGH",
    },
    {
      title: "Pre-event site check & inventory review",
      description: "Verify deliveries, power points, and welcome setup.",
      daysBeforeEvent: 1,
      priority: "HIGH",
    },
    {
      title: "Event-day vendor & guest coordination",
      description: "Track vendor arrival, setup sign-off, and smooth execution.",
      daysBeforeEvent: 0,
      priority: "HIGH",
    },
  ],
};

export function resolveEventTaskCategoryKey(
  eventType: string | null | undefined,
): DefaultTaskEventCategory {
  const normalized = (eventType ?? "").trim().toLowerCase();
  if (normalized.includes("wedding") || normalized.includes("nikah") || normalized.includes("shaadi")) {
    return "wedding";
  }
  if (normalized.includes("birthday")) {
    return "birthday";
  }
  if (normalized.includes("corporate") || normalized.includes("conference") || normalized.includes("launch")) {
    return "corporate";
  }
  if (normalized.includes("anniversary")) {
    return "anniversary";
  }
  if (normalized.includes("baby") && normalized.includes("shower")) {
    return "baby_shower";
  }
  if (normalized.includes("babyshower")) {
    return "baby_shower";
  }
  return "other";
}

/**
 * Computes a relative UTC calendar date (`daysBeforeEvent` before `eventDate`),
 * returning `null` if `eventDate` is missing OR if the computed due date is already
 * in the past relative to the shop's current calendar day.
 */
export function computeDefaultTaskDueDate(params: {
  eventDate: Date | null | undefined;
  daysBeforeEvent: number;
  ianaTimezone?: string | null;
  now?: Date;
}): Date | null {
  if (!params.eventDate || Number.isNaN(params.eventDate.getTime())) {
    return null;
  }

  const todayStart = getShopTodayStartUtc(params.ianaTimezone, params.now);
  const candidate = new Date(
    Date.UTC(
      params.eventDate.getUTCFullYear(),
      params.eventDate.getUTCMonth(),
      params.eventDate.getUTCDate() - params.daysBeforeEvent,
      0,
      0,
      0,
      0,
    ),
  );

  if (candidate.getTime() < todayStart.getTime()) {
    return null;
  }
  return candidate;
}

/**
 * Inserts default tasks inside an active Prisma transaction for a newly created event.
 * No-ops if tasks already exist on the event (prevents duplicates on retry).
 */
export async function createDefaultTasksForEventTx(
  tx: Prisma.TransactionClient,
  params: {
    shopId: string;
    eventId: string;
    eventType: string;
    eventDate: Date | null | undefined;
    ianaTimezone?: string | null;
    now?: Date;
  },
): Promise<number> {
  const existingCount = await tx.task.count({
    where: { shopId: params.shopId, eventId: params.eventId },
  });
  if (existingCount > 0) {
    return 0;
  }

  const category = resolveEventTaskCategoryKey(params.eventType);
  const templates = DEFAULT_TASK_TEMPLATES[category];

  await tx.task.createMany({
    data: templates.map((tpl) => ({
      shopId: params.shopId,
      eventId: params.eventId,
      title: tpl.title,
      description: tpl.description,
      dueDate: computeDefaultTaskDueDate({
        eventDate: params.eventDate,
        daysBeforeEvent: tpl.daysBeforeEvent,
        ianaTimezone: params.ianaTimezone,
        now: params.now,
      }),
      priority: tpl.priority,
      status: "TODO",
    })),
  });

  return templates.length;
}
