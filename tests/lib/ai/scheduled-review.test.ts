import { beforeEach, describe, expect, it, vi } from "vitest";
import { RUN_NOTES } from "@/lib/scanner/schedule-run-notes";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));
const mockDisabled = vi.fn();
vi.mock("@/lib/ai/user-ai-config", () => ({
  isAiDisabledForUser: (id: number) => mockDisabled(id),
}));
const mockReserve = vi.fn();
vi.mock("@/lib/billing/ai-usage", () => ({
  reserveAiTokens: (...args: unknown[]) => mockReserve(...args),
  checkAiUsageQuota: async () => ({ usingOwnAi: false }),
}));
const mockVerify = vi.fn();
vi.mock("@/lib/ai/verify-findings", () => ({
  estimateVerifyTokens: async () => ({ estimate: 900, minimum: 100 }),
  isAskableFinding: (f: unknown) => !!f,
  runAiVerification: (...args: unknown[]) => mockVerify(...args),
}));
const mockSummary = vi.fn();
vi.mock("@/lib/ai/scan-summary", () => ({
  generateScanSummary: (...args: unknown[]) => mockSummary(...args),
}));

const { queueReview, reviewScheduledScan } =
  await import("@/lib/ai/scheduled-review");

const RESERVATION = { budget: 900 };
let findings: unknown[];

beforeEach(() => {
  vi.clearAllMocks();
  findings = [{ id: "a" }, { id: "b" }];
  mockQuery.mockImplementation(async (sql: string) =>
    sql.startsWith("SELECT")
      ? { rows: [{ id: 5, url: "https://example.com", findings }] }
      : { rows: [] },
  );
  mockDisabled.mockResolvedValue(false);
  mockReserve.mockResolvedValue({ allowed: true, reservation: RESERVATION });
  mockVerify.mockResolvedValue({ configured: true, verdicts: 2, attempted: 2 });
  mockSummary.mockResolvedValue("Fix the header first.");
});

describe("reviewScheduledScan", () => {
  it("checks the findings on the allowance, then saves a summary of the result", async () => {
    mockVerify.mockImplementation(async () => {
      findings = [{ id: "a", aiVerdict: "confirmed" }];
      return { configured: true, verdicts: 2, attempted: 2 };
    });

    expect(await reviewScheduledScan(5, 42)).toEqual({
      summary: "Fix the header first.",
      problem: null,
    });
    expect(mockReserve).toHaveBeenCalledWith(42, 900, 100);
    expect(mockVerify.mock.calls[0].slice(2)).toEqual([5, 42, RESERVATION]);
    expect(mockSummary.mock.calls[0][0].findings).toEqual(findings);
    const [sql, params] = mockQuery.mock.calls.at(-1)!;
    expect(sql).toContain("UPDATE scan_history");
    expect(params).toEqual([
      JSON.stringify({ aiSummary: "Fix the header first." }),
      5,
      42,
    ]);
  });

  it("sends nothing to the AI for someone who turned it off", async () => {
    mockDisabled.mockResolvedValue(true);
    expect(await reviewScheduledScan(5, 42)).toEqual({
      summary: null,
      problem: RUN_NOTES.aiOff,
    });
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockSummary).not.toHaveBeenCalled();
  });

  it.each([
    [
      "the allowance is empty",
      { allowed: false, busy: false },
      null,
      "aiAllowance",
    ],
    [
      "another check holds it",
      { allowed: false, busy: true },
      null,
      "aiUnfinished",
    ],
    [
      "it runs out partway",
      null,
      { verdicts: 1, budgetExhausted: true },
      "aiAllowance",
    ],
    ["the provider is down", null, { verdicts: 0 }, "aiUnfinished"],
    [
      "the saved key is unreadable",
      null,
      { verdicts: 0, message: "x" },
      "aiKey",
    ],
  ] as const)(
    "says so when %s, and still sums up",
    async (_, gate, outcome, note) => {
      if (gate) mockReserve.mockResolvedValue({ ...gate, message: "no" });
      if (outcome)
        mockVerify.mockResolvedValue({
          configured: true,
          attempted: 2,
          ...outcome,
        });
      expect(await reviewScheduledScan(5, 42)).toEqual({
        summary: "Fix the header first.",
        problem: RUN_NOTES[note],
      });
    },
  );

  it("spends nothing on a clean scan but its summary", async () => {
    findings = [];
    expect((await reviewScheduledScan(5, 42)).problem).toBeNull();
    expect(mockReserve).not.toHaveBeenCalled();
  });
});

describe("queueReview", () => {
  it("runs one account's reviews one after another, past a job that throws", async () => {
    const order: string[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    queueReview(1, async () => {
      await held;
      order.push("first");
      throw new Error("boom");
    });
    queueReview(1, async () => void order.push("second"));
    queueReview(2, async () => void order.push("other account"));
    await vi.waitFor(() => expect(order).toEqual(["other account"]));
    release();
    await vi.waitFor(() =>
      expect(order).toEqual(["other account", "first", "second"]),
    );
  });
});
