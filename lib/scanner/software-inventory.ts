/**
 * Software inventory and version-to-CVE correlation, as the scan pipeline
 * calls it.
 *
 * The work is done under ./inventory/: the fingerprint engine reads one
 * response against the data tables in inventory/fingerprints/, and
 * inventory/correlate.ts asks OSV.dev or NVD about each confident, exact
 * version. This module keeps the signatures execute-scan.ts and
 * execute-crawl-scan.ts call, the stored `SoftwareInventorySummary` shape, and
 * the `source` strings stored rows and the panel already show, and adds the
 * client-side libraries osv-check.ts recognizes so the same libraries it may
 * raise findings for are listed too (listed only: osv-check owns their CVEs).
 *
 * Nothing here fetches or throws. The inventory is public on shared and host
 * pages, so no item carries a cookie value, a query string or a token.
 */

import { APP_NAME } from "@/lib/config/constants";
import {
  CATEGORY_PRIORITY,
  CERTAIN_CONFIDENCE,
  correlateDetections,
  detectSoftware,
  normalizeVersion,
  __resetCorrelationCacheForTests,
  type CveStatus,
  type Detection,
  type SoftwareCategory,
  type VersionKind,
} from "./inventory";
import { extractDetectedLibraries } from "./osv-check";
import type { Severity, Vulnerability } from "./types";

export type { SoftwareCategory };

/** Defensive cap on items surfaced, so result_meta stays small. */
const MAX_INVENTORY_ITEMS = 40;

/** Evidence labels kept on one item after merging pages. */
const MAX_EVIDENCE = 12;

// ── Public types ────────────────────────────────────────────────────────────

export interface SoftwareItem {
  /** Canonical display name, e.g. "nginx", "Apache HTTP Server", "jQuery". */
  name: string;
  /** The version the response disclosed, whether or not it is exact. */
  version?: string;
  category: SoftwareCategory;
  /** Where the strongest evidence came from, e.g. "Server header". */
  source: string;
  // Optional because stored rows from before the fingerprint engine lack them.
  /** 0..100. 60 to 89 is shown as "likely". */
  confidence?: number;
  /** Labels only, strongest first. */
  evidence?: string[];
  /** Only an `exact` version is ever looked up. */
  versionKind?: VersionKind;
  /** The distro that built a Server banner, which caps its CVE finding. */
  patchedBy?: string;
}

/** "unknown" means the lookup was capped or failed, never that the version is safe. */
export type SoftwareCveStatus = CveStatus;

export interface SoftwareInventoryEntry extends SoftwareItem {
  /** Only set for an item that was eligible for a lookup. */
  cveStatus?: SoftwareCveStatus;
  /** Present only when cveStatus is "vulnerable". */
  cve?: {
    count: number;
    cveIds: string[];
    severity: Severity;
    source: "OSV.dev" | "NVD";
  };
}

export interface SoftwareInventorySummary {
  host: string;
  analyzedAt: string;
  items: SoftwareInventoryEntry[];
  itemCount: number;
  /** Items whose exact version has known CVEs (each also raises one finding). */
  vulnerableCount: number;
}

export interface SoftwareInventoryResult {
  inventory: SoftwareInventorySummary;
  findings: Vulnerability[];
}

// ── Detections as inventory items ───────────────────────────────────────────

/** Headers whose usual spelling is not plain title case. */
const HEADER_SPELLING: Readonly<Record<string, string>> = {
  "x-aspnet-version": "X-AspNet-Version",
  "x-aspnetmvc-version": "X-AspNetMvc-Version",
  "x-wp-total": "X-WP-Total",
};

function headerTitle(name: string): string {
  if (HEADER_SPELLING[name]) return HEADER_SPELLING[name];
  return name
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("-");
}

/** The strongest evidence label in the wording stored rows already use. */
function sourceOf(evidence: readonly string[]): string {
  const top = evidence[0] ?? "";
  if (top.startsWith("header ")) return `${headerTitle(top.slice(7))} header`;
  if (top.startsWith("cookie ")) return "Set-Cookie";
  if (top.startsWith("meta ") || top.startsWith("implied by ")) return top;
  return "page markup";
}

function toItem(detection: Detection): SoftwareItem {
  return { ...detection, source: sourceOf(detection.evidence) };
}

/**
 * Fold `item` into `out`, one row per product. The row that carries a version
 * wins, then the more confident one; confidence is the higher of the two and
 * the evidence is the union.
 */
function mergeInto(out: SoftwareItem[], item: SoftwareItem): void {
  const key = item.name.toLowerCase();
  const index = out.findIndex(
    (existing) => existing.name.toLowerCase() === key,
  );
  if (index < 0) {
    out.push(item);
    return;
  }
  const existing = out[index];
  const takeNew =
    !!item.version !== !!existing.version
      ? !!item.version
      : (item.confidence ?? 0) > (existing.confidence ?? 0);
  const [base, other] = takeNew ? [item, existing] : [existing, item];
  const confidence = Math.max(base.confidence ?? 0, other.confidence ?? 0);
  const evidence = [
    ...new Set([...(base.evidence ?? []), ...(other.evidence ?? [])]),
  ].slice(0, MAX_EVIDENCE);
  out[index] = {
    ...base,
    ...(confidence > 0 ? { confidence } : {}),
    ...(evidence.length > 0 ? { evidence } : {}),
  };
}

/** Most important category first, then the most confident, so the cap keeps what runs the site. */
function byPriority(a: SoftwareItem, b: SoftwareItem): number {
  return (
    CATEGORY_PRIORITY.indexOf(a.category) -
      CATEGORY_PRIORITY.indexOf(b.category) ||
    (b.confidence ?? 0) - (a.confidence ?? 0) ||
    (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
  );
}

/**
 * Build the software inventory from the response the scan already has. Pure
 * and synchronous, no network, no throw. `body` may be empty (a non-HTML or
 * raw-IP target), in which case only header and cookie rules can match.
 */
export function fingerprintSoftware(
  headers: Headers,
  body: string,
  url: string,
): SoftwareItem[] {
  const out: SoftwareItem[] = [];
  for (const detection of detectSoftware(headers, body, url)) {
    mergeInto(out, toItem(detection));
  }

  if (body) {
    try {
      for (const lib of extractDetectedLibraries(body, url)) {
        mergeInto(out, {
          name: lib.name,
          version: lib.version,
          versionKind: normalizeVersion(lib.version)?.kind,
          category: "library",
          source: "script src",
          confidence: CERTAIN_CONFIDENCE,
          evidence: ["script src"],
        });
      }
    } catch {
      /* detection is best-effort; a parse hiccup just drops library rows */
    }
  }

  return out.sort(byPriority).slice(0, MAX_INVENTORY_ITEMS);
}

// ── Correlation ─────────────────────────────────────────────────────────────

/**
 * Correlate a fingerprinted inventory to CVEs and build the summary and any
 * findings. Best-effort and non-throwing; see inventory/correlate.ts for the
 * eligibility rule, the lookup cap, the cache and the host guard.
 */
export async function correlateSoftwareCves(
  url: string,
  items: SoftwareItem[],
  cancelSignal?: AbortSignal,
): Promise<SoftwareInventoryResult | null> {
  const result = await correlateDetections(
    url,
    // An item without a confidence predates the engine and is never looked up.
    items.map((item) => ({
      ...item,
      confidence: item.confidence ?? 0,
      evidence: item.evidence ?? [],
    })),
    cancelSignal,
  );
  if (!result) return null;
  const sourceByName = new Map(items.map((item) => [item.name, item.source]));
  const entries: SoftwareInventoryEntry[] = result.inventory.items.map(
    (entry) => ({
      ...entry,
      source: sourceByName.get(entry.name) ?? sourceOf(entry.evidence),
    }),
  );
  return { ...result, inventory: { ...result.inventory, items: entries } };
}

/**
 * Fingerprint and correlate in one call, for the single-URL scan path where
 * the response headers and body are in scope. Null when nothing was detected
 * (a clean host renders no panel). Never throws.
 */
export async function analyzeSoftwareInventory(
  url: string,
  headers: Headers,
  body: string,
  cancelSignal?: AbortSignal,
): Promise<SoftwareInventoryResult | null> {
  try {
    const items = fingerprintSoftware(headers, body, url);
    if (items.length === 0) return null;
    return await correlateSoftwareCves(url, items, cancelSignal);
  } catch (err) {
    console.error(
      `[${APP_NAME}] software-inventory: analysis failed (non-fatal):`,
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

// ── Merging page fingerprints (crawl path) ─────────────────────────────────
//
// The crawl path fingerprints each page inside scanSingleUrl, which hands the
// pure result back with the page, and executeCrawlScan merges the pages of
// THAT crawl and correlates them once. Nothing outlives the crawl that
// produced it: a process-global map keyed by host once let one user's
// authenticated crawl surface behind-login software on another user's crawl.

/** Merge page fingerprints into one list: one row per product, by confidence, evidence unioned. */
export function mergeSoftwareFingerprints(
  pages: readonly SoftwareItem[][],
): SoftwareItem[] {
  const out: SoftwareItem[] = [];
  for (const items of pages) {
    for (const item of items) mergeInto(out, item);
  }
  return out.sort(byPriority).slice(0, MAX_INVENTORY_ITEMS);
}

/** Test-only: clear the correlation cache. */
export function __resetSoftwareInventoryForTests(): void {
  __resetCorrelationCacheForTests();
}
