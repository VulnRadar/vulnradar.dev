/**
 * NVD's CVE API, read by product.
 *
 * Each researched product with an NVD identifier is asked for every CVE whose
 * CPE matches `cpe:2.3:a:<vendor>:<product>` and that changed in a window of
 * at most 120 days (NVD's own limit) since the last good run, or the last 120
 * days on a first run. A first run also looks up, by id, every KEV entry for a
 * researched product, so the exploited CVEs older than the window are not
 * missed.
 *
 * NVD's pacing is kept: 6 seconds between requests without an API key and 0.6
 * with one, and at most 60 requests a run. A record is reduced to the
 * advisory shape here: ranges from the configurations' cpeMatch entries for
 * this vendor and product, CVSS from the metrics, CWE from the weaknesses.
 * Rejected records are kept, marked withdrawn, so a check built on one can be
 * retired.
 */

import { z } from "zod";
import { computeCvssBaseScore, parseCvssVector } from "@/lib/scanner/cvss";
import {
  type Advisory,
  type AdvisoryCvss,
  type AdvisoryRange,
  cleanReferences,
  cleanText,
  cveIdsOf,
  cweIdsOf,
  SUMMARY_MAX,
  TITLE_MAX,
  uniqueRanges,
} from "../advisory";
import { fetchSource, type SourceOutcome } from "./fetch";
import type { KevEntry } from "./kev";

export const NVD_MAX_REQUESTS = 60;
export const NVD_GAP_MS = 6_000;
export const NVD_GAP_WITH_KEY_MS = 600;
export const NVD_WINDOW_DAYS = 120;
const NVD_PAGE_SIZE = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface NvdTarget {
  /** The researched product key the advisories are filed under. */
  product: string;
  vendor: string;
  cpeProduct: string;
}

const METRIC = z.object({
  type: z.string().optional(),
  cvssData: z.object({
    version: z.string(),
    vectorString: z.string(),
    baseScore: z.number().optional(),
  }),
});

const CPE_MATCH = z.object({
  vulnerable: z.boolean(),
  criteria: z.string(),
  versionStartIncluding: z.string().optional(),
  versionStartExcluding: z.string().optional(),
  versionEndIncluding: z.string().optional(),
  versionEndExcluding: z.string().optional(),
});

const RECORD = z.object({
  cve: z.object({
    id: z.string(),
    published: z.string().optional(),
    lastModified: z.string().optional(),
    vulnStatus: z.string().optional(),
    cisaVulnerabilityName: z.string().optional(),
    descriptions: z
      .array(z.object({ lang: z.string(), value: z.string() }))
      .optional(),
    metrics: z
      .object({
        cvssMetricV31: z.array(METRIC).optional(),
        cvssMetricV30: z.array(METRIC).optional(),
        cvssMetricV40: z.array(METRIC).optional(),
      })
      .optional(),
    weaknesses: z
      .array(
        z.object({ description: z.array(z.object({ value: z.string() })) }),
      )
      .optional(),
    configurations: z
      .array(
        z.object({
          nodes: z.array(
            z.object({ cpeMatch: z.array(z.unknown()).optional() }),
          ),
        }),
      )
      .optional(),
    references: z.array(z.object({ url: z.string() })).optional(),
  }),
});

const PAGE = z.object({
  totalResults: z.number(),
  vulnerabilities: z.array(z.unknown()),
});

/** CPE 2.3 escapes a literal colon inside a component as `\:`. */
function cpeParts(criteria: string): string[] {
  return criteria.split(/(?<!\\):/).map((p) => p.replace(/\\(.)/g, "$1"));
}

/**
 * The interval one cpeMatch entry describes, or null when it is about another
 * product. A range NVD cannot state as one interval comes back in a form the
 * version comparator refuses, so the advisory is unprovable rather than
 * guessed: a wildcard-only CPE ("every version", which is how NVD records an
 * advisory it never bounded) becomes introduced "*", and a start bound NVD
 * marks exclusive (OSV ranges have no exclusive start) keeps its ">".
 */
export function cpeMatchRange(
  raw: unknown,
  target: Pick<NvdTarget, "vendor" | "cpeProduct">,
): AdvisoryRange | null {
  const match = CPE_MATCH.safeParse(raw);
  if (!match.success || !match.data.vulnerable) return null;
  const m = match.data;
  const parts = cpeParts(m.criteria);
  if (parts[3] !== target.vendor || parts[4] !== target.cpeProduct) return null;
  const version = parts[5] ?? "*";
  const update = parts[6] ?? "*";

  const bounded =
    m.versionStartIncluding ??
    m.versionStartExcluding ??
    m.versionEndIncluding ??
    m.versionEndExcluding;
  if (bounded === undefined) {
    if (version === "*" || version === "-") return { introduced: "*" };
    const exact =
      update === "*" || update === "-" ? version : `${version}-${update}`;
    return { introduced: exact, lastAffected: exact };
  }

  const introduced =
    m.versionStartIncluding ??
    (m.versionStartExcluding ? `>${m.versionStartExcluding}` : "0");
  return {
    introduced,
    ...(m.versionEndExcluding ? { fixed: m.versionEndExcluding } : {}),
    ...(m.versionEndIncluding ? { lastAffected: m.versionEndIncluding } : {}),
  };
}

/**
 * NVD's "running on / with" half of a configuration: a node where nothing is
 * vulnerable itself, such as Windows beside PHP on CVE-2024-4577. A version
 * read from outside cannot say whether that half is true, so the advisory is
 * unprovable rather than a false critical on every Linux server.
 */
function isRunsOnNode(node: { cpeMatch?: unknown[] }): boolean {
  const matches = node.cpeMatch ?? [];
  return (
    matches.length > 0 &&
    matches.every((raw) => {
      const match = CPE_MATCH.safeParse(raw);
      return match.success && !match.data.vulnerable;
    })
  );
}

type Metric = z.infer<typeof METRIC>;

/** NVD's own (Primary) score when there is one, else the CNA's. */
function primary(list: readonly Metric[] | undefined): Metric | undefined {
  return list?.find((m) => m.type === "Primary") ?? list?.[0];
}

/** CVSS 3.1, then 3.0, scored by our own calculator; then 4.0's base score. */
function nvdCvss(
  metrics: z.infer<typeof RECORD>["cve"]["metrics"],
): AdvisoryCvss | null {
  for (const list of [metrics?.cvssMetricV31, metrics?.cvssMetricV30]) {
    const m = primary(list);
    const parsed = m && parseCvssVector(m.cvssData.vectorString);
    if (m && parsed) {
      return {
        version: m.cvssData.version,
        vector: m.cvssData.vectorString,
        score: computeCvssBaseScore(parsed),
      };
    }
  }
  const v4 = primary(metrics?.cvssMetricV40);
  if (v4 && typeof v4.cvssData.baseScore === "number") {
    return {
      version: v4.cvssData.version,
      vector: v4.cvssData.vectorString,
      score: v4.cvssData.baseScore,
    };
  }
  return null;
}

/** One NVD record as an advisory for this product, or null when it is not about it. */
export function parseNvdRecord(
  raw: unknown,
  target: NvdTarget,
): Advisory | null {
  const parsed = RECORD.safeParse(raw);
  if (!parsed.success) return null;
  const cve = parsed.data.cve;
  const [id] = cveIdsOf([cve.id]);
  if (!id) return null;

  const ranges: AdvisoryRange[] = [];
  let aboutProduct = false;
  for (const config of cve.configurations ?? []) {
    const conditional = config.nodes.some(isRunsOnNode);
    for (const node of config.nodes) {
      for (const entry of node.cpeMatch ?? []) {
        const range = cpeMatchRange(entry, target);
        if (range) {
          aboutProduct = true;
          ranges.push(conditional ? { introduced: "*" } : range);
        }
      }
    }
  }
  if (!aboutProduct) return null;

  const description =
    cve.descriptions?.find((d) => d.lang === "en")?.value ?? "";
  return {
    source: "nvd",
    id,
    cveIds: [id],
    ghsaIds: [],
    product: target.product,
    ranges: uniqueRanges(ranges),
    cvss: nvdCvss(cve.metrics),
    dbSeverity: null,
    kev: null,
    cwe: cweIdsOf(
      (cve.weaknesses ?? []).flatMap((w) => w.description.map((d) => d.value)),
    ),
    published: cve.published ?? null,
    modified: cve.lastModified ?? null,
    withdrawn: cve.vulnStatus === "Rejected",
    title: cleanText(cve.cisaVulnerabilityName ?? description, TITLE_MAX),
    summary: cleanText(description, SUMMARY_MAX),
    references: cleanReferences((cve.references ?? []).map((r) => r.url)),
  };
}

/** Windows of at most 120 days from `since` (or 120 days ago) up to `now`. */
export function nvdWindows(
  since: Date | null,
  now: Date,
): Array<{ start: Date; end: Date }> {
  const span = NVD_WINDOW_DAYS * DAY_MS;
  let start = since ?? new Date(now.getTime() - span);
  const windows: Array<{ start: Date; end: Date }> = [];
  while (start < now) {
    const end = new Date(Math.min(start.getTime() + span, now.getTime()));
    windows.push({ start, end });
    start = end;
  }
  return windows;
}

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Whether CISA's vendor and product name this NVD target. CISA writes names
 * for people ("HTTP Server", "WordPress Core", or "Core" under the vendor
 * Drupal), so the CPE product's words must appear in the KEV product, or the
 * KEV product is just "Core" and the vendor matches. A loose hit costs one
 * request and is then dropped, because the record's CPEs do not name the
 * target.
 */
export function kevNamesTarget(entry: KevEntry, target: NvdTarget): boolean {
  const product = words(entry.product);
  const wanted = words(target.cpeProduct);
  const contains = wanted.every((w) => product.includes(w));
  if (contains) return true;
  return (
    product.length === 1 &&
    product[0] === "core" &&
    words(entry.vendorProject).includes(target.vendor)
  );
}

class CapReached extends Error {}

export interface NvdOptions {
  targets: readonly NvdTarget[];
  /** When the last good run started; null on a first run. */
  since: Date | null;
  now: Date;
  /** The KEV catalog, used on a first run only; null when it failed. */
  kev: ReadonlyMap<string, KevEntry> | null;
  maxRequests?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function researchNvd(
  opts: NvdOptions,
): Promise<SourceOutcome<Advisory[]>> {
  const maxRequests = opts.maxRequests ?? NVD_MAX_REQUESTS;
  const sleep = opts.sleep ?? defaultSleep;
  const gap = process.env.NVD_API_KEY ? NVD_GAP_WITH_KEY_MS : NVD_GAP_MS;
  const advisories = new Map<string, Advisory>();
  let requests = 0;

  async function get(
    params: Record<string, string>,
  ): Promise<z.infer<typeof PAGE>> {
    if (requests >= maxRequests) throw new CapReached();
    if (requests > 0) await sleep(gap);
    requests += 1;
    const res = await fetchSource({ source: "nvd", params });
    if (!res.ok) throw new Error(res.error);
    const page = PAGE.safeParse(res.data);
    if (!page.success) throw new Error("answer did not match its schema");
    return page.data;
  }

  function keep(records: readonly unknown[], target: NvdTarget) {
    for (const raw of records) {
      const advisory = parseNvdRecord(raw, target);
      if (advisory)
        advisories.set(`${target.product}|${advisory.id}`, advisory);
    }
  }

  try {
    for (const target of opts.targets) {
      for (const window of nvdWindows(opts.since, opts.now)) {
        let startIndex = 0;
        for (;;) {
          const page = await get({
            virtualMatchString: `cpe:2.3:a:${target.vendor}:${target.cpeProduct}`,
            lastModStartDate: window.start.toISOString(),
            lastModEndDate: window.end.toISOString(),
            resultsPerPage: String(NVD_PAGE_SIZE),
            startIndex: String(startIndex),
          });
          keep(page.vulnerabilities, target);
          startIndex += page.vulnerabilities.length;
          if (
            page.vulnerabilities.length === 0 ||
            startIndex >= page.totalResults
          ) {
            break;
          }
        }
      }
    }

    if (opts.since === null && opts.kev) {
      for (const entry of opts.kev.values()) {
        for (const target of opts.targets) {
          if (advisories.has(`${target.product}|${entry.cveId}`)) continue;
          if (!kevNamesTarget(entry, target)) continue;
          const page = await get({ cveId: entry.cveId });
          keep(page.vulnerabilities, target);
        }
      }
    }
  } catch (err) {
    const data = [...advisories.values()];
    if (err instanceof CapReached) {
      return {
        status: "partial",
        error: `request cap of ${maxRequests} reached`,
        data,
      };
    }
    const error = err instanceof Error ? err.message : String(err);
    return { status: data.length > 0 ? "partial" : "failed", error, data };
  }
  return { status: "ok", data: [...advisories.values()] };
}
