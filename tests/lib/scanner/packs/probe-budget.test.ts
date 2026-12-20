import { describe, expect, it } from "vitest";
import { packPathProbes } from "@/lib/scanner/packs";
import { PROBE_BUDGET, type ScanTier } from "@/lib/scanner/probe-runner";

/**
 * The runner stops at the budget, in pack order, so a request planned past it
 * is never sent and the checks that need it can never fire. Every pack's paths
 * together have to fit both tiers.
 */
function plannedRequests(tier: ScanTier): number {
  const keys = new Set<string>();
  for (const check of packPathProbes) {
    if (tier === "quick" && check.scanTier !== "quick") continue;
    for (const path of check.paths)
      keys.add(
        `${check.method} ${path} ${JSON.stringify(check.range ?? null)}`,
      );
  }
  return keys.size;
}

describe("every pack path probe inside the request budget", () => {
  it.each(["quick", "deep"] as const)("fits a %s scan", (tier) => {
    expect(plannedRequests(tier)).toBeLessThanOrEqual(PROBE_BUDGET[tier]);
  });
});
