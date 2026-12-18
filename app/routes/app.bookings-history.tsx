import type { LoaderFunctionArgs } from "react-router";
import { requireAuthenticatedShop } from "../models/shop.server";
import { getBookingMonthlyHistory } from "../models/dashboard.server";

/**
 * Lazy resource route returning up to 24 months of aggregated shop-scoped
 * booking counts by `createdAt` in the shop timezone (used by Dashboard popup).
 */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const history = await getBookingMonthlyHistory(shop.id, shop.ianaTimezone);
  return Response.json(history);
};
