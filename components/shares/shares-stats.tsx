import { getSafetyRating } from "@/lib/scanner/safety-rating";
import { StatCards } from "@/components/shared/stat-cards";
import type { Share } from "./shares-types";

interface SharesStatsProps {
  shares: Share[];
}

export function SharesStats({ shares }: SharesStatsProps) {
  const clean = shares.filter(
    (s) => getSafetyRating(s.findings) === "safe",
  ).length;
  const caution = shares.filter(
    (s) => getSafetyRating(s.findings) === "caution",
  ).length;
  const unsafe = shares.filter(
    (s) => getSafetyRating(s.findings) === "unsafe",
  ).length;

  return (
    <StatCards
      items={[
        {
          value: shares.length,
          label: "Links live",
        },
        {
          value: clean,
          label: "Clean",
        },
        {
          value: caution,
          label: "Have warnings",
        },
        {
          value: unsafe,
          label: "Exploitable",
        },
      ]}
    />
  );
}
