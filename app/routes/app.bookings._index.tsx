import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import type { BookingStatus, Prisma } from "@prisma/client";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { getShopEventLimitStatus } from "../models/billing.server";
import { buildBookingsOrderBy } from "../models/list-queries.server";
import { transitionBookingStatus } from "../models/booking.server";
import { syncRecentShopifyOrders } from "../services/orders.server";
import { BOOKING_STATUS_LABELS } from "../lib/format";
import { formatEventLimitWarningBody } from "../lib/plans";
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
import { BookingStatusBadge, ShopifyPaymentBadge } from "../components/StatusBadge";
import { MoneyDisplay } from "../components/MoneyDisplay";
import { EmptyStateCard } from "../components/EmptyStateCard";
import { FormErrorBanner } from "../components/FormErrorBanner";
import { ConfirmModal } from "../components/ConfirmModal";
import { DateBlockBadge, InitialsAvatar, PageHeaderBand } from "../components/DesignPrimitives";

const PAGE_SIZE = 20;
const VALID_STATUSES = new Set(["PENDING", "CONFIRMED", "CANCELLED"]);
const BOOKING_TABS: StatusTabItem[] = [
  { id: "all", label: "All", params: { status: "" } },
  { id: "PENDING", label: "Pending", params: { status: "PENDING" } },
  { id: "CONFIRMED", label: "Confirmed", params: { status: "CONFIRMED" } },
  { id: "CONVERTED", label: "Converted", params: { status: "CONVERTED" } },
  { id: "CANCELLED", label: "Cancelled", params: { status: "CANCELLED" } },
];

interface ActionResponse {
  ok: boolean;
  intent?: string;
  toast?: string;
  syncSummary?: {
    scannedOrders: number;
    createdBookings: number;
    existingBookings: number;
  };
  formError?: string;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const statusParam = url.searchParams.get("status")?.trim() ?? "";
  const eventType = url.searchParams.get("eventType")?.trim() ?? "";
  const from = url.searchParams.get("from")?.trim() ?? "";
  const to = url.searchParams.get("to")?.trim() ?? "";
  const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
  const orderBy = buildBookingsOrderBy();

  const where: Prisma.BookingWhereInput = { shopId: shop.id };
  if (statusParam === "CONVERTED") {
    where.event = { isNot: null };
  } else if (VALID_STATUSES.has(statusParam)) {
    where.status = statusParam as BookingStatus;
    where.event = null;
  }
  if (eventType) {
    where.eventType = { contains: eventType, mode: "insensitive" };
  }
  if (from || to) {
    where.eventDate = {
      ...(from ? { gte: new Date(`${from}T00:00:00.000Z`) } : {}),
      ...(to ? { lte: new Date(`${to}T23:59:59.999Z`) } : {}),
    };
  }
  if (q) {
    where.OR = [
      { customerName: { contains: q, mode: "insensitive" } },
      { customerEmail: { contains: q, mode: "insensitive" } },
      { customerPhone: { contains: q, mode: "insensitive" } },
      { shopifyOrder: { orderName: { contains: q, mode: "insensitive" } } },
    ];
  }

  const [totalCount, bookings, eventLimitStatus] = await Promise.all([
    prisma.booking.count({ where }),
    prisma.booking.findMany({
      where,
      orderBy,
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: {
        shopifyOrder: { select: { orderName: true, financialStatus: true } },
        event: { select: { id: true } },
      },
    }),
    getShopEventLimitStatus(shop, prisma),
  ]);

  return {
    shop,
    eventLimitStatus,
    pageSize: PAGE_SIZE,
    filters: { q, status: statusParam, eventType, from, to, page },
    totalCount,
    hasNextPage: page * PAGE_SIZE < totalCount,
    hasPreviousPage: page > 1,
    bookings: bookings.map((b) => ({
      id: b.id,
      orderName: b.shopifyOrder?.orderName ?? "Manual / Dev",
      financialStatus: b.shopifyOrder?.financialStatus ?? null,
      customerName: b.customerName,
      customerEmail: b.customerEmail,
      eventType: b.eventType,
      eventDate: b.eventDate?.toISOString() ?? null,
      packageTitle: b.packageTitle,
      bookingAmount: b.bookingAmount.toFixed(2),
      currencyCode: b.currencyCode,
      status: b.status,
      hasMissingDetails: b.hasMissingDetails,
      eventId: b.event?.id ?? null,
    })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, admin } = await requireAuthenticatedShop(request);
  const formData = await request.formData();
  const intent = String(formData.get("intent") ?? "");

  if (intent === "syncOrders") {
    try {
      const summary = await syncRecentShopifyOrders({
        shopDomain: shop.shopDomain,
        admin,
      });
      return Response.json({
        ok: true,
        intent,
        syncSummary: summary,
        toast: `Synced ${summary.scannedOrders} orders: ${summary.createdBookings} new booking(s), ${summary.existingBookings} already existed.`,
      } satisfies ActionResponse);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to sync orders from Shopify.";
      return Response.json(
        { ok: false, intent, formError: message } satisfies ActionResponse,
        { status: 500 },
      );
    }
  }

  if (intent === "confirmBooking") {
    const bookingId = String(formData.get("bookingId") ?? "").trim();
    const result = await transitionBookingStatus(shop.id, bookingId, "CONFIRMED");
    if (!result.ok) {
      return Response.json(
        { ok: false, intent, formError: result.message } satisfies ActionResponse,
        { status: result.code === "NOT_FOUND" ? 404 : 400 },
      );
    }
    return Response.json({
      ok: true,
      intent,
      toast: "Booking confirmed.",
    } satisfies ActionResponse);
  }

  if (intent === "cancelBooking") {
    const bookingId = String(formData.get("bookingId") ?? "").trim();
    const result = await transitionBookingStatus(shop.id, bookingId, "CANCELLED");
    if (!result.ok) {
      return Response.json(
        { ok: false, intent, formError: result.message } satisfies ActionResponse,
        { status: result.code === "NOT_FOUND" ? 404 : 400 },
      );
    }
    return Response.json({
      ok: true,
      intent,
      toast: "Booking cancelled (Shopify order unchanged).",
    } satisfies ActionResponse);
  }

  return Response.json(
    { ok: false, formError: "Unsupported action." } satisfies ActionResponse,
    { status: 400 },
  );
};

export default function BookingsListPage() {
  const {
    shop,
    eventLimitStatus,
    pageSize,
    filters,
    totalCount,
    hasNextPage,
    hasPreviousPage,
    bookings,
  } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const fetcher = useFetcher<ActionResponse>();
  const shopify = useAppBridge();

  const [typeFilter, setTypeFilter] = useState(filters.eventType);
  const [fromFilter, setFromFilter] = useState(filters.from);
  const [toFilter, setToFilter] = useState(filters.to);
  const [confirmTarget, setConfirmTarget] = useState<{ id: string; name: string } | null>(null);
  const [cancelTarget, setCancelTarget] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    setTypeFilter(filters.eventType);
    setFromFilter(filters.from);
    setToFilter(filters.to);
  }, [filters.eventType, filters.from, filters.to]);

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok && fetcher.data.toast) {
      shopify.toast.show(fetcher.data.toast);
    }
  }, [fetcher.state, fetcher.data, shopify]);

  const isSubmitting = fetcher.state !== "idle";

  const goToPage = (targetPage: number) => {
    const params = new URLSearchParams();
    if (filters.q) params.set("q", filters.q);
    if (filters.status) params.set("status", filters.status);
    if (filters.eventType) params.set("eventType", filters.eventType);
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    params.set("page", String(targetPage));
    navigate(`/app/bookings?${params.toString()}`);
  };

  const hasActiveFilters = Boolean(
    filters.q ||
      filters.status ||
      filters.eventType ||
      filters.from ||
      filters.to,
  );
  const extraFilterCount = countActiveExtraFilters([
    filters.eventType,
    filters.from,
    filters.to,
  ]);
  const activeTabId = findActiveTabId(BOOKING_TABS, { status: filters.status }) ?? "all";
  const chips: ActiveFilterChip[] = [
    ...(filters.q ? [{ key: "q", label: "Search", valueLabel: filters.q, clearKeys: ["q"] }] : []),
    ...(filters.status
      ? [
          {
            key: "status",
            label: "Status",
            valueLabel:
              filters.status === "CONVERTED"
                ? "Converted"
                : (BOOKING_STATUS_LABELS[filters.status] ?? filters.status),
            clearKeys: ["status"],
          },
        ]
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
    <s-page heading="Bookings" inlineSize="large">
      {fetcher.data && !fetcher.data.ok ? (
        <FormErrorBanner message={fetcher.data.formError} />
      ) : null}

      {fetcher.data?.ok && fetcher.data.syncSummary ? (
        <s-banner tone="success" heading="Shopify order sync complete">
          Scanned {fetcher.data.syncSummary.scannedOrders} recent order(s): created{" "}
          {fetcher.data.syncSummary.createdBookings} new booking(s), skipped{" "}
          {fetcher.data.syncSummary.existingBookings} already synced booking(s).
        </s-banner>
      ) : null}

      <s-stack direction="block" gap="base">
        <PageHeaderBand
          eyebrow="Bookings"
          title="Bookings Pipeline"
          subtitle="Sync Shopify storefront orders, verify payment status, and confirm bookings ready for events"
          primaryAction={{
            label: "Sync Shopify orders",
            icon: "refresh",
            loading: isSubmitting,
            onClick: () => {
              const fd = new FormData();
              fd.set("intent", "syncOrders");
              fetcher.submit(fd, { method: "post" });
            },
          }}
        />

        <ListFiltersBar
          action="/app/bookings"
          searchPlaceholder="Search customer, email, phone, or order..."
          searchValue={filters.q}
          clearHref="/app/bookings"
          hasActiveFilters={hasActiveFilters}
          tabs={BOOKING_TABS}
          activeTabId={activeTabId}
          hiddenParams={{ status: filters.status }}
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
            placeholder="e.g. Wedding"
            value={typeFilter}
            onValueChange={setTypeFilter}
          />
          <FilterDateField
            name="from"
            label="Event From"
            value={fromFilter}
            committedValue={filters.from}
            onValueChange={setFromFilter}
          />
          <FilterDateField
            name="to"
            label="Event To"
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
                  itemCount: bookings.length,
                  nounPlural: "bookings",
                })}
              </s-text>
            </div>

            {bookings.length === 0 ? (
              <EmptyStateCard
                heading="No bookings found"
                subheading={
                  hasActiveFilters
                    ? "No bookings match your current search or filter criteria."
                    : "Eligible Shopify orders placed through the EventFlow storefront booking form will appear here."
                }
                actionLabel={hasActiveFilters ? "Clear filters" : undefined}
                actionHref={hasActiveFilters ? "/app/bookings" : undefined}
                tone="accent"
              />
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
                    <s-table-header>Customer</s-table-header>
                    <s-table-header>Shopify Order</s-table-header>
                    <s-table-header>Event Type</s-table-header>
                    <s-table-header>Event Date</s-table-header>
                    <s-table-header>Package</s-table-header>
                    <s-table-header format="numeric">Amount</s-table-header>
                    <s-table-header>Booking Status</s-table-header>
                    <s-table-header>Payment Status</s-table-header>
                    <s-table-header format="numeric">Action</s-table-header>
                  </s-table-header-row>
                  <s-table-body>
                    {bookings.map((b, idx) => (
                      <s-table-row key={b.id}>
                        <s-table-cell>{(filters.page - 1) * pageSize + idx + 1}</s-table-cell>
                        <s-table-cell>
                          <s-stack direction="inline" alignItems="center" gap="small-200">
                            <InitialsAvatar name={b.customerName} />
                            <s-stack direction="block" gap="small-100">
                              <s-link href={`/app/bookings/${b.id}`}>{b.customerName}</s-link>
                              <s-text color="subdued">{b.customerEmail || "No email"}</s-text>
                            </s-stack>
                          </s-stack>
                        </s-table-cell>
                        <s-table-cell>
                          <s-badge tone="neutral" icon="order">
                            {b.orderName}
                          </s-badge>
                        </s-table-cell>
                        <s-table-cell>
                          <s-badge tone="neutral" icon="calendar">
                            {b.eventType}
                          </s-badge>
                        </s-table-cell>
                        <s-table-cell>
                          <DateBlockBadge value={b.eventDate} ianaTimezone={shop.ianaTimezone} />
                        </s-table-cell>
                        <s-table-cell>{b.packageTitle}</s-table-cell>
                        <s-table-cell>
                          <div className="ef-cell-numeric">
                            <MoneyDisplay
                              amount={b.bookingAmount}
                              currencyCode={b.currencyCode}
                              emphasis="strong"
                            />
                          </div>
                        </s-table-cell>
                        <s-table-cell>
                          <BookingStatusBadge status={b.status} />
                        </s-table-cell>
                        <s-table-cell>
                          <ShopifyPaymentBadge status={b.financialStatus} />
                        </s-table-cell>
                        <s-table-cell>
                          <div className="ef-booking-actions">
                            <span className="ef-booking-action-confirm">
                              {b.status === "PENDING" ? (
                                <s-button
                                  variant="secondary"
                                  icon="check-circle"
                                  commandFor="quick-confirm-booking-modal"
                                  command="--show"
                                  onClick={() =>
                                    setConfirmTarget({ id: b.id, name: b.customerName })
                                  }
                                >
                                  Confirm
                                </s-button>
                              ) : null}
                            </span>
                            <span className="ef-booking-action-slot1">
                              {b.status === "PENDING" || b.status === "CONFIRMED" ? (
                                <s-button
                                  variant="tertiary"
                                  tone="critical"
                                  commandFor="quick-cancel-booking-modal"
                                  command="--show"
                                  onClick={() =>
                                    setCancelTarget({ id: b.id, name: b.customerName })
                                  }
                                >
                                  Cancel
                                </s-button>
                              ) : null}
                            </span>
                            <span className="ef-booking-action-slot2">
                              {b.status === "CANCELLED" ? (
                                <s-link href={`/app/bookings/${b.id}`}>Edit</s-link>
                              ) : (
                                <s-link href={`/app/bookings/${b.id}`}>Details</s-link>
                              )}
                            </span>
                          </div>
                        </s-table-cell>
                      </s-table-row>
                    ))}
                  </s-table-body>
                </PaginatedTable>
              </div>
            )}
          </s-stack>
        </section>
      </s-stack>

      <ConfirmModal
        id="quick-confirm-booking-modal"
        heading={
          eventLimitStatus.atEventLimit ? "Event limit reached" : "Confirm Booking"
        }
        body={
          eventLimitStatus.atEventLimit
            ? formatEventLimitWarningBody(eventLimitStatus)
            : confirmTarget
              ? `Confirm booking for ${confirmTarget.name}? Once confirmed, you can convert it into an event.`
              : "Confirm this booking?"
        }
        confirmLabel={
          eventLimitStatus.atEventLimit ? "Confirm anyway" : "Confirm Booking"
        }
        cancelLabel="Cancel"
        primaryLink={
          eventLimitStatus.atEventLimit
            ? { label: "Upgrade plan", to: "/app/plans" }
            : undefined
        }
        tone="primary"
        loading={isSubmitting}
        onConfirm={() => {
          if (!confirmTarget) return;
          const fd = new FormData();
          fd.set("intent", "confirmBooking");
          fd.set("bookingId", confirmTarget.id);
          fetcher.submit(fd, { method: "post" });
        }}
      />
      <ConfirmModal
        id="quick-cancel-booking-modal"
        heading="Cancel this booking?"
        body="This will mark the booking as cancelled in EventFlow. Your Shopify order will not be changed or refunded. You can re-accept it later."
        cancelLabel="Keep booking"
        confirmLabel="Yes, cancel booking"
        tone="critical"
        loading={isSubmitting}
        onConfirm={() => {
          if (!cancelTarget) return;
          const fd = new FormData();
          fd.set("intent", "cancelBooking");
          fd.set("bookingId", cancelTarget.id);
          fetcher.submit(fd, { method: "post" });
        }}
      />
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
