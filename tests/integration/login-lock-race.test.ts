import { it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import {
  describeIntegration,
  createUser,
  setSettings,
  clearSettings,
} from "./_db";
import {
  makeCookieStore,
  makeHeaderStore,
} from "../app/api/v3/auth/_test-harness";

/**
 * The per-account sign-in lock under a parallel burst, against real Postgres.
 *
 * The route used to peek at the account bucket before the scrypt verify and
 * count a failure only after it, so every request of a burst that landed
 * inside one verify read an open bucket and had its password checked. Only
 * Postgres can show the fix holds: the try is now spent first with one
 * upsert, and it is the row lock that upsert takes that hands each request
 * its own count, so exactly the cap gets through however the requests
 * interleave. A faked pool answers those statements one at a time and
 * cannot race.
 */

const { store: cookieStore } = makeCookieStore();
const { store: headerStore } = makeHeaderStore({ "user-agent": "integration" });
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStore),
  headers: vi.fn(async () => headerStore),
}));

// A new source address for every request: the attacker this lock exists for
// has as many as it needs, so the per-IP gate must not be what stops the
// burst here.
const usedIps: string[] = [];
vi.mock("@/lib/api/request-utils", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/api/request-utils")>();
  return {
    ...actual,
    getClientIp: async () => {
      const n = usedIps.length;
      const ip = `198.18.${Math.floor(n / 250)}.${(n % 250) + 1}`;
      usedIps.push(ip);
      return ip;
    },
    getUserAgent: async () => "integration",
  };
});

vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: vi.fn(async () => true),
}));

// Every hash the route weighed, so the test can count how many requests had
// the account's own password checked.
const weighed: string[] = [];
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    verifyPassword: async (
      ...args: Parameters<typeof actual.verifyPassword>
    ) => {
      weighed.push(String(args[1]));
      return actual.verifyPassword(...args);
    },
  };
});

const { sendNotificationEmail } =
  await import("@/lib/notifications/notifications");
const { hashPassword } = await import("@/lib/auth/password-hash");
const { rateLimitIpKey } = await import("@/lib/api/request-utils");
const { POST: login } = await import("@/app/api/v3/auth/login/route");

const PASSWORD = "Correct-Horse-Battery-92!";
// RATE_LIMIT_LOGIN_ATTEMPTS 5 per 15 minutes, set below; the account bucket
// is five of those over four windows.
const ACCOUNT_CAP = 25;
const BURST = 40;

const addressHash = (email: string) =>
  createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
const lockKey = (email: string) => `login-fail:${addressHash(email)}`;
const alertKey = (email: string) => `login-fail-alert:${addressHash(email)}`;

let passwordHash: string;

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
}, 30_000);

beforeEach(async () => {
  weighed.length = 0;
  vi.mocked(sendNotificationEmail).mockClear();
  await setSettings({
    RATE_LIMIT_LOGIN_ATTEMPTS: 5,
    RATE_LIMIT_LOGIN_WINDOW_MINUTES: 15,
  });
  // One instant for the whole test, ten minutes into the current hour, so a
  // burst can never straddle the account bucket's hourly boundary and split
  // across two rows.
  const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(hour + 10 * 60_000));
});

const touchedKeys: string[] = [];

afterEach(async () => {
  vi.useRealTimers();
  await clearSettings();
  // Leave the shared table as it was found: other suites count rows in it.
  await pool.query("DELETE FROM rate_limits WHERE key = ANY($1::text[])", [
    [...touchedKeys, ...usedIps.map((ip) => `login:${rateLimitIpKey(ip)}`)],
  ]);
  touchedKeys.length = 0;
  usedIps.length = 0;
});

async function passwordAccount() {
  const user = await createUser();
  await pool.query(
    `UPDATE users SET password_hash = $1, email_verified_at = NOW(),
       totp_enabled = false
     WHERE id = $2`,
    [passwordHash, user.id],
  );
  touchedKeys.push(lockKey(user.email), alertKey(user.email));
  return user;
}

function attempt(email: string, password: string) {
  return login(
    new NextRequest("http://localhost/api/v3/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    }),
  );
}

async function bucketCount(key: string): Promise<number> {
  const { rows } = await pool.query<{ count: number }>(
    `SELECT COALESCE(SUM("count"), 0)::int AS count
       FROM rate_limits WHERE key = $1`,
    [key],
  );
  return rows[0].count;
}

/** Fill the account's bucket for the current hour, as a finished burst leaves it. */
async function fillBucket(email: string): Promise<void> {
  const hourStart = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
  await pool.query(
    `INSERT INTO rate_limits (key, "count", window_start) VALUES ($1, $2, $3)`,
    [lockKey(email), ACCOUNT_CAP, hourStart],
  );
}

/** The alert is sent after the response, so let it finish before counting. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 500));
}

async function sessionsFor(userId: number): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    "SELECT COUNT(*)::int AS n FROM sessions WHERE user_id = $1",
    [userId],
  );
  return rows[0].n;
}

describeIntegration("the sign-in lock under a parallel burst", () => {
  it("lets at most the cap of 40 concurrent wrong passwords reach the password check", async () => {
    const user = await passwordAccount();

    const burstIps = usedIps.length;
    const statuses = await Promise.all(
      Array.from({ length: BURST }, (_, n) =>
        attempt(user.email, `wrong-burst-${n}`).then((res) => res.status),
      ),
    );

    expect(weighed.filter((hash) => hash === passwordHash)).toHaveLength(
      ACCOUNT_CAP,
    );
    expect(statuses.filter((s) => s === 401)).toHaveLength(ACCOUNT_CAP);
    expect(statuses.filter((s) => s === 429)).toHaveLength(BURST - ACCOUNT_CAP);
    expect(await bucketCount(lockKey(user.email))).toBe(ACCOUNT_CAP);
    expect(await sessionsFor(user.id)).toBe(0);

    // The one wrong password that filled the bucket mailed the owner, once,
    // naming one of the burst's addresses and the account bucket's size.
    await settle();
    const alerts = vi.mocked(sendNotificationEmail).mock.calls;
    expect(alerts).toHaveLength(1);
    const alert = alerts[0][0] as unknown as {
      emailContent: { text: string };
    };
    expect(alert.emailContent.text).toContain(
      `Failed attempts: ${ACCOUNT_CAP}`,
    );
    const named = usedIps
      .slice(burstIps, burstIps + BURST)
      .filter((ip) => alert.emailContent.text.includes(`IP address: ${ip}\n`));
    expect(named).toHaveLength(1);

    // A full bucket refuses the right password too, without weighing it.
    weighed.length = 0;
    expect((await attempt(user.email, PASSWORD)).status).toBe(429);
    expect(weighed.filter((hash) => hash === passwordHash)).toHaveLength(0);
    expect(await sessionsFor(user.id)).toBe(0);
  }, 180_000);

  it("signs in with the correct password after a burst under the cap, and empties the bucket", async () => {
    const user = await passwordAccount();

    const statuses = await Promise.all(
      Array.from({ length: ACCOUNT_CAP - 1 }, (_, n) =>
        attempt(user.email, `wrong-burst-${n}`).then((res) => res.status),
      ),
    );
    expect(statuses.every((s) => s === 401)).toBe(true);
    expect(await bucketCount(lockKey(user.email))).toBe(ACCOUNT_CAP - 1);

    const res = await attempt(user.email, PASSWORD);

    expect(res.status).toBe(200);
    expect(await sessionsFor(user.id)).toBe(1);
    expect(await bucketCount(lockKey(user.email))).toBe(0);
  }, 180_000);

  it("does not let a refused try's set-back lock a bucket the owner emptied", async () => {
    const user = await passwordAccount();
    await fillBucket(user.email);
    const key = lockKey(user.email);

    // Between a refused try's upsert (cap + 1) and its set-back to the cap,
    // the owner signs in, which empties the bucket, and one new try starts a
    // fresh row at 1. The set-back must leave that row alone.
    const realQuery = pool.query.bind(pool) as (
      sql: string,
      params?: unknown[],
    ) => Promise<unknown>;
    const spy = vi.spyOn(pool, "query").mockImplementation((async (
      sql: string,
      params?: unknown[],
    ) => {
      if (
        typeof sql === "string" &&
        sql.trimStart().startsWith("UPDATE rate_limits") &&
        params?.[0] === key
      ) {
        await realQuery("DELETE FROM rate_limits WHERE key = $1", [key]);
        await realQuery(
          `INSERT INTO rate_limits (key, "count", window_start) VALUES ($1, 1, $2)`,
          [key, params[2]],
        );
      }
      return realQuery(sql, params);
    }) as never);

    let status: number;
    try {
      status = (await attempt(user.email, "wrong-at-full-bucket")).status;
    } finally {
      spy.mockRestore();
    }

    expect(status).toBe(429);
    expect(await bucketCount(key)).toBe(1);
    await settle();
    expect(sendNotificationEmail).not.toHaveBeenCalled();
  }, 60_000);
});
