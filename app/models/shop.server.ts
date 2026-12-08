import { authenticate } from "../shopify.server";
import { syncShopMetadata } from "./shop-sync.server";

export type { AuthenticatedShop, AdminGraphqlClient } from "./shop-sync.server";
export { syncShopMetadata } from "./shop-sync.server";

/**
 * Authenticates an embedded Admin request and returns the verified Shop + admin context.
 * Never trusts shop identifiers supplied by the browser.
 */
export async function requireAuthenticatedShop(request: Request) {
  const auth = await authenticate.admin(request);
  const shop = await syncShopMetadata(auth.session.shop, auth.admin);
  return { ...auth, shop };
}
