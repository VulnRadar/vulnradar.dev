import { beforeAll, it, expect } from "vitest";
import pool from "@/lib/database/db";
import { getGettingStarted } from "@/lib/account/getting-started";
import { createUser, describeIntegration, setSettings, unique } from "./_db";

/**
 * The getting-started checklist's one query, against the real schema: every
 * table and column it names has to exist, and each EXISTS has to look at the
 * right rows. A faked pool answers a misspelt column exactly as it answers a
 * correct one.
 */

describeIntegration("getting-started status", () => {
  beforeAll(async () => {
    await setSettings({
      FEATURE_SCHEDULED_SCANS: true,
      FEATURE_WEBHOOKS: true,
      FEATURE_DOMAIN_VERIFICATION: true,
      FEATURE_API_KEYS: true,
    });
  });

  it("shows every step undone for an account with nothing", async () => {
    const user = await createUser();
    const items = await getGettingStarted(user.id);
    expect(items.map((i) => i.id)).toEqual([
      "firstScan",
      "verifiedDomain",
      "watching",
      "alertChannel",
      "twoFactor",
      "apiOrCi",
    ]);
    expect(items.every((i) => !i.done)).toBe(true);
  });

  it("does not count what only half happened or belongs to someone else", async () => {
    const user = await createUser();
    const other = await createUser();
    await pool.query(
      `INSERT INTO scan_history (user_id, url, status) VALUES ($1, 'https://a.example.test/', 'failed')`,
      [user.id],
    );
    await pool.query(
      `INSERT INTO domains (user_id, domain, status, verification_token)
       VALUES ($1, $2, 'pending', 'token')`,
      [user.id, `${unique("pending")}.example.test`],
    );
    await pool.query(
      `INSERT INTO scheduled_scans (user_id, url, frequency, active)
       VALUES ($1, 'https://a.example.test/', 'weekly', false)`,
      [user.id],
    );
    await pool.query(
      `INSERT INTO api_keys (user_id, key_hash, key_prefix, revoked_at)
       VALUES ($1, $2, 'vr_live_', NOW())`,
      [user.id, unique("hash")],
    );
    await pool.query(
      "INSERT INTO webhooks (user_id, url) VALUES ($1, 'https://hook.example.test/')",
      [other.id],
    );
    const items = await getGettingStarted(user.id);
    expect(items.every((i) => !i.done)).toBe(true);
  });

  it("shows every step done for an account with everything", async () => {
    const user = await createUser();
    await pool.query(
      `INSERT INTO scan_history (user_id, url, status, source)
       VALUES ($1, 'https://a.example.test/', 'completed', 'api')`,
      [user.id],
    );
    // last_checked_at is set so this row is not due for re-verification: a
    // verified domain with none is the oldest in the re-verify worker's queue,
    // and this suite never deletes it.
    await pool.query(
      `INSERT INTO domains (user_id, domain, status, verification_token, verified_at, last_checked_at)
       VALUES ($1, $2, 'verified', 'token', NOW(), NOW())`,
      [user.id, `${unique("verified")}.example.test`],
    );
    await pool.query(
      `INSERT INTO scheduled_scans (user_id, url, frequency)
       VALUES ($1, 'https://a.example.test/', 'weekly')`,
      [user.id],
    );
    await pool.query(
      "INSERT INTO webhooks (user_id, url) VALUES ($1, 'https://hook.example.test/')",
      [user.id],
    );
    await pool.query(
      "UPDATE users SET totp_enabled = true, two_factor_method = 'email' WHERE id = $1",
      [user.id],
    );
    const items = await getGettingStarted(user.id);
    expect(items).toHaveLength(6);
    expect(items.every((i) => i.done)).toBe(true);
  });

  it("counts an API key on its own as the API step", async () => {
    const user = await createUser();
    await pool.query(
      `INSERT INTO api_keys (user_id, key_hash, key_prefix) VALUES ($1, $2, 'vr_live_')`,
      [user.id, unique("hash")],
    );
    const items = await getGettingStarted(user.id);
    expect(items.filter((i) => i.done).map((i) => i.id)).toEqual(["apiOrCi"]);
  });
});
