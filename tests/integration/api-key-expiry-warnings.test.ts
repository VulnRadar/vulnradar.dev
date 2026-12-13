import { it, expect, vi, beforeEach } from "vitest";
import pool from "@/lib/database/db";
import { generateApiKey, validateApiKey } from "@/lib/api/api-keys";
import { runApiKeyExpiryWarnings } from "@/lib/api/api-key-expiry";
import { describeIntegration, createUser } from "./_db";

const sent = vi.hoisted(() => [] as { userId: number; type: string }[]);
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: vi.fn(
    async (args: { userId: number; type: string }) => {
      sent.push({ userId: args.userId, type: args.type });
      return true;
    },
  ),
}));

/**
 * The key expiry columns against a real PostgreSQL: generateApiKey's
 * expires_at, the validateApiKey refusal, and the warning pass's claim, which
 * is only "once per key" if the UPDATE's WHERE and SET really do what they
 * say. A faked pool answers a wrong one the same way.
 */
describeIntegration("API key expiry, against the real schema", () => {
  beforeEach(() => {
    sent.length = 0;
  });

  it("stores now plus the lifetime in expires_at", async () => {
    const user = await createUser();
    const key = await generateApiKey(user.id, "ci", 100, undefined, null, 30);
    const { rows } = await pool.query<{ days: number }>(
      `SELECT EXTRACT(EPOCH FROM (expires_at - NOW())) / 86400 AS days
         FROM api_keys WHERE id = $1`,
      [key!.id],
    );
    expect(Number(rows[0]?.days)).toBeGreaterThan(29.9);
    expect(Number(rows[0]?.days)).toBeLessThanOrEqual(30);
  });

  it("refuses a key whose expires_at has passed", async () => {
    const user = await createUser();
    const key = await generateApiKey(user.id, "ci", 100, undefined, null, 30);
    expect(await validateApiKey(key!.raw_key)).not.toBeNull();

    await pool.query(
      "UPDATE api_keys SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1",
      [key!.id],
    );
    expect(await validateApiKey(key!.raw_key)).toBeNull();
  });

  it("warns once per key inside the last week, and never twice", async () => {
    const user = await createUser();
    const soon = await generateApiKey(
      user.id,
      "soon",
      100,
      undefined,
      null,
      30,
    );
    const later = await generateApiKey(
      user.id,
      "later",
      100,
      undefined,
      null,
      30,
    );
    const never = await generateApiKey(user.id, "never", 100);
    await pool.query(
      "UPDATE api_keys SET expires_at = NOW() + INTERVAL '3 days' WHERE id = $1",
      [soon!.id],
    );

    await runApiKeyExpiryWarnings();
    await runApiKeyExpiryWarnings();

    expect(sent.filter((s) => s.userId === user.id)).toEqual([
      { userId: user.id, type: "security" },
    ]);
    const { rows } = await pool.query<{ id: number; warned: boolean }>(
      `SELECT id, expiry_warning_sent_at IS NOT NULL AS warned
         FROM api_keys WHERE id = ANY($1::int[]) ORDER BY id`,
      [[soon!.id, later!.id, never!.id]],
    );
    expect(rows.map((r) => [r.id, r.warned])).toEqual([
      [soon!.id, true],
      [later!.id, false],
      [never!.id, false],
    ]);
  });
});
