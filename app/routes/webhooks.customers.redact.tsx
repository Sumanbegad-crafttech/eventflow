import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import {
  handleCustomersRedact,
  type CustomerRedactPayload,
} from "../services/compliance.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);
  const webhookId =
    request.headers.get("X-Shopify-Webhook-Id") || `customers-redact-${Date.now()}`;
  const shopifyEventId = request.headers.get("X-Shopify-Event-Id");

  const result = await handleCustomersRedact({
    shopDomain: shop,
    webhookId,
    shopifyEventId,
    payload: payload as CustomerRedactPayload,
  });

  console.info("[EventFlow] Compliance webhook processed", {
    topic,
    shop,
    webhookId,
    duplicate: result.duplicate,
    redactedCustomers: result.redactedCustomers,
    redactedBookings: result.redactedBookings,
  });

  return new Response();
};
