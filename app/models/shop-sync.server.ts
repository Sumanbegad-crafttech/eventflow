import prisma from "../db.server";

export interface AuthenticatedShop {
  id: string;
  shopDomain: string;
  name: string;
  currencyCode: string | null;
  ianaTimezone: string | null;
  metadataSyncedAt: Date | null;
}

export interface AdminGraphqlClient {
  graphql: (query: string) => Promise<{ json: () => Promise<unknown> }>;
}

const SHOP_METADATA_QUERY = `#graphql
  query EventFlowShopMetadata {
    shop {
      name
      currencyCode
      ianaTimezone
    }
  }
`;

const METADATA_STALE_MS = 24 * 60 * 60 * 1000;

interface ShopGraphqlResponse {
  data?: {
    shop?: {
      name?: string | null;
      currencyCode?: string | null;
      ianaTimezone?: string | null;
    } | null;
  };
  errors?: Array<{ message?: string }>;
}

async function fetchShopMetadataFromShopify(
  admin: AdminGraphqlClient,
): Promise<{ name: string; currencyCode: string; ianaTimezone: string }> {
  const response = await admin.graphql(SHOP_METADATA_QUERY);
  const payload = (await response.json()) as ShopGraphqlResponse;

  if (payload.errors && payload.errors.length > 0) {
    throw new Error(payload.errors.map((e) => e.message ?? "Unknown GraphQL error").join("; "));
  }

  const shopData = payload.data?.shop;
  if (!shopData?.currencyCode || !shopData?.ianaTimezone) {
    throw new Error("Admin GraphQL shop query returned missing currencyCode or ianaTimezone");
  }

  return {
    name: shopData.name?.trim() || "",
    currencyCode: shopData.currencyCode.trim(),
    ianaTimezone: shopData.ianaTimezone.trim(),
  };
}

/**
 * Ensures a Shop row exists and syncs currencyCode + ianaTimezone via Admin GraphQL
 * whenever metadata has never been synced (including retry after prior failure) or is stale.
 * Never falls back silently to USD/UTC.
 */
export async function syncShopMetadata(
  shopDomain: string,
  admin: AdminGraphqlClient,
  db = prisma,
): Promise<AuthenticatedShop> {
  const existing = await db.shop.findUnique({
    where: { shopDomain },
    select: {
      id: true,
      shopDomain: true,
      name: true,
      currencyCode: true,
      ianaTimezone: true,
      metadataSyncedAt: true,
      uninstalledAt: true,
    },
  });

  const isStale =
    !existing?.metadataSyncedAt ||
    !existing.currencyCode ||
    !existing.ianaTimezone ||
    Date.now() - existing.metadataSyncedAt.getTime() > METADATA_STALE_MS;

  if (!isStale && existing) {
    if (existing.uninstalledAt !== null) {
      return db.shop.update({
        where: { id: existing.id },
        data: {
          uninstalledAt: null,
          subscriptionCheckedAt: null,
        },
        select: {
          id: true,
          shopDomain: true,
          name: true,
          currencyCode: true,
          ianaTimezone: true,
          metadataSyncedAt: true,
        },
      });
    }
    return {
      id: existing.id,
      shopDomain: existing.shopDomain,
      name: existing.name,
      currencyCode: existing.currencyCode,
      ianaTimezone: existing.ianaTimezone,
      metadataSyncedAt: existing.metadataSyncedAt,
    };
  }

  try {
    const metadata = await fetchShopMetadataFromShopify(admin);
    return await db.shop.upsert({
      where: { shopDomain },
      create: {
        shopDomain,
        name: metadata.name || shopDomain.replace(".myshopify.com", ""),
        currencyCode: metadata.currencyCode,
        ianaTimezone: metadata.ianaTimezone,
        metadataSyncedAt: new Date(),
      },
      update: {
        name: metadata.name || existing?.name || shopDomain.replace(".myshopify.com", ""),
        currencyCode: metadata.currencyCode,
        ianaTimezone: metadata.ianaTimezone,
        metadataSyncedAt: new Date(),
        uninstalledAt: null,
      },
      select: {
        id: true,
        shopDomain: true,
        name: true,
        currencyCode: true,
        ianaTimezone: true,
        metadataSyncedAt: true,
      },
    });
  } catch (error) {
    console.error(
      `[EventFlow] Failed to fetch shop currency/timezone via Admin GraphQL for ${shopDomain}:`,
      error,
    );
    // Keep metadataSyncedAt null so the next load retries the Admin GraphQL fetch.
    return db.shop.upsert({
      where: { shopDomain },
      create: {
        shopDomain,
        name: shopDomain.replace(".myshopify.com", ""),
        currencyCode: null,
        ianaTimezone: null,
        metadataSyncedAt: null,
      },
      update: {
        uninstalledAt: null,
      },
      select: {
        id: true,
        shopDomain: true,
        name: true,
        currencyCode: true,
        ianaTimezone: true,
        metadataSyncedAt: true,
      },
    });
  }
}
