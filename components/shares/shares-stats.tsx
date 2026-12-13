import { getSafetyRating } from "@/lib/scanner/safety-rating";
import { plural } from "@/lib/ui/plural";
import { StatSummary } from "@/components/shared/stat-summary";
import type { Share } from "./shares-types";

interface SharesStatsProps {
  shares: Share[];
}

/** The verdicts partition the links, so they are parts of a whole: the total as
 *  text, a proportional bar and a dot legend (ledger 6k10), not four numbers. */
export function SharesStats({ shares }: SharesStatsProps) {
  const count = (rating: "safe" | "caution" | "unsafe") =>
    shares.filter((s) => getSafetyRating(s.findings) === rating).length;

  return (
    <div
      role="group"
      aria-label="Shared reports by verdict"
      data-skeleton-section="summary"
    >
      <StatSummary
        total={shares.length}
        totalLabel={`${plural(shares.length, "link")} live`}
        parts={[
          { key: "clean", label: "clean", count: count("safe"), tone: "ok" },
          {
            key: "warnings",
            label: "have warnings",
            count: count("caution"),
            tone: "warn",
          },
          {
            key: "exploitable",
            label: "exploitable",
            count: count("unsafe"),
            tone: "severity-critical",
          },
        ]}
      />
    </div>
  );
}
