interface EmptyStateCardProps {
  heading: string;
  subheading: string;
  actionLabel?: string;
  actionHref?: string;
  onAction?: () => void;
}

export function EmptyStateCard({
  heading,
  subheading,
  actionLabel,
  actionHref,
  onAction,
}: EmptyStateCardProps) {
  return (
    <s-empty-state heading={heading}>
      <s-text slot="subheading">{subheading}</s-text>
      {actionLabel && actionHref ? (
        <s-button slot="primary-action" variant="primary" href={actionHref}>
          {actionLabel}
        </s-button>
      ) : actionLabel && onAction ? (
        <s-button slot="primary-action" variant="primary" onClick={onAction}>
          {actionLabel}
        </s-button>
      ) : null}
    </s-empty-state>
  );
}
