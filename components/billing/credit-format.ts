import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { formatCount, formatUsd, type CreditKindId } from "./credit-kinds";

/**
 * Numbers, prices and "30 minutes" for a credits surface, in the reader's
 * language.
 *
 * The plural rule and the noun live in billing.units.*, because "1 minute" is
 * "1 minuto" in one language and "1分" in another, and a count that carries a
 * fraction (a 90 second session is 1.5 minutes) has to pick its form from the
 * language's rule, not from `amount === 1`. The digits go in already formatted
 * so the fraction stays at one decimal whatever the language.
 *
 * `unit` is the bare plural noun for a sentence that has no number of its own
 * ("purchased tokens"). It goes into the sentence as a value, so a sentence
 * that cannot take either noun without changing its other words is written
 * around it, not given a branch per noun.
 */
export function useCreditFormat() {
  const t = useTranslations("billing");
  const fmt = useFormatters();
  return useMemo(
    () => ({
      count: (amount: number) => formatCount(amount, fmt),
      usd: (cents: number) => formatUsd(cents, fmt),
      unit: (kindId: CreditKindId) =>
        t(kindId === "browser" ? "unit.minutes" : "unit.tokens"),
      units: (kindId: CreditKindId, amount: number) =>
        t(kindId === "browser" ? "units.minutes" : "units.tokens", {
          count: amount,
          amount: formatCount(amount, fmt),
        }),
    }),
    [t, fmt],
  );
}
