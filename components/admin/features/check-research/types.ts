/**
 * What the Check Research routes (app/api/internal/admin/check-research/**)
 * answer, as the panel reads it. Client-safe: nothing here imports the server
 * side of lib/check-research.
 */
import type {
  AdvisoryState,
  InstanceCheckProposal,
  InstanceCheckStatus,
} from "@/lib/check-research/store";

export type {
  AdvisoryState,
  InstanceCheckProposal,
  InstanceCheckStatus,
} from "@/lib/check-research/store";

export type Severity = "critical" | "high" | "medium" | "low" | "info";

export interface VersionRange {
  introduced: string;
  fixed?: string;
  lastAffected?: string;
}

/** The stored definition (lib/check-research/definition.ts), fields the panel reads. */
export interface CheckDefinition {
  id: string;
  product: string;
  cves: string[];
  ghsa?: string;
  ranges: VersionRange[];
  severity: Severity;
  kev?: { dateAdded: string };
  cwe?: string;
  title: string;
  description: string;
  riskImpact: string;
  explanation: string;
  fixSteps: string[];
  references: string[];
}

export interface GateCase {
  name: string;
  passed: boolean;
  /** Whether the case was meant to fire; with `passed` it words the detail. */
  expected?: boolean;
  detail?: string | null;
}

/** The false-positive gate's verdict for the definition it last ran on. */
export interface GateResult {
  passed: boolean;
  refusals?: string[];
  cases?: GateCase[];
}

export interface CheckView {
  id: number;
  checkId: string;
  status: InstanceCheckStatus;
  proposal: InstanceCheckProposal;
  targetCheckId: string | null;
  product: string;
  cveIds: string[];
  definition: CheckDefinition;
  gate: GateResult | null;
  /** False when the definition changed after the gate ran, so Enable would be refused. */
  gateCurrent: boolean;
  /** "osv:GHSA-xxxx" keys; the advisory list answers to the same keys. */
  sourceKeys: string[];
  /** For an update proposal: the definition it would replace. */
  before: CheckDefinition | null;
  model: string | null;
  promptVersion: number | null;
  notice: string | null;
  /** What the AI review said about the definition as it is now. */
  aiReview: {
    decision: "turn_on" | "leave";
    reason: string;
    model: string | null;
  } | null;
  supersededBy: string | null;
  supersededIn: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RunSource {
  status: string;
  count: number;
  error?: string | null;
}

export interface RunView {
  id: number;
  trigger: "manual" | "schedule";
  status: "running" | "ok" | "partial" | "failed";
  startedAt: string;
  finishedAt: string | null;
  sources: Record<string, RunSource>;
  advisoriesSeen: number;
  draftsCreated: number;
  proposalsCreated: number;
  tokensUsed: number;
  error: string | null;
}

export interface ResearchStatus {
  provider: { configured: boolean; name: string | null };
  schedule: { enabled: boolean; intervalHours: number };
  tokens: { used24h: number; dailyCap: number };
  counts: Partial<Record<InstanceCheckStatus, number>>;
  running: boolean;
  lastRun: RunView | null;
}

export interface AdvisoryView {
  source: string;
  /** "osv:GHSA-xxxx": what Draft now posts and what a check's sources are keyed by. */
  advisoryId: string;
  /** The source's own id, which is what an admin reads. */
  id: string;
  cveIds: string[];
  product: string | null;
  ranges: VersionRange[] | null;
  severity: Severity | null;
  kev: boolean;
  state: AdvisoryState;
  stateNote: string | null;
  coveredBy: string | null;
  title: string | null;
  summary: string | null;
  references: string[];
  fetchedAt: string;
}

export interface AdvisoryPage {
  advisories: AdvisoryView[];
  page: number;
  pageSize: number;
  total: number;
}

export interface RunPage {
  runs: RunView[];
  page: number;
  hasMore: boolean;
}

export interface ExportView {
  packEntry: string;
  corpusFiles: { path: string; content: string }[];
  pullRequest: { title: string; body: string };
}

export interface EditFields {
  title: string;
  description: string;
  riskImpact: string;
  explanation: string;
  fixSteps: string[];
  severity: Severity;
  references: string[];
}

export type CheckAction = "approve" | "enable" | "disable" | "reject";
