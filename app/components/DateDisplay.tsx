import { formatDate } from "../lib/format";

export function DateDisplay({
  value,
  ianaTimezone,
}: {
  value: string | Date | null | undefined;
  ianaTimezone: string;
}) {
  return <s-text>{formatDate(value, ianaTimezone)}</s-text>;
}
