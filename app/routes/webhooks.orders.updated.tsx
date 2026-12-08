import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import {
  fetchProductTagsForWebhookPayload,
  normalizeWebhookOrderPayload,
  processNormalizedOrder,
  type WebhookOrderPayload,
} from "../services/orders.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);
  const webhookId =
    request.headers.get("X-Shopify-Webhook-Id") || `orders-updated-${Date.now()}`;
  const shopifyEventId = request.headers.get("X-Shopify-Event-Id");

  const orderPayload = payload as WebhookOrderPayload;
  const productTagsByGid = await fetchProductTagsForWebhookPayload(shop, orderPayload);
  const normalized = normalizeWebhookOrderPayload(orderPayload, productTagsByGid);

  const result = await processNormalizedOrder({
    shopDomain: shop,
    order: normalized,
    mode: "order_updated_only",
    webhook: {
      webhookId,
      shopifyEventId,
      topic,
    },
  });

  console.info("[EventFlow] Webhook processed", {
    topic,
    shop,
    webhookId,
    orderId: normalized.shopifyOrderId,
    status: result.status,
    createdBookings: result.createdBookings,
  });

  return new Response();
};
