import { describe, expect, it } from "vitest";
import { packPathProbes } from "@/lib/scanner/packs";
import { PROBE_BUDGET, type ScanTier } from "@/lib/scanner/probe-runner";
import type { Severity } from "@/lib/scanner/types";

/**
 * The runner stops at the budget: quick probes first, then the rest most
 * severe first. A request planned past it is never sent, so every path a
 * quick, critical or high check needs has to fit. Medium, low and info paths
 * may fall past the cut on a deep scan; that is the budget doing its job, not
 * a reason to raise it (owner decision C6).
 */
function plannedRequests(tier: ScanTier, severities: Severity[]): number {
  const keys = new Set<string>();
  for (const check of packPathProbes) {
    const quick = check.scanTier === "quick";
    if (tier === "quick" && !quick) continue;
    if (!quick && !severities.includes(check.severity)) continue;
    for (const path of check.paths)
      keys.add(
        `${check.method} ${path} ${JSON.stringify(check.range ?? null)}`,
      );
  }
  return keys.size;
}

describe("the pack path probes that have to fit the request budget", () => {
  it("every quick probe fits a quick scan", () => {
    expect(plannedRequests("quick", [])).toBeLessThanOrEqual(
      PROBE_BUDGET.quick,
    );
  });

  it("every quick, critical and high probe fits a deep scan", () => {
    expect(plannedRequests("deep", ["critical", "high"])).toBeLessThanOrEqual(
      PROBE_BUDGET.deep,
    );
  });
});
