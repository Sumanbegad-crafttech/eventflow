import { authenticate } from "../shopify.server";
import { syncShopSubscriptionState, type ShopBillingState } from "./billing.server";
import { syncShopMetadata } from "./shop-sync.server";

export type { AuthenticatedShop, AdminGraphqlClient } from "./shop-sync.server";
export type { ShopBillingState } from "./billing.server";
export { syncShopMetadata } from "./shop-sync.server";

/**
 * Authenticates an embedded Admin request and returns the verified Shop + admin context,
 * refreshing shop metadata and Shopify subscription state when stale.
 * Never trusts shop identifiers supplied by the browser.
 */
export async function requireAuthenticatedShop(request: Request) {
  const auth = await authenticate.admin(request);
  const shop = await syncShopMetadata(auth.session.shop, auth.admin);
  const billing: ShopBillingState = await syncShopSubscriptionState(
    auth.session.shop,
    auth.admin,
  );
  return {
    ...auth,
    shop: {
      ...shop,
      planKey: billing.planKey,
      subscriptionStatus: billing.subscriptionStatus,
      subscriptionInterval: billing.subscriptionInterval,
      subscriptionTrialEndsAt: billing.subscriptionTrialEndsAt,
      subscriptionCheckedAt: billing.subscriptionCheckedAt,
      foundingDiscountApplied: billing.foundingDiscountApplied,
    },
    billing,
  };
}
