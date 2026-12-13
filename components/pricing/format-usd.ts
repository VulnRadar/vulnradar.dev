import type { Formatters } from "@/lib/i18n/format";

/** A whole-dollar price in the reader's number format: "$5", "5 $", "US$ 5". */
export function formatUsd(fmt: Formatters, amount: number): string {
  return (
    fmt.number(amount, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 0,
    }) ?? `$${amount}`
  );
}
