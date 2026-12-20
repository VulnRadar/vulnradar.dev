/**
 * OSV, read by package.
 *
 * OSV serves the GitHub Advisory Database (GHSA ids for npm, PyPI, Maven, Go,
 * RubyGems, Packagist and NuGet) alongside the ecosystems' own databases, so
 * GitHub's advisories arrive here without a call to api.github.com, a token or
 * GitHub's rate limit.
 *
 * Each researched package is asked for every advisory it has (no version: the
 * question is what the product has had, not what a host runs), following
 * page_token, and an advisory is kept when it changed since the last good run.
 * Ranges come from the affected entries for this exact package and ecosystem
 * (ECOSYSTEM and SEMVER events, or the listed versions); severity from a CVSS
 * 3 vector, scored by our own calculator, or the database's own rating the
 * way osv-lookup.ts reads it. A withdrawn advisory is kept and marked, so a
 * check built on it can be retired.
 */

import { z } from "zod";
import { computeCvssBaseScore, parseCvssVector } from "@/lib/scanner/cvss";
import type { Severity } from "@/lib/scanner/types";
import {
  type Advisory,
  type AdvisoryCvss,
  type AdvisoryRange,
  cleanReferences,
  cleanText,
  cveIdsOf,
  cweIdsOf,
  ghsaIdsOf,
  SUMMARY_MAX,
  TITLE_MAX,
  uniqueRanges,
} from "../advisory";
import { fetchSource, OSV_ID_PATTERN, type SourceOutcome } from "./fetch";

export const OSV_SOURCE_LABEL = "OSV (incl. GitHub advisories)";
export const OSV_MAX_REQUESTS = 100;
const OSV_MAX_PAGES_PER_PACKAGE = 10;

export interface OsvTarget {
  product: string;
  ecosystem: string;
  package: string;
}

const EVENT = z.object({
  introduced: z.string().optional(),
  fixed: z.string().optional(),
  last_affected: z.string().optional(),
});

const VULN = z.object({
  id: z.string(),
  modified: z.string().optional(),
  published: z.string().optional(),
  withdrawn: z.string().optional(),
  aliases: z.array(z.string()).optional(),
  summary: z.string().optional(),
  details: z.string().optional(),
  severity: z
    .array(z.object({ type: z.string(), score: z.string() }))
    .optional(),
  affected: z
    .array(
      z.object({
        package: z
          .object({ name: z.string(), ecosystem: z.string() })
          .optional(),
        ranges: z
          .array(z.object({ type: z.string(), events: z.array(EVENT) }))
          .optional(),
        versions: z.array(z.string()).optional(),
      }),
    )
    .optional(),
  references: z.array(z.object({ url: z.string() })).optional(),
  database_specific: z
    .object({
      severity: z.string().optional(),
      cwe_ids: z.array(z.string()).optional(),
    })
    .optional(),
});

const PAGE = z.object({
  vulns: z.array(z.unknown()).optional(),
  next_page_token: z.string().optional(),
});

type Vuln = z.infer<typeof VULN>;

function osvRanges(vuln: Vuln, target: OsvTarget): AdvisoryRange[] {
  const ranges: AdvisoryRange[] = [];
  for (const affected of vuln.affected ?? []) {
    const pkg = affected.package;
    if (!pkg || pkg.ecosystem !== target.ecosystem) continue;
    if (pkg.name.toLowerCase() !== target.package.toLowerCase()) continue;
    const before = ranges.length;
    for (const range of affected.ranges ?? []) {
      // GIT ranges are commit hashes, not versions.
      if (range.type !== "SEMVER" && range.type !== "ECOSYSTEM") continue;
      let open: string | null = null;
      for (const event of range.events) {
        if (event.introduced !== undefined) {
          open = event.introduced;
        } else if (open !== null && event.fixed !== undefined) {
          ranges.push({ introduced: open, fixed: event.fixed });
          open = null;
        } else if (open !== null && event.last_affected !== undefined) {
          ranges.push({ introduced: open, lastAffected: event.last_affected });
          open = null;
        }
      }
      if (open !== null) ranges.push({ introduced: open });
    }
    // An advisory with no fixed release often lists only affected versions.
    if (ranges.length === before) {
      for (const v of affected.versions ?? []) {
        ranges.push({ introduced: v, lastAffected: v });
      }
    }
  }
  return uniqueRanges(ranges);
}

function osvCvss(vuln: Vuln): AdvisoryCvss | null {
  for (const s of vuln.severity ?? []) {
    if (s.type !== "CVSS_V3") continue;
    const metrics = parseCvssVector(s.score);
    if (!metrics) continue;
    return {
      version: /^CVSS:(3\.[01])\//.exec(s.score)?.[1] ?? "3.1",
      vector: s.score,
      score: computeCvssBaseScore(metrics),
    };
  }
  return null;
}

const DATABASE_SEVERITY: Readonly<Record<string, Severity>> = {
  CRITICAL: "critical",
  HIGH: "high",
  MODERATE: "medium",
  MEDIUM: "medium",
  LOW: "low",
};

export function parseOsvVuln(raw: unknown, target: OsvTarget): Advisory | null {
  const parsed = VULN.safeParse(raw);
  if (!parsed.success) return null;
  const vuln = parsed.data;
  if (!OSV_ID_PATTERN.test(vuln.id)) return null;
  const aliases = [vuln.id, ...(vuln.aliases ?? [])];
  const dbSeverity = vuln.database_specific?.severity?.toUpperCase();
  return {
    source: "osv",
    id: vuln.id,
    cveIds: cveIdsOf(aliases),
    ghsaIds: ghsaIdsOf(aliases),
    product: target.product,
    ranges: osvRanges(vuln, target),
    cvss: osvCvss(vuln),
    dbSeverity: (dbSeverity && DATABASE_SEVERITY[dbSeverity]) || null,
    kev: null,
    cwe: cweIdsOf(vuln.database_specific?.cwe_ids ?? []),
    published: vuln.published ?? null,
    modified: vuln.modified ?? null,
    withdrawn: vuln.withdrawn !== undefined,
    title: cleanText(vuln.summary ?? vuln.id, TITLE_MAX),
    summary: cleanText(vuln.details ?? vuln.summary ?? "", SUMMARY_MAX),
    references: cleanReferences((vuln.references ?? []).map((r) => r.url)),
  };
}

/**
 * One record per vulnerability: PyPI's own PYSEC record and the GitHub
 * advisory name each other as aliases, and the GitHub one is kept.
 */
function dropMirrors(advisories: readonly Advisory[]): Advisory[] {
  const ghsa = new Set(
    advisories.filter((a) => a.id.startsWith("GHSA-")).map((a) => a.id),
  );
  return advisories.filter(
    (a) => a.id.startsWith("GHSA-") || !a.ghsaIds.some((id) => ghsa.has(id)),
  );
}

export interface OsvOptions {
  targets: readonly OsvTarget[];
  since: Date | null;
  maxRequests?: number;
}

export async function researchOsv(
  opts: OsvOptions,
): Promise<SourceOutcome<Advisory[]>> {
  const maxRequests = opts.maxRequests ?? OSV_MAX_REQUESTS;
  const since = opts.since?.getTime() ?? null;
  const advisories: Advisory[] = [];
  // Mirrors are dropped before the date filter, so a PYSEC record that
  // changed cannot come back on its own after its GitHub twin was stored.
  const keep = (found: readonly Advisory[]) => {
    for (const a of dropMirrors(found)) {
      const modified = a.modified ? Date.parse(a.modified) : NaN;
      if (since === null || modified > since) advisories.push(a);
    }
  };
  let requests = 0;
  const seen = new Set<string>();

  for (const target of opts.targets) {
    const key = `${target.ecosystem}|${target.package.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const found: Advisory[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < OSV_MAX_PAGES_PER_PACKAGE; page++) {
      if (requests >= maxRequests) {
        keep(found);
        return {
          status: "partial",
          error: `request cap of ${maxRequests} reached`,
          data: advisories,
        };
      }
      requests += 1;
      const res = await fetchSource({
        source: "osv-query",
        body: {
          package: { name: target.package, ecosystem: target.ecosystem },
          ...(pageToken ? { page_token: pageToken } : {}),
        },
      });
      const parsed = res.ok ? PAGE.safeParse(res.data) : null;
      if (!res.ok || !parsed?.success) {
        keep(found);
        return {
          status: advisories.length > 0 ? "partial" : "failed",
          error: res.ok ? "answer did not match its schema" : res.error,
          data: advisories,
        };
      }
      for (const raw of parsed.data.vulns ?? []) {
        const advisory = parseOsvVuln(raw, target);
        if (advisory) found.push(advisory);
      }
      pageToken = parsed.data.next_page_token;
      if (!pageToken) break;
    }
    keep(found);
  }
  return { status: "ok", data: advisories };
}
