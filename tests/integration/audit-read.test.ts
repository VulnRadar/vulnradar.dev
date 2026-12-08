import { it, expect } from "vitest";
import pool from "@/lib/database/db";
import { parseAuditFilters } from "@/lib/audit/filters";
import {
  AUDIT_MAX_DEPTH,
  fetchAuditEntry,
  fetchAuditPage,
  readAuditStats,
} from "@/lib/audit/query";
import { describeIntegration, createUser, unique } from "./_db";

/**
 * The audit log's read API against a real PostgreSQL, with every kind of row
 * the log now holds: staff actions, a user's own actions, the system's and an
 * integration's. Whether a kind, an area or a person filter selects the right
 * rows, whether the bounded count really stops, and whether the tiles count
 * only their own kind are all answers Postgres gives, not a mock.
 *
 * admin_id is still NOT NULL until the actor-less work lands, so the system
 * and integration rows here carry an account id as a stand-in; what the
 * filters read is actor_kind.
 */

interface Seed {
  adminId: number;
  targetUserId?: number | null;
  action: string;
  actorKind?: string;
  severity?: string;
  ageHours?: number;
  requestId?: string | null;
  ip?: string;
  details?: string;
}

async function seed(row: Seed): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO admin_audit_log
       (admin_id, target_user_id, action, details, ip_address,
        actor_kind, severity, request_id, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
             NOW() - make_interval(hours => $9::int))
     RETURNING id`,
    [
      row.adminId,
      row.targetUserId ?? null,
      row.action,
      row.details ?? row.action,
      row.ip ?? "203.0.113.7",
      row.actorKind ?? "staff",
      row.severity ?? "info",
      row.requestId ?? null,
      row.ageHours ?? 0,
    ],
  );
  return rows[0].id;
}

function page(query: string, limit = 50, offset = 0) {
  const filter = parseAuditFilters(new URLSearchParams(query));
  if (!filter.ok) throw new Error(filter.error);
  return fetchAuditPage(filter, limit, offset);
}

const ids = (rows: Record<string, unknown>[]) =>
  rows.map((r) => r.id as number).sort((a, b) => a - b);

/** Every seeded row is scoped by this account, so other suites' rows never match. */
async function mixedLog() {
  const actor = await createUser({ role: "admin" });
  const subject = await createUser();
  const requestId = unique("req")
    .replace(/[^A-Za-z0-9._-]/g, "")
    .slice(0, 60);
  const staff = await seed({
    adminId: actor.id,
    targetUserId: subject.id,
    action: "set_role",
    requestId,
  });
  const user = await seed({
    adminId: subject.id,
    action: "team_invite.sent",
    actorKind: "user",
  });
  const system = await seed({
    adminId: actor.id,
    targetUserId: subject.id,
    action: "worker.failing",
    actorKind: "system",
    severity: "warning",
    requestId,
  });
  const integration = await seed({
    adminId: actor.id,
    targetUserId: subject.id,
    action: "billing.dispute_opened",
    actorKind: "integration",
    severity: "critical",
    ip: "198.51.100.23",
  });
  return { actor, subject, requestId, staff, user, system, integration };
}

describeIntegration("audit log read API", () => {
  it("filters by who acted", async () => {
    const log = await mixedLog();
    const scope = `userId=${log.subject.id}`;
    expect(ids((await page(`${scope}&actor=staff`)).rows)).toEqual([log.staff]);
    expect(ids((await page(`${scope}&actor=system,integration`)).rows)).toEqual(
      [log.system, log.integration].sort((a, b) => a - b),
    );
    expect(ids((await page(`${scope}&actor=user`)).rows)).toEqual([log.user]);
  });

  it("filters by severity, area and one event", async () => {
    const log = await mixedLog();
    const scope = `userId=${log.subject.id}`;
    expect(
      ids((await page(`${scope}&severity=warning,critical`)).rows),
    ).toEqual([log.system, log.integration].sort((a, b) => a - b));
    expect(ids((await page(`${scope}&subsystem=workers`)).rows)).toEqual([
      log.system,
    ]);
    expect(ids((await page(`${scope}&subsystem=roles`)).rows)).toEqual([
      log.staff,
    ]);
    expect(
      ids((await page(`${scope}&event=billing.dispute_opened`)).rows),
    ).toEqual([log.integration]);
  });

  it("finds a person as the actor or the target with userId", async () => {
    const log = await mixedLog();
    // The subject acted once (their own team invite) and was the target of
    // three rows: userId finds all four, targetUserId only the three.
    expect(ids((await page(`userId=${log.subject.id}`)).rows)).toEqual(
      [log.staff, log.user, log.system, log.integration].sort((a, b) => a - b),
    );
    expect((await page(`targetUserId=${log.subject.id}`)).total).toBe(3);
  });

  it("filters by request id and by IP", async () => {
    const log = await mixedLog();
    expect(
      ids((await page(`requestId=${encodeURIComponent(log.requestId)}`)).rows),
    ).toEqual([log.staff, log.system].sort((a, b) => a - b));
    expect(
      ids((await page(`userId=${log.subject.id}&ip=198.51.100.23`)).rows),
    ).toEqual([log.integration]);
  });

  it("searches only inside a window: an old row needs a range that reaches it", async () => {
    const admin = await createUser({ role: "admin" });
    const needle = unique("needle").replace(/[^a-z0-9]/g, "");
    const old = await seed({
      adminId: admin.id,
      action: "add_note",
      details: `Old note about ${needle}`,
      ageHours: 24 * 40,
    });
    const recent = await seed({
      adminId: admin.id,
      action: "add_note",
      details: `New note about ${needle}`,
    });

    const bounded = await page(`q=${needle}`);
    expect(ids(bounded.rows)).toEqual([recent]);
    const reaching = await page(`q=${needle}&range=90d`);
    expect(ids(reaching.rows)).toEqual([old, recent].sort((a, b) => a - b));
  });

  it("stops counting one past the deepest readable row and says so", async () => {
    const admin = await createUser({ role: "admin" });
    // Twenty days old, so the burst stays out of the week the tiles count.
    await pool.query(
      `INSERT INTO admin_audit_log (admin_id, action, details, created_at)
       SELECT $1, 'view_user_detail', 'bulk', NOW() - INTERVAL '20 days'
       FROM generate_series(1, 12000)`,
      [admin.id],
    );
    try {
      const result = await page(`adminId=${admin.id}`, 10);
      expect(result.total).toBe(AUDIT_MAX_DEPTH + 1);
      expect(result.totalCapped).toBe(true);
      expect(result.rows).toHaveLength(10);

      const exact = await page(
        `adminId=${admin.id}&to=${encodeURIComponent(new Date(Date.now() - 30 * 86_400_000).toISOString())}`,
      );
      expect(exact.total).toBe(0);
      expect(exact.totalCapped).toBe(false);
    } finally {
      await pool.query("DELETE FROM admin_audit_log WHERE admin_id = $1", [
        admin.id,
      ]);
    }
  });

  it("counts each tile over its own kind only", async () => {
    const before = await readAuditStats();
    await mixedLog();
    const after = await readAuditStats();
    // Other suites write rows too, so the assertions are on the delta. The
    // mixed log is one staff, one user, one system (warning) and one
    // integration (critical) row, three of them about an account.
    expect(after.last24h - before.last24h).toBe(4);
    expect(after.needsAttention7d - before.needsAttention7d).toBe(2);
    expect(after.staffActions7d - before.staffActions7d).toBe(1);
    expect(after.systemEvents7d - before.systemEvents7d).toBe(2);
    expect(after.userActions7d - before.userActions7d).toBe(1);
  });

  it("reads one entry with the rows that share its request id", async () => {
    const log = await mixedLog();
    const entry = await fetchAuditEntry(log.staff);
    expect(entry).toMatchObject({
      id: log.staff,
      action: "set_role",
      actor_kind: "staff",
      severity: "info",
      request_id: log.requestId,
      sameRequestCount: 2,
    });
    expect(await fetchAuditEntry(log.user)).toMatchObject({
      sameRequestCount: 0,
    });
    expect(await fetchAuditEntry(2147483647)).toBeNull();
  });
});
