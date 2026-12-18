import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import {
  handleSubscriptionUpdateWebhook,
  syncStorefrontBadgeMetafield,
  type BillingGraphqlClient,
  type SubscriptionWebhookPayload,
} from "../models/billing.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { payload, shop, topic, admin } = await authenticate.webhook(request);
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

  if (result.status === "processed" && result.effectivePlanKey && admin) {
    await syncStorefrontBadgeMetafield(
      admin as unknown as BillingGraphqlClient,
      result.effectivePlanKey,
      {
        hideStorefrontBadge: result.hideStorefrontBadge,
        shopDomain: shop,
      },
    );
  }

  console.log(
    `[EventFlow] Webhook ${topic} (${webhookId}) for ${shop}:`,
    JSON.stringify(result),
  );

  return new Response();
};
