import { vi } from "vitest";
import type {
  AdvisoryPage,
  AdvisoryView,
  CheckDefinition,
  CheckView,
  ResearchStatus,
  RunPage,
} from "@/components/admin/features/check-research/types";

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
    sources: [
      {
        source: "nvd",
        advisoryId: "CVE-2021-23017",
        cveIds: ["CVE-2021-23017"],
        title: "Resolver issue",
        summary: "A plain summary.",
        references: ["https://nvd.nist.gov/vuln/detail/CVE-2021-23017"],
      },
    ],
    before: null,
    model: "test-model",
    promptVersion: 1,
    notice: null,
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
    advisoryId: "CVE-2021-23017",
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
    fetchedAt: "2026-12-01T09:00:00Z",
    ...over,
  };
}

export interface World {
  status: ResearchStatus;
  checks: CheckView[];
  advisories: AdvisoryView[];
  runs: RunPage["runs"];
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
      return method === "POST" ? json({ started: true }) : json(world.status);
    }
    if (path.endsWith("/check-research/checks")) {
      return json({ checks: world.checks });
    }
    if (path.endsWith("/check-research/advisories")) {
      const page: AdvisoryPage = {
        advisories: world.advisories,
        products: ["nginx"],
        page: 1,
        pageSize: 25,
        total: world.advisories.length,
      };
      return json(page);
    }
    if (path.endsWith("/check-research/runs")) {
      return json({ runs: world.runs, page: 1, hasMore: false });
    }
    return json({ ok: true });
  });
  vi.stubGlobal("fetch", mock);
  return { mock, calls };
}
