import { afterAll, expect, it } from "vitest";
import { randomInt } from "node:crypto";
import pool from "@/lib/database/db";
import { createUser, describeIntegration, unique } from "./_db";
import { hashDefinition } from "@/lib/check-research/definition";
import {
  approveProposal,
  deleteInstanceCheck,
  finishRun,
  insertDraft,
  saveGate,
  startRun,
  transition,
  upsertAdvisory,
} from "@/lib/check-research/store";
import { runInstanceCheckBootPass } from "@/lib/check-research/boot-pass";
import { flushAuditEvents } from "@/lib/audit/record";
import type { CveIndex } from "@/lib/scanner/builtin-cve-index";

/**
 * instance_checks, check_research_runs and check_research_advisories against
 * the real boot schema.
 *
 * What a faked pool cannot say: that the migration builds the same tables as
 * the boot, that the partial UNIQUE index holds one CVE on one product to one
 * live copy, that two admins enabling the same check at once get exactly one
 * success from the status-guarded UPDATE, and that the boot pass's state
 * change and its platform audit row land together.
 */

const TABLES = [
  "check_research_runs",
  "instance_checks",
  "check_research_advisories",
];

const checkIds: string[] = [];
const runIds: number[] = [];
const advisoryIds: string[] = [];

const cve = () => `CVE-2099-${randomInt(100000, 999999)}`;

function definition(id: string, cves: string[], product = "nginx") {
  return {
    id,
    product,
    cves,
    ranges: [{ introduced: "1.0.0", fixed: "1.20.0" }],
    severity: "high",
    title: "Test advisory",
    description: "The version is inside the affected range.",
    riskImpact: "Test impact.",
    explanation: "Test explanation.",
    fixSteps: ["Upgrade."],
    references: ["https://example.com/advisory"],
    evidenceClass: "observed",
  };
}

const newId = () => `instance-${unique("t").toLowerCase()}`.slice(0, 90);

async function draft(
  cves: string[],
  extra: Partial<Parameters<typeof insertDraft>[0]> = {},
) {
  const id = newId();
  checkIds.push(id);
  return insertDraft({ definition: definition(id, cves), ...extra });
}

/** A draft taken through the gate and approval, ready to enable. */
async function approved(cves: string[], staffId: number) {
  const row = await draft(cves);
  await saveGate(row.id, row.definition_hash, { passed: true, cases: [] });
  const moved = await transition(row.id, "draft", "approved", {
    kind: "staff",
    userId: staffId,
  });
  expect(moved.ok).toBe(true);
  return row;
}

async function status(id: number): Promise<string | undefined> {
  const { rows } = await pool.query<{ status: string }>(
    "SELECT status FROM instance_checks WHERE id = $1",
    [id],
  );
  return rows[0]?.status;
}

async function auditRows(event: string, checkId: string) {
  await flushAuditEvents();
  const { rows } = await pool.query<{ actor_kind: string; metadata: unknown }>(
    `SELECT actor_kind, metadata FROM admin_audit_log
      WHERE action = $1 AND metadata->>'checkId' = $2`,
    [event, checkId],
  );
  return rows;
}

describeIntegration("check research storage", () => {
  afterAll(async () => {
    await pool.query("DELETE FROM instance_checks WHERE check_id = ANY($1)", [
      checkIds,
    ]);
    await pool.query("DELETE FROM check_research_runs WHERE id = ANY($1)", [
      runIds,
    ]);
    await pool.query(
      "DELETE FROM check_research_advisories WHERE source = 'test' AND advisory_id = ANY($1)",
      [advisoryIds],
    );
  });

  it("builds the same three tables from the migration as from the boot schema", async () => {
    const { upgrade } =
      await import("@/scripts/migrate/versions/2.0.0-to-3.0.0.mjs");
    const scratch = `cr_parity_${randomInt(1e6, 1e7)}`;
    const client = await pool.connect();
    try {
      await client.query(`CREATE SCHEMA ${scratch}`);
      await client.query(`SET search_path TO ${scratch}, public`);
      for (const name of TABLES) {
        const step = (
          upgrade.addTables as { name: string; sql: string }[]
        ).find((t) => t.name === name);
        expect(step, name).toBeDefined();
        await client.query(step!.sql);
      }
      // With the scratch schema first on the path, public's sequence names
      // print schema-qualified in column_default and the two never compare.
      await client.query("RESET search_path");
      const shape = async (schema: string) =>
        (
          await client.query(
            `SELECT table_name, column_name, data_type, is_nullable, column_default
               FROM information_schema.columns
              WHERE table_schema = $1 AND table_name = ANY($2)
              ORDER BY table_name, column_name`,
            [schema, TABLES],
          )
        ).rows.map((r) => ({
          ...r,
          column_default: String(r.column_default ?? "").replaceAll(
            `${scratch}.`,
            "",
          ),
        }));
      const migrated = await shape(scratch);
      expect(migrated.length).toBeGreaterThan(0);
      expect(migrated).toEqual(await shape("public"));

      const index = async (schema: string) =>
        (
          await client.query<{ indexdef: string }>(
            `SELECT indexdef FROM pg_indexes
              WHERE schemaname = $1 AND indexname = 'uq_instance_checks_live'`,
            [schema],
          )
        ).rows.map((r) => r.indexdef.replace(`${schema}.`, ""));
      expect(await index(scratch)).toEqual(await index("public"));
    } finally {
      await client.query(`DROP SCHEMA IF EXISTS ${scratch} CASCADE`);
      await client.query("RESET search_path");
      client.release();
    }
  });

  it("refuses a second live copy of the same CVEs on the same product", async () => {
    const staff = await createUser({ role: "admin" });
    const cves = [cve()];
    await approved(cves, staff.id);
    const second = await draft(cves);
    await saveGate(second.id, second.definition_hash, { passed: true });
    await expect(
      transition(second.id, "draft", "approved", {
        kind: "staff",
        userId: staff.id,
      }),
    ).rejects.toThrow(/uq_instance_checks_live|duplicate key/);
    expect(await status(second.id)).toBe("draft");
  });

  it("lets exactly one of two concurrent enables through", async () => {
    const staff = await createUser({ role: "admin" });
    const row = await approved([cve()], staff.id);
    const actor = { kind: "staff", userId: staff.id } as const;
    const results = await Promise.all([
      transition(row.id, "approved", "enabled", actor),
      transition(row.id, "approved", "enabled", actor),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([
      { ok: false, reason: "stale" },
    ]);
    expect(await status(row.id)).toBe("enabled");
  });

  it("blocks enable after an edit until the gate passes for the new definition", async () => {
    const staff = await createUser({ role: "admin" });
    const row = await approved([cve()], staff.id);
    const { saveDefinition } = await import("@/lib/check-research/store");
    const edited = {
      ...(row.definition as Record<string, unknown>),
      severity: "critical",
    };
    const saved = await saveDefinition(row.id, "approved", edited);
    expect(saved.ok).toBe(true);
    const actor = { kind: "staff", userId: staff.id } as const;
    expect(await transition(row.id, "approved", "enabled", actor)).toEqual({
      ok: false,
      reason: "gate",
    });
    await saveGate(row.id, hashDefinition(edited), { passed: true });
    expect((await transition(row.id, "approved", "enabled", actor)).ok).toBe(
      true,
    );
  });

  it("approves an update proposal and rewrites the target in one step", async () => {
    const staff = await createUser({ role: "admin" });
    const cves = [cve()];
    const target = await approved(cves, staff.id);
    const proposal = await draft(cves, {
      proposal: "update",
      targetCheckId: target.check_id,
    });
    await saveGate(proposal.id, proposal.definition_hash, { passed: true });
    const result = await approveProposal(proposal.id, {
      kind: "staff",
      userId: staff.id,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.proposal.after.status).toBe("approved");
      expect((result.target.after.definition as { id: string }).id).toBe(
        target.check_id,
      );
      expect(result.target.after.gate_hash).toBe(
        result.target.after.definition_hash,
      );
    }
  });

  it("marks an enabled copy superseded when a built-in covers its CVE, with the platform audit row", async () => {
    const staff = await createUser({ role: "admin" });
    const cves = [cve()];
    const row = await approved(cves, staff.id);
    await transition(row.id, "approved", "enabled", {
      kind: "staff",
      userId: staff.id,
    });
    const index: CveIndex = new Map([
      [cves[0], [{ checkId: "built-in-version-check" }]],
    ]);
    const counts = await runInstanceCheckBootPass({
      index: () => index,
      appVersion: "9.9.9",
    });
    expect(counts.superseded).toBeGreaterThanOrEqual(1);

    const { rows } = await pool.query(
      "SELECT status, superseded_by, superseded_in, notice FROM instance_checks WHERE id = $1",
      [row.id],
    );
    expect(rows[0]).toMatchObject({
      status: "superseded",
      superseded_by: "built-in-version-check",
      superseded_in: "9.9.9",
    });
    expect(rows[0].notice).toMatch(/ships built-in-version-check/);

    const audit = await auditRows("check_research.superseded", row.check_id);
    expect(audit).toHaveLength(1);
    expect(audit[0].actor_kind).toBe("system");
  });

  it("sets a row the upgraders cannot carry to needs_review and records it", async () => {
    const row = await draft([cve()]);
    await pool.query(
      "UPDATE instance_checks SET definition_version = 0 WHERE id = $1",
      [row.id],
    );
    const counts = await runInstanceCheckBootPass({ index: () => new Map() });
    expect(counts.needsReview).toBeGreaterThanOrEqual(1);
    expect(await status(row.id)).toBe("needs_review");
    expect(
      await auditRows("check_research.needs_review", row.check_id),
    ).toHaveLength(1);
  });

  it("deleting a check leaves its earlier audit rows in place", async () => {
    const row = await draft([cve()]);
    await pool.query(
      "UPDATE instance_checks SET definition_version = 0 WHERE id = $1",
      [row.id],
    );
    await runInstanceCheckBootPass({ index: () => new Map() });
    expect(
      await auditRows("check_research.needs_review", row.check_id),
    ).toHaveLength(1);

    expect(await deleteInstanceCheck(row.id)).toMatchObject({
      check_id: row.check_id,
    });
    expect(await status(row.id)).toBeUndefined();
    expect(
      await auditRows("check_research.needs_review", row.check_id),
    ).toHaveLength(1);
  });

  it("upserts an advisory by source and id, and closes a run once", async () => {
    const advisoryId = unique("ghsa");
    advisoryIds.push(advisoryId);
    const base = {
      source: "test",
      advisoryId,
      cveIds: [cve()],
      title: "x".repeat(400),
      references: ["https://example.com/a"],
      state: "draft-ready" as const,
    };
    await upsertAdvisory(base);
    await upsertAdvisory({ ...base, state: "covered", coveredBy: "nginx-x" });
    const { rows } = await pool.query(
      `SELECT state, covered_by, length(title) AS title_length, reference_urls
         FROM check_research_advisories WHERE source = 'test' AND advisory_id = $1`,
      [advisoryId],
    );
    expect(rows).toEqual([
      {
        state: "covered",
        covered_by: "nginx-x",
        title_length: 300,
        reference_urls: ["https://example.com/a"],
      },
    ]);

    const runId = await startRun("manual", null);
    runIds.push(runId);
    await finishRun(runId, { status: "ok", advisoriesSeen: 3 });
    await finishRun(runId, { status: "failed", error: "late" });
    const run = await pool.query(
      "SELECT status, advisories_seen, error FROM check_research_runs WHERE id = $1",
      [runId],
    );
    expect(run.rows[0]).toEqual({
      status: "ok",
      advisories_seen: 3,
      error: null,
    });
  });
});
