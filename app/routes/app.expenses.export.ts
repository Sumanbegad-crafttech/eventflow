import type { LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { buildShopPlanContext } from "../models/billing.server";
import {
  buildExpensesListWhere,
  buildExpensesOrderBy,
} from "../models/list-queries.server";
import {
  createCsvDownloadResponse,
  CSV_EXPORT_ROW_LIMIT,
  serializeCsv,
} from "../lib/csv";
import {
  EXPENSE_CATEGORY_LABELS,
  formatDate,
  getShopTodayStartUtc,
} from "../lib/format";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const planContext = buildShopPlanContext(shop);
  if (!planContext.features.csvExport) {
    return Response.json(
      {
        ok: false,
        error: "CSV export is available on the Pro plan. Upgrade at /app/plans.",
        upgradeUrl: "/app/plans",
      },
      { status: 403 },
    );
  }
  const url = new URL(request.url);

  const where = buildExpensesListWhere({
    shopId: shop.id,
    q: url.searchParams.get("q") ?? "",
    category: url.searchParams.get("category") ?? "",
    eventId: url.searchParams.get("eventId") ?? "",
    vendorId: url.searchParams.get("vendorId") ?? "",
    from: url.searchParams.get("from") ?? "",
    to: url.searchParams.get("to") ?? "",
  });

  const [totalMatched, expenses] = await Promise.all([
    prisma.expense.count({ where }),
    prisma.expense.findMany({
      where,
      orderBy: buildExpensesOrderBy(),
      take: CSV_EXPORT_ROW_LIMIT,
      select: {
        title: true,
        category: true,
        amount: true,
        currencyCode: true,
        expenseDate: true,
        description: true,
        event: { select: { name: true } },
        eventVendor: { select: { vendor: { select: { vendorName: true } } } },
      },
    }),
  ]);

  const headers = [
    "Expense Title",
    "Related Event",
    "Linked Vendor",
    "Category",
    "Expense Date",
    "Amount",
    "Currency",
    "Description",
  ];

  const rows = expenses.map((ex) => [
    ex.title,
    ex.event.name,
    ex.eventVendor?.vendor.vendorName ?? "",
    EXPENSE_CATEGORY_LABELS[ex.category] ?? ex.category,
    formatDate(ex.expenseDate, shop.ianaTimezone),
    ex.amount.toFixed(2),
    ex.currencyCode,
    ex.description ?? "",
  ]);

  const todayYmd = getShopTodayStartUtc(shop.ianaTimezone).toISOString().slice(0, 10);
  return createCsvDownloadResponse({
    filename: `eventflow-expenses-${todayYmd}.csv`,
    csvContent: serializeCsv(headers, rows),
    totalMatched,
  });
};
