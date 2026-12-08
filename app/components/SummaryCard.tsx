interface SummaryCardProps {
  label: string;
  value: string | number;
  subtitle?: string;
}

export function SummaryCard({ label, value, subtitle }: SummaryCardProps) {
  return (
    <s-box
      padding="base"
      borderWidth="base"
      borderRadius="base"
      background="base"
    >
      <s-stack direction="block" gap="small-100">
        <s-text color="subdued">{label}</s-text>
        <s-heading>{String(value)}</s-heading>
        {subtitle ? <s-text color="subdued">{subtitle}</s-text> : null}
      </s-stack>
    </s-box>
  );
}
