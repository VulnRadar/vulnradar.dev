import { afterAll, expect, it, vi } from "vitest";
import { randomInt } from "node:crypto";
import pool from "@/lib/database/db";
import { createUser, describeIntegration, unique } from "./_db";

/**
 * The check research admin routes against the real boot schema.
 *
 * What a faked pool cannot say: that each change through the route lands as
 * exactly one audit row naming the check and the admin, that the rows outlive
 * the check, that two admins enabling the same check at the same moment get
 * one 200 and one 409 from the status-guarded UPDATE, and that an edit after
 * the gate passed blocks enable until the gate passes for the new definition.
 */

vi.mock("server-only", () => ({}));

const mockGetSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSession: () => mockGetSession() };
});
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "203.0.113.7",
}));

const { hashDefinition } = await import("@/lib/check-research/definition");
const { insertDraft, saveDefinition, saveGate } =
  await import("@/lib/check-research/store");
const checkRoute =
  await import("@/app/api/internal/admin/check-research/checks/[id]/route");
const { lastRunStartedAt } = await import("@/lib/check-research/worker");
const { ALREADY_RUNNING, runResearch, tokensUsedLast24h } =
  await import("@/lib/check-research/run");

const checkIds: string[] = [];

function definition(id: string) {
  return {
    id,
    product: "jquery",
    cves: [`CVE-2099-${randomInt(100000, 999999)}`],
    ranges: [{ introduced: "3.0.0", fixed: "3.7.2" }],
    severity: "medium",
    title: "jQuery selector injection",
    description: "The page loads a jQuery release with a selector flaw.",
    riskImpact: "A crafted selector can run script in the page.",
    explanation: "jQuery before 3.7.2 builds a selector from handed text.",
    fixSteps: ["Upgrade jQuery to 3.7.2 or later."],
    references: ["https://example.com/advisory"],
    evidenceClass: "observed",
  };
}

/** A draft whose gate passed for the definition it holds. */
async function gatedDraft() {
  const id = `instance-${unique("api").toLowerCase()}`.slice(0, 90);
  checkIds.push(id);
  const row = await insertDraft({ definition: definition(id) });
  await saveGate(Number(row.id), row.definition_hash, {
    passed: true,
    refusals: [],
  });
  return { ...row, id: Number(row.id) };
}

async function staff() {
  const user = await createUser({ role: "admin" });
  await pool.query("UPDATE users SET totp_enabled = TRUE WHERE id = $1", [
    user.id,
  ]);
  return user;
}

const patch = (id: number, body: unknown) =>
  checkRoute.PATCH(
    new Request(
      `http://localhost/api/internal/admin/check-research/checks/${id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    ),
    { params: Promise.resolve({ id: String(id) }) },
  );

async function auditRows(checkId: string) {
  const { rows } = await pool.query<{ action: string; admin_id: number }>(
    `SELECT action, admin_id FROM admin_audit_log
      WHERE metadata->>'checkId' = $1 ORDER BY id`,
    [checkId],
  );
  return rows;
}

describeIntegration("check research admin API", () => {
  afterAll(async () => {
    await pool.query("DELETE FROM instance_checks WHERE check_id = ANY($1)", [
      checkIds,
    ]);
  });

  it("writes one audit row per change, naming the check and the admin, and keeps them after a delete", async () => {
    const admin = await staff();
    mockGetSession.mockResolvedValue({ userId: admin.id });
    const row = await gatedDraft();

    for (const action of [
      "approve",
      "enable",
      "disable",
      "enable",
      "disable",
    ]) {
      const res = await patch(row.id, { action });
      expect(res.status, action).toBe(200);
    }
    const edited = await patch(row.id, {
      edit: { title: "jQuery selector injection in old releases" },
    });
    expect(edited.status).toBe(200);

    const deleted = await checkRoute.DELETE(new Request("http://localhost/"), {
      params: Promise.resolve({ id: String(row.id) }),
    });
    expect(deleted.status).toBe(200);

    const rows = await auditRows(row.check_id);
    expect(rows.map((r) => r.action)).toEqual([
      "check_research.approved",
      "check_research.enabled",
      "check_research.disabled",
      "check_research.enabled",
      "check_research.disabled",
      "check_research.edited",
      "check_research.deleted",
    ]);
    expect(new Set(rows.map((r) => r.admin_id))).toEqual(new Set([admin.id]));
    const { rows: gone } = await pool.query(
      "SELECT 1 FROM instance_checks WHERE id = $1",
      [row.id],
    );
    expect(gone).toHaveLength(0);
  });

  it("gives two admins enabling at once one 200 and one 409, and one audit row", async () => {
    const [a, b] = [await staff(), await staff()];
    mockGetSession.mockResolvedValue({ userId: a.id });
    const row = await gatedDraft();
    expect((await patch(row.id, { action: "approve" })).status).toBe(200);

    mockGetSession
      .mockResolvedValueOnce({ userId: a.id })
      .mockResolvedValueOnce({ userId: b.id });
    const results = await Promise.all([
      patch(row.id, { action: "enable" }),
      patch(row.id, { action: "enable" }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const enabled = (await auditRows(row.check_id)).filter(
      (r) => r.action === "check_research.enabled",
    );
    expect(enabled).toHaveLength(1);
  });

  it("blocks enable after an edit until the gate passes for the new definition", async () => {
    const admin = await staff();
    mockGetSession.mockResolvedValue({ userId: admin.id });
    const row = await gatedDraft();
    expect((await patch(row.id, { action: "approve" })).status).toBe(200);

    // An edit that has not been through the gate yet: the store keeps the
    // old gate, pinned to the old hash.
    const changed = {
      ...(row.definition as Record<string, unknown>),
      title: "jQuery selector injection, edited",
    };
    const saved = await saveDefinition(row.id, "approved", changed);
    expect(saved.ok).toBe(true);

    const refused = await patch(row.id, { action: "enable" });
    expect(refused.status).toBe(422);
    expect((await refused.json()).refusals.length).toBeGreaterThan(0);

    await saveGate(row.id, hashDefinition(changed), {
      passed: true,
      refusals: [],
    });
    expect((await patch(row.id, { action: "enable" })).status).toBe(200);
  });

  it("re-runs the gate on an edit through the route, so the edited check can be enabled", async () => {
    const admin = await staff();
    mockGetSession.mockResolvedValue({ userId: admin.id });
    const row = await gatedDraft();
    expect((await patch(row.id, { action: "approve" })).status).toBe(200);

    const res = await patch(row.id, { edit: { severity: "high" } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.gate.passed).toBe(true);
    expect(body.check.gateCurrent).toBe(true);
    expect((await patch(row.id, { action: "enable" })).status).toBe(200);
  });

  it("does not let a Draft now run move the schedule, while a sweep does", async () => {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO check_research_runs (trigger, started_at, status, sources)
       VALUES ('manual', now() + interval '1 day', 'ok', '{}'::jsonb),
              ('manual', now() + interval '2 days', 'ok',
               '{"osv":{"status":"ok","count":1}}'::jsonb)
       RETURNING id`,
    );
    try {
      const last = await lastRunStartedAt();
      expect(last).not.toBeNull();
      expect(last!.getTime()).toBeGreaterThan(Date.now() + 36 * 3600_000);
      await pool.query("DELETE FROM check_research_runs WHERE id = $1", [
        rows[1].id,
      ]);
      const without = await lastRunStartedAt();
      expect(without?.getTime() ?? 0).toBeLessThan(Date.now() + 3600_000);
    } finally {
      await pool.query("DELETE FROM check_research_runs WHERE id = ANY($1)", [
        rows.map((r) => r.id),
      ]);
    }
  });

  it("counts only the last 24 hours of run tokens toward the cap", async () => {
    const before = await tokensUsedLast24h();
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO check_research_runs (trigger, started_at, status, sources, tokens_used)
       VALUES ('manual', now() - interval '1 hour', 'ok', '{}'::jsonb, 700),
              ('manual', now() - interval '25 hours', 'ok', '{}'::jsonb, 5000)
       RETURNING id`,
    );
    try {
      expect((await tokensUsedLast24h()) - before).toBe(700);
    } finally {
      await pool.query("DELETE FROM check_research_runs WHERE id = ANY($1)", [
        rows.map((r) => r.id),
      ]);
    }
  });

  it("refuses a run while another connection holds the research lock", async () => {
    const holder = await pool.connect();
    try {
      await holder.query("SELECT pg_advisory_lock(hashtext($1))", [
        "vulnradar.check-research.run",
      ]);
      const result = await runResearch({
        trigger: "manual",
        actorId: null,
        caps: { dailyTokenCap: 1000, maxAdvisories: 1, maxDrafts: 1 },
      });
      expect(result).toEqual({ ok: false, reason: ALREADY_RUNNING });
    } finally {
      holder.release(true);
    }
  });
});
