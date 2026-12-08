import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import type { Prisma, VendorCategory } from "@prisma/client";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { VENDOR_CATEGORY_LABELS } from "../lib/format";
import { ListFiltersBar } from "../components/ListFiltersBar";
import { VendorCategoryBadge } from "../components/StatusBadge";
import { MoneyDisplay } from "../components/MoneyDisplay";
import { EmptyStateCard } from "../components/EmptyStateCard";

const PAGE_SIZE = 20;
const VALID_CATEGORIES = new Set(Object.keys(VENDOR_CATEGORY_LABELS));

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const categoryParam = url.searchParams.get("category")?.trim() ?? "";
  const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);

  const where: Prisma.VendorWhereInput = { shopId: shop.id };
  if (VALID_CATEGORIES.has(categoryParam)) {
    where.serviceCategory = categoryParam as VendorCategory;
  }
  if (q) {
    where.OR = [
      { vendorName: { contains: q, mode: "insensitive" } },
      { businessName: { contains: q, mode: "insensitive" } },
      { contactNumber: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } },
    ];
  }

  const [totalCount, vendors] = await Promise.all([
    prisma.vendor.count({ where }),
    prisma.vendor.findMany({
      where,
      orderBy: { vendorName: "asc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: {
        eventVendors: {
          include: { event: { select: { id: true, name: true } } },
        },
      },
    }),
  ]);

  return {
    shop,
    filters: { q, category: categoryParam, page },
    totalCount,
    hasNextPage: page * PAGE_SIZE < totalCount,
    hasPreviousPage: page > 1,
    vendors: vendors.map((v) => ({
      id: v.id,
      vendorName: v.vendorName,
      businessName: v.businessName,
      contactNumber: v.contactNumber,
      email: v.email,
      serviceCategory: v.serviceCategory,
      charges: v.charges.toFixed(2),
      currencyCode: v.currencyCode,
      assignedEvents: v.eventVendors.map((ev) => ({
        id: ev.event.id,
        name: ev.event.name,
      })),
    })),
  };
};

export default function VendorsPage() {
  const { filters, totalCount, hasNextPage, hasPreviousPage, vendors } =
    useLoaderData<typeof loader>();
  const navigate = useNavigate();

  const goToPage = (targetPage: number) => {
    const params = new URLSearchParams();
    if (filters.q) params.set("q", filters.q);
    if (filters.category) params.set("category", filters.category);
    params.set("page", String(targetPage));
    navigate(`/app/vendors?${params.toString()}`);
  };

  const hasActiveFilters = Boolean(filters.q || filters.category);

  return (
    <s-page heading="Vendors" inlineSize="large">
      <s-section>
        <s-stack direction="block" gap="base">
          <ListFiltersBar
            action="/app/vendors"
            searchPlaceholder="Search name, business, phone, or email..."
            searchValue={filters.q}
            clearHref="/app/vendors"
            hasActiveFilters={hasActiveFilters}
          >
            <s-select name="category" label="Service Category" value={filters.category}>
              <s-option value="">All categories</s-option>
              {Object.entries(VENDOR_CATEGORY_LABELS).map(([val, label]) => (
                <s-option key={val} value={val}>
                  {label}
                </s-option>
              ))}
            </s-select>
          </ListFiltersBar>

          <s-text color="subdued">Showing {vendors.length} of {totalCount} vendors</s-text>

          {vendors.length === 0 ? (
            <EmptyStateCard
              heading="No vendors found"
              subheading={
                hasActiveFilters
                  ? "No vendors match your search or category filter."
                  : "Vendor directory creation and editing will be activated in Phase 4."
              }
              actionLabel={hasActiveFilters ? "Clear filters" : undefined}
              actionHref={hasActiveFilters ? "/app/vendors" : undefined}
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
                <s-table-header>Vendor Name</s-table-header>
                <s-table-header>Business Name</s-table-header>
                <s-table-header>Category</s-table-header>
                <s-table-header>Contact</s-table-header>
                <s-table-header>Standard Charges</s-table-header>
                <s-table-header>Assigned Events</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {vendors.map((v) => (
                  <s-table-row key={v.id}>
                    <s-table-cell>{v.vendorName}</s-table-cell>
                    <s-table-cell>{v.businessName}</s-table-cell>
                    <s-table-cell>
                      <VendorCategoryBadge category={v.serviceCategory} />
                    </s-table-cell>
                    <s-table-cell>
                      <s-stack direction="block" gap="small-100">
                        <s-text>{v.contactNumber}</s-text>
                        {v.email ? <s-text color="subdued">{v.email}</s-text> : null}
                      </s-stack>
                    </s-table-cell>
                    <s-table-cell>
                      <MoneyDisplay amount={v.charges} currencyCode={v.currencyCode} />
                    </s-table-cell>
                    <s-table-cell>
                      {v.assignedEvents.length === 0 ? (
                        <s-text color="subdued">Unassigned</s-text>
                      ) : (
                        <s-stack direction="block" gap="small-100">
                          {v.assignedEvents.map((ev) => (
                            <s-link key={ev.id} href={`/app/events/${ev.id}`}>
                              {ev.name}
                            </s-link>
                          ))}
                        </s-stack>
                      )}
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
