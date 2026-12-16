import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { requireAuthenticatedShop } from "../models/shop.server";
import { buildShopPlanContext } from "../models/billing.server";
import { updateShopSettings } from "../models/shop-setup.server";
import { parseFormWithSchema, shopSettingsSchema } from "../lib/validation.server";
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
    select: { autoCreateDefaultTasks: true },
  });

  return {
    shop,
    planContext,
    autoCreateDefaultTasks: shopSettings?.autoCreateDefaultTasks ?? true,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop } = await requireAuthenticatedShop(request);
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

  return Response.json(
    { ok: false, formError: "Unsupported action." } satisfies ActionResponse,
    { status: 400 },
  );
};

export default function SettingsPage() {
  const { shop, planContext, autoCreateDefaultTasks } =
    useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionResponse>();
  const shopify = useAppBridge();

  const [autoTasks, setAutoTasks] = useState(autoCreateDefaultTasks);

  useEffect(() => {
    setAutoTasks(autoCreateDefaultTasks);
  }, [autoCreateDefaultTasks]);

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok && fetcher.data.toast) {
      shopify.toast.show(fetcher.data.toast);
    }
  }, [fetcher.state, fetcher.data, shopify]);

  const isSubmitting = fetcher.state !== "idle";

  const saveToggle = (nextValue: boolean) => {
    setAutoTasks(nextValue);
    const fd = new FormData();
    fd.set("intent", "updateSettings");
    fd.set("autoCreateDefaultTasks", nextValue ? "true" : "false");
    fetcher.submit(fd, { method: "post" });
  };

  return (
    <s-page heading="Settings" inlineSize="large">
      {fetcher.data && !fetcher.data.ok ? (
        <FormErrorBanner
          message={fetcher.data.formError}
          actionHref={fetcher.data.upgradeUrl}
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
