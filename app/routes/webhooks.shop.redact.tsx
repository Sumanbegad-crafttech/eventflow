import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { handleShopRedact } from "../services/compliance.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);
  const webhookId =
    request.headers.get("X-Shopify-Webhook-Id") || `shop-redact-${Date.now()}`;
  const shopifyEventId = request.headers.get("X-Shopify-Event-Id");

  const result = await handleShopRedact({
    shopDomain: shop,
    webhookId,
    shopifyEventId,
  });

  console.info("[EventFlow] Compliance webhook processed", {
    topic,
    shop,
    webhookId,
    duplicate: result.duplicate,
    deletedShop: result.deletedShop,
  });

  return new Response();
};
