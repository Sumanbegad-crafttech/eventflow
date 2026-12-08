import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { redirect, useFetcher, useLoaderData, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import type { BookingStatus, Prisma } from "@prisma/client";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { createDevTestBooking } from "../models/booking.server";
import { syncRecentShopifyOrders } from "../services/orders.server";
import { BOOKING_STATUS_LABELS } from "../lib/format";
import { ListFiltersBar } from "../components/ListFiltersBar";
import { BookingStatusBadge, ShopifyPaymentBadge } from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { MoneyDisplay } from "../components/MoneyDisplay";
import { EmptyStateCard } from "../components/EmptyStateCard";
import { FormErrorBanner } from "../components/FormErrorBanner";

const PAGE_SIZE = 20;
const VALID_STATUSES = new Set(["PENDING", "CONFIRMED", "CANCELLED"]);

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

  const where: Prisma.BookingWhereInput = { shopId: shop.id };
  if (VALID_STATUSES.has(statusParam)) {
    where.status = statusParam as BookingStatus;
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

  const [totalCount, bookings] = await Promise.all([
    prisma.booking.count({ where }),
    prisma.booking.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: {
        shopifyOrder: { select: { orderName: true, financialStatus: true } },
        event: { select: { id: true } },
      },
    }),
  ]);

  return {
    shop,
    isDevMode: process.env.NODE_ENV === "development",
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

  if (intent === "createDevTestBooking") {
    if (process.env.NODE_ENV !== "development") {
      throw new Response("Forbidden", { status: 403 });
    }
    if (!shop.currencyCode) {
      return Response.json(
        { ok: false, formError: "Store currency not synced yet. Reload first." } satisfies ActionResponse,
        { status: 400 },
      );
    }
    const booking = await createDevTestBooking(shop.id, shop.currencyCode);
    return redirect(`/app/bookings/${booking.id}`);
  }

  return Response.json(
    { ok: false, formError: "Unsupported action." } satisfies ActionResponse,
    { status: 400 },
  );
};

export default function BookingsListPage() {
  const { shop, isDevMode, filters, totalCount, hasNextPage, hasPreviousPage, bookings } =
    useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const fetcher = useFetcher<ActionResponse>();
  const shopify = useAppBridge();

  const [statusFilter, setStatusFilter] = useState(filters.status);
  const [typeFilter, setTypeFilter] = useState(filters.eventType);
  const [fromFilter, setFromFilter] = useState(filters.from);
  const [toFilter, setToFilter] = useState(filters.to);

  useEffect(() => {
    setStatusFilter(filters.status);
    setTypeFilter(filters.eventType);
    setFromFilter(filters.from);
    setToFilter(filters.to);
  }, [filters.status, filters.eventType, filters.from, filters.to]);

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
    filters.q || filters.status || filters.eventType || filters.from || filters.to,
  );

  return (
    <s-page heading="Bookings" inlineSize="large">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={() => {
          const fd = new FormData();
          fd.set("intent", "syncOrders");
          fetcher.submit(fd, { method: "post" });
        }}
        {...(isSubmitting ? { loading: true } : {})}
      >
        Sync Shopify orders
      </s-button>
      {isDevMode ? (
        <s-button
          slot="secondary-actions"
          variant="secondary"
          onClick={() => {
            const fd = new FormData();
            fd.set("intent", "createDevTestBooking");
            fetcher.submit(fd, { method: "post" });
          }}
          {...(isSubmitting ? { loading: true } : {})}
        >
          Create Dev Test Booking
        </s-button>
      ) : null}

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

      <s-section>
        <s-stack direction="block" gap="base">
          <ListFiltersBar
            action="/app/bookings"
            searchPlaceholder="Search customer, email, phone, or order..."
            searchValue={filters.q}
            clearHref="/app/bookings"
            hasActiveFilters={hasActiveFilters}
          >
            <input type="hidden" name="status" value={statusFilter} />
            <input type="hidden" name="eventType" value={typeFilter} />
            <input type="hidden" name="from" value={fromFilter} />
            <input type="hidden" name="to" value={toFilter} />
            <s-select
              label="Booking Status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.currentTarget.value ?? "")}
            >
              <s-option value="">All statuses</s-option>
              {Object.entries(BOOKING_STATUS_LABELS).map(([val, label]) => (
                <s-option key={val} value={val}>
                  {label}
                </s-option>
              ))}
            </s-select>
            <s-text-field
              label="Event Type"
              autocomplete="off"
              placeholder="e.g. Wedding"
              value={typeFilter}
              onInput={(e) => setTypeFilter(e.currentTarget.value ?? "")}
            />
            <s-date-field
              label="Event From"
              value={fromFilter}
              onChange={(e) => setFromFilter(e.currentTarget.value ?? "")}
            />
            <s-date-field
              label="Event To"
              value={toFilter}
              onChange={(e) => setToFilter(e.currentTarget.value ?? "")}
            />
          </ListFiltersBar>

          <s-text color="subdued">Showing {bookings.length} of {totalCount} bookings</s-text>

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
            />
          ) : (
            <s-table
              variant="auto"
              paginate
              hasNextPage={hasNextPage}
              hasPreviousPage={hasPreviousPage}
              onNextPage={() => goToPage(filters.page + 1)}
              onPreviousPage={() => goToPage(filters.page - 1)}
            >
              <s-table-header-row>
                <s-table-header>Customer</s-table-header>
                <s-table-header>Shopify Order</s-table-header>
                <s-table-header>Event Type</s-table-header>
                <s-table-header>Event Date</s-table-header>
                <s-table-header>Package</s-table-header>
                <s-table-header>Amount</s-table-header>
                <s-table-header>Booking Status</s-table-header>
                <s-table-header>Payment Status</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {bookings.map((b) => (
                  <s-table-row key={b.id}>
                    <s-table-cell>
                      <s-stack direction="block" gap="small-100">
                        <s-link href={`/app/bookings/${b.id}`}>{b.customerName}</s-link>
                        <s-text color="subdued">{b.customerEmail}</s-text>
                      </s-stack>
                    </s-table-cell>
                    <s-table-cell>{b.orderName}</s-table-cell>
                    <s-table-cell>{b.eventType}</s-table-cell>
                    <s-table-cell>
                      <DateDisplay value={b.eventDate} ianaTimezone={shop.ianaTimezone} />
                    </s-table-cell>
                    <s-table-cell>{b.packageTitle}</s-table-cell>
                    <s-table-cell>
                      <MoneyDisplay amount={b.bookingAmount} currencyCode={b.currencyCode} />
                    </s-table-cell>
                    <s-table-cell>
                      <BookingStatusBadge status={b.status} />
                    </s-table-cell>
                    <s-table-cell>
                      <ShopifyPaymentBadge status={b.financialStatus} />
                    </s-table-cell>
                  </s-table-row>
                ))}
              </s-table-body>
            </s-table>
          )}
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
