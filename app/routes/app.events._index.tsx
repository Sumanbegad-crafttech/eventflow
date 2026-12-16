import { useEffect, useState } from "react";
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { buildShopPlanContext, getShopActiveUsage } from "../models/billing.server";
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
import {
  ColumnsToggle,
  DateBlockBadge,
  InitialsAvatar,
  PageHeaderBand,
  type OptionalColumnDef,
} from "../components/DesignPrimitives";
import { LimitReachedBanner } from "../components/PlanLock";

const PAGE_SIZE = 20;
const OPTIONAL_EVENT_COLUMNS: OptionalColumnDef[] = [
  { key: "eventType", label: "Event Type" },
  { key: "startTime", label: "Start Time" },
  { key: "eventLocation", label: "Location" },
  { key: "guestCount", label: "Guests" },
  { key: "actualExpenses", label: "Actual Expenses" },
];
const EVENT_TABS: StatusTabItem[] = [
  { id: "all", label: "All", params: { status: "", upcoming: "" } },
  { id: "upcoming", label: "Upcoming", params: { status: "", upcoming: "1" } },
  { id: "IN_PROGRESS", label: "In Progress", params: { status: "IN_PROGRESS", upcoming: "" } },
  { id: "COMPLETED", label: "Completed", params: { status: "COMPLETED", upcoming: "" } },
  { id: "CANCELLED", label: "Cancelled", params: { status: "CANCELLED", upcoming: "" } },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const planContext = buildShopPlanContext(shop);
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

  const [totalCount, events, usage] = await Promise.all([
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
    getShopActiveUsage(shop.id, planContext.planKey, prisma),
  ]);

  return {
    shop,
    planContext,
    activeEventsUsage: usage.activeEventsProgress,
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
    planContext,
    activeEventsUsage,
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
  const [visibleExtraCols, setVisibleExtraCols] = useState<Set<string>>(() => new Set());
  const [isExporting, setIsExporting] = useState(false);

  const toggleExtraColumn = (key: string) => {
    setVisibleExtraCols((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  useEffect(() => {
    setTypeFilter(filters.eventType);
    setFromFilter(filters.from);
    setToFilter(filters.to);
  }, [filters.eventType, filters.from, filters.to]);

  const buildEventsUrl = (opts?: { page?: number; profitMode?: "keep" | "show" | "hide" }) => {
    const params = new URLSearchParams();
    if (filters.q) params.set("q", filters.q);
    if (filters.status) params.set("status", filters.status);
    if (filters.upcoming) params.set("upcoming", filters.upcoming);
    if (filters.eventType) params.set("eventType", filters.eventType);
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    if ((opts?.page ?? filters.page) > 1) params.set("page", String(opts?.page ?? filters.page));
    const shouldIncludeProfit =
      opts?.profitMode === "show"
        ? true
        : opts?.profitMode === "hide"
          ? false
          : includeProfit;
    if (shouldIncludeProfit) params.set("profit", "1");
    const qs = params.toString();
    return qs ? `/app/events?${qs}` : "/app/events";
  };

  const goToPage = (targetPage: number) => {
    navigate(buildEventsUrl({ page: targetPage }));
  };
  const calculateProfitHref = buildEventsUrl({ profitMode: "show" });
  const hideProfitHref = buildEventsUrl({ profitMode: "hide" });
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
      <div className="ef-stack-16">
        {activeEventsUsage.atLimit && activeEventsUsage.limit !== null ? (
          <LimitReachedBanner
            resourceLabel="active events"
            used={activeEventsUsage.used}
            limit={activeEventsUsage.limit}
            planName={planContext.planName}
          />
        ) : null}
        <PageHeaderBand
          eyebrow="Events"
          title="Events Workspace"
          subtitle="Track confirmed weddings, corporate functions, budgets, and execution progress"
          moreActions={[
            {
              label: "Calendar View",
              href: "/app/calendar",
              icon: "calendar",
              lockLabel: !planContext.features.calendar ? "Available on Pro" : undefined,
            },
            planContext.features.csvExport
              ? {
                  label: "Export CSV",
                  icon: "export",
                  disabled: isExporting || totalCount === 0,
                  loading: isExporting,
                  onClick: handleExportCsv,
                }
              : {
                  label: "Export CSV",
                  href: "/app/plans",
                  icon: "export",
                  lockLabel: "Available on Pro",
                },
          ]}
          primaryAction={{
            label: "Create Event",
            href: "/app/events/new",
            icon: "plus",
            disabled: activeEventsUsage.atLimit,
          }}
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

        <div className="ef-summary-strip">
          <span className="ef-summary-strip-text">
            {formatResultRange({
              totalCount,
              page: filters.page,
              pageSize,
              itemCount: events.length,
              nounPlural: "events",
            })}
          </span>
          <div className="ef-summary-strip-actions">
            {!includeProfit ? (
              <s-button variant="primary" icon="money" href={calculateProfitHref}>
                Calculate profit
              </s-button>
            ) : (
              <s-button variant="secondary" icon="money" href={hideProfitHref}>
                Hide profit
              </s-button>
            )}
            {viewMode === "table" ? (
              <ColumnsToggle
                columns={OPTIONAL_EVENT_COLUMNS}
                visibleKeys={visibleExtraCols}
                onToggle={toggleExtraColumn}
                onReset={() => setVisibleExtraCols(new Set())}
              />
            ) : null}
            <div className="ef-segmented" role="group" aria-label="View mode">
              <button
                type="button"
                className={`ef-seg-btn ${viewMode === "table" ? "ef-seg-btn--active" : ""}`}
                onClick={() => setViewMode("table")}
              >
                Table
              </button>
              <button
                type="button"
                className={`ef-seg-btn ${viewMode === "cards" ? "ef-seg-btn--active" : ""}`}
                onClick={() => setViewMode("cards")}
              >
                Cards
              </button>
            </div>
          </div>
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
          <div className="ef-stack-16">
            <s-grid gridTemplateColumns="repeat(auto-fit, minmax(300px, 1fr))" gap="base">
              {events.map((ev, idx) => (
                <div key={ev.id} className="ef-list-card">
                  <s-stack direction="block" gap="small-200">
                    <s-stack direction="inline" justifyContent="space-between" alignItems="start" gap="small-200">
                      <s-stack direction="inline" alignItems="center" gap="small-200">
                        <DateBlockBadge value={ev.eventDate} ianaTimezone={shop.ianaTimezone} />
                        <s-stack direction="block" gap="small-100">
                          <Link
                            to={`/app/events/${ev.id}${includeProfit ? "?profit=1" : ""}`}
                            className="ef-cell-link"
                          >
                            {ev.name}
                          </Link>
                          <s-text color="subdued">
                            #{(filters.page - 1) * pageSize + idx + 1} ·{" "}
                            <DateDisplay value={ev.eventDate} ianaTimezone={shop.ianaTimezone} />
                            {ev.startTimeFormatted ? ` · ${ev.startTimeFormatted}` : ""}
                          </s-text>
                        </s-stack>
                      </s-stack>
                      <EventStatusBadge status={ev.status} />
                    </s-stack>

                    <s-stack direction="inline" alignItems="center" gap="small-200">
                      <InitialsAvatar name={ev.customerName} />
                      <s-text>{ev.customerName}</s-text>
                      <s-badge tone="neutral" icon="calendar">
                        {ev.eventType}
                      </s-badge>
                    </s-stack>

                    <s-stack direction="inline" alignItems="center" gap="base">
                      <s-stack direction="inline" alignItems="center" gap="small-100">
                        <s-icon type="location" size="small" />
                        <s-text color="subdued">{ev.eventLocation || "Location TBD"}</s-text>
                      </s-stack>
                      <s-stack direction="inline" alignItems="center" gap="small-100">
                        <s-icon type="person" size="small" />
                        <s-text color="subdued">{ev.guestCount} guests</s-text>
                      </s-stack>
                    </s-stack>

                    <s-divider />

                    <s-stack direction="inline" justifyContent="space-between" alignItems="center">
                      <s-stack direction="block" gap="small-100">
                        <s-text color="subdued">Selling Amount</s-text>
                        <MoneyDisplay
                          amount={ev.sellingAmount}
                          currencyCode={ev.currencyCode}
                          emphasis="strong"
                        />
                      </s-stack>
                      <s-stack direction="block" gap="small-100">
                        <s-text color="subdued">Actual Expenses</s-text>
                        <MoneyDisplay
                          amount={ev.actualExpenses}
                          currencyCode={ev.currencyCode}
                        />
                      </s-stack>
                      {"profitSummary" in ev && ev.profitSummary ? (
                        <s-stack direction="block" gap="small-100">
                          <s-text color="subdued">{ev.profitSummary.label}</s-text>
                          <s-badge
                            tone={ev.profitSummary.isNegative ? "critical" : "success"}
                            icon={ev.profitSummary.isNegative ? "alert-triangle" : "check-circle"}
                          >
                            <MoneyDisplay
                              amount={ev.profitSummary.amount}
                              currencyCode={ev.currencyCode}
                              emphasis={ev.profitSummary.isNegative ? "negative" : "positive"}
                            />
                          </s-badge>
                        </s-stack>
                      ) : null}
                    </s-stack>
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
          </div>
        ) : (
          <div className="ef-table-wrap ef-table-compact">
            <PaginatedTable
              hasNextPage={hasNextPage}
              hasPreviousPage={hasPreviousPage}
              onNextPage={() => goToPage(filters.page + 1)}
              onPreviousPage={() => goToPage(filters.page - 1)}
            >
              <s-table-header-row>
                <s-table-header>#</s-table-header>
                <s-table-header>Event</s-table-header>
                <s-table-header>Customer</s-table-header>
                {visibleExtraCols.has("eventType") ? <s-table-header>Type</s-table-header> : null}
                <s-table-header>Date</s-table-header>
                {visibleExtraCols.has("startTime") ? <s-table-header>Time</s-table-header> : null}
                {visibleExtraCols.has("eventLocation") ? <s-table-header>Location</s-table-header> : null}
                {visibleExtraCols.has("guestCount") ? <s-table-header format="numeric">Guests</s-table-header> : null}
                <s-table-header format="numeric">Selling Amount</s-table-header>
                {visibleExtraCols.has("actualExpenses") ? (
                  <s-table-header format="numeric">Actual Expenses</s-table-header>
                ) : null}
                {includeProfit ? <s-table-header format="numeric">Profit</s-table-header> : null}
                <s-table-header>Status</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {events.map((ev, idx) => (
                  <s-table-row key={ev.id}>
                    <s-table-cell>
                      <span className="ef-tabular">{(filters.page - 1) * pageSize + idx + 1}</span>
                    </s-table-cell>
                    <s-table-cell>
                      <Link
                        to={`/app/events/${ev.id}${includeProfit ? "?profit=1" : ""}`}
                        className="ef-cell-link ef-cell-truncate"
                      >
                        {ev.name}
                      </Link>
                    </s-table-cell>
                    <s-table-cell>
                      <span className="ef-cell-truncate">{ev.customerName}</span>
                    </s-table-cell>
                    {visibleExtraCols.has("eventType") ? (
                      <s-table-cell>{ev.eventType}</s-table-cell>
                    ) : null}
                    <s-table-cell>
                      <DateDisplay value={ev.eventDate} ianaTimezone={shop.ianaTimezone} />
                    </s-table-cell>
                    {visibleExtraCols.has("startTime") ? (
                      <s-table-cell>{ev.startTimeFormatted || "—"}</s-table-cell>
                    ) : null}
                    {visibleExtraCols.has("eventLocation") ? (
                      <s-table-cell>
                        <span className="ef-cell-truncate">{ev.eventLocation || "TBD"}</span>
                      </s-table-cell>
                    ) : null}
                    {visibleExtraCols.has("guestCount") ? (
                      <s-table-cell>
                        <span className="ef-tabular">{ev.guestCount}</span>
                      </s-table-cell>
                    ) : null}
                    <s-table-cell>
                      <MoneyDisplay
                        amount={ev.sellingAmount}
                        currencyCode={ev.currencyCode}
                        emphasis="strong"
                      />
                    </s-table-cell>
                    {visibleExtraCols.has("actualExpenses") ? (
                      <s-table-cell>
                        <MoneyDisplay amount={ev.actualExpenses} currencyCode={ev.currencyCode} />
                      </s-table-cell>
                    ) : null}
                    {includeProfit && "profitSummary" in ev && ev.profitSummary ? (
                      <s-table-cell>
                        <MoneyDisplay
                          amount={ev.profitSummary.amount}
                          currencyCode={ev.currencyCode}
                          emphasis={ev.profitSummary.isNegative ? "negative" : "positive"}
                        />
                      </s-table-cell>
                    ) : null}
                    <s-table-cell>
                      <EventStatusBadge status={ev.status} />
                    </s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </PaginatedTable>
          </div>
        )}
      </div>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
