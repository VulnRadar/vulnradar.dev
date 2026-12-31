/**
 * lib/scanner/finding-recheck.ts: which category a finding re-runs, when the
 * answer is "gone" and when it is only "could not tell", and the remediation
 * write. The page fetch and both engines are faked; the category lookup reads
 * the real check registry.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Vulnerability } from "@/lib/scanner/types";

const mockQuery = vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({
  rows: [],
}));
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockSafeFetch = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", () => ({
  safeFetch: (...args: unknown[]) => mockSafeFetch(...args),
  validateScanTarget: async () => ({ safe: true }),
}));

const mockRunSync = vi.fn();
vi.mock("@/lib/scanner/engine", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scanner/engine")>()),
  runSyncChecksYielding: async (...args: unknown[]) => mockRunSync(...args),
}));

const mockRunAsync = vi.fn();
vi.mock("@/lib/scanner/async-checks", () => ({
  runAsyncChecksDetailed: (...args: unknown[]) => mockRunAsync(...args),
  getPlannedAsyncBranches: () => [],
}));

const {
  recheckCategoryOf,
  rerunFindingCheck,
  markFindingFixedByRecheck,
  noteWithRecheck,
  recordRecheckFactor,
} = await import("@/lib/scanner/finding-recheck");
const { gradeConfidence } = await import("@/lib/scanner/confidence");

const URL = "https://example.com/";

function finding(id: string): Vulnerability {
  return { id } as Vulnerability;
}

function syncResult(findings: Vulnerability[], checksErrored = 0) {
  return {
    findings,
    checksRun: 1,
    checksSkipped: 0,
    checksErrored,
    erroredChecks: [],
    deduped: 0,
  };
}

beforeEach(() => {
  mockQuery.mockClear();
  mockSafeFetch.mockReset();
  mockSafeFetch.mockImplementation(
    async () =>
      new Response("<html><body>hello</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
  );
  mockRunSync.mockReset();
  mockRunSync.mockResolvedValue(syncResult([]));
  mockRunAsync.mockReset();
  mockRunAsync.mockResolvedValue({ findings: [], incomplete: [] });
});

describe("recheckCategoryOf", () => {
  it("is the category of the finding's check", () => {
    expect(recheckCategoryOf("csp-missing--abc123")).toBe("headers");
    expect(recheckCategoryOf("dns-caa-record-missing--abc123")).toBe("dns");
  });

  it("is null for a finding no single category run can see", () => {
    expect(recheckCategoryOf("open-port-6379--abc")).toBeNull();
    expect(recheckCategoryOf("software-known-cve--abc")).toBeNull();
    expect(
      recheckCategoryOf("sourcemap-sourcescontent-exposed--abc"),
    ).toBeNull();
  });
});

describe("rerunFindingCheck", () => {
  it("runs only the finding's category, in both halves of the engine", async () => {
    await rerunFindingCheck(URL, "csp-missing--a", "headers");
    expect(mockRunSync.mock.calls[0][3]).toEqual(["headers"]);
    expect(mockRunAsync.mock.calls[0][1]).toEqual(["headers"]);
    expect(mockSafeFetch).toHaveBeenCalledTimes(1);
  });

  it("answers still present when the same id comes back", async () => {
    mockRunSync.mockResolvedValue(syncResult([finding("csp-missing--a")]));
    await expect(
      rerunFindingCheck(URL, "csp-missing--a", "headers"),
    ).resolves.toEqual({ kind: "checked", stillPresent: true });
  });

  it("answers still present when a sibling check won the dedupe group", async () => {
    mockRunSync.mockResolvedValue(
      syncResult([
        {
          id: "csp-unsafe-inline--b",
          alsoReportedBy: ["csp-missing"],
        } as Vulnerability,
      ]),
    );
    await expect(
      rerunFindingCheck(URL, "csp-missing--a", "headers"),
    ).resolves.toEqual({ kind: "checked", stillPresent: true });
  });

  it("finds an async finding too", async () => {
    mockRunAsync.mockResolvedValue({
      findings: [finding("dns-caa-record-missing--a")],
      incomplete: [],
    });
    await expect(
      rerunFindingCheck(URL, "dns-caa-record-missing--a", "dns"),
    ).resolves.toEqual({ kind: "checked", stillPresent: true });
  });

  it("answers gone when the category ran in full and the id did not come back", async () => {
    mockRunSync.mockResolvedValue(syncResult([finding("csp-missing--other")]));
    await expect(
      rerunFindingCheck(URL, "csp-missing--a", "headers"),
    ).resolves.toEqual({ kind: "checked", stillPresent: false });
  });

  describe("a key that was in a script file", () => {
    const answer = (status = 200) =>
      mockSafeFetch.mockImplementation(async (url: string) =>
        url === URL
          ? new Response(`<script src="/main.js"></script>`, {
              headers: { "content-type": "text/html" },
            })
          : new Response("a=1", {
              status,
              headers: { "content-type": "text/javascript" },
            }),
      );
    const recheck = () =>
      rerunFindingCheck(URL, "secret-github-pat--a", "secrets-extended");

    it("is looked for there, not only on the page", async () => {
      answer();
      await expect(recheck()).resolves.toEqual({
        kind: "checked",
        stillPresent: false,
      });
      mockRunSync.mockResolvedValueOnce(syncResult([]));
      mockRunSync.mockResolvedValueOnce(
        syncResult([
          { id: "secret-github-pat--a", evidence: "a token" } as Vulnerability,
        ]),
      );
      await expect(recheck()).resolves.toEqual({
        kind: "checked",
        stillPresent: true,
      });
    });

    it("is not called gone when the file could not be read", async () => {
      answer(503);
      await expect(recheck()).resolves.toMatchObject({ kind: "inconclusive" });
    });
  });

  it.each([
    [
      "the page could not be fetched",
      () => mockSafeFetch.mockRejectedValue(new Error("ECONNREFUSED")),
    ],
    [
      "the site refused the scanner its page",
      () =>
        mockSafeFetch.mockResolvedValue(
          new Response("Just a moment...", {
            status: 403,
            headers: { server: "cloudflare", "cf-mitigated": "challenge" },
          }),
        ),
    ],
    [
      "an async branch did not finish",
      () =>
        mockRunAsync.mockResolvedValue({ findings: [], incomplete: ["dns"] }),
    ],
    ["a check threw", () => mockRunSync.mockResolvedValue(syncResult([], 1))],
  ])("never calls a finding gone when %s", async (_label, arrange) => {
    arrange();
    const outcome = await rerunFindingCheck(URL, "csp-missing--a", "headers");
    expect(outcome.kind).toBe("inconclusive");
  });

  it.each([
    ["http://example.com/", true],
    ["https://example.com/", false],
  ])(
    "judges a password prompt by the 401 itself (%s)",
    async (url, stillPresent) => {
      mockSafeFetch.mockResolvedValue(
        new Response("", {
          status: 401,
          headers: { "www-authenticate": 'Basic realm="Admin"' },
        }),
      );
      const { generateId } = await import("@/lib/scanner/_helpers");
      const outcome = await rerunFindingCheck(
        url,
        generateId("basic-auth-over-http", url),
        "host-validation",
      );
      expect(outcome).toEqual({ kind: "checked", stillPresent });
    },
  );

  it("fetches no page for a raw IP target, as a scan does not", async () => {
    await rerunFindingCheck("https://203.0.113.7/", "dns-x--a", "dns", {
      skipPage: true,
    });
    expect(mockSafeFetch).not.toHaveBeenCalled();
    expect(mockRunSync).not.toHaveBeenCalled();
  });
});

describe("markFindingFixedByRecheck", () => {
  it("upserts a fixed status with the dated note and leaves the other fields alone", async () => {
    await markFindingFixedByRecheck(
      42,
      "csp-missing--a",
      URL,
      new Date("2026-11-12T10:00:00Z"),
    );
    const [sql, params] = mockQuery.mock.calls[1] as [string, unknown[]];
    expect(sql).toContain("INSERT INTO finding_remediation");
    expect(sql).toContain("ON CONFLICT (user_id, finding_id, finding_url)");
    expect(sql).not.toMatch(/assignee|due_at/);
    expect(params).toEqual([
      42,
      "csp-missing--a",
      URL,
      "fixed",
      "Confirmed by re-check on Nov 12, 2026",
    ]);
  });

  it("keeps a note someone typed and adds the confirmation under it", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ note: "Moved the header to nginx." }],
    });
    await markFindingFixedByRecheck(
      42,
      "csp-missing--a",
      URL,
      new Date("2026-11-12T10:00:00Z"),
    );
    const [, params] = mockQuery.mock.calls[1] as [string, unknown[]];
    expect(params[4]).toBe(
      "Moved the header to nginx.\nConfirmed by re-check on Nov 12, 2026",
    );
  });
});

describe("recordRecheckFactor", () => {
  it("writes the recheck factor and the shown confidence onto the one stored finding", async () => {
    const stored: Vulnerability = {
      ...finding("csp-missing--a"),
      confidence: 95,
      confidenceFactors: [
        { source: "evidence", effect: 95, reason: "Read directly." },
      ],
    };
    await recordRecheckFactor(7, stored, new Date("2026-12-09T12:00:00Z"));
    const [sql, params] = mockQuery.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("UPDATE scan_history");
    expect(sql).toContain("elem->>'id' = $2");
    expect(sql).not.toMatch(/danger_score|site_grade|findings_count/);
    expect(params[0]).toBe(7);
    expect(params[1]).toBe("csp-missing--a");
    const patch = JSON.parse(params[2] as string) as Vulnerability;
    expect(patch.confidence).toBe(98);
    expect(patch.confidenceFactors?.map((f) => f.source)).toEqual([
      "evidence",
      "recheck",
    ]);
    expect(patch.confidenceFactors?.[1].reason).toBe(
      "A re-check on Dec 9, 2026 found it again.",
    );
    // The grade does not read a re-check.
    expect(gradeConfidence(patch)).toBe(95);
  });

  it("gives a finding stored before factors an evidence factor from its number", async () => {
    await recordRecheckFactor(
      7,
      { ...finding("csp-missing--a"), confidence: 70 },
      new Date("2026-12-09T12:00:00Z"),
    );
    const [, params] = mockQuery.mock.calls[0] as [string, unknown[]];
    const patch = JSON.parse(params[2] as string) as Vulnerability;
    expect(patch.confidence).toBe(73);
    expect(patch.confidenceFactors?.[0]).toMatchObject({
      source: "evidence",
      effect: 70,
    });
  });
});

describe("noteWithRecheck", () => {
  const line = "Confirmed by re-check on Nov 12, 2026";

  it("is the confirmation alone when there is no note", () => {
    expect(noteWithRecheck(null, line)).toBe(line);
    expect(noteWithRecheck("  ", line)).toBe(line);
  });

  it("replaces an earlier re-check line rather than stacking them", () => {
    expect(noteWithRecheck("Confirmed by re-check on Nov 1, 2026", line)).toBe(
      line,
    );
    expect(
      noteWithRecheck("Mine.\nConfirmed by re-check on Nov 1, 2026", line),
    ).toBe(`Mine.\n${line}`);
  });
});
