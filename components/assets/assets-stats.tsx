"use client";

import { StatCards } from "@/components/shared/stat-cards";
import type { AssetRow } from "./assets-types";

export function AssetsStats({ assets }: { assets: AssetRow[] }) {
  const total = assets.length;
  const clean = assets.filter((a) => a.safetyRating === "safe").length;
  const caution = assets.filter((a) => a.safetyRating === "caution").length;
  const unsafe = assets.filter((a) => a.safetyRating === "unsafe").length;

  if (total === 0) return null;

  return (
    <StatCards
      items={[
        // No "Hosts scanned" cell. The h1 subtitle directly above this strip
        // already states that number in a sentence ("37 distinct hosts across
        // your recent scans"), so the page opened by printing the same figure
        // twice about fifty pixels apart, and unlike the /history case the
        // total here is not even independent information: the three cells
        // below partition it. HistoryStats dropped its equivalent cell for the
        // same reason.
        {
          value: clean,
          label: "Clean",
        },
        {
          value: caution,
          label: "Caution",
        },
        {
          value: unsafe,
          label: "Exploitable",
        },
      ]}
    />
  );
}
