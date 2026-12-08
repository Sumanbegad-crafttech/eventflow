import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import {
  handleCustomersDataRequest,
  type CustomerDataRequestPayload,
} from "../services/compliance.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);
  const webhookId =
    request.headers.get("X-Shopify-Webhook-Id") || `customers-data-request-${Date.now()}`;
  const shopifyEventId = request.headers.get("X-Shopify-Event-Id");

  const result = await handleCustomersDataRequest({
    shopDomain: shop,
    webhookId,
    shopifyEventId,
    payload: payload as CustomerDataRequestPayload,
  });

  console.info("[EventFlow] Compliance webhook processed", {
    topic,
    shop,
    webhookId,
    duplicate: result.duplicate,
    found: result.found,
  });

  return new Response();
};
