import { useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import type { Prisma, VendorCategory } from "@prisma/client";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import {
  buildShopPlanContext,
  getShopActiveUsage,
  PlanLimitError,
} from "../models/billing.server";
import { buildVendorsOrderBy } from "../models/list-queries.server";
import { createVendor, deleteVendor, updateVendor } from "../models/vendor.server";
import { parseFormWithSchema, vendorFormSchema } from "../lib/validation.server";
import { formatMoney, VENDOR_CATEGORY_LABELS } from "../lib/format";
import { calculateVendorPendingSummary } from "../lib/finance.server";
import { FilterSelectField, ListFiltersBar } from "../components/ListFiltersBar";
import {
  countActiveExtraFilters,
  findActiveTabId,
  formatResultRange,
  type ActiveFilterChip,
  type StatusTabItem,
} from "../lib/filter-controls";
import { PaginatedTable } from "../components/PaginatedTable";
import { AvailabilityBadge, VendorCategoryBadge } from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { MoneyDisplay } from "../components/MoneyDisplay";
import { EmptyStateCard } from "../components/EmptyStateCard";
import { FormErrorBanner } from "../components/FormErrorBanner";
import { ConfirmModal } from "../components/ConfirmModal";
import { CopyContactButton } from "../components/CopyContactButton";
import { InitialsAvatar, PageHeaderBand, SectionHeader } from "../components/DesignPrimitives";
import { LimitReachedBanner, LockedInlineCue } from "../components/PlanLock";

const PAGE_SIZE = 20;
const VALID_CATEGORIES = new Set(Object.keys(VENDOR_CATEGORY_LABELS));
const VENDOR_TABS: StatusTabItem[] = [
  { id: "all", label: "All", params: { status: "" } },
  { id: "FREE", label: "Free", params: { status: "FREE" } },
  { id: "BOOKED", label: "Booked", params: { status: "BOOKED" } },
  { id: "PENDING_PAYMENTS", label: "Pending Payments", params: { status: "PENDING_PAYMENTS" } },
];
const VENDOR_STATUS_LABELS: Record<string, string> = {
  FREE: "Free",
  BOOKED: "Booked",
  PENDING_PAYMENTS: "Pending Payments",
};

interface ActionResponse {
  ok: boolean;
  intent?: string;
  toast?: string;
  formError?: string;
  fieldErrors?: Record<string, string>;
  upgradeUrl?: string;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const planContext = buildShopPlanContext(shop);
  const canUseAvailability = planContext.features.vendorAvailability;
  const canUseAdvancedMoney = planContext.features.advancedMoney;

  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const categoryParam = url.searchParams.get("category")?.trim() ?? "";
  const rawStatusParam = url.searchParams.get("status")?.trim() ?? "";
  const statusParam =
    (rawStatusParam === "FREE" || rawStatusParam === "BOOKED") && !canUseAvailability
      ? ""
      : rawStatusParam === "PENDING_PAYMENTS" && !canUseAdvancedMoney
        ? ""
        : rawStatusParam;
  const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);

  const where: Prisma.VendorWhereInput = { shopId: shop.id };
  if (VALID_CATEGORIES.has(categoryParam)) {
    where.serviceCategory = categoryParam as VendorCategory;
  }
  if (statusParam === "BOOKED") {
    where.eventVendors = {
      some: { event: { status: { notIn: ["CANCELLED", "COMPLETED"] } } },
    };
  } else if (statusParam === "FREE") {
    where.eventVendors = {
      none: { event: { status: { notIn: ["CANCELLED", "COMPLETED"] } } },
    };
  }
  if (q) {
    where.OR = [
      { vendorName: { contains: q, mode: "insensitive" } },
      { businessName: { contains: q, mode: "insensitive" } },
      { contactNumber: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } },
    ];
  }

  const isPendingPaymentsFilter = statusParam === "PENDING_PAYMENTS";
  const vendorsInclude = {
    eventVendors: {
      orderBy: { event: { eventDate: "asc" } as const },
      include: {
        event: {
          select: { id: true, name: true, eventDate: true, status: true },
        },
        expenses: {
          select: { amount: true },
        },
      },
    },
  };

  const [rawTotalCount, rawVendors] = isPendingPaymentsFilter
    ? await prisma.vendor
        .findMany({
          where,
          orderBy: buildVendorsOrderBy(),
          include: vendorsInclude,
        })
        .then((rows) => [rows.length, rows] as const)
    : await Promise.all([
        prisma.vendor.count({ where }),
        prisma.vendor.findMany({
          where,
          orderBy: buildVendorsOrderBy(),
          skip: (page - 1) * PAGE_SIZE,
          take: PAGE_SIZE,
          include: vendorsInclude,
        }),
      ]);

  const mappedVendors = rawVendors.map((v) => {
    const bookedEvents = canUseAvailability
      ? v.eventVendors
          .filter((ev) => ev.event.status !== "CANCELLED")
          .map((ev) => ({
            id: ev.event.id,
            name: ev.event.name,
            eventDate: ev.event.eventDate.toISOString(),
            status: ev.event.status,
          }))
      : [];
    const cancelledEvents = canUseAvailability
      ? v.eventVendors
          .filter((ev) => ev.event.status === "CANCELLED")
          .map((ev) => ({
            id: ev.event.id,
            name: ev.event.name,
            eventDate: ev.event.eventDate.toISOString(),
          }))
      : [];
    const isBooked = canUseAvailability
      ? bookedEvents.some((ev) => ev.status !== "COMPLETED")
      : false;

    const pendingSummary = canUseAdvancedMoney
      ? calculateVendorPendingSummary(
          v.eventVendors
            .filter((ev) => ev.event.status !== "CANCELLED")
            .map((ev) => ({
              agreedCharge: ev.agreedCharge,
              vendorCharges: v.charges,
              expenseAmounts: ev.expenses.map((ex) => ex.amount),
            })),
        )
      : { pendingAmount: null as string | null, hasPendingPayment: false };

    return {
      id: v.id,
      vendorName: v.vendorName,
      businessName: v.businessName,
      contactNumber: v.contactNumber,
      email: v.email ?? "",
      serviceCategory: v.serviceCategory,
      charges: v.charges.toFixed(2),
      currencyCode: v.currencyCode,
      notes: v.notes ?? "",
      isBooked,
      pendingAmount: pendingSummary.pendingAmount,
      hasPendingPayment: pendingSummary.hasPendingPayment,
      bookedEvents,
      cancelledEvents,
    };
  });

  const filteredVendors = isPendingPaymentsFilter
    ? mappedVendors.filter((v) => v.hasPendingPayment)
    : mappedVendors;
  const totalCount = isPendingPaymentsFilter ? filteredVendors.length : rawTotalCount;
  const vendors = isPendingPaymentsFilter
    ? filteredVendors.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
    : filteredVendors;
  const usage = await getShopActiveUsage(shop.id, planContext.planKey, prisma);

  return {
    shop,
    planContext,
    vendorsUsage: usage.vendorsProgress,
    pageSize: PAGE_SIZE,
    filters: { q, category: categoryParam, status: statusParam, page },
    totalCount,
    hasNextPage: page * PAGE_SIZE < totalCount,
    hasPreviousPage: page > 1,
    vendors,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const formData = await request.formData();
  const intent = String(formData.get("intent") ?? "");

  if (intent === "delete") {
    const vendorId = String(formData.get("vendorId") ?? "").trim();
    if (!vendorId) {
      return Response.json(
        { ok: false, intent, formError: "Missing vendor ID." } satisfies ActionResponse,
        { status: 400 },
      );
    }
    const result = await deleteVendor(shop.id, vendorId);
    if (result.status === "not_found") {
      return Response.json(
        { ok: false, intent, formError: "Vendor not found." } satisfies ActionResponse,
        { status: 404 },
      );
    }
    if (result.status === "assigned") {
      return Response.json(
        {
          ok: false,
          intent,
          formError: `Cannot delete this vendor because they are assigned to ${result.assignmentCount} event(s). Remove them from those events first.`,
        } satisfies ActionResponse,
        { status: 400 },
      );
    }
    return Response.json({
      ok: true,
      intent,
      toast: "Vendor deleted.",
    } satisfies ActionResponse);
  }

  const parsed = parseFormWithSchema(formData, vendorFormSchema);
  if (!parsed.ok) {
    return Response.json(
      {
        ok: false,
        intent,
        formError: parsed.formError,
        fieldErrors: parsed.fieldErrors,
      } satisfies ActionResponse,
      { status: 400 },
    );
  }

  if (intent === "create") {
    if (!shop.currencyCode) {
      return Response.json(
        {
          ok: false,
          intent,
          formError: "Store currency is not synced yet. Reload the page and try again.",
        } satisfies ActionResponse,
        { status: 400 },
      );
    }
    try {
      await createVendor(shop.id, shop.currencyCode, parsed.data);
      return Response.json({
        ok: true,
        intent,
        toast: "Vendor added.",
      } satisfies ActionResponse);
    } catch (error) {
      if (error instanceof PlanLimitError) {
        return Response.json(
          {
            ok: false,
            intent,
            formError: error.message,
            upgradeUrl: error.upgradeUrl,
          } satisfies ActionResponse,
          { status: 403 },
        );
      }
      throw error;
    }
  }

  if (intent === "update") {
    const vendorId = String(formData.get("vendorId") ?? "").trim();
    if (!vendorId) {
      return Response.json(
        { ok: false, intent, formError: "Missing vendor ID." } satisfies ActionResponse,
        { status: 400 },
      );
    }
    const updated = await updateVendor(shop.id, vendorId, parsed.data);
    if (!updated) {
      return Response.json(
        { ok: false, intent, formError: "Vendor not found." } satisfies ActionResponse,
        { status: 404 },
      );
    }
    return Response.json({
      ok: true,
      intent,
      toast: "Vendor updated.",
    } satisfies ActionResponse);
  }

  return Response.json(
    { ok: false, formError: "Unsupported action." } satisfies ActionResponse,
    { status: 400 },
  );
};

interface VendorFormState {
  id: string | null;
  vendorName: string;
  businessName: string;
  contactNumber: string;
  email: string;
  serviceCategory: string;
  charges: string;
  notes: string;
}

const EMPTY_FORM: VendorFormState = {
  id: null,
  vendorName: "",
  businessName: "",
  contactNumber: "",
  email: "",
  serviceCategory: "PHOTOGRAPHER",
  charges: "0.00",
  notes: "",
};

function VendorEditActionButton({ onEdit }: { onEdit: () => void }) {
  const buttonRef = useRef<HTMLElement | null>(null);
  const onEditRef = useRef(onEdit);
  onEditRef.current = onEdit;

  useEffect(() => {
    const el = buttonRef.current;
    if (!el) return;
    const handleClick = () => onEditRef.current();
    el.addEventListener("click", handleClick);
    return () => {
      el.removeEventListener("click", handleClick);
    };
  }, []);

  return (
    <s-button ref={buttonRef as never} variant="secondary" icon="edit">
      Edit
    </s-button>
  );
}

export default function VendorsPage() {
  const {
    shop,
    planContext,
    vendorsUsage,
    pageSize,
    filters,
    totalCount,
    hasNextPage,
    hasPreviousPage,
    vendors,
  } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const fetcher = useFetcher<ActionResponse>();
  const shopify = useAppBridge();

  const [categoryFilter, setCategoryFilter] = useState(filters.category);
  const [showForm, setShowForm] = useState(false);
  const [formState, setFormState] = useState<VendorFormState>(EMPTY_FORM);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const formCardRef = useRef<HTMLDivElement | null>(null);
  const errorBannerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setCategoryFilter(filters.category);
  }, [filters.category]);

  useEffect(() => {
    if (fetcher.state !== "idle") return;
    if (fetcher.data?.ok) {
      if (fetcher.data.toast) {
        shopify.toast.show(fetcher.data.toast);
      }
      if (fetcher.data.intent === "create" || fetcher.data.intent === "update") {
        setShowForm(false);
        setFormState(EMPTY_FORM);
      }
      if (fetcher.data.intent === "delete") {
        setDeleteTarget(null);
      }
    } else if (fetcher.data && !fetcher.data.ok) {
      requestAnimationFrame(() => {
        errorBannerRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    }
  }, [fetcher.state, fetcher.data, shopify]);

  const isSubmitting = fetcher.state !== "idle";
  const fieldErrors = fetcher.data && !fetcher.data.ok ? fetcher.data.fieldErrors : undefined;

  const updateField = (field: keyof VendorFormState, value: string) => {
    setFormState((s) => ({ ...s, [field]: value }));
  };

  const openCreateForm = () => {
    setFormState(EMPTY_FORM);
    setShowForm(true);
  };

  const openEditForm = (v: (typeof vendors)[number]) => {
    setFormState({
      id: v.id,
      vendorName: v.vendorName,
      businessName: v.businessName,
      contactNumber: v.contactNumber,
      email: v.email,
      serviceCategory: v.serviceCategory,
      charges: v.charges,
      notes: v.notes,
    });
    setShowForm(true);
    requestAnimationFrame(() => {
      const reduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      formCardRef.current?.scrollIntoView({
        behavior: reduced ? "auto" : "smooth",
        block: "start",
      });
    });
  };

  const handleSaveVendor = () => {
    const fd = new FormData();
    fd.set("intent", formState.id ? "update" : "create");
    if (formState.id) fd.set("vendorId", formState.id);
    fd.set("vendorName", formState.vendorName);
    fd.set("businessName", formState.businessName);
    fd.set("contactNumber", formState.contactNumber);
    fd.set("email", formState.email);
    fd.set("serviceCategory", formState.serviceCategory);
    fd.set("charges", formState.charges);
    fd.set("notes", formState.notes);
    fetcher.submit(fd, { method: "post" });
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    const fd = new FormData();
    fd.set("intent", "delete");
    fd.set("vendorId", deleteTarget.id);
    fetcher.submit(fd, { method: "post" });
  };

  const goToPage = (targetPage: number) => {
    const params = new URLSearchParams();
    if (filters.q) params.set("q", filters.q);
    if (filters.category) params.set("category", filters.category);
    if (filters.status) params.set("status", filters.status);
    params.set("page", String(targetPage));
    navigate(`/app/vendors?${params.toString()}`);
  };

  const hasActiveFilters = Boolean(filters.q || filters.category || filters.status);
  const extraFilterCount = countActiveExtraFilters([filters.category]);
  const visibleVendorTabs = VENDOR_TABS.filter((tab) => {
    if (tab.id === "FREE" || tab.id === "BOOKED") {
      return planContext.features.vendorAvailability;
    }
    if (tab.id === "PENDING_PAYMENTS") {
      return planContext.features.advancedMoney;
    }
    return true;
  });
  const activeTabId = findActiveTabId(visibleVendorTabs, { status: filters.status }) ?? "all";
  const chips: ActiveFilterChip[] = [
    ...(filters.q ? [{ key: "q", label: "Search", valueLabel: filters.q, clearKeys: ["q"] }] : []),
    ...(filters.status
      ? [
          {
            key: "status",
            label: "Availability",
            valueLabel: VENDOR_STATUS_LABELS[filters.status] ?? filters.status,
            clearKeys: ["status"],
          },
        ]
      : []),
    ...(filters.category
      ? [
          {
            key: "category",
            label: "Service Category",
            valueLabel:
              VENDOR_CATEGORY_LABELS[filters.category] ?? filters.category,
            clearKeys: ["category"],
          },
        ]
      : []),
  ];

  return (
    <s-page heading="Vendors" inlineSize="large">
      {fetcher.data && !fetcher.data.ok ? (
        <div ref={errorBannerRef}>
          <FormErrorBanner
            message={fetcher.data.formError}
            actionHref={fetcher.data.upgradeUrl}
          />
        </div>
      ) : null}

      <s-stack direction="block" gap="base">
        {vendorsUsage.atLimit && vendorsUsage.limit !== null ? (
          <LimitReachedBanner
            resourceLabel="vendors"
            used={vendorsUsage.used}
            limit={vendorsUsage.limit}
            planName={planContext.planName}
          />
        ) : null}
        <PageHeaderBand
          eyebrow="Vendors"
          title="Vendors Directory"
          subtitle="Manage photographers, decorators, caterers, and live date availability"
          primaryAction={{
            label: "Add Vendor",
            icon: "plus",
            disabled: vendorsUsage.atLimit,
            onClick: openCreateForm,
          }}
        />

        {showForm ? (
          <div ref={formCardRef} key={formState.id ?? "new"} className="ef-card">
            <s-stack direction="block" gap="base">
              <SectionHeader
                title={formState.id ? "Edit Vendor" : "Add New Vendor"}
                subtitle="Identity, contact details, service category, and standard rate"
                icon="team"
              />

              <s-text color="subdued">Identity &amp; Category</s-text>
              <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
                <s-text-field
                  label="Vendor Name"
                  autocomplete="name"
                  value={formState.vendorName}
                  onInput={(e) => {
                    const value = e.currentTarget?.value ?? "";
                    updateField("vendorName", value);
                  }}
                  error={fieldErrors?.vendorName}
                  required
                />
                <s-text-field
                  label="Business Name"
                  autocomplete="off"
                  value={formState.businessName}
                  onInput={(e) => {
                    const value = e.currentTarget?.value ?? "";
                    updateField("businessName", value);
                  }}
                  error={fieldErrors?.businessName}
                  required
                />
                <s-select
                  label="Service Category"
                  value={formState.serviceCategory}
                  onChange={(e) => {
                    const value = e.currentTarget?.value ?? "OTHER";
                    updateField("serviceCategory", value);
                  }}
                  error={fieldErrors?.serviceCategory}
                >
                  {Object.entries(VENDOR_CATEGORY_LABELS).map(([val, label]) => (
                    <s-option key={val} value={val}>
                      {label}
                    </s-option>
                  ))}
                </s-select>
              </s-grid>

              <s-divider />

              <s-text color="subdued">Contact &amp; Pricing</s-text>
              <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
                <s-text-field
                  label="Contact Number"
                  autocomplete="off"
                  value={formState.contactNumber}
                  onInput={(e) => {
                    const value = e.currentTarget?.value ?? "";
                    updateField("contactNumber", value);
                  }}
                  error={fieldErrors?.contactNumber}
                  required
                />
                <s-email-field
                  label="Email"
                  autocomplete="email"
                  value={formState.email}
                  onInput={(e) => {
                    const value = e.currentTarget?.value ?? "";
                    updateField("email", value);
                  }}
                  error={fieldErrors?.email}
                />
                <s-money-field
                  label="Standard Charges"
                  autocomplete="off"
                  currencyCode={(shop.currencyCode ?? "XXX") as never}
                  value={formState.charges}
                  onInput={(e) => {
                    const value = e.currentTarget?.value ?? "";
                    updateField("charges", value);
                  }}
                  error={fieldErrors?.charges}
                  required
                />
              </s-grid>

              <s-text-area
                label="Notes"
                autocomplete="off"
                value={formState.notes}
                rows={2}
                onInput={(e) => {
                  const value = e.currentTarget?.value ?? "";
                  updateField("notes", value);
                }}
                error={fieldErrors?.notes}
              />

              <s-stack direction="inline" gap="base">
                <s-button
                  variant="primary"
                  icon="check-circle"
                  onClick={handleSaveVendor}
                  {...(isSubmitting ? { loading: true } : {})}
                >
                  {formState.id ? "Save Changes" : "Create Vendor"}
                </s-button>
                <s-button
                  variant="tertiary"
                  onClick={() => {
                    setShowForm(false);
                    setFormState(EMPTY_FORM);
                  }}
                >
                  Cancel
                </s-button>
              </s-stack>
            </s-stack>
          </div>
        ) : null}

        <ListFiltersBar
          action="/app/vendors"
          searchPlaceholder="Search name, business, phone, or email..."
          searchValue={filters.q}
          clearHref="/app/vendors"
          hasActiveFilters={hasActiveFilters}
          tabs={visibleVendorTabs}
          activeTabId={activeTabId}
          hiddenParams={{ status: filters.status }}
          extraFilterCount={extraFilterCount}
          chips={chips}
          onClearChip={(keys) => {
            if (keys.includes("category")) setCategoryFilter("");
          }}
        >
          <FilterSelectField
            name="category"
            label="Service Category"
            value={categoryFilter}
            committedValue={filters.category}
            onValueChange={setCategoryFilter}
          >
            <s-option value="">All categories</s-option>
            {Object.entries(VENDOR_CATEGORY_LABELS).map(([val, label]) => (
              <s-option key={val} value={val}>
                {label}
              </s-option>
            ))}
          </FilterSelectField>
        </ListFiltersBar>

        <section className="ef-card">
          <s-stack direction="block" gap="base">
            <div className="ef-result-bar">
              <s-text color="subdued">
                {formatResultRange({
                  totalCount,
                  page: filters.page,
                  pageSize,
                  itemCount: vendors.length,
                  nounPlural: "vendors",
                })}
              </s-text>
              <s-stack direction="inline" gap="small-200">
                {!planContext.features.vendorAvailability ? (
                  <LockedInlineCue
                    label="Availability & booked dates"
                    requiredPlan="Growth/Pro"
                  />
                ) : null}
                {!planContext.features.advancedMoney ? (
                  <LockedInlineCue label="Pending payments filter" requiredPlan="Pro" />
                ) : null}
              </s-stack>
            </div>

            {vendors.length === 0 ? (
              <EmptyStateCard
                heading="No vendors found"
                subheading={
                  hasActiveFilters
                    ? "No vendors match your search or category filter."
                    : "Add photographers, decorators, caterers, and other vendors you work with."
                }
                actionLabel={hasActiveFilters ? "Clear filters" : "Add Vendor"}
                actionHref={hasActiveFilters ? "/app/vendors" : undefined}
                onAction={hasActiveFilters ? undefined : openCreateForm}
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
                  <s-table-header>Vendor</s-table-header>
                  <s-table-header>Category</s-table-header>
                  <s-table-header>Contact</s-table-header>
                  <s-table-header format="numeric">Standard Charges</s-table-header>
                  {planContext.features.vendorAvailability ? (
                    <>
                      <s-table-header>Status</s-table-header>
                      <s-table-header>Booked Dates</s-table-header>
                    </>
                  ) : null}
                  <s-table-header>Actions</s-table-header>
                </s-table-header-row>
                <s-table-body>
                  {vendors.map((v, idx) => (
                    <s-table-row key={v.id}>
                      <s-table-cell>{(filters.page - 1) * pageSize + idx + 1}</s-table-cell>
                      <s-table-cell>
                        <s-stack direction="inline" alignItems="center" gap="small-200">
                          <InitialsAvatar name={v.vendorName} />
                          <s-stack direction="block" gap="small-100">
                            <s-heading>{v.vendorName}</s-heading>
                            <s-text color="subdued">{v.businessName}</s-text>
                          </s-stack>
                        </s-stack>
                      </s-table-cell>
                      <s-table-cell>
                        <VendorCategoryBadge category={v.serviceCategory} />
                      </s-table-cell>
                      <s-table-cell>
                        <s-stack direction="block" gap="small-100">
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "6px",
                              flexWrap: "nowrap",
                            }}
                          >
                            <s-text>
                              <span style={{ userSelect: "text" }}>{v.contactNumber}</span>
                            </s-text>
                            <CopyContactButton
                              value={v.contactNumber}
                              label="Copy phone"
                              copiedToast="Phone copied."
                              variant="tertiary"
                            />
                          </div>
                          {v.email ? (
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: "6px",
                                flexWrap: "nowrap",
                              }}
                            >
                              <s-text color="subdued">
                                <span style={{ userSelect: "text" }}>{v.email}</span>
                              </s-text>
                              <CopyContactButton
                                value={v.email}
                                label="Copy email"
                                copiedToast="Email copied."
                                variant="tertiary"
                              />
                            </div>
                          ) : null}
                        </s-stack>
                      </s-table-cell>
                      <s-table-cell>
                        <s-stack direction="block" gap="small-100">
                          <div className="ef-cell-numeric">
                            <MoneyDisplay
                              amount={v.charges}
                              currencyCode={v.currencyCode}
                              emphasis="strong"
                            />
                          </div>
                          {v.hasPendingPayment && v.pendingAmount !== null ? (
                            <s-badge tone="warning" icon="clock">
                              Pending {formatMoney(v.pendingAmount, v.currencyCode)}
                            </s-badge>
                          ) : null}
                        </s-stack>
                      </s-table-cell>
                      {planContext.features.vendorAvailability ? (
                        <>
                          <s-table-cell>
                            <AvailabilityBadge isBooked={v.isBooked} />
                          </s-table-cell>
                          <s-table-cell>
                            {v.bookedEvents.length === 0 && v.cancelledEvents.length === 0 ? (
                              <s-text color="subdued">No booked dates</s-text>
                            ) : (
                              <s-stack direction="block" gap="small-100">
                                {v.bookedEvents.length === 0 ? (
                                  <s-text color="subdued">No active booked dates</s-text>
                                ) : (
                                  v.bookedEvents.map((ev) => (
                                    <s-badge
                                      key={ev.id}
                                      tone={ev.status === "COMPLETED" ? "neutral" : "warning"}
                                      icon="calendar"
                                    >
                                      <DateDisplay value={ev.eventDate} ianaTimezone={shop.ianaTimezone} />
                                      {" · "}
                                      <s-link href={`/app/events/${ev.id}`}>{ev.name}</s-link>
                                      {ev.status === "COMPLETED" ? " (Done)" : ""}
                                    </s-badge>
                                  ))
                                )}
                                {v.cancelledEvents.map((ev) => (
                                  <s-badge key={ev.id} tone="neutral" icon="calendar">
                                    <DateDisplay value={ev.eventDate} ianaTimezone={shop.ianaTimezone} />
                                    {" · "}
                                    <s-link href={`/app/events/${ev.id}`}>{ev.name}</s-link>
                                    {" (Cancelled)"}
                                  </s-badge>
                                ))}
                              </s-stack>
                            )}
                          </s-table-cell>
                        </>
                      ) : null}
                      <s-table-cell>
                        <s-stack direction="inline" gap="small-100">
                          <VendorEditActionButton onEdit={() => openEditForm(v)} />
                          <s-button
                            variant="tertiary"
                            tone="critical"
                            commandFor="delete-vendor-modal"
                            command="--show"
                            onClick={() =>
                              setDeleteTarget({ id: v.id, name: `${v.vendorName} (${v.businessName})` })
                            }
                          >
                            Delete
                          </s-button>
                        </s-stack>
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
        id="delete-vendor-modal"
        heading="Delete Vendor"
        body={
          deleteTarget
            ? `Are you sure you want to delete ${deleteTarget.name}? Vendors currently assigned to events cannot be deleted until unassigned.`
            : "Are you sure you want to delete this vendor?"
        }
        confirmLabel="Delete Vendor"
        loading={isSubmitting}
        onConfirm={handleConfirmDelete}
      />
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
