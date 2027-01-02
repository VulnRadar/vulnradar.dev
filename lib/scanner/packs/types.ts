/**
 * Check packs: new checks declared with their metadata, evidence class, tier
 * and detection in one file per pack (lib/scanner/packs/<pack>.ts).
 *
 * A check added through checks-data/*.json or the registry has one owner at a
 * time, so many people adding checks at once queue behind each other. A pack
 * file is the only file a new check touches: lib/scanner/packs/index.ts
 * collects every pack, and from there the checks reach the scan, the registry
 * (getCheckDef, category counts, /finding-types), the /checks pages, the
 * safety rating's tier lookup and the check count.
 *
 * Six kinds, each read by the code that already has what it needs:
 *
 *   pageChecks   the page the scan fetched (PageCheck, run by the engine)
 *   tlsChecks    the one shared TLS handshake (run by checks/tls.ts)
 *   dnsChecks    the records the DNS branch already resolved
 *   pathProbes   GET or HEAD of declared paths beside the scanned page
 *   referenced   storage URLs the page itself references
 *   versionChecks  an advisory's affected range, matched against the exact
 *                  version the software inventory proved (no response text)
 *
 * dnsChecks, pathProbes and referenced are declared here and run by the
 * probe runner, which owns the request budget, the soft-404 baseline and the
 * SSRF guards. Version checks are run by lib/scanner/version-checks.ts over
 * the inventory.
 *
 * The safety rating runs in the browser and reads a pack's declared tiers from
 * tiers.generated.json, never the packs themselves. A pack file still imports
 * no Node module: every kind gets its handshake, records or response passed
 * in.
 */

import type { Category, Severity } from "../types";
import type {
  CheckHit,
  CodeExample,
  DetectionMethod,
  PageCheck,
} from "../check-types";
import type { EvidenceClass } from "../evidence-class";
import type { FindingTier } from "../finding-tier";
import type { PageContext } from "../page-context";
import type { DnsRecords } from "../dns-records";
import type { TlsHandshake } from "../tls-handshake";

/** Any category but active-probes, which only the opt-in probes may use. */
export type PackCategory = Exclude<Category, "active-probes">;

/** The metadata every pack check carries, whatever kind it is. */
export interface PackCheckMeta {
  /**
   * Stable finding id: diffed between runs, so never changed once shipped.
   * Written as a string literal in the check's own object, where the check
   * count reads it (scripts/knowledge/pack-checks.mjs).
   */
  id: string;
  title: string;
  category: PackCategory;
  severity: Severity;
  description: string;
  riskImpact: string;
  explanation: string;
  fixSteps: string[];
  codeExamples: CodeExample[];
  references: string[];
  /** e.g. "CWE-538". */
  cwe: string;
  /** OWASP Top 10 (2021), e.g. "A05:2021". */
  owasp: string;
  /** The /checks page's meta description, 90 to 150 characters. */
  seoDescription?: string;
  /** The check's name on the /checks page when its title is too long. */
  shortTitle?: string;
  /** What the finding stands on. Sets its base confidence with the method. */
  evidenceClass: EvidenceClass;
  /** One plain sentence about what this check saw, shown as the evidence reason. */
  evidenceNote?: string;
  /** Must lie inside evidenceClass's range (CLASS_RANGE); index.ts refuses one that does not. */
  confidence?: number;
  /** The safety rating's bucket. An id in finding-tier.ts's own tables wins. */
  tier?: Exclude<FindingTier, "other">;
  /** Findings sharing a group describe one issue; only the strongest survives. */
  dedupeGroup?: string;
}

/** A check over the page the scan already fetched. */
export interface PackPageCheck
  extends
    Omit<PageCheck, "category" | "evidenceClass" | "references">,
    PackCheckMeta {
  method: DetectionMethod;
  run(ctx: PageContext): CheckHit | CheckHit[] | null;
}

/** Where a TLS check's handshake came from. */
export interface TlsPackTarget {
  hostname: string;
  url: string;
  port: number;
}

/** A check over the handshake checks/tls.ts already made. No connection of its own. */
export interface TlsPackCheck extends PackCheckMeta {
  run(
    handshake: TlsHandshake,
    target: TlsPackTarget,
  ): CheckHit | CheckHit[] | null;
}

export type DnsLookupType = keyof Omit<DnsRecords, "hostname" | "resolvedAt">;

/**
 * One lookup's answer. ENOTFOUND is NXDOMAIN, the name does not exist;
 * ENODATA is a name with no record of that type. "budget" means the pack spent
 * its lookups and nothing was asked: it proves nothing about the name.
 */
export type DnsAnswer<K extends DnsLookupType> =
  | { records: DnsRecords[K] }
  | { error: "ENOTFOUND" | "ENODATA" | "budget" | "failed" };

/** Memoised per scan, with a per-pack lookup budget. */
export type DnsPackResolver = <K extends DnsLookupType>(
  name: string,
  type: K,
) => Promise<DnsAnswer<K>>;

/** The page the scan fetched, cut to what a DNS check may read. */
export interface PackMainResponse {
  status: number;
  headers: Headers;
  /** The first 64 KB of the body. */
  body: string;
}

export interface DnsPackContext {
  hostname: string;
  /** The path of the scanned address, "/" for the site itself. */
  path?: string;
  /** The scanned host's records, already resolved by the DNS branch. */
  records: DnsRecords;
  /** The scanned host's CNAME chain in order, empty when it has none. */
  cnameChain: readonly string[];
  /** For names the records above do not cover. */
  resolve: DnsPackResolver;
  /** Null when the page could not be fetched. */
  mainResponse: PackMainResponse | null;
}

export interface DnsPackCheck extends PackCheckMeta {
  run(ctx: DnsPackContext): Promise<CheckHit | CheckHit[] | null>;
}

/** A probe's answer, read with a bounded body. */
export interface ProbeResponse {
  url: string;
  status: number;
  headers: Headers;
  /** The bytes read, for magic numbers ("PK\x03\x04", "SQLite format 3"). */
  bytes: Uint8Array;
  /** The same bytes as UTF-8. */
  body: string;
}

/** A request for paths beside the scanned page. Never a body, never a write method. */
export interface PathProbeCheck extends PackCheckMeta {
  /** Relative to the scanned page's directory, or absolute from the origin. */
  paths: readonly string[];
  method: "GET" | "HEAD";
  /** Inclusive byte range, sent as a Range header, for checks that only need a file's start. */
  range?: { start: number; end: number };
  /** Quick scans send only the quick probes. */
  scanTier: "quick" | "deep";
  /**
   * `soft404Baseline` is what the same origin answered for a random path, or
   * null when it could not be read. An answer that matches it is not evidence.
   */
  verify(
    response: ProbeResponse,
    soft404Baseline: ProbeResponse | null,
  ): CheckHit | null;
}

/** A storage URL the page itself references, fetched only on the hosts named. */
export interface ReferencedResourceCheck extends PackCheckMeta {
  /** Host suffixes the check may fetch, e.g. "s3.amazonaws.com". */
  hosts: readonly string[];
  method: "GET" | "HEAD";
  /** Candidate URLs on those hosts, read from the page. */
  extract(page: PageContext): string[];
  verify(response: ProbeResponse): CheckHit | null;
}

/**
 * One affected interval, with OSV's meaning: `introduced` "0" is from the
 * first release, `fixed` is the first release without the flaw (exclusive),
 * `lastAffected` the last release with it (inclusive). At most one of the two
 * ends; neither means nothing has fixed it yet.
 */
export interface VersionRange {
  introduced: string;
  fixed?: string;
  lastAffected?: string;
}

/**
 * A published advisory as a check: it fires when the software inventory
 * proved `product` at an exact version inside `ranges`. It never reads the
 * response, so it has no pattern, regex or code to run, and
 * lib/scanner/version-check-schema.ts refuses any key not listed here.
 * The finding's category, CWE fallback and OWASP category are the ones every
 * version-to-CVE finding shares; `tier` is exploitable when KEV lists it.
 */
export interface VersionPackCheck {
  id: string;
  /** The inventory's canonical name lowercased, or the npm package for a script library. */
  product: string;
  /** 1 to 10 ids, CVE-YYYY-N. */
  cves: readonly string[];
  ghsa?: string;
  ranges: readonly VersionRange[];
  /** Releases the advisory lists by name as affected; each must sit in `ranges`. */
  versions?: readonly string[];
  severity: Severity;
  /** Present when CISA's Known Exploited Vulnerabilities catalog lists it. */
  kev?: { dateAdded: string };
  cvss?: { version: string; vector: string; score: number };
  cwe?: string;
  title: string;
  description: string;
  riskImpact: string;
  explanation: string;
  fixSteps: readonly string[];
  /** https only, at most 8. */
  references: readonly string[];
  evidenceClass: "observed";
}

/** One pack file's export. An empty pack has every list empty. */
export interface CheckPack {
  pageChecks: readonly PackPageCheck[];
  tlsChecks: readonly TlsPackCheck[];
  dnsChecks: readonly DnsPackCheck[];
  pathProbes: readonly PathProbeCheck[];
  referenced: readonly ReferencedResourceCheck[];
  /** Absent on packs that hold none. */
  versionChecks?: readonly VersionPackCheck[];
}

export type AnyPackCheck =
  | PackPageCheck
  | TlsPackCheck
  | DnsPackCheck
  | PathProbeCheck
  | ReferencedResourceCheck;
