import { useEffect, useState } from "react";
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { buildEventsListQuery } from "../models/list-queries.server";
import { sumDecimals } from "../lib/finance.server";
import { EVENT_STATUS_LABELS } from "../lib/format";
import { ListFiltersBar } from "../components/ListFiltersBar";
import { PaginatedTable } from "../components/PaginatedTable";
import { EventStatusBadge } from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { MoneyDisplay } from "../components/MoneyDisplay";
import { EmptyStateCard } from "../components/EmptyStateCard";

const PAGE_SIZE = 20;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const statusParam = url.searchParams.get("status")?.trim() ?? "";
  const upcomingParam = url.searchParams.get("upcoming")?.trim() ?? "";
  const eventType = url.searchParams.get("eventType")?.trim() ?? "";
  const from = url.searchParams.get("from")?.trim() ?? "";
  const to = url.searchParams.get("to")?.trim() ?? "";
  const sortParam = url.searchParams.get("sort")?.trim() ?? "";
  const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);

  const { where, orderBy, upcoming, sort } = buildEventsListQuery({
    shopId: shop.id,
    ianaTimezone: shop.ianaTimezone,
    q,
    status: statusParam,
    upcoming: upcomingParam,
    eventType,
    from,
    to,
    sort: sortParam,
  });

  const [totalCount, events] = await Promise.all([
    prisma.event.count({ where }),
    prisma.event.findMany({
      where,
      orderBy,
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: {
        customer: { select: { fullName: true } },
        expenses: { select: { amount: true } },
      },
    }),
  ]);

  return {
    shop,
    pageSize: PAGE_SIZE,
    filters: {
      q,
      status: statusParam,
      upcoming: upcoming ? "1" : "",
      eventType,
      from,
      to,
      sort,
      page,
    },
    totalCount,
    hasNextPage: page * PAGE_SIZE < totalCount,
    hasPreviousPage: page > 1,
    events: events.map((ev) => ({
      id: ev.id,
      name: ev.name,
      customerName: ev.customer.fullName,
      eventType: ev.eventType,
      eventDate: ev.eventDate.toISOString(),
      eventLocation: ev.eventLocation,
      guestCount: ev.guestCount,
      sellingAmount: ev.sellingAmount.toFixed(2),
      estimatedBudget: ev.estimatedBudget.toFixed(2),
      actualExpenses: sumDecimals(ev.expenses.map((x) => x.amount)).toFixed(2),
      currencyCode: ev.currencyCode,
      status: ev.status,
    })),
  };
};

export default function EventsListPage() {
  const { shop, pageSize, filters, totalCount, hasNextPage, hasPreviousPage, events } =
    useLoaderData<typeof loader>();
  const navigate = useNavigate();

  const [statusFilter, setStatusFilter] = useState(filters.status);
  const [upcomingFilter, setUpcomingFilter] = useState(filters.upcoming);
  const [typeFilter, setTypeFilter] = useState(filters.eventType);
  const [fromFilter, setFromFilter] = useState(filters.from);
  const [toFilter, setToFilter] = useState(filters.to);
  const [sortFilter, setSortFilter] = useState<string>(filters.sort);

  useEffect(() => {
    setStatusFilter(filters.status);
    setUpcomingFilter(filters.upcoming);
    setTypeFilter(filters.eventType);
    setFromFilter(filters.from);
    setToFilter(filters.to);
    setSortFilter(filters.sort);
  }, [filters.status, filters.upcoming, filters.eventType, filters.from, filters.to, filters.sort]);

  const goToPage = (targetPage: number) => {
    const params = new URLSearchParams();
    if (filters.q) params.set("q", filters.q);
    if (filters.status) params.set("status", filters.status);
    if (filters.upcoming) params.set("upcoming", filters.upcoming);
    if (filters.eventType) params.set("eventType", filters.eventType);
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    if (filters.sort !== "asc") params.set("sort", filters.sort);
    params.set("page", String(targetPage));
    navigate(`/app/events?${params.toString()}`);
  };

  const hasActiveFilters = Boolean(
    filters.q ||
      filters.status ||
      filters.upcoming ||
      filters.eventType ||
      filters.from ||
      filters.to ||
      filters.sort !== "asc",
  );

  return (
    <s-page heading="Events" inlineSize="large">
      <s-button slot="primary-action" variant="primary" href="/app/events/new">
        Create Event
      </s-button>

      <s-section>
        <s-stack direction="block" gap="base">
          <ListFiltersBar
            action="/app/events"
            searchPlaceholder="Search events, customer, location..."
            searchValue={filters.q}
            clearHref="/app/events"
            hasActiveFilters={hasActiveFilters}
          >
            <input type="hidden" name="status" value={statusFilter} />
            <input type="hidden" name="upcoming" value={upcomingFilter} />
            <input type="hidden" name="eventType" value={typeFilter} />
            <input type="hidden" name="from" value={fromFilter} />
            <input type="hidden" name="to" value={toFilter} />
            <input type="hidden" name="sort" value={sortFilter} />
            <s-select
              label="Status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.currentTarget.value ?? "")}
            >
              <s-option value="">All statuses</s-option>
              {Object.entries(EVENT_STATUS_LABELS).map(([val, label]) => (
                <s-option key={val} value={val}>
                  {label}
                </s-option>
              ))}
            </s-select>
            <s-select
              label="View"
              value={upcomingFilter}
              onChange={(e) => setUpcomingFilter(e.currentTarget.value ?? "")}
            >
              <s-option value="">All events</s-option>
              <s-option value="1">Upcoming (today+, active)</s-option>
            </s-select>
            <s-text-field
              label="Event Type"
              autocomplete="off"
              placeholder="e.g. Corporate"
              value={typeFilter}
              onInput={(e) => setTypeFilter(e.currentTarget.value ?? "")}
            />
            <s-date-field
              label="From"
              value={fromFilter}
              onChange={(e) => setFromFilter(e.currentTarget.value ?? "")}
            />
            <s-date-field
              label="To"
              value={toFilter}
              onChange={(e) => setToFilter(e.currentTarget.value ?? "")}
            />
            <s-select
              label="Sort by Date"
              value={sortFilter}
              onChange={(e) => setSortFilter(e.currentTarget.value ?? "asc")}
            >
              <s-option value="asc">Event Date (Earliest first)</s-option>
              <s-option value="desc">Event Date (Latest first)</s-option>
            </s-select>
          </ListFiltersBar>

          <s-text color="subdued">Showing {events.length} of {totalCount} events</s-text>

          {events.length === 0 ? (
            <EmptyStateCard
              heading="No events yet"
              subheading="Create your first event manually or convert a confirmed booking."
              actionLabel="Create Event"
              actionHref="/app/events/new"
            />
          ) : (
            <PaginatedTable
              hasNextPage={hasNextPage}
              hasPreviousPage={hasPreviousPage}
              onNextPage={() => goToPage(filters.page + 1)}
              onPreviousPage={() => goToPage(filters.page - 1)}
            >
              <s-table-header-row>
                <s-table-header>#</s-table-header>
                <s-table-header>Event Name</s-table-header>
                <s-table-header>Customer</s-table-header>
                <s-table-header>Type</s-table-header>
                <s-table-header>Date</s-table-header>
                <s-table-header>Selling Amount</s-table-header>
                <s-table-header>Actual Expenses</s-table-header>
                <s-table-header>Status</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {events.map((ev, idx) => (
                  <s-table-row key={ev.id}>
                    <s-table-cell>{(filters.page - 1) * pageSize + idx + 1}</s-table-cell>
                    <s-table-cell>
                      <s-link href={`/app/events/${ev.id}`}>{ev.name}</s-link>
                    </s-table-cell>
                    <s-table-cell>{ev.customerName}</s-table-cell>
                    <s-table-cell>{ev.eventType}</s-table-cell>
                    <s-table-cell>
                      <DateDisplay value={ev.eventDate} ianaTimezone={shop.ianaTimezone} />
                    </s-table-cell>
                    <s-table-cell>
                      <MoneyDisplay amount={ev.sellingAmount} currencyCode={ev.currencyCode} />
                    </s-table-cell>
                    <s-table-cell>
                      <MoneyDisplay amount={ev.actualExpenses} currencyCode={ev.currencyCode} />
                    </s-table-cell>
                    <s-table-cell>
                      <EventStatusBadge status={ev.status} />
                    </s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </PaginatedTable>
          )}
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
