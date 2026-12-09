import { describe, it, expect } from "vitest";
import { KNOWN_AUDIT_ACTIONS } from "@/lib/admin/audit-actions";
import { SCHEMA_STEPS, stepQueries } from "@/lib/database/schema/index.mjs";
import {
  lockPlan,
  splitSqlStatements,
} from "@/lib/database/schema/applied-probe.mjs";

const migration = await import("@/scripts/migrate/versions/2.0.0-to-3.0.0.mjs");

/**
 * The admin_audit_log event columns and their indexes, on both paths that
 * build a database: the boot steps and the 2.0.0 -> 3.0.0 migration. The
 * parity test compares names; this pins the definitions, because a default
 * that differs between the two paths would give a booted and a migrated
 * install different meanings for every row written before the upgrade.
 */

type Step = {
  id: string;
  sql?: string | string[];
  onError?: "ignore" | "warn" | "throw";
};
type ColumnEntry = { table: string; column: string; definition: string };
type IndexEntry = {
  name: string;
  table: string;
  columns: string;
  where?: string;
  unique?: boolean;
};

const COLUMNS: Array<[string, string]> = [
  ["actor_kind", "TEXT NOT NULL DEFAULT 'staff'"],
  ["subsystem", "TEXT"],
  ["severity", "TEXT NOT NULL DEFAULT 'info'"],
  ["actor_label", "VARCHAR(120)"],
  ["target_type", "TEXT"],
  ["target_ref", "VARCHAR(120)"],
  ["request_id", "VARCHAR(64)"],
  ["metadata", "JSONB"],
];

const INDEXES: IndexEntry[] = [
  {
    name: "idx_admin_audit_action_created",
    table: "admin_audit_log",
    columns: "action, created_at DESC",
  },
  {
    name: "idx_admin_audit_kind_created",
    table: "admin_audit_log",
    columns: "actor_kind, created_at DESC",
  },
  {
    name: "idx_admin_audit_attention",
    table: "admin_audit_log",
    columns: "created_at DESC",
    where: "severity <> 'info'",
  },
  {
    name: "idx_admin_audit_request_id",
    table: "admin_audit_log",
    columns: "request_id",
    where: "request_id IS NOT NULL",
  },
];

const steps = SCHEMA_STEPS as readonly Step[];
const stepIndex = (id: string) => steps.findIndex((s) => s.id === id);
const statementsOf = (id: string) =>
  stepQueries(steps[stepIndex(id)])
    .flatMap(splitSqlStatements)
    .map((s: string) => s.replace(/\s+/g, " "));

describe("admin_audit_log event columns: boot schema", () => {
  it("runs both steps right after the table and its target FK", () => {
    const fk = stepIndex("fk-admin-audit-target-user");
    expect(fk).toBeGreaterThan(stepIndex("admin-audit-log"));
    expect(stepIndex("admin-audit-log-event-columns")).toBe(fk + 1);
    expect(stepIndex("admin-audit-log-event-indexes")).toBe(fk + 2);
  });

  it("adds each column in its own ALTER with the exact definition", () => {
    expect(statementsOf("admin-audit-log-event-columns")).toEqual(
      COLUMNS.map(
        ([column, definition]) =>
          `ALTER TABLE admin_audit_log ADD COLUMN IF NOT EXISTS ${column} ${definition}`,
      ),
    );
  });

  it("creates the four indexes with their partial predicates verbatim", () => {
    expect(statementsOf("admin-audit-log-event-indexes")).toEqual(
      INDEXES.map(
        (i) =>
          `CREATE INDEX IF NOT EXISTS ${i.name} ON ${i.table}(${i.columns})${i.where ? ` WHERE ${i.where}` : ""}`,
      ),
    );
  });

  it("aborts the boot on a failed column, only warns on a failed index", () => {
    // The writer names these columns, so serving without them fails every
    // audited action; a missing index only makes the explorer slower.
    expect(steps[stepIndex("admin-audit-log-event-columns")].onError).toBe(
      undefined,
    );
    expect(steps[stepIndex("admin-audit-log-event-indexes")].onError).toBe(
      "warn",
    );
  });

  it("takes no lock on a restart once applied, and leaves no template in the SQL", () => {
    for (const id of [
      "admin-audit-log-event-columns",
      "admin-audit-log-event-indexes",
    ]) {
      const step = steps[stepIndex(id)];
      expect(lockPlan(step)).toBe("probed");
      expect(stepQueries(step).join("\n")).not.toContain("${");
    }
  });
});

describe("admin_audit_log user-kind backfill", () => {
  const sql = () =>
    statementsOf("admin-audit-log-user-kind-backfill").join("; ");

  it("runs after the columns exist, and never aborts the boot", () => {
    const at = stepIndex("admin-audit-log-user-kind-backfill");
    expect(at).toBeGreaterThan(stepIndex("admin-audit-log-event-columns"));
    expect(steps[at].onError).toBe("warn");
    expect(lockPlan(steps[at])).toBe("always");
  });

  // The column's default made every user row an older image wrote read as
  // staff, so account deletion kept and relabelled it instead of erasing it.
  it("moves exactly the names the registry files as a user's, and only from staff", () => {
    const userNames = Object.entries(KNOWN_AUDIT_ACTIONS)
      .filter(([, def]) => def.actor === "user")
      .map(([name]) => name)
      .sort();
    expect(userNames).toContain("scan.authenticated");
    expect(userNames).toContain("team_invite.sent");
    const listed = [...sql().matchAll(/'([a-z_.]+)'/g)]
      .map((m) => m[1])
      .filter((name) => name !== "user" && name !== "staff")
      .sort();
    expect(listed).toEqual(userNames);
    expect(sql()).toMatch(
      /^UPDATE admin_audit_log SET actor_kind = 'user' WHERE actor_kind = 'staff' AND action IN \(/,
    );
  });
});

describe("admin_audit_log event columns: 2.0.0 -> 3.0.0 migration", () => {
  const auditColumns = (entries: ColumnEntry[]) =>
    entries.filter((c) => c.table === "admin_audit_log");

  it("adds every column with the boot step's definition", () => {
    expect(
      auditColumns(migration.upgrade.addColumns as ColumnEntry[]).map((c) => [
        c.column,
        c.definition,
      ]),
    ).toEqual(COLUMNS);
  });

  it("adds every index with the boot step's columns and predicate", () => {
    const names = new Set(INDEXES.map((i) => i.name));
    expect(
      (migration.upgrade.addIndexes as IndexEntry[]).filter((i) =>
        names.has(i.name),
      ),
    ).toEqual(INDEXES);
  });

  it("downgrade drops every column and every index it added", () => {
    expect(
      (migration.downgrade.dropColumns as ColumnEntry[])
        .filter((c) => c.table === "admin_audit_log")
        .map((c) => c.column),
    ).toEqual(COLUMNS.map(([column]) => column));
    expect(migration.downgrade.dropIndexes).toEqual(
      expect.arrayContaining(INDEXES.map((i) => i.name)),
    );
  });

  it("says in the downgrade warning what the rollback deletes", () => {
    expect(migration.downgrade.description).toMatch(
      /what kind of actor wrote each audit row/,
    );
  });
});
