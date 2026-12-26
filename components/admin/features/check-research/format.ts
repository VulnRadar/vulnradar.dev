import type { AdminStatusTone } from "@/components/admin/shared/status-pill";
import { escapeCsv } from "@/lib/ui/download";
import { pluralize } from "@/lib/ui/plural";
import type {
  AdvisoryView,
  CheckDefinition,
  CheckView,
  GateResult,
  InstanceCheckStatus,
  RunView,
  Severity,
  VersionRange,
} from "./types";

/** One interval as a sentence: "1.18.0 up to, not including, 1.20.1". */
export function rangeInWords(range: VersionRange): string {
  const { introduced, fixed, lastAffected } = range;
  if (introduced === "*") return "Not provable from a version alone";
  const fromStart = introduced === "0";
  if (fixed !== undefined) {
    return fromStart
      ? `every version before ${fixed}`
      : `${introduced} up to, not including, ${fixed}`;
  }
  if (lastAffected !== undefined) {
    return fromStart
      ? `${lastAffected} and every version before it`
      : `${introduced} through ${lastAffected}`;
  }
  return fromStart ? "every version" : `${introduced} and later`;
}

export function rangesInWords(
  ranges: readonly VersionRange[] | null | undefined,
): string {
  if (!ranges || ranges.length === 0) return "No range recorded";
  return ranges.map(rangeInWords).join("; ");
}

export const SEVERITY_TONE: Record<Severity, AdminStatusTone> = {
  critical: "crit",
  high: "crit",
  medium: "warn",
  low: "info",
  info: "neutral",
};

export const SEVERITY_WORD: Record<Severity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
  info: "Info",
};

export const SEVERITIES: readonly Severity[] = [
  "critical",
  "high",
  "medium",
  "low",
  "info",
];

export interface GateSummary {
  tone: AdminStatusTone;
  label: string;
  /** The refusals, or why the verdict is stale. */
  lines: string[];
}

/** What the gate said, in the words the row and the confirm dialog both use. */
export function gateSummary(
  gate: GateResult | null,
  current: boolean,
): GateSummary {
  if (!gate) {
    return { tone: "neutral", label: "Gate not run", lines: [] };
  }
  if (!gate.passed) {
    const lines = gate.refusals ?? [];
    return {
      tone: "crit",
      label:
        lines.length > 0
          ? `Gate refused: ${pluralize(lines.length, "reason")}`
          : "Gate refused",
      lines,
    };
  }
  if (!current) {
    return {
      tone: "warn",
      label: "Edited since the gate ran",
      lines: ["The gate has to pass again for this version before it can run."],
    };
  }
  const cases = gate.cases ?? [];
  return {
    tone: "ok",
    label:
      cases.length > 0
        ? `Gate passed: ${pluralize(cases.length, "case")}`
        : "Gate passed",
    lines: [],
  };
}

export const SOURCE_LABELS: Record<string, string> = {
  osv: "OSV (incl. GitHub advisories)",
  nvd: "NVD",
  kev: "CISA KEV",
};

export function sourceLabel(key: string): string {
  return SOURCE_LABELS[key] ?? key;
}

export function sourceStatusTone(status: string): AdminStatusTone {
  if (status === "ok") return "ok";
  if (status === "failed" || status === "error") return "crit";
  if (status === "skipped") return "neutral";
  return "warn";
}

export function runStatusTone(status: RunView["status"]): AdminStatusTone {
  if (status === "ok") return "ok";
  if (status === "failed") return "crit";
  if (status === "partial") return "warn";
  return "info";
}

export const RUN_STATUS_WORD: Record<RunView["status"], string> = {
  running: "Running",
  ok: "Finished",
  partial: "Finished with errors",
  failed: "Failed",
};

/** The note lib/check-research/run.ts leaves when a run stopped at its limit. */
const MORE_TO_READ =
  /^(\d+) advisories over the per-run limit of \d+ were not stored$/;

/**
 * How many advisories the run left for the next one, when that is the only
 * thing that kept it from finishing clean. Null when something really failed.
 */
export function advisoriesLeft(run: RunView): number | null {
  const left = run.status === "partial" && run.error?.match(MORE_TO_READ);
  if (!left) return null;
  const sourcesOk = Object.values(run.sources).every((s) => s.status === "ok");
  return sourcesOk ? Number(left[1]) : null;
}

/** What happened to an advisory, in words, with the note that explains it. */
export function advisoryStateWords(advisory: AdvisoryView): {
  tone: AdminStatusTone;
  label: string;
} {
  const note = advisory.stateNote?.trim();
  switch (advisory.state) {
    case "covered":
      return {
        tone: "neutral",
        label: advisory.coveredBy
          ? `Covered by ${advisory.coveredBy}`
          : "Covered by a built-in check",
      };
    case "unprovable":
      return { tone: "neutral", label: "Range not provable" };
    case "below-threshold":
      return { tone: "neutral", label: "Below high" };
    case "drafted":
      return { tone: "ok", label: "Drafted" };
    case "draft-ready":
      return { tone: "info", label: "Draft-ready" };
    case "skipped":
      return { tone: "neutral", label: note ? `Skipped: ${note}` : "Skipped" };
    case "failed":
      return { tone: "crit", label: note ? `Failed: ${note}` : "Failed" };
  }
}

export const MODEL_SKIP_PREFIX = "The model skipped it: ";

/**
 * Draft now makes sense where the route accepts it. "drafted" is included: a
 * rejected or deleted draft leaves its advisory in that state, and drafting
 * again is the only way back.
 */
export function canDraftNow(advisory: AdvisoryView): boolean {
  return (
    advisory.state === "draft-ready" ||
    advisory.state === "below-threshold" ||
    advisory.state === "failed" ||
    advisory.state === "drafted" ||
    // The route drafts a skip the model chose, and refuses one the code made.
    (advisory.state === "skipped" &&
      advisory.stateNote?.startsWith(MODEL_SKIP_PREFIX) === true)
  );
}

export const STATUS_WORD: Record<InstanceCheckStatus, string> = {
  draft: "Draft",
  approved: "Approved",
  enabled: "Enabled",
  disabled: "Disabled",
  superseded: "Superseded",
  needs_review: "Needs review",
  rejected: "Rejected",
};

export const STATUS_TONE: Record<InstanceCheckStatus, AdminStatusTone> = {
  draft: "info",
  approved: "info",
  enabled: "ok",
  disabled: "neutral",
  superseded: "warn",
  needs_review: "warn",
  rejected: "neutral",
};

/** The notice an instance check carries: why it is off or waiting. */
export function supersededText(check: CheckView): string {
  const cves = check.cveIds.join(", ");
  const by = check.supersededBy ?? "a built-in check";
  const where = check.supersededIn
    ? `VulnRadar ${check.supersededIn} ships ${by}`
    : `This release ships ${by}`;
  return `${where} for ${cves}; this copy is off so scans do not report it twice.`;
}

export interface FieldChange {
  label: string;
  before: string;
  after: string;
}

const FIELDS: { key: keyof CheckDefinition; label: string }[] = [
  { key: "title", label: "Title" },
  { key: "severity", label: "Severity" },
  { key: "ranges", label: "Affected versions" },
  { key: "kev", label: "Known exploited" },
  { key: "description", label: "Description" },
  { key: "riskImpact", label: "Risk" },
  { key: "explanation", label: "Explanation" },
  { key: "fixSteps", label: "Fix steps" },
  { key: "references", label: "References" },
];

function printed(key: keyof CheckDefinition, d: CheckDefinition): string {
  switch (key) {
    case "ranges":
      return rangesInWords(d.ranges);
    case "kev":
      return d.kev ? `Listed ${d.kev.dateAdded}` : "Not listed";
    case "fixSteps":
      return d.fixSteps.join("\n");
    case "references":
      return d.references.join("\n");
    default:
      return String(d[key] ?? "");
  }
}

/** The fields an update proposal changes, each with the text before and after. */
export function changedFields(
  before: CheckDefinition,
  after: CheckDefinition,
): FieldChange[] {
  return FIELDS.flatMap(({ key, label }) => {
    const b = printed(key, before);
    const a = printed(key, after);
    return a === b ? [] : [{ label, before: b, after: a }];
  });
}

/** The advisory list as a spreadsheet, one row each. */
export function advisoriesCsv(advisories: readonly AdvisoryView[]): string {
  const rows = advisories.map((a) => [
    a.id,
    a.cveIds.join(" "),
    a.product ?? "",
    rangesInWords(a.ranges),
    a.severity ?? "",
    a.kev ? "yes" : "no",
    advisoryStateWords(a).label,
    a.source.toUpperCase(),
    a.title ?? "",
  ]);
  return [
    [
      "Advisory",
      "CVEs",
      "Product",
      "Affected versions",
      "Severity",
      "Known exploited",
      "State",
      "Source",
      "Title",
    ],
    ...rows,
  ]
    .map((row) => row.map(escapeCsv).join(","))
    .join("\r\n");
}
