import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import pool from "@/lib/database/db";
import {
  _resetAuditWriterForTests,
  emitAuditEvent,
  flushAuditEvents,
  recordAuditEvent,
} from "@/lib/audit/record";
import { _resetAuditQueueForTests } from "@/lib/audit/queue";
import { runWithRequestId } from "@/lib/database/request-context";
import { createUser, describeIntegration, unique } from "./_db";

/**
 * The audit writer against the real table the boot schema builds.
 *
 * The unit tests fake the pool, which proves the writer sends thirteen
 * parameters and nothing about whether Postgres takes them: a JSONB column
 * answering a string, a foreign key refusing a gone account, a savepoint
 * keeping a caller's transaction alive. Those are asked here.
 *
 * The boot schema makes admin_id nullable, but the writer still has to skip
 * actor-less rows on a database that step has not reached, so the system and
 * integration cases work on either and put back what they found.
 */
interface AuditRowOut {
  admin_id: number | null;
  target_user_id: number | null;
  action: string;
  details: string | null;
  ip_address: string | null;
  actor_kind: string;
  subsystem: string | null;
  severity: string;
  actor_label: string | null;
  target_type: string | null;
  target_ref: string | null;
  request_id: string | null;
  metadata: Record<string, unknown> | null;
}

async function rowsWhere(
  sql: string,
  params: unknown[],
): Promise<AuditRowOut[]> {
  const { rows } = await pool.query<AuditRowOut>(
    `SELECT admin_id, target_user_id, action, details, ip_address, actor_kind,
            subsystem, severity, actor_label, target_type, target_ref,
            request_id, metadata
       FROM admin_audit_log WHERE ${sql} ORDER BY id`,
    params,
  );
  return rows;
}

async function adminIdNullable(): Promise<boolean> {
  const { rows } = await pool.query<{ is_nullable: string }>(
    `SELECT is_nullable FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'admin_audit_log'
        AND column_name = 'admin_id'`,
  );
  return rows[0]?.is_nullable === "YES";
}

beforeEach(() => {
  _resetAuditWriterForTests();
  _resetAuditQueueForTests();
});

describeIntegration("audit writer: rows with an acting account", () => {
  it("writes a staff row with every column, first five as before", async () => {
    const admin = await createUser({ role: "admin" });
    const target = await createUser();
    const marker = unique("staff");
    await recordAuditEvent({
      event: "disable_user",
      adminId: admin.id,
      targetUserId: target.id,
      details: `${marker} for ${target.email}`,
      ip: "203.0.113.7",
    });
    const [row] = await rowsWhere("details LIKE $1", [`${marker}%`]);
    expect(row).toMatchObject({
      admin_id: admin.id,
      target_user_id: target.id,
      action: "disable_user",
      ip_address: "203.0.113.7",
      actor_kind: "staff",
      subsystem: "status",
      severity: "warning",
      metadata: null,
    });
    expect(row.details).not.toContain(target.email);
  });

  it("files a team action as the user's own", async () => {
    const user = await createUser();
    const marker = unique("team");
    await recordAuditEvent({
      event: "team.renamed",
      adminId: user.id,
      details: marker,
    });
    const [row] = await rowsWhere("details = $1", [marker]);
    expect(row.actor_kind).toBe("user");
    expect(row.subsystem).toBe("data");
  });

  it("records the request id it was written under", async () => {
    const admin = await createUser({ role: "admin" });
    const marker = unique("req");
    await runWithRequestId(marker, () =>
      recordAuditEvent({ event: "export_data", adminId: admin.id }),
    );
    const rows = await rowsWhere("request_id = $1", [marker]);
    expect(rows).toHaveLength(1);
  });

  it("keeps the row when the target account no longer exists", async () => {
    const admin = await createUser({ role: "admin" });
    const gone = await createUser();
    await pool.query("DELETE FROM users WHERE id = $1", [gone.id]);
    const marker = unique("gone");
    await recordAuditEvent({
      event: "disable_user",
      adminId: admin.id,
      targetUserId: gone.id,
      details: marker,
    });
    const [row] = await rowsWhere("details = $1", [marker]);
    expect(row.target_user_id).toBeNull();
    expect(row.target_type).toBe("user");
    expect(row.target_ref).toBe(`user:${gone.id}`);
  });

  it("joins a caller's transaction without aborting it when the row fails", async () => {
    const client = await pool.connect();
    const marker = unique("tx");
    try {
      await client.query("BEGIN");
      // An acting account that does not exist: the foreign key refuses it.
      await recordAuditEvent(
        { event: "export_data", adminId: 2_000_000_000, details: marker },
        { client },
      );
      // Still usable: an aborted transaction would refuse this.
      const { rows } = await client.query<{ one: number }>("SELECT 1 AS one");
      expect(rows[0].one).toBe(1);
      const admin = await createUser({ role: "admin" });
      await recordAuditEvent(
        { event: "export_data", adminId: admin.id, details: marker },
        { client },
      );
      await client.query("COMMIT");
    } finally {
      client.release();
    }
    const rows = await rowsWhere("details = $1", [marker]);
    expect(rows).toHaveLength(1);
  });
});

describeIntegration("audit writer: system and integration rows", () => {
  let wasNullable = false;

  beforeAll(async () => {
    wasNullable = await adminIdNullable();
  });

  afterAll(async () => {
    if (!wasNullable) {
      await pool.query("DELETE FROM admin_audit_log WHERE admin_id IS NULL");
      await pool.query(
        "ALTER TABLE admin_audit_log ALTER COLUMN admin_id SET NOT NULL",
      );
    }
  });

  it("skips them while admin_id is NOT NULL, and does not throw", async () => {
    if (wasNullable) return;
    const marker = unique("skip");
    emitAuditEvent({
      event: "backup.failed",
      metadata: { jobId: marker, trigger: "manual" },
    });
    await expect(flushAuditEvents()).resolves.toBeUndefined();
    expect(await rowsWhere("metadata->>'jobId' = $1", [marker])).toEqual([]);
  });

  it("writes an integration row with its metadata as JSONB", async () => {
    await pool.query(
      "ALTER TABLE admin_audit_log ALTER COLUMN admin_id DROP NOT NULL",
    );
    _resetAuditWriterForTests();
    const user = await createUser();
    const eventId = unique("evt");
    emitAuditEvent({
      event: "billing.webhook_failed",
      actorLabel: "stripe",
      targetUserId: user.id,
      targetRef: eventId,
      metadata: { eventType: "invoice.paid", stripeEventId: eventId },
    });
    await flushAuditEvents();
    const [row] = await rowsWhere("metadata->>'stripeEventId' = $1", [eventId]);
    expect(row).toMatchObject({
      admin_id: null,
      target_user_id: user.id,
      actor_kind: "integration",
      subsystem: "subscriptions",
      severity: "critical",
      actor_label: "stripe",
      target_type: "stripe_event",
      target_ref: eventId,
      details: "Failed to handle the Stripe event invoice.paid",
      metadata: { eventType: "invoice.paid", stripeEventId: eventId },
    });
  });

  it("writes a 250-row burst as three statements", async () => {
    const spy = vi.spyOn(pool, "query");
    const marker = unique("burst");
    try {
      for (let i = 0; i < 250; i++) {
        emitAuditEvent({
          event: "backup.failed",
          metadata: { jobId: `${marker}-${i}`, trigger: marker },
        });
      }
      await flushAuditEvents();
      const statements = spy.mock.calls.filter(([sql]) =>
        String(sql).startsWith("INSERT INTO admin_audit_log"),
      );
      expect(statements).toHaveLength(3);
    } finally {
      spy.mockRestore();
    }
    const rows = await rowsWhere("metadata->>'trigger' = $1", [marker]);
    expect(rows).toHaveLength(250);
    expect(rows.every((r) => r.actor_kind === "system")).toBe(true);
  });
});
