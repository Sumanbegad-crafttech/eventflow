import type { LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { buildShopPlanContext } from "../models/billing.server";
import { buildEventsListQuery } from "../models/list-queries.server";
import {
  createCsvDownloadResponse,
  CSV_EXPORT_ROW_LIMIT,
  serializeCsv,
} from "../lib/csv";
import { sumDecimals } from "../lib/finance.server";
import {
  EVENT_STATUS_LABELS,
  formatDate,
  formatStartTime,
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

  const { where, orderBy } = buildEventsListQuery({
    shopId: shop.id,
    ianaTimezone: shop.ianaTimezone,
    q: url.searchParams.get("q") ?? "",
    status: url.searchParams.get("status") ?? "",
    upcoming: url.searchParams.get("upcoming") ?? "",
    eventType: url.searchParams.get("eventType") ?? "",
    from: url.searchParams.get("from") ?? "",
    to: url.searchParams.get("to") ?? "",
  });

  const [totalMatched, events] = await Promise.all([
    prisma.event.count({ where }),
    prisma.event.findMany({
      where,
      orderBy,
      take: CSV_EXPORT_ROW_LIMIT,
      select: {
        name: true,
        eventType: true,
        status: true,
        eventDate: true,
        startTime: true,
        eventLocation: true,
        guestCount: true,
        packageTitle: true,
        sellingAmount: true,
        taxAmount: true,
        estimatedBudget: true,
        currencyCode: true,
        customer: {
          select: {
            fullName: true,
            email: true,
            phone: true,
          },
        },
        expenses: {
          select: { amount: true },
        },
      },
    }),
  ]);

  const headers = [
    "Event Name",
    "Event Type",
    "Status",
    "Event Date",
    "Start Time",
    "Location",
    "Guest Count",
    "Customer Name",
    "Customer Email",
    "Customer Phone",
    "Package",
    "Selling Amount",
    "Tax Amount",
    "Estimated Budget",
    "Actual Expenses",
    "Currency",
  ];

  // Never include profit or margin columns in Events CSV export.
  const rows = events.map((ev) => [
    ev.name,
    ev.eventType,
    EVENT_STATUS_LABELS[ev.status] ?? ev.status,
    formatDate(ev.eventDate, shop.ianaTimezone),
    formatStartTime(ev.startTime, shop.ianaTimezone) ?? "",
    ev.eventLocation,
    ev.guestCount,
    ev.customer.fullName,
    ev.customer.email ?? "",
    ev.customer.phone ?? "",
    ev.packageTitle ?? "",
    ev.sellingAmount.toFixed(2),
    ev.taxAmount.toFixed(2),
    ev.estimatedBudget.toFixed(2),
    sumDecimals(ev.expenses.map((x) => x.amount)).toFixed(2),
    ev.currencyCode,
  ]);

  const todayYmd = getShopTodayStartUtc(shop.ianaTimezone).toISOString().slice(0, 10);
  return createCsvDownloadResponse({
    filename: `eventflow-events-${todayYmd}.csv`,
    csvContent: serializeCsv(headers, rows),
    totalMatched,
  });
};
