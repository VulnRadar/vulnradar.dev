import { describe, it, expect, vi } from "vitest";
import { PLATFORM_AUDIT_EVENTS } from "@/lib/audit/registry";
import {
  SCRIPT_AUDIT_EVENTS,
  recordAuditEvent,
} from "../../../scripts/_lib/_lib.audit-event.mjs";

/**
 * The audit row db:restore and db:migrate write. They cannot import the app's
 * writer, so this pins the copy they carry to the registry and checks what
 * they send: a system row in the writer's column order, and nothing at all on
 * a database that cannot hold one.
 */

type Column = { column_name: string; is_nullable: string };

const READY: Column[] = [
  { column_name: "admin_id", is_nullable: "YES" },
  { column_name: "actor_kind", is_nullable: "NO" },
  { column_name: "metadata", is_nullable: "YES" },
];

function fakePool(columns: Column[] = READY, insertFails = false) {
  const inserts: { sql: string; params: unknown[] }[] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("information_schema.columns")) return { rows: columns };
    if (insertFails) throw new Error("permission denied");
    inserts.push({ sql, params });
    return { rows: [] };
  });
  return { pool: { query }, inserts };
}

describe("scripts' audit events", () => {
  it.each(Object.keys(SCRIPT_AUDIT_EVENTS))(
    "%s says what the registry says",
    (name) => {
      const script =
        SCRIPT_AUDIT_EVENTS[name as keyof typeof SCRIPT_AUDIT_EVENTS];
      const registered =
        PLATFORM_AUDIT_EVENTS[name as keyof typeof PLATFORM_AUDIT_EVENTS];
      expect(script).toEqual({
        subsystem: registered.subsystem,
        severity: registered.severity,
        sentence: registered.sentence,
      });
      expect(registered.actors).toContain("system");
    },
  );

  it("writes a system row in the writer's column order", async () => {
    const { pool, inserts } = fakePool();

    await expect(
      recordAuditEvent(
        {
          event: "backup.restored",
          actorLabel: "cli:db-restore",
          metadata: { file: "vulnradar-backup-1.sql.gz", rowsRestored: 12 },
        },
        { pool },
      ),
    ).resolves.toBe(true);

    expect(inserts).toHaveLength(1);
    expect(inserts[0].sql).toMatch(
      /^INSERT INTO admin_audit_log \(admin_id, target_user_id, action, details, ip_address, actor_kind, subsystem, severity, actor_label, target_type, target_ref, request_id, metadata\)/,
    );
    expect(inserts[0].params).toEqual([
      null,
      null,
      "backup.restored",
      "Restored the backup vulnradar-backup-1.sql.gz",
      null,
      "system",
      "backups",
      "warning",
      "cli:db-restore",
      null,
      null,
      null,
      JSON.stringify({ file: "vulnradar-backup-1.sql.gz", rowsRestored: 12 }),
    ]);
  });

  it.each([
    ["has no event columns yet", READY.slice(0, 1)],
    [
      "still has admin_id NOT NULL",
      [{ column_name: "admin_id", is_nullable: "NO" }, ...READY.slice(1)],
    ],
  ])(
    "writes nothing on a database whose audit table %s",
    async (_why, columns) => {
      const { pool, inserts } = fakePool(columns);

      await expect(
        recordAuditEvent(
          {
            event: "migrate.applied",
            actorLabel: "cli:db-migrate",
            metadata: { from: "2.0.0", to: "3.0.0", durationMs: 10 },
          },
          { pool },
        ),
      ).resolves.toBe(false);
      expect(inserts).toEqual([]);
    },
  );

  it("never throws into the restore or migration that already happened", async () => {
    const { pool } = fakePool(READY, true);

    await expect(
      recordAuditEvent(
        {
          event: "migrate.applied",
          actorLabel: "cli:db-migrate",
          metadata: { from: "2.0.0", to: "3.0.0", durationMs: 10 },
        },
        { pool },
      ),
    ).resolves.toBe(false);
  });
});
