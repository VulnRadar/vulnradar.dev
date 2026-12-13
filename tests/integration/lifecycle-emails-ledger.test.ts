import { it, expect, afterAll } from "vitest";
import pool from "@/lib/database/db";
import { describeIntegration, createUser } from "./_db";

/**
 * lifecycle_emails, the send-once ledger, against a real PostgreSQL.
 *
 * What a faked pool cannot say: that the primary key makes the claim a
 * sender relies on atomic, so two workers claiming the same message at once
 * get exactly one row back between them; that deleting the account takes its
 * rows with it; and that the table itself refuses a kind it does not know.
 */

const users: number[] = [];

const CLAIM = `INSERT INTO lifecycle_emails (user_id, kind, subject_key)
               VALUES ($1, $2, $3)
               ON CONFLICT DO NOTHING
               RETURNING user_id`;

async function user(): Promise<number> {
  const { id } = await createUser();
  users.push(id);
  return id;
}

describeIntegration("lifecycle_emails", () => {
  afterAll(async () => {
    if (users.length > 0) {
      await pool.query("DELETE FROM users WHERE id = ANY($1)", [users]);
    }
  });

  it("hands two concurrent claims of the same message exactly one row", async () => {
    const id = await user();

    const results = await Promise.all(
      Array.from({ length: 2 }, () =>
        pool.query(CLAIM, [id, "watch_reminder", "first"]),
      ),
    );

    expect(results.map((r) => r.rows.length).sort()).toEqual([0, 1]);
    const { rows } = await pool.query(
      "SELECT kind, subject_key FROM lifecycle_emails WHERE user_id = $1",
      [id],
    );
    expect(rows).toEqual([{ kind: "watch_reminder", subject_key: "first" }]);
  });

  it("keeps different kinds and subjects for one account apart", async () => {
    const id = await user();

    const first = await pool.query(CLAIM, [
      id,
      "cert_expiry",
      "example.test|2027-01-01|14",
    ]);
    const second = await pool.query(CLAIM, [
      id,
      "cert_expiry",
      "example.test|2027-01-01|7",
    ]);
    const third = await pool.query(CLAIM, [id, "dormant_note", "2026-10-01"]);

    expect([first, second, third].map((r) => r.rows.length)).toEqual([1, 1, 1]);
  });

  it("removes an account's rows when the account is deleted", async () => {
    const id = await user();
    await pool.query(CLAIM, [id, "dormant_note", "2026-10-01"]);

    await pool.query("DELETE FROM users WHERE id = $1", [id]);

    const { rows } = await pool.query(
      "SELECT 1 FROM lifecycle_emails WHERE user_id = $1",
      [id],
    );
    expect(rows).toHaveLength(0);
  });

  it("refuses a kind outside the CHECK and an overlong subject key", async () => {
    const id = await user();

    await expect(pool.query(CLAIM, [id, "newsletter", "x"])).rejects.toThrow(
      /check constraint/i,
    );
    await expect(
      pool.query(CLAIM, [id, "watch_reminder", "x".repeat(301)]),
    ).rejects.toThrow(/check constraint/i);
  });
});
