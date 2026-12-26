import { createTranslator } from "next-intl";
import type { AdminStatusTone } from "@/components/admin/shared/status-pill";
import en from "@/lib/i18n/messages/en/adminContent.json";
import { escapeCsv } from "@/lib/ui/download";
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

/** The panel's translator, `adminContent.research`. */
export type ResearchT = (
  key: string,
  values?: Record<string, string | number>,
) => string;

/** What a caller outside React (the CSV export, the tests) reads. */
export const english = createTranslator({
  locale: "en",
  messages: { adminContent: en },
  namespace: "adminContent.research",
}) as unknown as ResearchT;

/** One interval as a sentence: "1.18.0 up to, not including, 1.20.1". */
export function rangeInWords(range: VersionRange, t = english): string {
  const { introduced, fixed, lastAffected } = range;
  if (introduced === "*") return t("range.unprovable");
  const fromStart = introduced === "0";
  if (fixed !== undefined) {
    return fromStart
      ? t("range.before", { fixed })
      : t("range.upTo", { introduced, fixed });
  }
  if (lastAffected !== undefined) {
    return fromStart
      ? t("range.andBefore", { lastAffected })
      : t("range.through", { introduced, lastAffected });
  }
  return fromStart ? t("range.all") : t("range.later", { introduced });
}

export function rangesInWords(
  ranges: readonly VersionRange[] | null | undefined,
  t = english,
): string {
  if (!ranges || ranges.length === 0) return t("range.none");
  return ranges.map((range) => rangeInWords(range, t)).join("; ");
}

export const SEVERITY_TONE: Record<Severity, AdminStatusTone> = {
  critical: "crit",
  high: "crit",
  medium: "warn",
  low: "info",
  info: "neutral",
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
  t = english,
): GateSummary {
  if (!gate) {
    return { tone: "neutral", label: t("gate.notRun"), lines: [] };
  }
  if (!gate.passed) {
    const lines = gate.refusals ?? [];
    return {
      tone: "crit",
      label:
        lines.length > 0
          ? t("gate.refusedCount", { count: lines.length })
          : t("gate.refused"),
      lines,
    };
  }
  if (!current) {
    return {
      tone: "warn",
      label: t("gate.edited"),
      lines: [t("gate.staleLine")],
    };
  }
  const cases = gate.cases ?? [];
  return {
    tone: "ok",
    label:
      cases.length > 0
        ? t("gate.passedCount", { count: cases.length })
        : t("gate.passed"),
    lines: [],
  };
}

export const SOURCE_LABELS: Record<string, string> = {
  nvd: "NVD",
  kev: "CISA KEV",
};

export function sourceLabel(key: string, t = english): string {
  if (key === "osv") return t("sourceOsv");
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
export function advisoryStateWords(
  advisory: AdvisoryView,
  t = english,
): {
  tone: AdminStatusTone;
  label: string;
} {
  const note = advisory.stateNote?.trim();
  switch (advisory.state) {
    case "covered":
      return {
        tone: "neutral",
        label: advisory.coveredBy
          ? t("advisoryState.coveredBy", { check: advisory.coveredBy })
          : t("advisoryState.covered"),
      };
    case "unprovable":
      return { tone: "neutral", label: t("advisoryState.unprovable") };
    case "below-threshold":
      return { tone: "neutral", label: t("advisoryState.belowThreshold") };
    case "drafted":
      return { tone: "ok", label: t("advisoryState.drafted") };
    case "draft-ready":
      return { tone: "info", label: t("advisoryState.draftReady") };
    case "skipped":
      return {
        tone: "neutral",
        label: note
          ? t("advisoryState.skippedNote", { note })
          : t("advisoryState.skipped"),
      };
    case "failed":
      return {
        tone: "crit",
        label: note
          ? t("advisoryState.failedNote", { note })
          : t("advisoryState.failed"),
      };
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
export function supersededText(check: CheckView, t = english): string {
  const cves = check.cveIds.join(", ");
  const { supersededBy: by, supersededIn: version } = check;
  if (version) {
    return by
      ? t("superseded.versioned", { version, by, cves })
      : t("superseded.versionedUnnamed", { version, cves });
  }
  return by
    ? t("superseded.release", { by, cves })
    : t("superseded.releaseUnnamed", { cves });
}

export interface FieldChange {
  label: string;
  before: string;
  after: string;
}

const FIELDS: (keyof CheckDefinition)[] = [
  "title",
  "severity",
  "ranges",
  "kev",
  "description",
  "riskImpact",
  "explanation",
  "fixSteps",
  "references",
];

function printed(
  key: keyof CheckDefinition,
  d: CheckDefinition,
  t: ResearchT,
): string {
  switch (key) {
    case "ranges":
      return rangesInWords(d.ranges, t);
    case "kev":
      return d.kev ? t("listed", { date: d.kev.dateAdded }) : t("notListed");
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
  t = english,
): FieldChange[] {
  return FIELDS.flatMap((key) => {
    const b = printed(key, before, t);
    const a = printed(key, after, t);
    return a === b ? [] : [{ label: t(`field.${key}`), before: b, after: a }];
  });
}

/** The advisory list as a spreadsheet, one row each. English: it is a data file. */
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
