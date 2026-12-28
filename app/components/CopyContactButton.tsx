import { useEffect, useRef, useState } from "react";
import { useAppBridge } from "@shopify/app-bridge-react";

interface CopyContactButtonProps {
  value: string;
  label: string;
  copiedToast: string;
  variant?: "secondary" | "tertiary";
}

export function CopyContactButton({
  value,
  label,
  copiedToast,
  variant = "secondary",
}: CopyContactButtonProps) {
  const shopify = useAppBridge();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(value);
      } else {
        throw new Error("Clipboard API unavailable");
      }
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = value;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
    }

    setCopied(true);
    shopify.toast.show(copiedToast);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 2000);
  };

  return (
    <s-button
      variant={variant}
      icon="clipboard"
      onClick={() => void handleCopy()}
    >
      {copied ? "Copied" : label}
    </s-button>
  );
}
