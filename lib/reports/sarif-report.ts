import type { ScanResult, Severity, Vulnerability } from "@/lib/scanner/types";
import { APP_NAME, APP_URL, APP_VERSION } from "@/lib/config/constants";
import { toDisplayExcerpts } from "@/lib/scanner/evidence-excerpts";
import { checkPageHref } from "@/lib/seo/check-page-href";
import { extractCheckId } from "@/lib/scanner/check-id";
import {
  evidenceClassOf,
  type EvidenceClass,
} from "@/lib/scanner/evidence-class";
import {
  REMEDIATION_LABELS,
  type RemediationStatus,
} from "@/lib/scanner/remediation";

/**
 * SARIF (Static Analysis Results Interchange Format) 2.1.0 export.
 *
 * SARIF is the JSON schema GitHub Code Scanning (and most CI security
 * tooling) consumes natively: upload a `.sarif` file via the
 * `github/codeql-action/upload-sarif` action, or a security tab that
 * accepts SARIF directly, and findings show up as annotated Code Scanning
 * alerts instead of a report nobody opens.
 *
 * Mirrors pdf-report.ts's shape: a single pure `generateSarifReport(result)`
 * function with no I/O, called client-side from the export menu exactly
 * like the existing JSON/CSV/PDF exports (see scan-actions-menu.tsx) --
 * there is no dedicated API route for any of those, so SARIF doesn't get
 * one either.
 *
 * Spec references used below:
 *   - https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html
 *   - runs[].tool.driver.rules[] declares every rule (check) referenced
 *   - runs[].results[] is one entry per finding, referencing a rule by id
 */

// ── Minimal SARIF 2.1.0 type subset (no @types/sarif dependency) ───────────

interface SarifMessage {
  text: string;
}

interface SarifArtifactLocation {
  uri: string;
}

interface SarifRegion {
  startLine: number;
}

interface SarifPhysicalLocation {
  artifactLocation: SarifArtifactLocation;
  region?: SarifRegion;
}

interface SarifLocation {
  physicalLocation: SarifPhysicalLocation;
}

type SarifLevel = "error" | "warning" | "note";

interface SarifReportingDescriptor {
  id: string;
  name: string;
  shortDescription: SarifMessage;
  fullDescription: SarifMessage;
  helpUri?: string;
  help?: { text: string; markdown: string };
  defaultConfiguration: { level: SarifLevel };
  properties: {
    tags: string[];
    "security-severity": string;
    category: string;
    precision?: SarifPrecision;
    [key: string]: unknown;
  };
}

type SarifPrecision = "very-high" | "high" | "medium" | "low";

/**
 * SARIF 2.1.0 §3.35. A result carrying a non-empty `suppressions` array is a
 * result the tool is reporting but NOT asserting: GitHub Code Scanning files
 * it as a dismissed alert rather than an open one, and most CI gates stop
 * counting it. That is precisely the behaviour a user asks for when they mark
 * a finding "accepted risk", and precisely the behaviour that must never
 * appear by surprise in a pipeline someone already tuned, which is why
 * generateSarifReport only emits it when asked.
 */
interface SarifSuppression {
  kind: "external";
  status: "accepted";
  justification: string;
}

interface SarifResult {
  ruleId: string;
  ruleIndex: number;
  level: SarifLevel;
  rank?: number;
  message: SarifMessage;
  locations: SarifLocation[];
  partialFingerprints: { vulnradarFindingId: string };
  suppressions?: SarifSuppression[];
  properties: {
    severity: Severity;
    category: string;
    confidence?: number;
    [key: string]: unknown;
  };
}

interface SarifRun {
  tool: {
    driver: {
      name: string;
      version: string;
      informationUri: string;
      rules: SarifReportingDescriptor[];
    };
  };
  results: SarifResult[];
  properties?: { excludedLowConfidence: number };
}

export interface SarifLog {
  $schema: string;
  version: "2.1.0";
  runs: SarifRun[];
}

const SARIF_SCHEMA =
  "https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json";

// SARIF has three real severity levels (plus "none", unused here). Critical
// and high both need to surface as blocking in tools that gate on "error",
// which is the whole point of exporting to CI in the first place.
const LEVEL_BY_SEVERITY: Record<Severity, SarifLevel> = {
  critical: "error",
  high: "error",
  medium: "warning",
  low: "note",
  info: "note",
};

// GitHub Code Scanning reads `properties["security-severity"]` (a
// CVSS-like 0.0-10.0 string) to color-code and sort alerts independently
// of `level`. Fallback per severity band when a finding has no computed
// CVSS; values chosen to land in GitHub's own critical/high/medium/low bands.
const SECURITY_SEVERITY_BY_SEVERITY: Record<Severity, string> = {
  critical: "9.5",
  high: "7.5",
  medium: "5.0",
  low: "3.0",
  info: "1.0",
};

/**
 * The security-severity to export. Prefers the finding's real computed CVSS 3.1
 * base score (cvssScore) so CI sees the actual number, not a value invented from
 * the severity label -- a finding whose real CVSS is 6.1 must not export as
 * "7.5"/"9.5" just because it's labelled high/critical. Falls back to the
 * per-band default only when no CVSS was computed.
 */
function securitySeverityFor(finding: Vulnerability): string {
  if (typeof finding.cvssScore === "number" && finding.cvssScore >= 0) {
    return finding.cvssScore.toFixed(1);
  }
  return SECURITY_SEVERITY_BY_SEVERITY[finding.severity];
}

/** `"CWE-79"` -> `"external/cwe/cwe-79"`, the tag convention CodeQL/GitHub use to drive the CWE filter in the Code Scanning UI. */
function cweTag(cwe: string): string | null {
  const match = /^CWE-(\d+)$/i.exec(cwe.trim());
  if (!match) return null;
  return `external/cwe/cwe-${match[1]}`;
}

function ruleTags(finding: Vulnerability): string[] {
  const tags = ["security", `category:${finding.category}`];
  if (finding.cwe) {
    tags.push(finding.cwe);
    const tag = cweTag(finding.cwe);
    if (tag) tags.push(tag);
  }
  if (finding.owasp) tags.push(`owasp:${finding.owasp}`);
  return tags;
}

/**
 * What GitHub Code Scanning shows under "Rule help": the fix steps, and the
 * fix guide for the check when it has one. Without it an alert says what is
 * wrong and the reader has to go and find how to fix it.
 */
function helpFor(
  finding: Vulnerability,
): { text: string; markdown: string } | null {
  const steps = (finding.fixSteps ?? []).filter((s) => s.trim() !== "");
  const href = checkPageHref(finding.id);
  const guideUrl = href ? `${APP_URL}${href}` : null;
  if (steps.length === 0 && !guideUrl) return null;

  const text: string[] = [];
  const markdown: string[] = [];
  if (steps.length > 0) {
    text.push("How to fix it:", ...steps.map((s, i) => `${i + 1}. ${s}`));
    markdown.push(
      "**How to fix it**",
      "",
      ...steps.map((s, i) => `${i + 1}. ${s}`),
    );
  }
  if (guideUrl) {
    if (text.length > 0) {
      text.push("");
      markdown.push("");
    }
    text.push(`Fix guide: ${guideUrl}`);
    markdown.push(`[Read the fix guide](${guideUrl})`);
  }
  return { text: text.join("\n"), markdown: markdown.join("\n") };
}

// GitHub code scanning reads a rule's `precision` to decide how prominently to
// show its alerts. It follows what the check can see, not one scan's score:
// a check that retrieved the problem itself is as sure as a scanner gets.
const PRECISION_BY_EVIDENCE: Record<EvidenceClass, SarifPrecision> = {
  proof: "very-high",
  observed: "high",
  inferred: "medium",
  heuristic: "low",
};

function toRule(finding: Vulnerability): SarifReportingDescriptor {
  const help = helpFor(finding);
  const evidenceClass = evidenceClassOf(extractCheckId(finding.id));
  return {
    id: finding.id,
    name: finding.title,
    shortDescription: { text: finding.title },
    fullDescription: { text: finding.description },
    ...(finding.references && finding.references.length > 0
      ? { helpUri: finding.references[0] }
      : {}),
    ...(help ? { help } : {}),
    defaultConfiguration: { level: LEVEL_BY_SEVERITY[finding.severity] },
    properties: {
      tags: ruleTags(finding),
      "security-severity": securitySeverityFor(finding),
      category: finding.category,
      ...(evidenceClass
        ? { precision: PRECISION_BY_EVIDENCE[evidenceClass] }
        : {}),
    },
  };
}

/** One evidence-bearing message combining the finding's description and its proof, so a SARIF viewer shows enough to act without opening VulnRadar. */
function toMessage(finding: Vulnerability): string {
  const parts = [finding.description];
  if (finding.evidence) parts.push(`Evidence: ${finding.evidence}`);
  if (finding.riskImpact) parts.push(`Risk: ${finding.riskImpact}`);
  return parts.join(" ");
}

function toLocation(finding: Vulnerability, scanUrl: string): SarifLocation {
  if (finding.location) {
    return {
      physicalLocation: {
        artifactLocation: { uri: finding.location.file },
        ...(finding.location.line !== undefined
          ? { region: { startLine: finding.location.line } }
          : {}),
      },
    };
  }
  return {
    physicalLocation: {
      artifactLocation: { uri: scanUrl },
    },
  };
}

/**
 * Statuses that mean "the owner has decided about this and is not going to
 * fix it". `fixed` is deliberately absent: a finding still being reported
 * after it was marked fixed is the one case where the tool disagrees with the
 * user, and silencing it would hide a regression.
 */
const TRIAGE_SUPPRESSED: RemediationStatus[] = ["accepted_risk", "wont_fix"];

function suppressionFor(finding: Vulnerability): SarifSuppression | null {
  if (finding.suppressed) {
    return {
      kind: "external",
      status: "accepted",
      justification: `Marked a false positive in ${APP_NAME}.`,
    };
  }
  const status = finding.remediation?.status;
  if (!status || !TRIAGE_SUPPRESSED.includes(status)) return null;
  const note = finding.remediation?.note?.trim();
  const label = REMEDIATION_LABELS[status];
  return {
    kind: "external",
    status: "accepted",
    justification: note
      ? `${label} in ${APP_NAME}: ${note}`
      : `Marked "${label}" in ${APP_NAME}.`,
  };
}

export interface SarifReportOptions {
  /**
   * Emit SARIF `suppressions` for findings the owner triaged away
   * (accepted risk / won't fix / false positive).
   *
   * Off by default, and that default is load-bearing: turning it on changes
   * what a CI gate counts, so a pipeline that fails on criticals could start
   * passing without anyone touching the pipeline. The export route exposes it
   * as an explicit `?applyTriage=true`.
   */
  applySuppressions?: boolean;
  /**
   * How many findings the export left out under a minimum confidence, so a
   * file with fewer results than the scan says why.
   */
  excludedLowConfidence?: number;
}

/**
 * Convert a completed scan's findings into a SARIF 2.1.0 log.
 *
 * Pure and synchronous, like generatePdfReport. `runs` is always a single
 * entry -- one VulnRadar scan is one tool run over one target.
 */
export function generateSarifReport(
  result: ScanResult,
  options: SarifReportOptions = {},
): SarifLog {
  const rules: SarifReportingDescriptor[] = [];
  const ruleIndexById = new Map<string, number>();
  const results: SarifResult[] = [];

  for (const finding of result.findings) {
    let ruleIndex = ruleIndexById.get(finding.id);
    if (ruleIndex === undefined) {
      ruleIndex = rules.length;
      rules.push(toRule(finding));
      ruleIndexById.set(finding.id, ruleIndex);
    }

    // Verbatim proof travels as a structured property rather than being
    // flattened into the message: a SARIF viewer shows properties, and a
    // consumer that wants to re-check the finding needs the exact bytes, not
    // a prose paraphrase of them. Sanitized first -- these are fragments of
    // the scanned site's own response.
    const excerpts = toDisplayExcerpts(finding.evidenceExcerpts);
    const suppression = options.applySuppressions
      ? suppressionFor(finding)
      : null;

    results.push({
      ruleId: finding.id,
      ruleIndex,
      level: LEVEL_BY_SEVERITY[finding.severity],
      // SARIF's rank is 0 to 100, the same scale as confidence, and a viewer
      // sorts by it, so the findings most likely to be real come first.
      ...(typeof finding.confidence === "number"
        ? { rank: finding.confidence }
        : {}),
      message: { text: toMessage(finding) },
      locations: [toLocation(finding, result.url)],
      partialFingerprints: { vulnradarFindingId: finding.id },
      ...(suppression ? { suppressions: [suppression] } : {}),
      properties: {
        severity: finding.severity,
        category: finding.category,
        ...(finding.confidence !== undefined
          ? { confidence: finding.confidence }
          : {}),
        ...(excerpts.length > 0 ? { evidenceExcerpts: excerpts } : {}),
        // Always reported, even when suppressions are off, so a consumer can
        // see the owner's triage without it changing the gate.
        ...(finding.remediation
          ? { remediationStatus: finding.remediation.status }
          : {}),
        ...(finding.suppressed ? { falsePositive: true } : {}),
      },
    });
  }

  return {
    $schema: SARIF_SCHEMA,
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: APP_NAME,
            version: APP_VERSION,
            informationUri: APP_URL,
            rules,
          },
        },
        results,
        ...(options.excludedLowConfidence !== undefined
          ? {
              properties: {
                excludedLowConfidence: options.excludedLowConfidence,
              },
            }
          : {}),
      },
    ],
  };
}
