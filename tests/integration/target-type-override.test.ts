import { beforeAll, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { applyTargetType } from "@/lib/scanner/recompute-scan-score";
import type { TargetType } from "@/lib/scanner/types";
import { describeIntegration, createUser, type TestUser } from "./_db";

const caller = vi.hoisted(() => ({
  current: null as null | { userId: number },
}));

vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getSession: async () => caller.current,
}));
vi.mock("server-only", () => ({}));

const { PATCH } =
  await import("@/app/api/internal/history/[id]/target-type/route");

/**
 * PATCH /api/internal/history/[id]/target-type against the real boot schema:
 * the two columns, the findings, the set-aside list and the score change
 * together, and a change Postgres refuses leaves all of them as they were.
 */

const CSP_MISSING = {
  id: "csp-missing",
  title: "Content-Security-Policy header is missing",
  severity: "medium",
  category: "headers",
};
const HSTS_MISSING = {
  id: "hsts-missing",
  title: "Strict-Transport-Security header is missing",
  severity: "medium",
  category: "headers",
};

async function insertScan(userId: number): Promise<{
  id: number;
  publicId: string;
}> {
  const findings = [CSP_MISSING, HSTS_MISSING];
  const { rows } = await pool.query<{ id: number; public_id: string }>(
    `INSERT INTO scan_history
       (user_id, url, status, started_at, scanned_at, summary, findings,
        findings_count, duration, result_meta, target_type, target_type_source)
     VALUES ($1, 'https://api.example.test/', 'completed', NOW(), NOW(),
       '{}'::jsonb, $2::jsonb, 2, 1, $3::jsonb, 'website', 'detected')
     RETURNING id, public_id`,
    [
      userId,
      JSON.stringify(findings),
      JSON.stringify({
        target: {
          type: "website",
          confidence: 90,
          evidenceClass: "observed",
          label: "high",
          evidence: [],
          source: "detected",
        },
      }),
    ],
  );
  return { id: rows[0].id, publicId: rows[0].public_id };
}

async function row(id: number) {
  const { rows } = await pool.query<{
    target_type: string | null;
    target_type_source: string | null;
    findings: { id: string }[];
    findings_count: number;
    summary: { total?: number };
    result_meta: {
      siteGrade?: string;
      notApplicable?: { finding: { id: string } }[];
      target?: { type: string; source: string; detected?: { type: string } };
    };
  }>(
    `SELECT target_type, target_type_source, findings, findings_count, summary, result_meta
       FROM scan_history WHERE id = $1`,
    [id],
  );
  return rows[0];
}

function patch(publicId: string, targetType: string): Promise<Response> {
  return PATCH(
    new NextRequest(
      `http://localhost/api/internal/history/${publicId}/target-type`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetType }),
      },
    ),
    { params: Promise.resolve({ id: publicId }) },
  );
}

describeIntegration("target type override", () => {
  let owner: TestUser;
  let stranger: TestUser;

  beforeAll(async () => {
    owner = await createUser();
    stranger = await createUser();
  });

  it("moves a browser-only finding aside, regrades and marks the type as the person's, in one write", async () => {
    const scan = await insertScan(owner.id);
    caller.current = { userId: owner.id };

    const res = await patch(scan.publicId, "rest-api");
    expect(res.status).toBe(200);
    const body = await res.json();

    const after = await row(scan.id);
    expect(after.target_type).toBe("rest-api");
    expect(after.target_type_source).toBe("user");
    expect(after.findings.map((f) => f.id)).toEqual(["hsts-missing"]);
    expect(after.findings_count).toBe(1);
    expect(after.summary.total).toBe(1);
    expect(after.result_meta.notApplicable?.map((na) => na.finding.id)).toEqual(
      ["csp-missing"],
    );
    expect(after.result_meta.target).toMatchObject({
      type: "rest-api",
      source: "user",
      detected: { type: "website" },
    });
    expect(body).toMatchObject({
      targetType: "rest-api",
      siteGrade: after.result_meta.siteGrade,
      findingsCount: 1,
    });
  });

  it("brings the finding back when the person calls it a website again", async () => {
    const scan = await insertScan(owner.id);
    caller.current = { userId: owner.id };

    expect((await patch(scan.publicId, "rest-api")).status).toBe(200);
    expect((await patch(scan.publicId, "website")).status).toBe(200);

    const after = await row(scan.id);
    expect(after.target_type).toBe("website");
    expect(after.findings.map((f) => f.id).sort()).toEqual([
      "csp-missing",
      "hsts-missing",
    ]);
    expect(after.result_meta.notApplicable).toBeUndefined();
    expect(after.findings_count).toBe(2);
  });

  it("changes nothing on another account's scan, and answers 404", async () => {
    const scan = await insertScan(owner.id);
    const before = await row(scan.id);
    caller.current = { userId: stranger.id };

    expect((await patch(scan.publicId, "rest-api")).status).toBe(404);
    expect(await row(scan.id)).toEqual(before);
  });

  it("leaves the columns, findings and score untouched when Postgres refuses the type", async () => {
    const scan = await insertScan(owner.id);
    const before = await row(scan.id);

    // The CHECK on target_type refuses it, inside the same statement that
    // writes the findings and the score.
    await expect(
      applyTargetType(scan.id, "not-a-type" as TargetType, owner.id),
    ).rejects.toThrow();
    expect(await row(scan.id)).toEqual(before);
  });
});
