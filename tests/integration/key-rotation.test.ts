import {
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  vi,
} from "vitest";
import { randomBytes } from "node:crypto";
import pool from "@/lib/database/db";
import { encryptApiKey, decryptApiKey } from "@/lib/auth/crypto";
import { generateSecret } from "@/lib/auth/totp";
import { hashStoredApiKeys } from "@/lib/auth/security-migration";
import {
  runRotation,
  summaryLine,
} from "../../scripts/maintenance/db-rotate-key.mjs";
import { runRepairPlan } from "../../scripts/maintenance/db-repair.mjs";
import { ENCRYPTED_COLUMNS } from "../../scripts/_lib/_lib.encrypted-columns.mjs";
import { createUser, describeIntegration, unique } from "./_db";

/**
 * db:rotate-key against the real boot schema (enc-4).
 *
 * What a faked pool cannot speak for: that each registered table and column
 * exists under the name the registry gives it, that the keyset SELECT walks
 * the real primary keys (a UUID one included), that the row filters select
 * the rows they should, and that the guarded UPDATE really loses to an edit
 * made after its SELECT.
 *
 * Three random keys, so no row another suite wrote under the tier's fixed key
 * is ever on the previous key here: A is the old key, B the new one, and C a
 * key nobody configures.
 */
const A = randomBytes(32).toString("hex");
const B = randomBytes(32).toString("hex");
const C = randomBytes(32).toString("hex");
const SEAL = "enc:v1:";

function setKeys(current: string, previous?: string) {
  process.env.API_KEY_ENCRYPTION_KEY = current;
  if (previous === undefined)
    delete process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY;
  else process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY = previous;
}

function under(hex: string, plaintext: string): string {
  const current = process.env.API_KEY_ENCRYPTION_KEY;
  process.env.API_KEY_ENCRYPTION_KEY = hex;
  try {
    return encryptApiKey(plaintext);
  } finally {
    process.env.API_KEY_ENCRYPTION_KEY = current;
  }
}

/** Opens under `hex` alone, so a value still on another key throws. */
function openOnly(hex: string, stored: string): string {
  const current = process.env.API_KEY_ENCRYPTION_KEY;
  const previous = process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY;
  setKeys(hex);
  try {
    return decryptApiKey(stored);
  } finally {
    process.env.API_KEY_ENCRYPTION_KEY = current;
    if (previous === undefined)
      delete process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY;
    else process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY = previous;
  }
}

interface Fixture {
  table: string;
  column: string;
  pk: unknown;
  plaintext: string;
  prefix?: string;
}

const seed = generateSecret();
const original = {
  current: process.env.API_KEY_ENCRYPTION_KEY,
  previous: process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY,
};
let userId = 0;
let unreadableWebhookId = 0;
let backupTargetId = 0;
const fixtures: Fixture[] = [];

async function stored(f: { table: string; column: string; pk: unknown }) {
  const { rows } = await pool.query(
    `SELECT "${f.column}" AS value FROM "${f.table}" WHERE id = $1`,
    [f.pk],
  );
  return rows[0]?.value as string | null;
}

async function snapshot(): Promise<string[]> {
  return Promise.all(fixtures.map((f) => stored(f).then(String)));
}

describeIntegration("db:rotate-key on the real schema", () => {
  beforeAll(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const user = await createUser();
    userId = user.id;
    const add = async (
      table: string,
      column: string,
      sql: string,
      params: unknown[],
      plaintext: string,
      prefix?: string,
    ) => {
      const { rows } = await pool.query<{ id: unknown }>(sql, params);
      fixtures.push({ table, column, pk: rows[0].id, plaintext, prefix });
    };

    await pool.query(`UPDATE users SET totp_secret = $1 WHERE id = $2`, [
      under(A, seed),
      userId,
    ]);
    fixtures.push({
      table: "users",
      column: "totp_secret",
      pk: userId,
      plaintext: seed,
    });

    const discord = await pool.query<{ id: number }>(
      `INSERT INTO discord_connections (user_id, discord_id, discord_username, access_token, refresh_token)
       VALUES ($1, $2, 'rotation', $3, $4) RETURNING id`,
      [
        userId,
        unique("discord"),
        under(A, "discord-access"),
        under(A, "discord-refresh"),
      ],
    );
    fixtures.push(
      {
        table: "discord_connections",
        column: "access_token",
        pk: discord.rows[0].id,
        plaintext: "discord-access",
      },
      {
        table: "discord_connections",
        column: "refresh_token",
        pk: discord.rows[0].id,
        plaintext: "discord-refresh",
      },
    );

    await add(
      "user_ai_configs",
      "api_key_encrypted",
      `INSERT INTO user_ai_configs (user_id, api_key_encrypted) VALUES ($1, $2) RETURNING id`,
      [userId, under(A, "sk-user-ai-key")],
      "sk-user-ai-key",
    );
    await add(
      "github_connections",
      "access_token_encrypted",
      `INSERT INTO github_connections (user_id, github_user_id, github_username, access_token_encrypted)
       VALUES ($1, $2, 'rotation', $3) RETURNING id`,
      [
        userId,
        Number.parseInt(randomBytes(4).toString("hex"), 16),
        under(A, "gho_token"),
      ],
      "gho_token",
    );

    const webhook = await pool.query<{ id: number }>(
      `INSERT INTO webhooks (user_id, url, name, secret, url_encrypted, url_host)
       VALUES ($1, '', 'rotation', $2, $3, 'hooks.example.test') RETURNING id`,
      [
        userId,
        under(A, "webhook-signing-secret"),
        under(A, "https://hooks.example.test/T/B/tok"),
      ],
    );
    fixtures.push(
      {
        table: "webhooks",
        column: "secret",
        pk: webhook.rows[0].id,
        plaintext: "webhook-signing-secret",
      },
      {
        table: "webhooks",
        column: "url_encrypted",
        pk: webhook.rows[0].id,
        plaintext: "https://hooks.example.test/T/B/tok",
      },
    );

    await pool.query(
      `DELETE FROM system_settings WHERE key = 'STAFF_OIDC_CLIENT_SECRET'`,
    );
    await add(
      "system_settings",
      "value",
      `INSERT INTO system_settings (key, value) VALUES ('STAFF_OIDC_CLIENT_SECRET', $1) RETURNING id`,
      [SEAL + under(A, "oidc-client-secret")],
      "oidc-client-secret",
      SEAL,
    );
    await add(
      "data_requests",
      "data",
      `INSERT INTO data_requests (user_id, data, downloaded_at) VALUES ($1, $2, NOW()) RETURNING id`,
      [
        userId,
        under(
          A,
          JSON.stringify({ webhooks: ["https://hooks.example.test/T/B/tok"] }),
        ),
      ],
      JSON.stringify({ webhooks: ["https://hooks.example.test/T/B/tok"] }),
    );

    const target = await pool.query<{ id: number }>(
      `INSERT INTO backup_targets (provider, name, secret_sealed, secret_last4, created_by)
       VALUES ('s3', 'rotation', $1, 'cret', $2) RETURNING id`,
      [under(A, '{"secretAccessKey":"backup-secret"}'), userId],
    );
    backupTargetId = target.rows[0].id;
    fixtures.push({
      table: "backup_targets",
      column: "secret_sealed",
      pk: backupTargetId,
      plaintext: '{"secretAccessKey":"backup-secret"}',
    });

    const lost = await pool.query<{ id: number }>(
      `INSERT INTO webhooks (user_id, url, name, secret) VALUES ($1, 'https://example.test/hook', 'lost', $2) RETURNING id`,
      [userId, under(C, "under-a-key-nobody-has")],
    );
    unreadableWebhookId = lost.rows[0].id;
  });

  beforeEach(() => {
    setKeys(B, A);
  });

  afterEach(() => {
    setKeys(original.current ?? B, original.previous);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await pool.query(
      `DELETE FROM system_settings WHERE key = 'STAFF_OIDC_CLIENT_SECRET'`,
    );
    if (backupTargetId) {
      await pool.query(`DELETE FROM backup_targets WHERE id = $1`, [
        backupTargetId,
      ]);
    }
    if (userId) await pool.query(`DELETE FROM users WHERE id = $1`, [userId]);
  });

  it("has a fixture for every registered column and the TOTP seed", () => {
    const covered = new Set(fixtures.map((f) => `${f.table}.${f.column}`));
    for (const col of ENCRYPTED_COLUMNS as {
      table: string;
      column: string;
    }[]) {
      expect(covered).toContain(`${col.table}.${col.column}`);
    }
    expect(covered).toContain("users.totp_secret");
  });

  it("a dry run reports every value on the old key and writes nothing", async () => {
    const before = await snapshot();
    const lostBefore = await stored({
      table: "webhooks",
      column: "secret",
      pk: unreadableWebhookId,
    });
    const result = await runRotation(pool);
    for (const f of fixtures) {
      const row = result.columns.find(
        (c) => c.table === f.table && c.column === f.column,
      );
      expect(row?.previous, `${f.table}.${f.column}`).toBeGreaterThanOrEqual(1);
      expect(row?.moved).toBe(0);
    }
    expect(await snapshot()).toEqual(before);
    expect(
      await stored({
        table: "webhooks",
        column: "secret",
        pk: unreadableWebhookId,
      }),
    ).toBe(lostBefore);
    expect(summaryLine(result)).toMatch(
      /still open only under PREVIOUS_API_KEY_ENCRYPTION_KEY/,
    );
  });

  it("--apply moves every value to the new key and leaves an unreadable one byte for byte", async () => {
    const lostBefore = await stored({
      table: "webhooks",
      column: "secret",
      pk: unreadableWebhookId,
    });
    const result = await runRotation(pool, { apply: true });
    expect(result.totals.moved).toBeGreaterThanOrEqual(fixtures.length);
    expect(result.totals.unreadable).toBeGreaterThanOrEqual(1);

    for (const f of fixtures) {
      const value = (await stored(f)) as string;
      const prefix = f.prefix ?? "";
      expect(value.startsWith(prefix)).toBe(true);
      expect(
        openOnly(B, value.slice(prefix.length)),
        `${f.table}.${f.column}`,
      ).toBe(f.plaintext);
    }
    expect(
      await stored({
        table: "webhooks",
        column: "secret",
        pk: unreadableWebhookId,
      }),
    ).toBe(lostBefore);
  });

  it("with the previous key unset everything still opens, and a second run changes nothing", async () => {
    setKeys(B);
    const before = await snapshot();
    const result = await runRotation(pool);
    expect(result.totals.previous).toBe(0);
    expect(summaryLine(result)).toMatch(/not set/);

    setKeys(B, A);
    const again = await runRotation(pool, { apply: true });
    expect(again.totals).toMatchObject({ previous: 0, moved: 0, skipped: 0 });
    expect(await snapshot()).toEqual(before);
    expect(summaryLine(again)).toMatch(/safe to remove/);
  });

  it("an edit saved between the SELECT and the UPDATE keeps the newer value", async () => {
    const target = fixtures.find(
      (f) => f.table === "webhooks" && f.column === "secret",
    )!;
    await pool.query(`UPDATE webhooks SET secret = $1 WHERE id = $2`, [
      under(A, "back-on-the-old-key"),
      target.pk,
    ]);
    const newer = under(B, "saved-by-its-owner-meanwhile");
    let raced = false;
    const racing = {
      query: async (sql: string, params?: unknown[]) => {
        const result = await pool.query(sql, params);
        if (
          !raced &&
          sql.startsWith("SELECT") &&
          sql.includes(`"secret" AS value FROM "webhooks"`)
        ) {
          raced = true;
          await pool.query(`UPDATE webhooks SET secret = $1 WHERE id = $2`, [
            newer,
            target.pk,
          ]);
        }
        return result;
      },
      connect: () => pool.connect(),
    };
    const result = await runRotation(racing, { apply: true });
    expect(raced).toBe(true);
    expect(await stored(target)).toBe(newer);
    expect(
      result.columns.find(
        (c) => c.table === "webhooks" && c.column === "secret",
      )?.skipped,
    ).toBe(1);
  });

  it("db:repair revokes a pre-4.0.0 API key neither key opens, and the boot report goes away", async () => {
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO api_keys (user_id, key_hash, key_locator, key_prefix, name, daily_limit, key_encrypted)
       VALUES ($1, $2, 'deadbeef', 'vr_live_rotation', 'lost key', 100, $3) RETURNING id`,
      [
        userId,
        `deprecated_${randomBytes(24).toString("hex")}`,
        under(C, `vr_live_${randomBytes(32).toString("hex")}`),
      ],
    );
    const id = rows[0].id;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await hashStoredApiKeys()).unreadable).toBeGreaterThanOrEqual(1);

    const { autoFixable } = await runRepairPlan(pool);
    const finding = autoFixable.find(
      (f: { table: string }) => f.table === "api_keys",
    );
    expect(finding?.examples.map((e: { pk: unknown }) => e.pk)).toContain(id);
    const repair = finding?.repair;
    if (!repair) throw new Error("db:repair listed no repair for the key");
    await pool.query(repair.sql, repair.params);

    const { rows: after } = await pool.query(
      `SELECT key_encrypted, key_locator, revoked_at FROM api_keys WHERE id = $1`,
      [id],
    );
    expect(after[0]).toMatchObject({ key_encrypted: null, key_locator: null });
    expect(after[0].revoked_at).not.toBeNull();
    errors.mockClear();
    expect((await hashStoredApiKeys()).unreadable).toBe(0);
    expect(errors).not.toHaveBeenCalled();
  });
});
