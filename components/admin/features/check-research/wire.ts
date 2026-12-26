/**
 * What the check research routes put on the wire, and the one place it is
 * turned into what the panel reads. The routes answer in the shapes of their
 * own rows (a gate's cases carry the detection and whether the check fired, a
 * source advisory is the key "osv:GHSA-..."), and the panel wants words and
 * booleans, so every reader goes through here and no component sees a raw
 * body.
 */
import { severityFromCvssScore } from "@/lib/scanner/cvss";
import { SEVERITIES } from "./format";
import type {
  AdvisoryPage,
  AdvisoryState,
  AdvisoryView,
  CheckDefinition,
  CheckView,
  ExportView,
  GateCase,
  GateResult,
  InstanceCheckProposal,
  InstanceCheckStatus,
  ResearchStatus,
  RunPage,
  RunView,
  Severity,
  VersionRange,
} from "./types";

/** A run still marked running after this long was killed with the server, not slow. */
export const STALE_RUN_MS = 6 * 60 * 60 * 1000;

export interface WireRun {
  id: number;
  trigger: RunView["trigger"];
  startedAt: string;
  finishedAt: string | null;
  status: RunView["status"];
  sources: RunView["sources"] | null;
  advisoriesSeen: number;
  draftsCreated: number;
  proposalsCreated: number;
  tokensUsed: number;
  error: string | null;
}

export interface WireStatus {
  provider: ResearchStatus["provider"];
  /** intervalHours is null while the schedule is off. */
  schedule: { intervalHours: number | null; nextRunAt: string | null };
  caps: { dailyTokenCap: number };
  tokensLast24h: number;
  checks: ResearchStatus["counts"];
  lastRun: WireRun | null;
}

export interface WireGate {
  passed?: boolean;
  refusals?: unknown;
  cases?: {
    name?: unknown;
    expected?: unknown;
    fired?: unknown;
  }[];
}

export interface WireCheck {
  id: number;
  checkId: string;
  status: InstanceCheckStatus;
  proposal: InstanceCheckProposal;
  targetCheckId: string | null;
  product: string;
  cveIds: string[];
  definition: CheckDefinition;
  gate: WireGate | null;
  gateCurrent: boolean;
  /** "osv:GHSA-xxxx" keys, the same ones the advisory list answers with. */
  sourceAdvisories: string[];
  model: string | null;
  promptVersion?: number | null;
  notice: string | null;
  aiReview: CheckView["aiReview"];
  supersededBy: string | null;
  supersededIn: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WireAdvisory {
  advisoryId: string;
  source: string;
  id: string;
  cveIds: string[];
  product: string | null;
  ranges: VersionRange[] | null;
  cvss: { score: number } | null;
  dbSeverity: string | null;
  kevDate: string | null;
  title: string | null;
  summary: string | null;
  references: string[];
  state: AdvisoryState;
  stateNote: string | null;
  coveredBy: string | null;
  fetchedAt: string;
}

export function toRun(raw: WireRun): RunView {
  return { ...raw, sources: raw.sources ?? {} };
}

export function toStatus(raw: WireStatus, now = Date.now()): ResearchStatus {
  const last = raw.lastRun ? toRun(raw.lastRun) : null;
  const hours = raw.schedule.intervalHours;
  return {
    provider: raw.provider,
    schedule: {
      enabled: hours !== null && hours > 0,
      intervalHours: hours ?? 0,
    },
    tokens: { used24h: raw.tokensLast24h, dailyCap: raw.caps.dailyTokenCap },
    counts: raw.checks,
    running:
      last?.status === "running" &&
      now - Date.parse(last.startedAt) < STALE_RUN_MS,
    lastRun: last,
  };
}

function toGate(raw: WireGate | null): GateResult | null {
  if (!raw) return null;
  const cases: GateCase[] = (raw.cases ?? []).flatMap((c) =>
    typeof c.name === "string"
      ? [
          {
            name: c.name,
            passed: c.fired === c.expected,
            expected: c.expected === true,
            detail: `${c.expected ? "Should fire" : "Should stay quiet"}, and it ${c.fired ? "fired" : "did not fire"}.`,
          },
        ]
      : [],
  );
  const refusals = Array.isArray(raw.refusals)
    ? raw.refusals.filter((r): r is string => typeof r === "string")
    : [];
  return { passed: raw.passed === true, refusals, cases };
}

export function toCheck(raw: WireCheck): CheckView {
  const { sourceAdvisories, gate, promptVersion, ...rest } = raw;
  return {
    ...rest,
    gate: toGate(gate),
    sourceKeys: sourceAdvisories,
    promptVersion: promptVersion ?? null,
    before: null,
  };
}

/**
 * An update or retire proposal changes an instance check on this server, and
 * that check is in the same list: its definition is the "before".
 */
export function withBefore(checks: CheckView[]): CheckView[] {
  const live = new Map(
    checks.filter((c) => c.proposal === "new").map((c) => [c.checkId, c]),
  );
  return checks.map((c) =>
    c.proposal === "update" || c.proposal === "retire"
      ? { ...c, before: live.get(c.targetCheckId ?? "")?.definition ?? null }
      : c,
  );
}

const rank = (s: Severity) => SEVERITIES.indexOf(s);

/** The severity code gives an advisory (advisory.ts advisorySeverity), for the list. */
function advisorySeverity(raw: WireAdvisory): Severity | null {
  const fromDb = SEVERITIES.find((s) => s === raw.dbSeverity) ?? null;
  const base = raw.cvss ? severityFromCvssScore(raw.cvss.score) : fromDb;
  if (raw.kevDate === null) return base;
  return base === null || rank(base) > rank("high") ? "high" : base;
}

export function toAdvisory(raw: WireAdvisory): AdvisoryView {
  return {
    source: raw.source,
    advisoryId: raw.advisoryId,
    id: raw.id,
    cveIds: raw.cveIds,
    product: raw.product,
    ranges: raw.ranges,
    severity: advisorySeverity(raw),
    kev: raw.kevDate !== null,
    state: raw.state,
    stateNote: raw.stateNote,
    coveredBy: raw.coveredBy,
    title: raw.title,
    summary: raw.summary,
    references: raw.references,
    fetchedAt: raw.fetchedAt,
  };
}

export function toAdvisoryPage(raw: {
  advisories: WireAdvisory[];
  page: number;
  limit: number;
  total: number;
}): AdvisoryPage {
  return {
    advisories: raw.advisories.map(toAdvisory),
    page: raw.page,
    pageSize: raw.limit,
    total: raw.total,
  };
}

export function toRunPage(raw: {
  runs: WireRun[];
  page: number;
  limit: number;
  total: number;
}): RunPage {
  return {
    runs: raw.runs.map(toRun),
    page: raw.page,
    hasMore: raw.page * raw.limit < raw.total,
  };
}

export function toExport(raw: { export: ExportView }): ExportView {
  const { packEntry, corpusFiles, pullRequest } = raw.export;
  return { packEntry, corpusFiles, pullRequest };
}
