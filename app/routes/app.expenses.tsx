import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import type { ExpenseCategory, Prisma } from "@prisma/client";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { buildExpensesOrderBy } from "../models/list-queries.server";
import { createExpense, deleteExpense, updateExpense } from "../models/expense.server";
import { expenseFormSchema, parseFormWithSchema } from "../lib/validation.server";
import { sumDecimals } from "../lib/finance.server";
import { EXPENSE_CATEGORY_LABELS, formatMoney } from "../lib/format";
import { ListFiltersBar } from "../components/ListFiltersBar";
import { SummaryCard } from "../components/SummaryCard";
import { ExpenseCategoryBadge } from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { MoneyDisplay } from "../components/MoneyDisplay";
import { EmptyStateCard } from "../components/EmptyStateCard";
import { FormErrorBanner } from "../components/FormErrorBanner";
import { ConfirmModal } from "../components/ConfirmModal";

const VALID_CATEGORIES = new Set(Object.keys(EXPENSE_CATEGORY_LABELS));

interface ActionResponse {
  ok: boolean;
  intent?: string;
  toast?: string;
  formError?: string;
  fieldErrors?: Record<string, string>;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const categoryParam = url.searchParams.get("category")?.trim() ?? "";
  const eventIdParam = url.searchParams.get("eventId")?.trim() ?? "";
  const from = url.searchParams.get("from")?.trim() ?? "";
  const to = url.searchParams.get("to")?.trim() ?? "";
  const sortParam = url.searchParams.get("sort")?.trim() ?? "";
  const { orderBy, sort } = buildExpensesOrderBy(sortParam);

  const where: Prisma.ExpenseWhereInput = { shopId: shop.id };
  if (VALID_CATEGORIES.has(categoryParam)) {
    where.category = categoryParam as ExpenseCategory;
  }
  if (eventIdParam) {
    where.eventId = eventIdParam;
  }
  if (from || to) {
    where.expenseDate = {
      ...(from ? { gte: new Date(`${from}T00:00:00.000Z`) } : {}),
      ...(to ? { lte: new Date(`${to}T23:59:59.999Z`) } : {}),
    };
  }
  if (q) {
    where.OR = [
      { title: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
      { event: { name: { contains: q, mode: "insensitive" } } },
    ];
  }

  const [events, expenses] = await Promise.all([
    prisma.event.findMany({
      where: { shopId: shop.id },
      orderBy: { eventDate: "asc" },
      select: { id: true, name: true },
    }),
    prisma.expense.findMany({
      where,
      orderBy,
      include: { event: { select: { id: true, name: true } } },
    }),
  ]);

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

  return {
    shop,
    events,
    filters: { q, category: categoryParam, eventId: eventIdParam, from, to, sort },
    filteredTotal,
    perEventTotals,
    expenses: expenses.map((ex) => ({
      id: ex.id,
      title: ex.title,
      category: ex.category,
      eventId: ex.event.id,
      eventName: ex.event.name,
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
  const { shop, events, filters, filteredTotal, perEventTotals, expenses } =
    useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionResponse>();
  const shopify = useAppBridge();

  const [eventFilter, setEventFilter] = useState(filters.eventId);
  const [categoryFilter, setCategoryFilter] = useState(filters.category);
  const [fromFilter, setFromFilter] = useState(filters.from);
  const [toFilter, setToFilter] = useState(filters.to);
  const [sortFilter, setSortFilter] = useState<string>(filters.sort);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [eventId, setEventId] = useState(events[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("DECORATION");
  const [amount, setAmount] = useState("");
  const [expenseDate, setExpenseDate] = useState(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string } | null>(null);

  useEffect(() => {
    setEventFilter(filters.eventId);
    setCategoryFilter(filters.category);
    setFromFilter(filters.from);
    setToFilter(filters.to);
    setSortFilter(filters.sort);
  }, [filters.eventId, filters.category, filters.from, filters.to, filters.sort]);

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
    }
  }, [fetcher.state, fetcher.data, shopify]);

  const isSubmitting = fetcher.state !== "idle";
  const fieldErrors = fetcher.data && !fetcher.data.ok ? fetcher.data.fieldErrors : undefined;
  const hasActiveFilters = Boolean(
    filters.q ||
      filters.category ||
      filters.eventId ||
      filters.from ||
      filters.to ||
      filters.sort !== "desc",
  );

  const openCreateForm = () => {
    setEditingId(null);
    setEventId(events[0]?.id ?? "");
    setTitle("");
    setCategory("DECORATION");
    setAmount("");
    setExpenseDate(new Date().toISOString().slice(0, 10));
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

  return (
    <s-page heading="Expenses" inlineSize="large">
      {events.length > 0 ? (
        <s-button slot="primary-action" variant="primary" onClick={openCreateForm}>
          Add Expense
        </s-button>
      ) : (
        <s-button slot="primary-action" variant="primary" href="/app/events/new">
          Create Event First
        </s-button>
      )}

      {fetcher.data && !fetcher.data.ok ? (
        <FormErrorBanner message={fetcher.data.formError} />
      ) : null}

      {showForm ? (
        <s-section heading={editingId ? "Edit Expense" : "Record New Expense"}>
          <s-stack direction="block" gap="base">
            <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
              <s-text-field
                label="Expense Title"
                autocomplete="off"
                value={title}
                onInput={(e) => setTitle(e.currentTarget.value ?? "")}
                error={fieldErrors?.title}
                required
              />
              <s-select
                label="Related Event"
                value={eventId}
                onChange={(e) => setEventId(e.currentTarget.value ?? "")}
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
                onChange={(e) => setCategory(e.currentTarget.value ?? "OTHER")}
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
                error={fieldErrors?.amount}
                required
              />
              <s-date-field
                label="Expense Date"
                value={expenseDate}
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
            />
            <s-stack direction="inline" gap="base">
              <s-button
                variant="primary"
                onClick={() =>
                  submitForm({
                    intent: editingId ? "update" : "create",
                    ...(editingId ? { expenseId: editingId } : {}),
                    eventId,
                    title,
                    category,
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
        </s-section>
      ) : null}

      <s-section heading="Expense Summary">
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
          <SummaryCard
            label="Filtered Expenses Total"
            value={formatMoney(filteredTotal, shop.currencyCode)}
            subtitle={`${expenses.length} recorded expense(s)`}
          />
          {perEventTotals.map((row) => (
            <SummaryCard
              key={row.eventId}
              label={row.eventName}
              value={formatMoney(row.total, shop.currencyCode)}
              subtitle={`${row.count} expense(s)`}
            />
          ))}
        </s-grid>
      </s-section>

      <s-section heading="Recorded Expenses">
        <s-stack direction="block" gap="base">
          <ListFiltersBar
            action="/app/expenses"
            searchPlaceholder="Search title, description, or event..."
            searchValue={filters.q}
            clearHref="/app/expenses"
            hasActiveFilters={hasActiveFilters}
          >
            <input type="hidden" name="eventId" value={eventFilter} />
            <input type="hidden" name="category" value={categoryFilter} />
            <input type="hidden" name="from" value={fromFilter} />
            <input type="hidden" name="to" value={toFilter} />
            <input type="hidden" name="sort" value={sortFilter} />
            <s-select
              label="Event"
              value={eventFilter}
              onChange={(e) => setEventFilter(e.currentTarget.value ?? "")}
            >
              <s-option value="">All events</s-option>
              {events.map((ev) => (
                <s-option key={ev.id} value={ev.id}>
                  {ev.name}
                </s-option>
              ))}
            </s-select>
            <s-select
              label="Category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.currentTarget.value ?? "")}
            >
              <s-option value="">All categories</s-option>
              {Object.entries(EXPENSE_CATEGORY_LABELS).map(([val, label]) => (
                <s-option key={val} value={val}>
                  {label}
                </s-option>
              ))}
            </s-select>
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
              onChange={(e) => setSortFilter(e.currentTarget.value ?? "desc")}
            >
              <s-option value="desc">Expense Date (Newest first)</s-option>
              <s-option value="asc">Expense Date (Oldest first)</s-option>
            </s-select>
          </ListFiltersBar>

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
              onAction={
                !hasActiveFilters && events.length > 0 ? openCreateForm : undefined
              }
            />
          ) : (
            <s-table variant="auto">
              <s-table-header-row>
                <s-table-header>#</s-table-header>
                <s-table-header>Expense</s-table-header>
                <s-table-header>Related Event</s-table-header>
                <s-table-header>Category</s-table-header>
                <s-table-header>Date</s-table-header>
                <s-table-header>Amount</s-table-header>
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
                      <ExpenseCategoryBadge category={ex.category} />
                    </s-table-cell>
                    <s-table-cell>
                      <DateDisplay value={ex.expenseDate} ianaTimezone={shop.ianaTimezone} />
                    </s-table-cell>
                    <s-table-cell>
                      <MoneyDisplay amount={ex.amount} currencyCode={ex.currencyCode} />
                    </s-table-cell>
                    <s-table-cell>
                      <s-stack direction="inline" gap="small-100">
                        <s-button variant="secondary" onClick={() => openEditForm(ex)}>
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
          )}
        </s-stack>
      </s-section>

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
