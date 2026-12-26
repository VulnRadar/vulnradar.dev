/**
 * The check research admin API: who may call it, what it refuses, and the
 * one audit row each change writes.
 *
 * The pool, the run and the store are faked, so these pin the routes'
 * decisions. What the store's guarded UPDATEs do against Postgres (two enables
 * racing, an edit blocking enable) is proven in
 * tests/integration/check-research-api.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { DEFINITION, storedRow } from "./fixtures";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

let role: string | null = "admin";
const mockRequirePermission = vi.fn();
const mockLogAction = vi.fn();
vi.mock("@/lib/auth/authorization", async () => {
  const { hasStaffPermission } = await import("@/lib/auth/permissions-client");
  return {
    requirePermission: async (permission: string) => {
      mockRequirePermission(permission);
      return role && hasStaffPermission(role, permission as never)
        ? { userId: 7, id: 7, role }
        : null;
    },
    logAction: (...args: unknown[]) => mockLogAction(...args),
  };
});

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: async () => "203.0.113.9",
}));
vi.mock("@/lib/logging/log", () => ({ logError: vi.fn() }));

const mockRecordAudit = vi.fn();
vi.mock("@/lib/audit/record", () => ({
  recordAuditEvent: (...args: unknown[]) => mockRecordAudit(...args),
}));

let endpoint: { baseUrl: string; apiKey: string; model: string } | null = null;
vi.mock("@/lib/ai/verify-findings", () => ({
  resolveServerEndpoint: async () => endpoint,
}));

const SETTINGS: Record<string, number> = {
  CHECK_RESEARCH_INTERVAL_HOURS: 0,
  CHECK_RESEARCH_DAILY_TOKEN_CAP: 200_000,
  CHECK_RESEARCH_MAX_ADVISORIES_PER_RUN: 300,
  CHECK_RESEARCH_MAX_DRAFTS_PER_RUN: 10,
};
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: async (key: string) => SETTINGS[key],
  getSettings: async (keys: string[]) =>
    Object.fromEntries(keys.map((k) => [k, SETTINGS[k]])),
}));

const run = vi.hoisted(() => ({
  runResearch: vi.fn(),
  tokensUsedLast24h: vi.fn(),
  draftAdvisoryNow: vi.fn(),
}));
vi.mock("@/lib/check-research/run", () => ({
  ALREADY_RUNNING: "already running",
  ...run,
}));

const startDraftReview = vi.hoisted(() => vi.fn());
vi.mock("@/lib/check-research/ai-review", () => ({
  NOTHING_TO_REVIEW: "nothing to review",
  startDraftReview,
}));

const store = vi.hoisted(() => ({
  transition: vi.fn(),
  approveProposal: vi.fn(),
  saveDefinition: vi.fn(),
  saveGate: vi.fn(),
  deleteInstanceCheck: vi.fn(),
}));
vi.mock("@/lib/check-research/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/check-research/store")>()),
  ...store,
}));

const mockExport = vi.fn();
vi.mock("@/lib/check-research/export", () => ({
  exportUpstream: (...args: unknown[]) => mockExport(...args),
}));

const statusRoute =
  await import("@/app/api/internal/admin/check-research/route");
const reviewRoute =
  await import("@/app/api/internal/admin/check-research/review/route");
const runsRoute =
  await import("@/app/api/internal/admin/check-research/runs/route");
const advisoriesRoute =
  await import("@/app/api/internal/admin/check-research/advisories/route");
const checksRoute =
  await import("@/app/api/internal/admin/check-research/checks/route");
const checkRoute =
  await import("@/app/api/internal/admin/check-research/checks/[id]/route");
const exportRoute =
  await import("@/app/api/internal/admin/check-research/checks/[id]/export/route");

const BASE = "https://app.example/api/internal/admin/check-research";
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const json = (body: unknown) =>
  new Request(`${BASE}/checks/5`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/** The row the [id] route reads first, then nothing for anything else. */
function rowRead(row = storedRow()) {
  mockQuery.mockImplementation(async (sql: string) =>
    sql.includes("FROM instance_checks t WHERE id = $1")
      ? { rows: [{ row }] }
      : { rows: [] },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  role = "admin";
  endpoint = null;
  SETTINGS.CHECK_RESEARCH_INTERVAL_HOURS = 0;
  mockQuery.mockResolvedValue({ rows: [] });
  run.tokensUsedLast24h.mockResolvedValue(0);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("every route", () => {
  const calls: [string, () => Promise<Response>][] = [
    ["GET status", () => statusRoute.GET()],
    ["POST run", () => statusRoute.POST()],
    ["POST review", () => reviewRoute.POST()],
    ["GET runs", () => runsRoute.GET(new Request(`${BASE}/runs`))],
    [
      "GET advisories",
      () => advisoriesRoute.GET(new Request(`${BASE}/advisories`)),
    ],
    [
      "POST advisories",
      () =>
        advisoriesRoute.POST(
          new Request(`${BASE}/advisories`, {
            method: "POST",
            body: JSON.stringify({ advisoryId: "nvd:CVE-2099-0001" }),
          }),
        ),
    ],
    ["GET checks", () => checksRoute.GET(new Request(`${BASE}/checks`))],
    [
      "PATCH check",
      () => checkRoute.PATCH(json({ action: "enable" }), params("5")),
    ],
    [
      "DELETE check",
      () => checkRoute.DELETE(new Request(`${BASE}/checks/5`), params("5")),
    ],
    [
      "GET export",
      () =>
        exportRoute.GET(new Request(`${BASE}/checks/5/export`), params("5")),
    ],
  ];

  it.each(calls)(
    "%s is 403 for the ops role and touches nothing",
    async (_n, call) => {
      role = "ops";
      const res = await call();
      expect(res.status).toBe(403);
      expect(mockRequirePermission).toHaveBeenCalledWith(
        STAFF_PERMISSIONS.MANAGE_CHECK_RESEARCH,
      );
      expect(mockQuery).not.toHaveBeenCalled();
      expect(run.runResearch).not.toHaveBeenCalled();
      expect(mockLogAction).not.toHaveBeenCalled();
    },
  );
});

describe("GET status", () => {
  it("names the provider and never returns its key or base URL", async () => {
    endpoint = {
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-live-secret-value",
      model: "gpt-x",
    };
    SETTINGS.CHECK_RESEARCH_INTERVAL_HOURS = 2;
    run.tokensUsedLast24h.mockResolvedValue(1234);
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM instance_checks GROUP BY"))
        return { rows: [{ status: "draft", n: "3" }] };
      return { rows: [] };
    });
    const res = await statusRoute.GET();
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).not.toContain("sk-live-secret-value");
    expect(text).not.toContain("api.openai.com");
    const body = JSON.parse(text);
    expect(body.provider).toEqual({ configured: true, name: "ChatGPT" });
    // 2 hours is under the floor, so the schedule runs every 6.
    expect(body.schedule.intervalHours).toBe(6);
    expect(body.tokensLast24h).toBe(1234);
    expect(body.checks).toEqual({ draft: 3 });
    expect(body.caps).toEqual({
      dailyTokenCap: 200_000,
      maxAdvisories: 300,
      maxDrafts: 10,
    });
  });

  it("says when no provider is configured and the schedule is off", async () => {
    const body = await (await statusRoute.GET()).json();
    expect(body.provider).toEqual({ configured: false, name: null });
    expect(body.schedule).toEqual({ intervalHours: null, nextRunAt: null });
    expect(body.lastRun).toBeNull();
  });
});

describe("POST status (start a run)", () => {
  it("is 429 once the last 24 hours spent the cap, and starts nothing", async () => {
    run.tokensUsedLast24h.mockResolvedValue(200_000);
    const res = await statusRoute.POST();
    expect(res.status).toBe(429);
    expect(run.runResearch).not.toHaveBeenCalled();
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("is 409 when another run holds the lock, and audits nothing", async () => {
    run.runResearch.mockResolvedValue({ ok: false, reason: "already running" });
    const res = await statusRoute.POST();
    expect(res.status).toBe(409);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("answers 202 while the run goes on, with the caps from the settings and one audit row", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    run.runResearch.mockReturnValue(new Promise(() => {}));
    const pending = statusRoute.POST();
    await vi.advanceTimersByTimeAsync(1_500);
    const res = await pending;
    expect(res.status).toBe(202);
    expect(run.runResearch).toHaveBeenCalledWith({
      trigger: "manual",
      actorId: 7,
      caps: { dailyTokenCap: 200_000, maxAdvisories: 300, maxDrafts: 10 },
    });
    expect(mockLogAction).toHaveBeenCalledTimes(1);
    expect(mockLogAction.mock.calls[0][2]).toBe("check_research.run_started");
  });

  it("files the finished run under the admin, naming the sources that failed", async () => {
    run.runResearch.mockResolvedValue({
      ok: true,
      runId: 9,
      status: "partial",
      advisoriesSeen: 40,
      draftsCreated: 2,
      proposalsCreated: 1,
      tokensUsed: 5000,
      errors: ["NVD answered HTTP 503"],
    });
    mockQuery.mockImplementation(async (sql: string) =>
      sql.includes("SELECT sources FROM check_research_runs")
        ? {
            rows: [
              {
                sources: {
                  nvd: { status: "failed", count: 0 },
                  osv: { status: "ok", count: 40 },
                },
              },
            ],
          }
        : { rows: [] },
    );
    const res = await statusRoute.POST();
    expect(res.status).toBe(200);
    expect(mockRecordAudit).toHaveBeenCalledTimes(1);
    expect(mockRecordAudit.mock.calls[0][0]).toMatchObject({
      event: "check_research.run_finished",
      actor: "staff",
      adminId: 7,
      severity: "warning",
      metadata: {
        runId: 9,
        trigger: "manual",
        status: "partial",
        failedSources: ["nvd"],
        spent: 5000,
      },
    });
  });
});

describe("POST review (ask AI to review the drafts)", () => {
  it("is 429 once the cap is spent, and asks nothing", async () => {
    run.tokensUsedLast24h.mockResolvedValue(200_000);
    const res = await reviewRoute.POST();
    expect(res.status).toBe(429);
    expect(startDraftReview).not.toHaveBeenCalled();
  });

  it.each([
    ["No AI provider configured", /no AI provider/],
    ["already running", /run is going/],
    ["nothing to review", /No draft is ready/],
  ])("is 409 in words when it cannot start: %s", async (reason, words) => {
    startDraftReview.mockResolvedValue({ ok: false, reason });
    const res = await reviewRoute.POST();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(words);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("answers 202 while the review goes on, in the admin's name", async () => {
    startDraftReview.mockResolvedValue({
      ok: true,
      runId: 3,
      drafts: 10,
      finished: new Promise(() => {}),
    });
    const res = await reviewRoute.POST();
    expect(res.status).toBe(202);
    expect(startDraftReview).toHaveBeenCalledWith({
      actor: { id: 7, ip: "203.0.113.9" },
      dailyTokenCap: 200_000,
    });
    expect(mockLogAction.mock.calls[0].slice(2, 4)).toEqual([
      "check_research.review_started",
      "Asked AI to review 10 check drafts",
    ]);
  });
});

describe("GET lists", () => {
  it("refuses a status filter the table cannot hold", async () => {
    const res = await checksRoute.GET(
      new Request(`${BASE}/checks?status=live`),
    );
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("refuses an advisory state filter the table cannot hold", async () => {
    const res = await advisoriesRoute.GET(
      new Request(`${BASE}/advisories?state=new`),
    );
    expect(res.status).toBe(400);
  });

  it("filters checks by status and proposal", async () => {
    mockQuery.mockResolvedValue({
      rows: [{ row: storedRow(), total: "1" }],
    });
    const res = await checksRoute.GET(
      new Request(`${BASE}/checks?status=approved&proposal=new`),
    );
    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls[0][1].slice(0, 2)).toEqual(["approved", "new"]);
    const body = await res.json();
    expect(body.checks[0]).toMatchObject({
      id: 5,
      checkId: DEFINITION.id,
      gateCurrent: true,
      promptVersion: 1,
    });
  });

  it("pages the run log", async () => {
    await runsRoute.GET(new Request(`${BASE}/runs?page=3&limit=10`));
    expect(mockQuery.mock.calls[0][1]).toEqual([10, 20]);
  });
});

describe("POST advisories (draft one now)", () => {
  const post = (body: unknown) =>
    advisoriesRoute.POST(
      new Request(`${BASE}/advisories`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );

  it("refuses a body without an advisory id", async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ advisoryId: "x", extra: 1 })).status).toBe(400);
    expect(run.draftAdvisoryNow).not.toHaveBeenCalled();
  });

  it("is 409 without an AI provider", async () => {
    run.draftAdvisoryNow.mockResolvedValue({
      ok: false,
      reason: "No AI provider configured",
    });
    expect((await post({ advisoryId: "nvd:CVE-2099-0001" })).status).toBe(409);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("is 429 when the call would cross the daily cap", async () => {
    run.draftAdvisoryNow.mockResolvedValue({
      ok: true,
      runId: 3,
      outcome: { kind: "capped" },
    });
    expect((await post({ advisoryId: "nvd:CVE-2099-0001" })).status).toBe(429);
  });

  it("drafts with the source split off the id and audits the new check", async () => {
    run.draftAdvisoryNow.mockResolvedValue({
      ok: true,
      runId: 3,
      outcome: {
        kind: "drafted",
        row: storedRow({ status: "draft" }),
        gate: { passed: true, cases: [], refusals: [] },
      },
    });
    const res = await post({ advisoryId: "osv:GHSA-abcd-efgh-ijkm" });
    expect(res.status).toBe(200);
    expect(run.draftAdvisoryNow).toHaveBeenCalledWith({
      advisoryId: "GHSA-abcd-efgh-ijkm",
      source: "osv",
      actorId: 7,
      dailyTokenCap: 200_000,
    });
    expect(mockLogAction).toHaveBeenCalledTimes(1);
    const [, , action, , , metadata] = mockLogAction.mock.calls[0];
    expect(action).toBe("check_research.draft_requested");
    expect(metadata).toMatchObject({
      advisoryId: "osv:GHSA-abcd-efgh-ijkm",
      checkId: DEFINITION.id,
      cveIds: ["CVE-2099-0001"],
      product: "jquery",
    });
  });
});

describe("PATCH a check", () => {
  it("refuses an id that is not a whole number", async () => {
    const res = await checkRoute.PATCH(
      json({ action: "enable" }),
      params("5x"),
    );
    expect(res.status).toBe(400);
  });

  it.each([
    [{ action: "publish" }],
    [{ action: "enable", edit: { title: "x" } }],
    [{ edit: { product: "lodash" } }],
    [{ edit: { ranges: [{ introduced: "0" }] } }],
    [{ edit: { cves: ["CVE-2099-0002"] } }],
    [{ edit: {} }],
  ])("refuses %j", async (body) => {
    const res = await checkRoute.PATCH(json(body), params("5"));
    expect(res.status).toBe(400);
    expect(store.transition).not.toHaveBeenCalled();
    expect(store.saveDefinition).not.toHaveBeenCalled();
  });

  it("is 404 for a row that is not there", async () => {
    const res = await checkRoute.PATCH(json({ action: "enable" }), params("5"));
    expect(res.status).toBe(404);
  });

  it("enables from the status it read and writes one audit row", async () => {
    const row = storedRow();
    rowRead(row);
    store.transition.mockResolvedValue({
      ok: true,
      before: row,
      after: { ...row, status: "enabled" },
    });
    const res = await checkRoute.PATCH(json({ action: "enable" }), params("5"));
    expect(res.status).toBe(200);
    expect(store.transition).toHaveBeenCalledWith(5, "approved", "enabled", {
      kind: "staff",
      userId: 7,
    });
    expect((await res.json()).check.status).toBe("enabled");
    expect(mockLogAction).toHaveBeenCalledTimes(1);
    const [adminId, target, action, , , metadata] = mockLogAction.mock.calls[0];
    expect([adminId, target, action]).toEqual([
      7,
      null,
      "check_research.enabled",
    ]);
    expect(metadata).toEqual({
      checkId: DEFINITION.id,
      cveIds: ["CVE-2099-0001"],
      product: "jquery",
    });
  });

  it("is 409 with the current status when another admin moved it first", async () => {
    mockQuery.mockImplementation(async (sql: string) =>
      sql.includes("to_jsonb(t) AS row")
        ? { rows: [{ row: storedRow() }] }
        : { rows: [{ status: "enabled" }] },
    );
    store.transition.mockResolvedValue({ ok: false, reason: "stale" });
    const res = await checkRoute.PATCH(json({ action: "enable" }), params("5"));
    expect(res.status).toBe(409);
    expect((await res.json()).status).toBe("enabled");
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("is 409 for a move the state machine does not allow", async () => {
    rowRead(storedRow({ status: "rejected" }));
    store.transition.mockResolvedValue({ ok: false, reason: "not_allowed" });
    const res = await checkRoute.PATCH(json({ action: "enable" }), params("5"));
    expect(res.status).toBe(409);
    expect((await res.json()).status).toBe("rejected");
  });

  it("is 409 to enable a superseded copy, without asking the store", async () => {
    rowRead(storedRow({ status: "superseded", superseded_by: "jquery-x" }));
    const res = await checkRoute.PATCH(json({ action: "enable" }), params("5"));
    expect(res.status).toBe(409);
    expect(store.transition).not.toHaveBeenCalled();
  });

  it("is 422 with the gate's refusals when the gate has not passed", async () => {
    rowRead(
      storedRow({
        gate: { passed: false, refusals: ["No version can fire."] },
      }),
    );
    store.transition.mockResolvedValue({ ok: false, reason: "gate" });
    const res = await checkRoute.PATCH(json({ action: "enable" }), params("5"));
    expect(res.status).toBe(422);
    expect((await res.json()).refusals).toEqual(["No version can fire."]);
  });

  it("is 422 when the definition changed after the gate passed", async () => {
    rowRead(storedRow({ gate_hash: "an-older-hash" }));
    store.transition.mockResolvedValue({ ok: false, reason: "gate" });
    const res = await checkRoute.PATCH(json({ action: "enable" }), params("5"));
    expect(res.status).toBe(422);
    expect((await res.json()).refusals[0]).toMatch(/has not passed/);
  });

  it("approves an update proposal through the store's proposal path", async () => {
    const row = storedRow({
      status: "draft",
      proposal: "update",
      target_check_id: "instance-jquery-cve-2099-0001-old",
    });
    rowRead(row);
    store.approveProposal.mockResolvedValue({
      ok: true,
      proposal: { before: row, after: { ...row, status: "approved" } },
      target: { before: row, after: row },
    });
    const res = await checkRoute.PATCH(
      json({ action: "approve" }),
      params("5"),
    );
    expect(res.status).toBe(200);
    expect(store.transition).not.toHaveBeenCalled();
    expect(mockLogAction.mock.calls[0][2]).toBe("check_research.approved");
    const [, , , sentence, , metadata] = mockLogAction.mock.calls[0];
    expect(sentence).toContain("replaced instance-jquery-cve-2099-0001-old");
    expect(metadata).toMatchObject({
      targetCheckId: "instance-jquery-cve-2099-0001-old",
    });
  });

  it("names the check a retire proposal turned off", async () => {
    const row = storedRow({
      proposal: "retire",
      target_check_id: "instance-jquery-cve-2099-0001-old",
    });
    rowRead(row);
    store.approveProposal.mockResolvedValue({
      ok: true,
      proposal: { before: row, after: { ...row, status: "approved" } },
      target: { before: row, after: row },
    });
    await checkRoute.PATCH(json({ action: "approve" }), params("5"));
    const [, , , sentence, , metadata] = mockLogAction.mock.calls[0];
    expect(sentence).toContain("turned off instance-jquery-cve-2099-0001-old");
    expect(metadata.targetCheckId).toBe("instance-jquery-cve-2099-0001-old");
  });

  it("adds no target to the audit row of an ordinary approval", async () => {
    const row = storedRow({ status: "draft" });
    rowRead(row);
    store.transition.mockResolvedValue({
      ok: true,
      before: row,
      after: { ...row, status: "approved" },
    });
    await checkRoute.PATCH(json({ action: "approve" }), params("5"));
    expect(mockLogAction.mock.calls[0][5]).not.toHaveProperty("targetCheckId");
  });

  it("refuses to enable a proposal, which never runs", async () => {
    rowRead(storedRow({ proposal: "upstream", target_check_id: "x-check" }));
    const res = await checkRoute.PATCH(json({ action: "enable" }), params("5"));
    expect(res.status).toBe(409);
  });

  it("refuses an edit with markup, a URL or a backtick in the prose", async () => {
    rowRead();
    for (const title of ["<b>x</b>", "see https://x.test", "run `rm`"]) {
      const res = await checkRoute.PATCH(
        json({ edit: { title } }),
        params("5"),
      );
      expect(res.status, title).toBe(400);
    }
    expect(store.saveDefinition).not.toHaveBeenCalled();
  });

  it("saves an edit, runs the gate again and audits the fields it changed", async () => {
    const row = storedRow({ status: "disabled" });
    rowRead(row);
    store.saveDefinition.mockImplementation(
      async (_id: number, _status: string, definition: unknown) => ({
        ok: true,
        before: row,
        after: { ...row, definition, definition_hash: "stored-hash" },
      }),
    );
    store.saveGate.mockResolvedValue(null);
    const longTitle = "A".repeat(90);
    const res = await checkRoute.PATCH(
      json({ edit: { title: longTitle, severity: "high" } }),
      params("5"),
    );
    expect(res.status).toBe(200);
    const [id, status, saved] = store.saveDefinition.mock.calls[0];
    expect([id, status]).toEqual([5, "disabled"]);
    expect(saved).toMatchObject({
      ...DEFINITION,
      title: longTitle,
      severity: "high",
    });
    expect(store.saveGate).toHaveBeenCalledTimes(1);
    expect(store.saveGate.mock.calls[0][1]).toBe("stored-hash");
    expect((await res.json()).gate.passed).toBe(true);
    expect(mockLogAction).toHaveBeenCalledTimes(1);
    const [, , action, details, , metadata] = mockLogAction.mock.calls[0];
    expect(action).toBe("check_research.edited");
    expect(metadata.fields).toEqual(["severity", "title"]);
    expect(details).toContain('severity "high"');
  });

  it("replaces a fix step that names a version the advisory does not", async () => {
    const row = storedRow();
    rowRead(row);
    store.saveDefinition.mockImplementation(
      async (_id: number, _s: string, definition: unknown) => ({
        ok: true,
        before: row,
        after: { ...row, definition },
      }),
    );
    store.saveGate.mockResolvedValue(null);
    await checkRoute.PATCH(
      json({
        edit: {
          fixSteps: [
            "Upgrade jQuery to 9.9.9.",
            "Remove the old copy from the build.",
          ],
        },
      }),
      params("5"),
    );
    expect(store.saveDefinition.mock.calls[0][2].fixSteps).toEqual([
      "Upgrade jQuery to 3.7.2 or later.",
      "Remove the old copy from the build.",
    ]);
  });

  it("is 409 to edit an enabled check", async () => {
    rowRead(storedRow({ status: "enabled" }));
    store.saveDefinition.mockResolvedValue({
      ok: false,
      reason: "not_editable",
    });
    const res = await checkRoute.PATCH(
      json({ edit: { title: "Another title" } }),
      params("5"),
    );
    expect(res.status).toBe(409);
    expect(mockLogAction).not.toHaveBeenCalled();
  });
});

describe("DELETE a check", () => {
  it("is 404 when nothing was deleted", async () => {
    store.deleteInstanceCheck.mockResolvedValue(null);
    const res = await checkRoute.DELETE(
      new Request(`${BASE}/checks/5`),
      params("5"),
    );
    expect(res.status).toBe(404);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("deletes and writes one audit row naming the check", async () => {
    store.deleteInstanceCheck.mockResolvedValue(storedRow());
    const res = await checkRoute.DELETE(
      new Request(`${BASE}/checks/5`),
      params("5"),
    );
    expect(res.status).toBe(200);
    expect(store.deleteInstanceCheck).toHaveBeenCalledWith(5);
    expect(mockLogAction).toHaveBeenCalledTimes(1);
    expect(mockLogAction.mock.calls[0][2]).toBe("check_research.deleted");
    expect(mockLogAction.mock.calls[0][5]).toMatchObject({
      checkId: DEFINITION.id,
    });
  });
});

describe("GET export", () => {
  it("is 409 for a check that cannot be proposed upstream", async () => {
    rowRead(storedRow({ status: "draft" }));
    mockExport.mockReturnValue({ ok: false, reason: "not approved" });
    const res = await exportRoute.GET(
      new Request(`${BASE}/checks/5/export`),
      params("5"),
    );
    expect(res.status).toBe(409);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("answers the export text and audits it", async () => {
    rowRead();
    const text = {
      checkId: "jquery-cve-2099-0001",
      packEntry: "{}\n",
      corpusFiles: [],
      pullRequest: { title: "t", body: "b\n" },
    };
    mockExport.mockReturnValue({ ok: true, export: text });
    const res = await exportRoute.GET(
      new Request(`${BASE}/checks/5/export`),
      params("5"),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).export).toEqual(text);
    expect(mockLogAction.mock.calls[0][2]).toBe("check_research.exported");
  });
});
