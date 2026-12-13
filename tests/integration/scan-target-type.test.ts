import { it, expect } from "vitest";
import pool from "@/lib/database/db";
import { applyTargetType } from "@/lib/scanner/recompute-scan-score";
import {
  buildVulnerabilityFromEvidence,
  getCheckDef,
} from "@/lib/scanner/registry";
import { BENCHMARK_DISTRIBUTION_SQL } from "@/lib/scanner/benchmark";
import { SCORE_VERSION } from "@/lib/scanner/score-findings";
import { TARGET_TYPES } from "@/lib/scanner/target-type";
import { createUser, describeIntegration, unique } from "./_db";

/**
 * scan_history.target_type and target_type_source against the boot schema:
 * the columns and their CHECKs, the history filter's index, applyTargetType
 * rewriting the row and its result_meta together, and the benchmark keeping
 * types apart. A CHECK, a partial index, a row lock and a JSONB merge are
 * Postgres's to answer, so a faked pool proves none of it.
 */

const URL_ = "https://api.example.test/";
const vuln = (id: string) =>
  buildVulnerabilityFromEvidence(getCheckDef(id)!, URL_, `${id} evidence`);

async function addScan(
  userId: number,
  url: string,
  fields: {
    findings?: unknown[];
    meta?: Record<string, unknown>;
    targetType?: string | null;
  } = {},
): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO scan_history
       (user_id, url, status, findings, summary, findings_count, result_meta, target_type, target_type_source, scan_type)
     VALUES ($1, $2, 'completed', $3, '{}'::jsonb, $4, $5, $6, $7, 'web')
     RETURNING id`,
    [
      userId,
      url,
      JSON.stringify(fields.findings ?? []),
      (fields.findings ?? []).length,
      JSON.stringify({ scoreVersion: SCORE_VERSION, ...fields.meta }),
      fields.targetType ?? null,
      fields.targetType ? "detected" : null,
    ],
  );
  return rows[0].id;
}

describeIntegration("scan target type", () => {
  it("adds both columns as nullable TEXT, so old rows read as not classified", async () => {
    const { rows } = await pool.query<{
      column_name: string;
      data_type: string;
      is_nullable: string;
    }>(
      `SELECT column_name, data_type, is_nullable FROM information_schema.columns
        WHERE table_name = 'scan_history'
          AND column_name IN ('target_type', 'target_type_source')
        ORDER BY column_name`,
    );
    expect(rows).toEqual([
      { column_name: "target_type", data_type: "text", is_nullable: "YES" },
      {
        column_name: "target_type_source",
        data_type: "text",
        is_nullable: "YES",
      },
    ]);
  });

  it("accepts every known type and refuses anything else", async () => {
    const u = await createUser();
    for (const type of TARGET_TYPES) {
      await expect(
        addScan(u.id, `https://${unique("t")}.test/`, { targetType: type }),
      ).resolves.toBeGreaterThan(0);
    }
    await expect(
      addScan(u.id, "https://bad.test/", { targetType: "api" }),
    ).rejects.toThrow(/scan_history_target_type_check/);
    const id = await addScan(u.id, "https://src.test/");
    await expect(
      pool.query(
        `UPDATE scan_history SET target_type_source = 'guess' WHERE id = $1`,
        [id],
      ),
    ).rejects.toThrow(/scan_history_target_type_source_check/);
  });

  it("indexes the history filter by owner and type", async () => {
    const { rows } = await pool.query<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes
        WHERE tablename = 'scan_history'
          AND indexname = 'idx_scan_history_user_target_type'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].indexdef).toMatch(/\(user_id, target_type\)/);
    expect(rows[0].indexdef).toMatch(/WHERE \(target_type IS NOT NULL\)/);
  });

  it("applyTargetType rewrites the findings, the columns and result_meta together", async () => {
    const u = await createUser();
    const csp = vuln("csp-missing");
    const hsts = vuln("hsts-missing");
    const id = await addScan(u.id, URL_, {
      findings: [csp, hsts],
      targetType: "website",
      meta: {
        target: {
          type: "website",
          confidence: 95,
          evidenceClass: "observed",
          evidence: [],
          label: "high",
          source: "detected",
        },
        checksRun: 300,
      },
    });

    expect(await applyTargetType(id, "rest-api", u.id)).toEqual({
      notRun: [],
    });
    const after = await pool.query<{
      findings: { id: string }[];
      findings_count: number;
      target_type: string;
      target_type_source: string;
      result_meta: Record<string, unknown>;
    }>(
      `SELECT findings, findings_count, target_type, target_type_source, result_meta
         FROM scan_history WHERE id = $1`,
      [id],
    );
    const row = after.rows[0];
    expect(row.findings.map((f) => f.id)).toEqual([hsts.id]);
    expect(row.findings_count).toBe(1);
    expect(row.target_type).toBe("rest-api");
    expect(row.target_type_source).toBe("user");
    expect(row.result_meta.checksRun).toBe(300);
    expect(row.result_meta.target).toMatchObject({
      type: "rest-api",
      source: "user",
      detected: { type: "website", confidence: 95 },
    });
    expect(
      (row.result_meta.notApplicable as { finding: { id: string } }[]).map(
        (n) => n.finding.id,
      ),
    ).toEqual([csp.id]);

    // And back: the set-aside list is gone, not merged with an empty one.
    await applyTargetType(id, "website", u.id);
    const back = await pool.query<{
      findings: { id: string }[];
      result_meta: Record<string, unknown>;
    }>(`SELECT findings, result_meta FROM scan_history WHERE id = $1`, [id]);
    expect(back.rows[0].findings.map((f) => f.id).sort()).toEqual(
      [csp.id, hsts.id].sort(),
    );
    expect(back.rows[0].result_meta).not.toHaveProperty("notApplicable");
  });

  it("applyTargetType leaves another account's scan alone", async () => {
    const owner = await createUser();
    const other = await createUser();
    const id = await addScan(owner.id, URL_, {
      findings: [vuln("csp-missing")],
      targetType: "website",
    });
    expect(await applyTargetType(id, "rest-api", other.id)).toBeNull();
    const { rows } = await pool.query<{ target_type: string }>(
      `SELECT target_type FROM scan_history WHERE id = $1`,
      [id],
    );
    expect(rows[0].target_type).toBe("website");
  });

  it("the benchmark samples carry their type, its label and its source, so an API is only ranked against APIs", async () => {
    const suffix = `.${unique("bench-type")}.test`;
    const u = await createUser();
    await addScan(u.id, `https://site${suffix}/`, {
      targetType: "website",
      meta: { dangerScore: 4 },
    });
    await addScan(u.id, `https://api${suffix}/`, {
      targetType: "rest-api",
      meta: {
        dangerScore: 2,
        target: { type: "rest-api", label: "high", source: "detected" },
      },
    });
    const { rows } = await pool.query<{
      host: string;
      target_type: string;
      target_label: string | null;
      target_source: string | null;
    }>(
      `SELECT host, target_type, target_label, target_source
         FROM (${BENCHMARK_DISTRIBUTION_SQL}) d
        WHERE host LIKE '%' || $1 ORDER BY host`,
      [suffix],
    );
    expect(rows).toEqual([
      {
        host: `api${suffix}`,
        target_type: "rest-api",
        target_label: "high",
        target_source: "detected",
      },
      {
        host: `site${suffix}`,
        target_type: "website",
        target_label: null,
        target_source: null,
      },
    ]);
  });
});
