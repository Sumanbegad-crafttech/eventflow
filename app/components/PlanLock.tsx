export type RequiredPlanLabel = "Growth" | "Pro" | "Growth/Pro";

export function LockedFeatureCard({
  title,
  description,
  requiredPlan,
  compact = false,
}: {
  title: string;
  description: string;
  requiredPlan: RequiredPlanLabel;
  compact?: boolean;
}) {
  return (
    <div className={compact ? "ef-kpi-card ef-locked-card" : "ef-muted-panel ef-locked-card"}>
      <s-stack direction="block" gap="small-200">
        <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="small-200">
          <s-text color="subdued">
            <strong>{title}</strong>
          </s-text>
          <s-badge tone="info" icon="lock">
            Available on {requiredPlan}
          </s-badge>
        </s-stack>
        <s-text color="subdued">{description}</s-text>
        <div>
          <s-button variant="secondary" icon="plan" href="/app/plans">
            View plans
          </s-button>
        </div>
      </s-stack>
    </div>
  );
}

export function LockedInlineCue({
  label,
  requiredPlan,
}: {
  label: string;
  requiredPlan: RequiredPlanLabel;
}) {
  return (
    <span className="ef-locked-inline">
      <s-badge tone="neutral" icon="lock">
        {label} · Available on {requiredPlan}
      </s-badge>
      <s-link href="/app/plans">Upgrade</s-link>
    </span>
  );
}

export function LimitReachedBanner({
  resourceLabel,
  used,
  limit,
  planName,
}: {
  resourceLabel: "active events" | "vendors";
  used: number;
  limit: number;
  planName: string;
}) {
  return (
    <s-banner
      tone="warning"
      heading={`${planName} plan limit reached (${used} of ${limit} ${resourceLabel})`}
    >
      <s-paragraph>
        {resourceLabel === "active events"
          ? `You have ${used} active events (non-Completed, non-Cancelled) out of your ${limit} ${planName} limit. Existing events remain viewable and editable, and Shopify bookings still sync automatically.`
          : `You have ${used} of ${limit} vendors on the ${planName} plan. Existing vendors remain viewable and editable.`}
      </s-paragraph>
      <div style={{ marginTop: "8px" }}>
        <s-button variant="primary" icon="plan" href="/app/plans">
          Upgrade plan
        </s-button>
      </div>
    </s-banner>
  );
}
