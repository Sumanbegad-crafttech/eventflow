import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Link, useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import type { Prisma } from "@prisma/client";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { buildShopPlanContext } from "../models/billing.server";
import {
  buildExpensesListWhere,
  buildExpensesOrderBy,
} from "../models/list-queries.server";
import { createExpense, deleteExpense, updateExpense } from "../models/expense.server";
import { expenseFormSchema, parseFormWithSchema } from "../lib/validation.server";
import { sumDecimals } from "../lib/finance.server";
import { downloadProtectedCsv } from "../lib/download-csv";
import {
  EXPENSE_CATEGORY_LABELS,
  formatDate,
  formatMoney,
  getShopTodayStartUtc,
  VENDOR_CATEGORY_LABELS,
} from "../lib/format";
import {
  FilterDateField,
  FilterSelectField,
  ListFiltersBar,
} from "../components/ListFiltersBar";
import {
  countActiveExtraFilters,
  formatResultRange,
  resolveSelectOptionValue,
  type ActiveFilterChip,
} from "../lib/filter-controls";
import { SummaryCard } from "../components/SummaryCard";
import { ExpenseCategoryBadge } from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { MoneyDisplay } from "../components/MoneyDisplay";
import { EmptyStateCard } from "../components/EmptyStateCard";
import { FormErrorBanner } from "../components/FormErrorBanner";
import { ConfirmModal } from "../components/ConfirmModal";
import { PageHeaderBand, SectionHeader } from "../components/DesignPrimitives";
import { LockedInlineCue } from "../components/PlanLock";
import { CategoryBreakdownChart, type CategoryDatum } from "../components/MiniCharts";
import {
  computeCarouselArrowVisibility,
  computeCarouselScrollStep,
  getReducedMotionScrollBehavior,
} from "../lib/display-helpers";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

const EXPENSE_CHART_TONES: Record<string, CategoryDatum["tone"]> = {
  DECORATION: "accent",
  CATERING: "warm",
  PHOTOGRAPHY: "info",
  TRANSPORTATION: "warning",
  VENUE: "success",
  OTHER: "neutral",
};

interface ActionResponse {
  ok: boolean;
  intent?: string;
  toast?: string;
  formError?: string;
  fieldErrors?: Record<string, string>;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const planContext = buildShopPlanContext(shop);
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const categoryParam = url.searchParams.get("category")?.trim() ?? "";
  const eventIdParam = url.searchParams.get("eventId")?.trim() ?? "";
  const vendorIdParam = url.searchParams.get("vendorId")?.trim() ?? "";
  const from = url.searchParams.get("from")?.trim() ?? "";
  const to = url.searchParams.get("to")?.trim() ?? "";
  const view = url.searchParams.get("view")?.trim() === "event" ? "event" : "vendor";
  const orderBy = buildExpensesOrderBy();
  const where = buildExpensesListWhere({
    shopId: shop.id,
    q,
    category: categoryParam,
    eventId: eventIdParam,
    vendorId: vendorIdParam,
    from,
    to,
  });
  const carouselWhere = buildExpensesListWhere({
    shopId: shop.id,
    q,
    category: categoryParam,
    from,
    to,
  });

  const [events, vendors, expenses, carouselExpenses] = await Promise.all([
    prisma.event.findMany({
      where: { shopId: shop.id },
      orderBy: { eventDate: "asc" },
      select: { id: true, name: true, eventDate: true },
    }),
    prisma.vendor.findMany({
      where: { shopId: shop.id },
      orderBy: { vendorName: "asc" },
      select: { id: true, vendorName: true, serviceCategory: true },
    }),
    prisma.expense.findMany({
      where,
      orderBy,
      include: {
        event: { select: { id: true, name: true } },
        eventVendor: { select: { vendor: { select: { id: true, vendorName: true } } } },
      },
    }),
    prisma.expense.findMany({
      where: carouselWhere,
      select: {
        amount: true,
        eventId: true,
        eventVendor: { select: { vendorId: true } },
      },
    }),
  ]);

  const allExpensesTotal = sumDecimals(carouselExpenses.map((ex) => ex.amount)).toFixed(2);
  const allByVendor = new Map<string, Prisma.Decimal[]>();
  const allByEvent = new Map<string, Prisma.Decimal[]>();
  for (const ex of carouselExpenses) {
    const evArr = allByEvent.get(ex.eventId) ?? [];
    evArr.push(ex.amount);
    allByEvent.set(ex.eventId, evArr);
    const vId = ex.eventVendor?.vendorId;
    if (vId) {
      const vArr = allByVendor.get(vId) ?? [];
      vArr.push(ex.amount);
      allByVendor.set(vId, vArr);
    }
  }

  const vendorCards = vendors
    .map((v) => {
      const amounts = allByVendor.get(v.id) ?? [];
      return {
        id: v.id,
        vendorName: v.vendorName,
        serviceCategory: v.serviceCategory,
        categoryLabel: VENDOR_CATEGORY_LABELS[v.serviceCategory] ?? v.serviceCategory,
        totalPaid: sumDecimals(amounts).toFixed(2),
        count: amounts.length,
      };
    })
    .sort((a, b) => {
      const diff = Number(b.totalPaid) - Number(a.totalPaid);
      return diff !== 0 ? diff : a.vendorName.localeCompare(b.vendorName);
    });

  const eventCards = events.map((ev) => {
    const amounts = allByEvent.get(ev.id) ?? [];
    return {
      id: ev.id,
      name: ev.name,
      eventDate: ev.eventDate.toISOString(),
      dateFormatted: formatDate(ev.eventDate, shop.ianaTimezone),
      totalExpenses: sumDecimals(amounts).toFixed(2),
      count: amounts.length,
    };
  });

  const filteredTotal = sumDecimals(expenses.map((ex) => ex.amount)).toFixed(2);

  const byEventMap = new Map<
    string,
    { eventId: string; eventName: string; amounts: Prisma.Decimal[] }
  >();
  for (const ex of expenses) {
    const entry = byEventMap.get(ex.event.id) ?? {
      eventId: ex.event.id,
      eventName: ex.event.name,
      amounts: [],
    };
    entry.amounts.push(ex.amount);
    byEventMap.set(ex.event.id, entry);
  }
  const perEventTotals = Array.from(byEventMap.values()).map((entry) => ({
    eventId: entry.eventId,
    eventName: entry.eventName,
    count: entry.amounts.length,
    total: sumDecimals(entry.amounts).toFixed(2),
  }));

  const byVendorMap = new Map<
    string,
    { vendorId: string; vendorName: string; amounts: Prisma.Decimal[] }
  >();
  for (const ex of expenses) {
    const vendor = ex.eventVendor?.vendor;
    if (!vendor) continue;
    const entry = byVendorMap.get(vendor.id) ?? {
      vendorId: vendor.id,
      vendorName: vendor.vendorName,
      amounts: [],
    };
    entry.amounts.push(ex.amount);
    byVendorMap.set(vendor.id, entry);
  }
  const perVendorTotals = Array.from(byVendorMap.values())
    .map((entry) => ({
      vendorId: entry.vendorId,
      vendorName: entry.vendorName,
      count: entry.amounts.length,
      total: sumDecimals(entry.amounts).toFixed(2),
    }))
    .sort((a, b) => Number(b.total) - Number(a.total));

  const byCategoryMap = new Map<string, Prisma.Decimal[]>();
  for (const ex of expenses) {
    const arr = byCategoryMap.get(ex.category) ?? [];
    arr.push(ex.amount);
    byCategoryMap.set(ex.category, arr);
  }
  const categoryBreakdown: CategoryDatum[] = Array.from(byCategoryMap.entries())
    .map(([key, amounts]) => ({
      key,
      label: EXPENSE_CATEGORY_LABELS[key as keyof typeof EXPENSE_CATEGORY_LABELS] ?? key,
      amount: Number(sumDecimals(amounts).toFixed(2)),
      tone: EXPENSE_CHART_TONES[key] ?? "neutral",
    }))
    .sort((a, b) => b.amount - a.amount);

  return {
    shop,
    planContext,
    todayYmd: getShopTodayStartUtc(shop.ianaTimezone).toISOString().slice(0, 10),
    events,
    vendors,
    filters: { q, category: categoryParam, eventId: eventIdParam, vendorId: vendorIdParam, from, to, view },
    filteredTotal,
    allExpensesTotal,
    vendorCards,
    eventCards,
    perEventTotals,
    perVendorTotals,
    categoryBreakdown,
    expenses: expenses.map((ex) => ({
      id: ex.id,
      title: ex.title,
      category: ex.category,
      eventId: ex.event.id,
      eventName: ex.event.name,
      vendorName: ex.eventVendor?.vendor.vendorName ?? null,
      amount: ex.amount.toFixed(2),
      currencyCode: ex.currencyCode,
      expenseDate: ex.expenseDate.toISOString(),
      expenseDateYmd: ex.expenseDate.toISOString().slice(0, 10),
      description: ex.description ?? "",
    })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const formData = await request.formData();
  const intent = String(formData.get("intent") ?? "");

  if (intent === "delete") {
    const expenseId = String(formData.get("expenseId") ?? "").trim();
    const ok = await deleteExpense(shop.id, expenseId);
    if (!ok) {
      return Response.json(
        { ok: false, intent, formError: "Expense not found." } satisfies ActionResponse,
        { status: 404 },
      );
    }
    return Response.json({ ok: true, intent, toast: "Expense deleted." } satisfies ActionResponse);
  }

  const parsed = parseFormWithSchema(formData, expenseFormSchema);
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
          formError: "Store currency is not synced yet. Reload and try again.",
        } satisfies ActionResponse,
        { status: 400 },
      );
    }
    const created = await createExpense(shop.id, shop.currencyCode, parsed.data);
    if (!created) {
      return Response.json(
        { ok: false, intent, formError: "Selected event not found." } satisfies ActionResponse,
        { status: 404 },
      );
    }
    return Response.json({
      ok: true,
      intent,
      toast: "Expense recorded.",
    } satisfies ActionResponse);
  }

  if (intent === "update") {
    const expenseId = String(formData.get("expenseId") ?? "").trim();
    const updated = await updateExpense(shop.id, expenseId, parsed.data);
    if (!updated) {
      return Response.json(
        { ok: false, intent, formError: "Expense or event not found." } satisfies ActionResponse,
        { status: 404 },
      );
    }
    return Response.json({
      ok: true,
      intent,
      toast: "Expense updated.",
    } satisfies ActionResponse);
  }

  return Response.json(
    { ok: false, formError: "Unsupported action." } satisfies ActionResponse,
    { status: 400 },
  );
};

export default function ExpensesPage() {
  const {
    shop,
    planContext,
    todayYmd,
    events,
    vendors,
    filters,
    filteredTotal,
    allExpensesTotal,
    vendorCards,
    eventCards,
    categoryBreakdown,
    expenses,
  } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionResponse>();
  const shopify = useAppBridge();
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const recordedExpensesRef = useRef<HTMLElement | null>(null);
  const pendingScrollToListRef = useRef(false);

  const [eventFilter, setEventFilter] = useState(filters.eventId);
  const [vendorFilter, setVendorFilter] = useState(filters.vendorId);
  const [categoryFilter, setCategoryFilter] = useState(filters.category);
  const [fromFilter, setFromFilter] = useState(filters.from);
  const [toFilter, setToFilter] = useState(filters.to);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [eventId, setEventId] = useState(events[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("DECORATION");
  const [amount, setAmount] = useState("");
  const [expenseDate, setExpenseDate] = useState(todayYmd);
  const [description, setDescription] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string } | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const buildExportUrl = () => {
    const params = new URLSearchParams();
    if (filters.q) params.set("q", filters.q);
    if (filters.category) params.set("category", filters.category);
    if (filters.eventId) params.set("eventId", filters.eventId);
    if (filters.vendorId) params.set("vendorId", filters.vendorId);
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    const qs = params.toString();
    return qs ? `/app/expenses/export?${qs}` : "/app/expenses/export";
  };

  const handleExportCsv = async () => {
    setIsExporting(true);
    const result = await downloadProtectedCsv(buildExportUrl(), "eventflow-expenses.csv");
    setIsExporting(false);
    if (!result.ok) {
      shopify.toast.show(result.error, { isError: true });
      return;
    }
    shopify.toast.show(
      result.truncated
        ? `Exported first ${result.limit ?? "2000"} matching expenses.`
        : "Expenses CSV exported.",
    );
  };

  useEffect(() => {
    setEventFilter(filters.eventId);
    setVendorFilter(filters.vendorId);
    setCategoryFilter(filters.category);
    setFromFilter(filters.from);
    setToFilter(filters.to);
  }, [filters.eventId, filters.vendorId, filters.category, filters.from, filters.to]);

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) {
      if (fetcher.data.toast) shopify.toast.show(fetcher.data.toast);
      if (fetcher.data.intent === "create" || fetcher.data.intent === "update") {
        setShowForm(false);
        setEditingId(null);
        setTitle("");
        setAmount("");
        setDescription("");
      }
      if (fetcher.data.intent === "delete") {
        setDeleteTarget(null);
      }
    } else if (fetcher.state === "idle" && fetcher.data && !fetcher.data.ok && fetcher.data.formError) {
      shopify.toast.show(fetcher.data.formError, { isError: true });
    }
  }, [fetcher.state, fetcher.data, shopify]);

  useEffect(() => {
    if (events.length > 0 && !events.some((ev) => ev.id === eventId)) {
      setEventId(events[0].id);
    }
  }, [events, eventId]);

  const isSubmitting = fetcher.state !== "idle";
  const fieldErrors = fetcher.data && !fetcher.data.ok ? fetcher.data.fieldErrors : undefined;
  const eventSelectOptions = events.map((ev) => ({ value: ev.id, label: ev.name }));
  const categorySelectOptions = Object.entries(EXPENSE_CATEGORY_LABELS).map(
    ([val, label]) => ({ value: val, label }),
  );
  const hasActiveFilters = Boolean(
    filters.q ||
      filters.category ||
      filters.eventId ||
      filters.vendorId ||
      filters.from ||
      filters.to,
  );
  const extraFilterCount = countActiveExtraFilters([
    filters.eventId,
    filters.vendorId,
    filters.category,
    filters.from,
    filters.to,
  ]);
  const eventNameById = new Map(events.map((ev) => [ev.id, ev.name]));
  const vendorNameById = new Map(vendors.map((v) => [v.id, v.vendorName]));
  const chips: ActiveFilterChip[] = [
    ...(filters.q ? [{ key: "q", label: "Search", valueLabel: filters.q, clearKeys: ["q"] }] : []),
    ...(filters.eventId
      ? [
          {
            key: "eventId",
            label: "Event",
            valueLabel: eventNameById.get(filters.eventId) ?? filters.eventId,
            clearKeys: ["eventId"],
          },
        ]
      : []),
    ...(filters.vendorId
      ? [
          {
            key: "vendorId",
            label: "Vendor",
            valueLabel: vendorNameById.get(filters.vendorId) ?? filters.vendorId,
            clearKeys: ["vendorId"],
          },
        ]
      : []),
    ...(filters.category
      ? [
          {
            key: "category",
            label: "Category",
            valueLabel: EXPENSE_CATEGORY_LABELS[filters.category] ?? filters.category,
            clearKeys: ["category"],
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

  const openCreateForm = () => {
    setEditingId(null);
    setEventId(events[0]?.id ?? "");
    setTitle("");
    setCategory("DECORATION");
    setAmount("");
    setExpenseDate(todayYmd);
    setDescription("");
    setShowForm(true);
  };

  const openEditForm = (ex: (typeof expenses)[number]) => {
    setEditingId(ex.id);
    setEventId(ex.eventId);
    setTitle(ex.title);
    setCategory(ex.category);
    setAmount(ex.amount);
    setExpenseDate(ex.expenseDateYmd);
    setDescription(ex.description);
    setShowForm(true);
  };

  const submitForm = (entries: Record<string, string>) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(entries)) fd.set(k, v);
    fetcher.submit(fd, { method: "post" });
  };

  const buildExpensesHref = (overrides: Record<string, string>) => {
    const params = new URLSearchParams();
    const merged: Record<string, string> = {
      view: filters.view,
      q: filters.q,
      category: filters.category,
      eventId: filters.eventId,
      vendorId: filters.vendorId,
      from: filters.from,
      to: filters.to,
      ...overrides,
    };
    for (const [key, value] of Object.entries(merged)) {
      if (value) params.set(key, value);
    }
    const qs = params.toString();
    return qs ? `/app/expenses?${qs}` : "/app/expenses";
  };

  const [arrowVisibility, setArrowVisibility] = useState({
    showLeft: false,
    showRight: false,
  });

  const updateCarouselScrollState = useCallback(() => {
    const el = carouselRef.current;
    if (!el) {
      setArrowVisibility({ showLeft: false, showRight: false });
      return;
    }
    const next = computeCarouselArrowVisibility({
      scrollLeft: el.scrollLeft,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    });
    setArrowVisibility((prev) =>
      prev.showLeft === next.showLeft && prev.showRight === next.showRight ? prev : next,
    );
  }, []);

  useIsomorphicLayoutEffect(() => {
    const el = carouselRef.current;
    if (el) {
      el.scrollLeft = 0;
    }
  }, [
    filters.view,
    filters.vendorId,
    filters.eventId,
    filters.q,
    filters.category,
    filters.from,
    filters.to,
  ]);

  useIsomorphicLayoutEffect(() => {
    updateCarouselScrollState();
    window.addEventListener("resize", updateCarouselScrollState);
    const el = carouselRef.current;
    let observer: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(updateCarouselScrollState);
      observer.observe(el);
    }
    return () => {
      window.removeEventListener("resize", updateCarouselScrollState);
      observer?.disconnect();
    };
  }, [updateCarouselScrollState, filters.view, vendorCards, eventCards]);

  useEffect(() => {
    if (!pendingScrollToListRef.current) return;
    pendingScrollToListRef.current = false;
    const el = carouselRef.current;
    if (el) {
      el.scrollLeft = 0;
      updateCarouselScrollState();
    }
    const target = recordedExpensesRef.current;
    if (!target || typeof window === "undefined") return;
    const prefersReducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const behavior = getReducedMotionScrollBehavior(prefersReducedMotion);
    const rafId = window.requestAnimationFrame(() => {
      target.scrollIntoView({ behavior, block: "start" });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [expenses, filters.view, filters.vendorId, filters.eventId, updateCarouselScrollState]);

  const handleViewToggleClick = () => {
    pendingScrollToListRef.current = false;
  };

  const handleCarouselCardClick = () => {
    pendingScrollToListRef.current = true;
  };

  const scrollCarousel = (direction: -1 | 1) => {
    const el = carouselRef.current;
    if (!el) return;
    const firstCard = el.querySelector<HTMLElement>(".ef-carousel-card");
    const step = computeCarouselScrollStep(firstCard?.offsetWidth);
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({
      left: direction * step,
      behavior: getReducedMotionScrollBehavior(prefersReducedMotion),
    });
  };

  const topCategory = categoryBreakdown[0] ?? null;

  return (
    <s-page heading="Expenses" inlineSize="large">
      {fetcher.data && !fetcher.data.ok ? (
        <FormErrorBanner message={fetcher.data.formError} />
      ) : null}

      <s-stack direction="block" gap="base">
        <PageHeaderBand
          eyebrow="Expenses"
          title="Expenses Ledger"
          subtitle="Track actual event costs, category mix, and filtered totals"
          primaryAction={
            events.length > 0
              ? { label: "Add Expense", icon: "plus", onClick: openCreateForm }
              : { label: "Create Event First", icon: "plus", href: "/app/events/new" }
          }
        />

        {showForm ? (
          <div className="ef-card">
            <s-stack direction="block" gap="base">
              <SectionHeader
                title={editingId ? "Edit Expense" : "Record New Expense"}
                subtitle="Log actual spending against an event to keep profit accurate"
                icon="receipt-rupee"
              />
              {fetcher.data &&
              !fetcher.data.ok &&
              (!fetcher.data.intent ||
                fetcher.data.intent === "create" ||
                fetcher.data.intent === "update") ? (
                <FormErrorBanner message={fetcher.data.formError} />
              ) : null}
              <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
                <s-text-field
                  label="Expense Title"
                  autocomplete="off"
                  value={title}
                  onInput={(e) => setTitle(e.currentTarget.value ?? "")}
                  onChange={(e) => setTitle(e.currentTarget.value ?? "")}
                  error={fieldErrors?.title}
                  required
                />
                <s-select
                  label="Related Event"
                  value={eventId}
                  onChange={(e) => {
                    const raw = e.currentTarget.value ?? "";
                    setEventId(resolveSelectOptionValue(raw, eventSelectOptions));
                  }}
                  error={fieldErrors?.eventId}
                >
                  {events.map((ev) => (
                    <s-option key={ev.id} value={ev.id}>
                      {ev.name}
                    </s-option>
                  ))}
                </s-select>
                <s-select
                  label="Category"
                  value={category}
                  onChange={(e) => {
                    const raw = e.currentTarget.value ?? "OTHER";
                    setCategory(
                      resolveSelectOptionValue(raw, categorySelectOptions) || "OTHER",
                    );
                  }}
                >
                  {Object.entries(EXPENSE_CATEGORY_LABELS).map(([val, label]) => (
                    <s-option key={val} value={val}>
                      {label}
                    </s-option>
                  ))}
                </s-select>
                <s-money-field
                  label="Amount"
                  autocomplete="off"
                  currencyCode={(shop.currencyCode ?? "XXX") as never}
                  value={amount}
                  onInput={(e) => setAmount(e.currentTarget.value ?? "")}
                  onChange={(e) => setAmount(e.currentTarget.value ?? "")}
                  error={fieldErrors?.amount}
                  required
                />
                <s-date-field
                  label="Expense Date"
                  value={expenseDate}
                  onInput={(e) => setExpenseDate(e.currentTarget.value ?? "")}
                  onChange={(e) => setExpenseDate(e.currentTarget.value ?? "")}
                  error={fieldErrors?.expenseDate}
                  required
                />
              </s-grid>
              <s-text-area
                label="Description"
                autocomplete="off"
                value={description}
                rows={2}
                onInput={(e) => setDescription(e.currentTarget.value ?? "")}
                onChange={(e) => setDescription(e.currentTarget.value ?? "")}
              />
              <s-stack direction="inline" gap="base">
                <s-button
                  variant="primary"
                  icon="check-circle"
                  onClick={() =>
                    submitForm({
                      intent: editingId ? "update" : "create",
                      ...(editingId ? { expenseId: editingId } : {}),
                      eventId: resolveSelectOptionValue(eventId, eventSelectOptions),
                      title,
                      category: resolveSelectOptionValue(category, categorySelectOptions),
                      amount,
                      expenseDate,
                      description,
                    })
                  }
                  {...(isSubmitting ? { loading: true } : {})}
                >
                  {editingId ? "Save Changes" : "Record Expense"}
                </s-button>
                <s-button variant="tertiary" onClick={() => setShowForm(false)}>
                  Cancel
                </s-button>
              </s-stack>
            </s-stack>
          </div>
        ) : null}

        <section
          ref={recordedExpensesRef}
          id="recorded-expenses"
          className="ef-card ef-recorded-expenses-card"
        >
          <s-stack direction="block" gap="base">
            <SectionHeader
              title="Expense Summary"
              subtitle="Filtered spend metrics and category distribution"
              icon="receipt-rupee"
            />
            <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
              <SummaryCard
                label="Filtered Total"
                value={formatMoney(filteredTotal, shop.currencyCode)}
                subtitle="Sum of matching recorded expenses"
              />
              <SummaryCard
                label="Number of Entries"
                value={expenses.length}
                subtitle={hasActiveFilters ? "Matching current filters" : "Across all events"}
              />
              <SummaryCard
                label="Top Category"
                value={topCategory ? topCategory.label : "None"}
                subtitle={
                  topCategory
                    ? formatMoney(topCategory.amount, shop.currencyCode)
                    : "No expenses in view"
                }
              />
            </s-grid>

            {categoryBreakdown.length > 0 ? (
              <CategoryBreakdownChart
                title="Category Breakdown"
                subtitle="Distribution for current filter selection"
                data={categoryBreakdown}
                currencyCode={shop.currencyCode}
              />
            ) : null}

            <div className="ef-expense-carousel-section">
              <div className="ef-expense-carousel-header">
                <div className="ef-view-toggle" role="group" aria-label="View expenses by">
                  <span className="ef-view-toggle-label">View by:</span>
                  <Link
                    to={buildExpensesHref({ view: "vendor", eventId: "" })}
                    preventScrollReset
                    onClick={handleViewToggleClick}
                    className={`ef-view-toggle-btn ${filters.view === "vendor" ? "ef-view-toggle-btn--active" : ""}`}
                    aria-current={filters.view === "vendor" ? "page" : undefined}
                  >
                    Vendor
                  </Link>
                  <Link
                    to={buildExpensesHref({ view: "event", vendorId: "" })}
                    preventScrollReset
                    onClick={handleViewToggleClick}
                    className={`ef-view-toggle-btn ${filters.view === "event" ? "ef-view-toggle-btn--active" : ""}`}
                    aria-current={filters.view === "event" ? "page" : undefined}
                  >
                    Event
                  </Link>
                </div>
              </div>

              <div
                className={`ef-carousel-viewport ${arrowVisibility.showLeft ? "ef-carousel-viewport--fade-left" : ""} ${arrowVisibility.showRight ? "ef-carousel-viewport--fade-right" : ""}`}
              >
                {arrowVisibility.showLeft ? (
                  <button
                    type="button"
                    className="ef-carousel-edge-btn ef-carousel-edge-btn--prev"
                    aria-label="Previous"
                    title="Previous"
                    onClick={() => scrollCarousel(-1)}
                  >
                    ‹
                  </button>
                ) : null}

                <div
                  ref={carouselRef}
                  className="ef-carousel-track"
                  role="region"
                  aria-label={filters.view === "vendor" ? "Vendor expense cards" : "Event expense cards"}
                  onScroll={updateCarouselScrollState}
                >
                  {filters.view === "vendor" ? (
                    <>
                      <Link
                        to={buildExpensesHref({ view: "vendor", vendorId: "", eventId: "" })}
                        preventScrollReset
                        onClick={handleCarouselCardClick}
                        className={`ef-carousel-card ${!filters.vendorId ? "ef-carousel-card--active" : ""}`}
                      >
                        <span className="ef-carousel-card-title">All vendors</span>
                        <span className="ef-carousel-card-sub">All categories</span>
                        <span className="ef-carousel-card-amount ef-tabular">
                          {formatMoney(allExpensesTotal, shop.currencyCode)}
                        </span>
                      </Link>
                      {vendorCards.map((vc) => {
                        const isActive = filters.vendorId === vc.id;
                        return (
                          <Link
                            key={vc.id}
                            to={buildExpensesHref({ view: "vendor", vendorId: vc.id, eventId: "" })}
                            preventScrollReset
                            onClick={handleCarouselCardClick}
                            className={`ef-carousel-card ${isActive ? "ef-carousel-card--active" : ""}`}
                          >
                            <span className="ef-carousel-card-title">{vc.vendorName}</span>
                            <span className="ef-carousel-card-sub">{vc.categoryLabel}</span>
                            <span className="ef-carousel-card-amount ef-tabular">
                              {formatMoney(vc.totalPaid, shop.currencyCode)}
                            </span>
                          </Link>
                        );
                      })}
                    </>
                  ) : (
                    <>
                      <Link
                        to={buildExpensesHref({ view: "event", eventId: "", vendorId: "" })}
                        preventScrollReset
                        onClick={handleCarouselCardClick}
                        className={`ef-carousel-card ${!filters.eventId ? "ef-carousel-card--active" : ""}`}
                      >
                        <span className="ef-carousel-card-title">All events</span>
                        <span className="ef-carousel-card-sub">All dates</span>
                        <span className="ef-carousel-card-amount ef-tabular">
                          {formatMoney(allExpensesTotal, shop.currencyCode)}
                        </span>
                      </Link>
                      {eventCards.map((ec) => {
                        const isActive = filters.eventId === ec.id;
                        return (
                          <Link
                            key={ec.id}
                            to={buildExpensesHref({ view: "event", eventId: ec.id, vendorId: "" })}
                            preventScrollReset
                            onClick={handleCarouselCardClick}
                            className={`ef-carousel-card ${isActive ? "ef-carousel-card--active" : ""}`}
                          >
                            <span className="ef-carousel-card-title">{ec.name}</span>
                            <span className="ef-carousel-card-sub">{ec.dateFormatted}</span>
                            <span className="ef-carousel-card-amount ef-tabular">
                              {formatMoney(ec.totalExpenses, shop.currencyCode)}
                            </span>
                          </Link>
                        );
                      })}
                    </>
                  )}
                </div>

                {arrowVisibility.showRight ? (
                  <button
                    type="button"
                    className="ef-carousel-edge-btn ef-carousel-edge-btn--next"
                    aria-label="Next"
                    title="Next"
                    onClick={() => scrollCarousel(1)}
                  >
                    ›
                  </button>
                ) : null}
              </div>
            </div>
          </s-stack>
        </section>

        <ListFiltersBar
          action="/app/expenses"
          searchPlaceholder="Search title, description, or event..."
          searchValue={filters.q}
          clearHref={`/app/expenses?view=${filters.view}`}
          hasActiveFilters={hasActiveFilters}
          hiddenParams={{ view: filters.view }}
          extraFilterCount={extraFilterCount}
          chips={chips}
          onClearChip={(keys) => {
            if (keys.includes("eventId")) setEventFilter("");
            if (keys.includes("vendorId")) setVendorFilter("");
            if (keys.includes("category")) setCategoryFilter("");
            if (keys.includes("from")) setFromFilter("");
            if (keys.includes("to")) setToFilter("");
          }}
        >
          <FilterSelectField
            name="eventId"
            label="Event"
            value={eventFilter}
            committedValue={filters.eventId}
            onValueChange={setEventFilter}
          >
            <s-option value="">All events</s-option>
            {events.map((ev) => (
              <s-option key={ev.id} value={ev.id}>
                {ev.name}
              </s-option>
            ))}
          </FilterSelectField>
          <FilterSelectField
            name="vendorId"
            label="Vendor"
            value={vendorFilter}
            committedValue={filters.vendorId}
            onValueChange={setVendorFilter}
          >
            <s-option value="">All vendors</s-option>
            {vendors.map((v) => (
              <s-option key={v.id} value={v.id}>
                {v.vendorName}
              </s-option>
            ))}
          </FilterSelectField>
          <FilterSelectField
            name="category"
            label="Category"
            value={categoryFilter}
            committedValue={filters.category}
            onValueChange={setCategoryFilter}
          >
            <s-option value="">All categories</s-option>
            {Object.entries(EXPENSE_CATEGORY_LABELS).map(([val, label]) => (
              <s-option key={val} value={val}>
                {label}
              </s-option>
            ))}
          </FilterSelectField>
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

        <section
          ref={recordedExpensesRef}
          id="recorded-expenses"
          className="ef-card ef-recorded-expenses-card"
        >
          <s-stack direction="block" gap="base">
            <SectionHeader
              title="Recorded Expenses"
              subtitle="Newest expenses shown first"
              icon="receipt-rupee"
            />

            <div className="ef-result-bar">
              <s-text color="subdued">
                {formatResultRange({
                  totalCount: expenses.length,
                  page: 1,
                  pageSize: expenses.length || 1,
                  itemCount: expenses.length,
                  nounPlural: "expenses",
                })}
              </s-text>
              {planContext.features.csvExport ? (
                <s-button
                  variant="secondary"
                  icon="export"
                  disabled={isExporting || expenses.length === 0}
                  {...(isExporting ? { loading: true } : {})}
                  onClick={handleExportCsv}
                >
                  Export CSV
                </s-button>
              ) : (
                <LockedInlineCue label="Export CSV" requiredPlan="Pro" />
              )}
            </div>

          {expenses.length === 0 ? (
            <EmptyStateCard
              heading="No expenses found"
              subheading={
                hasActiveFilters
                  ? "No expenses match your filter criteria."
                  : events.length === 0
                    ? "Create an event first, then record expenses against it."
                    : "Record your first event expense to track actual profitability."
              }
              actionLabel={
                hasActiveFilters
                  ? "Clear filters"
                  : events.length === 0
                    ? "Create Event"
                    : "Add Expense"
              }
              actionHref={
                hasActiveFilters
                  ? "/app/expenses"
                  : events.length === 0
                    ? "/app/events/new"
                    : undefined
              }
              tone="accent"
              onAction={
                !hasActiveFilters && events.length > 0 ? openCreateForm : undefined
              }
            />
          ) : (
            <div className="ef-table-wrap">
              <s-table variant="auto">
                <s-table-header-row>
                  <s-table-header>#</s-table-header>
                  <s-table-header>Expense</s-table-header>
                  <s-table-header>Related Event</s-table-header>
                  <s-table-header>Linked Vendor</s-table-header>
                  <s-table-header>Category</s-table-header>
                  <s-table-header>Date</s-table-header>
                  <s-table-header format="numeric">Amount</s-table-header>
                  <s-table-header>Actions</s-table-header>
                </s-table-header-row>
                <s-table-body>
                  {expenses.map((ex, idx) => (
                    <s-table-row key={ex.id}>
                      <s-table-cell>{idx + 1}</s-table-cell>
                      <s-table-cell>{ex.title}</s-table-cell>
                      <s-table-cell>
                        <s-link href={`/app/events/${ex.eventId}`}>{ex.eventName}</s-link>
                      </s-table-cell>
                      <s-table-cell>
                        {ex.vendorName ? (
                          <s-badge tone="neutral" icon="team">
                            {ex.vendorName}
                          </s-badge>
                        ) : (
                          <s-text color="subdued">—</s-text>
                        )}
                      </s-table-cell>
                      <s-table-cell>
                        <ExpenseCategoryBadge category={ex.category} />
                      </s-table-cell>
                      <s-table-cell>
                        <DateDisplay value={ex.expenseDate} ianaTimezone={shop.ianaTimezone} />
                      </s-table-cell>
                      <s-table-cell>
                        <MoneyDisplay
                          amount={ex.amount}
                          currencyCode={ex.currencyCode}
                          emphasis="strong"
                        />
                      </s-table-cell>
                      <s-table-cell>
                        <s-stack direction="inline" gap="small-100">
                          <s-button variant="secondary" icon="edit" onClick={() => openEditForm(ex)}>
                            Edit
                          </s-button>
                          <s-button
                            variant="tertiary"
                            tone="critical"
                            commandFor="delete-expense-modal"
                            command="--show"
                            onClick={() => setDeleteTarget({ id: ex.id, title: ex.title })}
                          >
                            Delete
                          </s-button>
                        </s-stack>
                      </s-table-cell>
                    </s-table-row>
                  ))}
                </s-table-body>
              </s-table>
              <div
                className="ef-table-summary-row"
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "12px",
                  padding: "12px 16px",
                  borderTop: "1px solid var(--ef-border)",
                }}
              >
                <s-stack direction="inline" alignItems="center" gap="small-200">
                  <strong>Filtered Total</strong>
                  <s-text color="subdued">({expenses.length} entry(s))</s-text>
                </s-stack>
                <MoneyDisplay
                  amount={filteredTotal}
                  currencyCode={shop.currencyCode}
                  emphasis="strong"
                />
              </div>
            </div>
          )}
          </s-stack>
        </section>
      </s-stack>

      <ConfirmModal
        id="delete-expense-modal"
        heading="Delete Expense"
        body={
          deleteTarget
            ? `Permanently delete expense "${deleteTarget.title}"? This will update the event's Actual Expenses and Actual Profit.`
            : "Permanently delete this expense?"
        }
        confirmLabel="Delete Expense"
        loading={isSubmitting}
        onConfirm={() =>
          deleteTarget && submitForm({ intent: "delete", expenseId: deleteTarget.id })
        }
      />
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
