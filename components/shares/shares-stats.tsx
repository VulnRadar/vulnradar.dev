import { useTranslations } from "next-intl";
import { getSafetyRating } from "@/lib/scanner/safety-rating";
import { StatSummary } from "@/components/shared/stat-summary";
import type { Share } from "./shares-types";

interface SharesStatsProps {
  shares: Share[];
}

/** The verdicts partition the links, so they are parts of a whole: the total as
 *  text, a proportional bar and a dot legend (ledger 6k10), not four numbers. */
export function SharesStats({ shares }: SharesStatsProps) {
  const t = useTranslations("shares");
  const count = (rating: "safe" | "caution" | "unsafe") =>
    shares.filter((s) => getSafetyRating(s.findings) === rating).length;

  return (
    <div
      role="group"
      aria-label={t("statsLabel")}
      data-skeleton-section="summary"
    >
      <StatSummary
        total={shares.length}
        totalLabel={t("statsTotal", { count: shares.length })}
        parts={[
          {
            key: "clean",
            label: t("statsClean"),
            count: count("safe"),
            tone: "ok",
          },
          {
            key: "warnings",
            label: t("statsWarnings"),
            count: count("caution"),
            tone: "warn",
          },
          {
            key: "exploitable",
            label: t("statsExploitable"),
            count: count("unsafe"),
            tone: "severity-critical",
          },
        ]}
      />
    </div>
  );
}
