import { useEffect, useState } from "react";
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { buildEventsListQuery } from "../models/list-queries.server";
import {
  calculateEventMetrics,
  calculateEventProfitMetrics,
  shouldRevealProfit,
  sumDecimals,
} from "../lib/finance.server";
import { EVENT_STATUS_LABELS, formatStartTime } from "../lib/format";
import { downloadProtectedCsv } from "../lib/download-csv";
import {
  FilterDateField,
  FilterTextField,
  ListFiltersBar,
} from "../components/ListFiltersBar";
import {
  countActiveExtraFilters,
  findActiveTabId,
  formatResultRange,
  type ActiveFilterChip,
  type StatusTabItem,
} from "../lib/filter-controls";
import { PaginatedTable } from "../components/PaginatedTable";
import { EventStatusBadge } from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { MoneyDisplay } from "../components/MoneyDisplay";
import { EmptyStateCard } from "../components/EmptyStateCard";
import { MoreActionsMenu, PageHeaderBand } from "../components/DesignPrimitives";

const PAGE_SIZE = 20;
const EVENT_TABS: StatusTabItem[] = [
  { id: "all", label: "All", params: { status: "", upcoming: "" } },
  { id: "upcoming", label: "Upcoming", params: { status: "", upcoming: "1" } },
  { id: "IN_PROGRESS", label: "In Progress", params: { status: "IN_PROGRESS", upcoming: "" } },
  { id: "COMPLETED", label: "Completed", params: { status: "COMPLETED", upcoming: "" } },
  { id: "CANCELLED", label: "Cancelled", params: { status: "CANCELLED", upcoming: "" } },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const statusParam = url.searchParams.get("status")?.trim() ?? "";
  const upcomingParam = url.searchParams.get("upcoming")?.trim() ?? "";
  const eventType = url.searchParams.get("eventType")?.trim() ?? "";
  const from = url.searchParams.get("from")?.trim() ?? "";
  const to = url.searchParams.get("to")?.trim() ?? "";
  const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
  const includeProfit = shouldRevealProfit(request);

  const { where, orderBy, upcoming } = buildEventsListQuery({
    shopId: shop.id,
    ianaTimezone: shop.ianaTimezone,
    q,
    status: statusParam,
    upcoming: upcomingParam,
    eventType,
    from,
    to,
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
        expenses: { select: { amount: true, eventVendorId: true } },
        ...(includeProfit
          ? {
              eventVendors: {
                select: {
                  id: true,
                  agreedCharge: true,
                  vendor: { select: { charges: true } },
                },
              },
            }
          : {}),
      },
    }),
  ]);

  return {
    shop,
    includeProfit,
    pageSize: PAGE_SIZE,
    filters: {
      q,
      status: statusParam,
      upcoming: upcoming ? "1" : "",
      eventType,
      from,
      to,
      page,
    },
    totalCount,
    hasNextPage: page * PAGE_SIZE < totalCount,
    hasPreviousPage: page > 1,
    events: events.map((ev) => {
      const actualExpenses = sumDecimals(ev.expenses.map((x) => x.amount)).toFixed(2);
      const base = {
        id: ev.id,
        name: ev.name,
        customerName: ev.customer.fullName,
        eventType: ev.eventType,
        eventDate: ev.eventDate.toISOString(),
        startTimeFormatted: formatStartTime(ev.startTime, shop.ianaTimezone),
        eventLocation: ev.eventLocation,
        guestCount: ev.guestCount,
        sellingAmount: ev.sellingAmount.toFixed(2),
        estimatedBudget: ev.estimatedBudget.toFixed(2),
        actualExpenses,
        currencyCode: ev.currencyCode,
        status: ev.status,
      };
      if (!includeProfit) {
        return base;
      }
      const evWithVendors = ev as unknown as {
        eventVendors?: Array<{
          id: string;
          agreedCharge: { toString(): string } | null;
          vendor: { charges: { toString(): string } };
        }>;
      };
      const pub = calculateEventMetrics({
        sellingAmount: ev.sellingAmount,
        taxAmount: ev.taxAmount,
        estimatedBudget: ev.estimatedBudget,
        assignments: (evWithVendors.eventVendors ?? []).map((a) => ({
          id: a.id,
          agreedCharge: a.agreedCharge ? a.agreedCharge.toString() : null,
          vendorCharges: a.vendor.charges.toString(),
        })),
        expenses: ev.expenses.map((ex) => ({
          amount: ex.amount,
          eventVendorId: ex.eventVendorId,
        })),
      });
      const prof = calculateEventProfitMetrics(pub, ev.status);
      return {
        ...base,
        profitSummary: {
          amount: prof.profitSoFar,
          label: prof.isCompleted ? "Final" : "Profit so far",
          isNegative: prof.isNegativeProfit,
        },
      };
    }),
  };
};

export default function EventsListPage() {
  const {
    shop,
    includeProfit,
    pageSize,
    filters,
    totalCount,
    hasNextPage,
    hasPreviousPage,
    events,
  } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const shopify = useAppBridge();

  const [typeFilter, setTypeFilter] = useState(filters.eventType);
  const [fromFilter, setFromFilter] = useState(filters.from);
  const [toFilter, setToFilter] = useState(filters.to);
  const [viewMode, setViewMode] = useState<"table" | "cards">("table");
  const [isExporting, setIsExporting] = useState(false);

  useEffect(() => {
    setTypeFilter(filters.eventType);
    setFromFilter(filters.from);
    setToFilter(filters.to);
  }, [filters.eventType, filters.from, filters.to]);

  const buildEventsUrl = (opts?: { page?: number; forceProfit?: boolean }) => {
    const params = new URLSearchParams();
    if (filters.q) params.set("q", filters.q);
    if (filters.status) params.set("status", filters.status);
    if (filters.upcoming) params.set("upcoming", filters.upcoming);
    if (filters.eventType) params.set("eventType", filters.eventType);
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    if ((opts?.page ?? filters.page) > 1) params.set("page", String(opts?.page ?? filters.page));
    const withProfit = opts?.forceProfit !== undefined ? opts.forceProfit : includeProfit;
    if (withProfit) params.set("profit", "1");
    const qs = params.toString();
    return qs ? `/app/events?${qs}` : "/app/events";
  };

  const goToPage = (targetPage: number) => {
    navigate(buildEventsUrl({ page: targetPage }));
  };
  const calculateProfitHref = buildEventsUrl({ forceProfit: true });
  const hideProfitHref = buildEventsUrl({ forceProfit: false });
  const buildExportUrl = () => {
    const params = new URLSearchParams();
    if (filters.q) params.set("q", filters.q);
    if (filters.status) params.set("status", filters.status);
    if (filters.upcoming) params.set("upcoming", filters.upcoming);
    if (filters.eventType) params.set("eventType", filters.eventType);
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    const qs = params.toString();
    return qs ? `/app/events/export?${qs}` : "/app/events/export";
  };

  const handleExportCsv = async () => {
    setIsExporting(true);
    const result = await downloadProtectedCsv(buildExportUrl(), "eventflow-events.csv");
    setIsExporting(false);
    if (!result.ok) {
      shopify.toast.show(result.error, { isError: true });
      return;
    }
    shopify.toast.show(
      result.truncated
        ? `Exported first ${result.limit ?? "2000"} matching events.`
        : "Events CSV exported.",
    );
  };

  const hasActiveFilters = Boolean(
    filters.q ||
      filters.status ||
      filters.upcoming ||
      filters.eventType ||
      filters.from ||
      filters.to,
  );
  const extraFilterCount = countActiveExtraFilters([
    filters.eventType,
    filters.from,
    filters.to,
  ]);
  const activeTabId =
    findActiveTabId(EVENT_TABS, {
      status: filters.status,
      upcoming: filters.upcoming,
    }) ?? (filters.status ? undefined : "all");
  const chips: ActiveFilterChip[] = [
    ...(filters.q ? [{ key: "q", label: "Search", valueLabel: filters.q, clearKeys: ["q"] }] : []),
    ...(filters.status
      ? [
          {
            key: "status",
            label: "Status",
            valueLabel: EVENT_STATUS_LABELS[filters.status] ?? filters.status,
            clearKeys: ["status"],
          },
        ]
      : []),
    ...(!filters.status && filters.upcoming === "1"
      ? [{ key: "upcoming", label: "View", valueLabel: "Upcoming", clearKeys: ["upcoming"] }]
      : []),
    ...(filters.eventType
      ? [
          {
            key: "eventType",
            label: "Event Type",
            valueLabel: filters.eventType,
            clearKeys: ["eventType"],
          },
        ]
      : []),
    ...(filters.from
      ? [{ key: "from", label: "From", valueLabel: filters.from, clearKeys: ["from"] }]
      : []),
    ...(filters.to
      ? [{ key: "to", label: "To", valueLabel: filters.to, clearKeys: ["to"] }]
      : []),
  ];

  return (
    <s-page heading="Events" inlineSize="large">
      <s-stack direction="block" gap="base">
        <PageHeaderBand
          title="Events"
          primaryAction={{
            label: "Create Event",
            href: "/app/events/new",
            icon: "plus",
          }}
          extraActions={
            <MoreActionsMenu
              label="More"
              items={[
                { label: "Calendar View", href: "/app/calendar" },
                {
                  label: isExporting ? "Exporting CSV..." : "Export CSV",
                  disabled: isExporting || totalCount === 0,
                  onClick: handleExportCsv,
                },
              ]}
            />
          }
        />

        <ListFiltersBar
          action="/app/events"
          searchPlaceholder="Search events, customer, location..."
          searchValue={filters.q}
          clearHref="/app/events"
          hasActiveFilters={hasActiveFilters}
          tabs={EVENT_TABS}
          activeTabId={activeTabId}
          hiddenParams={{
            status: filters.status,
            upcoming: filters.upcoming,
            ...(includeProfit ? { profit: "1" } : {}),
          }}
          extraFilterCount={extraFilterCount}
          chips={chips}
          showApplyInPanel
          onClearChip={(keys) => {
            if (keys.includes("eventType")) setTypeFilter("");
            if (keys.includes("from")) setFromFilter("");
            if (keys.includes("to")) setToFilter("");
          }}
        >
          <FilterTextField
            name="eventType"
            label="Event Type"
            placeholder="e.g. Corporate"
            value={typeFilter}
            onValueChange={setTypeFilter}
          />
          <FilterDateField
            name="from"
            label="From"
            value={fromFilter}
            committedValue={filters.from}
            onValueChange={setFromFilter}
          />
          <FilterDateField
            name="to"
            label="To"
            value={toFilter}
            committedValue={filters.to}
            onValueChange={setToFilter}
          />
        </ListFiltersBar>

        <section className="ef-card">
          <s-stack direction="block" gap="base">
            <div className="ef-result-bar">
              <s-text color="subdued">
                {formatResultRange({
                  totalCount,
                  page: filters.page,
                  pageSize,
                  itemCount: events.length,
                  nounPlural: "events",
                })}
              </s-text>
              <s-stack direction="inline" gap="small-100" alignItems="center">
                {!includeProfit ? (
                  <s-button variant="secondary" icon="money" href={calculateProfitHref}>
                    Calculate profit
                  </s-button>
                ) : (
                  <s-link href={hideProfitHref}>Hide profit</s-link>
                )}
                <s-button
                  variant="secondary"
                  icon="list-bulleted"
                  disabled={viewMode === "table"}
                  onClick={() => setViewMode("table")}
                >
                  Table
                </s-button>
                <s-button
                  variant="secondary"
                  icon="grid"
                  disabled={viewMode === "cards"}
                  onClick={() => setViewMode("cards")}
                >
                  Cards
                </s-button>
              </s-stack>
            </div>

            {events.length === 0 ? (
              <EmptyStateCard
                heading="No events yet"
                subheading="Create your first event manually or convert a confirmed booking."
                actionLabel="Create Event"
                actionHref="/app/events/new"
                tone="accent"
              />
            ) : viewMode === "cards" ? (
              <s-stack direction="block" gap="base">
                <s-grid gridTemplateColumns="repeat(auto-fit, minmax(280px, 1fr))" gap="base">
                  {events.map((ev, idx) => (
                    <div key={ev.id} className="ef-list-card">
                      <s-stack direction="block" gap="small-200">
                        <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="small-200">
                          <s-link href={`/app/events/${ev.id}`}>{ev.name}</s-link>
                          <EventStatusBadge status={ev.status} />
                        </s-stack>
                        <s-text color="subdued">
                          #{(filters.page - 1) * pageSize + idx + 1} ·{" "}
                          <DateDisplay value={ev.eventDate} ianaTimezone={shop.ianaTimezone} />
                          {ev.startTimeFormatted ? ` · ${ev.startTimeFormatted}` : ""}
                        </s-text>
                        <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="small-200">
                          <s-text>{ev.customerName}</s-text>
                          <s-text color="subdued">{ev.guestCount} guests</s-text>
                        </s-stack>
                        {"profitSummary" in ev && ev.profitSummary ? (
                          <s-stack direction="inline" justifyContent="space-between" alignItems="center">
                            <s-text color="subdued">{ev.profitSummary.label}</s-text>
                            <MoneyDisplay
                              amount={ev.profitSummary.amount}
                              currencyCode={ev.currencyCode}
                              emphasis={ev.profitSummary.isNegative ? "negative" : "positive"}
                            />
                          </s-stack>
                        ) : null}
                      </s-stack>
                    </div>
                  ))}
                </s-grid>
                {hasPreviousPage || hasNextPage ? (
                  <s-stack direction="inline" justifyContent="end" gap="small-200">
                    <s-button
                      variant="secondary"
                      disabled={!hasPreviousPage}
                      onClick={() => goToPage(filters.page - 1)}
                    >
                      Previous
                    </s-button>
                    <s-button
                      variant="secondary"
                      disabled={!hasNextPage}
                      onClick={() => goToPage(filters.page + 1)}
                    >
                      Next
                    </s-button>
                  </s-stack>
                ) : null}
              </s-stack>
            ) : (
              <div className="ef-table-wrap">
                <PaginatedTable
                  hasNextPage={hasNextPage}
                  hasPreviousPage={hasPreviousPage}
                  onNextPage={() => goToPage(filters.page + 1)}
                  onPreviousPage={() => goToPage(filters.page - 1)}
                >
                  <s-table-header-row>
                    <s-table-header>#</s-table-header>
                    <s-table-header>Event</s-table-header>
                    <s-table-header>Date/time</s-table-header>
                    <s-table-header>Customer</s-table-header>
                    <s-table-header>Status</s-table-header>
                    <s-table-header format="numeric">Guests</s-table-header>
                    {includeProfit ? <s-table-header format="numeric">Profit</s-table-header> : null}
                  </s-table-header-row>
                  <s-table-body>
                    {events.map((ev, idx) => (
                      <s-table-row key={ev.id}>
                        <s-table-cell>
                          <span className="ef-tabular">{(filters.page - 1) * pageSize + idx + 1}</span>
                        </s-table-cell>
                        <s-table-cell>
                          <s-link href={`/app/events/${ev.id}`}>{ev.name}</s-link>
                        </s-table-cell>
                        <s-table-cell>
                          <span>
                            <DateDisplay value={ev.eventDate} ianaTimezone={shop.ianaTimezone} />
                            {ev.startTimeFormatted ? ` · ${ev.startTimeFormatted}` : ""}
                          </span>
                        </s-table-cell>
                        <s-table-cell>{ev.customerName}</s-table-cell>
                        <s-table-cell>
                          <EventStatusBadge status={ev.status} />
                        </s-table-cell>
                        <s-table-cell>
                          <span className="ef-tabular">{ev.guestCount}</span>
                        </s-table-cell>
                        {includeProfit && "profitSummary" in ev && ev.profitSummary ? (
                          <s-table-cell>
                            <MoneyDisplay
                              amount={ev.profitSummary.amount}
                              currencyCode={ev.currencyCode}
                              emphasis={ev.profitSummary.isNegative ? "negative" : "positive"}
                            />
                          </s-table-cell>
                        ) : null}
                      </s-table-row>
                    ))}
                  </s-table-body>
                </PaginatedTable>
              </div>
            )}
          </s-stack>
        </section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
