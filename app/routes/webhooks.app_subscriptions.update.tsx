import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import {
  handleSubscriptionUpdateWebhook,
  type SubscriptionWebhookPayload,
} from "../models/billing.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { payload, shop, topic } = await authenticate.webhook(request);
  const webhookId =
    request.headers.get("X-Shopify-Webhook-Id") ??
    `${topic}:${shop}:${Date.now()}`;
  const shopifyEventId = request.headers.get("X-Shopify-Event-Id");

  const result = await handleSubscriptionUpdateWebhook({
    shopDomain: shop,
    webhookId,
    shopifyEventId,
    topic,
    payload: payload as SubscriptionWebhookPayload,
  });

  console.log(
    `[EventFlow] Webhook ${topic} (${webhookId}) for ${shop}:`,
    JSON.stringify(result),
  );

  return new Response();
};
