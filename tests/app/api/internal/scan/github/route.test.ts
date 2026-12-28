import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * Route-level tests for POST /api/v3/scan/github. Mocked at each
 * network/database boundary this route talks to: session, the pg pool
 * (github_connections lookup + scan_history insert happen inside mocked
 * modules or the mocked pool directly), the GitHub API client, the repo
 * scan engine, the AI review pass, the monthly quota check, and the
 * runtime settings resolver. Nothing here hits a real network endpoint.
 */

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetDecryptedGithubToken = vi.fn();
vi.mock("@/lib/github/github-connections", () => ({
  getDecryptedGithubToken: (...args: unknown[]) =>
    mockGetDecryptedGithubToken(...args),
}));

const mockGetRepoInfo = vi.fn();
const mockListRepoTree = vi.fn();
vi.mock("@/lib/github/github-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/github/github-api")>()),
  getRepoInfo: (...args: unknown[]) => mockGetRepoInfo(...args),
  listRepoTree: (...args: unknown[]) => mockListRepoTree(...args),
}));
const { GithubApiError } = await import("@/lib/github/github-api");

const mockFetchSelectedFiles = vi.fn();
const mockRunPatternSecretsScan = vi.fn();
vi.mock("@/lib/scanner/github-repo-scan", () => ({
  estimateTokens: (chars: number) => Math.ceil(chars / 4),
  fetchSelectedFiles: (...args: unknown[]) => mockFetchSelectedFiles(...args),
  runPatternSecretsScan: (...args: unknown[]) =>
    mockRunPatternSecretsScan(...args),
}));

const mockRunGithubAiReview = vi.fn();
const mockPlanGithubReview = vi.fn();
vi.mock("@/lib/ai/review-source", () => ({
  runGithubAiReview: (...args: unknown[]) => mockRunGithubAiReview(...args),
  planGithubReview: (...args: unknown[]) => mockPlanGithubReview(...args),
}));

/** What runGithubAiReview hands back; a whole review of one file by default. */
function aiRun(overrides: Record<string, unknown> = {}) {
  return {
    findings: [],
    totalTokensUsed: 0,
    noEndpoint: false,
    rejectedOverCap: false,
    stoppedAtBudget: false,
    stoppedAtRunCap: false,
    filesReviewed: 1,
    filesTotal: 1,
    batchesReviewed: 1,
    batchesFailed: 0,
    batchesTotal: 1,
    filesSkippedOverRunCap: [],
    ...overrides,
  };
}

/** What planGithubReview hands back for the tree. */
function reviewPlan(overrides: Record<string, unknown> = {}) {
  return {
    estimate: 40_000,
    firstBatch: 40_000,
    inputWithinCap: 30_000,
    batchesWithinCap: 1,
    batchesTotal: 1,
    ...overrides,
  };
}

const mockCheckGithubReviewQuota = vi.fn();
const mockReserveGithubReviewTokens = vi.fn();
const mockSettleGithubReviewTokens = vi.fn();
const mockReleaseFreeGithubReviewTrial = vi.fn();
vi.mock("@/lib/billing/github-review-usage", () => ({
  checkGithubReviewQuota: (...args: unknown[]) =>
    mockCheckGithubReviewQuota(...args),
  reserveGithubReviewTokens: (...args: unknown[]) =>
    mockReserveGithubReviewTokens(...args),
  settleGithubReviewTokens: (...args: unknown[]) =>
    mockSettleGithubReviewTokens(...args),
  releaseFreeGithubReviewTrial: (...args: unknown[]) =>
    mockReleaseFreeGithubReviewTrial(...args),
}));

/** What reserveGithubReviewTokens hands back for a review it let in. */
function reservation(overrides: Record<string, unknown> = {}) {
  return {
    userId: 5,
    usingOwnAi: false,
    windowStart: new Date(0),
    budget: 40_000,
    windowPortion: 40_000,
    creditPortion: 0,
    slotKey: "github-review:5",
    settled: false,
    isFreeTrial: false,
    creditCovered: false,
    ...overrides,
  };
}

const mockCheckGlobalRateLimit = vi.fn();
vi.mock("@/lib/rate-limiting/rate-limit", () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckGlobalRateLimit(...args),
  RATE_LIMITS: { scan: { limit: "scan" } },
}));

const SETTINGS: Record<string, number> = {
  GITHUB_REVIEW_MAX_FILES: 300,
  GITHUB_REVIEW_MAX_TOTAL_BYTES: 5_000_000,
  GITHUB_REVIEW_MAX_FILE_BYTES: 300_000,
  GITHUB_REVIEW_MAX_TOKENS_PER_RUN: 300_000,
};
vi.mock("@/lib/config/runtime-config", async () => {
  const { SETTINGS_REGISTRY } = await import("@/lib/config/registry");
  const resolve = (key: string) =>
    key in SETTINGS
      ? SETTINGS[key]
      : (SETTINGS_REGISTRY as Record<string, { default: unknown }>)[key]
          ?.default;
  return {
    getSetting: (key: string) => Promise.resolve(resolve(key)),
    // getSettings, and the registry-default fallback above, are for the
    // PAUSE_SCANNING gate this route now runs first
    // (lib/admin/service-state.ts), which resolves the four operational
    // switches in one go. Falling back to the shipped defaults keeps them
    // all off, which is what every case in this file assumes.
    getSettings: (keys: readonly string[]) =>
      Promise.resolve(Object.fromEntries(keys.map((k) => [k, resolve(k)]))),
  };
});

// A repo scan used to fire no notification at all. It now calls the shared
// tail (lib/webhooks/scan-notifications.ts), mocked at that module boundary
// here so its own two lookups do not consume the mockQuery call sequence the
// scan_history assertions below depend on. What the tail then delivers is
// covered by tests/lib/webhooks/scan-notifications.test.ts.
const mockNotifyScanComplete = vi.fn(async (..._args: unknown[]) => {});
vi.mock("@/lib/webhooks/scan-notifications", () => ({
  notifyScanComplete: (...args: unknown[]) => mockNotifyScanComplete(...args),
}));

const { POST } = await import("@/app/api/internal/scan/github/route");

function postReq(body: unknown) {
  return new Request("http://localhost/api/v3/scan/github", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function treeEntry(path: string, size = 100) {
  return { path, type: "blob" as const, sha: `sha-${path}`, size };
}

beforeEach(() => {
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 5 });
  mockQuery.mockReset();
  mockQuery.mockResolvedValue({ rows: [{ id: 99 }] });
  mockGetDecryptedGithubToken.mockReset();
  mockGetDecryptedGithubToken.mockResolvedValue("gho_token");
  mockGetRepoInfo.mockReset();
  mockGetRepoInfo.mockResolvedValue({ defaultBranch: "main", private: true });
  mockListRepoTree.mockReset();
  mockListRepoTree.mockResolvedValue({
    entries: [treeEntry("src/index.ts")],
    truncated: false,
  });
  mockFetchSelectedFiles.mockReset();
  mockFetchSelectedFiles.mockResolvedValue([
    { path: "src/index.ts", content: "export const x = 1;" },
  ]);
  mockRunPatternSecretsScan.mockReset();
  mockRunPatternSecretsScan.mockReturnValue([]);
  mockRunGithubAiReview.mockReset();
  mockRunGithubAiReview.mockResolvedValue(aiRun());
  mockPlanGithubReview.mockReset();
  mockPlanGithubReview.mockResolvedValue(reviewPlan());
  mockReserveGithubReviewTokens.mockReset();
  mockReserveGithubReviewTokens.mockResolvedValue({
    allowed: true,
    reservation: reservation(),
  });
  mockSettleGithubReviewTokens.mockReset();
  mockSettleGithubReviewTokens.mockResolvedValue(undefined);
  mockReleaseFreeGithubReviewTrial.mockReset();
  mockReleaseFreeGithubReviewTrial.mockResolvedValue(undefined);
  mockCheckGithubReviewQuota.mockReset();
  mockCheckGithubReviewQuota.mockResolvedValue({
    allowed: true,
    usingOwnAi: false,
    usedTokens: 0,
    limitTokens: 200_000,
  });
  mockCheckGlobalRateLimit.mockReset();
  mockCheckGlobalRateLimit.mockResolvedValue({ allowed: true });
  mockNotifyScanComplete.mockClear();
});

describe("POST /api/v3/scan/github", () => {
  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));
    expect(res.status).toBe(401);
  });

  it("rejects a malformed repoFullName", async () => {
    const res = await POST(postReq({ repoFullName: "not-a-valid-name" }));
    expect(res.status).toBe(400);
  });

  it("requires a GitHub connection", async () => {
    mockGetDecryptedGithubToken.mockResolvedValue(null);
    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));
    expect(res.status).toBe(400);
    expect(mockListRepoTree).not.toHaveBeenCalled();
  });

  it("429s when the per-user request rate limit is exceeded, before touching GitHub's API (AUDIT-010, production-readiness #5)", async () => {
    mockCheckGlobalRateLimit.mockResolvedValue({ allowed: false });
    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));
    expect(res.status).toBe(429);
    expect(mockGetDecryptedGithubToken).not.toHaveBeenCalled();
    expect(mockGetRepoInfo).not.toHaveBeenCalled();
    expect(mockListRepoTree).not.toHaveBeenCalled();
    const [config] = mockCheckGlobalRateLimit.mock.calls[0];
    expect(config.key).toBe("scan-github:5");
  });

  it("checks quota before calling GitHub's API, not after (AUDIT-010, production-readiness #5)", async () => {
    mockCheckGithubReviewQuota.mockResolvedValue({
      allowed: false,
      usingOwnAi: false,
      usedTokens: 0,
      limitTokens: 0,
      message: "You've used today's free GitHub AI review.",
    });
    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));
    expect(res.status).toBe(403);
    expect(mockGetRepoInfo).not.toHaveBeenCalled();
    expect(mockListRepoTree).not.toHaveBeenCalled();
  });

  it("rejects when no scannable files remain after filtering", async () => {
    mockListRepoTree.mockResolvedValue({
      entries: [
        { path: "node_modules/x.js", type: "blob", sha: "s", size: 10 },
      ],
      truncated: false,
    });
    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));
    expect(res.status).toBe(400);
  });

  it("a repo over the per-run token ceiling is partly reviewed and pattern scanned whole, instead of a 413", async () => {
    // Six files under the per-file cap whose sum is over the 300k ceiling.
    // This used to answer 413 and scan nothing; the AI review now stops at
    // the ceiling and the pattern scan still covers every file.
    const entries = Array.from({ length: 6 }, (_, i) =>
      treeEntry(`file${i}.ts`, 250_000),
    );
    mockListRepoTree.mockResolvedValue({ entries, truncated: false });
    const fetched = entries.map((e) => ({ path: e.path, content: "x" }));
    mockFetchSelectedFiles.mockResolvedValue(fetched);
    mockPlanGithubReview.mockResolvedValue(
      reviewPlan({ batchesWithinCap: 1, batchesTotal: 6 }),
    );
    mockRunGithubAiReview.mockResolvedValue(
      aiRun({
        stoppedAtRunCap: true,
        filesReviewed: 1,
        filesTotal: 6,
        batchesTotal: 6,
      }),
    );

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(200);
    expect(mockRunPatternSecretsScan.mock.calls[0][0]).toEqual(fetched);
    const json = await res.json();
    expect(json.filesScanned).toBe(6);
    expect(json.aiReviewStoppedAtRunCap).toBe(true);
    expect(json.aiReviewStoppedAtBudget).toBe(false);
    expect(json.aiReviewCoverage).toEqual({
      filesReviewed: 1,
      filesTotal: 6,
      batchesReviewed: 1,
      batchesFailed: 0,
      batchesTotal: 6,
      filesSkippedOverRunCap: [],
    });
  });

  it("when not even the first batch fits under the per-run ceiling, reserves nothing and still runs the pattern scan", async () => {
    mockPlanGithubReview.mockResolvedValue(
      reviewPlan({
        estimate: 0,
        firstBatch: 0,
        inputWithinCap: 0,
        batchesWithinCap: 0,
      }),
    );
    // The plan works from tree sizes; content that turns out smaller can
    // fit the ceiling after all, and then the zero budget is what stops it.
    mockRunGithubAiReview.mockResolvedValue(
      aiRun({ stoppedAtBudget: true, filesReviewed: 0, batchesReviewed: 0 }),
    );

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(200);
    expect(mockReserveGithubReviewTokens).not.toHaveBeenCalled();
    expect(mockRunGithubAiReview).toHaveBeenCalledWith(
      expect.anything(),
      5,
      true,
      0,
    );
    expect(mockSettleGithubReviewTokens).not.toHaveBeenCalled();
    const json = await res.json();
    expect(json.aiReviewStoppedAtRunCap).toBe(true);
    expect(json.aiReviewStoppedAtBudget).toBe(false);
  });

  it("refuses the whole trigger on a plan with no GitHub review once its free trial is used", async () => {
    mockCheckGithubReviewQuota.mockResolvedValue({
      allowed: false,
      usingOwnAi: false,
      usedTokens: 0,
      limitTokens: 0,
      message: "You've used today's free GitHub AI review.",
    });
    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toMatch(/used today's free GitHub AI review/);
    expect(mockFetchSelectedFiles).not.toHaveBeenCalled();
  });

  it("still pattern-scans every file when the plan's window is used up, and says why the AI review did not run", async () => {
    // D13: the pattern scan runs whatever the AI allowance. This answered 403
    // with no scan at all, while the same account with one token left got the
    // full pattern scan.
    mockCheckGithubReviewQuota.mockResolvedValue({
      allowed: false,
      usingOwnAi: false,
      usedTokens: 200_000,
      limitTokens: 200_000,
      message: "You've used all your GitHub review AI tokens for this month.",
    });
    mockRunGithubAiReview.mockResolvedValue(
      aiRun({ stoppedAtBudget: true, filesReviewed: 0, batchesReviewed: 0 }),
    );

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(200);
    expect(mockRunPatternSecretsScan).toHaveBeenCalledTimes(1);
    expect(mockReserveGithubReviewTokens).not.toHaveBeenCalled();
    expect(mockRunGithubAiReview).toHaveBeenCalledWith(
      expect.anything(),
      5,
      true,
      0,
    );
    expect(mockSettleGithubReviewTokens).not.toHaveBeenCalled();
    const json = await res.json();
    expect(json.aiReviewStoppedAtBudget).toBe(true);
    expect(json.aiReviewAllowanceMessage).toMatch(
      /used all your GitHub review AI tokens/,
    );
  });

  it("runs the pattern scan and AI review, saves scan_history with scan_type='github', and returns the result", async () => {
    mockRunPatternSecretsScan.mockReturnValue([
      {
        id: "secret-x--1",
        title: "Hardcoded secret",
        severity: "critical",
        category: "secrets-extended",
        description: "d",
        evidence: "e",
        riskImpact: "r",
        explanation: "x",
        fixSteps: [],
        codeExamples: [],
        location: { file: "src/index.ts" },
      },
    ]);
    mockRunGithubAiReview.mockResolvedValue(aiRun({ totalTokensUsed: 1200 }));

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.summary.total).toBe(1);
    expect(json.summary.critical).toBe(1);
    expect(json.scanHistoryId).toBe(99);
    expect(json.aiTokensUsed).toBe(1200);

    const insertCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(insertCall).toBeDefined();
    const [sql, params] = insertCall!;
    expect(sql).toContain("'github'");
    expect(sql).toContain("is_public");
    expect(sql).toContain("FALSE");
    expect(params[0]).toBe(5); // userId
    expect(params[1]).toBe("octocat/hello-world");
  });

  it("marks the scan incomplete when a pattern check was stopped", async () => {
    const complete = await POST(
      postReq({ repoFullName: "octocat/hello-world" }),
    );
    expect(await complete.json()).not.toHaveProperty("incomplete");

    mockRunPatternSecretsScan.mockImplementation((_files, onCutOff) => {
      onCutOff();
      return [];
    });
    mockQuery.mockClear();
    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));
    expect((await res.json()).incomplete).toEqual(["page-checks"]);
    const [, params] = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    )!;
    const meta = (params as unknown[])
      .filter((v): v is string => typeof v === "string" && v.startsWith("{"))
      .map((v) => JSON.parse(v));
    expect(meta.some((m) => m.incomplete?.[0] === "page-checks")).toBe(true);
  });

  it("leaves a check an admin hid out of the saved scan and its summary", async () => {
    const { invalidateCheckOverridesCache } =
      await import("@/lib/scanner/check-overrides");
    const secret = (id: string, severity: string) => ({
      id,
      title: id,
      severity,
      category: "secrets-extended",
      description: "d",
      evidence: "e",
      riskImpact: "r",
      explanation: "x",
      fixSteps: [],
      codeExamples: [],
      location: { file: "src/index.ts" },
    });
    mockRunPatternSecretsScan.mockReturnValue([
      secret("hidden-secret--1", "critical"),
      secret("other-secret--2", "high"),
    ]);
    mockQuery.mockImplementation(async (sql: string) =>
      String(sql).includes("FROM check_overrides")
        ? { rows: [{ check_id: "hidden-secret", action: "suppress" }] }
        : { rows: [{ id: 99 }] },
    );
    invalidateCheckOverridesCache();
    try {
      const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));
      const json = await res.json();
      expect(json.findings.map((f: { id: string }) => f.id)).toEqual([
        "other-secret--2",
      ]);
      expect(json.summary).toMatchObject({ critical: 0, high: 1, total: 1 });
      const insert = mockQuery.mock.calls.find(([sql]) =>
        String(sql).includes("INSERT INTO scan_history"),
      )!;
      expect(
        JSON.parse(String(insert[1][3])).map((f: { id: string }) => f.id),
      ).toEqual(["other-secret--2"]);
      expect(JSON.parse(String(insert[1][9])).checkOverrides).toEqual({
        "hidden-secret": "suppress",
      });
      expect(mockNotifyScanComplete.mock.calls[0][0]).toMatchObject({
        checkOverrides: { "hidden-secret": "suppress" },
      });
    } finally {
      invalidateCheckOverridesCache();
    }
  });

  it("saves each finding with its confidence and the reasons behind it", async () => {
    mockRunPatternSecretsScan.mockReturnValue([
      {
        id: "secret-x--1",
        title: "Hardcoded secret",
        severity: "critical",
        category: "secrets-extended",
        description: "d",
        evidence: "e",
        riskImpact: "r",
        explanation: "x",
        fixSteps: [],
        codeExamples: [],
        location: { file: "src/index.ts" },
      },
    ]);
    mockQuery.mockImplementation(async () => ({ rows: [{ id: 99 }] }));
    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));
    const json = await res.json();
    expect(json.findings[0].confidenceFactors[0].source).toBe("evidence");
    const insert = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    )!;
    expect(
      JSON.parse(String(insert[1][3]))[0].confidenceFactors[0].source,
    ).toBe("evidence");
  });

  it("uses the caller-supplied ref instead of the repo's default branch", async () => {
    await POST(
      postReq({ repoFullName: "octocat/hello-world", ref: "feature-branch" }),
    );
    // getRepoInfo is still called (it's also where repo visibility comes
    // from), but its defaultBranch is ignored in favor of the caller's ref.
    expect(mockListRepoTree).toHaveBeenCalledWith(
      "gho_token",
      "octocat",
      "hello-world",
      "feature-branch",
    );
  });

  it("passes repo visibility and the reservation's budget through to the AI review", async () => {
    mockGetRepoInfo.mockResolvedValue({
      defaultBranch: "main",
      private: false,
    });
    await POST(postReq({ repoFullName: "octocat/hello-world" }));
    expect(mockRunGithubAiReview).toHaveBeenCalledWith(
      expect.anything(),
      5,
      false,
      40_000,
    );
  });
});

describe("POST /api/v3/scan/github - credit reservation", () => {
  it("reserves the tree's estimate before fetching any content, needing only the first batch's ceiling", async () => {
    mockListRepoTree.mockResolvedValue({
      entries: [treeEntry("src/a.ts", 1200), treeEntry("src/b.ts", 800)],
      truncated: false,
    });
    mockPlanGithubReview.mockResolvedValue(
      reviewPlan({ estimate: 90_000, firstBatch: 45_000, batchesWithinCap: 2 }),
    );

    await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(mockPlanGithubReview).toHaveBeenCalledWith([1200, 800]);
    expect(mockReserveGithubReviewTokens).toHaveBeenCalledWith(
      5,
      90_000,
      45_000,
    );
    expect(
      mockReserveGithubReviewTokens.mock.invocationCallOrder[0],
    ).toBeLessThan(mockFetchSelectedFiles.mock.invocationCallOrder[0]);
  });

  it("partial fit: runs the AI review on what was reserved and says where it stopped", async () => {
    mockReserveGithubReviewTokens.mockResolvedValue({
      allowed: true,
      reservation: reservation({ budget: 50_000 }),
    });
    mockRunGithubAiReview.mockResolvedValue(
      aiRun({
        totalTokensUsed: 44_000,
        stoppedAtBudget: true,
        filesReviewed: 12,
        filesTotal: 40,
        batchesReviewed: 1,
        batchesTotal: 4,
      }),
    );

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(200);
    expect(mockRunGithubAiReview).toHaveBeenCalledWith(
      expect.anything(),
      5,
      true,
      50_000,
    );
    const json = await res.json();
    expect(json.aiReviewStoppedAtBudget).toBe(true);
    expect(json.aiReviewCoverage).toEqual({
      filesReviewed: 12,
      filesTotal: 40,
      batchesReviewed: 1,
      batchesFailed: 0,
      batchesTotal: 4,
      filesSkippedOverRunCap: [],
    });
    expect(json.aiReviewAllowanceMessage).toBeNull();
    expect(mockSettleGithubReviewTokens).toHaveBeenCalledWith(
      expect.objectContaining({ budget: 50_000 }),
      44_000,
    );
  });

  it("no fit: when the account cannot cover the first batch, the pattern scan still runs and the response says why the AI review did not", async () => {
    // Wave 1c's whole-estimate reservation answered 403 here, pattern scan
    // included, for repos 3.9.1 reviewed.
    mockReserveGithubReviewTokens.mockResolvedValue({
      allowed: false,
      busy: false,
      message:
        "The AI review needs at least 40,000 GitHub review tokens to start and your account has 1 left.",
    });
    mockRunPatternSecretsScan.mockReturnValue([
      {
        id: "secret-x--1",
        title: "Hardcoded secret",
        severity: "critical",
        category: "secrets-extended",
        description: "d",
        evidence: "e",
        riskImpact: "r",
        explanation: "x",
        fixSteps: [],
        codeExamples: [],
        location: { file: "src/index.ts" },
      },
    ]);
    mockRunGithubAiReview.mockResolvedValue(
      aiRun({ stoppedAtBudget: true, filesReviewed: 0, batchesReviewed: 0 }),
    );

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(200);
    expect(mockRunPatternSecretsScan).toHaveBeenCalledTimes(1);
    // Handed nothing, so it cannot send a single batch.
    expect(mockRunGithubAiReview).toHaveBeenCalledWith(
      expect.anything(),
      5,
      true,
      0,
    );
    expect(mockSettleGithubReviewTokens).not.toHaveBeenCalled();
    const json = await res.json();
    expect(json.summary.critical).toBe(1);
    expect(json.aiReviewStoppedAtBudget).toBe(true);
    expect(json.aiReviewCoverage.filesReviewed).toBe(0);
    expect(json.aiReviewAllowanceMessage).toMatch(/needs at least 40,000/);
  });

  it("answers 429 while another review of the same account is running", async () => {
    mockReserveGithubReviewTokens.mockResolvedValue({
      allowed: false,
      busy: true,
      message: "Another GitHub repo review is still running on your account.",
    });

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(429);
    expect(mockRunGithubAiReview).not.toHaveBeenCalled();
  });

  it("settles the reservation with the review's real token count", async () => {
    const held = reservation();
    mockReserveGithubReviewTokens.mockResolvedValue({
      allowed: true,
      reservation: held,
    });
    mockRunGithubAiReview.mockResolvedValue(aiRun({ totalTokensUsed: 12_345 }));

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(200);
    expect(mockSettleGithubReviewTokens).toHaveBeenCalledTimes(1);
    expect(mockSettleGithubReviewTokens).toHaveBeenCalledWith(held, 12_345);
  });

  it("settles zero, giving the whole reservation back, and returns the free trial when the run throws", async () => {
    const held = reservation({ budget: null, isFreeTrial: true });
    mockReserveGithubReviewTokens.mockResolvedValue({
      allowed: true,
      reservation: held,
    });
    mockFetchSelectedFiles.mockRejectedValue(new Error("GitHub 502"));

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(500);
    expect(mockSettleGithubReviewTokens).toHaveBeenCalledWith(held, 0);
    expect(mockReleaseFreeGithubReviewTrial).toHaveBeenCalledWith(5);
  });

  it("still answers when settling fails: the review already ran", async () => {
    mockSettleGithubReviewTokens.mockRejectedValue(new Error("pool exhausted"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(200);
    errors.mockRestore();
  });

  it("says when the budget stopped the review before every file", async () => {
    mockRunGithubAiReview.mockResolvedValue(
      aiRun({ totalTokensUsed: 39_000, stoppedAtBudget: true }),
    );

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect((await res.json()).aiReviewStoppedAtBudget).toBe(true);
  });
});

describe("POST /api/v3/scan/github - notifications", () => {
  it("runs the shared notification tail, reporting a repository target rather than a URL one", async () => {
    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));
    expect(res.status).toBe(200);

    expect(mockNotifyScanComplete).toHaveBeenCalledTimes(1);
    expect(mockNotifyScanComplete.mock.calls[0][0]).toMatchObject({
      userId: 5,
      scanId: 99,
      target: { kind: "repository", value: "octocat/hello-world" },
    });
  });

  it("does not notify when the scan_history row could not be written", async () => {
    // The AI switch is read first and a failed read refuses the scan, so only
    // the history write fails here.
    mockQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes("user_ai_configs")) return { rows: [] };
      throw new Error("pool exhausted");
    });

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(200);
    expect(mockNotifyScanComplete).not.toHaveBeenCalled();
  });
});

describe("POST /api/v3/scan/github - the free plan's edge (owner decision D19, 2026-11-07)", () => {
  // A free plan once its trial is used: the scan is paid for by credits or it
  // does not run. Credits below one AI batch used to fall through to a free
  // pattern scan, so a token of credit bought unlimited scans and was never
  // spent.
  function freePlanTrialUsed(creditBalance: number) {
    mockCheckGithubReviewQuota.mockResolvedValue(
      creditBalance > 0
        ? {
            allowed: true,
            usingOwnAi: false,
            usedTokens: 0,
            limitTokens: 0,
            creditCovered: true,
            creditBalance,
          }
        : {
            allowed: false,
            usingOwnAi: false,
            usedTokens: 0,
            limitTokens: 0,
            creditBalance: 0,
            message: "You've used today's free GitHub AI review.",
          },
    );
  }

  it("zero credits: 403 before GitHub is called", async () => {
    freePlanTrialUsed(0);

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(403);
    expect(mockGetRepoInfo).not.toHaveBeenCalled();
    expect(mockRunPatternSecretsScan).not.toHaveBeenCalled();
  });

  it("credits below one batch: the same 403, and no pattern scan", async () => {
    freePlanTrialUsed(39_999);
    mockReserveGithubReviewTokens.mockResolvedValue({
      allowed: false,
      busy: false,
      planGate: true,
      message:
        "The AI review needs at least 40,000 GitHub review tokens to start on this repo and your credit balance is 39,999.",
    });

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/needs at least 40,000/);
    expect(mockFetchSelectedFiles).not.toHaveBeenCalled();
    expect(mockRunPatternSecretsScan).not.toHaveBeenCalled();
    expect(mockRunGithubAiReview).not.toHaveBeenCalled();
    expect(mockSettleGithubReviewTokens).not.toHaveBeenCalled();
    const saved = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(saved).toBeUndefined();
  });

  it("exactly one batch of credits: runs, held to that one batch", async () => {
    freePlanTrialUsed(40_000);
    mockReserveGithubReviewTokens.mockResolvedValue({
      allowed: true,
      reservation: reservation({ budget: 40_000, creditCovered: true }),
    });

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(200);
    expect(mockRunPatternSecretsScan).toHaveBeenCalledTimes(1);
    expect(mockRunGithubAiReview).toHaveBeenCalledWith(
      expect.anything(),
      5,
      true,
      40_000,
    );
  });

  it("trial unused: runs as the trial", async () => {
    mockCheckGithubReviewQuota.mockResolvedValue({
      allowed: true,
      usingOwnAi: false,
      usedTokens: 0,
      limitTokens: 0,
      isFreeTrial: true,
      creditBalance: 0,
    });
    mockReserveGithubReviewTokens.mockResolvedValue({
      allowed: true,
      reservation: reservation({ budget: null, isFreeTrial: true }),
    });
    mockRunGithubAiReview.mockResolvedValue(aiRun({ totalTokensUsed: 900 }));

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(200);
    expect(mockRunGithubAiReview).toHaveBeenCalledWith(
      expect.anything(),
      5,
      true,
      null,
    );
    expect(mockReleaseFreeGithubReviewTrial).not.toHaveBeenCalled();
  });

  // Owner decision D22: with no AI batch under the per-run ceiling there is
  // no reservation, so nothing would claim the trial or spend a credit, and
  // the pattern scan ran free every time. The free plan gets the zero-credit
  // 403 instead, trial used or not; a paid plan keeps D13.
  describe("no AI batch fits the per-run ceiling", () => {
    const noBatchFits = () =>
      mockPlanGithubReview.mockResolvedValue(
        reviewPlan({
          estimate: 0,
          firstBatch: 0,
          inputWithinCap: 0,
          batchesWithinCap: 0,
        }),
      );

    function expectRefusedBeforeContent() {
      expect(mockReserveGithubReviewTokens).not.toHaveBeenCalled();
      expect(mockFetchSelectedFiles).not.toHaveBeenCalled();
      expect(mockRunPatternSecretsScan).not.toHaveBeenCalled();
      expect(mockRunGithubAiReview).not.toHaveBeenCalled();
      expect(mockReleaseFreeGithubReviewTrial).not.toHaveBeenCalled();
      const saved = mockQuery.mock.calls.find(([sql]) =>
        String(sql).includes("INSERT INTO scan_history"),
      );
      expect(saved).toBeUndefined();
    }

    it("trial unused: the same 403, the trial is not claimed and the message says it is still available", async () => {
      noBatchFits();
      mockCheckGithubReviewQuota.mockResolvedValue({
        allowed: true,
        usingOwnAi: false,
        usedTokens: 0,
        limitTokens: 0,
        isFreeTrial: true,
        creditBalance: 0,
      });

      const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

      expect(res.status).toBe(403);
      const { error } = await res.json();
      expect(error).toMatch(
        /^No file in this repository is small enough for one AI review batch/,
      );
      expect(error).toMatch(/free GitHub AI review is still available/);
      expectRefusedBeforeContent();
    });

    it.each([1, 39_999, 5_000_000])(
      "trial used with %i credits: the same 403, and no credit is spent",
      async (creditBalance) => {
        noBatchFits();
        freePlanTrialUsed(creditBalance);

        const res = await POST(
          postReq({ repoFullName: "octocat/hello-world" }),
        );

        expect(res.status).toBe(403);
        const { error } = await res.json();
        expect(error).toMatch(
          /^No file in this repository is small enough for one AI review batch/,
        );
        expect(error).toMatch(/credits were not spent/);
        expectRefusedBeforeContent();
      },
    );

    it("trial used with zero credits: still the pre-check's 403, before GitHub is called", async () => {
      noBatchFits();
      freePlanTrialUsed(0);

      const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

      expect(res.status).toBe(403);
      expect((await res.json()).error).toMatch(/used today's free/);
      expect(mockGetRepoInfo).not.toHaveBeenCalled();
    });

    it("one batch fits: the free plan is not refused here and goes to the reservation", async () => {
      freePlanTrialUsed(40_000);
      mockReserveGithubReviewTokens.mockResolvedValue({
        allowed: true,
        reservation: reservation({ budget: 40_000, creditCovered: true }),
      });

      const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

      expect(res.status).toBe(200);
      expect(mockReserveGithubReviewTokens).toHaveBeenCalledTimes(1);
    });

    it.each<[string, Record<string, unknown>]>([
      [
        "a paid plan",
        { allowed: true, usingOwnAi: false, usedTokens: 0, limitTokens: 1 },
      ],
      [
        "an account with its own AI key",
        { allowed: true, usingOwnAi: true, usedTokens: 0, limitTokens: -1 },
      ],
      [
        "billing switched off",
        { allowed: true, usingOwnAi: false, usedTokens: 0, limitTokens: -1 },
      ],
    ])("%s keeps the pattern scan (D13)", async (_label, quota) => {
      noBatchFits();
      mockCheckGithubReviewQuota.mockResolvedValue(quota);
      mockRunGithubAiReview.mockResolvedValue(
        aiRun({ stoppedAtRunCap: true, filesReviewed: 0, batchesReviewed: 0 }),
      );

      const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

      expect(res.status).toBe(200);
      expect(mockRunPatternSecretsScan).toHaveBeenCalledTimes(1);
      expect(mockReserveGithubReviewTokens).not.toHaveBeenCalled();
      expect((await res.json()).aiReviewStoppedAtRunCap).toBe(true);
    });
  });

  it("a paid plan the gate refuses keeps the pattern scan and the allowance notice", async () => {
    mockReserveGithubReviewTokens.mockResolvedValue({
      allowed: false,
      busy: false,
      planGate: false,
      message: "The AI review needs at least 40,000 GitHub review tokens.",
    });
    mockRunGithubAiReview.mockResolvedValue(
      aiRun({ stoppedAtBudget: true, filesReviewed: 0, batchesReviewed: 0 }),
    );

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(200);
    expect(mockRunPatternSecretsScan).toHaveBeenCalledTimes(1);
    expect((await res.json()).aiReviewAllowanceMessage).toMatch(
      /needs at least 40,000/,
    );
  });
});

describe("POST /api/v3/scan/github - coverage is stored with the scan (owner decision D20, 2026-11-07)", () => {
  function insertCall() {
    const call = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(call).toBeDefined();
    return call as [string, unknown[]];
  }

  it("writes the AI review coverage into result_meta, the same fields the response carries", async () => {
    mockRunGithubAiReview.mockResolvedValue(
      aiRun({
        stoppedAtBudget: true,
        filesReviewed: 12,
        filesTotal: 40,
        batchesReviewed: 1,
        batchesFailed: 1,
        batchesTotal: 4,
        filesSkippedOverRunCap: ["data/huge.json"],
      }),
    );

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));
    const json = await res.json();

    const [sql, params] = insertCall();
    expect(sql).toContain("result_meta");
    const meta = JSON.parse(String(params.at(-1)));
    expect(meta).toEqual({
      filesScanned: json.filesScanned,
      filesSkippedByCaps: json.filesSkippedByCaps,
      filesSkippedByRules: json.filesSkippedByRules,
      treeTruncated: json.treeTruncated,
      aiReviewSkipped: json.aiReviewSkipped,
      aiReviewKeyUnreadable: false,
      aiReviewDisabled: false,
      aiReviewStoppedAtBudget: json.aiReviewStoppedAtBudget,
      aiReviewStoppedAtRunCap: json.aiReviewStoppedAtRunCap,
      aiReviewCoverage: json.aiReviewCoverage,
    });
    expect(meta.aiReviewCoverage).toEqual({
      filesReviewed: 12,
      filesTotal: 40,
      batchesReviewed: 1,
      batchesFailed: 1,
      batchesTotal: 4,
      filesSkippedOverRunCap: ["data/huge.json"],
    });
  });

  it("does not store the allowance message, which describes the account's balance at that moment", async () => {
    mockReserveGithubReviewTokens.mockResolvedValue({
      allowed: false,
      busy: false,
      planGate: false,
      message: "your account has 1,234 left",
    });

    await POST(postReq({ repoFullName: "octocat/hello-world" }));

    const [, params] = insertCall();
    expect(String(params.at(-1))).not.toMatch(/1,234/);
  });
});

// The account's own "AI disabled" switch, which /scan/verify and the AI
// summary already honour. The AI review is what sends repository source to a
// model, so it is the part refused; the pattern scan is local and still runs.
describe("POST /api/v3/scan/github - AI switched off in the account's settings", () => {
  function aiDisabledFor(value: unknown) {
    mockQuery.mockImplementation(async (sql: string) =>
      String(sql).includes("user_ai_configs")
        ? { rows: [{ ai_disabled: value }] }
        : { rows: [{ id: 99 }] },
    );
  }

  function insertedMeta() {
    const call = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO scan_history"),
    );
    expect(call).toBeDefined();
    return JSON.parse(String((call as [string, unknown[]])[1].at(-1)));
  }

  it("runs the pattern scan on a paid plan and never starts, reserves or charges the AI review", async () => {
    aiDisabledFor(true);
    mockRunPatternSecretsScan.mockReturnValue([
      {
        id: "secret-1",
        title: "Hardcoded secret",
        severity: "high",
        category: "secrets",
      },
    ]);

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(200);
    expect(mockRunPatternSecretsScan).toHaveBeenCalledTimes(1);
    expect(mockRunGithubAiReview).not.toHaveBeenCalled();
    expect(mockReserveGithubReviewTokens).not.toHaveBeenCalled();
    expect(mockSettleGithubReviewTokens).not.toHaveBeenCalled();
    const json = await res.json();
    expect(json.aiReviewDisabled).toBe(true);
    expect(json.aiTokensUsed).toBe(0);
    expect(json.aiReviewAllowanceMessage).toBeNull();
    expect(json.aiReviewSkipped).toBe(false);
    expect(json.aiReviewStoppedAtBudget).toBe(false);
    expect(json.aiReviewCoverage).toMatchObject({
      filesReviewed: 0,
      filesTotal: 1,
    });
    expect(json.findings.map((f: { id: string }) => f.id)).toEqual([
      "secret-1",
    ]);
    // A scan reopened from history says the same.
    expect(insertedMeta().aiReviewDisabled).toBe(true);
  });

  it("does not let a spent allowance message stand in for the reason", async () => {
    aiDisabledFor(true);
    mockCheckGithubReviewQuota.mockResolvedValue({
      allowed: false,
      usingOwnAi: false,
      usedTokens: 200_000,
      limitTokens: 200_000,
      message: "Your GitHub review allowance is used up.",
    });

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(200);
    expect((await res.json()).aiReviewAllowanceMessage).toBeNull();
  });

  // On the free plan the repo scan is paid for as its AI review. A
  // pattern-only scan there would be free on every request (owner decision
  // D22), so the request is refused, before GitHub is asked for anything and
  // with the trial left unclaimed.
  it("refuses on the free plan, before calling GitHub, with nothing claimed", async () => {
    aiDisabledFor(true);
    mockCheckGithubReviewQuota.mockResolvedValue({
      allowed: true,
      usingOwnAi: false,
      usedTokens: 0,
      limitTokens: 0,
      isFreeTrial: true,
    });

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(403);
    expect((await res.json()).error).toContain("AI is disabled");
    expect(mockGetRepoInfo).not.toHaveBeenCalled();
    expect(mockListRepoTree).not.toHaveBeenCalled();
    expect(mockReserveGithubReviewTokens).not.toHaveBeenCalled();
    expect(mockRunPatternSecretsScan).not.toHaveBeenCalled();
  });

  it.each([false, null])(
    "reviews as usual when ai_disabled is %s",
    async (value) => {
      aiDisabledFor(value);
      const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));
      expect(res.status).toBe(200);
      expect(mockRunGithubAiReview).toHaveBeenCalledTimes(1);
      expect((await res.json()).aiReviewDisabled).toBe(false);
    },
  );

  it("refuses, and sends no source to the model, when the AI switch cannot be read", async () => {
    // Treating a failed read as "AI on" sent repository source to the model
    // for an account that had switched AI off, whenever the read failed.
    mockQuery.mockImplementation(async (sql: string) => {
      if (String(sql).includes("user_ai_configs")) throw new Error("db down");
      return { rows: [{ id: 99 }] };
    });
    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));
    expect(res.status).toBe(500);
    expect(mockRunGithubAiReview).not.toHaveBeenCalled();
  });
});

// Every GitHub 4xx used to come back as "An unexpected error occurred" with a
// 500 and an error log: a revoked token, a typo'd repo, an empty repo and a
// rate limit all looked like an outage, and none told the user what to fix.
describe("POST /api/v3/scan/github - GitHub's own errors", () => {
  function githubFails(
    status: number,
    extra: { rateLimited?: boolean; retryAfterSeconds?: number | null } = {},
  ) {
    mockGetRepoInfo.mockRejectedValue(
      new GithubApiError(`GitHub repo lookup HTTP ${status}`, status, extra),
    );
  }

  it.each<[number, number, RegExp]>([
    [401, 400, /GitHub connection (has )?expired.*[Rr]econnect/],
    [403, 404, /not found or not accessible/],
    [404, 404, /not found or not accessible/],
    [409, 422, /empty/],
  ])(
    "maps GitHub's %i to %i with a message that says what to do, and logs nothing",
    async (githubStatus, status, message) => {
      githubFails(githubStatus);
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});

      const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

      expect(res.status).toBe(status);
      expect((await res.json()).error).toMatch(message);
      expect(errors).not.toHaveBeenCalled();
      expect(mockReserveGithubReviewTokens).not.toHaveBeenCalled();
      errors.mockRestore();
    },
  );

  it("maps an empty repo's 409 from the tree call too", async () => {
    mockListRepoTree.mockRejectedValue(
      new GithubApiError("GitHub tree fetch HTTP 409", 409),
    );
    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));
    expect(res.status).toBe(422);
  });

  it.each<[number, number | null, string]>([
    [403, 120, "120"],
    [429, 7, "7"],
    [429, null, "60"],
  ])(
    "a rate-limited %i becomes a 429 with Retry-After",
    async (githubStatus, retryAfterSeconds, header) => {
      githubFails(githubStatus, { rateLimited: true, retryAfterSeconds });
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});

      const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

      expect(res.status).toBe(429);
      expect(res.headers.get("Retry-After")).toBe(header);
      expect((await res.json()).error).toMatch(/rate limit/i);
      expect(errors).not.toHaveBeenCalled();
      errors.mockRestore();
    },
  );

  it("keeps a 500 for GitHub failing on its side", async () => {
    githubFails(502);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

    expect(res.status).toBe(500);
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe("POST /api/v3/scan/github - the ref field (owner decision D26)", () => {
  it("answers an unknown branch, tag or commit with a 422 that names it", async () => {
    mockListRepoTree.mockRejectedValue(
      new GithubApiError("GitHub tree fetch HTTP 404", 404),
    );

    const res = await POST(
      postReq({ repoFullName: "octocat/hello-world", ref: "no-such-branch" }),
    );

    expect(res.status).toBe(422);
    expect((await res.json()).error).toContain("no-such-branch");
    expect(mockReserveGithubReviewTokens).not.toHaveBeenCalled();
  });

  it("returns the ref it scanned, the default branch when none was sent", async () => {
    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));
    expect((await res.json()).ref).toBe("main");
  });

  it.each([42, "x".repeat(256)])(
    "refuses a ref that is not one (%s)",
    async (ref) => {
      const res = await POST(
        postReq({ repoFullName: "octocat/hello-world", ref }),
      );
      expect(res.status).toBe(400);
      expect(mockGetRepoInfo).not.toHaveBeenCalled();
    },
  );
});

describe("POST /api/v3/scan/github - what the file selection left out", () => {
  it("reports cap skips as a count, rule skips beside it, and GitHub's own truncation", async () => {
    SETTINGS.GITHUB_REVIEW_MAX_FILES = 3;
    try {
      mockListRepoTree.mockResolvedValue({
        entries: [
          treeEntry("package-lock.json"),
          ...Array.from({ length: 5 }, (_, i) => treeEntry(`src/f${i}.ts`)),
        ],
        truncated: true,
      });

      const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));

      const json = await res.json();
      expect(json.filesSkippedByCaps).toBe(2);
      expect(json.filesSkippedByRules).toBe(1);
      expect(json.treeTruncated).toBe(true);
    } finally {
      SETTINGS.GITHUB_REVIEW_MAX_FILES = 300;
    }
  });

  it("says the tree was complete when GitHub did not truncate it", async () => {
    const res = await POST(postReq({ repoFullName: "octocat/hello-world" }));
    const json = await res.json();
    expect(json.treeTruncated).toBe(false);
    expect(json.filesSkippedByCaps).toBe(0);
  });
});
