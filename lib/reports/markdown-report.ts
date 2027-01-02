import type { ScanResult, Vulnerability } from "@/lib/scanner/types";
import { severityCounts } from "./severity-counts";
import { mdText, mdInlineCode, mdFenced } from "./md-escape";
import { formatReportDateTime } from "./format-instant";
import { ENGLISH_REPORT, type ReportLanguage } from "./language";
import { APP_NAME, APP_URL, SEVERITY_ORDER } from "@/lib/config/constants";
import { getSafetyRating } from "@/lib/scanner/safety-rating";
import {
  toDisplayExcerpts,
  formatExcerptLine,
} from "@/lib/scanner/evidence-excerpts";
import { confidenceLabel } from "@/lib/scanner/confidence";

/**
 * Markdown export.
 *
 * A human-readable report for pasting into a PR description, an issue, a
 * wiki, or a chat message: anywhere a rendered .md reads better than the
 * JSON/SARIF machine formats.
 *
 * Mirrors pdf-report.ts's shape: a single pure `generateMarkdownReport(result)`
 * function with no I/O, called client-side from the export menu exactly like
 * the existing JSON/CSV/PDF/SARIF exports (see scan-actions-menu.tsx). There
 * is no dedicated API route for any of those, so Markdown doesn't get one
 * either.
 */

function findingSection(
  finding: Vulnerability,
  { t, check, category, locale }: ReportLanguage,
): string[] {
  // Finding fields can echo attacker-controlled response snippets from a
  // scanned target; neutralize HTML/Markdown-active chars so the exported .md
  // can't inject HTML in a third-party viewer (defense-in-depth, see
  // lib/reports/md-escape.ts).
  const lines: string[] = [
    `### ${mdText(check(finding.title))} [${t(`severity.${finding.severity}`).toLocaleUpperCase(locale)}]`,
    "",
  ];

  if (finding.category) {
    lines.push(
      t("category", { category: mdText(category(finding.category)) }),
      "",
    );
  }

  if (typeof finding.confidence === "number") {
    lines.push(
      t("confidence", {
        score: String(finding.confidence),
        label: t(`confidenceLabel.${confidenceLabel(finding.confidence)}`),
      }),
      "",
    );
  }

  if (finding.description) {
    lines.push(mdText(check(finding.description)), "");
  }

  if (finding.evidence) {
    if (finding.evidence.includes("\n")) {
      lines.push(
        t("evidence"),
        "",
        "```",
        mdFenced(finding.evidence),
        "```",
        "",
      );
    } else {
      lines.push(`${t("evidence")} \`${mdInlineCode(finding.evidence)}\``, "");
    }
  }

  // Verbatim proof: the exact header/script/markup the check matched, which
  // is what makes the finding checkable without re-running the scan by hand.
  // Inside a fence rather than as prose: these are third-party response
  // fragments, and a fenced block is inert in a viewer that renders HTML.
  const excerpts = toDisplayExcerpts(finding.evidenceExcerpts);
  if (excerpts.length > 0) {
    lines.push(t("proof"), "", "```");
    for (const ex of excerpts) lines.push(mdFenced(formatExcerptLine(ex)));
    lines.push("```", "");
  }

  if (finding.riskImpact) {
    lines.push(t("riskImpact", { text: mdText(finding.riskImpact) }), "");
  }

  // The owner's own triage. attachOwnerFindingState has always run on the export
  // route and no generator read it, so a finding the user closed as
  // "accepted risk" exported looking identical to an untouched one.
  if (finding.suppressed) {
    lines.push(t("falsePositive"), "");
  } else if (finding.remediation) {
    const { status, assignee, dueAt, note } = finding.remediation;
    const detail = [
      assignee ? t("assigned", { name: mdText(assignee) }) : null,
      dueAt ? t("due", { date: mdText(dueAt) }) : null,
    ].filter(Boolean);
    lines.push(
      t("status", { status: t(`remediation.${status}`) }) +
        (detail.length > 0 ? ` (${detail.join(", ")})` : ""),
      "",
    );
    if (note) lines.push(t("note", { text: mdText(note) }), "");
  }

  if (finding.aiVerdict) {
    const verdict = mdText(finding.aiVerdict);
    lines.push(
      finding.aiConfidence === undefined
        ? t("aiVerdict", { verdict })
        : t("aiVerdictScored", {
            verdict,
            score: String(finding.aiConfidence),
          }),
      "",
    );
    if (finding.aiReason) lines.push(mdText(finding.aiReason), "");
  }

  if (finding.fixSteps && finding.fixSteps.length > 0) {
    lines.push(t("fix"), "");
    finding.fixSteps.forEach((step, i) =>
      lines.push(`${i + 1}. ${mdText(step)}`),
    );
    lines.push("");
  }

  return lines;
}

export function generateMarkdownReport(
  result: ScanResult,
  language: ReportLanguage = ENGLISH_REPORT,
): string {
  const { t, locale } = language;
  const findings = result.findings ?? [];
  const lines: string[] = [`# ${t("title", { url: mdText(result.url) })}`, ""];

  lines.push(
    t("scanned", { date: formatReportDateTime(result.scannedAt, locale) }),
  );

  if (result.dangerScore !== undefined) {
    lines.push(t("riskScore", { score: result.dangerScore }));
  }

  const rating = result.limited?.verdict ?? getSafetyRating(findings);
  lines.push(t("safetyRating", { rating: t(`safety.${rating}`) }));
  if (result.siteGrade) lines.push(t("siteGrade", { grade: result.siteGrade }));

  const counts = severityCounts(findings);
  lines.push(t("counts", counts), "");
  if (result.limited) lines.push(t("limited"), "");
  lines.push("---", "");

  if (findings.length === 0 && !result.limited) {
    lines.push(t("noFindings"), "");
  } else {
    for (const severity of SEVERITY_ORDER) {
      const group = findings.filter((f) => f.severity === severity);
      if (group.length === 0) continue;
      lines.push(`## ${t(`severity.${severity}`)} (${group.length})`, "");
      for (const finding of group) {
        lines.push(...findingSection(finding, language));
      }
    }
  }

  lines.push("---", "", t("generatedBy", { app: APP_NAME, url: APP_URL }), "");

  return lines.join("\n");
}
