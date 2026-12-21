import { Link } from "react-router";

interface ConfirmModalProps {
  id: string;
  heading: string;
  body: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: "primary" | "critical";
  loading?: boolean;
  onConfirm: () => void;
  primaryLink?: {
    label: string;
    to: string;
  };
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
  primaryLink,
}: ConfirmModalProps) {
  return (
    <s-modal id={id} heading={heading}>
      <s-paragraph>{body}</s-paragraph>
      {primaryLink ? (
        <div className="ef-modal-actions">
          <s-button
            variant="tertiary"
            commandFor={id}
            command="--hide"
          >
            {cancelLabel}
          </s-button>
          <s-button
            variant="secondary"
            {...(loading ? { loading: true } : {})}
            commandFor={id}
            command="--hide"
            onClick={onConfirm}
          >
            {confirmLabel}
          </s-button>
          <Link
            to={primaryLink.to}
            className="ef-modal-primary-link"
            onClick={() => {
              const modalEl = document.getElementById(id) as
                | (HTMLElement & { hideOverlay?: () => void })
                | null;
              modalEl?.hideOverlay?.();
            }}
          >
            {primaryLink.label}
          </Link>
        </div>
      ) : (
        <>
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
        </>
      )}
    </s-modal>
  );
}
