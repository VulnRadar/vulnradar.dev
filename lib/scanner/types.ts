/**
 * VulnRadar Detection Types
 *
 * Categories are intentionally fine-grained so that:
 *   - the scan orchestrator can filter checks per protocol (e.g. SMTP
 *     doesn't run content/body checks),
 *   - the docs page can group findings by concern rather than by
 *     protocol,
 *   - new check categories (email, tls, api, code, secrets-extended)
 *     slot in without breaking the existing surface.
 */

import type { SafetyRating } from "./safety-rating";
import type { ApiQualityReport } from "./api-quality";
import type { DnsRecords } from "./dns-records";
import type { ScanRedirectInfo } from "./scan-target-classify";
import type { DiscoveryResult } from "./subdomain-types";
import type { FindingRemediation, OwnerNote } from "./remediation";
import type { PortScanResult } from "./port-scan";
import type { ThreatIntelSummary } from "./reputation-lookup";
import type { SoftwareInventorySummary } from "./software-inventory";
import type { SiteGrade } from "./site-grade";
import type { EvidenceClass } from "./evidence-class";
import type { ConfidenceLabel } from "./confidence";

export type Severity = "critical" | "high" | "medium" | "low" | "info";

/**
 * What was scanned, read from the first response (lib/scanner/target-type.ts).
 * Distinct from a scan's source, which is the web app or an API key.
 */
export type TargetType =
  | "website"
  | "spa"
  | "static-site"
  | "rest-api"
  | "graphql"
  | "openapi-api"
  | "grpc-web"
  | "mail-only"
  | "dns-only"
  | "redirect-only"
  | "unknown";

/** One reason behind a target classification, plain text. */
export interface TargetEvidence {
  signal: string;
  /** At most 160 characters. */
  detail: string;
}

export interface TargetClassification {
  type: TargetType;
  confidence: number;
  evidenceClass: EvidenceClass;
  /** At most six entries. */
  evidence: TargetEvidence[];
  /** The next most likely type, when another rule also matched. */
  runnerUp?: { type: TargetType; confidence: number };
}

/** result_meta.target: the classification a scan was graded under. */
export interface ScanTarget extends TargetClassification {
  label: ConfidenceLabel;
  source: "detected" | "user";
  /** The classifier's own answer, kept when a person changed the type. */
  detected?: { type: TargetType; confidence: number };
  /** What the profile ran, when it ran less than a website gets. */
  note?: string;
}

/** A finding the target type makes meaningless, kept with the reason. */
export interface NotApplicableFinding {
  finding: Vulnerability;
  reason: string;
}

export type Category =
  | "headers"
  | "ssl"
  | "tls"
  | "content"
  | "cookies"
  | "configuration"
  | "information-disclosure"
  | "dns"
  | "email"
  | "api"
  | "code"
  | "secrets-extended"
  | "vibe-code"
  | "client-side"
  | "supply-chain"
  | "host-validation"
  | "reputation"
  | "active-probes";

/**
 * Every category EXCEPT `active-probes`, which is the only category that
 * actively submits data to the target (a canary value into discovered
 * forms) instead of only reading responses. `active-probes` is
 * deliberately excluded from this list -- see
 * lib/scanner/async-checks.ts's buildBranches, where an omitted/empty
 * `scanners` filter means "run everything", and `active-probes` running by
 * default would silently start writing to a site the moment someone
 * scanned it with no explicit opt-in. Add a category here when it should
 * run by default; add it to the `Category` union above either way.
 */
export const ALL_CATEGORIES: Category[] = [
  "headers",
  "ssl",
  "tls",
  "content",
  "cookies",
  "configuration",
  "information-disclosure",
  "dns",
  "email",
  "api",
  "code",
  "secrets-extended",
  "vibe-code",
  "client-side",
  "supply-chain",
  "host-validation",
  "reputation",
];

/**
 * A verbatim excerpt from the scanned response that proves a finding.
 * Lets a user verify the finding without re-running the scan by hand.
 */
export interface EvidenceExcerpt {
  /** What this excerpt is, e.g. "script src", "Set-Cookie", "CSP script-src". */
  label: string;
  /** The observed text, verbatim. */
  value: string;
  /** 1-based line number in the response body, when it came from the body. */
  line?: number;
}

/**
 * One reason behind a finding's confidence. `evidence` sets the base (its
 * effect is the base value itself); every other effect is added to it. A
 * `you` factor carries no effect: the person's own false-positive mark
 * already takes the finding out of the score.
 */
export interface ConfidenceFactor {
  source: "evidence" | "history" | "recheck" | "ai" | "you";
  effect: number;
  /** Plain text, at most 160 characters. */
  reason: string;
}

/** One thing the AI verifier checked, with what it looked at. */
export interface AiCheck {
  /** Plain text, at most 160 characters. */
  text: string;
  evidence?: {
    kind: "probe" | "body" | "header" | "scanner_saw";
    /** The probe step, "line 214", the header name: at most 80 characters. */
    ref: string;
  };
}

export interface Vulnerability {
  id: string;
  title: string;
  severity: Severity;
  category: Category;
  description: string;
  evidence: string;
  riskImpact: string;
  explanation: string;
  fixSteps: string[];
  codeExamples: {
    label: string;
    language: string;
    code: string;
  }[];
  references?: string[];
  /**
   * CWE (Common Weakness Enumeration) ID this finding maps to, e.g.
   * "CWE-79". Optional: only set where the mapping is unambiguous. Powers
   * SARIF export's rule tags and future compliance-mapping views. Left
   * unset rather than guessed when a check is too specific/aggregate for
   * a single CWE to fit well.
   */
  cwe?: string;
  /**
   * OWASP Top 10 (2021) category this finding maps to, e.g. "A03:2021".
   * Same optionality rules as `cwe`.
   */
  owasp?: string;
  /**
   * 1-99: how certain we are this finding is a true positive, as shown. The
   * sum of `confidenceFactors`' effects when they are present (see
   * lib/scanner/confidence.ts); the grade reads gradeConfidence there instead.
   */
  confidence?: number;
  /** Why `confidence` is what it is, at most six, the evidence first. */
  confidenceFactors?: ConfidenceFactor[];
  /** How the finding was detected: e.g. "HTTP header presence check", "Response body pattern matching" */
  detectionMethod?: string;
  /** Verbatim proof pulled from the response, for the evidence panel. */
  evidenceExcerpts?: EvidenceExcerpt[];
  /**
   * Check IDs that detected the same underlying issue and were folded into
   * this finding by deduplication. Empty or absent when nothing was merged.
   */
  alsoReportedBy?: string[];
  /**
   * A crawl only: every page this same finding was seen on, when it was seen
   * on more than one. The crawl reports each problem once and lists where it
   * occurs (lib/scanner/crawl-merge.ts), rather than repeating it per page.
   */
  affectedPages?: string[];
  /**
   * The one software component this finding is about, as
   * `npm-package@version`, when a check can name it. Dedupe merges findings
   * in a group only when their components match, so two checks reporting
   * the same outdated library become one finding while two different
   * outdated libraries on a page stay two.
   */
  component?: string;
  /** AI post-scan verdict (populated asynchronously after the scan completes) */
  aiVerdict?: "confirmed" | "possible_fp" | "uncertain";
  /** 60–97: AI confidence in its own verdict */
  aiConfidence?: number;
  /** One-sentence AI rationale for the verdict */
  aiReason?: string;
  /** What the AI verifier checked to reach its verdict, at most four. */
  aiChecks?: AiCheck[];
  /** The model id that gave the verdict. */
  aiModel?: string;
  /** ISO time the verdict was given. */
  aiCheckedAt?: string;
  /**
   * File + line reference for a finding that came from source code rather
   * than a live HTTP response (e.g. a GitHub repo scan). Additive and
   * optional so every existing consumer (results list, severity badge,
   * export, share view) that only ever read URL-based findings keeps
   * working unchanged — they simply never see this field. `line` is
   * omitted when the detector that produced the finding doesn't track a
   * match position.
   */
  location?: {
    file: string;
    line?: number;
  };
  /**
   * Exploit-likelihood enrichment (lib/scanner/cve-enrichment.ts), populated
   * as a post-processing pass over completed scan findings — not by any
   * individual check. CVE IDs are parsed out of the finding's own text
   * (title/description/evidence/riskImpact), so this works for any check
   * that happens to name a CVE, without that check needing to tag one
   * explicitly. Absent when the finding names no CVE, or when both external
   * lookups (CISA KEV, FIRST.org EPSS) were unavailable.
   */
  /** CVE identifiers found in this finding's own text, e.g. ["CVE-2021-44228"]. */
  cveIds?: string[];
  /**
   * FIRST.org EPSS score (0-1): modeled probability a CVE will be exploited
   * in the wild in the next 30 days. The highest score across cveIds when
   * a finding names more than one.
   */
  epssScore?: number;
  /**
   * True when at least one of cveIds appears in CISA's Known Exploited
   * Vulnerabilities catalog, i.e. CISA has confirmed active, in-the-wild
   * exploitation. Absent (not false) when the KEV catalog itself couldn't
   * be fetched, so "not in KEV" and "couldn't check" stay distinguishable.
   */
  inKev?: boolean;
  /**
   * CVSS 3.1 vector string, e.g. "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H".
   * A representative vector for this finding's severity/category/detection
   * class (lib/scanner/cvss.ts), not a hand-authored per-instance CVSS
   * assessment -- see that file's header comment for why. Backfilled onto
   * every finding by attachCvssScores() as a safety net, so this is present
   * on every finding in a completed scan's response even if the check that
   * produced it didn't set one explicitly.
   */
  cvssVector?: string;
  /** CVSS 3.1 base score (0.0-10.0) computed from cvssVector via the spec's own Roundup formula. */
  cvssScore?: number;
  /**
   * True when the owner marked this finding a false positive.
   *
   * lib/scanner/recompute-scan-score.ts already excludes such a finding from
   * summary, findings_count and dangerScore, but scan_history.findings still
   * holds it, so without this flag the verdict card and the list below it
   * disagree: the card can read "Nothing found" over a visible finding.
   * Attached server-side on an owner's own scan only, like remediation.
   */
  suppressed?: boolean;

  /**
   * The OWNER's remediation tracking for this finding (Open / In progress /
   * Fixed / Accepted risk / Won't fix, plus an optional note and free-text
   * assignee). Distinct from `aiVerdict` and from the accuracy feedback:
   * this is the user's own "what have I done about it" status, keyed on the
   * stable finding_id so it persists across rescans of the same target (see
   * lib/scanner/remediation.ts). Attached server-side only on an owner's own
   * result-load (history/[id], scan/status/[id]); never populated on the
   * public /shared or /host views, so it never leaks. Absent when the owner
   * has set no status (the implicit "open" default).
   */
  remediation?: FindingRemediation;
  /** The note the scan's owner chose to publish on this finding. Attached for
   *  everyone except the owner, who gets `remediation` instead. */
  ownerNote?: OwnerNote;
}

export interface ScanResult {
  url: string;
  scannedAt: string;
  duration: number;
  findings: Vulnerability[];
  checksRun?: number;
  summary: {
    critical: number;
    high: number;
    medium: number;
    low: number;
    info: number;
    total: number;
  };
  responseHeaders?: Record<string, string>;
  /**
   * 1–10 danger score. 1 = no issues found, 10 = critically exploitable.
   * Based on severity distribution and exploitability of findings.
   */
  dangerScore?: number;
  /**
   * Whole-site letter grade, A+ through F: the vocabulary every free peer
   * (MDN HTTP Observatory, SecurityHeaders.com, ImmuniWeb) grades on, derived
   * as a pure function of `dangerScore` so it can never disagree with the
   * number beside it (see lib/scanner/site-grade.ts). Stored in
   * result_meta.siteGrade at the end of the scan and read back from there, so
   * the scan record, the public host report and the README badge all state
   * the same letter even if the mapping is later retuned. Absent on a scan
   * from before it was stored, in which case getSiteGrade(findings)
   * reproduces it. Distinct from `sslGrade`, which grades only the TLS
   * handshake.
   */
  siteGrade?: SiteGrade;
  /**
   * The rules behind the grade (lib/scanner/grade-rules.ts): the ids of those
   * that do not hold and those this scan could not check. Left out of reports
   * for strangers, where a rule's name would say what was found.
   */
  gradeRules?: { version?: string; broken: string[]; unchecked: string[] };
  /**
   * The `siteGrade` of the previous complete scan of the same site, stored in
   * result_meta.previousGrade so the result can say "Grade C to B since 12
   * Nov" without a second request (the date is diffAgainst.previousScannedAt).
   * Absent on a first scan, on a scan of chosen categories or one that did
   * not finish, and when the previous scan was one of those.
   */
  previousGrade?: SiteGrade;
  /**
   * The categories a scan of chosen categories ran, stored in
   * result_meta.scanners. Absent on a full scan.
   */
  scanners?: string[];
  /**
   * SSL Labs-style TLS letter grade for the scanned host: "A+", "A", "B",
   * "C", "D", or "F". Computed by lib/scanner/ssl-grade.ts from the TLS
   * handshake (protocol, key strength, cipher, certificate trust) and stored
   * in result_meta.sslGrade. Absent when the target was HTTP-only or the TLS
   * endpoint was never reached, so a missing grade never means "F".
   */
  sslGrade?: string;
  /**
   * When the scanned host's leaf TLS certificate stops being valid, as an ISO
   * timestamp, read from the same handshake as `sslGrade` and stored in
   * result_meta.tlsNotAfter. The certificate expiry warnings for watched
   * sites read it (lib/notifications/cert-expiry.ts). Absent when TLS was
   * never reached or the end date could not be read.
   */
  tlsNotAfter?: string;
  /**
   * Full structured DNS record set (A, AAAA, CNAME, MX, NS, TXT, CAA, SOA)
   * for the scanned host, resolved during the DNS branch by
   * lib/scanner/dns-records.ts and stored in result_meta.dnsRecords. This is
   * structured data for the "full DNS" panel, not findings. Absent when the
   * target had no resolvable records (raw IP, unreachable) -- consumers render
   * nothing rather than an empty panel. Designed so a later scheduled-refresh
   * pass can update this shape in place.
   */
  dnsRecords?: DnsRecords;
  /**
   * Auto-discovered subdomains for the scanned host: the same shape the
   * manual "Discover subdomains" flow produces, captured automatically during
   * the scan by lib/scanner/subdomain-auto.ts and stored in
   * result_meta.subdomains. Reuses the manual flow's per-domain cache, so it
   * is populated instantly on a repeat scan and best-effort on the first.
   * Absent when discovery found nothing, timed out, or the target was a raw
   * IP -- consumers render the manual "Discover" button rather than an empty
   * panel.
   */
  subdomains?: DiscoveryResult;
  /**
   * 0–100: how confident the engine is in the accuracy of these results.
   * Reflects check type determinism and completeness of the scan.
   * Target is 95–100%.
   */
  engineConfidence?: number;
  /**
   * Branches of the async check layer ("dns" | "tls" | "live-fetch") that
   * did not finish within the scan's time budget. Absent or empty when
   * every branch completed. A category listed here means "not checked",
   * not "checked and clean": the UI should say so rather than treat a
   * missing finding from that area as a clean result.
   */
  incomplete?: string[];
  /**
   * Set when the fetch followed a redirect to a different page than the one the
   * user asked for (e.g. an auth-gated page bouncing to /login). Carries the
   * requested and final URLs plus a human-readable reason, so the UI can warn
   * that this scan is of the page it landed on, not the exact URL entered.
   * Lives in scan_history.result_meta; absent when no meaningful redirect
   * happened. See lib/scanner/scan-target-classify.ts.
   */
  redirect?: ScanRedirectInfo;
  /** True when the scan ran against an authenticated session (see scan/authenticated/route.ts). */
  authenticated?: boolean;
  /**
   * Short (3-5 sentence) plain-English narrative of this scan's overall
   * results, generated on demand by lib/ai/scan-summary.ts and persisted
   * into scan_history.result_meta (see app/api/v3/history/[id]/summary/route.ts).
   * Absent until a user requests it; unlike per-finding aiVerdict this is
   * never generated automatically as part of the scan itself.
   */
  aiSummary?: string;
  /**
   * Only on a public report of a site nobody verified: it carries the grade
   * and the header, TLS and DNS results alone (lib/shared/stranger-view.ts),
   * and `verdict` is the rating over every finding, shown or not.
   */
  limited?: { verdict: SafetyRating };
  /**
   * Reference to an opt-in above-the-fold screenshot of the scanned page,
   * captured through BrowserBase (lib/scanner/page-screenshot.ts) and stored
   * as bytes in the scan_screenshots table -- NOT the image itself, so
   * result_meta stays small. Only its metadata rides here; the bytes are
   * fetched separately from GET /api/v3/scan/screenshot/[id] (owner/public)
   * or GET /api/v3/shared/[token]/screenshot (shared link). Absent when the
   * user did not opt in, when BrowserBase is not configured, or when the
   * capture failed or the live-browser minute allowance was exhausted --
   * consumers render nothing rather than a broken image.
   */
  screenshot?: {
    width: number;
    height: number;
    capturedAt: string;
  };
  /**
   * Opt-in, ownership-gated curated port/service sweep of the scanned host
   * (lib/scanner/port-scan.ts). Structured data for the "Open ports" panel:
   * the open ports found among the curated common-ports set, each with the
   * service usually on that port and any banner it volunteered. Absent unless
   * the caller opted in AND proved domain ownership (the same verified-domain
   * gate active probing uses) -- an unverified request is refused at the route
   * with the same 403. `open` may be empty (checked, nothing open). Reaches
   * owner/shared/status pages via the result_meta spread, no route edits.
   */
  portScan?: PortScanResult;
  /**
   * The port scan was asked for and did not run: the address did not serve the
   * domain's token file, or could not be reached. Only a schedule gets here, a
   * manual scan is refused first. Not in `incomplete`, which would lower the
   * engine confidence of every run.
   */
  portScanSkipped?: boolean;
  /**
   * The subdomain list was not ready when the scan ended. It is added to this
   * result, and this removed, once it is; it stays when the lookup failed.
   */
  subdomainsSkipped?: boolean;
  /**
   * Multi-source threat-intelligence summary for the scanned host: which
   * reputation/blocklist sources were checked (Google Web Risk, URLhaus,
   * Spamhaus DBL) and what each one said (clean / flagged / unavailable), from
   * lib/scanner/reputation-lookup.ts. Structured data for the "Threat
   * intelligence" panel, not findings -- a host actually LISTED by a source
   * also raises a real reputation finding. "unavailable" is reported distinctly
   * from "clean", so a source that could not be reached is never shown as a
   * clean verdict. Stored in result_meta.threatIntel and reaches owner/shared/
   * status pages via the result_meta spread, no route edits. Absent when the
   * target had no domain to check (raw IP) and Web Risk is unconfigured.
   */
  threatIntel?: ThreatIntelSummary;
  /**
   * Structured software inventory for the scanned host: the components the
   * scan fingerprinted from the response it already had (Server / X-Powered-By
   * / Via / X-AspNet-Version / X-Generator headers, the generator meta tag,
   * well-known CMS markers, and the client-side libraries osv-check already
   * detected), each with its category, source, and -- for version-bearing,
   * catalogued items -- a per-item CVE verdict from version-to-CVE correlation
   * (lib/scanner/software-inventory.ts). Structured data for the "Software
   * inventory" panel, not findings; a version with known CVEs also raises one
   * aggregated finding. Stored in result_meta.softwareInventory and reaches
   * owner/shared/status pages via the result_meta spread, no route edits.
   * Absent when nothing was detected (a clean/empty host renders no panel).
   */
  softwareInventory?: SoftwareInventorySummary;
  /**
   * What kind of target this was (a website, a JSON API, a mail-only domain)
   * and how sure the classifier was, stored in result_meta.target. Absent on a
   * scan from before classification and on a non-HTTP target.
   */
  target?: ScanTarget;
  /**
   * Findings the target type makes meaningless (a framing header on a JSON
   * answer), moved out of `findings` with the reason, so they count towards
   * nothing and a change of type can bring them back without a new scan.
   */
  notApplicable?: NotApplicableFinding[];
  /**
   * Categories the target type's profile left out of this scan's plan, stored
   * in result_meta.skippedCategories so a change of type knows what never
   * ran. Absent when nothing was left out (a full scan, a crawl, picked
   * categories).
   */
  skippedCategories?: Category[];
  /**
   * On a scan of an API, whether the API is well built: items such as
   * authentication, rate limits and error format, with an A to F grade of
   * their own (lib/scanner/api-quality). Stored in result_meta.apiQuality.
   * It never feeds the security grade, the danger score, the badge, the
   * benchmark, alerts or the CI gate. Absent on any other target.
   */
  apiQuality?: ApiQualityReport;
  /**
   * One page of a crawl, with page checks only: the DNS, TLS, email and
   * reputation checks ran once for the host and are on the crawl's own scan,
   * whose public id this is (null where the reader may not open it).
   */
  crawlPage?: { crawlId: string | null };
}

export type ScanStatus = "idle" | "scanning" | "done" | "failed";

/**
 * Background scan job status, as tracked in `scan_history.status`. Distinct
 * from `ScanStatus` above, which is client-side UI state.
 */
export type ScanJobStatus = "pending" | "running" | "completed" | "failed";

export type ScanProgressPhase = "start" | "done";

/**
 * Reports genuine progress as the scan engine works through categories or
 * async branches. Called once per unit of work as it starts, and again when
 * it finishes; never estimated or faked. `category` is a `Category` value
 * for the synchronous engine (lib/scanner/engine.ts), or a branch label
 * ("dns" | "tls" | "live-fetch") for the async layer
 * (lib/scanner/async-checks.ts).
 */
/**
 * What a unit of work turned up, reported alongside its "done" event.
 *
 * Deliberately only the two fields a live progress view can show: never
 * evidence, remediation or ids. A status poll runs every 2 seconds, so the
 * payload has to stay small, and a partial list is not a result -- it exists
 * so the wait shows the scan working rather than an empty bar.
 * ref: AUDIT-014#scanui-02
 */
export interface ScanProgressSnapshot {
  newFindings: { severity: Severity; title: string }[];
}

export type ScanProgressHook = (
  category: string,
  phase: ScanProgressPhase,
  snapshot?: ScanProgressSnapshot,
) => void;
