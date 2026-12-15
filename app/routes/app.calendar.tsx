import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { buildCalendarMonthMeta } from "../lib/calendar";
import { EVENT_STATUS_LABELS, formatDate, formatStartTime } from "../lib/format";
import { EventStatusBadge } from "../components/StatusBadge";
import { EmptyStateCard } from "../components/EmptyStateCard";
import { DateBlockBadge, SectionHeader } from "../components/DesignPrimitives";

const WEEKDAY_HEADERS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const STATUS_PILL_CLASS: Record<string, string> = {
  NEW: "ef-cal-event--new",
  CONFIRMED: "ef-cal-event--confirmed",
  IN_PROGRESS: "ef-cal-event--progress",
  COMPLETED: "ef-cal-event--completed",
  CANCELLED: "ef-cal-event--cancelled",
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const url = new URL(request.url);
  const monthParam = url.searchParams.get("month");
  const includeCancelled = url.searchParams.get("includeCancelled") === "1";

  const calendar = buildCalendarMonthMeta(monthParam, shop.ianaTimezone);

  // Strictly exclude profit/margin/money metrics from Calendar View.
  const events = await prisma.event.findMany({
    where: {
      shopId: shop.id,
      ...(includeCancelled ? {} : { status: { not: "CANCELLED" } }),
      eventDate: {
        gte: calendar.monthStartUtc,
        lte: calendar.monthEndUtc,
      },
    },
    orderBy: [{ eventDate: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      eventType: true,
      eventDate: true,
      startTime: true,
      eventLocation: true,
      guestCount: true,
      status: true,
      customer: { select: { fullName: true } },
    },
  });

  return {
    shop,
    includeCancelled,
    calendar,
    events: events.map((ev) => ({
      id: ev.id,
      name: ev.name,
      eventType: ev.eventType,
      eventDateIso: ev.eventDate.toISOString(),
      ymd: ev.eventDate.toISOString().slice(0, 10),
      dateFormatted: formatDate(ev.eventDate, shop.ianaTimezone),
      startTimeFormatted: formatStartTime(ev.startTime, shop.ianaTimezone),
      eventLocation: ev.eventLocation,
      guestCount: ev.guestCount,
      status: ev.status,
      statusLabel: EVENT_STATUS_LABELS[ev.status] ?? ev.status,
      customerName: ev.customer.fullName,
    })),
  };
};

export default function CalendarPage() {
  const { shop, includeCancelled, calendar, events } = useLoaderData<typeof loader>();

  const eventsByYmd = new Map<string, typeof events>();
  for (const ev of events) {
    const list = eventsByYmd.get(ev.ymd) ?? [];
    list.push(ev);
    eventsByYmd.set(ev.ymd, list);
  }

  const buildMonthHref = (monthKey: string, nextIncludeCancelled = includeCancelled) => {
    const params = new URLSearchParams();
    params.set("month", monthKey);
    if (nextIncludeCancelled) params.set("includeCancelled", "1");
    return `/app/calendar?${params.toString()}`;
  };

  return (
    <s-page heading="Calendar" inlineSize="large">
      <s-button slot="primary-action" variant="primary" href="/app/events/new">
        Create Event
      </s-button>
      <s-button slot="secondary-actions" href="/app/events">
        Events List
      </s-button>

      <s-stack direction="block" gap="base">
        <div className="ef-hero ef-card--events">
          <s-stack
            direction="inline"
            justifyContent="space-between"
            alignItems="center"
            gap="base"
          >
            <SectionHeader
              title="Events Calendar"
              subtitle={`Schedule in ${shop.ianaTimezone || "store timezone"} · Non-cancelled events shown by default`}
              icon="calendar"
              topic="events"
            />
            <s-stack direction="inline" alignItems="center" gap="small-200">
              <s-button
                variant="secondary"
                href={buildMonthHref(calendar.monthKey, !includeCancelled)}
              >
                {includeCancelled ? "Hide cancelled" : "Show cancelled"}
              </s-button>
            </s-stack>
          </s-stack>
        </div>

        <section className="ef-card ef-card--events">
          <s-stack direction="block" gap="base">
            <div className="ef-cal-toolbar">
              <s-stack direction="inline" alignItems="center" gap="small-200">
                <s-button
                  variant="secondary"
                  icon="chevron-left"
                  href={buildMonthHref(calendar.prevMonthKey)}
                >
                  Previous
                </s-button>
                <s-button
                  variant={calendar.monthKey === calendar.currentShopMonthKey ? "primary" : "secondary"}
                  href={buildMonthHref(calendar.currentShopMonthKey)}
                >
                  Today
                </s-button>
                <s-button
                  variant="secondary"
                  icon="chevron-right"
                  href={buildMonthHref(calendar.nextMonthKey)}
                >
                  Next
                </s-button>
              </s-stack>
              <h2 className="ef-cal-month-title">{calendar.monthLabel}</h2>
              <s-badge tone="info" icon="calendar">
                {events.length} event{events.length === 1 ? "" : "s"}
              </s-badge>
            </div>

            {events.length === 0 ? (
              <EmptyStateCard
                heading={`No events scheduled in ${calendar.monthLabel}`}
                subheading="Create a new event or jump to another month to view upcoming bookings."
                actionLabel="Create Event"
                actionHref="/app/events/new"
                tone="accent"
              />
            ) : null}

            {/* Desktop Month Grid */}
            <div className="ef-cal-desktop" role="region" aria-label={`${calendar.monthLabel} calendar`}>
              <div className="ef-cal-grid-header">
                {WEEKDAY_HEADERS.map((day) => (
                  <div key={day} className="ef-cal-weekday">
                    {day}
                  </div>
                ))}
              </div>
              <div className="ef-cal-grid">
                {calendar.weeks.flat().map((cell) => {
                  const dayEvents = eventsByYmd.get(cell.ymd) ?? [];
                  return (
                    <div
                      key={cell.ymd}
                      className={`ef-cal-cell ${
                        cell.inCurrentMonth ? "" : "ef-cal-cell--outside"
                      } ${cell.isToday ? "ef-cal-cell--today" : ""}`}
                    >
                      <div className="ef-cal-day-row">
                        <span className="ef-cal-day-num">{cell.dayNumber}</span>
                        {cell.isToday ? (
                          <span className="ef-cal-today-tag">Today</span>
                        ) : null}
                      </div>
                      <div className="ef-cal-day-events">
                        {dayEvents.map((ev) => (
                          <a
                            key={ev.id}
                            href={`/app/events/${ev.id}`}
                            className={`ef-cal-event-pill ${STATUS_PILL_CLASS[ev.status] ?? ""}`}
                            title={`${ev.name} (${ev.statusLabel})`}
                          >
                            <span className="ef-cal-event-title">{ev.name}</span>
                            <span className="ef-cal-event-meta">
                              {ev.startTimeFormatted ? `${ev.startTimeFormatted} · ` : ""}
                              {ev.statusLabel}
                            </span>
                          </a>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Mobile 390px Agenda List */}
            <div className="ef-cal-mobile" role="region" aria-label={`${calendar.monthLabel} agenda`}>
              {events.length > 0 ? (
                <s-stack direction="block" gap="small-200">
                  {events.map((ev) => (
                    <a
                      key={ev.id}
                      href={`/app/events/${ev.id}`}
                      className="ef-cal-agenda-link"
                    >
                      <div className="ef-list-card ef-card--events">
                        <s-stack
                          direction="inline"
                          justifyContent="space-between"
                          alignItems="center"
                          gap="small-200"
                        >
                          <s-stack direction="inline" alignItems="center" gap="small-200">
                            <DateBlockBadge
                              value={ev.eventDateIso}
                              ianaTimezone={shop.ianaTimezone}
                            />
                            <s-stack direction="block" gap="small-100">
                              <s-heading>{ev.name}</s-heading>
                              <s-text color="subdued">
                                {ev.customerName}
                                {ev.startTimeFormatted ? ` · ${ev.startTimeFormatted}` : ""}
                              </s-text>
                              <s-text color="subdued">{ev.eventLocation}</s-text>
                            </s-stack>
                          </s-stack>
                          <EventStatusBadge status={ev.status} />
                        </s-stack>
                      </div>
                    </a>
                  ))}
                </s-stack>
              ) : null}
            </div>
          </s-stack>
        </section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
