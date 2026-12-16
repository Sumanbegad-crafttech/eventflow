import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useEffect, useState } from "react";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { buildShopPlanContext } from "../models/billing.server";
import { buildCalendarMonthMeta } from "../lib/calendar";
import { EVENT_STATUS_LABELS, formatDate, formatStartTime } from "../lib/format";
import { EventStatusBadge } from "../components/StatusBadge";
import { EmptyStateCard } from "../components/EmptyStateCard";
import { DateBlockBadge, PageHeaderBand } from "../components/DesignPrimitives";

const WEEKDAY_HEADERS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const STATUS_PILL_CLASS: Record<string, string> = {
  NEW: "ef-cal-event--new",
  CONFIRMED: "ef-cal-event--confirmed",
  IN_PROGRESS: "ef-cal-event--progress",
  COMPLETED: "ef-cal-event--completed",
  CANCELLED: "ef-cal-event--cancelled",
};

const MAX_CELL_EVENTS = 2;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const planContext = buildShopPlanContext(shop);
  const url = new URL(request.url);
  const monthParam = url.searchParams.get("month");
  const includeCancelled = url.searchParams.get("includeCancelled") === "1";

  const calendar = buildCalendarMonthMeta(monthParam, shop.ianaTimezone);

  if (!planContext.features.calendar) {
    return {
      shop,
      planContext,
      locked: true as const,
      includeCancelled: false,
      calendar,
      events: [],
    };
  }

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
    planContext,
    locked: false as const,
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
  const { shop, locked, includeCancelled, calendar, events } =
    useLoaderData<typeof loader>();
  const [selectedYmd, setSelectedYmd] = useState<string | null>(null);

  useEffect(() => {
    setSelectedYmd(null);
  }, [calendar.monthKey]);

  if (locked) {
    return (
      <s-page heading="Calendar" inlineSize="large">
        <s-stack direction="block" gap="base">
          <PageHeaderBand
            eyebrow="Schedule"
            title="Events Calendar"
            subtitle="Month Calendar view is available on the Pro plan"
            secondaryActions={[
              { label: "Events List", href: "/app/events", icon: "list-bulleted" },
            ]}
          />
          <section className="ef-card">
            <s-stack direction="block" gap="base">
              <s-badge tone="info">Available on Pro</s-badge>
              <s-heading>Month Calendar view is locked on your current plan</s-heading>
              <s-text color="subdued">
                Upgrade to Pro to view all your events on a monthly calendar with quick day
                drawers and schedule navigation.
              </s-text>
              <div>
                <s-button variant="primary" href="/app/plans">
                  Upgrade to Pro
                </s-button>
              </div>
            </s-stack>
          </section>
        </s-stack>
      </s-page>
    );
  }

  const eventsByYmd = new Map<string, typeof events>();
  for (const ev of events) {
    const list = eventsByYmd.get(ev.ymd) ?? [];
    list.push(ev);
    eventsByYmd.set(ev.ymd, list);
  }

  const selectedDayEvents = selectedYmd ? eventsByYmd.get(selectedYmd) ?? [] : [];

  const buildMonthHref = (monthKey: string, nextIncludeCancelled = includeCancelled) => {
    const params = new URLSearchParams();
    params.set("month", monthKey);
    if (nextIncludeCancelled) params.set("includeCancelled", "1");
    return `/app/calendar?${params.toString()}`;
  };

  return (
    <s-page heading="Calendar" inlineSize="large">
      <s-stack direction="block" gap="base">
        <PageHeaderBand
          eyebrow="Schedule"
          title="Events Calendar"
          subtitle={`Schedule in ${shop.ianaTimezone || "store timezone"} · Non-cancelled events shown by default`}
          secondaryActions={[
            {
              label: includeCancelled ? "Hide cancelled" : "Show cancelled",
              href: buildMonthHref(calendar.monthKey, !includeCancelled),
              icon: "filter",
            },
            { label: "Events List", href: "/app/events", icon: "list-bulleted" },
          ]}
          primaryAction={{
            label: "Create Event",
            href: "/app/events/new",
            icon: "plus",
          }}
        />

        <section className="ef-card ef-cal-card">
          <div className="ef-cal-shell">
            <div className="ef-cal-toolbar">
              <div className="ef-cal-nav-group">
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
              </div>
              <h2 className="ef-cal-month-title">{calendar.monthLabel}</h2>
              <div className="ef-cal-count-badge">
                <s-badge tone="info" icon="calendar">
                  {events.length} event{events.length === 1 ? "" : "s"}
                </s-badge>
              </div>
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

            {/* Desktop Compact Month Grid */}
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
                  const visibleEvents = dayEvents.slice(0, MAX_CELL_EVENTS);
                  const hiddenCount = dayEvents.length - visibleEvents.length;
                  const isSelected = selectedYmd === cell.ymd;
                  return (
                    <div
                      key={cell.ymd}
                      className={`ef-cal-cell ${
                        cell.inCurrentMonth ? "" : "ef-cal-cell--outside"
                      } ${cell.isToday ? "ef-cal-cell--today" : ""} ${
                        isSelected ? "ef-cal-cell--selected" : ""
                      }`}
                    >
                      <div className="ef-cal-day-row">
                        <span className="ef-cal-day-num">{cell.dayNumber}</span>
                        {cell.isToday ? (
                          <span className="ef-cal-today-tag">Today</span>
                        ) : null}
                      </div>
                      <div className="ef-cal-day-events">
                        {visibleEvents.map((ev) => (
                          <a
                            key={ev.id}
                            href={`/app/events/${ev.id}`}
                            className={`ef-cal-event-pill ${STATUS_PILL_CLASS[ev.status] ?? ""}`}
                            title={`${ev.name}${ev.startTimeFormatted ? ` (${ev.startTimeFormatted})` : ""} · ${ev.statusLabel}`}
                          >
                            <span className="ef-cal-event-dot" aria-hidden="true" />
                            <span className="ef-cal-event-title">{ev.name}</span>
                          </a>
                        ))}
                        {hiddenCount > 0 ? (
                          <button
                            type="button"
                            className="ef-cal-more-btn"
                            aria-expanded={isSelected}
                            onClick={() =>
                              setSelectedYmd((prev) => (prev === cell.ymd ? null : cell.ymd))
                            }
                          >
                            +{hiddenCount} more
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>

              {selectedDayEvents.length > 0 ? (
                <div className="ef-cal-day-drawer" aria-live="polite">
                  <div className="ef-cal-day-drawer-head">
                    <span className="ef-cal-day-drawer-title">
                      {selectedDayEvents[0].dateFormatted} · {selectedDayEvents.length} events
                    </span>
                    <button
                      type="button"
                      className="ef-cal-day-drawer-close"
                      onClick={() => setSelectedYmd(null)}
                    >
                      Close
                    </button>
                  </div>
                  <div className="ef-cal-day-drawer-list">
                    {selectedDayEvents.map((ev) => (
                      <a
                        key={ev.id}
                        href={`/app/events/${ev.id}`}
                        className="ef-cal-day-drawer-item"
                      >
                        <div className="ef-cal-day-drawer-main">
                          <span className="ef-cal-day-drawer-name">{ev.name}</span>
                          <span className="ef-cal-day-drawer-meta">
                            {ev.startTimeFormatted ? `${ev.startTimeFormatted} · ` : ""}
                            {ev.customerName}
                            {ev.eventLocation ? ` · ${ev.eventLocation}` : ""}
                          </span>
                        </div>
                        <EventStatusBadge status={ev.status} />
                      </a>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            {/* Mobile 390px Tight Agenda List */}
            <div className="ef-cal-mobile" role="region" aria-label={`${calendar.monthLabel} agenda`}>
              {events.length > 0 ? (
                <div className="ef-cal-agenda-list">
                  {events.map((ev) => (
                    <a
                      key={ev.id}
                      href={`/app/events/${ev.id}`}
                      className="ef-cal-agenda-link"
                    >
                      <div className="ef-list-card ef-cal-agenda-card">
                        <div className="ef-cal-agenda-row">
                          <div className="ef-cal-agenda-left">
                            <DateBlockBadge
                              value={ev.eventDateIso}
                              ianaTimezone={shop.ianaTimezone}
                            />
                            <div className="ef-cal-agenda-info">
                              <span className="ef-cal-agenda-title">{ev.name}</span>
                              <span className="ef-cal-agenda-meta">
                                {ev.startTimeFormatted ? `${ev.startTimeFormatted} · ` : ""}
                                {ev.customerName}
                                {ev.eventLocation ? ` · ${ev.eventLocation}` : ""}
                              </span>
                            </div>
                          </div>
                          <div className="ef-cal-agenda-status">
                            <EventStatusBadge status={ev.status} />
                          </div>
                        </div>
                      </div>
                    </a>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
