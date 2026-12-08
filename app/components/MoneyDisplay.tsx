import { formatMoney } from "../lib/format";

export function MoneyDisplay({
  amount,
  currencyCode,
}: {
  amount: string | number;
  currencyCode: string | null | undefined;
}) {
  return <s-text>{formatMoney(amount, currencyCode)}</s-text>;
}
