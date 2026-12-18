import prisma from "../db.server";

export type SetupChecklistStepId =
  | "productTagged"
  | "themeBlock"
  | "testOrder"
  | "firstBooking";

export interface SetupChecklistStep {
  id: SetupChecklistStepId;
  title: string;
  description: string;
  done: boolean;
  autoDetected: boolean;
  canManualToggle: boolean;
  actionLabel: string;
  actionHref: string;
  isExternal: boolean;
}

export interface SetupChecklistState {
  dismissed: boolean;
  completedCount: number;
  totalCount: number;
  allDone: boolean;
  steps: SetupChecklistStep[];
}

export function buildSetupChecklist(
  shop: {
    shopDomain: string;
    setupDismissed: boolean;
    setupThemeBlockDone: boolean;
    setupProductTaggedDone: boolean;
    setupTestOrderDone: boolean;
  },
  counts: {
    totalBookings: number;
    reviewedBookingsCount: number;
    totalEvents: number;
  },
): SetupChecklistState {
  const storeSlug = shop.shopDomain.replace(/\.myshopify\.com$/i, "");
  const hasAnyBooking = counts.totalBookings > 0;
  const hasReviewedBooking =
    counts.reviewedBookingsCount > 0 || counts.totalEvents > 0;

  const steps: SetupChecklistStep[] = [
    {
      id: "productTagged",
      title: 'Tag a product with "eventflow-package"',
      description:
        'Add the tag "eventflow-package" to any event or wedding package product in Shopify Admin.',
      done: shop.setupProductTaggedDone,
      autoDetected: false,
      canManualToggle: true,
      actionLabel: "Open Products",
      actionHref: `https://admin.shopify.com/store/${storeSlug}/products`,
      isExternal: true,
    },
    {
      id: "themeBlock",
      title: "Add the EventFlow Booking Form block in Theme Editor",
      description:
        'Open your default Product template, click "Add block" -> Apps -> "EventFlow Booking Form", and Save.',
      done: shop.setupThemeBlockDone,
      autoDetected: false,
      canManualToggle: true,
      actionLabel: "Open Theme Editor",
      actionHref: `https://admin.shopify.com/store/${storeSlug}/themes/current/editor?template=product`,
      isExternal: true,
    },
    {
      id: "testOrder",
      title: "Place a test order (first booking received)",
      description:
        "Submit the booking form on your storefront product and complete checkout to capture your first order.",
      done: hasAnyBooking || shop.setupTestOrderDone,
      autoDetected: hasAnyBooking,
      canManualToggle: !hasAnyBooking,
      actionLabel: "Open Storefront",
      actionHref: `https://${shop.shopDomain}`,
      isExternal: true,
    },
    {
      id: "firstBooking",
      title: "Review & convert your first booking",
      description:
        "Open Bookings, confirm the customer's booking details, and click Convert to Event.",
      done: hasReviewedBooking,
      autoDetected: true,
      canManualToggle: false,
      actionLabel: "Go to Bookings",
      actionHref: "/app/bookings",
      isExternal: false,
    },
  ];

  const completedCount = steps.filter((s) => s.done).length;
  return {
    dismissed: shop.setupDismissed,
    completedCount,
    totalCount: steps.length,
    allDone: completedCount === steps.length,
    steps,
  };
}

export async function updateShopSetupChecklist(
  shopId: string,
  input:
    | { intent: "dismissChecklist"; dismissed: boolean }
    | {
        intent: "toggleChecklistStep";
        step: "themeBlock" | "productTagged" | "testOrder";
        done: boolean;
      },
  db = prisma,
): Promise<boolean> {
  if (input.intent === "dismissChecklist") {
    const res = await db.shop.updateMany({
      where: { id: shopId },
      data: { setupDismissed: input.dismissed },
    });
    return res.count > 0;
  }

  const data: Record<string, boolean> = {};
  if (input.step === "themeBlock") data.setupThemeBlockDone = input.done;
  if (input.step === "productTagged") data.setupProductTaggedDone = input.done;
  if (input.step === "testOrder") data.setupTestOrderDone = input.done;

  const res = await db.shop.updateMany({
    where: { id: shopId },
    data,
  });
  return res.count > 0;
}

export async function updateShopSettings(
  shopId: string,
  input: { autoCreateDefaultTasks: boolean },
  db = prisma,
): Promise<boolean> {
  const res = await db.shop.updateMany({
    where: { id: shopId },
    data: { autoCreateDefaultTasks: input.autoCreateDefaultTasks },
  });
  return res.count > 0;
}

export async function updateStorefrontBadgePreference(
  shopId: string,
  input: { hideStorefrontBadge: boolean },
  db = prisma,
): Promise<boolean> {
  const res = await db.shop.updateMany({
    where: { id: shopId },
    data: { hideStorefrontBadge: input.hideStorefrontBadge },
  });
  return res.count > 0;
}
