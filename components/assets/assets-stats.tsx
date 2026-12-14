"use client";

import { useTranslations } from "next-intl";
import { StatSummary } from "@/components/shared/stat-summary";
import type { AssetRow } from "./assets-types";

/**
 * Clean, Caution and Exploitable partition the hosts, so they are parts of a
 * whole: a proportional bar and a legend, not three numbers (ledger 6k19). The
 * total is the bar's own text. The h1 subtitle says the same count in a
 * sentence, which the old strip dropped its cell for; the summary keeps it
 * because the bar needs a whole to be a share of.
 */
export function AssetsStats({ assets }: { assets: AssetRow[] }) {
  const t = useTranslations("assets");
  const total = assets.length;
  if (total === 0) return null;

  const count = (rating: AssetRow["safetyRating"]) =>
    assets.filter((a) => a.safetyRating === rating).length;

  return (
    <div
      role="group"
      aria-label={t("statsLabel")}
      data-skeleton-section="summary"
    >
      <StatSummary
        total={total}
        totalLabel={t(total === 1 ? "hostSingular" : "hostPlural")}
        parts={[
          {
            key: "clean",
            label: t("verdictClean"),
            count: count("safe"),
            tone: "ok",
          },
          {
            key: "caution",
            label: t("verdictCaution"),
            count: count("caution"),
            tone: "warn",
          },
          {
            key: "exploitable",
            label: t("verdictExploitable"),
            count: count("unsafe"),
            tone: "severity-critical",
          },
        ]}
      />
    </div>
  );
}
