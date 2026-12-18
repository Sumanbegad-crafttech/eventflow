import { Prisma } from "@prisma/client";
import prisma from "../db.server";

export interface CustomerDataRequestPayload {
  shop_id?: number;
  shop_domain?: string;
  orders_requested?: number[];
  customer?: {
    id?: number | string | null;
    email?: string | null;
    phone?: string | null;
  };
  data_request?: { id?: number | string };
}

export interface CustomerRedactPayload {
  shop_id?: number;
  shop_domain?: string;
  customer?: {
    id?: number | string | null;
    email?: string | null;
    phone?: string | null;
  };
  orders_to_redact?: number[];
}

function toCustomerGid(id: number | string | null | undefined): string | null {
  if (id === null || id === undefined || id === "") return null;
  const s = String(id).trim();
  return s.startsWith("gid://") ? s : `gid://shopify/Customer/${s}`;
}

export async function handleCustomersDataRequest(params: {
  shopDomain: string;
  webhookId: string;
  shopifyEventId?: string | null;
  payload: CustomerDataRequestPayload;
  db?: typeof prisma;
}) {
  const db = params.db ?? prisma;

  try {
    return await db.$transaction(async (tx) => {
      await tx.processedWebhook.create({
        data: {
          shopDomain: params.shopDomain,
          webhookId: params.webhookId,
          shopifyEventId: params.shopifyEventId ?? null,
          topic: "customers/data_request",
          status: "PROCESSED",
        },
      });

      const shop = await tx.shop.findUnique({
        where: { shopDomain: params.shopDomain },
        select: { id: true },
      });

      if (!shop) {
        return { duplicate: false, found: false, exportSummary: null };
      }

      const customerGid = toCustomerGid(params.payload.customer?.id);
      const email = params.payload.customer?.email?.trim().toLowerCase() || null;

      const customers =
        customerGid || email
          ? await tx.customer.findMany({
              where: {
                shopId: shop.id,
                OR: [
                  ...(customerGid ? [{ shopifyCustomerId: customerGid }] : []),
                  ...(email ? [{ email }] : []),
                ],
              },
              include: {
                bookings: {
                  select: {
                    id: true,
                    eventType: true,
                    eventDate: true,
                    eventLocation: true,
                    guestCount: true,
                    packageTitle: true,
                    bookingAmount: true,
                    currencyCode: true,
                    status: true,
                  },
                },
                events: {
                  select: {
                    id: true,
                    name: true,
                    eventType: true,
                    eventDate: true,
                    eventLocation: true,
                    status: true,
                  },
                },
              },
            })
          : [];

      const exportPayload = {
        shopDomain: params.shopDomain,
        requestId: params.payload.data_request?.id ?? params.webhookId,
        generatedAt: new Date().toISOString(),
        customerCount: customers.length,
        records: customers.map((c) => ({
          customerId: c.id,
          bookings: c.bookings,
          events: c.events,
        })),
      };

      await tx.processedWebhook.update({
        where: { webhookId: params.webhookId },
        data: {
          notes: JSON.stringify(exportPayload).slice(0, 4000),
        },
      });

      return { duplicate: false, found: customers.length > 0, exportSummary: exportPayload };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { duplicate: true, found: false, exportSummary: null };
    }
    throw error;
  }
}

export async function handleCustomersRedact(params: {
  shopDomain: string;
  webhookId: string;
  shopifyEventId?: string | null;
  payload: CustomerRedactPayload;
  db?: typeof prisma;
}) {
  const db = params.db ?? prisma;

  try {
    return await db.$transaction(async (tx) => {
      await tx.processedWebhook.create({
        data: {
          shopDomain: params.shopDomain,
          webhookId: params.webhookId,
          shopifyEventId: params.shopifyEventId ?? null,
          topic: "customers/redact",
          status: "PROCESSED",
        },
      });

      const shop = await tx.shop.findUnique({
        where: { shopDomain: params.shopDomain },
        select: { id: true },
      });
      if (!shop) return { duplicate: false, redactedCustomers: 0, redactedBookings: 0 };

      const customerGid = toCustomerGid(params.payload.customer?.id);
      const email = params.payload.customer?.email?.trim().toLowerCase() || null;

      if (!customerGid && !email) {
        return { duplicate: false, redactedCustomers: 0, redactedBookings: 0 };
      }

      const matchedCustomers = await tx.customer.findMany({
        where: {
          shopId: shop.id,
          OR: [
            ...(customerGid ? [{ shopifyCustomerId: customerGid }] : []),
            ...(email ? [{ email }] : []),
          ],
        },
        select: { id: true },
      });

      if (matchedCustomers.length === 0) {
        return { duplicate: false, redactedCustomers: 0, redactedBookings: 0 };
      }

      const customerIds = matchedCustomers.map((c) => c.id);

      const redactedCustomers = await tx.customer.updateMany({
        where: { shopId: shop.id, id: { in: customerIds } },
        data: {
          fullName: "Redacted Customer",
          email: null,
          phone: null,
          notes: null,
          shopifyCustomerId: null,
        },
      });

      const redactedBookings = await tx.booking.updateMany({
        where: { shopId: shop.id, customerId: { in: customerIds } },
        data: {
          customerName: "Redacted Customer",
          customerEmail: "",
          customerPhone: "",
          additionalRequirements: null,
        },
      });

      return {
        duplicate: false,
        redactedCustomers: redactedCustomers.count,
        redactedBookings: redactedBookings.count,
      };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { duplicate: true, redactedCustomers: 0, redactedBookings: 0 };
    }
    throw error;
  }
}

export async function handleShopRedact(params: {
  shopDomain: string;
  webhookId: string;
  shopifyEventId?: string | null;
  db?: typeof prisma;
}) {
  const db = params.db ?? prisma;

  try {
    return await db.$transaction(async (tx) => {
      await tx.processedWebhook.create({
        data: {
          shopDomain: params.shopDomain,
          webhookId: params.webhookId,
          shopifyEventId: params.shopifyEventId ?? null,
          topic: "shop/redact",
          status: "PROCESSED",
        },
      });

      const shop = await tx.shop.findUnique({
        where: { shopDomain: params.shopDomain },
        select: { id: true },
      });
      // Billing history survives app uninstall, so always erase it here on GDPR shop/redact.
      await tx.shopBillingHistory.deleteMany({
        where: { shopDomain: params.shopDomain },
      });
      if (!shop) {
        await tx.session.deleteMany({ where: { shop: params.shopDomain } });
        return { duplicate: false, deletedShop: false };
      }

      // Delete bottom-up in FK order to satisfy Restrict constraints cleanly
      await tx.expense.deleteMany({ where: { shopId: shop.id } });
      await tx.task.deleteMany({ where: { shopId: shop.id } });
      await tx.eventVendor.deleteMany({ where: { shopId: shop.id } });
      await tx.event.deleteMany({ where: { shopId: shop.id } });
      await tx.booking.deleteMany({ where: { shopId: shop.id } });
      await tx.shopifyOrder.deleteMany({ where: { shopId: shop.id } });
      await tx.vendor.deleteMany({ where: { shopId: shop.id } });
      await tx.customer.deleteMany({ where: { shopId: shop.id } });
      await tx.session.deleteMany({ where: { shop: params.shopDomain } });
      await tx.shop.delete({ where: { id: shop.id } });

      return { duplicate: false, deletedShop: true };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { duplicate: true, deletedShop: false };
    }
    throw error;
  }
}
