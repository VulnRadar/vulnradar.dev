import { it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";
import pool from "@/lib/database/db";
import { runCertExpiryWarnings } from "@/lib/notifications/cert-expiry";
import {
  describeIntegration,
  createUser,
  setSettings,
  clearSettings,
} from "./_db";

const sent = vi.hoisted(() => [] as { userId: number; subject: string }[]);
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: vi.fn(
    async (args: { userId: number; emailContent: { subject: string } }) => {
      sent.push({ userId: args.userId, subject: args.emailContent.subject });
      return true;
    },
  ),
}));

/**
 * The certificate expiry selection against a real PostgreSQL: the schedule to
 * scan join by host, result_meta.tlsNotAfter from the latest completed scan,
 * the 14, 7 and 1 day thresholds, and the claim key that carries the end date.
 *
 * The database clock cannot be moved, so "a week later" is the state an
 * earlier pass would have left: the claim it wrote for the same certificate.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const inDays = (days: number) =>
  new Date(Date.now() + days * DAY_MS).toISOString();

async function watched(host: string): Promise<number> {
  const { id } = await createUser();
  await pool.query(
    "INSERT INTO scheduled_scans (user_id, url, active) VALUES ($1, $2, true)",
    [id, `https://${host}`],
  );
  return id;
}

async function scanWithCert(
  userId: number,
  host: string,
  notAfter: string,
  daysAgo = 0,
): Promise<void> {
  await pool.query(
    `INSERT INTO scan_history (user_id, url, status, scanned_at, result_meta)
     VALUES ($1, $2, 'completed', NOW() - make_interval(days => $3), $4)`,
    [
      userId,
      `https://${host}/`,
      daysAgo,
      JSON.stringify({ tlsNotAfter: notAfter }),
    ],
  );
}

async function priorClaim(userId: number, key: string): Promise<void> {
  await pool.query(
    `INSERT INTO lifecycle_emails (user_id, kind, subject_key, sent_at)
     VALUES ($1, 'cert_expiry', $2, NOW() - INTERVAL '7 days')`,
    [userId, key],
  );
}

async function claimKeys(userId: number): Promise<string[]> {
  const { rows } = await pool.query<{ subject_key: string }>(
    `SELECT subject_key FROM lifecycle_emails
      WHERE user_id = $1 AND kind = 'cert_expiry' ORDER BY sent_at, subject_key`,
    [userId],
  );
  return rows.map((r) => r.subject_key);
}

const sentTo = (userId: number) => sent.filter((s) => s.userId === userId);

describeIntegration(
  "certificate expiry selection, against the real schema",
  () => {
    beforeAll(async () => {
      await setSettings({ FEATURE_EMAIL_NOTIFICATIONS: true });
    });
    afterAll(async () => {
      await clearSettings();
    });
    beforeEach(() => {
      sent.length = 0;
    });

    it("does not read a host out of a backslash authority", async () => {
      // The fetcher reads victim\@evil as a scan of evil.test, so a schedule
      // spelled that way names no host the expiry query may trust.
      const { id } = await createUser();
      await pool.query(
        "INSERT INTO scheduled_scans (user_id, url, active) VALUES ($1, $2, true)",
        [id, String.raw`https://victim.example.test\@backslash.example.test/`],
      );
      await scanWithCert(id, "backslash.example.test", inDays(5));

      await runCertExpiryWarnings();

      expect(sentTo(id)).toHaveLength(0);
    });

    it("warns at 14 days, and not again while the same certificate has 13 left", async () => {
      const host = "fourteen.example.test";
      const id = await watched(host);
      const notAfter = inDays(13.5);
      await scanWithCert(id, host, notAfter);

      await runCertExpiryWarnings();
      await runCertExpiryWarnings();

      expect(sentTo(id)).toHaveLength(1);
      expect(await claimKeys(id)).toEqual([`${host}|${notAfter}|14`]);
      const bell = await pool.query(
        "SELECT 1 FROM user_notifications WHERE user_id = $1 AND type = 'cert_expiry'",
        [id],
      );
      expect(bell.rows).toHaveLength(1);
    });

    it("warns again at 7 days for a certificate already warned at 14", async () => {
      const host = "seven.example.test";
      const id = await watched(host);
      const notAfter = inDays(6.5);
      await scanWithCert(id, host, notAfter);
      await priorClaim(id, `${host}|${notAfter}|14`);

      await runCertExpiryWarnings();
      await runCertExpiryWarnings();

      expect(sentTo(id)).toHaveLength(1);
      expect(await claimKeys(id)).toEqual([
        `${host}|${notAfter}|14`,
        `${host}|${notAfter}|7`,
      ]);
    });

    it("says nothing once the latest scan shows a renewed certificate", async () => {
      const host = "renewed.example.test";
      const id = await watched(host);
      const oldEnd = inDays(5.5);
      await scanWithCert(id, host, oldEnd, 2);
      await priorClaim(id, `${host}|${oldEnd}|7`);
      await scanWithCert(id, host, inDays(89));

      await runCertExpiryWarnings();

      expect(sentTo(id)).toEqual([]);
      expect(await claimKeys(id)).toEqual([`${host}|${oldEnd}|7`]);
    });

    it("leaves an expired certificate and an unwatched site alone", async () => {
      const expiredHost = "expired.example.test";
      const expired = await watched(expiredHost);
      await scanWithCert(expired, expiredHost, inDays(-1));

      const { id: unwatched } = await createUser();
      await scanWithCert(unwatched, "unwatched.example.test", inDays(3));

      const pausedHost = "paused.example.test";
      const paused = await watched(pausedHost);
      await pool.query(
        "UPDATE scheduled_scans SET active = false WHERE user_id = $1",
        [paused],
      );
      await scanWithCert(paused, pausedHost, inDays(3));

      await runCertExpiryWarnings();

      expect(sentTo(expired)).toEqual([]);
      expect(sentTo(unwatched)).toEqual([]);
      expect(sentTo(paused)).toEqual([]);
    });
  },
);
