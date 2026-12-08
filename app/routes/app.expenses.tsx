import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import type { ExpenseCategory, Prisma } from "@prisma/client";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { sumDecimals } from "../lib/finance.server";
import { EXPENSE_CATEGORY_LABELS, formatMoney } from "../lib/format";
import { ListFiltersBar } from "../components/ListFiltersBar";
import { SummaryCard } from "../components/SummaryCard";
import { ExpenseCategoryBadge } from "../components/StatusBadge";
import { DateDisplay } from "../components/DateDisplay";
import { MoneyDisplay } from "../components/MoneyDisplay";
import { EmptyStateCard } from "../components/EmptyStateCard";

const VALID_CATEGORIES = new Set(Object.keys(EXPENSE_CATEGORY_LABELS));

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const categoryParam = url.searchParams.get("category")?.trim() ?? "";
  const eventIdParam = url.searchParams.get("eventId")?.trim() ?? "";
  const from = url.searchParams.get("from")?.trim() ?? "";
  const to = url.searchParams.get("to")?.trim() ?? "";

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
      orderBy: [{ expenseDate: "desc" }, { createdAt: "desc" }],
      include: { event: { select: { id: true, name: true } } },
    }),
  ]);

  const filteredTotal = sumDecimals(expenses.map((ex) => ex.amount)).toFixed(2);

  return {
    shop,
    events,
    filters: { q, category: categoryParam, eventId: eventIdParam, from, to },
    filteredTotal,
    expenses: expenses.map((ex) => ({
      id: ex.id,
      title: ex.title,
      category: ex.category,
      eventId: ex.event.id,
      eventName: ex.event.name,
      amount: ex.amount.toFixed(2),
      currencyCode: ex.currencyCode,
      expenseDate: ex.expenseDate.toISOString(),
      description: ex.description,
    })),
  };
};

export default function ExpensesPage() {
  const { shop, events, filters, filteredTotal, expenses } = useLoaderData<typeof loader>();
  const hasActiveFilters = Boolean(
    filters.q || filters.category || filters.eventId || filters.from || filters.to,
  );

  return (
    <s-page heading="Expenses" inlineSize="large">
      <s-section heading="Expense Summary">
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
          <SummaryCard
            label="Filtered Expenses Total"
            value={formatMoney(filteredTotal, shop.currencyCode)}
            subtitle={`${expenses.length} recorded expense(s)`}
          />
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
            <s-select name="eventId" label="Event" value={filters.eventId}>
              <s-option value="">All events</s-option>
              {events.map((ev) => (
                <s-option key={ev.id} value={ev.id}>
                  {ev.name}
                </s-option>
              ))}
            </s-select>
            <s-select name="category" label="Category" value={filters.category}>
              <s-option value="">All categories</s-option>
              {Object.entries(EXPENSE_CATEGORY_LABELS).map(([val, label]) => (
                <s-option key={val} value={val}>
                  {label}
                </s-option>
              ))}
            </s-select>
            <s-date-field name="from" label="From" defaultValue={filters.from} />
            <s-date-field name="to" label="To" defaultValue={filters.to} />
          </ListFiltersBar>

          {expenses.length === 0 ? (
            <EmptyStateCard
              heading="No expenses found"
              subheading={
                hasActiveFilters
                  ? "No expenses match your filter criteria."
                  : "Expense recording and editing will be activated in Phase 4."
              }
              actionLabel={hasActiveFilters ? "Clear filters" : undefined}
              actionHref={hasActiveFilters ? "/app/expenses" : undefined}
            />
          ) : (
            <s-table variant="auto">
              <s-table-header-row>
                <s-table-header>Expense</s-table-header>
                <s-table-header>Related Event</s-table-header>
                <s-table-header>Category</s-table-header>
                <s-table-header>Date</s-table-header>
                <s-table-header>Amount</s-table-header>
              </s-table-header-row>
              <s-table-body>
                {expenses.map((ex) => (
                  <s-table-row key={ex.id}>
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
