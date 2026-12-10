/**
 * applyTargetType (lib/scanner/recompute-scan-score.ts): a person changes what
 * a finished scan is graded as. Findings move between the score and
 * result_meta.notApplicable both ways and the grade is recomputed, inside one
 * transaction. What the SQL does against a real table is
 * tests/integration/scan-target-type.test.ts.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const calls: { sql: string; params?: unknown[] }[] = [];
let row: { findings: unknown; result_meta: Record<string, unknown> } | null;
let failOn: string | null = null;
const release = vi.fn();

vi.mock("@/lib/database/db", () => ({
  default: {
    query: vi.fn(),
    connect: async () => ({
      query: async (sql: string, params?: unknown[]) => {
        calls.push({ sql, params });
        if (failOn && sql.includes(failOn)) throw new Error("db down");
        if (sql.includes("FOR UPDATE")) return { rows: row ? [row] : [] };
        return { rows: [] };
      },
      release,
    }),
  },
}));

const { applyTargetType } = await import("@/lib/scanner/recompute-scan-score");
const { buildVulnerabilityFromEvidence, getCheckDef } =
  await import("@/lib/scanner/registry");
const { scoreFindings } = await import("@/lib/scanner/score-findings");

const URL_ = "https://api.example.test/";
const vuln = (id: string) =>
  buildVulnerabilityFromEvidence(getCheckDef(id)!, URL_, `${id} evidence`);
const CSP = vuln("csp-missing");
const MIXED = vuln("page-mixed-content-active");
const HSTS = vuln("hsts-missing");

const detected = (type: string) => ({
  type,
  confidence: 95,
  evidenceClass: "observed",
  evidence: [{ signal: "x", detail: "y" }],
  label: "high",
  source: "detected",
});

function update() {
  const call = calls.find((c) => c.sql.includes("UPDATE scan_history"));
  expect(call).toBeDefined();
  const [findings, summary, count, type, meta, id, userId] = call!.params!;
  return {
    sql: call!.sql,
    findings: JSON.parse(findings as string) as { id: string }[],
    summary: JSON.parse(summary as string),
    count,
    type,
    meta: JSON.parse(meta as string),
    id,
    userId,
  };
}

beforeEach(() => {
  calls.length = 0;
  failOn = null;
  release.mockReset();
  row = null;
});

describe("applyTargetType", () => {
  it("sets the browser-only findings aside when a site is called an API, and grades again", async () => {
    row = {
      findings: [CSP, MIXED, HSTS],
      result_meta: { target: detected("website"), siteGrade: "F" },
    };
    const result = await applyTargetType(5, "rest-api", 7);

    expect(result).toEqual({ notRun: [] });
    const u = update();
    expect(u.findings.map((f) => f.id)).toEqual([HSTS.id]);
    expect(
      u.meta.notApplicable.map(
        (n: { finding: { id: string } }) => n.finding.id,
      ),
    ).toEqual([CSP.id, MIXED.id]);
    expect(u.meta.siteGrade).toBe(scoreFindings([HSTS], new Set()).siteGrade);
    expect(u.meta.siteGrade).not.toBe(
      scoreFindings([CSP, MIXED, HSTS], new Set()).siteGrade,
    );
    expect(u.meta.target).toMatchObject({
      type: "rest-api",
      source: "user",
      label: "high",
      detected: { type: "website", confidence: 95 },
    });
    expect(u.type).toBe("rest-api");
    expect(u.count).toBe(1);
    expect([u.id, u.userId]).toEqual([5, 7]);
    expect(u.sql).toContain("target_type_source = 'user'");
    expect(calls.map((c) => c.sql.trim().split(/\s/)[0])).toEqual([
      "BEGIN",
      "SELECT",
      "SELECT",
      "UPDATE",
      "COMMIT",
    ]);
    expect(release).toHaveBeenCalledOnce();
  });

  it("brings them back when an API is called a site, and names what the scan never ran", async () => {
    row = {
      findings: [HSTS],
      result_meta: {
        target: detected("rest-api"),
        notApplicable: [
          { finding: CSP, reason: "JSON" },
          { finding: MIXED, reason: "JSON" },
        ],
      },
    };
    const result = await applyTargetType(5, "website", 7);

    expect(result!.notRun.sort()).toEqual([
      "client-side",
      "supply-chain",
      "vibe-code",
    ]);
    const u = update();
    expect(u.findings.map((f) => f.id)).toEqual([HSTS.id, CSP.id, MIXED.id]);
    expect(u.meta).not.toHaveProperty("notApplicable");
    // The stored list is removed before the merge, so none of it survives.
    expect(u.sql).toContain("- 'notApplicable'");
    expect(u.meta.target.detected).toEqual({
      type: "rest-api",
      confidence: 95,
    });
  });

  it("keeps the classifier's first answer across a second change", async () => {
    row = {
      findings: [HSTS],
      result_meta: {
        target: {
          ...detected("graphql"),
          source: "user",
          detected: { type: "website", confidence: 95 },
        },
      },
    };
    await applyTargetType(5, "website", 7);
    expect(update().meta.target.detected).toEqual({
      type: "website",
      confidence: 95,
    });
  });

  it("names nothing as not run for a scan of hand-picked categories", async () => {
    row = {
      findings: [],
      result_meta: { target: detected("rest-api"), scanners: ["headers"] },
    };
    expect(await applyTargetType(5, "website", 7)).toEqual({ notRun: [] });
  });

  it("answers null and changes nothing for a scan that is not the caller's", async () => {
    expect(await applyTargetType(5, "website", 8)).toBeNull();
    expect(calls.map((c) => c.sql)).toEqual([
      "BEGIN",
      expect.stringContaining("FOR UPDATE"),
      "ROLLBACK",
    ]);
    expect(release).toHaveBeenCalledOnce();
  });

  it("rolls back when the write fails", async () => {
    row = { findings: [HSTS], result_meta: {} };
    failOn = "UPDATE scan_history";
    await expect(applyTargetType(5, "website", 7)).rejects.toThrow("db down");
    expect(calls.at(-1)?.sql).toBe("ROLLBACK");
    expect(release).toHaveBeenCalledOnce();
  });
});
