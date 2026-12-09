interface SummaryCardProps {
  label: string;
  value: string | number;
  subtitle?: string;
  href?: string;
}

export function SummaryCard({ label, value, subtitle, href }: SummaryCardProps) {
  const content = (
    <s-stack direction="block" gap="small-100">
      <s-text color="subdued">{label}</s-text>
      <s-heading>{String(value)}</s-heading>
      {subtitle ? <s-text color="subdued">{subtitle}</s-text> : null}
    </s-stack>
  );

  if (href) {
    return (
      <s-clickable
        href={href}
        accessibilityLabel={`${label}: ${value}`}
        padding="base"
        borderWidth="base"
        borderRadius="base"
        background="base"
        inlineSize="100%"
      >
        {content}
      </s-clickable>
    );
  }

  return (
    <s-box
      padding="base"
      borderWidth="base"
      borderRadius="base"
      background="base"
    >
      {content}
    </s-box>
  );
}
