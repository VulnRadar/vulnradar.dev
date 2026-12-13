/**
 * The verifier's calibration (lib/ai/verify-findings.ts): the 0 to 100
 * second-opinion scale, the checked lines and their citations, the rubric caps
 * the parser enforces, and what a pass writes back: the finding's shown
 * confidence and reasons, never the score or the grade.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { scanRowDb } from "../../_helpers/scan-row-db";
import type { Vulnerability } from "@/lib/scanner/types";
import type { ProbeData, ScannerSaw } from "@/lib/ai/verify-probe";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (...args: unknown[]) => mockQuery(...args),
    connect: async () => ({
      query: (...args: unknown[]) => mockQuery(...args),
      release: () => {},
    }),
  },
}));

const mockSafeFetch = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", () => ({
  safeFetch: (...args: unknown[]) => mockSafeFetch(...args),
}));

vi.mock("@/lib/billing/ai-usage", () => ({ settleAiTokens: vi.fn() }));

const {
  verdictScale,
  VERDICT_BANDS,
  parseVerifyResponseText,
  buildVerifyPrompt,
  runAiVerification,
} = await import("@/lib/ai/verify-findings");
const { combineConfidence } = await import("@/lib/scanner/confidence");
const { scoreFindings } = await import("@/lib/scanner/score-findings");

function finding(id: string, extra: Partial<Vulnerability> = {}) {
  return {
    id,
    title: `Finding ${id}`,
    severity: "medium",
    category: "headers",
    description: "",
    evidence: "No Content-Security-Policy header\nserver: nginx",
    riskImpact: "",
    explanation: "",
    fixSteps: [],
    codeExamples: [],
    confidence: 95,
    ...extra,
  } as unknown as Vulnerability;
}

const probe: ProbeData = {
  status_code: 200,
  final_url: "https://example.com/",
  response_headers: { "content-type": "text/html", server: "nginx" },
  body_snippet: "<!doctype html>\n<html>\n<script>boot()</script>\n</html>",
};

const scannerSaw: ScannerSaw = {
  status_code: 200,
  response_headers: { "x-powered-by": "Express" },
};

function answer(body: Record<string, unknown>) {
  return parseVerifyResponseText(
    "f1",
    JSON.stringify({ reason: "r", ...body }),
    { finding: finding("f1"), probe, scannerSaw },
  )!;
}

describe("verdictScale", () => {
  it("puts each verdict on the 0 to 100 scale the panel shows", () => {
    expect(verdictScale("confirmed", 88)).toEqual({
      score: 88,
      band: "likely_real",
      label: "Likely real",
    });
    expect(verdictScale("possible_fp", 82)).toEqual({
      score: 18,
      band: "likely_fp",
      label: "Likely false positive",
    });
    expect(verdictScale("uncertain", 65)).toEqual({
      score: 50,
      band: "needs_human",
      label: "Needs a human",
    });
  });

  it("draws the band edges at 39/40 and 69/70", () => {
    expect(verdictScale("possible_fp", 61).band).toBe("likely_fp"); // 39
    expect(verdictScale("possible_fp", 60).band).toBe("needs_human"); // 40
    expect(verdictScale("confirmed", 69).band).toBe("needs_human");
    expect(verdictScale("confirmed", 70).band).toBe("likely_real");
    expect(verdictScale("confirmed", 100).score).toBe(100);
    expect(verdictScale("possible_fp", 100).score).toBe(0);
  });

  it("puts a stored verdict with no usable confidence in the middle", () => {
    expect(verdictScale("confirmed", NaN)).toMatchObject({
      score: 50,
      band: "needs_human",
    });
  });

  it("covers 0 to 100 with no gap or overlap", () => {
    for (let i = 1; i < VERDICT_BANDS.length; i++) {
      expect(VERDICT_BANDS[i].min).toBe(VERDICT_BANDS[i - 1].max + 1);
    }
    expect(VERDICT_BANDS[0].min).toBe(0);
    expect(VERDICT_BANDS.at(-1)!.max).toBe(100);
  });
});

describe("the checked lines", () => {
  it("keeps plain strings and objects, at most four", () => {
    const r = answer({
      verdict: "confirmed",
      confidence: 90,
      checked: ["one", { text: "two" }, "three", "four", "five"],
    });
    expect(r.checks.map((c) => c.text)).toEqual([
      "one",
      "two",
      "three",
      "four",
    ]);
  });

  it("drops anything that is not a short plain line", () => {
    const r = answer({
      verdict: "confirmed",
      confidence: 90,
      checked: [
        42,
        null,
        { ref: "headers" },
        "x".repeat(161),
        "see <a href=https://evil.test>here</a>",
        "a [link](https://evil.test)",
        "a `code` span",
        "   ",
        "kept\n  across\u202e   lines\u0000",
      ],
    });
    expect(r.checks).toEqual([{ text: "kept across lines" }]);
  });

  it("keeps a citation only when it points at something in the inputs", () => {
    const r = answer({
      verdict: "confirmed",
      confidence: 92,
      checked: [
        { text: "a", kind: "header", ref: "Server" },
        { text: "b", kind: "header", ref: "content-security-policy" },
        { text: "c", kind: "probe", ref: "headers" },
        { text: "d", kind: "body", ref: "line 3" },
        { text: "e", kind: "body", ref: "line 214" },
        { text: "f", kind: "body", ref: "boot()" },
        { text: "g", kind: "scanner_saw", ref: "x-powered-by" },
        { text: "h", kind: "scanner_saw", ref: "evidence line 2" },
        { text: "i", kind: "scanner_saw", ref: "evidence line 9" },
        { text: "j", kind: "made_up", ref: "headers" },
        { text: "k", kind: "probe", ref: "error" },
        { text: "l", kind: "body", ref: "<b>" },
      ],
    });
    // Only four are kept, so look at each in its own answer below as well.
    expect(r.checks).toEqual([
      { text: "a", evidence: { kind: "header", ref: "Server" } },
      { text: "b" },
      { text: "c", evidence: { kind: "probe", ref: "headers" } },
      { text: "d", evidence: { kind: "body", ref: "line 3" } },
    ]);
    const cite = (c: Record<string, string>) =>
      answer({ verdict: "confirmed", confidence: 90, checked: [c] }).checks[0];
    expect(cite({ text: "e", kind: "body", ref: "line 214" })).toEqual({
      text: "e",
    });
    expect(cite({ text: "f", kind: "body", ref: "boot()" }).evidence).toEqual({
      kind: "body",
      ref: "boot()",
    });
    expect(
      cite({ text: "g", kind: "scanner_saw", ref: "x-powered-by" }),
    ).toHaveProperty("evidence");
    expect(
      cite({ text: "h", kind: "scanner_saw", ref: "evidence line 2" }),
    ).toHaveProperty("evidence");
    expect(
      cite({ text: "i", kind: "scanner_saw", ref: "evidence line 9" }),
    ).toEqual({ text: "i" });
    expect(cite({ text: "j", kind: "made_up", ref: "headers" })).toEqual({
      text: "j",
    });
    expect(cite({ text: "k", kind: "probe", ref: "error" })).toEqual({
      text: "k",
    });
    expect(cite({ text: "l", kind: "body", ref: "<b>" })).toEqual({
      text: "l",
    });
  });

  it("keeps a line the model cites against an excerpt's own line number", () => {
    const r = parseVerifyResponseText(
      "f1",
      JSON.stringify({
        verdict: "confirmed",
        confidence: 88,
        checked: [
          { text: "The inline handler", kind: "body", ref: "line 214" },
        ],
      }),
      {
        finding: finding("f1", {
          evidenceExcerpts: [{ label: "onerror", value: "x", line: 214 }],
        }),
        probe,
      },
    )!;
    expect(r.checks[0].evidence).toEqual({ kind: "body", ref: "line 214" });
  });

  it("never keeps a citation when it was not told what the call was given", () => {
    const r = parseVerifyResponseText(
      "f1",
      JSON.stringify({
        verdict: "confirmed",
        confidence: 90,
        checked: [{ text: "a", kind: "probe", ref: "headers" }],
      }),
    )!;
    expect(r.checks).toEqual([{ text: "a" }]);
  });
});

describe("the rubric caps", () => {
  it("caps an answer that names nothing it checked at 75", () => {
    expect(answer({ verdict: "possible_fp", confidence: 97 }).confidence).toBe(
      75,
    );
    expect(
      answer({ verdict: "possible_fp", confidence: 97, checked: ["looked"] })
        .confidence,
    ).toBe(97);
  });

  it("records an answer under 70 as uncertain, whatever verdict it names", () => {
    const r = answer({ verdict: "confirmed", confidence: 65, checked: ["x"] });
    expect(r.verdict).toBe("uncertain");
    expect(r.confidence).toBe(65);
  });

  it("keeps uncertain inside its own band", () => {
    const r = answer({ verdict: "uncertain", confidence: 95, checked: ["x"] });
    expect(r.confidence).toBe(69);
  });

  it("keeps the 60 to 97 clamp", () => {
    expect(
      answer({ verdict: "confirmed", confidence: 120, checked: ["x"] })
        .confidence,
    ).toBe(97);
    expect(
      answer({ verdict: "uncertain", confidence: 10, checked: ["x"] })
        .confidence,
    ).toBe(60);
  });
});

function scanData(prompt: string) {
  return JSON.parse(
    /<<<SCAN_DATA (\w+)>>>\n([\s\S]*?)\n<<<END_SCAN_DATA \1>>>/.exec(
      prompt,
    )![2],
  );
}

describe("what the prompt tells the model about the engine", () => {
  it("sends the evidence class, detection method and the engine's own factors", () => {
    const prompt = buildVerifyPrompt(
      finding("csp-missing--1a2b3c", {
        detectionMethod: "HTTP header presence check",
        confidenceFactors: [
          { source: "evidence", effect: 95, reason: "Read from the response" },
          { source: "ai", effect: -20, reason: "An earlier AI pass" },
        ],
      }),
      probe,
    );
    const data = scanData(prompt);
    expect(data.engine).toEqual({
      evidence_class: "observed",
      detection_method: "HTTP header presence check",
      confidence: 95,
      factors: [
        { source: "evidence", effect: 95, reason: "Read from the response" },
      ],
    });
    expect(prompt).toContain('"checked"');
  });

  it("leaves out an evidence class it cannot resolve and factors it cannot read", () => {
    const prompt = buildVerifyPrompt(
      finding("not-a-check", {
        confidenceFactors: [
          { source: "evidence", effect: 70, reason: "ok" },
          { source: { deep: true }, effect: 1, reason: "bad source" },
          null,
        ] as unknown as Vulnerability["confidenceFactors"],
      }),
      probe,
    );
    const data = scanData(prompt);
    expect(data.engine.evidence_class).toBeUndefined();
    expect(data.engine.factors).toEqual([
      { source: "evidence", effect: 70, reason: "ok" },
    ]);
  });
});

function page(headers: Record<string, string> = {}, status = 200) {
  return {
    status,
    url: "https://example.com",
    headers: new Headers({ "content-type": "text/html", ...headers }),
    body: new Response("<html><body>hello</body></html>").body,
  };
}

function modelSays(body: Record<string, unknown>) {
  return {
    ok: true,
    json: async () => ({
      choices: [{ message: { content: JSON.stringify(body) } }],
    }),
  };
}

/** A scan_history row the faked pool reads and writes. */
function fakeScanRow(findings: Vulnerability[]) {
  const before = scoreFindings(findings, new Set());
  const row = {
    findings,
    response_headers: { "content-type": "text/html" },
    result_meta: {
      dangerScore: before.dangerScore,
      siteGrade: before.siteGrade,
      page: { status: 200 },
    },
  };
  const statements: string[] = [];
  const store = {
    get findings() {
      return row.findings;
    },
    set findings(next: Vulnerability[]) {
      row.findings = next;
    },
  };
  const db = scanRowDb(store, (sql) =>
    sql.startsWith("SELECT response_headers, result_meta")
      ? { rows: [row] }
      : { rows: [] },
  );
  mockQuery.mockImplementation(async (sql: string, params: unknown[]) => {
    statements.push(sql);
    return db(sql, params);
  });
  return { row, statements };
}

const originalFetch = global.fetch;
const originalEnv = { ...process.env };

beforeEach(() => {
  mockQuery.mockReset();
  mockSafeFetch.mockReset();
  process.env.AI_BASE_URL = "https://api.example-llm.test/v1";
  process.env.AI_API_KEY = "test-key";
  process.env.AI_MODEL = "test-model-1";
  delete process.env.AI_PROVIDER;
});

afterEach(() => {
  global.fetch = originalFetch;
  process.env = { ...originalEnv };
});

describe("what a pass writes back", () => {
  it("leaves the danger score and grade alone when every finding is called a false positive at 97", async () => {
    mockSafeFetch.mockResolvedValue(
      page({ "content-security-policy": "default-src 'self'" }),
    );
    global.fetch = vi.fn().mockResolvedValue(
      modelSays({
        verdict: "possible_fp",
        confidence: 97,
        reason: "The header is there.",
        checked: [
          {
            text: "Re-fetched the page: Content-Security-Policy present",
            kind: "header",
            ref: "content-security-policy",
          },
        ],
      }),
    );
    const findings = [
      finding("csp-missing", { severity: "high" }),
      finding("sql-injection-error-based", {
        severity: "critical",
        category: "content",
      }),
      finding("hsts-missing", { severity: "medium", confidence: 70 }),
    ];
    const { row, statements } = fakeScanRow(findings);
    const metaBefore = structuredClone(row.result_meta);

    const outcome = await runAiVerification(
      "https://example.com",
      findings,
      7,
      null,
      null,
    );

    expect(outcome.verdicts).toBe(3);
    const after = row.findings;
    expect(after.every((f) => f.aiVerdict === "possible_fp")).toBe(true);
    expect(after.every((f) => f.aiConfidence === 97)).toBe(true);
    for (const [i, f] of after.entries()) {
      // The shown confidence moved, through the one confidence model...
      const expected = combineConfidence({ ...findings[i], ...f });
      expect(f.confidence).toBe(expected.confidence);
      expect(f.confidenceFactors).toEqual(expected.confidenceFactors);
      expect(f.confidence!).toBeLessThan(findings[i].confidence!);
    }
    // ...and nothing the grade is made of did.
    expect(row.result_meta).toEqual(metaBefore);
    const rescored = scoreFindings(after, new Set());
    expect(rescored.dangerScore).toBe(metaBefore.dangerScore);
    expect(rescored.siteGrade).toBe(metaBefore.siteGrade);
    const writes = statements.filter((s) => /^\s*(UPDATE|INSERT)/i.test(s));
    expect(writes.length).toBeGreaterThan(0);
    for (const sql of writes) {
      expect(sql).toBe("UPDATE scan_history SET findings = $1 WHERE id = $2");
    }
  });

  it("stores the checks, the model and the time beside the verdict", async () => {
    mockSafeFetch.mockResolvedValue(page());
    global.fetch = vi.fn().mockResolvedValue(
      modelSays({
        verdict: "confirmed",
        confidence: 93,
        reason: "No CSP on the page.",
        checked: [
          {
            text: "Re-fetched the page: Content-Security-Policy still absent",
            kind: "probe",
            ref: "response_headers",
          },
          { text: "Invented", kind: "header", ref: "x-not-sent" },
        ],
      }),
    );
    const { row } = fakeScanRow([finding("csp-missing")]);
    const started = Date.now();

    await runAiVerification("https://example.com", row.findings, 7, null, null);

    const [f] = row.findings;
    expect(f.aiChecks).toEqual([
      {
        text: "Re-fetched the page: Content-Security-Policy still absent",
        evidence: { kind: "probe", ref: "response_headers" },
      },
      { text: "Invented" },
    ]);
    expect(f.aiModel).toBe("test-model-1");
    expect(Date.parse(f.aiCheckedAt!)).toBeGreaterThanOrEqual(started - 1000);
    expect(new Date(f.aiCheckedAt!).toISOString()).toBe(f.aiCheckedAt);
  });

  it("says it could not re-check, without a model call, when the site answered with a challenge", async () => {
    mockSafeFetch.mockResolvedValue({
      status: 403,
      url: "https://example.com",
      headers: new Headers({ "cf-mitigated": "challenge" }),
      body: new Response("<title>Just a moment...</title>").body,
    });
    global.fetch = vi.fn();
    const { row } = fakeScanRow([finding("csp-missing")]);

    await runAiVerification("https://example.com", row.findings, 7, null, null);

    expect(global.fetch).not.toHaveBeenCalled();
    const [f] = row.findings;
    expect(f.aiVerdict).toBe("uncertain");
    expect(f.aiChecks).toEqual([
      { text: "Could not re-check: the site answered with a challenge." },
    ]);
    expect(f.aiModel).toBeUndefined();
    expect(typeof f.aiCheckedAt).toBe("string");
  });

  it("re-runs one finding and writes the others back untouched", async () => {
    mockSafeFetch.mockResolvedValue(page());
    global.fetch = vi.fn().mockResolvedValue(
      modelSays({
        verdict: "confirmed",
        confidence: 90,
        reason: "r",
        checked: [{ text: "x", kind: "probe", ref: "headers" }],
      }),
    );
    const earlier = finding("a", {
      aiVerdict: "possible_fp",
      aiConfidence: 80,
      aiReason: "earlier",
    });
    const { row } = fakeScanRow([earlier, finding("b")]);

    const outcome = await runAiVerification(
      "https://example.com",
      row.findings,
      7,
      null,
      null,
      "b",
    );

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({ attempted: 1, verdicts: 1 });
    expect(row.findings).toHaveLength(2);
    expect(row.findings[0]).toEqual(earlier);
    expect(row.findings[1].aiVerdict).toBe("confirmed");
  });

  it("keeps what landed on the scan while the pass was running", async () => {
    mockSafeFetch.mockResolvedValue(page());
    const answer = modelSays({
      verdict: "confirmed",
      confidence: 90,
      reason: "r",
      checked: [{ text: "x", kind: "probe", ref: "headers" }],
    });
    const { row } = fakeScanRow([finding("a"), finding("b")]);
    // While the model is thinking about b, a re-check of b is recorded and a
    // second Re-run of a stores its own verdict. The pass read both findings
    // before either happened.
    global.fetch = vi.fn().mockImplementation(async () => {
      row.findings = [
        {
          ...row.findings[0],
          aiVerdict: "possible_fp",
          aiConfidence: 70,
          aiReason: "second Re-run",
        },
        {
          ...row.findings[1],
          ...combineConfidence(row.findings[1], {
            recheckedAt: new Date("2026-12-01T00:00:00Z"),
          }),
        },
      ];
      return answer;
    });

    await runAiVerification(
      "https://example.com",
      structuredClone(row.findings),
      7,
      null,
      null,
      "b",
    );

    expect(row.findings[0].aiReason).toBe("second Re-run");
    expect(row.findings[1].aiVerdict).toBe("confirmed");
    expect(row.findings[1].confidenceFactors?.map((f) => f.source)).toEqual(
      expect.arrayContaining(["recheck", "ai"]),
    );
  });
});
