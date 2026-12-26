import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Advisory } from "@/lib/check-research/advisory";
import type { VersionPackCheck } from "@/lib/scanner/packs/types";
import { nginxCheck } from "../scanner/_version-check-sample";
import { baseAdvisory, goodAnswer } from "./injection-cases";

/** The database as the run sees it. */
const db = {
  locked: true,
  used: 0,
  instanceRows: [] as Record<string, unknown>[],
  storedStates: [] as Record<string, unknown>[],
  advisoryRow: null as Record<string, unknown> | null,
  unreadable: [] as Record<string, unknown>[],
  releases: [] as (boolean | undefined)[],
};

async function query(sql: string, params: unknown[] = []) {
  if (sql.includes("SUM(tokens_used)"))
    return { rows: [{ used: String(db.used) }] };
  if (sql.includes("tokens_used = tokens_used +")) {
    db.used += params[1] as number;
    return { rows: [], rowCount: 1 };
  }
  if (sql.includes("max(started_at)")) return { rows: [{ since: null }] };
  if (sql.includes("FROM instance_checks")) return { rows: db.instanceRows };
  if (sql.includes("SELECT source, advisory_id, state,"))
    return { rows: db.storedStates };
  if (sql.includes("WHERE state = 'unprovable'"))
    return { rows: db.unreadable };
  if (sql.includes("FROM check_research_advisories"))
    return { rows: db.advisoryRow ? [db.advisoryRow] : [] };
  return { rows: [], rowCount: 1 };
}

vi.mock("@/lib/database/db", () => ({
  default: {
    query: (sql: string, params?: unknown[]) => query(sql, params),
    connect: async () => ({
      query: async () => ({ rows: [{ locked: db.locked }] }),
      release: (destroy?: boolean) => db.releases.push(destroy),
    }),
  },
}));

const startRun = vi.fn();
const finishRun = vi.fn();
const upsertAdvisory = vi.fn();
const insertDraft = vi.fn();
const saveGate = vi.fn();
vi.mock("@/lib/check-research/store", () => ({
  startRun: (...a: unknown[]) => startRun(...a),
  finishRun: (...a: unknown[]) => finishRun(...a),
  upsertAdvisory: (...a: unknown[]) => upsertAdvisory(...a),
  insertDraft: (...a: unknown[]) => insertDraft(...a),
  saveGate: (...a: unknown[]) => saveGate(...a),
}));

const { carriedState, draftAdvisoryNow, MODEL_SKIP_PREFIX, runResearch } =
  await import("@/lib/check-research/run");
const { matchAdvisory } = await import("@/lib/check-research/match");
const { buildCveIndex } = await import("@/lib/scanner/builtin-cve-index");
const { draftFacts } = await import("@/lib/check-research/draft");
const { buildDraftPrompt, DRAFT_MAX_TOKENS, DRAFT_SYSTEM_PROMPT } =
  await import("@/lib/check-research/prompt");
const { CALL_FRAMING_TOKENS, maxInputTokens } =
  await import("@/lib/ai/token-ceiling");

const endpoint = {
  baseUrl: "https://ai.example.test/v1",
  apiKey: "",
  model: "m",
};
const index = buildCveIndex({
  defs: [],
  advisories: {},
  advisoryCheckId: "page-outdated-vulnerable-library",
  versionChecks: [],
});
const products = [
  {
    key: "nginx",
    name: "nginx",
    kind: "inventory" as const,
    versionFrom: ["Server header"],
  },
];
const caps = { dailyTokenCap: 1_000_000, maxAdvisories: 300, maxDrafts: 10 };

const advisories = [
  baseAdvisory(),
  baseAdvisory({
    id: "GHSA-2222-3333-4444",
    cveIds: ["CVE-2022-41741"],
    cvss: { version: "3.1", vector: "CVSS:3.1/AV:N", score: 7.8 },
  }),
];

function chatCall(tokensUsed = 500) {
  return vi.fn(async () => ({
    ok: true as const,
    text: JSON.stringify(goodAnswer()),
    tokensUsed,
  }));
}

function deps(over: Record<string, unknown> = {}) {
  return {
    endpoint: () => endpoint,
    products: () => products,
    index: () => index,
    builtins: () => [],
    collect: async () => ({
      advisories: [...advisories],
      sources: {
        "CISA KEV": { status: "ok" as const, count: 0 },
        NVD: { status: "ok" as const, count: 0 },
        OSV: { status: "ok" as const, count: 2 },
      },
    }),
    call: chatCall(),
    ...over,
  };
}

const run = (d = deps(), c = caps) =>
  runResearch({ trigger: "manual", actorId: 3, caps: c }, d as never);

beforeEach(() => {
  Object.assign(db, {
    locked: true,
    used: 0,
    instanceRows: [],
    storedStates: [],
    advisoryRow: null,
    unreadable: [],
    releases: [],
  });
  startRun.mockReset().mockResolvedValue(7);
  finishRun.mockReset().mockResolvedValue(undefined);
  upsertAdvisory.mockReset().mockResolvedValue(undefined);
  insertDraft.mockReset().mockImplementation(async (input) => ({
    id: 20 + insertDraft.mock.calls.length,
    check_id: (input as { definition: VersionPackCheck }).definition.id,
  }));
  saveGate.mockReset().mockResolvedValue(null);
});

describe("runResearch", () => {
  it("looks again at stored advisories it once could not read, and drafts what it can now", async () => {
    const published = [
      { introduced: "1.25.0-beta1", lastAffected: "1.25.0-beta1" },
      { introduced: "1.0.0", fixed: "1.24.1" },
    ];
    const stored = {
      source: "nvd",
      ghsa_ids: [],
      product: "nginx",
      cvss: { version: "3.1", vector: "CVSS:3.1/AV:N", score: 8.1 },
      db_severity: null,
      kev_date: null,
      cwe: [],
      published: "2024-05-01 00:00:00+00",
      modified: "2024-05-02 00:00:00+00",
      title: "nginx flaw",
      summary: "A flaw in nginx.",
      reference_urls: [],
      state: "unprovable",
      state_note: "A range bound",
    };
    db.unreadable = [
      {
        ...stored,
        advisory_id: "CVE-2024-1111",
        cve_ids: ["CVE-2024-1111"],
        ranges: published,
      },
      // Still nothing to read: it is not stored again.
      {
        ...stored,
        advisory_id: "CVE-2024-2222",
        cve_ids: ["CVE-2024-2222"],
        ranges: [{ introduced: "*" }],
      },
    ];
    const none = { advisories: [], sources: {} };
    const result = await run(deps({ collect: async () => none }));
    expect(result).toMatchObject({ advisoriesSeen: 0, draftsCreated: 1 });
    const draft = insertDraft.mock.calls[0][0];
    expect(draft.definition.ranges).toEqual([published[1]]);
    expect(draft.notice).toMatch(/left out/);
    expect(upsertAdvisory.mock.calls.map((c) => c[0].advisoryId)).toEqual([
      "CVE-2024-1111",
      "CVE-2024-1111",
    ]);
    expect(upsertAdvisory.mock.calls.at(-1)![0]).toMatchObject({
      state: "drafted",
      ranges: published,
    });
  });

  it("refuses a second run while one holds the lock", async () => {
    db.locked = false;
    expect(await run()).toEqual({ ok: false, reason: "already running" });
    expect(startRun).not.toHaveBeenCalled();
  });

  it("stores the advisories, drafts each one, and closes the run row", async () => {
    const d = deps();
    const result = await run(d);
    expect(result).toMatchObject({
      ok: true,
      runId: 7,
      status: "ok",
      advisoriesSeen: 2,
      draftsCreated: 2,
      tokensUsed: 1000,
    });
    expect(d.call).toHaveBeenCalledTimes(2);
    expect(insertDraft.mock.calls.map((c) => c[0].definition.id)).toEqual([
      "instance-nginx-cve-2021-23017",
      "instance-nginx-cve-2022-41741",
    ]);
    const drafted = upsertAdvisory.mock.calls.filter(
      (c) => c[0].state === "drafted",
    );
    expect(drafted.map((c) => c[0].stateNote)).toEqual([
      "Drafted as instance-nginx-cve-2021-23017.",
      "Drafted as instance-nginx-cve-2022-41741.",
    ]);
    expect(finishRun).toHaveBeenCalledWith(
      7,
      expect.objectContaining({
        status: "ok",
        draftsCreated: 2,
        tokensUsed: 1000,
        error: null,
      }),
    );
    // Each call's usage went on the run row as it happened.
    expect(db.used).toBe(1000);
    expect(db.releases).toEqual([true]);
  });

  it("makes no call without a provider and notes why", async () => {
    const d = deps({ endpoint: () => null });
    const result = await run(d);
    expect(d.call).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, draftsCreated: 0 });
    const notes = upsertAdvisory.mock.calls
      .map((c) => c[0])
      .filter((r) => r.stateNote === "No AI provider configured");
    expect(notes).toHaveLength(2);
    expect(notes.every((r) => r.state === "draft-ready")).toBe(true);
  });

  it("stops before the call that would cross the daily cap", async () => {
    const d = deps();
    const ceiling = (a: Advisory) =>
      CALL_FRAMING_TOKENS +
      maxInputTokens(DRAFT_SYSTEM_PROMPT) +
      maxInputTokens(
        buildDraftPrompt({ advisory: a, products, facts: draftFacts(a) }),
      ) +
      DRAFT_MAX_TOKENS;
    // The first call fits and costs 500; then the 500 already spent plus the
    // second call's ceiling is one token over.
    const cap = 500 + ceiling(advisories[1]) - 1;
    expect(ceiling(advisories[0])).toBeLessThanOrEqual(cap);
    const result = await run(d, { ...caps, dailyTokenCap: cap });
    expect(d.call).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      ok: true,
      status: "partial",
      draftsCreated: 1,
    });
    expect(result.ok && result.errors[0]).toBe("Daily AI token cap reached");
    expect(
      upsertAdvisory.mock.calls.filter((c) => c[0].state === "drafted"),
    ).toHaveLength(1);
  });

  it("counts the other runs of the last 24 hours against the cap", async () => {
    db.used = 999_000;
    const d = deps();
    await run(d, { ...caps, dailyTokenCap: 1_000_000 });
    expect(d.call).not.toHaveBeenCalled();
  });

  it("stops at maxDrafts", async () => {
    const d = deps();
    const result = await run(d, { ...caps, maxDrafts: 1 });
    expect(d.call).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ draftsCreated: 1 });
  });

  it("marks the run partial when advisories go past maxAdvisories, so the next one reads them again", async () => {
    const result = await run(deps(), { ...caps, maxAdvisories: 1 });
    expect(upsertAdvisory.mock.calls.map((c) => c[0].advisoryId)).not.toContain(
      "GHSA-2222-3333-4444",
    );
    expect(result).toMatchObject({ ok: true, status: "partial" });
    expect(result.ok && result.errors).toContain(
      "1 advisories over the per-run limit of 1 were not stored",
    );
  });

  it("stores the advisories one run left over on the next run", async () => {
    const first = await run(deps(), { ...caps, maxAdvisories: 1 });
    expect(first).toMatchObject({ ok: true, status: "partial" });
    // The last write per advisory: drafting rewrites the row it stored.
    const storedFirst = [
      ...new Map(
        upsertAdvisory.mock.calls.map((c) => [c[0].advisoryId, c[0]]),
      ).values(),
    ];
    expect(storedFirst).toHaveLength(1);

    // What the first run stored is read back by the second.
    db.storedStates = storedFirst.map((r) => ({
      source: r.source,
      advisory_id: r.advisoryId,
      state: r.state,
      state_note: r.stateNote ?? null,
      modified: r.modified,
    }));
    upsertAdvisory.mockClear();
    const second = await run(deps(), { ...caps, maxAdvisories: 1 });
    const ids = upsertAdvisory.mock.calls.map((c) => c[0].advisoryId);
    expect(ids).toContain("GHSA-2222-3333-4444");
    expect(ids).toContain(storedFirst[0].advisoryId);
    expect(second).toMatchObject({ ok: true, status: "ok" });
  });

  it("does not draft a CVE a check already exists for", async () => {
    db.instanceRows = [
      {
        check_id: "instance-nginx-cve-2021-23017",
        status: "rejected",
        proposal: "new",
        target_check_id: null,
        product: "nginx",
        cve_ids: ["CVE-2021-23017"],
        definition: {},
        definition_version: 1,
        source_advisories: ["nvd:CVE-2021-23017"],
      },
    ];
    const d = deps();
    await run(d);
    expect(d.call).toHaveBeenCalledTimes(1);
    expect(insertDraft.mock.calls[0][0].definition.id).toBe(
      "instance-nginx-cve-2022-41741",
    );
  });

  it("proposes an update for a live check before drafting", async () => {
    const check = nginxCheck({ id: "instance-nginx-cve-2021-23017" });
    db.instanceRows = [
      {
        check_id: check.id,
        status: "enabled",
        proposal: "new",
        target_check_id: null,
        product: "nginx",
        cve_ids: check.cves,
        definition: check,
        definition_version: 1,
        source_advisories: ["osv:GHSA-xxxx-yyyy-zzzz"],
      },
    ];
    const d = deps({
      collect: async () => ({
        advisories: [
          baseAdvisory({ ranges: [{ introduced: "0.6.18", fixed: "1.20.2" }] }),
        ],
        sources: { OSV: { status: "ok" as const, count: 1 } },
      }),
      call: vi.fn(async () => ({
        ok: true as const,
        text: JSON.stringify({ reason: "The fix moved to 1.20.2." }),
        tokensUsed: 50,
      })),
    });
    const result = await run(d);
    expect(result).toMatchObject({ proposalsCreated: 1, draftsCreated: 0 });
    expect(insertDraft.mock.calls[0][0]).toMatchObject({
      proposal: "update",
      targetCheckId: check.id,
      model: "m",
      definition: { id: "instance-nginx-cve-2021-23017-update" },
    });
    expect(saveGate).toHaveBeenCalled();
  });

  it("never throws: a source failure that escapes still closes the run", async () => {
    const result = await run(
      deps({
        collect: async () => {
          throw new Error("boom");
        },
      }),
    );
    expect(result).toMatchObject({
      ok: true,
      status: "failed",
      errors: ["boom"],
    });
    expect(finishRun).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ status: "failed" }),
    );
    expect(db.releases).toEqual([true]);
  });
});

describe("carriedState", () => {
  const deps = {
    researchable: new Set(["nginx"]),
    rangesParse: () => true,
    canFire: () => true,
    coveredBy: () => null,
  };
  const match = (a: Advisory = baseAdvisory()) => matchAdvisory(a, deps);
  const modified = Date.parse(baseAdvisory().modified!);

  it("keeps a model's skip or a failure until the advisory changes", () => {
    const skip = {
      state: "skipped" as const,
      note: `${MODEL_SKIP_PREFIX}No.`,
      modified,
    };
    expect(carriedState(match(), skip, undefined)).toMatchObject({
      state: "skipped",
      stateNote: `${MODEL_SKIP_PREFIX}No.`,
    });
    expect(
      carriedState(
        match(baseAdvisory({ modified: "2027-01-01T00:00:00Z" })),
        skip,
        undefined,
      ),
    ).toMatchObject({ state: "draft-ready" });
    expect(
      carriedState(
        match(),
        { state: "skipped", note: "Not a product.", modified },
        undefined,
      ),
    ).toMatchObject({ state: "draft-ready" });
  });

  it("reads as drafted when a check exists", () => {
    expect(carriedState(match(), undefined, "instance-x")).toMatchObject({
      state: "drafted",
      stateNote: "Drafted as instance-x.",
    });
  });
});

describe("draftAdvisoryNow", () => {
  const row = {
    source: "osv",
    advisory_id: "GHSA-xxxx-yyyy-zzzz",
    cve_ids: ["CVE-2021-23017"],
    ghsa_ids: [],
    product: "nginx",
    ranges: [{ introduced: "0.6.18", fixed: "1.20.1" }],
    cvss: { version: "3.1", vector: "CVSS:3.1/AV:N", score: 5.0 },
    db_severity: null,
    kev_date: null,
    cwe: [],
    published: null,
    modified: null,
    title: "t",
    summary: "s",
    reference_urls: [],
    state: "below-threshold",
    state_note: null,
  };

  it("drafts a below-threshold advisory in a run of its own", async () => {
    db.advisoryRow = row;
    const call = chatCall();
    const result = await draftAdvisoryNow(
      { advisoryId: row.advisory_id, actorId: 3, dailyTokenCap: 1_000_000 },
      {
        endpoint: () => endpoint,
        products: () => products,
        index: () => index,
        call,
      },
    );
    expect(result).toMatchObject({
      ok: true,
      runId: 7,
      outcome: { kind: "drafted" },
    });
    expect(startRun).toHaveBeenCalledWith("manual", 3);
    expect(finishRun).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ draftsCreated: 1, tokensUsed: 500 }),
    );
    expect(upsertAdvisory).toHaveBeenCalledWith(
      expect.objectContaining({ state: "drafted" }),
    );
  });

  it("refuses without a provider, while a run holds the lock, and for a covered advisory", async () => {
    const base = { advisoryId: row.advisory_id, actorId: 3, dailyTokenCap: 1 };
    expect(await draftAdvisoryNow(base, { endpoint: () => null })).toEqual({
      ok: false,
      reason: "No AI provider configured",
    });
    db.locked = false;
    expect(await draftAdvisoryNow(base, { endpoint: () => endpoint })).toEqual({
      ok: false,
      reason: "already running",
    });
    db.locked = true;
    db.advisoryRow = {
      ...row,
      state: "covered",
      state_note: "The built-in check x already reports it.",
    };
    expect(await draftAdvisoryNow(base, { endpoint: () => endpoint })).toEqual({
      ok: false,
      reason: "not draftable: The built-in check x already reports it.",
    });
    expect(startRun).not.toHaveBeenCalled();
  });
});
