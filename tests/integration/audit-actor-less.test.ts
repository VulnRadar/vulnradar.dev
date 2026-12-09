import { it, expect, beforeAll, afterAll } from "vitest";
import type { Pool, PoolClient } from "pg";
import pool from "@/lib/database/db";
import { deleteUserAccountData } from "@/lib/auth/account-deletion";
import { performDatabaseCleanup } from "@/lib/database/cleanup";
import {
  AUDIT_RETENTION_BATCH_SIZE,
  UNARCHIVED_AUDIT_EVENTS,
  pruneExpiredAuditEvents,
} from "@/lib/database/audit-log-archive";
import { listAuditLog } from "@/lib/audit/query";
import {
  SCHEMA_STEPS,
  isStepApplied,
  stepQueries,
} from "@/lib/database/schema/index.mjs";
import {
  describeIntegration,
  createUser,
  unique,
  setSettings,
  clearSettings,
} from "./_db";

/**
 * admin_audit_log rows without an acting account, against a real PostgreSQL.
 *
 * Whether a staff member's rows survive their account is the foreign key's
 * ON DELETE rule plus the deletion path's own detach, and which rows a
 * retention pass archives, deletes or keeps is a WHERE clause over severity,
 * age and event name. A faked pool answers all of that with whatever it was
 * told to, so every case here runs the real statements.
 *
 * The old-schema cases rebuild the NOT NULL and the CASCADE inside a
 * transaction on their own client and roll it back, so the shared database is
 * left as the tier's register() built it.
 */

type Step = { id: string };
const ADMIN_ID_STEP = (SCHEMA_STEPS as readonly Step[]).find(
  (s) => s.id === "fk-admin-audit-log-admin-id",
)!;
const USER_KIND_BACKFILL = (SCHEMA_STEPS as readonly Step[]).find(
  (s) => s.id === "admin-audit-log-user-kind-backfill",
)!;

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

async function deleteAccount(userId: number): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await deleteUserAccountData(client, userId);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** Three staff actions by `adminId` on `targetId`, marked so they can be found. */
async function seedStaffRows(
  executor: Pick<PoolClient, "query">,
  adminId: number,
  targetId: number,
  marker: string,
): Promise<void> {
  await executor.query(
    `INSERT INTO admin_audit_log (admin_id, target_user_id, action, details)
     SELECT $1::int, $2::int, 'disable_user', $3::text FROM generate_series(1, 3)`,
    [adminId, targetId, marker],
  );
}

async function rowsMarked(
  marker: string,
  executor: Pick<PoolClient, "query"> = pool,
) {
  const { rows } = await executor.query<{
    admin_id: number | null;
    actor_label: string | null;
  }>(
    "SELECT admin_id, actor_label FROM admin_audit_log WHERE details = $1 ORDER BY id",
    [marker],
  );
  return rows;
}

describeIntegration("admin_audit_log rows with no acting account", () => {
  it("has admin_id nullable with ON DELETE SET NULL after boot", async () => {
    const { rows } = await pool.query<{
      confdeltype: string;
      nullable: boolean;
    }>(
      `SELECT c.confdeltype,
              NOT a.attnotnull AS nullable
         FROM pg_constraint c
         JOIN pg_attribute a
           ON a.attrelid = c.conrelid AND a.attname = 'admin_id'
        WHERE c.conrelid = 'admin_audit_log'::regclass
          AND c.conname = 'fk_admin_audit_log_admin_id'`,
    );
    expect(rows).toEqual([{ confdeltype: "n", nullable: true }]);
    expect(await isStepApplied(pool, ADMIN_ID_STEP)).toBe(true);
  });

  it("takes a system row with no account, and refuses a kind or severity outside the sets", async () => {
    const marker = unique("system-row");
    await pool.query(
      `INSERT INTO admin_audit_log (admin_id, action, actor_kind, severity, details)
       VALUES (NULL, 'worker.failing', 'system', 'warning', $1)`,
      [marker],
    );
    expect(await rowsMarked(marker)).toEqual([
      { admin_id: null, actor_label: null },
    ]);

    for (const [kind, severity] of [
      ["robot", "info"],
      ["system", "loud"],
    ]) {
      await expect(
        pool.query(
          `INSERT INTO admin_audit_log (admin_id, action, actor_kind, severity)
           VALUES (NULL, 'worker.failing', $1, $2)`,
          [kind, severity],
        ),
      ).rejects.toMatchObject({ code: "23514" });
    }
    await pool.query("DELETE FROM admin_audit_log WHERE details = $1", [
      marker,
    ]);
  });

  it("keeps a deleted staff member's rows as 'Former staff member', and the list still returns them", async () => {
    const staff = await createUser({ role: "admin" });
    const member = await createUser();
    const marker = unique("former-staff");
    await seedStaffRows(pool, staff.id, member.id, marker);

    await deleteAccount(staff.id);

    expect(await rowsMarked(marker)).toEqual(
      Array(3).fill({ admin_id: null, actor_label: "Former staff member" }),
    );
    const listed = await listAuditLog(
      new URLSearchParams(`targetUserId=${member.id}&limit=10`),
    );
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.body.total).toBe(3);
    expect(listed.body.logs).toEqual(
      Array(3).fill(
        expect.objectContaining({
          action: "disable_user",
          admin_id: null,
          admin_email: null,
          actor_label: "Former staff member",
        }),
      ),
    );
    // Nothing in the row still names the person: no address, no id.
    const { rows } = await pool.query(
      "SELECT row_to_json(al)::text AS row FROM admin_audit_log al WHERE details = $1",
      [marker],
    );
    for (const { row } of rows as { row: string }[]) {
      expect(row).not.toContain(staff.email);
      expect(row).not.toContain(`"admin_id":${staff.id}`);
    }

    await pool.query("DELETE FROM admin_audit_log WHERE details = $1", [
      marker,
    ]);
    await pool.query("DELETE FROM users WHERE id = $1", [member.id]);
  });

  it("erases what the deleted account did as a user, as the cascade always did", async () => {
    const person = await createUser();
    const marker = unique("own-user-rows");
    await pool.query(
      `INSERT INTO admin_audit_log (admin_id, target_user_id, action, actor_kind, details, ip_address)
       VALUES ($1, $1, 'scan.authenticated', 'user', $2, '203.0.113.7')`,
      [person.id, marker],
    );

    await deleteAccount(person.id);

    expect(await rowsMarked(marker)).toEqual([]);
  });

  // 3.9.x wrote these with the five-column INSERT, so the column's default
  // filed them as staff: deletion kept them as "Former staff member" rows.
  it("erases the user rows an older version wrote, once the boot backfill has run", async () => {
    const person = await createUser();
    const marker = unique("pre-upgrade-user-rows");
    for (const action of ["scan.authenticated", "team_invite.sent"]) {
      await pool.query(
        `INSERT INTO admin_audit_log (admin_id, target_user_id, action, details, ip_address)
         VALUES ($1, $1, $2, $3, '203.0.113.8')`,
        [person.id, action, marker],
      );
    }
    for (const sql of stepQueries(USER_KIND_BACKFILL)) await pool.query(sql);

    await deleteAccount(person.id);

    expect(await rowsMarked(marker)).toEqual([]);
  });

  it("keeps the account.self_deleted row the delete route writes in the same transaction", async () => {
    const person = await createUser();
    const marker = unique("self-deleted");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO admin_audit_log (admin_id, target_user_id, action, actor_kind, details)
         VALUES ($1, $1, 'account.self_deleted', 'user', $2)`,
        [person.id, marker],
      );
      await deleteUserAccountData(client, person.id);
      await client.query("COMMIT");
    } finally {
      client.release();
    }

    expect(await rowsMarked(marker)).toEqual([
      { admin_id: null, actor_label: null },
    ]);
    await pool.query("DELETE FROM admin_audit_log WHERE details = $1", [
      marker,
    ]);
  });

  it("clears the IP address on a deleted staff member's rows", async () => {
    const staff = await createUser({ role: "admin" });
    const member = await createUser();
    const marker = unique("former-staff-ip");
    await pool.query(
      `INSERT INTO admin_audit_log (admin_id, target_user_id, action, actor_kind, details, ip_address)
       VALUES ($1, $2, 'disable_user', 'staff', $3, '203.0.113.9')`,
      [staff.id, member.id, marker],
    );

    await deleteAccount(staff.id);

    const { rows } = await pool.query<{ ip_address: string | null }>(
      "SELECT ip_address FROM admin_audit_log WHERE details = $1",
      [marker],
    );
    expect(rows).toEqual([{ ip_address: null }]);
    await pool.query("DELETE FROM admin_audit_log WHERE details = $1", [
      marker,
    ]);
    await pool.query("DELETE FROM users WHERE id = $1", [member.id]);
  });

  it("keeps the rows through the foreign key alone, for a path that bypasses the deletion code", async () => {
    const staff = await createUser({ role: "admin" });
    const member = await createUser();
    const marker = unique("fk-only");
    await seedStaffRows(pool, staff.id, member.id, marker);

    await pool.query("DELETE FROM users WHERE id = $1", [staff.id]);

    expect(await rowsMarked(marker)).toEqual(
      Array(3).fill({ admin_id: null, actor_label: null }),
    );
    await pool.query("DELETE FROM admin_audit_log WHERE details = $1", [
      marker,
    ]);
    await pool.query("DELETE FROM users WHERE id = $1", [member.id]);
  });

  it("keeps the rows through the explicit detach alone, on a database whose key still cascades", async () => {
    const staff = await createUser({ role: "admin" });
    const member = await createUser();
    const marker = unique("detach-only");
    await inRolledBackTransaction(async (client) => {
      await client.query(`
        ALTER TABLE admin_audit_log
          DROP CONSTRAINT fk_admin_audit_log_admin_id,
          ADD CONSTRAINT admin_audit_log_admin_id_fkey
            FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE CASCADE`);
      await seedStaffRows(client, staff.id, member.id, marker);

      await deleteUserAccountData(client, staff.id);

      expect(await rowsMarked(marker, client)).toEqual(
        Array(3).fill({ admin_id: null, actor_label: "Former staff member" }),
      );
    });
    await pool.query("DELETE FROM users WHERE id = ANY($1::int[])", [
      [staff.id, member.id],
    ]);
  });

  it("still deletes the account where admin_id is NOT NULL, and the old cascade takes the rows", async () => {
    const staff = await createUser({ role: "admin" });
    const member = await createUser();
    const marker = unique("not-null");
    await inRolledBackTransaction(async (client) => {
      await client.query("DELETE FROM admin_audit_log WHERE admin_id IS NULL");
      await client.query(`
        ALTER TABLE admin_audit_log
          DROP CONSTRAINT fk_admin_audit_log_admin_id,
          ADD CONSTRAINT admin_audit_log_admin_id_fkey
            FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE CASCADE,
          ALTER COLUMN admin_id SET NOT NULL`);
      expect(await isStepApplied(client, ADMIN_ID_STEP)).toBe(false);
      await seedStaffRows(client, staff.id, member.id, marker);

      // The savepoint absorbs the 23502 and the transaction carries on.
      await deleteUserAccountData(client, staff.id);

      const gone = await client.query("SELECT 1 FROM users WHERE id = $1", [
        staff.id,
      ]);
      expect(gone.rowCount).toBe(0);
      expect(await rowsMarked(marker, client)).toEqual([]);
    });
    await pool.query("DELETE FROM users WHERE id = ANY($1::int[])", [
      [staff.id, member.id],
    ]);
  });

  it("shows a reader without VIEW_AUDIT_LOG the system events and none of the staff actions", async () => {
    const staff = await createUser({ role: "admin" });
    const marker = unique("scope");
    await pool.query(
      `INSERT INTO admin_audit_log (admin_id, target_user_id, action, actor_kind, details)
       VALUES ($1, $1, 'disable_user', 'staff', $2),
              (NULL, $1, 'security.login_locked', 'system', $2)`,
      [staff.id, marker],
    );

    const events = await listAuditLog(
      new URLSearchParams(`targetUserId=${staff.id}`),
      "events",
    );
    const all = await listAuditLog(
      new URLSearchParams(`targetUserId=${staff.id}`),
      "all",
    );
    expect(events.ok && events.body.logs.map((l) => l.action)).toEqual([
      "security.login_locked",
    ]);
    expect(all.ok && all.body.logs.map((l) => l.action).sort()).toEqual([
      "disable_user",
      "security.login_locked",
    ]);

    await pool.query("DELETE FROM admin_audit_log WHERE details = $1", [
      marker,
    ]);
    await pool.query("DELETE FROM users WHERE id = $1", [staff.id]);
  });

  it("gives that reader no way to find an account by address, and masks the one a row names", async () => {
    const person = await createUser();
    const marker = unique("scope-search");
    await pool.query(
      `INSERT INTO admin_audit_log (admin_id, target_user_id, action, actor_kind, details)
       VALUES (NULL, $1, 'security.login_locked', 'system', $2)`,
      [person.id, marker],
    );
    const search = (scope: "all" | "events") =>
      listAuditLog(new URLSearchParams({ q: person.email }), scope);

    const all = await search("all");
    expect(all.ok && all.body.logs.map((l) => l.details)).toEqual([marker]);
    const events = await search("events");
    expect(events.ok && events.body.logs).toEqual([]);

    const listed = await listAuditLog(
      new URLSearchParams(`targetUserId=${person.id}`),
      "events",
    );
    expect(JSON.stringify(listed)).not.toContain(person.email);
    expect(listed.ok && listed.body.logs[0]).toMatchObject({
      target_email: expect.stringMatching(/^[^@]+\*+[^@]*@example\.test$/),
      target_name: null,
    });

    await pool.query("DELETE FROM admin_audit_log WHERE details = $1", [
      marker,
    ]);
    await pool.query("DELETE FROM users WHERE id = $1", [person.id]);
  });
});

describeIntegration("admin_audit_log retention by class", () => {
  const marker = unique("retention");
  let staffId: number;

  beforeAll(async () => {
    await setSettings({
      CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS: 365,
      CLEANUP_SYSTEM_EVENTS_RETENTION_DAYS: 90,
    });
    staffId = (await createUser({ role: "admin" })).id;
  });

  afterAll(async () => {
    await pool.query("DELETE FROM admin_audit_log WHERE details LIKE $1", [
      `${marker}%`,
    ]);
    await pool.query("DELETE FROM users WHERE id = $1", [staffId]);
    await clearSettings();
  });

  it("keeps the newest boot.started row past its window so the next boot can read the version", async () => {
    await pool.query(
      `INSERT INTO admin_audit_log (admin_id, action, actor_kind, severity, details, metadata, created_at)
       VALUES (NULL, 'boot.started', 'system', 'info', $1, '{"appVersion":"3.9.0"}', NOW() - INTERVAL '200 days'),
              (NULL, 'boot.started', 'system', 'info', $2, '{"appVersion":"3.9.1"}', NOW() - INTERVAL '150 days')`,
      [`${marker}:boot-old`, `${marker}:boot-newest`],
    );

    await pruneExpiredAuditEvents(pool, 90, 365);

    const left = await pool.query<{ details: string }>(
      "SELECT details FROM admin_audit_log WHERE details LIKE $1 AND action = 'boot.started'",
      [`${marker}:boot-%`],
    );
    expect(left.rows.map((r) => r.details)).toEqual([`${marker}:boot-newest`]);
  });

  it("archives staff actions on the staff window and deletes events by severity without archiving", async () => {
    const insert = (sql: string, params: unknown[] = []) =>
      pool.query(sql, params);
    // Three staff actions past 365 days: archived, then deleted.
    await insert(
      `INSERT INTO admin_audit_log (admin_id, action, details, created_at)
       SELECT $1::int, 'disable_user', $2::text, NOW() - INTERVAL '400 days'
         FROM generate_series(1, 3)`,
      [staffId, `${marker}:staff`],
    );
    // 2,000 routine system events past 90 days: deleted, never archived.
    await insert(
      `INSERT INTO admin_audit_log (admin_id, action, actor_kind, severity, details, created_at)
       SELECT NULL, 'worker.recovered', 'system', 'info', $1::text, NOW() - INTERVAL '120 days'
         FROM generate_series(1, 2000)`,
      [`${marker}:old-info`],
    );
    // Inside their windows: a 40-day info row and a 200-day warning row stay.
    await insert(
      `INSERT INTO admin_audit_log (admin_id, action, actor_kind, severity, details, created_at)
       VALUES (NULL, 'worker.recovered', 'system', 'info', $1, NOW() - INTERVAL '40 days'),
              (NULL, 'worker.failing', 'system', 'warning', $2, NOW() - INTERVAL '200 days'),
              (NULL, 'worker.failing', 'system', 'warning', $3, NOW() - INTERVAL '400 days')`,
      [
        `${marker}:fresh-info`,
        `${marker}:kept-warning`,
        `${marker}:old-warning`,
      ],
    );
    const since = (await pool.query<{ now: Date }>("SELECT NOW() AS now"))
      .rows[0].now;

    const stats = await performDatabaseCleanup();

    const remaining = async (suffix: string) =>
      (
        await pool.query<{ n: number }>(
          "SELECT COUNT(*)::int AS n FROM admin_audit_log WHERE details = $1",
          [`${marker}:${suffix}`],
        )
      ).rows[0].n;
    expect(await remaining("staff")).toBe(0);
    expect(await remaining("old-info")).toBe(0);
    expect(await remaining("old-warning")).toBe(0);
    expect(await remaining("fresh-info")).toBe(1);
    expect(await remaining("kept-warning")).toBe(1);
    expect(stats.oldSystemEvents).toBeGreaterThanOrEqual(2001);

    const archived = await pool.query<{ action: string; details: string }>(
      `SELECT e->>'action' AS action, e->>'details' AS details
         FROM admin_audit_log_archive a, jsonb_array_elements(a.rows) AS e
        WHERE a.purged_at >= $1`,
      [since],
    );
    expect(
      archived.rows.filter((r) => r.details === `${marker}:staff`),
    ).toHaveLength(3);
    expect(
      archived.rows.filter((r) => UNARCHIVED_AUDIT_EVENTS.includes(r.action)),
    ).toEqual([]);
  });

  it("deletes a backlog larger than one batch in more than one statement", async () => {
    await pool.query(
      `INSERT INTO admin_audit_log (admin_id, action, actor_kind, severity, details, created_at)
       SELECT NULL, 'worker.recovered', 'system', 'info', $1::text, NOW() - INTERVAL '120 days'
         FROM generate_series(1, $2::int)`,
      [`${marker}:backlog`, AUDIT_RETENTION_BATCH_SIZE + 1],
    );
    let statements = 0;
    const counted = {
      query: (...args: Parameters<Pool["query"]>) => {
        statements += 1;
        return pool.query(...args);
      },
    } as unknown as Pool;

    const deleted = await pruneExpiredAuditEvents(counted, 90, 365);

    expect(deleted).toBeGreaterThanOrEqual(AUDIT_RETENTION_BATCH_SIZE + 1);
    expect(statements).toBeGreaterThan(1);
    const { rows } = await pool.query<{ n: number }>(
      "SELECT COUNT(*)::int AS n FROM admin_audit_log WHERE details = $1",
      [`${marker}:backlog`],
    );
    expect(rows[0].n).toBe(0);
  });
});
