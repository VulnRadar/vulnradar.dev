"use client";

// Client for one reason: react-icons' FaGithub renders through
// React.createContext, which a Server Component cannot call. Nothing in here
// holds state or handles an event; the page above it is still the Server
// Component that reads the balances, and it hands them down already resolved.

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Monitor, Sparkles } from "lucide-react";
import { FaGithub } from "react-icons/fa";
import type { IconType } from "react-icons";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SkeletonBlock, SkeletonText } from "@/components/shared/skeleton";
import { InfoHint } from "@/components/shared/info-hint";
import { ROUTES } from "@/lib/config/client-constants";
import {
  CREDIT_KINDS,
  CREDIT_KIND_ORDER,
  type CreditKindId,
} from "./credit-kinds";
import { useCreditFormat } from "./credit-format";
import { CreditMeter, useAllowanceSentence } from "./credit-allowance";
import type { CreditSnapshot } from "./credit-usage";

/** Kept out of credit-kinds.ts so that table stays plain serializable data a
 *  Server Component can hand to a client one. */
const ICONS: Record<CreditKindId, LucideIcon | IconType> = {
  ai: Sparkles,
  github: FaGithub,
  browser: Monitor,
};

/** A full allowance of the usual size, for the loading picture's sentence. */
function standIn(kind: CreditKindId) {
  return {
    freeLimit: kind === "browser" ? 400 : 8_000_000,
    freeUsed: 0,
    windowHours: 5,
    resetsAt: "2026-12-22T19:00:00Z",
    usingOwnKey: false,
  } as CreditSnapshot;
}

/**
 * The credits hub: every balance on one page.
 *
 * Laid out as a statement, not a shop. Three products of the same shape with
 * different numbers is a list to be read down, so the rows share a left edge,
 * a hairline divider and one column of figures, rather than becoming three
 * identical marketing cards in a grid. The only per-row decoration is the
 * allowance track, which earns its place by drawing the actual mechanic: free
 * allowance first, purchased balance only after it runs out.
 *
 * Without snapshots this is its own loading picture: everything that does not
 * come from the account is real, the balances are bones.
 */
export function CreditsOverview({
  snapshots,
}: {
  snapshots?: Record<CreditKindId, CreditSnapshot>;
}) {
  const t = useTranslations("billing");
  const { count, unit } = useCreditFormat();
  const allowanceSentence = useAllowanceSentence();
  return (
    <div className="flex flex-col gap-8">
      <div data-skeleton-section="header" className="max-w-2xl">
        <div className="flex items-center gap-2">
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
            {t("overview.heading")}
          </h1>
          <InfoHint label={t("overview.hintLabel")} size="lg">
            <span className="block">{t("overview.hintSpent")}</span>
            <span className="mt-2 block">{t("overview.hintPriced")}</span>
          </InfoHint>
        </div>
        <p className="mt-2 text-sm text-muted-foreground leading-relaxed">
          {t("overview.lead")}
        </p>
      </div>

      <ul
        data-skeleton-section="kinds"
        className="rounded-xl border border-border bg-card divide-y divide-border"
      >
        {CREDIT_KIND_ORDER.map((kindId) => {
          const kind = CREDIT_KINDS[kindId];
          const snapshot = snapshots?.[kindId];
          const Icon = ICONS[kindId];
          return (
            <li key={kindId} className="p-5 sm:p-6">
              <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:gap-8">
                <div className="min-w-0 flex-1">
                  <h2 className="flex items-start gap-2 text-base font-semibold tracking-tight text-foreground">
                    {/* LeadingIcon takes a lucide icon; FaGithub is not one. Same
                        utility: the icon stays on the first line when the name
                        wraps. */}
                    <span
                      aria-hidden="true"
                      className="icon-lead items-center text-base text-muted-foreground"
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    {t(`kinds.${kindId}.name`)}
                  </h2>
                  <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                    {t(`kinds.${kindId}.buys`)}
                  </p>
                  <div className="mt-4 max-w-md space-y-2">
                    {snapshot ? (
                      <CreditMeter snapshot={snapshot} />
                    ) : (
                      <SkeletonBlock height={8} className="rounded-full" />
                    )}
                    <p className="text-xs text-muted-foreground">
                      {snapshot ? (
                        allowanceSentence(kind, snapshot)
                      ) : (
                        // The usual sentence, so it wraps as the real one will.
                        <SkeletonText>
                          {allowanceSentence(kind, standIn(kindId))}
                        </SkeletonText>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 sm:w-44 sm:shrink-0 sm:flex-col sm:items-end sm:justify-start sm:gap-3 sm:text-right">
                  <div>
                    <p className="text-2xl font-semibold tabular-nums leading-none text-foreground">
                      {snapshot ? (
                        count(snapshot.purchased)
                      ) : (
                        <SkeletonText>0</SkeletonText>
                      )}
                    </p>
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      {t("overview.purchased", { unit: unit(kindId) })}
                    </p>
                  </div>
                  {/* A translated label can run longer than "Buy tokens": it
                      wraps inside the column instead of spilling out of it. */}
                  <Button
                    variant="outline"
                    className="h-auto min-h-11 px-4 py-2 shrink-0 whitespace-normal text-center sm:max-w-full"
                    asChild
                  >
                    <Link href={kind.path}>
                      {t("overview.buy", { unit: unit(kindId) })}
                    </Link>
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <div
        data-skeleton-section="footnote"
        className="max-w-2xl space-y-2 text-sm text-muted-foreground"
      >
        <p>
          {t.rich("overview.footer", {
            link: (chunks) => (
              <Link
                href={`${ROUTES.PROFILE}?tab=billing`}
                className="underline underline-offset-2 rounded-sm hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                {chunks}
              </Link>
            ),
          })}
        </p>
      </div>
    </div>
  );
}
