import { formatMoney } from "../lib/format";

export type MoneyEmphasis = "default" | "positive" | "negative" | "strong";

export function MoneyDisplay({
  amount,
  currencyCode,
  emphasis = "default",
}: {
  amount: string | number;
  currencyCode: string | null | undefined;
  emphasis?: MoneyEmphasis;
}) {
  const formatted = formatMoney(amount, currencyCode);
  const className =
    emphasis === "positive"
      ? "ef-tabular ef-money-positive"
      : emphasis === "negative"
        ? "ef-tabular ef-money-negative"
        : emphasis === "strong"
          ? "ef-tabular ef-money-strong"
          : "ef-tabular";

  return <span className={className}>{formatted}</span>;
}
