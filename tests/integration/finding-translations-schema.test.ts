import { it, expect, afterAll } from "vitest";
import { createHash } from "node:crypto";
import pool from "@/lib/database/db";
import { describeIntegration, unique } from "./_db";
import { integrationSchemaSteps } from "@/lib/database/schema/03-integrations.mjs";

/**
 * finding_translations against the real boot schema.
 *
 * What a faked pool cannot say: that the table exists on a booted database,
 * that one check in one language is cached once per English source (so a
 * cache fill racing another uses ON CONFLICT DO NOTHING and both succeed),
 * that a changed source is a new row rather than an overwrite, and that a
 * hash of the wrong length is refused.
 */

const checks: string[] = [];
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

async function insert(
  checkId: string,
  locale: string,
  sourceHash: string,
  fields: Record<string, string>,
) {
  return pool.query(
    `INSERT INTO finding_translations (check_id, locale, source_hash, fields, model)
     VALUES ($1, $2, $3, $4, 'test-model')
     ON CONFLICT (check_id, locale, source_hash) DO NOTHING
     RETURNING check_id`,
    [checkId, locale, sourceHash, JSON.stringify(fields)],
  );
}

describeIntegration("finding_translations", () => {
  afterAll(async () => {
    if (checks.length > 0) {
      await pool.query(
        "DELETE FROM finding_translations WHERE check_id = ANY($1)",
        [checks],
      );
    }
  });

  it("keeps one translation per check, language and English source", async () => {
    const checkId = unique("check");
    checks.push(checkId);
    const source = hash("Missing Content-Security-Policy header");

    const first = await insert(checkId, "de", source, { title: "Erste" });
    const second = await insert(checkId, "de", source, { title: "Zweite" });
    expect(first.rowCount).toBe(1);
    expect(second.rowCount).toBe(0);

    const { rows } = await pool.query(
      `SELECT fields, model, created_at FROM finding_translations
        WHERE check_id = $1 AND locale = 'de' AND source_hash = $2`,
      [checkId, source],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].fields).toEqual({ title: "Erste" });
    expect(rows[0].model).toBe("test-model");
    expect(rows[0].created_at).toBeInstanceOf(Date);
  });

  it("stores a changed English source and another language as their own rows", async () => {
    const checkId = unique("check");
    checks.push(checkId);
    await insert(checkId, "de", hash("old text"), { title: "Alt" });
    await insert(checkId, "de", hash("new text"), { title: "Neu" });
    await insert(checkId, "ja", hash("new text"), { title: "新" });

    const { rows } = await pool.query(
      "SELECT count(*)::int AS n FROM finding_translations WHERE check_id = $1",
      [checkId],
    );
    expect(rows[0].n).toBe(3);
  });

  it("refuses a source hash that is not 64 characters", async () => {
    const checkId = unique("check");
    checks.push(checkId);
    await expect(
      insert(checkId, "fr", "a".repeat(65), { title: "x" }),
    ).rejects.toThrow(/too long/i);
  });

  it("refuses a row without its translated fields", async () => {
    const checkId = unique("check");
    checks.push(checkId);
    await expect(
      pool.query(
        `INSERT INTO finding_translations (check_id, locale, source_hash, fields)
         VALUES ($1, 'fr', $2, NULL)`,
        [checkId, hash("x")],
      ),
    ).rejects.toThrow(/null value/i);
  });

  it("removes what MiniMax M3.1 Flash translated at boot, and nothing else", async () => {
    const checkId = unique("check");
    checks.push(checkId);
    const models = ["MiniMax-M3.1-Flash", "MiniMax-M4", null];
    for (const [i, model] of models.entries()) {
      await pool.query(
        `INSERT INTO finding_translations (check_id, locale, source_hash, fields, model)
         VALUES ($1, 'ja', $2, '{}', $3)`,
        [checkId, hash(String(i)), model],
      );
    }
    const step = integrationSchemaSteps.find(
      ({ id }) => id === "finding-translations-flash",
    );
    await pool.query(step!.sql as string);
    const { rows } = await pool.query(
      "SELECT model FROM finding_translations WHERE check_id = $1 ORDER BY model",
      [checkId],
    );
    expect(rows.map((row) => row.model)).toEqual(["MiniMax-M4", null]);
  });
});
