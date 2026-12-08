import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import type { BookingStatus, Prisma } from "@prisma/client";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { BOOKING_STATUS_LABELS } from "../lib/format";
import { ListFiltersBar } from "../components/ListFiltersBar";
import { BookingStatusBadge, ShopifyPaymentBadge } from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { MoneyDisplay } from "../components/MoneyDisplay";
import { EmptyStateCard } from "../components/EmptyStateCard";

const PAGE_SIZE = 20;
const VALID_STATUSES = new Set(["PENDING", "CONFIRMED", "CANCELLED"]);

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
    filters: { q, status: statusParam, eventType, from, to, page },
    totalCount,
    hasNextPage: page * PAGE_SIZE < totalCount,
    hasPreviousPage: page > 1,
    bookings: bookings.map((b) => ({
      id: b.id,
      orderName: b.shopifyOrder?.orderName ?? "Manual",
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

export default function BookingsListPage() {
  const { shop, filters, totalCount, hasNextPage, hasPreviousPage, bookings } =
    useLoaderData<typeof loader>();
  const navigate = useNavigate();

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
      <s-section>
        <s-stack direction="block" gap="base">
          <ListFiltersBar
            action="/app/bookings"
            searchPlaceholder="Search customer, email, phone, or order..."
            searchValue={filters.q}
            clearHref="/app/bookings"
            hasActiveFilters={hasActiveFilters}
          >
            <s-select
              name="status"
              label="Booking Status"
              value={filters.status}
            >
              <s-option value="">All statuses</s-option>
              {Object.entries(BOOKING_STATUS_LABELS).map(([val, label]) => (
                <s-option key={val} value={val}>
                  {label}
                </s-option>
              ))}
            </s-select>
            <s-text-field
              name="eventType"
              label="Event Type"
              placeholder="e.g. Wedding"
              defaultValue={filters.eventType}
            />
            <s-date-field
              name="from"
              label="Event From"
              defaultValue={filters.from}
            />
            <s-date-field
              name="to"
              label="Event To"
              defaultValue={filters.to}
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
