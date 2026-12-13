import { it, expect } from "vitest";
import type { PoolClient } from "pg";
import pool from "@/lib/database/db";
import {
  SCHEMA_STEPS,
  isStepApplied,
  stepQueries,
} from "@/lib/database/schema/index.mjs";
import { describeIntegration, createUser } from "./_db";

/**
 * The admin_audit_log event columns and indexes against a real PostgreSQL:
 * the shape a fresh boot builds, the upgrade of a table that predates them
 * (rows already there, and an older image's five-column INSERT), a second
 * boot doing nothing, and the planner actually choosing each index. Every
 * one of those is a question about what PostgreSQL does with the DDL, which
 * a faked pool cannot answer.
 *
 * The upgrade case rebuilds the old shape inside a transaction on its own
 * client and rolls it back, so the shared database is left as the tier's
 * register() built it.
 */

type Step = { id: string; sql?: string | string[] };

const COLUMNS_STEP = (SCHEMA_STEPS as readonly Step[]).find(
  (s) => s.id === "admin-audit-log-event-columns",
)!;
const INDEXES_STEP = (SCHEMA_STEPS as readonly Step[]).find(
  (s) => s.id === "admin-audit-log-event-indexes",
)!;

const NEW_COLUMNS = [
  "actor_kind",
  "subsystem",
  "severity",
  "actor_label",
  "target_type",
  "target_ref",
  "request_id",
  "metadata",
];

const NEW_INDEXES = [
  "idx_admin_audit_action_created",
  "idx_admin_audit_kind_created",
  "idx_admin_audit_attention",
  "idx_admin_audit_request_id",
];

interface ColumnShape {
  column_name: string;
  data_type: string;
  character_maximum_length: number | null;
  is_nullable: string;
  column_default: string | null;
}

async function columnShapes(
  executor: Pick<PoolClient, "query"> = pool,
): Promise<ColumnShape[]> {
  const { rows } = await executor.query<ColumnShape>(
    `SELECT column_name, data_type, character_maximum_length, is_nullable, column_default
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'admin_audit_log'
        AND column_name::text = ANY($1::text[])
      ORDER BY array_position($1::text[], column_name::text)`,
    [NEW_COLUMNS],
  );
  return rows;
}

async function indexDefs(
  executor: Pick<PoolClient, "query"> = pool,
): Promise<Record<string, string>> {
  const { rows } = await executor.query<{
    indexname: string;
    indexdef: string;
  }>(
    `SELECT indexname, indexdef FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'admin_audit_log'
        AND indexname = ANY($1::text[])`,
    [NEW_INDEXES],
  );
  return Object.fromEntries(rows.map((r) => [r.indexname, r.indexdef]));
}

async function runSteps(client: PoolClient): Promise<void> {
  for (const step of [COLUMNS_STEP, INDEXES_STEP]) {
    for (const sql of stepQueries(step)) await client.query(sql);
  }
}

/** What an image older than these columns writes: the first five only. */
async function insertLegacyRow(
  executor: Pick<PoolClient, "query">,
  adminId: number,
): Promise<number> {
  const { rows } = await executor.query<{ id: number }>(
    `INSERT INTO admin_audit_log (admin_id, target_user_id, action, details, ip_address)
     VALUES ($1, NULL, 'user_role_changed', 'legacy row', '203.0.113.7')
     RETURNING id`,
    [adminId],
  );
  return rows[0].id;
}

async function eventFieldsOf(
  executor: Pick<PoolClient, "query">,
  id: number,
): Promise<Record<string, unknown>> {
  const { rows } = await executor.query(
    `SELECT ${NEW_COLUMNS.join(", ")} FROM admin_audit_log WHERE id = $1`,
    [id],
  );
  return rows[0];
}

const LEGACY_DEFAULTS = {
  actor_kind: "staff",
  subsystem: null,
  severity: "info",
  actor_label: null,
  target_type: null,
  target_ref: null,
  request_id: null,
  metadata: null,
};

function expectEventShape(shapes: ColumnShape[]): void {
  expect(
    shapes.map((c) => [
      c.column_name,
      c.data_type,
      c.character_maximum_length,
      c.is_nullable,
    ]),
  ).toEqual([
    ["actor_kind", "text", null, "NO"],
    ["subsystem", "text", null, "YES"],
    ["severity", "text", null, "NO"],
    ["actor_label", "character varying", 120, "YES"],
    ["target_type", "text", null, "YES"],
    ["target_ref", "character varying", 120, "YES"],
    ["request_id", "character varying", 64, "YES"],
    ["metadata", "jsonb", null, "YES"],
  ]);
  const defaults = Object.fromEntries(
    shapes.map((c) => [c.column_name, c.column_default]),
  );
  expect(defaults.actor_kind).toBe("'staff'::text");
  expect(defaults.severity).toBe("'info'::text");
}

function expectEventIndexes(defs: Record<string, string>): void {
  expect(Object.keys(defs).sort()).toEqual([...NEW_INDEXES].sort());
  expect(defs.idx_admin_audit_action_created).toMatch(
    /\(action, created_at DESC\)$/,
  );
  expect(defs.idx_admin_audit_kind_created).toMatch(
    /\(actor_kind, created_at DESC\)$/,
  );
  expect(defs.idx_admin_audit_attention).toMatch(
    /\(created_at DESC\) WHERE \(severity <> 'info'::text\)$/,
  );
  expect(defs.idx_admin_audit_request_id).toMatch(
    /\(request_id\) WHERE \(request_id IS NOT NULL\)$/,
  );
}

async function inRolledBackTransaction(
  body: (client: PoolClient) => Promise<void>,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await body(client);
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();
  }
}

describeIntegration("admin_audit_log event columns", () => {
  it("a fresh boot builds every column and index", async () => {
    expectEventShape(await columnShapes());
    expectEventIndexes(await indexDefs());
    expect(await isStepApplied(pool, COLUMNS_STEP)).toBe(true);
    expect(await isStepApplied(pool, INDEXES_STEP)).toBe(true);
  });

  it("an older image's five-column INSERT still works and reads as staff at info", async () => {
    const admin = await createUser();
    const id = await insertLegacyRow(pool, admin.id);
    expect(await eventFieldsOf(pool, id)).toEqual(LEGACY_DEFAULTS);
    await pool.query("DELETE FROM admin_audit_log WHERE id = $1", [id]);
  });

  it("upgrades a table that predates them, keeping the rows already there", async () => {
    const admin = await createUser();
    await inRolledBackTransaction(async (client) => {
      for (const name of NEW_INDEXES) {
        await client.query(`DROP INDEX IF EXISTS ${name}`);
      }
      for (const column of NEW_COLUMNS) {
        await client.query(
          `ALTER TABLE admin_audit_log DROP COLUMN IF EXISTS ${column}`,
        );
      }
      expect(await columnShapes(client)).toEqual([]);
      expect(await isStepApplied(client, COLUMNS_STEP)).toBe(false);
      expect(await isStepApplied(client, INDEXES_STEP)).toBe(false);

      const before = await insertLegacyRow(client, admin.id);
      await runSteps(client);

      expectEventShape(await columnShapes(client));
      expectEventIndexes(await indexDefs(client));
      expect(await eventFieldsOf(client, before)).toEqual(LEGACY_DEFAULTS);
      expect(await isStepApplied(client, COLUMNS_STEP)).toBe(true);
      expect(await isStepApplied(client, INDEXES_STEP)).toBe(true);
    });
    // The rollback put the table back the way the boot built it.
    expectEventShape(await columnShapes());
    expectEventIndexes(await indexDefs());
  });

  it("running the steps again changes nothing", async () => {
    await inRolledBackTransaction(async (client) => {
      const shapes = await columnShapes(client);
      const defs = await indexDefs(client);
      await runSteps(client);
      await runSteps(client);
      expect(await columnShapes(client)).toEqual(shapes);
      expect(await indexDefs(client)).toEqual(defs);
    });
  });

  it("the planner reaches each index for the query it exists for", async () => {
    const admin = await createUser();
    await inRolledBackTransaction(async (client) => {
      // Rows other suites left behind (system events are stored now that
      // admin_id can be NULL) would skew the mix the planner sees, so the
      // table holds only this seed until the rollback puts them back.
      await client.query("DELETE FROM admin_audit_log");
      // Enough rows, mostly ordinary ones, that every index is selective.
      await client.query(
        `INSERT INTO admin_audit_log (admin_id, action, actor_kind, severity, request_id)
         SELECT $1,
                'seed_action_' || (g % 40),
                CASE WHEN g % 50 = 0 THEN 'system' ELSE 'staff' END,
                CASE WHEN g % 60 = 0 THEN 'warning' ELSE 'info' END,
                CASE WHEN g % 70 = 0 THEN 'req-' || g ELSE NULL END
           FROM generate_series(1, 2000) AS g`,
        [admin.id],
      );
      await client.query("ANALYZE admin_audit_log");
      await client.query("SET LOCAL enable_seqscan = off");

      const planOf = async (sql: string) => {
        const { rows } = await client.query<{ "QUERY PLAN": string }>(
          `EXPLAIN ${sql}`,
        );
        return rows.map((r) => r["QUERY PLAN"]).join("\n");
      };

      expect(
        await planOf(
          "SELECT id FROM admin_audit_log WHERE action = 'seed_action_7' ORDER BY created_at DESC LIMIT 50",
        ),
      ).toContain("idx_admin_audit_action_created");
      expect(
        await planOf(
          "SELECT id FROM admin_audit_log WHERE actor_kind = 'system' ORDER BY created_at DESC LIMIT 50",
        ),
      ).toContain("idx_admin_audit_kind_created");
      expect(
        await planOf(
          "SELECT id FROM admin_audit_log WHERE severity <> 'info' ORDER BY created_at DESC LIMIT 50",
        ),
      ).toContain("idx_admin_audit_attention");
      expect(
        await planOf(
          "SELECT id FROM admin_audit_log WHERE request_id = 'req-700'",
        ),
      ).toContain("idx_admin_audit_request_id");
    });
  });
});
