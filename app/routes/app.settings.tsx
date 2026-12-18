import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import {
  buildShopPlanContext,
  syncStorefrontBadgeMetafield,
  type BillingGraphqlClient,
} from "../models/billing.server";
import {
  updateShopSettings,
  updateStorefrontBadgePreference,
} from "../models/shop-setup.server";
import {
  parseFormWithSchema,
  shopSettingsSchema,
  storefrontBadgeSchema,
} from "../lib/validation.server";
import { PageHeaderBand, SectionHeader } from "../components/DesignPrimitives";
import { FormErrorBanner } from "../components/FormErrorBanner";
import { LockedInlineCue } from "../components/PlanLock";

interface ActionResponse {
  ok: boolean;
  toast?: string;
  formError?: string;
  upgradeUrl?: string;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
  const planContext = buildShopPlanContext(shop);
  const shopSettings = await prisma.shop.findUnique({
    where: { id: shop.id },
    select: { autoCreateDefaultTasks: true, hideStorefrontBadge: true },
  });

  return {
    shop,
    planContext,
    autoCreateDefaultTasks: shopSettings?.autoCreateDefaultTasks ?? true,
    hideStorefrontBadge: shopSettings?.hideStorefrontBadge ?? false,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, admin } = await requireAuthenticatedShop(request);
  const planContext = buildShopPlanContext(shop);
  const formData = await request.formData();
  const intent = String(formData.get("intent") ?? "");

  if (intent === "updateSettings") {
    if (!planContext.features.defaultTasks) {
      return Response.json(
        {
          ok: false,
          formError:
            "Auto-created event task checklists are available on Growth and Pro plans.",
          upgradeUrl: "/app/plans",
        } satisfies ActionResponse,
        { status: 403 },
      );
    }
    const parsed = parseFormWithSchema(formData, shopSettingsSchema);
    if (!parsed.ok) {
      return Response.json(
        { ok: false, formError: parsed.formError } satisfies ActionResponse,
        { status: 400 },
      );
    }
    await updateShopSettings(shop.id, {
      autoCreateDefaultTasks: parsed.data.autoCreateDefaultTasks,
    });
    return Response.json({
      ok: true,
      toast: "Settings saved.",
    } satisfies ActionResponse);
  }

  if (intent === "updateStorefrontBadge") {
    if (!planContext.features.hideBadge) {
      return Response.json(
        {
          ok: false,
          formError:
            "Hiding the \"Powered by EventFlow\" badge is available on the Pro plan.",
          upgradeUrl: "/app/plans",
        } satisfies ActionResponse,
        { status: 403 },
      );
    }
    const parsed = parseFormWithSchema(formData, storefrontBadgeSchema);
    if (!parsed.ok) {
      return Response.json(
        { ok: false, formError: parsed.formError } satisfies ActionResponse,
        { status: 400 },
      );
    }
    await updateStorefrontBadgePreference(shop.id, {
      hideStorefrontBadge: parsed.data.hideStorefrontBadge,
    });
    await syncStorefrontBadgeMetafield(
      admin as unknown as BillingGraphqlClient,
      planContext.planKey,
      {
        hideStorefrontBadge: parsed.data.hideStorefrontBadge,
        shopId: shop.id,
      },
    );
    return Response.json({
      ok: true,
      toast: parsed.data.hideStorefrontBadge
        ? "Storefront badge hidden."
        : "Storefront badge shown.",
    } satisfies ActionResponse);
  }

  return Response.json(
    { ok: false, formError: "Unsupported action." } satisfies ActionResponse,
    { status: 400 },
  );
};

export default function SettingsPage() {
  const { shop, planContext, autoCreateDefaultTasks, hideStorefrontBadge } =
    useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionResponse>();
  const badgeFetcher = useFetcher<ActionResponse>();
  const shopify = useAppBridge();

  const [autoTasks, setAutoTasks] = useState(autoCreateDefaultTasks);
  const [hideBadge, setHideBadge] = useState(hideStorefrontBadge);

  useEffect(() => {
    setAutoTasks(autoCreateDefaultTasks);
  }, [autoCreateDefaultTasks]);

  useEffect(() => {
    setHideBadge(hideStorefrontBadge);
  }, [hideStorefrontBadge]);

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok && fetcher.data.toast) {
      shopify.toast.show(fetcher.data.toast);
    }
  }, [fetcher.state, fetcher.data, shopify]);

  useEffect(() => {
    if (badgeFetcher.state === "idle" && badgeFetcher.data?.ok && badgeFetcher.data.toast) {
      shopify.toast.show(badgeFetcher.data.toast);
    }
  }, [badgeFetcher.state, badgeFetcher.data, shopify]);

  const isSubmitting = fetcher.state !== "idle";
  const isBadgeSubmitting = badgeFetcher.state !== "idle";
  const activeError =
    (fetcher.data && !fetcher.data.ok ? fetcher.data : null) ??
    (badgeFetcher.data && !badgeFetcher.data.ok ? badgeFetcher.data : null);

  const saveToggle = (nextValue: boolean) => {
    setAutoTasks(nextValue);
    const fd = new FormData();
    fd.set("intent", "updateSettings");
    fd.set("autoCreateDefaultTasks", nextValue ? "true" : "false");
    fetcher.submit(fd, { method: "post" });
  };

  const saveBadgeToggle = (nextValue: boolean) => {
    setHideBadge(nextValue);
    const fd = new FormData();
    fd.set("intent", "updateStorefrontBadge");
    fd.set("hideStorefrontBadge", nextValue ? "true" : "false");
    badgeFetcher.submit(fd, { method: "post" });
  };

  return (
    <s-page heading="Settings" inlineSize="large">
      {activeError ? (
        <FormErrorBanner
          message={activeError.formError}
          actionHref={activeError.upgradeUrl}
        />
      ) : null}

      <s-stack direction="block" gap="base">
        <PageHeaderBand
          eyebrow="Configuration"
          title="Store Settings"
          subtitle="Configure task automation and inspect store defaults"
          secondaryActions={[
            { label: "Back to Dashboard", href: "/app", icon: "arrow-left" },
          ]}
        />

        <section className="ef-card">
          <s-stack direction="block" gap="base">
            <SectionHeader
              title="Task Automation"
              subtitle="Automatically populate a planning checklist when new events are created or converted from bookings"
              icon="clipboard-checklist"
            />

            <div className="ef-muted-panel">
              <s-stack
                direction="inline"
                justifyContent="space-between"
                alignItems="center"
                gap="base"
              >
                <s-stack direction="block" gap="small-100">
                  <s-heading>Create default tasks for new events</s-heading>
                  <s-text color="subdued">
                    Adds 8–9 standard checklist tasks tailored to Wedding, Birthday, Corporate,
                    Anniversary, Baby shower, or Other event types. Tasks remain fully editable
                    and deletable, and existing events are never modified.
                  </s-text>
                </s-stack>
                <s-stack direction="inline" alignItems="center" gap="small-200">
                  {planContext.features.defaultTasks ? (
                    <>
                      <s-badge
                        tone={autoTasks ? "success" : "neutral"}
                        icon={autoTasks ? "check-circle" : "clock"}
                      >
                        {autoTasks ? "ON" : "OFF"}
                      </s-badge>
                      <s-button
                        variant={autoTasks ? "secondary" : "primary"}
                        disabled={isSubmitting}
                        onClick={() => saveToggle(!autoTasks)}
                      >
                        {autoTasks ? "Turn Off" : "Turn On"}
                      </s-button>
                    </>
                  ) : (
                    <LockedInlineCue
                      label="Auto-created default tasks"
                      requiredPlan="Growth/Pro"
                    />
                  )}
                </s-stack>
              </s-stack>
            </div>
          </s-stack>
        </section>

        <section className="ef-card">
          <s-stack direction="block" gap="base">
            <SectionHeader
              title="Storefront Branding"
              subtitle="Control whether your Shopify storefront booking widget displays EventFlow attribution"
              icon="store"
            />

            <div className="ef-muted-panel">
              <s-stack
                direction="inline"
                justifyContent="space-between"
                alignItems="center"
                gap="base"
              >
                <s-stack direction="block" gap="small-100">
                  <s-heading>Hide &apos;Powered by EventFlow&apos; on my storefront booking form</s-heading>
                  <s-text color="subdued">
                    When turned on (Pro only), removes the &quot;Powered by EventFlow&quot; footer
                    from your storefront booking widget. Keeps the badge visible by default and
                    restores it automatically if your store leaves Pro.
                  </s-text>
                </s-stack>
                <s-stack direction="inline" alignItems="center" gap="small-200">
                  {planContext.features.hideBadge ? (
                    <>
                      <s-badge
                        tone={hideBadge ? "success" : "neutral"}
                        icon={hideBadge ? "check-circle" : "clock"}
                      >
                        {hideBadge ? "ON" : "OFF"}
                      </s-badge>
                      <s-button
                        variant={hideBadge ? "secondary" : "primary"}
                        disabled={isBadgeSubmitting}
                        onClick={() => saveBadgeToggle(!hideBadge)}
                      >
                        {hideBadge ? "Turn Off" : "Turn On"}
                      </s-button>
                    </>
                  ) : (
                    <>
                      <s-badge tone="neutral" icon="lock">
                        OFF
                      </s-badge>
                      <LockedInlineCue
                        label="Hide storefront badge"
                        requiredPlan="Pro"
                      />
                    </>
                  )}
                </s-stack>
              </s-stack>
            </div>
          </s-stack>
        </section>

        <section className="ef-card">
          <s-stack direction="block" gap="base">
            <SectionHeader
              title="Store Configuration"
              subtitle="Synced automatically from Shopify Admin GraphQL"
              icon="info"
            />
            <s-grid gridTemplateColumns="repeat(auto-fit, minmax(210px, 1fr))" gap="base">
              <div className="ef-muted-panel">
                <s-stack direction="block" gap="small-100">
                  <s-text color="subdued">Shop Domain</s-text>
                  <s-heading>{shop.shopDomain}</s-heading>
                </s-stack>
              </div>
              <div className="ef-muted-panel">
                <s-stack direction="block" gap="small-100">
                  <s-text color="subdued">Currency</s-text>
                  <s-heading>{shop.currencyCode || "Pending sync"}</s-heading>
                </s-stack>
              </div>
              <div className="ef-muted-panel">
                <s-stack direction="block" gap="small-100">
                  <s-text color="subdued">Timezone</s-text>
                  <s-heading>{shop.ianaTimezone || "Pending sync"}</s-heading>
                </s-stack>
              </div>
            </s-grid>
          </s-stack>
        </section>
      </s-stack>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
