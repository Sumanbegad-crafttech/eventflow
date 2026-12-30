import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { invalidateShopMetadataCache } from "../models/shop-sync.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, session, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  try {
    await db.$transaction(async (tx) => {
      if (session) {
        await tx.session.deleteMany({ where: { shop } });
      }
      await tx.shop.updateMany({
        where: { shopDomain: shop },
        data: {
          uninstalledAt: new Date(),
          subscriptionId: null,
          subscriptionPlanKey: "free",
          subscriptionStatus: "CANCELLED",
          subscriptionInterval: null,
          subscriptionTrialEndsAt: null,
          subscriptionCheckedAt: null,
          hideStorefrontBadge: false,
        },
      });
    });
  } catch (error) {
    console.error(`[EventFlow] Failed to mark ${shop} uninstalled in DB:`, error);
  }

  invalidateShopMetadataCache(shop);

  return new Response();
};
