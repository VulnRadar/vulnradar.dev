import { it, expect, beforeAll } from "vitest";
import pool from "@/lib/database/db";
import { listMyScans } from "@/lib/ai/chat/tools";
import { describeIntegration, createUser } from "./_db";

/**
 * The assistant's list_my_scans tool filters by a URL substring the model
 * passes through from the user. It used to splice that string into the
 * pattern unescaped, so a "%" listed every scan and a "_" matched any
 * character. The unit tier fakes `pool.query` and cannot tell an `ESCAPE`
 * clause that works from one that does not, so this runs the real query.
 */

let userId: number;

async function insertScan(owner: number, url: string): Promise<void> {
  await pool.query(
    `INSERT INTO scan_history (user_id, url, status, started_at, scanned_at, scan_type)
     VALUES ($1, $2, 'completed', NOW(), NOW(), 'web')`,
    [owner, url],
  );
}

async function urlsMatching(urlContains: string): Promise<string[]> {
  const { scans } = await listMyScans(userId, { limit: 25, urlContains });
  return scans.map((s) => s.url).sort();
}

describeIntegration("list_my_scans url_contains, in SQL", () => {
  beforeAll(async () => {
    userId = (await createUser()).id;
    await insertScan(userId, "https://example.test/100%off");
    await insertScan(userId, "https://example.test/a_b");
    await insertScan(userId, "https://example.test/axb");
    await insertScan(userId, "https://SHOP.example.test/cart");
  });

  it("treats a typed % as a literal, not as every scan", async () => {
    expect(await urlsMatching("%")).toEqual(["https://example.test/100%off"]);
  });

  it("treats a typed _ as a literal, not as any one character", async () => {
    expect(await urlsMatching("a_b")).toEqual(["https://example.test/a_b"]);
  });

  it("still matches a plain substring case-insensitively", async () => {
    expect(await urlsMatching("shop")).toEqual([
      "https://SHOP.example.test/cart",
    ]);
  });
});
