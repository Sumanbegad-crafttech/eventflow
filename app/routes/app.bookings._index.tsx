import { useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Link, useFetcher, useLoaderData, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { logPersonalDataAccess } from "../lib/access-log.server";
import { getShopEventLimitStatus } from "../models/billing.server";
import { listBookingsForPage } from "../models/list-queries.server";
import {
  deleteBooking,
  markBookingAsPaid,
  transitionBookingStatus,
} from "../models/booking.server";
import {
  deleteBookingSchema,
  markBookingPaidSchema,
  parseFormWithSchema,
} from "../lib/validation.server";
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

function MarkPaidActionButton({
  bookingId,
  bookingName,
  onSelect,
}: {
  bookingId: string;
  bookingName: string;
  onSelect: (target: { id: string; name: string }) => void;
}) {
  const buttonRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = buttonRef.current;
    if (!el) return;
    const handleClick = () => onSelect({ id: bookingId, name: bookingName });
    el.addEventListener("click", handleClick);
    return () => el.removeEventListener("click", handleClick);
  }, [bookingId, bookingName, onSelect]);

  return (
    <s-button
      ref={buttonRef as never}
      variant="secondary"
      commandFor="quick-mark-paid-booking-modal"
      command="--show"
      onClick={() => onSelect({ id: bookingId, name: bookingName })}
    >
      Mark paid
    </s-button>
  );
}

function DeleteBookingActionButton({
  bookingId,
  bookingName,
  onSelect,
}: {
  bookingId: string;
  bookingName: string;
  onSelect: (target: { id: string; name: string }) => void;
}) {
  const buttonRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = buttonRef.current;
    if (!el) return;
    const handleClick = () => onSelect({ id: bookingId, name: bookingName });
    el.addEventListener("click", handleClick);
    return () => el.removeEventListener("click", handleClick);
  }, [bookingId, bookingName, onSelect]);

  return (
    <s-button
      ref={buttonRef as never}
      variant="tertiary"
      tone="critical"
      commandFor="quick-delete-booking-modal"
      command="--show"
      onClick={() => onSelect({ id: bookingId, name: bookingName })}
    >
      Delete
    </s-button>
  );
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const url = new URL(request.url);
  const deletedNotice = url.searchParams.get("deleted") === "1";
  const q = url.searchParams.get("q")?.trim() ?? "";
  const statusParam = url.searchParams.get("status")?.trim() ?? "";
  const eventType = url.searchParams.get("eventType")?.trim() ?? "";
  const from = url.searchParams.get("from")?.trim() ?? "";
  const to = url.searchParams.get("to")?.trim() ?? "";
  const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);

  const [{ totalCount, bookings }, eventLimitStatus] = await Promise.all([
    listBookingsForPage(
      {
        shopId: shop.id,
        q,
        status: statusParam,
        eventType,
        from,
        to,
        page,
        pageSize: PAGE_SIZE,
      },
      prisma,
    ),
    getShopEventLimitStatus(shop, prisma),
  ]);

  logPersonalDataAccess({
    route: "/app/bookings",
    shopId: shop.id,
    recordCount: bookings.length,
  });

  return {
    shop,
    eventLimitStatus,
    deletedNotice,
    pageSize: PAGE_SIZE,
    filters: { q, status: statusParam, eventType, from, to, page },
    totalCount,
    hasNextPage: page * PAGE_SIZE < totalCount,
    hasPreviousPage: page > 1,
    bookings,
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

  if (intent === "markPaid") {
    const parsed = parseFormWithSchema(formData, markBookingPaidSchema);
    if (!parsed.ok) {
      return Response.json(
        { ok: false, intent, formError: parsed.formError } satisfies ActionResponse,
        { status: 400 },
      );
    }
    const result = await markBookingAsPaid(shop.id, parsed.data.bookingId);
    if (!result.ok) {
      return Response.json(
        { ok: false, intent, formError: result.message } satisfies ActionResponse,
        { status: result.code === "NOT_FOUND" ? 404 : 400 },
      );
    }
    return Response.json({
      ok: true,
      intent,
      toast: result.alreadyPaid
        ? "Booking is already marked as paid."
        : "Booking marked as paid.",
    } satisfies ActionResponse);
  }

  if (intent === "deleteBooking") {
    const parsed = parseFormWithSchema(formData, deleteBookingSchema);
    if (!parsed.ok) {
      return Response.json(
        { ok: false, intent, formError: parsed.formError } satisfies ActionResponse,
        { status: 400 },
      );
    }
    const result = await deleteBooking(shop.id, parsed.data.bookingId);
    if (!result.ok) {
      return Response.json(
        { ok: false, intent, formError: result.message } satisfies ActionResponse,
        { status: result.code === "NOT_FOUND" ? 404 : 409 },
      );
    }
    return Response.json({
      ok: true,
      intent,
      toast: "Booking deleted.",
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
    deletedNotice,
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
  const [markPaidTarget, setMarkPaidTarget] = useState<{ id: string; name: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);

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

  useEffect(() => {
    if (deletedNotice) {
      shopify.toast.show("Booking deleted.");
    }
  }, [deletedNotice, shopify]);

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

      {deletedNotice ? (
        <s-banner tone="success" heading="Booking deleted">
          The booking was removed from EventFlow. Your Shopify order was not changed or refunded.
        </s-banner>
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
              <div className="ef-table-wrap ef-bookings-table-wrap">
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
                        <s-table-cell>
                          <span className="ef-tabular ef-muted">
                            {(filters.page - 1) * pageSize + idx + 1}
                          </span>
                        </s-table-cell>
                        <s-table-cell>
                          <div className="ef-booking-customer-cell">
                            <InitialsAvatar name={b.customerName} />
                            <div className="ef-booking-customer-lines">
                              <Link
                                to={`/app/bookings/${b.id}`}
                                className="ef-booking-customer-name"
                                title={b.customerName}
                              >
                                {b.customerName}
                              </Link>
                              <span
                                className="ef-booking-customer-email"
                                title={b.customerEmail || "No email"}
                              >
                                {b.customerEmail || "No email"}
                              </span>
                            </div>
                          </div>
                        </s-table-cell>
                        <s-table-cell>
                          <span className="ef-booking-order-pill" title={b.orderName}>
                            {b.orderName}
                          </span>
                        </s-table-cell>
                        <s-table-cell>
                          <span className="ef-booking-nowrap">
                            <s-badge tone="neutral" icon="calendar">
                              {b.eventType}
                            </s-badge>
                          </span>
                        </s-table-cell>
                        <s-table-cell>
                          <DateBlockBadge value={b.eventDate} ianaTimezone={shop.ianaTimezone} />
                        </s-table-cell>
                        <s-table-cell>
                          <span className="ef-booking-package" title={b.packageTitle}>
                            {b.packageTitle}
                          </span>
                        </s-table-cell>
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
                          <span className="ef-booking-nowrap">
                            <BookingStatusBadge status={b.status} />
                          </span>
                        </s-table-cell>
                        <s-table-cell>
                          <span className="ef-booking-nowrap">
                            <ShopifyPaymentBadge
                              status={b.financialStatus}
                              amount={b.bookingAmount}
                            />
                          </span>
                        </s-table-cell>
                        <s-table-cell>
                          <div className="ef-booking-actions">
                            {b.status === "PENDING" ? (
                              eventLimitStatus.atEventLimit ? (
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
                              ) : (
                                <s-button
                                  variant="secondary"
                                  icon="check-circle"
                                  disabled={isSubmitting}
                                  onClick={() => {
                                    const fd = new FormData();
                                    fd.set("intent", "confirmBooking");
                                    fd.set("bookingId", b.id);
                                    fetcher.submit(fd, { method: "post" });
                                  }}
                                >
                                  Confirm
                                </s-button>
                              )
                            ) : null}
                            {b.status !== "CANCELLED" &&
                            b.financialStatus?.toUpperCase() === "PENDING" ? (
                              <MarkPaidActionButton
                                bookingId={b.id}
                                bookingName={b.customerName}
                                onSelect={setMarkPaidTarget}
                              />
                            ) : null}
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
                            ) : (
                              <Link
                                to={`/app/bookings/${b.id}`}
                                className="ef-booking-action-edit ef-inline-link"
                              >
                                Edit
                              </Link>
                            )}
                            <DeleteBookingActionButton
                              bookingId={b.id}
                              bookingName={b.customerName}
                              onSelect={setDeleteTarget}
                            />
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

      {eventLimitStatus.atEventLimit ? (
        <ConfirmModal
          id="quick-confirm-booking-modal"
          heading="Event limit reached"
          body={formatEventLimitWarningBody(eventLimitStatus)}
          confirmLabel="Confirm anyway"
          cancelLabel="Cancel"
          primaryLink={{ label: "Upgrade plan", to: "/app/plans" }}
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
      ) : null}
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
      <ConfirmModal
        id="quick-mark-paid-booking-modal"
        heading="Mark booking as paid?"
        body="Mark this booking as paid? This only updates EventFlow. The Shopify order is not changed."
        cancelLabel="Cancel"
        confirmLabel="Mark as paid"
        tone="primary"
        loading={isSubmitting}
        onConfirm={() => {
          if (!markPaidTarget) return;
          const fd = new FormData();
          fd.set("intent", "markPaid");
          fd.set("bookingId", markPaidTarget.id);
          fetcher.submit(fd, { method: "post" });
        }}
      />
      <ConfirmModal
        id="quick-delete-booking-modal"
        heading="Delete booking?"
        body="Delete this booking permanently? This cannot be undone. The Shopify order is not changed or refunded."
        cancelLabel="Cancel"
        confirmLabel="Delete booking"
        tone="critical"
        loading={isSubmitting}
        onConfirm={() => {
          if (!deleteTarget) return;
          const fd = new FormData();
          fd.set("intent", "deleteBooking");
          fd.set("bookingId", deleteTarget.id);
          fetcher.submit(fd, { method: "post" });
        }}
      />
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
