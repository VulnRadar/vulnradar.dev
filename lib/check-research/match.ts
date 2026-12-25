/**
 * What research does with each advisory, decided by code.
 *
 * In order: an advisory for a product the inventory cannot read a version of
 * is skipped, and so is one its database withdrew; one with no range the
 * version comparator reads exactly is unprovable, because a check that
 * guesses a version is a false finding (readableRanges keeps the ranges it can
 * read when an advisory also names others); one a built-in check already reports
 * is covered, with that check's id; one with no CVE alias, more CVEs than a
 * check may name, or no version that can make a check fire is unprovable too
 * (the schema and the gate would refuse it); one that is neither in CISA KEV nor high
 * or above is below the threshold (listed, drafted only when an admin asks);
 * the rest are ready for a draft. The list comes out KEV-listed first, then by
 * CVSS score, then newest.
 *
 * The comparator (version-range.ts) and the built-in index (supersedeDecision
 * in builtin-cve-index.ts) are passed in by the run, so this stays a pure
 * function of its inputs.
 */

import type { AdvisoryInput } from "./store";
import { SEVERITY_PRIORITY } from "@/lib/config/constants";
import {
  compareVersions,
  parseVersion,
  rangeParses,
} from "@/lib/scanner/version-range";
import type { Severity } from "@/lib/scanner/types";
import {
  MAX_CHECK_CVES,
  MAX_CHECK_RANGES,
} from "@/lib/scanner/version-check-schema";
import {
  type Advisory,
  type AdvisoryRange,
  advisorySeverity,
  uniqueRanges,
} from "./advisory";

export type MatchState =
  "draft-ready" | "covered" | "unprovable" | "below-threshold" | "skipped";

export interface MatchDeps {
  /** Keys of the researchable products (products.ts). */
  researchable: ReadonlySet<string>;
  /** Whether the version comparator reads every bound of these ranges. */
  rangesParse: (ranges: readonly AdvisoryRange[]) => boolean;
  /** Whether some version these ranges and listed versions name can make a check fire. */
  canFire: (
    ranges: readonly AdvisoryRange[],
    versions?: readonly string[],
  ) => boolean;
  /** The built-in check that already reports this advisory, or null. */
  coveredBy: (advisory: Advisory) => string | null;
}

export interface Match {
  advisory: Advisory;
  state: MatchState;
  severity: Severity | null;
  note: string | null;
  coveredBy: string | null;
}

/**
 * A version that comes before the release its number names. The words are
 * listed: OpenSSL's "1.0.2zg" and a distribution's "1.18.0-0ubuntu1" come after
 * their number, so reading either as this would claim versions nobody named.
 */
const PRERELEASE =
  /^(\d+(?:\.\d+)+)[-_.~]?(?:(?:alpha|beta|rc|milestone|pre|preview|canary|next|snapshot|dev|nightly)(?![a-z])|m(?=\d))/i;

/** The part of a range the comparator can read, or null when there is none. */
function readableRange(range: AdvisoryRange): AdvisoryRange | null {
  if (rangeParses(range)) return range;
  // From 16.0.0-beta.0 on holds every release from 16.0.0 on.
  const release = PRERELEASE.exec(range.introduced)?.[1];
  if (!release) return null;
  const tightened = { ...range, introduced: release };
  if (!rangeParses(tightened)) return null;
  const end = range.fixed ?? range.lastAffected;
  if (end === undefined) return tightened;
  const gap = compareVersions(parseVersion(release)!, parseVersion(end)!);
  return gap < 0 || (gap === 0 && range.fixed === undefined) ? tightened : null;
}

/**
 * The advisory with only the ranges a check can be held to. Its ranges are a
 * list of affected versions, so a part of the list is still true: a check
 * built on it reports fewer versions, never a wrong one.
 *
 * A "*" is not a range but a source saying the versions alone do not decide it
 * (sources/nvd.ts: no bound at all, or only beside another product), so an
 * advisory with one is left whole and stays unprovable.
 */
export function readableRanges(advisory: Advisory): Advisory {
  const { ranges } = advisory;
  if (ranges.some((r) => r.introduced === "*") || ranges.every(rangeParses)) {
    return advisory;
  }
  const readable = ranges.flatMap((r) => readableRange(r) ?? []);
  return readable.length > 0
    ? {
        ...advisory,
        ranges: uniqueRanges(readable),
        publishedRanges: ranges,
      }
    : advisory;
}

export const UNREADABLE_RANGE_NOTE =
  "A range bound the version comparator cannot read exactly, such as a wildcard, an exclusive start or a build suffix.";

function result(
  advisory: Advisory,
  state: MatchState,
  note: string | null,
  coveredBy: string | null = null,
): Match {
  return {
    advisory,
    state,
    severity: advisorySeverity(advisory),
    note,
    coveredBy,
  };
}

export function matchAdvisory(advisory: Advisory, deps: MatchDeps): Match {
  if (!deps.researchable.has(advisory.product)) {
    return result(
      advisory,
      "skipped",
      "Not a product VulnRadar reads a version of.",
    );
  }
  if (advisory.withdrawn) {
    return result(
      advisory,
      "skipped",
      "Withdrawn by its database. Never drafted, and a check built on it is up for retirement.",
    );
  }
  if (advisory.ranges.length === 0) {
    return result(
      advisory,
      "unprovable",
      "No affected range for this product.",
    );
  }
  if (!deps.rangesParse(advisory.ranges)) {
    return result(advisory, "unprovable", UNREADABLE_RANGE_NOTE);
  }
  const covered = deps.coveredBy(advisory);
  if (covered) {
    return result(
      advisory,
      "covered",
      `The built-in check ${covered} already reports it.`,
      covered,
    );
  }
  if (advisory.cveIds.length === 0 || advisory.cveIds.length > MAX_CHECK_CVES) {
    return result(
      advisory,
      "unprovable",
      advisory.cveIds.length === 0
        ? "No CVE alias: a version check names one to ten CVEs."
        : `Names more than ${MAX_CHECK_CVES} CVEs: a version check names one to ${MAX_CHECK_CVES}.`,
    );
  }
  if (advisory.ranges.length > MAX_CHECK_RANGES) {
    return result(
      advisory,
      "unprovable",
      `Names ${advisory.ranges.length} separate ranges: a version check holds at most ${MAX_CHECK_RANGES}.`,
    );
  }
  if (!deps.canFire(advisory.ranges)) {
    return result(
      advisory,
      "unprovable",
      "No version the ranges name can make a check fire, such as every version with no fix.",
    );
  }
  const severity = advisorySeverity(advisory);
  if (
    !advisory.kev &&
    severity &&
    SEVERITY_PRIORITY[severity] < SEVERITY_PRIORITY.high
  ) {
    return result(
      advisory,
      "below-threshold",
      "Below high and not in CISA KEV: drafted only when an admin asks.",
    );
  }
  return result(
    advisory,
    "draft-ready",
    severity
      ? null
      : "No CVSS score or database rating: an admin sets the severity before approval.",
  );
}

function newest(a: Advisory): number {
  const time = Date.parse(a.published ?? a.modified ?? "");
  return Number.isNaN(time) ? 0 : time;
}

/** KEV-listed first, then CVSS score descending, then newest. */
export function byPriority(a: Match, b: Match): number {
  const kev = Number(!!b.advisory.kev) - Number(!!a.advisory.kev);
  if (kev !== 0) return kev;
  const score = (b.advisory.cvss?.score ?? -1) - (a.advisory.cvss?.score ?? -1);
  if (score !== 0) return score;
  return newest(b.advisory) - newest(a.advisory);
}

export function matchAdvisories(
  advisories: readonly Advisory[],
  deps: MatchDeps,
): Match[] {
  return advisories.map((a) => matchAdvisory(a, deps)).sort(byPriority);
}

/** The check_research_advisories row for a match, as store.ts upserts it. */
export function toAdvisoryRow(match: Match): AdvisoryInput {
  const a = match.advisory;
  return {
    source: a.source,
    advisoryId: a.id,
    cveIds: a.cveIds,
    ghsaIds: a.ghsaIds,
    product: a.product,
    ranges: a.publishedRanges ?? a.ranges,
    cvss: a.cvss,
    dbSeverity: a.dbSeverity,
    kevDate: a.kev?.dateAdded ?? null,
    cwe: a.cwe,
    published: a.published,
    modified: a.modified,
    title: a.title,
    summary: a.summary,
    references: a.references,
    state: match.state,
    stateNote: match.note,
    coveredBy: match.coveredBy,
  };
}
