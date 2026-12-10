import { it, expect } from "vitest";
import pool from "@/lib/database/db";
import { recordRecheckFactor } from "@/lib/scanner/finding-recheck";
import type { Vulnerability } from "@/lib/scanner/types";
import { describeIntegration, createUser, unique } from "./_db";

/**
 * A re-check that saw a finding again writes its factor onto that one stored
 * finding, by id, inside the scan's findings array. The rewrite is a jsonb
 * aggregate over the array with its order kept, which a mocked pool answers
 * the same whether the statement is right or not.
 */
function finding(id: string, confidence: number): Vulnerability {
  return {
    id,
    title: id,
    severity: "medium",
    category: "headers",
    description: "",
    evidence: "",
    riskImpact: "",
    explanation: "",
    fixSteps: [],
    codeExamples: [],
    confidence,
    confidenceFactors: [
      { source: "evidence", effect: confidence, reason: "Read directly." },
    ],
  };
}

async function seedScan(userId: number, findings: Vulnerability[]) {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO scan_history
       (user_id, url, status, findings, started_at, scanned_at, scan_type)
     VALUES ($1, $2, 'completed', $3, NOW(), NOW(), 'web')
     RETURNING id`,
    [
      userId,
      `https://${unique("recheck")}.example.test/`,
      JSON.stringify(findings),
    ],
  );
  return rows[0].id;
}

async function storedFindings(scanId: number): Promise<Vulnerability[]> {
  const { rows } = await pool.query<{ findings: Vulnerability[] }>(
    "SELECT findings FROM scan_history WHERE id = $1",
    [scanId],
  );
  return rows[0].findings;
}

describeIntegration("recordRecheckFactor", () => {
  it("rewrites only the re-checked finding and keeps the array's order", async () => {
    const owner = await createUser();
    const first = finding("csp-missing--a", 95);
    const second = finding("hsts-missing--b", 90);
    const third = finding("xcto-missing--c", 95);
    const scanId = await seedScan(owner.id, [first, second, third]);

    await recordRecheckFactor(scanId, second, new Date("2026-12-09T12:00:00Z"));

    const after = await storedFindings(scanId);
    expect(after.map((f) => f.id)).toEqual([first.id, second.id, third.id]);
    expect(after[0]).toEqual(first);
    expect(after[2]).toEqual(third);
    expect(after[1].confidence).toBe(93);
    expect(after[1].confidenceFactors?.map((f) => f.source)).toEqual([
      "evidence",
      "recheck",
    ]);
    expect(after[1].title).toBe(second.title);
  });

  it("changes nothing on a scan that no longer holds the finding", async () => {
    const owner = await createUser();
    const kept = finding("csp-missing--a", 95);
    const scanId = await seedScan(owner.id, [kept]);

    await recordRecheckFactor(
      scanId,
      finding("gone--z", 90),
      new Date("2026-12-09T12:00:00Z"),
    );

    expect(await storedFindings(scanId)).toEqual([kept]);
  });
});
