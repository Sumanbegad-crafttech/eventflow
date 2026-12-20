interface ConfirmModalProps {
  id: string;
  heading: string;
  body: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: "primary" | "critical";
  loading?: boolean;
  onConfirm: () => void;
}

export function ConfirmModal({
  id,
  heading,
  body,
  confirmLabel,
  cancelLabel = "Cancel",
  tone = "critical",
  loading = false,
  onConfirm,
}: ConfirmModalProps) {
  return (
    <s-modal id={id} heading={heading}>
      <s-paragraph>{body}</s-paragraph>
      <s-button
        slot="secondary-actions"
        commandFor={id}
        command="--hide"
      >
        {cancelLabel}
      </s-button>
      <s-button
        slot="primary-action"
        variant="primary"
        tone={tone === "critical" ? "critical" : "auto"}
        {...(loading ? { loading: true } : {})}
        commandFor={id}
        command="--hide"
        onClick={onConfirm}
      >
        {confirmLabel}
      </s-button>
    </s-modal>
  );
}
