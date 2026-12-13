import { useLocale, useTranslations } from "next-intl";
import { cn } from "@/lib/ui/utils";
import type { CreditKind } from "./credit-kinds";
import { useCreditFormat } from "./credit-format";
import type { CreditSnapshot } from "./credit-usage";

/**
 * A reset time written in UTC, deterministically.
 *
 * Not the browser's own zone: these pages render on the server and hydrate in
 * the browser, and a zone-dependent date string differs between the two, which
 * is a hydration mismatch on the first paint of a page whose whole job is
 * showing correct numbers immediately. UTC is also the clock the allowance
 * actually resets on (lib/billing/browserbase-usage.ts's period boundary is
 * Date.UTC), so this is the honest label rather than a convenient one. The
 * words and the order of day and month are the reader's language's, from the
 * provider's locale, which the server and the browser share.
 */
export function formatResetUtc(
  iso: string,
  withTime: boolean,
  locale: string,
): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    ...(withTime
      ? {
          hour: "2-digit" as const,
          minute: "2-digit" as const,
          timeZoneName: "short" as const,
        }
      : {}),
  }).format(new Date(iso));
}

/** Free allowance left in the current period, floored at zero: a plan can be
 *  overspent into purchased credits, and a negative remainder is not a thing
 *  a reader can act on. */
function freeRemaining(snapshot: CreditSnapshot): number {
  if (snapshot.freeLimit <= 0) return 0;
  return Math.max(0, snapshot.freeLimit - snapshot.freeUsed);
}

/**
 * The one sentence that states where the free allowance stands.
 *
 * Written as prose rather than a stack of labelled figures because it is read
 * once, to answer "do I actually need to buy anything". The purchased balance
 * is deliberately NOT in here: it is the row's own headline number, and saying
 * it twice in one view is exactly the repetition this page set out to remove.
 */
export function useAllowanceSentence() {
  const t = useTranslations("billing");
  const locale = useLocale();
  const { count, unit } = useCreditFormat();
  return (kind: CreditKind, snapshot: CreditSnapshot): string => {
    if (snapshot.usingOwnKey) return t("allowance.ownKey");
    if (snapshot.freeLimit === -1) return t("allowance.uncapped");
    if (snapshot.freeLimit === 0)
      return t("allowance.none", { unit: unit(kind.id) });
    const resets = formatResetUtc(
      snapshot.resetsAt,
      kind.period === "window",
      locale,
    );
    const values = {
      unit: unit(kind.id),
      left: count(freeRemaining(snapshot)),
      limit: count(snapshot.freeLimit),
      resets,
    };
    return kind.period === "month"
      ? t("allowance.leftMonth", values)
      : t("allowance.leftWindow", { ...values, hours: snapshot.windowHours });
  };
}

/**
 * One track carrying both pools, in the order they are spent.
 *
 * Purchased credits are a fallback, never a substitute: a call the free
 * allowance covers never touches them (see lib/billing/ai-usage.ts). So the
 * bar is scaled to free allowance PLUS purchased balance and painted
 * left-to-right in spend order: what has already gone, then the free
 * allowance still to come, then the purchased balance beyond it. The shape is
 * the mechanic, which is why it is worth drawing at all.
 *
 * aria-hidden on purpose: the allowance sentence beside it already states both
 * numbers, and a progressbar role here would have to pick one of the two
 * pools to be its value.
 */
export function CreditMeter({
  snapshot,
  className,
}: {
  snapshot: CreditSnapshot;
  className?: string;
}) {
  // An own-provider key bypasses the cap rather than raising it, so there is
  // no allowance being drawn down and a bar showing one against a number that
  // is not being enforced would be a lie in picture form.
  if (snapshot.usingOwnKey) return null;

  const limit = Math.max(0, snapshot.freeLimit);
  const total = limit + Math.max(0, snapshot.purchased);
  if (total <= 0) return null;

  const spent = Math.min(Math.max(0, snapshot.freeUsed), limit);
  const pct = (n: number) => `${(n / total) * 100}%`;

  return (
    <div
      aria-hidden="true"
      className={cn(
        "flex h-2 w-full overflow-hidden rounded-full bg-muted",
        className,
      )}
    >
      <div className="bg-muted-foreground/45" style={{ width: pct(spent) }} />
      {/* Free allowance still to use: its own shade, so the bar reads as
          three parts (spent, left, purchased) instead of two blocks and a gap. */}
      <div
        className="bg-muted-foreground/15"
        style={{ width: pct(limit - spent) }}
      />
      <div
        className="bg-primary"
        style={{ width: pct(Math.max(0, snapshot.purchased)) }}
      />
    </div>
  );
}
