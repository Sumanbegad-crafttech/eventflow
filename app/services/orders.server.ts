import { Prisma } from "@prisma/client";
import { Decimal } from "decimal.js";
import prisma from "../db.server";
import {
  EVENTFLOW_PACKAGE_TAG,
  EVENTFLOW_PROPERTY_KEYS,
} from "../lib/booking-properties";
import { normalizeStartTime } from "../lib/format";
import { deletedBookingTombstoneId } from "../models/booking.server";
import type { AdminGraphqlClient } from "../models/shop-sync.server";

export interface RawProperty {
  name?: string | null;
  key?: string | null;
  value?: string | null;
}

export interface NormalizedLineItem {
  shopifyLineItemId: string;
  productId: string | null;
  variantId: string | null;
  title: string;
  variantTitle: string | null;
  quantity: number;
  discountedLineTotal: string;
  taxAmount?: string;
  properties: Record<string, string>;
  productTags: string[];
}

export interface NormalizedOrderInput {
  shopifyOrderId: string;
  orderName: string;
  financialStatus: string;
  fulfillmentStatus: string;
  cancelledAt: Date | null;
  totalPrice: string;
  currencyCode: string;
  customer: {
    shopifyCustomerId: string | null;
    fullName: string;
    email: string | null;
    phone: string | null;
  };
  lineItems: NormalizedLineItem[];
}

export interface ProcessOrderResult {
  status: "processed" | "duplicate_webhook" | "ignored_not_eligible" | "shop_not_found" | "updated_mirror";
  createdBookings: number;
  existingBookings: number;
}

function toOrderGid(idOrGid: string | number): string {
  const s = String(idOrGid).trim();
  return s.startsWith("gid://") ? s : `gid://shopify/Order/${s}`;
}

function toLineItemGid(idOrGid: string | number): string {
  const s = String(idOrGid).trim();
  return s.startsWith("gid://") ? s : `gid://shopify/LineItem/${s}`;
}

function toProductGid(idOrGid: string | number | null | undefined): string | null {
  if (idOrGid === null || idOrGid === undefined || idOrGid === "") return null;
  const s = String(idOrGid).trim();
  return s.startsWith("gid://") ? s : `gid://shopify/Product/${s}`;
}

function toVariantGid(idOrGid: string | number | null | undefined): string | null {
  if (idOrGid === null || idOrGid === undefined || idOrGid === "") return null;
  const s = String(idOrGid).trim();
  return s.startsWith("gid://") ? s : `gid://shopify/ProductVariant/${s}`;
}

function toCustomerGid(idOrGid: string | number | null | undefined): string | null {
  if (idOrGid === null || idOrGid === undefined || idOrGid === "") return null;
  const s = String(idOrGid).trim();
  return s.startsWith("gid://") ? s : `gid://shopify/Customer/${s}`;
}

function buildPropertyMap(props?: RawProperty[] | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!Array.isArray(props)) return out;
  for (const item of props) {
    const key = (item.name ?? item.key ?? "").trim();
    if (!key) continue;
    out[key] = typeof item.value === "string" ? item.value.trim() : "";
  }
  return out;
}

function clampString(value: string | null | undefined, maxLen: number): string {
  if (!value) return "";
  return value.trim().slice(0, maxLen);
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function parseStrictIsoDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    return null;
  }
  return parsed;
}

export function extractValidatedBookingData(
  item: NormalizedLineItem,
  orderCustomer: NormalizedOrderInput["customer"],
) {
  const props = item.properties;
  let hasMissingDetails = false;

  const rawName = clampString(
    props[EVENTFLOW_PROPERTY_KEYS.CUSTOMER_NAME] || orderCustomer.fullName,
    120,
  );
  const customerName = rawName || "Customer";

  const rawEmail = clampString(
    props[EVENTFLOW_PROPERTY_KEYS.CUSTOMER_EMAIL] || orderCustomer.email || "",
    160,
  ).toLowerCase();
  const validEmail = rawEmail && isValidEmail(rawEmail) ? rawEmail : "";
  if (!validEmail) hasMissingDetails = true;

  const customerPhone = clampString(
    props[EVENTFLOW_PROPERTY_KEYS.CUSTOMER_PHONE] || orderCustomer.phone || "",
    40,
  );

  const rawEventType = clampString(props[EVENTFLOW_PROPERTY_KEYS.EVENT_TYPE], 80);
  const eventType = rawEventType || "Event";
  if (!rawEventType) hasMissingDetails = true;

  const rawEventDate = clampString(props[EVENTFLOW_PROPERTY_KEYS.EVENT_DATE], 20);
  const eventDate = parseStrictIsoDate(rawEventDate);
  if (!eventDate) hasMissingDetails = true;

  const startTime = normalizeStartTime(props[EVENTFLOW_PROPERTY_KEYS.START_TIME]);

  const rawLocation = clampString(props[EVENTFLOW_PROPERTY_KEYS.EVENT_LOCATION], 200);
  const eventLocation = rawLocation;
  if (!rawLocation) hasMissingDetails = true;

  const rawGuests = clampString(props[EVENTFLOW_PROPERTY_KEYS.GUEST_COUNT], 12);
  const parsedGuests = Number.parseInt(rawGuests, 10);
  let guestCount = 1;
  if (Number.isInteger(parsedGuests) && parsedGuests >= 1 && parsedGuests <= 100000) {
    guestCount = parsedGuests;
  } else {
    hasMissingDetails = true;
  }

  const additionalRequirements = clampString(
    props[EVENTFLOW_PROPERTY_KEYS.ADDITIONAL_REQUIREMENTS],
    2000,
  );

  const packageTitle = clampString(
    item.variantTitle && item.variantTitle !== "Default Title"
      ? `${item.title} (${item.variantTitle})`
      : item.title,
    180,
  ) || "Event Package";

  return {
    customerName,
    customerEmail: validEmail,
    customerPhone,
    eventType,
    eventDate,
    startTime,
    eventLocation,
    guestCount,
    packageTitle,
    additionalRequirements: additionalRequirements || null,
    hasMissingDetails,
  };
}

export function isEligibleEventLineItem(item: NormalizedLineItem): boolean {
  const marker = item.properties[EVENTFLOW_PROPERTY_KEYS.MARKER];
  if (marker === "1" || marker === "true") {
    return true;
  }
  return item.productTags.some((tag) => tag.trim().toLowerCase() === EVENTFLOW_PACKAGE_TAG);
}

interface WebhookLineItemPayload {
  id: number | string;
  admin_graphql_api_id?: string | null;
  product_id?: number | string | null;
  variant_id?: number | string | null;
  title?: string | null;
  variant_title?: string | null;
  quantity?: number | null;
  price?: string | null;
  total_discount?: string | null;
  price_set?: { shop_money?: { amount?: string | null } | null } | null;
  total_discount_set?: { shop_money?: { amount?: string | null } | null } | null;
  discount_allocations?: Array<{
    amount?: string | null;
    amount_set?: { shop_money?: { amount?: string | null } | null } | null;
  }> | null;
  tax_lines?: Array<{
    price?: string | null;
    price_set?: { shop_money?: { amount?: string | null } | null } | null;
  }> | null;
  properties?: RawProperty[] | null;
}

export interface WebhookOrderPayload {
  id: number | string;
  admin_graphql_api_id?: string | null;
  name?: string | null;
  financial_status?: string | null;
  fulfillment_status?: string | null;
  cancelled_at?: string | null;
  total_price?: string | null;
  total_tax?: string | null;
  currency?: string | null;
  total_price_set?: { shop_money?: { amount?: string | null; currency_code?: string | null } | null } | null;
  total_tax_set?: { shop_money?: { amount?: string | null } | null } | null;
  email?: string | null;
  contact_email?: string | null;
  phone?: string | null;
  customer?: {
    id?: number | string | null;
    admin_graphql_api_id?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    email?: string | null;
    phone?: string | null;
  } | null;
  billing_address?: {
    name?: string | null;
    phone?: string | null;
  } | null;
  line_items?: WebhookLineItemPayload[] | null;
}

function computeWebhookDiscountedLineTotal(item: WebhookLineItemPayload): string {
  const unitPriceStr = item.price_set?.shop_money?.amount ?? item.price ?? "0";
  const quantity = Math.max(1, Number(item.quantity ?? 1) || 1);
  const gross = new Decimal(unitPriceStr || "0").times(quantity);

  let discount = new Decimal(0);
  if (Array.isArray(item.discount_allocations) && item.discount_allocations.length > 0) {
    for (const alloc of item.discount_allocations) {
      const allocAmount = alloc.amount_set?.shop_money?.amount ?? alloc.amount ?? "0";
      discount = discount.plus(new Decimal(allocAmount || "0"));
    }
  } else {
    const totalDisc = item.total_discount_set?.shop_money?.amount ?? item.total_discount ?? "0";
    discount = new Decimal(totalDisc || "0");
  }

  const net = gross.minus(discount);
  return (net.lt(0) ? new Decimal(0) : net).toFixed(2);
}

function computeLineItemTaxAmount(params: {
  lineTaxAmounts: Array<string | null | undefined>;
  lineNetTotal: string;
  orderTotalTax: string;
  allLinesNetTotalSum: Decimal;
}): string {
  const directTax = params.lineTaxAmounts.reduce<Decimal>(
    (acc, val) => acc.plus(new Decimal(val || "0")),
    new Decimal(0),
  );
  if (directTax.gt(0)) {
    return (directTax.lt(0) ? new Decimal(0) : directTax).toFixed(2);
  }
  const orderTax = new Decimal(params.orderTotalTax || "0");
  const lineNet = new Decimal(params.lineNetTotal || "0");
  if (orderTax.gt(0) && lineNet.gt(0) && params.allLinesNetTotalSum.gt(0)) {
    return orderTax
      .times(lineNet)
      .div(params.allLinesNetTotalSum)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      .toFixed(2);
  }
  return "0.00";
}

export function normalizeWebhookOrderPayload(
  payload: WebhookOrderPayload,
  productTagsByProductGid: Record<string, string[]> = {},
): NormalizedOrderInput {
  const customerFirst = payload.customer?.first_name?.trim() ?? "";
  const customerLast = payload.customer?.last_name?.trim() ?? "";
  const combinedCustomerName = `${customerFirst} ${customerLast}`.trim();
  const fullName =
    combinedCustomerName || payload.billing_address?.name?.trim() || "Customer";
  const email =
    (
      payload.customer?.email ||
      payload.contact_email ||
      payload.email ||
      ""
    )
      .trim()
      .toLowerCase() || null;
  const phone =
    (
      payload.customer?.phone ||
      payload.phone ||
      payload.billing_address?.phone ||
      ""
    ).trim() || null;

  const currencyCode =
    payload.total_price_set?.shop_money?.currency_code ||
    payload.currency ||
    "USD";
  const totalPrice = new Decimal(
    payload.total_price_set?.shop_money?.amount ?? payload.total_price ?? "0",
  ).toFixed(2);
  const orderTotalTax = new Decimal(
    payload.total_tax_set?.shop_money?.amount ?? payload.total_tax ?? "0",
  ).toFixed(2);

  const rawLineItems = payload.line_items ?? [];
  const lineNets = rawLineItems.map((li) => computeWebhookDiscountedLineTotal(li));
  const allLinesNetTotalSum = lineNets.reduce<Decimal>(
    (acc, amt) => acc.plus(new Decimal(amt)),
    new Decimal(0),
  );

  const lineItems: NormalizedLineItem[] = rawLineItems.map((li, idx) => {
    const productGid = toProductGid(li.product_id);
    const discountedLineTotal = lineNets[idx];
    const taxAmount = computeLineItemTaxAmount({
      lineTaxAmounts: (li.tax_lines ?? []).map(
        (tl) => tl.price_set?.shop_money?.amount ?? tl.price,
      ),
      lineNetTotal: discountedLineTotal,
      orderTotalTax,
      allLinesNetTotalSum,
    });
    return {
      shopifyLineItemId: li.admin_graphql_api_id
        ? String(li.admin_graphql_api_id)
        : toLineItemGid(li.id),
      productId: productGid,
      variantId: toVariantGid(li.variant_id),
      title: li.title?.trim() || "Event Package",
      variantTitle: li.variant_title?.trim() || null,
      quantity: Math.max(1, Number(li.quantity ?? 1) || 1),
      discountedLineTotal,
      taxAmount,
      properties: buildPropertyMap(li.properties),
      productTags: productGid ? productTagsByProductGid[productGid] ?? [] : [],
    };
  });

  return {
    shopifyOrderId: payload.admin_graphql_api_id
      ? String(payload.admin_graphql_api_id)
      : toOrderGid(payload.id),
    orderName: payload.name?.trim() || `#${payload.id}`,
    financialStatus: (payload.financial_status || "PENDING").toUpperCase(),
    fulfillmentStatus: (payload.fulfillment_status || "UNFULFILLED").toUpperCase(),
    cancelledAt: payload.cancelled_at ? new Date(payload.cancelled_at) : null,
    totalPrice,
    currencyCode,
    customer: {
      shopifyCustomerId: payload.customer?.admin_graphql_api_id
        ? String(payload.customer.admin_graphql_api_id)
        : toCustomerGid(payload.customer?.id),
      fullName,
      email,
      phone,
    },
    lineItems,
  };
}

const PRODUCT_TAGS_QUERY = `#graphql
  query EventFlowProductTags($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Product {
        id
        tags
      }
    }
  }
`;

export async function fetchProductTagsForWebhookPayload(
  shopDomain: string,
  payload: WebhookOrderPayload,
): Promise<Record<string, string[]>> {
  const lineItems = payload.line_items ?? [];
  const productIdsToLookup = Array.from(
    new Set(
      lineItems
        .filter((li) => {
          const props = buildPropertyMap(li.properties);
          return (
            props[EVENTFLOW_PROPERTY_KEYS.MARKER] !== "1" &&
            props[EVENTFLOW_PROPERTY_KEYS.MARKER] !== "true" &&
            li.product_id
          );
        })
        .map((li) => toProductGid(li.product_id)!)
        .filter(Boolean),
    ),
  );

  if (productIdsToLookup.length === 0) return {};

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const { unauthenticated } = await import("../shopify.server");
    const lookupPromise = (async () => {
      const { admin } = await unauthenticated.admin(shopDomain);
      const response = await admin.graphql(PRODUCT_TAGS_QUERY, {
        variables: { ids: productIdsToLookup },
      });
      const json = (await response.json()) as {
        data?: { nodes?: Array<{ id?: string; tags?: string[] } | null> };
      };
      const tagsMap: Record<string, string[]> = {};
      for (const node of json.data?.nodes ?? []) {
        if (node?.id && Array.isArray(node.tags)) {
          tagsMap[node.id] = node.tags;
        }
      }
      return tagsMap;
    })();
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(
        () => reject(new Error("Product tag lookup timed out (>2500ms)")),
        2500,
      );
    });
    return await Promise.race([lookupPromise, timeoutPromise]);
  } catch (error) {
    console.warn(
      `[EventFlow] Could not look up product tags for ${shopDomain}; falling back to line item properties only.`,
      error,
    );
    return {};
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

export async function processNormalizedOrder(params: {
  shopDomain: string;
  order: NormalizedOrderInput;
  mode: "create_or_sync" | "order_updated_only";
  webhook?: {
    webhookId: string;
    shopifyEventId?: string | null;
    topic: string;
  };
  db?: typeof prisma;
}): Promise<ProcessOrderResult> {
  const db = params.db ?? prisma;

  const shop = await db.shop.findUnique({
    where: { shopDomain: params.shopDomain },
    select: { id: true, uninstalledAt: true, currencyCode: true },
  });
  if (!shop || shop.uninstalledAt !== null) {
    return { status: "shop_not_found", createdBookings: 0, existingBookings: 0 };
  }

  const eligibleLineItems = params.order.lineItems.filter(isEligibleEventLineItem);

  try {
    return await db.$transaction(async (tx) => {
      if (params.webhook) {
        await tx.processedWebhook.create({
          data: {
            shopDomain: params.shopDomain,
            webhookId: params.webhook.webhookId,
            shopifyEventId: params.webhook.shopifyEventId ?? null,
            topic: params.webhook.topic,
            status: "PROCESSED",
          },
        });
      }

      const existingOrder = await tx.shopifyOrder.findUnique({
        where: {
          shopId_shopifyOrderId: {
            shopId: shop.id,
            shopifyOrderId: params.order.shopifyOrderId,
          },
        },
        select: { id: true, financialStatus: true },
      });

      if (eligibleLineItems.length === 0 && !existingOrder) {
        return {
          status: "ignored_not_eligible",
          createdBookings: 0,
          existingBookings: 0,
        };
      }

      const existingIsPaid =
        existingOrder?.financialStatus?.trim().toUpperCase() === "PAID";
      const incomingStatus = params.order.financialStatus.trim().toUpperCase();
      // Preserve a manually marked PAID status against stale/re-delivered PENDING webhooks.
      const nextFinancialStatus =
        existingIsPaid && incomingStatus === "PENDING"
          ? "PAID"
          : params.order.financialStatus;

      const orderRecord = await tx.shopifyOrder.upsert({
        where: {
          shopId_shopifyOrderId: {
            shopId: shop.id,
            shopifyOrderId: params.order.shopifyOrderId,
          },
        },
        create: {
          shopId: shop.id,
          shopifyOrderId: params.order.shopifyOrderId,
          orderName: params.order.orderName,
          financialStatus: params.order.financialStatus,
          fulfillmentStatus: params.order.fulfillmentStatus,
          cancelledAt: params.order.cancelledAt,
          totalPrice: new Prisma.Decimal(params.order.totalPrice),
          currencyCode: params.order.currencyCode || shop.currencyCode || "USD",
        },
        update: {
          orderName: params.order.orderName,
          financialStatus: nextFinancialStatus,
          fulfillmentStatus: params.order.fulfillmentStatus,
          cancelledAt: params.order.cancelledAt,
          totalPrice: new Prisma.Decimal(params.order.totalPrice),
          processedAt: new Date(),
        },
        select: { id: true },
      });

      // On orders/updated for an already-synced order, update ONLY the order mirror.
      if (params.mode === "order_updated_only" && existingOrder) {
        const existingBookingsCount = await tx.booking.count({
          where: { shopId: shop.id, shopifyOrderDbId: existingOrder.id },
        });
        if (existingBookingsCount > 0) {
          return {
            status: "updated_mirror",
            createdBookings: 0,
            existingBookings: existingBookingsCount,
          };
        }
      }

      if (eligibleLineItems.length === 0) {
        return {
          status: "updated_mirror",
          createdBookings: 0,
          existingBookings: 0,
        };
      }

      let createdBookings = 0;
      let existingBookings = 0;

      for (const item of eligibleLineItems) {
        const duplicateBooking = await tx.booking.findUnique({
          where: {
            shopId_shopifyOrderDbId_shopifyLineItemId: {
              shopId: shop.id,
              shopifyOrderDbId: orderRecord.id,
              shopifyLineItemId: item.shopifyLineItemId,
            },
          },
          select: { id: true },
        });

        if (duplicateBooking) {
          existingBookings += 1;
          continue;
        }

        const deletedTombstone = await tx.processedWebhook.findUnique({
          where: {
            webhookId: deletedBookingTombstoneId(
              shop.id,
              orderRecord.id,
              item.shopifyLineItemId,
            ),
          },
          select: { id: true },
        });

        if (deletedTombstone) {
          existingBookings += 1;
          continue;
        }

        const extracted = extractValidatedBookingData(item, params.order.customer);
        const customerEmail = extracted.customerEmail || params.order.customer.email;

        let customerId: string;
        if (customerEmail) {
          const customer = await tx.customer.upsert({
            where: { shopId_email: { shopId: shop.id, email: customerEmail } },
            create: {
              shopId: shop.id,
              shopifyCustomerId: params.order.customer.shopifyCustomerId,
              fullName: extracted.customerName,
              email: customerEmail,
              phone: extracted.customerPhone || params.order.customer.phone,
            },
            update: {
              ...(params.order.customer.shopifyCustomerId
                ? { shopifyCustomerId: params.order.customer.shopifyCustomerId }
                : {}),
              ...(extracted.customerPhone ? { phone: extracted.customerPhone } : {}),
            },
            select: { id: true },
          });
          customerId = customer.id;
        } else {
          const customer = await tx.customer.create({
            data: {
              shopId: shop.id,
              shopifyCustomerId: params.order.customer.shopifyCustomerId,
              fullName: extracted.customerName,
              email: null,
              phone: extracted.customerPhone || params.order.customer.phone,
            },
            select: { id: true },
          });
          customerId = customer.id;
        }

        await tx.booking.create({
          data: {
            shopId: shop.id,
            customerId,
            shopifyOrderDbId: orderRecord.id,
            shopifyLineItemId: item.shopifyLineItemId,
            customerName: extracted.customerName,
            customerEmail: extracted.customerEmail,
            customerPhone: extracted.customerPhone,
            eventType: extracted.eventType,
            eventDate: extracted.eventDate,
            startTime: extracted.startTime,
            eventLocation: extracted.eventLocation,
            guestCount: extracted.guestCount,
            packageProductId: item.productId,
            packageVariantId: item.variantId,
            packageTitle: extracted.packageTitle,
            bookingAmount: new Prisma.Decimal(item.discountedLineTotal),
            taxAmount: new Prisma.Decimal(item.taxAmount ?? "0.00"),
            currencyCode: params.order.currencyCode || shop.currencyCode || "USD",
            additionalRequirements: extracted.additionalRequirements,
            hasMissingDetails: extracted.hasMissingDetails,
            status: "PENDING",
          },
        });
        createdBookings += 1;
      }

      return {
        status: "processed",
        createdBookings,
        existingBookings,
      };
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return { status: "duplicate_webhook", createdBookings: 0, existingBookings: 0 };
    }
    throw error;
  }
}

const SYNC_ORDERS_QUERY = `#graphql
  query EventFlowSyncOrders($first: Int!, $after: String) {
    orders(first: $first, after: $after, sortKey: CREATED_AT, reverse: true) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        name
        displayFinancialStatus
        displayFulfillmentStatus
        cancelledAt
        email
        phone
        totalPriceSet {
          shopMoney {
            amount
            currencyCode
          }
        }
        totalTaxSet {
          shopMoney {
            amount
          }
        }
        lineItems(first: 50) {
          nodes {
            id
            title
            variantTitle
            quantity
            discountedTotalSet {
              shopMoney {
                amount
                currencyCode
              }
            }
            taxLines {
              priceSet {
                shopMoney {
                  amount
                }
              }
            }
            product {
              id
              tags
            }
            variant {
              id
            }
            customAttributes {
              key
              value
            }
          }
        }
      }
    }
  }
`;

interface GraphqlOrderSyncResponse {
  data?: {
    orders?: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: Array<{
        id: string;
        name: string;
        displayFinancialStatus: string;
        displayFulfillmentStatus: string;
        cancelledAt: string | null;
        email: string | null;
        phone: string | null;
        totalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
        totalTaxSet?: { shopMoney: { amount: string } } | null;
        lineItems: {
          nodes: Array<{
            id: string;
            title: string;
            variantTitle: string | null;
            quantity: number;
            discountedTotalSet: { shopMoney: { amount: string; currencyCode: string } };
            taxLines?: Array<{ priceSet: { shopMoney: { amount: string } } }>;
            product: { id: string; tags: string[] } | null;
            variant: { id: string } | null;
            customAttributes: Array<{ key: string; value: string | null }>;
          }>;
        };
      }>;
    };
  };
  errors?: Array<{ message?: string }>;
}

export async function syncRecentShopifyOrders(params: {
  shopDomain: string;
  admin: AdminGraphqlClient & {
    graphql: (
      query: string,
      options?: { variables?: Record<string, unknown> },
    ) => Promise<{ json: () => Promise<unknown> }>;
  };
  maxPages?: number;
  maxDurationMs?: number;
  db?: typeof prisma;
}) {
  const maxPages = params.maxPages ?? 4;
  const deadline = Date.now() + (params.maxDurationMs ?? 20_000);
  let after: string | null = null;
  let pages = 0;
  let scannedOrders = 0;
  let createdBookings = 0;
  let existingBookings = 0;

  while (pages < maxPages) {
    if (pages > 0 && Date.now() >= deadline) {
      console.warn(
        `[EventFlow] Order sync stopped at ${pages} page(s) to stay within serverless timeout.`,
      );
      break;
    }
    const response = await params.admin.graphql(SYNC_ORDERS_QUERY, {
      variables: { first: 25, after },
    });
    const json = (await response.json()) as GraphqlOrderSyncResponse;
    if (json.errors && json.errors.length > 0) {
      throw new Error(json.errors.map((e) => e.message ?? "GraphQL error").join("; "));
    }

    const ordersConnection = json.data?.orders;
    if (!ordersConnection) break;

    for (const node of ordersConnection.nodes) {
      scannedOrders += 1;
      const normalized: NormalizedOrderInput = {
        shopifyOrderId: node.id,
        orderName: node.name,
        financialStatus: (node.displayFinancialStatus || "PENDING").toUpperCase(),
        fulfillmentStatus: (node.displayFulfillmentStatus || "UNFULFILLED").toUpperCase(),
        cancelledAt: node.cancelledAt ? new Date(node.cancelledAt) : null,
        totalPrice: new Decimal(node.totalPriceSet.shopMoney.amount || "0").toFixed(2),
        currencyCode: node.totalPriceSet.shopMoney.currencyCode,
        customer: {
          shopifyCustomerId: null,
          fullName: "Customer",
          email: (node.email || "").trim().toLowerCase() || null,
          phone: (node.phone || "").trim() || null,
        },
        lineItems: (() => {
          const orderTax = new Decimal(node.totalTaxSet?.shopMoney?.amount || "0").toFixed(2);
          const allLinesSum = node.lineItems.nodes.reduce<Decimal>(
            (acc, li) => acc.plus(new Decimal(li.discountedTotalSet.shopMoney.amount || "0")),
            new Decimal(0),
          );
          return node.lineItems.nodes.map((li) => {
            const discountedLineTotal = new Decimal(
              li.discountedTotalSet.shopMoney.amount || "0",
            ).toFixed(2);
            const taxAmount = computeLineItemTaxAmount({
              lineTaxAmounts: (li.taxLines ?? []).map((tl) => tl.priceSet?.shopMoney?.amount),
              lineNetTotal: discountedLineTotal,
              orderTotalTax: orderTax,
              allLinesNetTotalSum: allLinesSum,
            });
            return {
              shopifyLineItemId: li.id,
              productId: li.product?.id ?? null,
              variantId: li.variant?.id ?? null,
              title: li.title,
              variantTitle: li.variantTitle,
              quantity: Math.max(1, li.quantity || 1),
              discountedLineTotal,
              taxAmount,
              properties: buildPropertyMap(li.customAttributes),
              productTags: li.product?.tags ?? [],
            };
          });
        })(),
      };

      const res = await processNormalizedOrder({
        shopDomain: params.shopDomain,
        order: normalized,
        mode: "create_or_sync",
        db: params.db,
      });
      createdBookings += res.createdBookings;
      existingBookings += res.existingBookings;
    }

    pages += 1;
    if (!ordersConnection.pageInfo.hasNextPage || !ordersConnection.pageInfo.endCursor) {
      break;
    }
    after = ordersConnection.pageInfo.endCursor;
  }

  return { scannedOrders, createdBookings, existingBookings };
}
