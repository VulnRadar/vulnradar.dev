/**
 * Version-to-CVE correlation for the fingerprint engine's detections.
 *
 * This is the lookup half of lib/scanner/software-inventory.ts (its
 * correlateSoftwareCves and the NVD and OSV helpers under it), carried over to
 * read `Detection`s and tightened in the places the software-inventory
 * research found wrong:
 *
 * - Only a detection the engine is sure of (confidence of
 *   LOOKUP_MIN_CONFIDENCE or more) with an `exact` version is asked about. A
 *   major-only "Drupal 10" is shown and never sent: NVD reads "10" as 10.0 and
 *   answers with every advisory whose range contains it.
 * - The verdict cache is keyed by product and version, not by host. A CVE
 *   answer for nginx 1.18.0 is the same on every host, and a bulk run over a
 *   hundred hosts on one release used to cost a hundred NVD calls from one
 *   address.
 * - A banner patched by a distro (`Apache/2.4.41 (Ubuntu)`) keeps its CVE ids
 *   but is capped at medium severity and confidence 50, because the distro
 *   backports fixes without changing the version.
 * - Products come from cve-map.ts, where each mapping names the day it was
 *   checked and a recorded response. IIS is gone from it.
 *
 * Best-effort by construction, like every other external lookup in the
 * scanner: each call has its own timeout and try/catch, the number of live
 * lookups per scan is capped (and logged when hit), and nothing here throws or
 * fails the scan. A detected name and version are only ever data in a fixed
 * OSV or NVD API URL (a POST body, or a virtualMatchString query parameter),
 * never a URL that gets fetched, and the lookups are skipped for raw-IP and
 * private hosts.
 */

import { isIP } from "net";
import { APP_NAME, SEVERITY_PRIORITY } from "@/lib/config/constants";
import { getSetting } from "@/lib/config/runtime-config";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import { computeCvssBaseScore, type CvssMetrics } from "../cvss";
import { generateId } from "../_helpers";
import { queryOsv, type OsvVuln } from "../osv-lookup";
import { readBoundedBody } from "../read-bounded-body";
import { evidenceSource } from "./source-label";
import { isPrivateHostname } from "../safe-fetch";
import type { Severity, Vulnerability } from "../types";
import { SCANNER_UA_PRODUCT } from "../user-agent";
import { cveMapEntryFor, type CveMapEntry } from "./cve-map";
import { SOFTWARE_FINDING_CATEGORY } from "./finding-category";
import { LOOKUP_MIN_CONFIDENCE } from "./engine";
import type { Detection, SoftwareCategory } from "./types";

export { SOFTWARE_FINDING_CATEGORY };

const NVD_API_URL = "https://services.nvd.nist.gov/rest/json/cves/2.0";

/** Hard cap on live CVE lookups per scan, so one scan can never hammer OSV or NVD. */
const MAX_CVE_LOOKUPS = 8;

/** Lookups in flight at once: the cap of 8 drains in two waves. */
const CVE_LOOKUP_CONCURRENCY = 4;

/** CVE ids listed on one aggregated finding; the rest are summarized as a count. */
const MAX_CVES_LISTED = 15;

/** NVD's page size for the version query. Severity is read from this page. */
const NVD_PAGE_SIZE = 50;

/** A page of 50 records is a few hundred KB; a body past this is not one. */
const NVD_MAX_BODY_BYTES = 4 * 1024 * 1024;

/**
 * How long a definite verdict is reused. Advisory sets for a released version
 * change slowly, so this is hours, not the half hour the per-host cache used.
 * An `unknown` is never cached.
 */
const CVE_CACHE_TTL_MS = 4 * 60 * 60 * 1000;

/** Bound on cached verdicts, so distinct versions across a long bulk run cannot grow the map forever. */
const CVE_CACHE_MAX_ENTRIES = 2000;

/** A distro build's CVE finding never claims more than this. */
const PATCHED_BANNER_MAX_SEVERITY: Severity = "medium";
const PATCHED_BANNER_CONFIDENCE = 50;
const FULL_BANNER_CONFIDENCE = 80;

// ── Public types ────────────────────────────────────────────────────────────

/** Per-item CVE verdict. "unknown" is never "safe": it means we could not tell. */
export type CveStatus = "clean" | "vulnerable" | "unknown";

export interface InventoryEntry extends Detection {
  /** Only set for an item that was eligible for a lookup. */
  cveStatus?: CveStatus;
  /** Present only when cveStatus is "vulnerable". */
  cve?: {
    count: number;
    cveIds: string[];
    severity: Severity;
    source: "OSV.dev" | "NVD";
  };
}

export interface CorrelatedInventory {
  host: string;
  analyzedAt: string;
  items: InventoryEntry[];
  itemCount: number;
  /** Items whose exact version has known CVEs (each also raises one finding). */
  vulnerableCount: number;
}

export interface CorrelationResult {
  inventory: CorrelatedInventory;
  findings: Vulnerability[];
}

// ── Eligibility ─────────────────────────────────────────────────────────────

/**
 * The mapping to look this detection up under, or undefined when it must only
 * be listed. A client-side library is never looked up here: osv-check owns
 * those findings and a second lookup would report them twice.
 */
export function lookupFor(detection: Detection): CveMapEntry | undefined {
  if (!detection.version) return undefined;
  if (detection.versionKind !== "exact") return undefined;
  if (detection.confidence < LOOKUP_MIN_CONFIDENCE) return undefined;
  if (detection.category === "library") return undefined;
  return cveMapEntryFor(detection.name);
}

// ── Severity helpers ────────────────────────────────────────────────────────

const CVE_ID_RE = /^CVE-\d{4}-\d{4,}$/i;

const CVSS_METRIC_VALUES: Record<string, string[]> = {
  AV: ["N", "A", "L", "P"],
  AC: ["L", "H"],
  PR: ["N", "L", "H"],
  UI: ["N", "R"],
  S: ["U", "C"],
  C: ["N", "L", "H"],
  I: ["N", "L", "H"],
  A: ["N", "L", "H"],
};

/** Parse a CVSS 3.x vector into computeCvssBaseScore's input, or null. */
function parseCvssVector(vector: string): CvssMetrics | null {
  const values: Record<string, string> = {};
  for (const part of vector.split("/")) {
    const [key, value] = part.split(":");
    if (key && value) values[key] = value;
  }
  for (const [key, allowed] of Object.entries(CVSS_METRIC_VALUES)) {
    if (!allowed.includes(values[key])) return null;
  }
  return {
    av: values.AV as CvssMetrics["av"],
    ac: values.AC as CvssMetrics["ac"],
    pr: values.PR as CvssMetrics["pr"],
    ui: values.UI as CvssMetrics["ui"],
    scope: values.S as CvssMetrics["scope"],
    c: values.C as CvssMetrics["c"],
    i: values.I as CvssMetrics["i"],
    a: values.A as CvssMetrics["a"],
  };
}

/** The NVD severity bands used across this codebase (see lib/scanner/cvss.ts). */
function severityFromScore(score: number): Severity {
  if (score >= 9.0) return "critical";
  if (score >= 7.0) return "high";
  if (score >= 4.0) return "medium";
  if (score > 0) return "low";
  return "info";
}

function maxSeverity(a: Severity, b: Severity): Severity {
  return SEVERITY_PRIORITY[a] >= SEVERITY_PRIORITY[b] ? a : b;
}

function capSeverity(severity: Severity, cap: Severity): Severity {
  return SEVERITY_PRIORITY[severity] > SEVERITY_PRIORITY[cap] ? cap : severity;
}

// ── OSV and NVD lookups ─────────────────────────────────────────────────────

interface CveMatch {
  cveIds: string[];
  count: number;
  severity: Severity;
  source: "OSV.dev" | "NVD";
}

type CorrelationOutcome =
  | { status: "clean" }
  | { status: "vulnerable"; match: CveMatch }
  | { status: "unknown" };

function collectOsvCveIds(vulns: OsvVuln[]): string[] {
  const ids = new Set<string>();
  for (const v of vulns) {
    for (const alias of v.aliases) {
      if (CVE_ID_RE.test(alias)) ids.add(alias.toUpperCase());
    }
  }
  return Array.from(ids);
}

/**
 * OSV.dev lookup for a packaged ecosystem. A failed lookup is "unknown", not
 * "clean": an OSV.dev outage must not read as a clean result.
 */
async function correlateViaOsv(
  ecosystem: string,
  pkg: string,
  version: string,
): Promise<CorrelationOutcome> {
  const vulns = await queryOsv(ecosystem, pkg, version);
  if (vulns === null) return { status: "unknown" };
  if (vulns.length === 0) return { status: "clean" };

  const cveIds = collectOsvCveIds(vulns);
  let severity: Severity = "info";
  let scored = false;
  for (const v of vulns) {
    for (const sev of v.severity) {
      if (sev.type !== "CVSS_V3") continue;
      const metrics = parseCvssVector(sev.score);
      if (!metrics) continue;
      severity = maxSeverity(
        severity,
        severityFromScore(computeCvssBaseScore(metrics)),
      );
      scored = true;
    }
  }
  // A confirmed exact-version advisory with no parseable CVSS is "high", the
  // same uniform floor osv-check.ts uses for that case.
  if (!scored) severity = "high";

  return {
    status: "vulnerable",
    match: {
      cveIds,
      count: cveIds.length > 0 ? cveIds.length : vulns.length,
      severity,
      source: "OSV.dev",
    },
  };
}

interface NvdCveItem {
  cve?: {
    id?: string;
    metrics?: {
      cvssMetricV31?: Array<{ cvssData?: { baseScore?: number } }>;
      cvssMetricV30?: Array<{ cvssData?: { baseScore?: number } }>;
      cvssMetricV2?: Array<{ cvssData?: { baseScore?: number } }>;
    };
  };
}

interface NvdResponse {
  totalResults?: number;
  vulnerabilities?: NvdCveItem[];
}

function nvdItemScore(item: NvdCveItem): number | null {
  const m = item.cve?.metrics;
  const score =
    m?.cvssMetricV31?.[0]?.cvssData?.baseScore ??
    m?.cvssMetricV30?.[0]?.cvssData?.baseScore ??
    m?.cvssMetricV2?.[0]?.cvssData?.baseScore;
  return typeof score === "number" && Number.isFinite(score) ? score : null;
}

/** One NVD request. Returns null for anything that is not a usable JSON object. */
async function nvdGet(
  params: URLSearchParams,
  timeoutMs: number,
): Promise<NvdResponse | null> {
  const headers: Record<string, string> = {
    "User-Agent": `${SCANNER_UA_PRODUCT} (Software Inventory CVE Lookup)`,
  };
  // Read fresh so a key set after boot takes effect; it raises the rate limit.
  const apiKey = process.env.NVD_API_KEY;
  if (apiKey) headers.apiKey = apiKey;

  const res = await fetch(`${NVD_API_URL}?${params.toString()}`, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return null;
  const { text, truncated } = await readBoundedBody(
    res,
    NVD_MAX_BODY_BYTES,
    timeoutMs,
  );
  if (truncated) return null;
  const data: unknown = JSON.parse(text);
  return data && typeof data === "object" ? (data as NvdResponse) : null;
}

/**
 * NVD CPE-matched lookup for software OSV has no package for. The
 * vendor:product:version become a virtualMatchString, pure data in a fixed API
 * URL. Any error or timeout is "unknown"; a reached-but-empty result is
 * "clean".
 *
 * Rejected CVE records are excluded (`noRejected`), so they cannot inflate the
 * count. Severity is read from the first page, and when the product has more
 * results than a page holds one extra request asks NVD whether any critical
 * CVSS 3 record exists, because an old PHP with hundreds of advisories can
 * carry a critical beyond the first fifty.
 */
async function correlateViaNvd(
  vendor: string,
  product: string,
  version: string,
  timeoutMs: number,
): Promise<CorrelationOutcome> {
  // Keep the CPE components to a safe charset so a strange version string can
  // never break out of the fixed query shape.
  if (!/^[A-Za-z0-9._+-]+$/.test(version)) return { status: "unknown" };
  const cpe = `cpe:2.3:a:${vendor}:${product}:${version}:*:*:*:*:*:*:*`;

  try {
    const record = await nvdGet(
      new URLSearchParams({
        virtualMatchString: cpe,
        resultsPerPage: String(NVD_PAGE_SIZE),
        noRejected: "",
      }),
      timeoutMs,
    );
    if (!record) return { status: "unknown" };
    const vulns = Array.isArray(record.vulnerabilities)
      ? record.vulnerabilities
      : [];
    const total =
      typeof record.totalResults === "number"
        ? record.totalResults
        : vulns.length;
    if (total === 0 || vulns.length === 0) return { status: "clean" };

    const cveIds: string[] = [];
    let severity: Severity = "info";
    let scored = false;
    for (const item of vulns) {
      const id = item.cve?.id;
      if (typeof id === "string" && CVE_ID_RE.test(id)) {
        cveIds.push(id.toUpperCase());
      }
      const score = nvdItemScore(item);
      if (score !== null) {
        severity = maxSeverity(severity, severityFromScore(score));
        scored = true;
      }
    }
    if (cveIds.length === 0) return { status: "clean" };
    if (!scored) severity = "high";

    if (total > vulns.length && severity !== "critical") {
      const critical = await nvdCriticalId(cpe, timeoutMs);
      if (critical) {
        severity = "critical";
        if (!cveIds.includes(critical)) cveIds.unshift(critical);
      }
    }

    return {
      status: "vulnerable",
      match: {
        cveIds: Array.from(new Set(cveIds)),
        count: total,
        severity,
        source: "NVD",
      },
    };
  } catch (err) {
    console.error(
      `[${APP_NAME}] software-inventory: NVD lookup failed for ${product}@${version} (non-fatal):`,
      err instanceof Error ? err.message : err,
    );
    return { status: "unknown" };
  }
}

/**
 * The id of one critical CVSS 3 record for this CPE, or null. A failed
 * request is null too: the severity already read from the first page stands.
 */
async function nvdCriticalId(
  cpe: string,
  timeoutMs: number,
): Promise<string | null> {
  try {
    const record = await nvdGet(
      new URLSearchParams({
        virtualMatchString: cpe,
        cvssV3Severity: "CRITICAL",
        resultsPerPage: "1",
        noRejected: "",
      }),
      timeoutMs,
    );
    const id = record?.vulnerabilities?.[0]?.cve?.id;
    return typeof id === "string" && CVE_ID_RE.test(id)
      ? id.toUpperCase()
      : null;
  } catch {
    return null;
  }
}

// ── Verdict cache, keyed by product and version ─────────────────────────────

interface CacheEntry {
  outcome: CorrelationOutcome;
  at: number;
}
// On globalThis because Next bundles a server module once per runtime layer,
// and a per-copy cache would only be reused by the layer that wrote it.
const correlationCache = globalSingleton(
  "vulnradar.inventory.cveCorrelationCache",
  () => new Map<string, CacheEntry>(),
);

function cacheKey(detection: Detection): string {
  return `${detection.name.toLowerCase()}@${detection.version}`;
}

function readCache(key: string): CorrelationOutcome | undefined {
  const entry = correlationCache.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.at > CVE_CACHE_TTL_MS) {
    correlationCache.delete(key);
    return undefined;
  }
  return entry.outcome;
}

function writeCache(key: string, outcome: CorrelationOutcome): void {
  const now = Date.now();
  for (const [k, entry] of correlationCache) {
    if (now - entry.at > CVE_CACHE_TTL_MS) correlationCache.delete(k);
  }
  // Map keeps insertion order, so the first key is the oldest write.
  while (correlationCache.size >= CVE_CACHE_MAX_ENTRIES) {
    const oldest = correlationCache.keys().next().value;
    if (oldest === undefined) break;
    correlationCache.delete(oldest);
  }
  correlationCache.set(key, { outcome, at: now });
}

/** Test-only: forget every cached verdict. */
export function __resetCorrelationCacheForTests(): void {
  correlationCache.clear();
}

// ── Finding builder ─────────────────────────────────────────────────────────

const CATEGORY_LABEL: Record<SoftwareCategory, string> = {
  server: "web server",
  language: "language runtime",
  runtime: "runtime component",
  framework: "framework",
  cms: "content management system",
  cdn: "CDN/proxy",
  library: "library",
  panel: "control panel",
  ecommerce: "e-commerce platform",
  application: "web application",
};

/** Where the version was read from, in the panel's wording. */
function detectedVia(entry: InventoryEntry): string {
  return evidenceSource(entry.evidence);
}

function buildSoftwareFinding(
  host: string,
  entry: InventoryEntry,
): Vulnerability {
  const { name, version, cve, patchedBy } = entry;
  const match = cve!;
  const via = detectedVia(entry);
  const listed = match.cveIds.slice(0, MAX_CVES_LISTED);
  const moreCount = match.count - listed.length;
  const cveText =
    listed.length > 0
      ? `${listed.join(", ")}${moreCount > 0 ? `, and ${moreCount} more` : ""}`
      : `${match.count} known CVE(s)`;
  const refs =
    match.source === "OSV.dev"
      ? listed.map((id) => `https://osv.dev/vulnerability/${id}`)
      : listed.map((id) => `https://nvd.nist.gov/vuln/detail/${id}`);

  const common = {
    // Keyed on host and software (not the page URL), so the id is stable
    // across paths on the host and across rescans, and its remediation status
    // carries.
    id: generateId("software-known-cve", host, `${name}@${version}`),
    severity: match.severity,
    category: SOFTWARE_FINDING_CATEGORY[entry.category],
    riskImpact:
      "Running a version with published CVEs gives an attacker a precise, pre-written target: they can match the disclosed version straight to a public exploit instead of probing blind. Internet-facing components are scanned for exactly this at scale.",
    codeExamples: [],
    references: Array.from(new Set(refs)),
    detectionMethod: `Software inventory version-to-CVE correlation (${match.source})`,
    cwe: "CWE-1104",
    owasp: "A06:2021",
    ...(listed.length > 0 ? { cveIds: listed } : {}),
  };

  if (patchedBy) {
    return {
      ...common,
      title: `${name} ${version} (${patchedBy} build) matches known CVEs`,
      description: `The host reports ${name} ${version} from a ${patchedBy} package, detected via ${via}. ${match.source} lists ${match.count} CVE(s) for the upstream release with that number.`,
      evidence: `Detected ${name} ${version} (${CATEGORY_LABEL[entry.category]}) via ${via}, built by ${patchedBy}. ${match.count} CVE(s) are recorded for the upstream release per ${match.source}: ${cveText}.`,
      explanation: `${patchedBy} backports security fixes without changing the version number, so the upstream CVE list overstates the exposure of a patched build and cannot show the opposite. Treat the ids as a checklist for the ${patchedBy} security tracker: for each one, look up whether your package version carries the fix. The severity is capped at ${PATCHED_BANNER_MAX_SEVERITY} for that reason.`,
      fixSteps: [
        `Check each CVE above in the ${patchedBy} security tracker against the exact package version you run.`,
        `Apply the pending ${patchedBy} security updates for ${name}, or move to a supported release.`,
        "Where the exact version does not need to be public, remove or generalize the disclosing header to reduce fingerprinting.",
      ],
      confidence: PATCHED_BANNER_CONFIDENCE,
    };
  }

  return {
    ...common,
    title: `${name} ${version} has known vulnerabilities`,
    description: `The host is running ${name} ${version}, detected via ${via}. ${match.source} reports ${match.count} known CVE(s) affecting exactly this version.`,
    evidence: `Detected ${name} ${version} (${CATEGORY_LABEL[entry.category]}) via ${via}. ${match.count} known CVE(s) affect this version per ${match.source}: ${cveText}.`,
    explanation: `The version was read from the response the scan already had (${via}) and matched against ${match.source} for CVEs affecting this exact release. This lists the known CVEs for the detected version; confirm each one applies to your build and configuration before prioritizing, since backported vendor patches can leave the version string unchanged.`,
    fixSteps: [
      `Upgrade ${name} to the latest patched release for your supported line.`,
      "If your distribution backports security fixes without changing the version string, confirm the specific CVEs above are patched in your build.",
      "Where the exact version does not need to be public, remove or generalize the disclosing header or generator tag to reduce fingerprinting.",
    ],
    confidence: FULL_BANNER_CONFIDENCE,
  };
}

// ── Entry point ─────────────────────────────────────────────────────────────

function hostFromUrl(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

type Slot = {
  detection: Detection;
  /** Resolved without a network call: cache hit, cancelled, or capped. */
  outcome?: CorrelationOutcome;
  /** Set only when this slot still needs a live lookup. */
  pending?: { map: CveMapEntry; key: string };
};

/**
 * Correlate detections to CVEs and build the summary and any findings.
 * Non-throwing: bounded live lookups (MAX_CVE_LOOKUPS, logged when hit), a
 * verdict cache shared across hosts, and every network call fails open.
 * External lookups are skipped for raw-IP and private hosts, and the inventory
 * is still listed.
 */
export async function correlateDetections(
  url: string,
  detections: readonly Detection[],
  cancelSignal?: AbortSignal,
): Promise<CorrelationResult | null> {
  try {
    if (detections.length === 0) return null;
    const host = hostFromUrl(url) ?? url;

    // A raw IP has no domain and a private host is internal: skip the external
    // lookups the way the other host-based lookups do.
    const externalAllowed = !isIP(host) && !isPrivateHostname(host);

    let timeoutMs = 5000;
    try {
      timeoutMs = await getSetting("SCANNER_THREAT_INTEL_API_TIMEOUT_MS");
    } catch {
      /* runtime-config unavailable: fall back to the compiled default above */
    }

    // Plan every item first, then run the live lookups concurrently, so the
    // cap and the cancel check are decided in item order rather than by which
    // request happened to return first.
    let lookupsUsed = 0;
    let cappedLogged = false;
    const slots: Slot[] = detections.map((detection) => {
      const map = lookupFor(detection);
      if (!map || !externalAllowed) return { detection };

      const key = cacheKey(detection);
      const cached = readCache(key);
      if (cached !== undefined) return { detection, outcome: cached };

      if (cancelSignal?.aborted) {
        return { detection, outcome: { status: "unknown" } };
      }

      if (lookupsUsed >= MAX_CVE_LOOKUPS) {
        if (!cappedLogged) {
          console.error(
            `[${APP_NAME}] software-inventory: reached the ${MAX_CVE_LOOKUPS}-lookup cap for ${host}; remaining version-bearing items were listed but not CVE-correlated.`,
          );
          cappedLogged = true;
        }
        return { detection, outcome: { status: "unknown" } };
      }
      lookupsUsed++;
      return { detection, pending: { map, key } };
    });

    const pendingSlots = slots.filter((s) => s.pending);
    let nextPending = 0;
    const workers = Array.from(
      { length: Math.min(CVE_LOOKUP_CONCURRENCY, pendingSlots.length) },
      async () => {
        while (nextPending < pendingSlots.length) {
          const slot = pendingSlots[nextPending++];
          const { map, key } = slot.pending!;
          const version = slot.detection.version!;
          const outcome: CorrelationOutcome = map.osv
            ? await correlateViaOsv(map.osv.ecosystem, map.osv.package, version)
            : map.nvd
              ? await correlateViaNvd(
                  map.nvd.vendor,
                  map.nvd.product,
                  version,
                  timeoutMs,
                )
              : { status: "unknown" };
          // Only a definite answer is cached: an "unknown" is usually a failed
          // lookup, and caching it would hold a brief outage against every
          // host on this version for the whole lifetime.
          if (outcome.status !== "unknown") writeCache(key, outcome);
          slot.outcome = outcome;
        }
      },
    );
    await Promise.all(workers);

    const entries: InventoryEntry[] = [];
    const findings: Vulnerability[] = [];
    for (const { detection, outcome } of slots) {
      // No outcome at all means the item was never eligible for a lookup.
      if (!outcome) {
        entries.push({ ...detection });
        continue;
      }
      if (outcome.status !== "vulnerable") {
        entries.push({ ...detection, cveStatus: outcome.status });
        continue;
      }
      const severity = detection.patchedBy
        ? capSeverity(outcome.match.severity, PATCHED_BANNER_MAX_SEVERITY)
        : outcome.match.severity;
      const entry: InventoryEntry = {
        ...detection,
        cveStatus: "vulnerable",
        cve: {
          count: outcome.match.count,
          cveIds: outcome.match.cveIds.slice(0, MAX_CVES_LISTED),
          severity,
          source: outcome.match.source,
        },
      };
      entries.push(entry);
      findings.push(buildSoftwareFinding(host, entry));
    }

    return {
      inventory: {
        host,
        analyzedAt: new Date().toISOString(),
        items: entries,
        itemCount: entries.length,
        vulnerableCount: findings.length,
      },
      findings,
    };
  } catch (err) {
    console.error(
      `[${APP_NAME}] software-inventory: correlation failed (non-fatal):`,
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}
