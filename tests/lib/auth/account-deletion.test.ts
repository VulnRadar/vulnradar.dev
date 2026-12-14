import { describe, it, expect, vi, beforeEach } from "vitest";
import type { PoolClient } from "pg";
import { deleteUserAccountData } from "@/lib/auth/account-deletion";
import { TeamOwnershipBlockedError } from "@/lib/auth/team-ownership-guard";

/**
 * Direct tests for the shared deletion sequence app/api/v3/admin/route.ts's
 * delete_account handler and app/api/v3/account/delete/route.ts both call --
 * see that module's own doc comment for why this used to be two
 * independently-maintained lists. These tests exercise the function in
 * isolation, against a fake PoolClient, so both routes' own tests only need
 * to confirm they call it and handle the transaction around it.
 */
describe("deleteUserAccountData", () => {
  const mockQuery = vi.fn();
  const fakeClient = { query: mockQuery } as unknown as PoolClient;

  beforeEach(() => {
    mockQuery.mockReset();
    // The sequence reads the account's email address (to purge email_logs,
    // which has no user_id) just before deleting the users row, so the fake
    // client has to answer that one query with a real row.
    mockQuery.mockImplementation(async (sql: string) =>
      String(sql).startsWith("SELECT email, email_verified_at FROM users")
        ? {
            rows: [
              {
                email: "gone@example.com",
                email_verified_at: new Date("2026-01-01T00:00:00Z"),
              },
            ],
          }
        : { rows: [] },
    );
  });

  // The DELETE FROM teams below took every member's team with the owner.
  it("refuses before any DELETE while the account owns a team with other members", async () => {
    mockQuery.mockImplementation(async (sql: string) =>
      sql.startsWith("SELECT id FROM teams")
        ? { rows: [{ id: 3 }] }
        : sql.includes("JOIN team_members m")
          ? { rows: [{ id: 3, name: "Kettle Labs", memberCount: 2 }] }
          : { rows: [] },
    );
    const err = await deleteUserAccountData(fakeClient, 11).catch((e) => e);
    expect(err).toBeInstanceOf(TeamOwnershipBlockedError);
    expect(err.teams).toEqual([{ id: 3, name: "Kettle Labs", memberCount: 2 }]);
    const sqls = mockQuery.mock.calls.map(([sql]) => sql as string);
    expect(sqls).toHaveLength(2);
    expect(sqls.some((sql) => /^(DELETE|UPDATE)/.test(sql))).toBe(false);
  });

  it("checks the teams first, under the lock", async () => {
    await deleteUserAccountData(fakeClient, 11);
    expect(mockQuery.mock.calls[0][0]).toMatch(
      /^SELECT id FROM teams WHERE owner_id = \$1 .*FOR UPDATE$/,
    );
  });

  it("deletes the user row last, after every other statement", async () => {
    await deleteUserAccountData(fakeClient, 11);
    const calls = mockQuery.mock.calls;
    const [lastSql, lastParams] = calls[calls.length - 1];
    expect(lastSql).toBe("DELETE FROM users WHERE id = $1");
    expect(lastParams).toEqual([11]);
  });

  it("touches every table a real account can have data in", async () => {
    await deleteUserAccountData(fakeClient, 11);
    const sqls = mockQuery.mock.calls.map(([sql]) => sql as string);

    const expectedTables = [
      "sessions",
      "password_reset_tokens",
      "email_verification_tokens",
      "email_2fa_codes",
      "device_trust",
      "api_usage",
      "api_keys",
      "scan_tags",
      "scheduled_scans",
      "scan_history",
      "webhooks",
      "discord_connections",
      "billing_history",
      "gifted_subscriptions",
      "team_members",
      "team_invites",
      "teams",
      "notification_preferences",
      "security_alerts",
      "staff_activity",
      "data_requests",
      "scan_finding_feedback",
      "email_logs",
      "user_badges",
      "admin_user_notes",
      "admin_audit_log",
      "broadcast_recipients",
    ];
    for (const table of expectedTables) {
      expect(
        sqls.some((sql) => sql.includes(table)),
        `expected a statement referencing "${table}"`,
      ).toBe(true);
    }
  });

  it("de-identifies admin_audit_log entries targeting this user instead of deleting them", async () => {
    // The privacy policy's Data Retention section documents this exact
    // behavior: the audit log is a permanent accountability record, so a
    // deleted account's entries lose the link back to them (target_user_id
    // -> NULL) rather than disappearing outright.
    await deleteUserAccountData(fakeClient, 11);
    const call = mockQuery.mock.calls.find(([sql]) =>
      (sql as string).includes("admin_audit_log"),
    );
    expect(call?.[0]).toMatch(/^UPDATE admin_audit_log SET target_user_id/);
    expect(call?.[0]).not.toMatch(/^DELETE/);
    expect(call?.[1]).toEqual([11]);
  });

  // RF10: a deleted referrer's unpaid rewards are forfeited through the
  // ledger, and the click counts keyed by their code go.
  it("forfeits the referrer's unpaid rewards and removes their click counts", async () => {
    const base = mockQuery.getMockImplementation()!;
    mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.trimStart().startsWith("SELECT id, state FROM referrals")) {
        return { rows: [{ id: "5", state: "pending_payout" }] };
      }
      if (sql.startsWith("SELECT state FROM referrals")) {
        return { rows: [{ state: "pending_payout" }] };
      }
      if (sql.includes("INSERT INTO referral_events")) {
        return { rows: [{ id: 1 }] };
      }
      return base(sql, params);
    });
    await deleteUserAccountData(fakeClient, 11);
    const calls = mockQuery.mock.calls as [string, unknown[]][];
    const select = calls.find(([sql]) =>
      sql.trimStart().startsWith("SELECT id, state FROM referrals"),
    );
    expect(select?.[0]).toMatch(/referrer_user_id = \$1/);
    expect(select?.[0]).toMatch(/'signed_up', 'converted', 'pending_payout'/);
    const event = calls.find(([sql]) =>
      sql.includes("INSERT INTO referral_events"),
    );
    expect(event?.[1]).toEqual([
      5,
      "pending_payout",
      "rejected",
      "system",
      null,
      null,
      "referrer_deleted",
      null,
    ]);
    const update = calls.find(([sql]) =>
      sql.trimStart().startsWith("UPDATE referrals"),
    );
    expect(update?.[1]).toEqual([5, "rejected", "referrer_deleted"]);
    const clicks = calls.findIndex(([sql]) =>
      sql.startsWith("DELETE FROM referral_click_days"),
    );
    expect(clicks).toBeGreaterThanOrEqual(0);
    expect(calls[clicks][1]).toEqual([11]);
    expect(clicks).toBeLessThan(
      calls.findIndex(([sql]) => sql === "DELETE FROM users WHERE id = $1"),
    );
  });

  // F1: admin_id was ON DELETE CASCADE, so erasing a staff member erased the
  // record of everything they had done to other accounts.
  it("labels the staff member's own rows and detaches them inside a savepoint before the user row goes", async () => {
    await deleteUserAccountData(fakeClient, 11);
    const sqls = mockQuery.mock.calls.map(([sql]) => sql as string);
    const label = sqls.indexOf(
      "UPDATE admin_audit_log SET actor_label = 'Former staff member', ip_address = NULL WHERE admin_id = $1 AND actor_kind = 'staff'",
    );
    const savepoint = sqls.indexOf("SAVEPOINT audit_detach");
    const detach = sqls.indexOf(
      "UPDATE admin_audit_log SET admin_id = NULL WHERE admin_id = $1",
    );
    const release = sqls.indexOf("RELEASE SAVEPOINT audit_detach");
    const deleteUser = sqls.indexOf("DELETE FROM users WHERE id = $1");
    expect(label).toBeGreaterThanOrEqual(0);
    expect([label, savepoint, detach, release, deleteUser]).toEqual(
      [label, savepoint, detach, release, deleteUser].sort((a, b) => a - b),
    );
    expect(new Set([label, savepoint, detach, release]).size).toBe(4);
    // The label is the whole attribution: no address, no id.
    expect(sqls[label]).not.toMatch(/email|@|\$2/);
    // The account's own user-kind rows go before the detach, as the cascade
    // always took them: only staff rows are kept.
    const ownRows = sqls.indexOf(
      "DELETE FROM admin_audit_log WHERE admin_id = $1 AND actor_kind = 'user' AND action <> 'account.self_deleted'",
    );
    expect(ownRows).toBeGreaterThanOrEqual(0);
    expect(ownRows).toBeLessThan(detach);
  });

  it("still deletes the account when admin_id is still NOT NULL on this database", async () => {
    const base = mockQuery.getMockImplementation()!;
    mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.startsWith("UPDATE admin_audit_log SET admin_id = NULL")) {
        throw Object.assign(new Error("null value in column"), {
          code: "23502",
        });
      }
      return base(sql, params);
    });
    await deleteUserAccountData(fakeClient, 11);
    const sqls = mockQuery.mock.calls.map(([sql]) => sql as string);
    expect(sqls).toContain("ROLLBACK TO SAVEPOINT audit_detach");
    expect(sqls).not.toContain("RELEASE SAVEPOINT audit_detach");
    expect(sqls[sqls.length - 1]).toBe("DELETE FROM users WHERE id = $1");
  });

  it("does not absorb any other failure of the detach", async () => {
    const base = mockQuery.getMockImplementation()!;
    mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.startsWith("UPDATE admin_audit_log SET admin_id = NULL")) {
        throw Object.assign(new Error("deadlock detected"), { code: "40P01" });
      }
      return base(sql, params);
    });
    await expect(deleteUserAccountData(fakeClient, 11)).rejects.toThrow(
      "deadlock detected",
    );
    const sqls = mockQuery.mock.calls.map(([sql]) => sql as string);
    expect(sqls).toContain("ROLLBACK TO SAVEPOINT audit_detach");
    expect(sqls).not.toContain("DELETE FROM users WHERE id = $1");
  });

  it("nulls security_alerts.resolved_by and system_settings.updated_by before deleting the user, not via CASCADE", async () => {
    await deleteUserAccountData(fakeClient, 11);
    const calls = mockQuery.mock.calls;
    const nullResolvedByIndex = calls.findIndex(
      ([sql]) =>
        sql ===
        "UPDATE security_alerts SET resolved_by = NULL WHERE resolved_by = $1",
    );
    const nullUpdatedByIndex = calls.findIndex(
      ([sql]) =>
        sql ===
        "UPDATE system_settings SET updated_by = NULL WHERE updated_by = $1",
    );
    const deleteUsersIndex = calls.findIndex(
      ([sql]) => sql === "DELETE FROM users WHERE id = $1",
    );
    expect(nullResolvedByIndex).toBeGreaterThanOrEqual(0);
    expect(nullUpdatedByIndex).toBeGreaterThanOrEqual(0);
    expect(calls[nullResolvedByIndex][1]).toEqual([11]);
    expect(calls[nullUpdatedByIndex][1]).toEqual([11]);
    expect(nullResolvedByIndex).toBeLessThan(deleteUsersIndex);
    expect(nullUpdatedByIndex).toBeLessThan(deleteUsersIndex);
  });

  it("nulls broadcast_messages.sent_by (plain FK) but not created_by (schema-level ON DELETE SET NULL)", async () => {
    await deleteUserAccountData(fakeClient, 11);
    const sqls = mockQuery.mock.calls.map(([sql]) => sql as string);
    // sent_by has no ON DELETE, so it must be app-nulled before DELETE FROM users.
    expect(
      sqls.some((sql) =>
        /UPDATE broadcast_messages SET sent_by = NULL/i.test(sql),
      ),
    ).toBe(true);
    // created_by is handled at the schema level, never app-nulled here.
    expect(
      sqls.some((sql) => /broadcast_messages SET created_by/i.test(sql)),
    ).toBe(false);
  });

  it("nulls sessions.impersonated_by so deleting an admin mid-impersonation doesn't FK-violate", async () => {
    await deleteUserAccountData(fakeClient, 11);
    const sqls = mockQuery.mock.calls.map(([sql]) => sql as string);
    expect(
      sqls.some((sql) =>
        /UPDATE sessions SET impersonated_by = NULL/i.test(sql),
      ),
    ).toBe(true);
  });

  it("scopes every statement to the given userId", async () => {
    await deleteUserAccountData(fakeClient, 42);
    // Three tables have no user_id column at all, so their purge is keyed by
    // the account's address instead: the mail we sent them, the contact forms
    // they submitted (the landing form takes messages from people with no
    // account), and staff invites addressed to them. Everything else must be
    // scoped by the id, or the sequence could delete someone else's data.
    const ADDRESS_KEYED = /email_logs|contact_submissions|staff_invites/;
    for (const [sql, params] of mockQuery.mock.calls) {
      // Savepoint control statements carry no data and no parameters.
      if (/^(SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT) /.test(sql)) {
        expect(params).toBeUndefined();
        continue;
      }
      if (ADDRESS_KEYED.test(String(sql))) {
        expect(params).toEqual(["gone@example.com"]);
        continue;
      }
      expect(params).toEqual([42]);
    }
  });

  it("propagates a mid-sequence query failure instead of swallowing it", async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    mockQuery.mockRejectedValueOnce(new Error("still connected"));
    await expect(deleteUserAccountData(fakeClient, 11)).rejects.toThrow(
      "still connected",
    );
  });
});

describe("deleteUserAccountData: tables with no cascading link to the account", () => {
  const mockQuery = vi.fn();
  const fakeClient = { query: mockQuery } as unknown as PoolClient;

  beforeEach(() => {
    mockQuery.mockReset();
    mockQuery.mockImplementation(async (sql: string) =>
      String(sql).startsWith("SELECT email, email_verified_at FROM users")
        ? {
            rows: [
              {
                email: "gone@example.com",
                email_verified_at: new Date("2026-01-01T00:00:00Z"),
              },
            ],
          }
        : { rows: [] },
    );
  });

  it("deletes scan_finding_feedback, which is ON DELETE SET NULL and would otherwise keep the URL and notes", async () => {
    await deleteUserAccountData(fakeClient, 11);
    const call = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("DELETE FROM scan_finding_feedback"),
    );
    expect(call).toBeDefined();
    expect(call![1]).toEqual([11]);
  });

  it("purges email_logs by recipient, the only link it has to the account", async () => {
    // email_logs has no user_id and no FK, so nothing else in the deletion
    // sequence reaches it and the address survived the erasure until an
    // unrelated retention sweep.
    await deleteUserAccountData(fakeClient, 11);
    const call = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("DELETE FROM email_logs"),
    );
    expect(call).toBeDefined();
    expect(call![1]).toEqual(["gone@example.com"]);
  });

  it("folds case on every address-keyed purge, so capitals on the account do not leave rows behind", async () => {
    await deleteUserAccountData(fakeClient, 11);
    const sqls = mockQuery.mock.calls.map(([sql]) => String(sql));
    expect(sqls).toContain(
      "DELETE FROM email_logs WHERE LOWER(recipient) = LOWER($1)",
    );
    expect(sqls).toContain(
      "DELETE FROM contact_submissions WHERE LOWER(email) = LOWER($1)",
    );
  });

  it("reads the address before the users row is deleted", async () => {
    await deleteUserAccountData(fakeClient, 11);
    const sqls = mockQuery.mock.calls.map(([sql]) => String(sql));
    const readAt = sqls.findIndex((s) =>
      s.startsWith("SELECT email, email_verified_at FROM users"),
    );
    const deleteAt = sqls.findIndex(
      (s) => s === "DELETE FROM users WHERE id = $1",
    );
    expect(readAt).toBeGreaterThanOrEqual(0);
    expect(readAt).toBeLessThan(deleteAt);
  });

  // A profile edit puts any unclaimed address on an account at once, so the
  // address alone does not make these rows the account's to erase.
  it("leaves every address-keyed table alone when the address was never verified", async () => {
    mockQuery.mockImplementation(async (sql: string) =>
      String(sql).startsWith("SELECT email, email_verified_at FROM users")
        ? { rows: [{ email: "claimed@example.com", email_verified_at: null }] }
        : { rows: [] },
    );
    await deleteUserAccountData(fakeClient, 11);
    const sqls = mockQuery.mock.calls.map(([sql]) => String(sql));
    for (const table of [
      "email_logs",
      "contact_submissions",
      "staff_invites",
    ]) {
      expect(sqls.filter((s) => s.includes(`DELETE FROM ${table}`))).toEqual(
        [],
      );
    }
    expect(sqls[sqls.length - 1]).toBe("DELETE FROM users WHERE id = $1");
  });

  it("skips the email_logs purge when the user row is already gone", async () => {
    mockQuery.mockImplementation(async () => ({ rows: [] }));
    await deleteUserAccountData(fakeClient, 11);
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("DELETE FROM email_logs"),
      ),
    ).toBe(false);
  });
});
