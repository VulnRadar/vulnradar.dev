import { it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Pool, PoolClient } from "pg";
import pool from "@/lib/database/db";
import { sealSecretSettings } from "@/lib/database/boot/backfills";
import {
  getSetting,
  invalidateSettingsCache,
} from "@/lib/config/runtime-config";
import { openSetting } from "@/lib/config/secret-settings";
import { clearSettings, describeIntegration, setSettings } from "./_db";

/**
 * The secret settings seal (enc-1) against the real system_settings table.
 *
 * What only Postgres can say: that the boot backfill's ANY($1) really selects
 * the secret keys and nothing else, that its UPDATE guarded on the old value
 * matches the row it read, and that a second boot matches nothing. A faked
 * pool answers all three the same whether the SQL is right or not.
 *
 * The first cases run in one transaction that is rolled back, because other
 * suites share this table. The last commits on purpose, so the resolver,
 * which reads through the app pool, sees the sealed row; it clears the table
 * afterwards, as every suite that writes settings does.
 */
const LEGACY_URL =
  "https://hooks.slack.test/services/T000/B000/integrationlegacytoken";

describeIntegration("secret settings sealed at rest", () => {
  let client: PoolClient;
  let scoped: Pool;

  beforeEach(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    client = await pool.connect();
    scoped = { query: client.query.bind(client) } as unknown as Pool;
    await client.query("BEGIN");
    await client.query("DELETE FROM system_settings");
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await client.query("ROLLBACK");
    client.release();
  });

  async function legacyRow(key: string, value: string): Promise<void> {
    await client.query(
      `INSERT INTO system_settings (key, value) VALUES ($1, $2)`,
      [key, value],
    );
  }

  async function valueOf(key: string): Promise<string | undefined> {
    const { rows } = await client.query<{ value: string }>(
      `SELECT value FROM system_settings WHERE key = $1`,
      [key],
    );
    return rows[0]?.value;
  }

  it("seals a legacy row, and a second run is a no-op", async () => {
    await legacyRow("ADMIN_ALERT_WEBHOOK_URL", LEGACY_URL);
    await legacyRow("STAFF_OIDC_CLIENT_SECRET", "legacy-oidc-client-secret");

    await sealSecretSettings(scoped, "Test");

    const url = await valueOf("ADMIN_ALERT_WEBHOOK_URL");
    expect(url?.startsWith("enc:v1:")).toBe(true);
    expect(url).not.toContain("integrationlegacytoken");
    expect(openSetting(url!)).toBe(LEGACY_URL);
    const secret = await valueOf("STAFF_OIDC_CLIENT_SECRET");
    expect(openSetting(secret!)).toBe("legacy-oidc-client-secret");

    const { rows: leftovers } = await client.query(
      `SELECT key FROM system_settings
        WHERE key IN ('ADMIN_ALERT_WEBHOOK_URL', 'STAFF_OIDC_CLIENT_SECRET')
          AND value NOT LIKE 'enc:v1:%'`,
    );
    expect(leftovers).toEqual([]);

    await sealSecretSettings(scoped, "Test");
    expect(await valueOf("ADMIN_ALERT_WEBHOOK_URL")).toBe(url);
    expect(await valueOf("STAFF_OIDC_CLIENT_SECRET")).toBe(secret);
  });

  it("leaves a row under another key untouched, and a cleared secret as ''", async () => {
    await legacyRow("ADMIN_ALERT_WEBHOOK_URL", LEGACY_URL);
    await legacyRow("STAFF_OIDC_CLIENT_ID", LEGACY_URL);
    await legacyRow("ADMIN_ALERT_WEBHOOK_SECRET", "");
    await legacyRow("maintenance_mode", "false");

    await sealSecretSettings(scoped, "Test");

    expect(await valueOf("STAFF_OIDC_CLIENT_ID")).toBe(LEGACY_URL);
    expect(await valueOf("ADMIN_ALERT_WEBHOOK_SECRET")).toBe("");
    expect(await valueOf("maintenance_mode")).toBe("false");
    expect(
      (await valueOf("ADMIN_ALERT_WEBHOOK_URL"))?.startsWith("enc:v1:"),
    ).toBe(true);
  });

  it("leaves a sealed row that does not open under this key alone", async () => {
    const foreign = "enc:v1:QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUE=";
    await legacyRow("STAFF_OIDC_CLIENT_SECRET", foreign);
    await sealSecretSettings(scoped, "Test");
    expect(await valueOf("STAFF_OIDC_CLIENT_SECRET")).toBe(foreign);
  });
});

describeIntegration("a sealed secret setting through the resolver", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await clearSettings();
  });

  it("reads back as the plaintext after the boot backfill seals it", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    await setSettings({ ADMIN_ALERT_WEBHOOK_URL: LEGACY_URL });

    await sealSecretSettings(pool, "Test");
    const { rows } = await pool.query<{ value: string }>(
      `SELECT value FROM system_settings WHERE key = 'ADMIN_ALERT_WEBHOOK_URL'`,
    );
    expect(rows[0].value.startsWith("enc:v1:")).toBe(true);

    invalidateSettingsCache();
    expect(await getSetting("ADMIN_ALERT_WEBHOOK_URL")).toBe(LEGACY_URL);
  });
});
