import type { Vulnerability } from "@/lib/scanner/types";
import { tierOf } from "@/lib/scanner/finding-tier";
import { SEVERITY_ORDER } from "@/lib/config/client-constants";

/** Statuses that mean someone already dealt with the finding. */
const CLOSED = new Set(["fixed", "accepted_risk", "wont_fix"]);

/**
 * The findings to name in "Fix first: A, then B": the worst two that are still
 * open, exploitable before hardening at the same severity. Low and info are
 * never named: a scan with nothing above medium has no "first", and the
 * verdict sentence already says to fix them when convenient.
 */
export function fixFirstTitles(
  findings: readonly Pick<
    Vulnerability,
    "id" | "title" | "severity" | "remediation"
  >[],
  limit = 2,
): string[] {
  const rank = (s: string) => SEVERITY_ORDER.indexOf(s as never);
  return findings
    .filter(
      (f) =>
        rank(f.severity) !== -1 &&
        rank(f.severity) <= rank("medium") &&
        !(f.remediation && CLOSED.has(f.remediation.status)),
    )
    .map((f, index) => ({
      f,
      index,
      exploitable: tierOf(f) === "exploitable" ? 0 : 1,
    }))
    .sort(
      (a, b) =>
        rank(a.f.severity) - rank(b.f.severity) ||
        a.exploitable - b.exploitable ||
        a.index - b.index,
    )
    .slice(0, limit)
    .map(({ f }) => f.title);
}

/** "Fix first: A, then B." for one or two titles, or null for none. */
export function fixFirstLine(
  titles: readonly string[],
  t: (
    key: "fixFirstOne" | "fixFirstTwo",
    values: { first: string; second: string },
  ) => string,
): string | null {
  if (titles.length === 0) return null;
  const [first, second = ""] = titles;
  return t(titles.length === 1 ? "fixFirstOne" : "fixFirstTwo", {
    first,
    second,
  });
}
