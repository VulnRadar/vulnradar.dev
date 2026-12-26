import type { ScanResult, Severity, Vulnerability } from "@/lib/scanner/types";
import { severityCounts } from "./severity-counts";
import { mdText } from "./md-escape";
import { formatReportDateTime } from "./format-instant";
import { ENGLISH_REPORT, type ReportLanguage } from "./language";
import { APP_NAME, APP_URL, SEVERITY_PRIORITY } from "@/lib/config/constants";
import {
  FRAMEWORKS,
  getControlsForFinding,
  type ControlRef,
  type FrameworkKey,
} from "./compliance-mappings";

/**
 * Compliance mapping report (Markdown).
 *
 * Takes a completed scan and expresses each finding as the framework controls
 * it touches (PCI DSS 4.0.1, SOC 2, ISO/IEC 27001:2022, OWASP ASVS 4.0.3), so an
 * engineer or a GRC reviewer can see "these findings are relevant to PCI
 * requirement X" without hand-mapping every result.
 *
 * This is GUIDANCE, not a compliance statement. The disclaimer at the very top
 * of the output says so in plain terms, and that framing is deliberate: a scan
 * observes a target from the outside and cannot evaluate policies, processes,
 * evidence, or scope, which is what an actual assessment is about.
 *
 * Mirrors markdown-report.ts: a single pure `generateComplianceReport(result)`
 * function with no I/O, called client-side from the export menu exactly like
 * the other text exports. The mapping tables live in compliance-mappings.ts.
 */

function severityRank(severity: Severity): number {
  return SEVERITY_PRIORITY[severity] ?? 0;
}

/** The short tag line (CWE / OWASP) for a finding, or null when it has neither. */
function findingTags(finding: Vulnerability): string | null {
  const tags: string[] = [];
  if (finding.cwe) tags.push(finding.cwe);
  if (finding.owasp) tags.push(`OWASP ${finding.owasp}`);
  return tags.length > 0 ? tags.join(", ") : null;
}

/** The remediation text for a finding, guarded so it never throws on a minimal shape. */
function findingFix(finding: Vulnerability, { t }: ReportLanguage): string {
  if (finding.fixSteps && finding.fixSteps.length > 0) {
    return finding.fixSteps.join(" ");
  }
  return t("compliance.fixElsewhere", { app: APP_NAME });
}

/** One finding rendered under a control: title, severity, tags, and the fix. */
function findingLines(
  finding: Vulnerability,
  language: ReportLanguage,
): string[] {
  const { t, check } = language;
  const lines: string[] = [
    `- ${mdText(check(finding.title))} (${t(`severity.${finding.severity}`)})`,
  ];
  const tags = findingTags(finding);
  if (tags) lines.push(`  - ${t("compliance.tags", { tags })}`);
  lines.push(
    `  - ${t("compliance.fix", { text: mdText(findingFix(finding, language)) })}`,
  );
  return lines;
}

interface ControlBucket {
  id: string;
  title: string;
  findings: Vulnerability[];
  topSeverity: number;
}

/**
 * Group a scan's findings by the controls they touch, for one framework.
 * A finding can appear under several controls; that is intended, since a single
 * weakness is often relevant to more than one requirement.
 */
function bucketByControl(
  findings: Vulnerability[],
  framework: FrameworkKey,
): ControlBucket[] {
  const buckets = new Map<string, ControlBucket>();

  for (const finding of findings) {
    const controls: ControlRef[] = getControlsForFinding(finding);
    for (const control of controls) {
      if (control.framework !== framework) continue;
      let bucket = buckets.get(control.id);
      if (!bucket) {
        bucket = {
          id: control.id,
          title: control.title,
          findings: [],
          topSeverity: 0,
        };
        buckets.set(control.id, bucket);
      }
      bucket.findings.push(finding);
      bucket.topSeverity = Math.max(
        bucket.topSeverity,
        severityRank(finding.severity),
      );
    }
  }

  // Most-severe control first; ties fall back to the control id for stability.
  return [...buckets.values()].sort(
    (a, b) => b.topSeverity - a.topSeverity || a.id.localeCompare(b.id),
  );
}

function sortBySeverity(findings: Vulnerability[]): Vulnerability[] {
  return [...findings].sort(
    (a, b) => severityRank(b.severity) - severityRank(a.severity),
  );
}

function frameworkSection(
  findings: Vulnerability[],
  framework: FrameworkKey,
  name: string,
  language: ReportLanguage,
): string[] {
  const { t } = language;
  const buckets = bucketByControl(findings, framework);
  const lines: string[] = [
    `## ${name}`,
    "",
    t(`compliance.blurb.${framework}`),
    "",
    `_${t("compliance.note")}_`,
    "",
  ];

  if (buckets.length === 0) {
    lines.push(t("compliance.none", { name }), "", "---", "");
    return lines;
  }

  lines.push(t("compliance.touched", { count: buckets.length }), "");

  for (const bucket of buckets) {
    lines.push(`### ${bucket.id}: ${bucket.title}`, "");
    for (const finding of sortBySeverity(bucket.findings)) {
      lines.push(...findingLines(finding, language));
    }
    lines.push("");
  }

  lines.push("---", "");
  return lines;
}

export function generateComplianceReport(
  result: ScanResult,
  language: ReportLanguage = ENGLISH_REPORT,
): string {
  const { t, locale } = language;
  const findings = result.findings ?? [];
  const frameworkNames = FRAMEWORKS.map((f) => f.name).join(", ");

  const lines: string[] = [
    `# ${t("compliance.title", { url: mdText(result.url) })}`,
    "",
  ];

  // Disclaimer, at the very top, in its own section. This framing is mandatory:
  // the report is guidance, never a certification or a statement of compliance.
  lines.push(
    `## ${t("compliance.readFirst")}`,
    "",
    t("compliance.disclaimer", { app: APP_NAME }),
    "",
    t("compliance.outside", { app: APP_NAME }),
    "",
    t("compliance.assessor"),
    "",
    "---",
    "",
  );

  // Overview.
  const counts = severityCounts(findings);
  const mapped = findings.filter(
    (f) => getControlsForFinding(f).length > 0,
  ).length;
  const unmapped = findings.length - mapped;

  lines.push(
    `## ${t("compliance.overview")}`,
    "",
    `- ${t("compliance.target", { url: mdText(result.url) })}`,
    `- ${t("scanned", { date: formatReportDateTime(result.scannedAt, locale) })}`,
    `- ${t("countsTotal", { counts: t("counts", counts), total: findings.length })}`,
    `- ${t("compliance.mapped", { mapped, unmapped })}`,
    `- ${t("compliance.frameworks", { names: frameworkNames })}`,
    "",
    "---",
    "",
  );

  if (findings.length === 0) {
    lines.push(
      `## ${t("compliance.noFindings")}`,
      "",
      t("compliance.noFindingsBody"),
      "",
      "---",
      "",
      t("generatedBy", { app: APP_NAME, url: APP_URL }),
      "",
    );
    return lines.join("\n");
  }

  for (const framework of FRAMEWORKS) {
    lines.push(
      ...frameworkSection(findings, framework.key, framework.name, language),
    );
  }

  // Unmapped findings, so nothing is silently dropped and the report never
  // implies full coverage.
  const unmappedFindings = sortBySeverity(
    findings.filter((f) => getControlsForFinding(f).length === 0),
  );

  lines.push(`## ${t("compliance.unmapped")}`, "");
  if (unmappedFindings.length === 0) {
    lines.push(t("compliance.allMapped"), "");
  } else {
    lines.push(
      t("compliance.unmappedBody", { count: unmappedFindings.length }),
      "",
    );
    for (const finding of unmappedFindings) {
      lines.push(...findingLines(finding, language));
    }
    lines.push("");
  }

  lines.push(
    "---",
    "",
    `## ${t("compliance.how")}`,
    "",
    t("compliance.howBody"),
    "",
    `_${t("compliance.note")}_`,
    "",
    "---",
    "",
    t("generatedBy", { app: APP_NAME, url: APP_URL }),
    "",
  );

  return lines.join("\n");
}
