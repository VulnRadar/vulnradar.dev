/**
 * Tests for lib/database/audit-log-archive.ts (AUDIT-010 admin-feature-gap:
 * archive-before-purge for admin_audit_log).
 */
import { describe, it, expect, vi } from "vitest";
import type { PoolClient } from "pg";
import {
  AUDIT_RETENTION_BATCH_SIZE,
  UNARCHIVED_AUDIT_EVENTS,
  ensureAuditLogArchiveTable,
  pruneExpiredAuditEvents,
  purgeExpiredAdminAuditLog,
} from "@/lib/database/audit-log-archive";
import { KNOWN_AUDIT_ACTIONS } from "@/lib/admin/audit-actions";

function fakeClient(rows: Record<string, unknown>[]) {
  const calls: { sql: string; params: unknown[] | undefined }[] = [];
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    calls.push({ sql: sql.trim(), params });
    return { rows };
  });
  return { query, calls } as unknown as PoolClient & {
    calls: typeof calls;
  };
}

describe("ensureAuditLogArchiveTable", () => {
  it("issues an idempotent CREATE TABLE IF NOT EXISTS with an index on purged_at", async () => {
    const client = fakeClient([]);
    await ensureAuditLogArchiveTable(client);

    expect(client.calls).toHaveLength(1);
    expect(client.calls[0].sql).toContain(
      "CREATE TABLE IF NOT EXISTS admin_audit_log_archive",
    );
    expect(client.calls[0].sql).toContain("CREATE INDEX IF NOT EXISTS");
    expect(client.calls[0].sql).toContain("purged_at");
  });
});

describe("purgeExpiredAdminAuditLog", () => {
  it("deletes and archives in one statement, the batch built from what the delete returned", async () => {
    const client = fakeClient([{ row_count: 3 }]);

    const purged = await purgeExpiredAdminAuditLog(client, 365);

    expect(purged).toBe(3);
    // One statement is the whole fix: a SELECT ahead of the DELETE is what let
    // two overlapping passes archive the same rows.
    expect(client.calls).toHaveLength(1);
    const { sql, params } = client.calls[0];
    expect(sql).toMatch(/^WITH purged AS \(\s*DELETE FROM admin_audit_log/);
    expect(sql).toContain("RETURNING *");
    expect(sql).toContain(
      "INSERT INTO admin_audit_log_archive (retention_days, row_count, rows)",
    );
    expect(sql).toMatch(/FROM purged\s+HAVING count\(\*\) > 0/);
    expect(sql).not.toContain("CREATE TABLE");
    expect(params).toEqual([
      365,
      UNARCHIVED_AUDIT_EVENTS,
      AUDIT_RETENTION_BATCH_SIZE,
    ]);
  });

  // F9: one statement used to move every expired row into one JSONB cell.
  it("moves full batches until one comes back short, one archive row each", async () => {
    const counts = [AUDIT_RETENTION_BATCH_SIZE, AUDIT_RETENTION_BATCH_SIZE, 7];
    const query = vi.fn(async () => ({
      rows: [{ row_count: counts.shift() }],
    }));
    const purged = await purgeExpiredAdminAuditLog(
      { query } as unknown as PoolClient,
      365,
    );
    expect(purged).toBe(2 * AUDIT_RETENTION_BATCH_SIZE + 7);
    expect(query).toHaveBeenCalledTimes(3);
  });

  it("archives only staff actions: the never-archived set is the platform events and the user actions", () => {
    expect(UNARCHIVED_AUDIT_EVENTS).toContain("worker.failing");
    expect(UNARCHIVED_AUDIT_EVENTS).toContain("security.login_locked");
    for (const [name, def] of Object.entries(KNOWN_AUDIT_ACTIONS)) {
      if (def.actor === "user") expect(UNARCHIVED_AUDIT_EVENTS).toContain(name);
      else expect(UNARCHIVED_AUDIT_EVENTS).not.toContain(name);
    }
    expect(UNARCHIVED_AUDIT_EVENTS).toContain("scan.authenticated");
    expect(UNARCHIVED_AUDIT_EVENTS).toContain("team_invite.sent");
    expect(new Set(UNARCHIVED_AUDIT_EVENTS).size).toBe(
      UNARCHIVED_AUDIT_EVENTS.length,
    );
  });

  it("reports zero when nothing expired and the statement inserted no batch", async () => {
    const client = fakeClient([]);
    await expect(purgeExpiredAdminAuditLog(client, 365)).resolves.toBe(0);
  });
});

describe("pruneExpiredAuditEvents", () => {
  function counting(rowCounts: number[]) {
    const calls: { sql: string; params: unknown[] | undefined }[] = [];
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push({ sql: sql.trim(), params });
      return { rows: [], rowCount: rowCounts.shift() ?? 0 };
    });
    return { client: { query } as unknown as PoolClient, calls };
  }

  it("deletes by ctid in batches, info on one window and the rest on the other, without archiving", async () => {
    const { client, calls } = counting([AUDIT_RETENTION_BATCH_SIZE, 12]);
    const deleted = await pruneExpiredAuditEvents(client, 90, 365);

    expect(deleted).toBe(AUDIT_RETENTION_BATCH_SIZE + 12);
    expect(calls).toHaveLength(2);
    const { sql, params } = calls[0];
    expect(sql).toMatch(
      /^DELETE FROM admin_audit_log\s+WHERE ctid = ANY\(ARRAY\(/,
    );
    expect(sql).toContain("action = ANY($1::text[])");
    expect(sql).toContain(
      "CASE WHEN severity = 'info' THEN $2::int ELSE $3::int END",
    );
    expect(sql).not.toContain("admin_audit_log_archive");
    expect(sql).toMatch(
      /id IS DISTINCT FROM \(\s*SELECT MAX\(id\) FROM admin_audit_log WHERE action = 'boot\.started'/,
    );
    expect(params).toEqual([
      UNARCHIVED_AUDIT_EVENTS,
      90,
      365,
      AUDIT_RETENTION_BATCH_SIZE,
    ]);
  });

  it("stops at the time budget and leaves the rest for the next pass", async () => {
    const { client, calls } = counting(
      Array(10).fill(AUDIT_RETENTION_BATCH_SIZE),
    );
    await pruneExpiredAuditEvents(client, 90, 365, -1);
    expect(calls).toHaveLength(1);
  });
});
