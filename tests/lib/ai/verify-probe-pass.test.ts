/**
 * What a verification pass does with its probe (lib/ai/verify-findings.ts over
 * lib/ai/verify-probe.ts): a refused, challenged or failed probe leaves the
 * finding uncertain without asking the model, the scan's own response and
 * DNS answers reach the prompt, and each crawl page is judged on its own
 * response. safeFetch, DNS, the database and the provider are mocked.
 */
import { scanRowDb } from "../../_helpers/scan-row-db";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Vulnerability } from "@/lib/scanner/types";
import type { AiTokenReservation } from "@/lib/billing/ai-usage";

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

const mockSettleAiTokens = vi.fn();
vi.mock("@/lib/billing/ai-usage", () => ({
  settleAiTokens: (...args: unknown[]) => mockSettleAiTokens(...args),
}));

const dns = vi.hoisted(() => ({ txt: vi.fn(), mx: vi.fn() }));
vi.mock("node:dns/promises", () => ({
  resolveTxt: (...a: unknown[]) => dns.txt(...a),
  resolveMx: (...a: unknown[]) => dns.mx(...a),
  resolveNs: async () => [],
  resolveCname: async () => [],
}));

const { verifyFindingsBatchWithOutcome, runAiVerification } =
  await import("@/lib/ai/verify-findings");
const { SCANNER_UA } = await import("@/lib/scanner/user-agent");

function finding(id: string, extra: Partial<Vulnerability> = {}) {
  return {
    id,
    title: `Finding ${id}`,
    severity: "medium",
    category: "headers",
    description: "",
    evidence: "some evidence",
    riskImpact: "",
    explanation: "",
    fixSteps: [],
    codeExamples: [],
    ...extra,
  } as unknown as Vulnerability;
}

function page(
  status: number,
  body = "<html></html>",
  headers: Record<string, string> = {},
  url = "https://example.com",
) {
  return {
    status,
    url,
    headers: new Headers(headers),
    body: new Response(body).body,
  };
}

function modelAnswer(verdict: string, reason = "because") {
  return {
    ok: true,
    json: async () => ({
      choices: [
        {
          message: {
            content: JSON.stringify({ verdict, confidence: 90, reason }),
          },
        },
      ],
    }),
  };
}

/** The data block of the prompt a model call was sent. */
function promptData(callIndex = 0): Record<string, unknown> {
  const init = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[
    callIndex
  ][1] as RequestInit;
  const content = JSON.parse(init.body as string).messages[1].content as string;
  const block =
    /^<<<SCAN_DATA (\w+)>>>\n([\s\S]*?)\n<<<END_SCAN_DATA \1>>>$/m.exec(
      content,
    );
  return JSON.parse(block![2]);
}

function reservation(): AiTokenReservation {
  return {
    userId: 42,
    usingOwnAi: false,
    windowStart: new Date(0),
    budget: null,
    windowPortion: 0,
    creditPortion: 0,
    slotKey: null,
    settled: false,
  };
}

const originalFetch = global.fetch;
const originalEnv = { ...process.env };

beforeEach(() => {
  mockQuery.mockReset();
  mockSafeFetch.mockReset();
  mockSettleAiTokens.mockReset();
  dns.txt.mockReset();
  dns.mx.mockReset();
  dns.txt.mockRejectedValue(Object.assign(new Error("x"), { code: "ENODATA" }));
  dns.mx.mockRejectedValue(Object.assign(new Error("x"), { code: "ENODATA" }));
  process.env.AI_BASE_URL = "https://api.example-llm.test/v1";
  process.env.AI_API_KEY = "test-key";
  delete process.env.AI_PROVIDER;
  delete process.env.AI_MODEL;
  global.fetch = vi.fn().mockResolvedValue(modelAnswer("confirmed"));
});

afterEach(() => {
  global.fetch = originalFetch;
  process.env = { ...originalEnv };
});

describe("a probe that is not the site's page", () => {
  it.each([
    ["a 403", () => page(403, "403 Forbidden", { "x-frame-options": "DENY" })],
    [
      "a Cloudflare challenge",
      () =>
        page(403, "<title>Just a moment...</title>", {
          "cf-mitigated": "challenge",
        }),
    ],
    ["a 503", () => page(503, "unavailable")],
  ])(
    "%s leaves every finding uncertain, calls no model and costs nothing",
    async (_label, answer) => {
      mockSafeFetch.mockResolvedValue(answer());

      const { findings, outcome } = await verifyFindingsBatchWithOutcome(
        "https://example.com",
        [finding("hsts-missing--a"), finding("csp-missing--b")],
        null,
        reservation(),
      );

      expect(global.fetch).not.toHaveBeenCalled();
      expect(findings.map((f) => f.aiVerdict)).toEqual([
        "uncertain",
        "uncertain",
      ]);
      expect(findings[0].aiReason).toContain(
        "cannot be compared with the scan",
      );
      expect(outcome).toMatchObject({
        configured: true,
        verdicts: 2,
        attempted: 2,
      });
      expect(mockSettleAiTokens).toHaveBeenCalledWith(expect.anything(), 0);
    },
  );

  it("is left uncertain when the fetch itself fails", async () => {
    mockSafeFetch.mockRejectedValue(new Error("connection refused"));
    const { findings } = await verifyFindingsBatchWithOutcome(
      "https://example.com",
      [finding("hsts-missing--a")],
      null,
      null,
    );
    expect(global.fetch).not.toHaveBeenCalled();
    expect(findings[0]).toMatchObject({ aiVerdict: "uncertain" });
    expect(findings[0].aiReason).toContain("connection refused");
  });

  it("is still persisted on the scan, but writes no feedback row", async () => {
    mockSafeFetch.mockResolvedValue(page(403, "403 Forbidden"));
    mockQuery.mockImplementation(
      scanRowDb({ findings: [finding("hsts-missing--a")] }),
    );

    await runAiVerification(
      "https://example.com",
      [finding("hsts-missing--a")],
      42,
      7,
      null,
    );

    expect(global.fetch).not.toHaveBeenCalled();
    const writes = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).startsWith("UPDATE scan_history"),
    );
    expect(writes).toHaveLength(1);
    const saved = JSON.parse(writes[0][1][0] as string);
    expect(saved[0].aiVerdict).toBe("uncertain");
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("scan_finding_feedback"),
      ),
    ).toBe(false);
  });
});

describe("the probe's request", () => {
  it("carries the page fetch's User-Agent, the VulnRadar/1.0 token included", async () => {
    mockSafeFetch.mockResolvedValue(page(200));
    await verifyFindingsBatchWithOutcome(
      "https://example.com",
      [finding("hsts-missing--a")],
      null,
      null,
    );
    const init = mockSafeFetch.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)["User-Agent"]).toBe(
      SCANNER_UA,
    );
  });
});

describe("what the scan itself received", () => {
  it("reaches the prompt as scanner_response_headers, from the scan's stored row", async () => {
    mockSafeFetch.mockResolvedValue(
      page(200, "<html></html>", { server: "nginx" }),
    );
    mockQuery.mockImplementation(async (sql: string) =>
      String(sql).startsWith("SELECT response_headers")
        ? {
            rows: [
              {
                response_headers: {
                  server: "nginx",
                  "x-frame-options": "DENY",
                },
                result_meta: { page: { status: 200 } },
              },
            ],
          }
        : { rows: [] },
    );

    await runAiVerification(
      "https://example.com",
      [finding("clickjack-missing--a")],
      42,
      null,
      null,
    );

    expect(mockQuery.mock.calls[0][1]).toEqual([42]);
    expect(promptData().scanner_response_headers).toEqual({
      server: "nginx",
      "x-frame-options": "DENY",
    });
  });

  it("is left out when the row cannot be read, and the pass still runs", async () => {
    mockSafeFetch.mockResolvedValue(page(200));
    mockQuery.mockImplementation(async (sql: string) => {
      if (String(sql).startsWith("SELECT response_headers")) {
        throw new Error("db down");
      }
      return { rows: [] };
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});

    const outcome = await runAiVerification(
      "https://example.com",
      [finding("clickjack-missing--a")],
      42,
      null,
      null,
    );

    expect(outcome.verdicts).toBe(1);
    expect(promptData().scanner_response_headers).toBeUndefined();
    err.mockRestore();
  });

  it("is not sent on a batch, which has no scan row", async () => {
    mockSafeFetch.mockResolvedValue(page(200));
    await verifyFindingsBatchWithOutcome(
      "https://example.com",
      [finding("clickjack-missing--a")],
      null,
      null,
    );
    expect(promptData().scanner_response_headers).toBeUndefined();
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe("DNS context", () => {
  it("is in the prompt of a DNS or email finding and only of those", async () => {
    mockSafeFetch.mockResolvedValue(page(200));
    dns.txt.mockResolvedValue([["v=spf1 -all"]]);

    await verifyFindingsBatchWithOutcome(
      "https://example.com",
      [finding("async-mx-record-missing--a"), finding("hsts-missing--b")],
      null,
      null,
    );

    const prompts = (global.fetch as ReturnType<typeof vi.fn>).mock.calls.map(
      (_c, i) => promptData(i),
    );
    const dnsOne = prompts.find((p) => p.dns_context);
    const other = prompts.find((p) => !p.dns_context);
    expect(prompts).toHaveLength(2);
    expect(dnsOne).toBeDefined();
    expect(other).toBeDefined();
    expect(
      (dnsOne!.dns_context as { names: Record<string, { txt: string[] }> })
        .names["example.com"].txt,
    ).toEqual(["v=spf1 -all"]);
  });
});

describe("a crawl's pages", () => {
  it("are judged on their own response: a refused page leaves only its findings uncertain", async () => {
    mockSafeFetch.mockImplementation(async (url: string) =>
      url.endsWith("/admin")
        ? page(403, "403 Forbidden", {}, url)
        : page(200, "<html></html>", {}, url),
    );

    const { findings } = await verifyFindingsBatchWithOutcome(
      "https://example.com",
      [
        finding("hsts-missing--a"),
        finding("csp-missing--b", {
          affectedPages: ["https://example.com/admin", "https://example.com/x"],
        }),
      ],
      null,
      null,
    );

    expect(mockSafeFetch).toHaveBeenCalledTimes(2);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(findings[0].aiVerdict).toBe("confirmed");
    expect(findings[1].aiVerdict).toBe("uncertain");
  });
});

describe("the reason and the probe status kept on the feedback row", () => {
  it("strips a NUL from the reason, which a text column would refuse for the whole chunk", async () => {
    mockSafeFetch.mockResolvedValue(page(200));
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      modelAnswer("possible_fp", "header\u0000 present"),
    );

    await runAiVerification(
      "https://example.com",
      [finding("hsts-missing--a")],
      42,
      7,
      null,
    );

    const call = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("scan_finding_feedback"),
    );
    expect(call![1].slice(5)).toEqual([["header present"], ["ok"]]);
  });
});
