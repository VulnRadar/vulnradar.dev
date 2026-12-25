import { vi } from "vitest";
import type {
  AdvisoryView,
  CheckDefinition,
  CheckView,
  GateResult,
  ResearchStatus,
  RunView,
} from "@/components/admin/features/check-research/types";
import type {
  WireAdvisory,
  WireCheck,
  WireGate,
  WireRun,
  WireStatus,
} from "@/components/admin/features/check-research/wire";

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

export function definition(
  over: Partial<CheckDefinition> = {},
): CheckDefinition {
  return {
    id: "instance-nginx-cve-2021-23017",
    product: "nginx",
    cves: ["CVE-2021-23017"],
    ranges: [{ introduced: "1.18.0", fixed: "1.20.1" }],
    severity: "high",
    title: "nginx resolver off-by-one write",
    description: "The nginx resolver can write one byte past a buffer.",
    riskImpact: "A crafted DNS answer can crash a worker.",
    explanation: "Versions before 1.20.1 read the answer without a bound.",
    fixSteps: ["Upgrade nginx to 1.20.1 or later."],
    references: ["https://nginx.org/en/security_advisories.html"],
    ...over,
  };
}

export function check(over: Partial<CheckView> = {}): CheckView {
  const def = over.definition ?? definition();
  return {
    id: 1,
    checkId: def.id,
    status: "draft",
    proposal: "new",
    targetCheckId: null,
    product: def.product,
    cveIds: def.cves,
    definition: def,
    gate: {
      passed: true,
      cases: [
        { name: "1.19.0 fires", passed: true },
        { name: "1.20.1 stays quiet", passed: true },
      ],
    },
    gateCurrent: true,
    sourceKeys: ["nvd:CVE-2021-23017"],
    before: null,
    model: "test-model",
    promptVersion: null,
    notice: null,
    aiReview: null,
    supersededBy: null,
    supersededIn: null,
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    ...over,
  };
}

export function status(over: Partial<ResearchStatus> = {}): ResearchStatus {
  return {
    provider: { configured: true, name: "openai-compatible" },
    schedule: { enabled: false, intervalHours: 0 },
    tokens: { used24h: 1200, dailyCap: 200000 },
    counts: {},
    running: false,
    lastRun: null,
    ...over,
  };
}

export function advisory(over: Partial<AdvisoryView> = {}): AdvisoryView {
  return {
    source: "nvd",
    advisoryId: "nvd:CVE-2021-23017",
    id: "CVE-2021-23017",
    cveIds: ["CVE-2021-23017"],
    product: "nginx",
    ranges: [{ introduced: "1.18.0", fixed: "1.20.1" }],
    severity: "high",
    kev: false,
    state: "draft-ready",
    stateNote: null,
    coveredBy: null,
    title: "Resolver issue",
    summary: null,
    references: [],
    fetchedAt: "2026-12-01T09:00:00Z",
    ...over,
  };
}

const wireGate = (gate: GateResult | null): WireGate | null =>
  gate && {
    passed: gate.passed,
    refusals: gate.refusals ?? [],
    cases: (gate.cases ?? []).map((c) => ({
      name: c.name,
      detection: { name: "nginx" },
      expected: true,
      fired: c.passed,
    })),
  };

/** A check as the route answers it: a row's own fields, never the panel's. */
export const wireCheck = (c: CheckView): WireCheck => ({
  id: c.id,
  checkId: c.checkId,
  status: c.status,
  proposal: c.proposal,
  targetCheckId: c.targetCheckId,
  product: c.product,
  cveIds: c.cveIds,
  definition: c.definition,
  gate: wireGate(c.gate),
  gateCurrent: c.gateCurrent,
  sourceAdvisories: c.sourceKeys,
  model: c.model,
  ...(c.promptVersion === null ? {} : { promptVersion: c.promptVersion }),
  notice: c.notice,
  aiReview: c.aiReview,
  supersededBy: c.supersededBy,
  supersededIn: c.supersededIn,
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
});

export const wireRun = (r: RunView): WireRun => ({ ...r });

export const wireStatus = (s: ResearchStatus): WireStatus => ({
  provider: s.provider,
  schedule: {
    intervalHours: s.schedule.enabled ? s.schedule.intervalHours : null,
    nextRunAt: null,
  },
  caps: { dailyTokenCap: s.tokens.dailyCap },
  tokensLast24h: s.tokens.used24h,
  checks: s.counts,
  lastRun: s.running
    ? {
        ...wireRun(s.lastRun ?? runningRun),
        status: "running",
        startedAt: new Date().toISOString(),
        finishedAt: null,
      }
    : s.lastRun && wireRun(s.lastRun),
});

const runningRun: RunView = {
  id: 1,
  trigger: "manual",
  status: "running",
  startedAt: "2026-12-02T08:00:00Z",
  finishedAt: null,
  sources: {},
  advisoriesSeen: 0,
  draftsCreated: 0,
  proposalsCreated: 0,
  tokensUsed: 0,
  error: null,
};

export const wireAdvisory = (a: AdvisoryView): WireAdvisory => ({
  advisoryId: a.advisoryId,
  source: a.source,
  id: a.id,
  cveIds: a.cveIds,
  product: a.product,
  ranges: a.ranges,
  cvss: null,
  dbSeverity: a.severity,
  kevDate: a.kev ? "2021-12-01" : null,
  title: a.title,
  summary: a.summary,
  references: a.references,
  state: a.state,
  stateNote: a.stateNote,
  coveredBy: a.coveredBy,
  fetchedAt: a.fetchedAt,
});

export interface World {
  status: ResearchStatus;
  checks: CheckView[];
  advisories: AdvisoryView[];
  runs: RunView[];
  /** Overrides keyed by "METHOD path-suffix". */
  replies: Record<string, () => Response>;
}

export function makeWorld(over: Partial<World> = {}): World {
  return {
    status: status(),
    checks: [],
    advisories: [],
    runs: [],
    replies: {},
    ...over,
  };
}

/** A fetch that answers the check research routes from `world`. */
export function stubResearchFetch(world: World) {
  const calls: { method: string; url: string; body: unknown }[] = [];
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    for (const [key, reply] of Object.entries(world.replies)) {
      const [m, suffix] = key.split(" ");
      if (m === method && url.includes(suffix)) return reply();
    }
    const path = url.split("?")[0];
    if (path.endsWith("/check-research")) {
      return method === "POST"
        ? json({ started: true }, 202)
        : json(wireStatus(world.status));
    }
    const query = new URL(url, "http://localhost").searchParams;
    if (path.endsWith("/check-research/checks")) {
      const limit = Number(query.get("limit") ?? 20);
      const page = Number(query.get("page") ?? 1);
      return json({
        checks: world.checks
          .slice((page - 1) * limit, page * limit)
          .map(wireCheck),
        page,
        limit,
        total: world.checks.length,
      });
    }
    if (path.endsWith("/check-research/advisories")) {
      const q = query.get("q");
      const rows = world.advisories.filter(
        (a) => !q || a.advisoryId.includes(q) || a.id.includes(q),
      );
      return json({
        advisories: rows.map(wireAdvisory),
        page: 1,
        limit: 25,
        total: rows.length,
      });
    }
    if (path.endsWith("/check-research/runs")) {
      return json({
        runs: world.runs.map(wireRun),
        page: 1,
        limit: 20,
        total: world.runs.length,
      });
    }
    return json({ ok: true });
  });
  vi.stubGlobal("fetch", mock);
  return { mock, calls };
}
