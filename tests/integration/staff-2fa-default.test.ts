import { it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Pool, PoolClient } from "pg";
import pool from "@/lib/database/db";
import {
  STAFF_2FA_DEFAULT_DECIDED_KEY,
  decideStaffTwoFactorDefault,
} from "@/lib/database/boot/backfills";
import { APP_VERSION } from "@/lib/config/constants";
import { describeIntegration, unique } from "./_db";

/**
 * The ENFORCE_STAFF_2FA upgrade decision (tm-staff-2fa-default) against the
 * real users and system_settings tables: the role list and the totp_enabled
 * and disabled_at filters of the count, and the ON CONFLICT that keeps an
 * admin's own row.
 *
 * Everything runs in one transaction that is rolled back. The count covers the
 * whole users table and other suites leave staff accounts in it, so each test
 * first takes every existing account out of the count inside the transaction,
 * then adds the accounts it is about.
 */
describeIntegration("staff two-factor default on upgrade", () => {
  let client: PoolClient;
  let scoped: Pool;

  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    client = await pool.connect();
    scoped = { query: client.query.bind(client) } as unknown as Pool;
    await client.query("BEGIN");
    await client.query("UPDATE users SET role = 'user' WHERE role <> 'user'");
    await client.query(
      `DELETE FROM system_settings WHERE key = ANY($1::text[])`,
      [["ENFORCE_STAFF_2FA", STAFF_2FA_DEFAULT_DECIDED_KEY]],
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await client.query("ROLLBACK");
    client.release();
  });

  async function recordRelease(version: string): Promise<void> {
    await client.query(
      `INSERT INTO vulnradar_schema_meta (id, schema_version, app_version, applied_at)
       VALUES (1, '3.0.0', $1, NOW())
       ON CONFLICT (id) DO UPDATE SET app_version = EXCLUDED.app_version`,
      [version],
    );
  }

  async function staff(opts: {
    role?: string;
    totp?: boolean;
    disabled?: boolean;
  }): Promise<number> {
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO users (email, password_hash, role, totp_enabled, disabled_at)
       VALUES ($1, 'not-a-real-hash', $2, $3, CASE WHEN $4::boolean THEN NOW() END)
       RETURNING id`,
      [
        `${unique("staff2fa")}@example.test`,
        opts.role ?? "admin",
        opts.totp ?? false,
        opts.disabled ?? false,
      ],
    );
    return rows[0].id;
  }

  async function enforceRow(): Promise<string | undefined> {
    const { rows } = await client.query<{ value: string }>(
      `SELECT value FROM system_settings WHERE key = 'ENFORCE_STAFF_2FA'`,
    );
    return rows[0]?.value;
  }

  async function decided(): Promise<boolean> {
    const { rowCount } = await client.query(
      `SELECT 1 FROM system_settings WHERE key = $1`,
      [STAFF_2FA_DEFAULT_DECIDED_KEY],
    );
    return rowCount === 1;
  }

  it("writes an explicit false for a database recorded at 3.9.1 with a staff account lacking two-factor", async () => {
    await recordRelease("3.9.1");
    await staff({ role: "support", totp: false });
    await staff({ role: "admin", totp: true });

    await decideStaffTwoFactorDefault(scoped, "Test");

    expect(await enforceRow()).toBe("false");
    expect(await decided()).toBe(true);
    const logged = (
      console.error as unknown as ReturnType<typeof vi.fn>
    ).mock.calls.map((args) => args.join(" "));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("1 staff account(s)");
  });

  it("decides once: after an admin resets it to the default, a later boot writes nothing", async () => {
    await recordRelease("3.9.1");
    await staff({ totp: false });
    await decideStaffTwoFactorDefault(scoped, "Test");
    expect(await enforceRow()).toBe("false");

    await client.query(
      `DELETE FROM system_settings WHERE key = 'ENFORCE_STAFF_2FA'`,
    );
    await decideStaffTwoFactorDefault(scoped, "Test");
    expect(await enforceRow()).toBeUndefined();
  });

  it("writes nothing when every staff account has two-factor", async () => {
    await recordRelease("3.9.1");
    await staff({ role: "super_admin", totp: true });
    await staff({ role: "moderator", totp: true });

    await decideStaffTwoFactorDefault(scoped, "Test");

    expect(await enforceRow()).toBeUndefined();
    expect(await decided()).toBe(true);
  });

  it("does not count a disabled staff account, which cannot sign in at all", async () => {
    await recordRelease("3.9.1");
    await staff({ totp: false, disabled: true });

    await decideStaffTwoFactorDefault(scoped, "Test");

    expect(await enforceRow()).toBeUndefined();
  });

  it("keeps a row an admin already saved", async () => {
    await recordRelease("3.9.1");
    await staff({ totp: false });
    await client.query(
      `INSERT INTO system_settings (key, value) VALUES ('ENFORCE_STAFF_2FA', 'true')`,
    );

    await decideStaffTwoFactorDefault(scoped, "Test");

    expect(await enforceRow()).toBe("true");
  });

  it("writes nothing on a fresh database", async () => {
    await recordRelease(APP_VERSION);

    await decideStaffTwoFactorDefault(scoped, "Test");

    expect(await enforceRow()).toBeUndefined();
    expect(await decided()).toBe(true);
  });
});
