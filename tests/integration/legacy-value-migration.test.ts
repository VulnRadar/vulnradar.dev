import { afterAll, expect, it, vi } from "vitest";
import pool from "@/lib/database/db";
import { migrateLegacyValues } from "@/lib/database/boot/backfills";
import { findVerifiedDomainForHost } from "@/lib/domains/scope";
import { resolveOwnedDomain } from "@/lib/domains/owner-control";
import { createUser, describeIntegration, unique } from "./_db";

/**
 * Stored values a 4.0 CHECK refuses, against the real boot schema.
 *
 * domains_status_check is NOT VALID, so an old 'failed' row survives boot but
 * every UPDATE to it fails. A production copy had one. The backfill moves it
 * by its history: never verified to 'pending', verified before to
 * 'reverify_failed'. Neither may count as verified: no active probes (the
 * verified-domain lookup) and no owner tools (resolveOwnedDomain).
 *
 * The old rows can only be written with the CHECK out of the way, so this runs
 * in one transaction that is rolled back. The lookups under test read through
 * the app pool, so for the length of the test the pool's query is routed to
 * the transaction's client; every statement still runs on the real database.
 */

const STATUS_CHECK =
  "CHECK (status IN ('pending', 'verified', 'reverify_failed')) NOT VALID";

describeIntegration("legacy value migration (4.0)", () => {
  const created: number[] = [];
  afterAll(async () => {
    await pool.query("DELETE FROM users WHERE id = ANY($1)", [created]);
  });

  it("moves 'failed' domains by history, makes them updatable, and grants nothing until verified again", async () => {
    const user = await createUser();
    created.push(user.id);
    const client = await pool.connect();
    const routed = vi
      .spyOn(pool, "query")
      .mockImplementation(((text: string, params?: unknown[]) =>
        client.query(text, params)) as never);
    try {
      await client.query("BEGIN");
      await client.query(
        "ALTER TABLE domains DROP CONSTRAINT IF EXISTS domains_status_check",
      );
      const insert = async (domain: string, verifiedAt: string | null) =>
        (
          await client.query<{ id: number }>(
            `INSERT INTO domains (user_id, domain, status, verification_token, verified_at, last_checked_at)
             VALUES ($1, $2, 'failed', $3, $4, NOW()) RETURNING id`,
            [user.id, domain, "f".repeat(64), verifiedAt],
          )
        ).rows[0].id;
      const neverDomain = `${unique("never")}.example.test`;
      const onceDomain = `${unique("once")}.example.test`;
      const never = await insert(neverDomain, null);
      const once = await insert(onceDomain, "2026-08-01T00:00:00Z");
      await client.query(
        `ALTER TABLE domains ADD CONSTRAINT domains_status_check ${STATUS_CHECK}`,
      );

      // What production has today: the row cannot be touched.
      await client.query("SAVEPOINT before_update");
      await expect(
        client.query(
          "UPDATE domains SET last_checked_at = NOW() WHERE id = $1",
          [never],
        ),
      ).rejects.toThrow(/domains_status_check/);
      await client.query("ROLLBACK TO SAVEPOINT before_update");

      await migrateLegacyValues(client as never);

      const { rows } = await client.query<{ id: number; status: string }>(
        "SELECT id, status FROM domains WHERE id = ANY($1) ORDER BY id",
        [[never, once]],
      );
      expect(Object.fromEntries(rows.map((r) => [r.id, r.status]))).toEqual({
        [never]: "pending",
        [once]: "reverify_failed",
      });
      await client.query(
        "UPDATE domains SET last_checked_at = NOW() WHERE id = ANY($1)",
        [[never, once]],
      );

      for (const [id, domain] of [
        [never, neverDomain],
        [once, onceDomain],
      ] as const) {
        expect(
          await findVerifiedDomainForHost(domain, user.id),
          `${domain} must not allow active probes`,
        ).toBeNull();
        expect(
          await resolveOwnedDomain(id, user.id),
          `${domain} must not open the owner tools`,
        ).toBeNull();
      }

      expect(
        (await client.query("SELECT 1 FROM domains WHERE status = 'failed'"))
          .rowCount,
      ).toBe(0);
    } finally {
      routed.mockRestore();
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
