import prisma from "../db.server";
import { authenticate } from "../shopify.server";

export interface AuthenticatedShop {
  id: string;
  shopDomain: string;
  name: string;
  currencyCode: string;
  ianaTimezone: string;
}

/**
 * Upserts a Shop record by its verified Shopify domain.
 * Currency and timezone are synced via Admin GraphQL in Phase 5.
 */
export async function upsertShopByDomain(shopDomain: string): Promise<AuthenticatedShop> {
  return prisma.shop.upsert({
    where: { shopDomain },
    create: {
      shopDomain,
      name: shopDomain.replace(".myshopify.com", ""),
      currencyCode: "USD",
      ianaTimezone: "UTC",
    },
    update: {
      uninstalledAt: null,
    },
    select: {
      id: true,
      shopDomain: true,
      name: true,
      currencyCode: true,
      ianaTimezone: true,
    },
  });
}

/**
 * Authenticates an embedded Admin request and returns the verified Shop + admin context.
 * Never trusts shop identifiers supplied by the browser.
 */
export async function requireAuthenticatedShop(request: Request) {
  const auth = await authenticate.admin(request);
  const shop = await upsertShopByDomain(auth.session.shop);
  return { ...auth, shop };
}
