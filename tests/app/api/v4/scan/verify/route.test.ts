/**
 * Route-level tests for POST /api/v3/scan/verify (AI re-verification of a
 * scan's existing findings). The DB and session boundary are mocked, and
 * runAiVerification (lib/ai/verify-findings.ts) is mocked outright since it
 * is itself an LLM network boundary, the same category as fetch.
 *
 * checkRateLimit (lib/rate-limiting/rate-limit.ts) is mocked at its module
 * boundary rather than exercised for real: it is itself DB-backed (via the
 * same pool this file already mocks for the route's own queries), and
 * letting it run for real would consume mockQuery call slots the "not
 * called" / call-count assertions below depend on, the same reasoning
 * tests/app/api/v3/scan/bulk/route.test.ts documents for mocking
 * lib/config/runtime-config.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { expectSchema, inSpace } from "../../_contract";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

const mockValidateApiKey = vi.fn();
vi.mock("@/lib/api/api-keys", () => ({
  validateApiKey: (...args: unknown[]) => mockValidateApiKey(...args),
}));

const mockRunAiVerification = vi.fn();
const mockEstimateVerifyTokens = vi.fn();
vi.mock("@/lib/ai/verify-findings", () => ({
  runAiVerification: (...args: unknown[]) => mockRunAiVerification(...args),
  estimateVerifyTokens: (...args: unknown[]) =>
    mockEstimateVerifyTokens(...args),
}));

const mockCheckRateLimit = vi.fn();
vi.mock("@/lib/rate-limiting/rate-limit", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/rate-limiting/rate-limit")>();
  return {
    ...actual,
    checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  };
});

const mockReserveAiTokens = vi.fn();
vi.mock("@/lib/billing/ai-usage", () => ({
  reserveAiTokens: (...args: unknown[]) => mockReserveAiTokens(...args),
}));

const mockCheckAccessRules = vi.fn();
vi.mock("@/lib/scanner/access-rules", () => ({
  checkAccessRules: (...args: unknown[]) => mockCheckAccessRules(...args),
}));

/** What reserveAiTokens hands back for a pass it let in. */
const RESERVATION = {
  userId: 42,
  usingOwnAi: false,
  windowStart: new Date(0),
  budget: 30_000,
  windowPortion: 30_000,
  creditPortion: 0,
  slotKey: "ai-verify:42",
  settled: false,
};

const { POST } = await import("@/app/api/v4/scan/verify/route");

function postRequest(
  body: unknown,
  headers: Record<string, string> = {},
): NextRequest {
  return new NextRequest("http://localhost/api/v3/scan/verify", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 42 });
  mockValidateApiKey.mockReset();
  mockRunAiVerification.mockReset();
  mockRunAiVerification.mockResolvedValue(undefined);
  mockCheckRateLimit.mockReset();
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 19,
    retryAfterSeconds: 0,
  });
  mockEstimateVerifyTokens.mockReset();
  mockEstimateVerifyTokens.mockResolvedValue({
    estimate: 30_000,
    minimum: 15_000,
  });
  mockReserveAiTokens.mockReset();
  mockReserveAiTokens.mockResolvedValue({
    allowed: true,
    reservation: RESERVATION,
  });
  mockCheckAccessRules.mockReset();
  mockCheckAccessRules.mockResolvedValue({ allowed: true });
});

describe("POST /api/v3/scan/verify: rate limiting", () => {
  it("rate limits per-user before doing any DB work", async () => {
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 120,
    });

    const res = await POST(postRequest({ scanHistoryId: 10 }));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("120");
    const json = await res.json();
    expect(json.error).toContain("Too many AI verification requests");
    expect(json.error).toContain("2 minute(s)");
    expect(json.code).toBe("RATE_LIMITED");
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockRunAiVerification).not.toHaveBeenCalled();

    expect(mockCheckRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ key: "ai-verify:42" }),
    );
  });

  it("proceeds when the rate limit allows the request", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ id: 10, url: "https://example.com", findings: [] }],
      })
      .mockResolvedValueOnce({ rows: [{ findings: [] }] });

    const res = await POST(postRequest({ scanHistoryId: 10 }));
    expect(res.status).toBe(200);
    expect(mockCheckRateLimit).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/v3/scan/verify: auth and validation", () => {
  it("requires session or API key authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await POST(postRequest({ scanHistoryId: 1 }));
    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockCheckRateLimit).not.toHaveBeenCalled();
  });

  it("rejects an invalid API key", async () => {
    mockGetSession.mockResolvedValue(null);
    mockValidateApiKey.mockResolvedValue(null);
    const res = await POST(
      postRequest(
        { scanHistoryId: 1 },
        { Authorization: "Bearer vr_live_bad" },
      ),
    );
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toBe("Invalid or revoked API key.");
    expect(json.code).toBe("INVALID_API_KEY");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  // Every other key-authenticated route already refused this. Not gated on
  // the API version: a gate v3 lacked would be a standing way around it.
  it("refuses a key whose owner has not accepted the current Terms, before any work", async () => {
    mockGetSession.mockResolvedValue(null);
    mockValidateApiKey.mockResolvedValue({
      userId: 77,
      scopes: ["scan:write"],
      needsTermsAcceptance: true,
    });
    const res = await POST(
      postRequest(
        { scanHistoryId: 1 },
        { Authorization: "Bearer vr_live_terms" },
      ),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("TERMS_ACCEPTANCE_REQUIRED");
    expect(mockCheckRateLimit).not.toHaveBeenCalled();
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockRunAiVerification).not.toHaveBeenCalled();
  });

  it("rejects an API key missing the scan:write scope", async () => {
    mockGetSession.mockResolvedValue(null);
    mockValidateApiKey.mockResolvedValue({ userId: 77, scopes: ["scan:read"] });
    const res = await POST(
      postRequest(
        { scanHistoryId: 1 },
        { Authorization: "Bearer vr_live_readonly" },
      ),
    );
    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("authenticates via a valid API key, persists the verified findings, and uses its userId", async () => {
    mockGetSession.mockResolvedValue(null);
    mockValidateApiKey.mockResolvedValue({
      userId: 77,
      scopes: ["scan:write"],
    });
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // ai config: none
      .mockResolvedValueOnce({
        rows: [{ id: 10, url: "https://example.com", findings: [] }],
      })
      .mockResolvedValueOnce({ rows: [{ findings: [] }] });

    const res = await POST(
      postRequest(
        { scanHistoryId: 10 },
        { Authorization: "Bearer vr_live_good" },
      ),
    );
    expect(res.status).toBe(200);
    expect(mockRunAiVerification).toHaveBeenCalledWith(
      "https://example.com",
      [],
      10,
      77,
      RESERVATION,
    );
    // Scoped to the API key's own userId, same ownership check a session
    // caller gets -- one key can't verify another account's scan.
    // [publicIdParam, numericFallback, userId]: a numeric id resolves via
    // the fallback.
    const [, params] = mockQuery.mock.calls[1];
    expect(params).toEqual(["10", 10, 77]);
  });

  it("rejects invalid JSON", async () => {
    const req = new NextRequest("http://localhost/api/v3/scan/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{not json",
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  // JSON.parse accepts these, so they get past the catch for invalid JSON.
  // Destructuring the literal null threw, and the caller got a 500.
  it.each<[string, unknown]>([
    ["the literal null", null],
    ["a number", 7],
    ["a string", "10"],
    ["a boolean", true],
    ["an array", [{ scanHistoryId: 10 }]],
  ])("answers %s as a malformed body", async (_label, body) => {
    const res = await POST(postRequest(body));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Invalid request body.");
    expect(mockRunAiVerification).not.toHaveBeenCalled();
  });

  it("rejects a missing scanHistoryId, naming both spellings of the field", async () => {
    const res = await POST(postRequest({}));
    expect(res.status).toBe(400);
    const { error } = await res.json();
    expect(error).toContain("scanId");
    expect(error).toContain("scanHistoryId");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ["an empty string", ""],
    ["whitespace", "   "],
    ["an object", { id: 10 }],
    ["a boolean", true],
  ])("rejects a scan id that is %s", async (_label, scanHistoryId) => {
    const res = await POST(postRequest({ scanHistoryId }));
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("accepts scanId, the v4 name, as the same field", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // ai config: none
      .mockResolvedValueOnce({
        rows: [{ id: 10, url: "https://example.com", findings: [] }],
      })
      .mockResolvedValueOnce({ rows: [{ findings: [] }] });

    const publicId = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4";
    const res = await POST(postRequest({ scanId: publicId }));
    expect(res.status).toBe(200);
    const [, params] = mockQuery.mock.calls[1];
    expect(params).toEqual([publicId, null, 42]);
  });

  it("accepts a numeric scanId and resolves it through the numeric fallback", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ id: 10, url: "https://example.com", findings: [] }],
      })
      .mockResolvedValueOnce({ rows: [{ findings: [] }] });

    const res = await POST(postRequest({ scanId: 10 }));
    expect(res.status).toBe(200);
    const [, params] = mockQuery.mock.calls[1];
    expect(params).toEqual(["10", 10, 42]);
  });

  it("prefers scanHistoryId when a body sends both names", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await POST(postRequest({ scanHistoryId: 10, scanId: 11 }));
    const [, params] = mockQuery.mock.calls[1];
    expect(params).toEqual(["10", 10, 42]);
  });

  it("accepts an opaque public_id (a string) and resolves it, 404ing when not found", async () => {
    // A non-numeric scanHistoryId is a valid public_id shape now, not a 400.
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // ai config: none
      .mockResolvedValueOnce({ rows: [] }); // scan lookup by public_id: not found

    const res = await POST(
      postRequest({ scanHistoryId: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4" }),
    );
    expect(res.status).toBe(404);

    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("public_id = $1");
    // Not all-digits, so no numeric fallback.
    expect(params).toEqual(["a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4", null, 42]);
  });
});

describe("POST /api/v3/scan/verify: AI-disabled setting", () => {
  it("returns 403 without fetching the scan when AI is disabled for the user", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ ai_disabled: true }] });

    const res = await POST(postRequest({ scanHistoryId: 10 }));
    expect(res.status).toBe(403);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockRunAiVerification).not.toHaveBeenCalled();
  });

  it("treats a missing config row as AI enabled by default", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // no ai config row
      .mockResolvedValueOnce({
        rows: [{ id: 10, url: "https://example.com", findings: [] }],
      })
      .mockResolvedValueOnce({ rows: [{ findings: [] }] });

    const res = await POST(postRequest({ scanHistoryId: 10 }));
    expect(res.status).toBe(200);
  });

  // The opt-out is a privacy setting. A read that fails cannot say the user
  // left AI on, so the request is refused rather than sent to the provider.
  it("refuses, without fetching the scan or calling the AI, when the AI setting cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockQuery
      .mockRejectedValueOnce(new Error("config query failed"))
      .mockResolvedValue({
        rows: [{ id: 10, url: "https://example.com", findings: [] }],
      });

    const res = await POST(postRequest({ scanHistoryId: 10 }));
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(mockReserveAiTokens).not.toHaveBeenCalled();
    expect(mockRunAiVerification).not.toHaveBeenCalled();
    const scanReads = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).includes("FROM scan_history"),
    );
    expect(scanReads).toHaveLength(0);
  });
});

describe("POST /api/v3/scan/verify: scan ownership and verification", () => {
  it("scopes the scan lookup to the session user and returns 404 when not found", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // ai config: none
      .mockResolvedValueOnce({ rows: [] }); // scan lookup: not found / not owned

    const res = await POST(postRequest({ scanHistoryId: 999 }));
    expect(res.status).toBe(404);
    expect(mockRunAiVerification).not.toHaveBeenCalled();

    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("public_id = $1");
    expect(sql).toContain("user_id = $3");
    expect(params).toEqual(["999", 999, 42]);
  });

  it("runs verification against the fetched findings and returns the updated set", async () => {
    const findings = [{ id: "f1", title: "Missing CSP" }];
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // ai config: none
      .mockResolvedValueOnce({
        rows: [{ id: 10, url: "https://example.com", findings }],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            findings: [
              { id: "f1", title: "Missing CSP", aiVerdict: "confirmed" },
            ],
          },
        ],
      });

    const res = await POST(postRequest({ scanHistoryId: 10 }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.findings[0].aiVerdict).toBe("confirmed");

    expect(mockRunAiVerification).toHaveBeenCalledWith(
      "https://example.com",
      findings,
      10,
      42,
      RESERVATION,
    );
  });

  it("treats non-array findings from the DB as an empty list", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ id: 10, url: "https://example.com", findings: null }],
      })
      .mockResolvedValueOnce({ rows: [{ findings: null }] });

    const res = await POST(postRequest({ scanHistoryId: 10 }));
    expect(res.status).toBe(200);
    const json = await res.json();
    // updated.rows[0].findings is null, so the route falls back to
    // parsedFindings ([]) rather than returning null.
    expect(json.findings).toEqual([]);
    expect(mockRunAiVerification).toHaveBeenCalledWith(
      "https://example.com",
      [],
      10,
      42,
      RESERVATION,
    );
  });

  it("answers a failure from the AI verification call with the 500 envelope, not an unhandled throw", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
      rows: [{ url: "https://example.com", findings: [] }],
    });
    mockRunAiVerification.mockRejectedValueOnce(new Error("AI provider down"));

    const res = await POST(postRequest({ scanHistoryId: 10 }));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(body)).not.toContain("AI provider down");
  });
});

// The pass probes the scan's target with a live request, the probe
// verify-batch runs. A block added after the scan ran (the admin blocklist,
// or the domain owner's "block scanning") stops it as it stops a new scan.
describe("POST /api/v3/scan/verify: access rules", () => {
  const findings = [{ id: "f1", title: "Missing CSP" }];

  it("answers 403 BLOCKED and never reserves or verifies for a target blocked since the scan", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
      rows: [{ id: 10, url: "https://blocked.example", findings }],
    });
    mockCheckAccessRules.mockResolvedValueOnce({
      allowed: false,
      reason: "Blocked by the domain owner.",
      ruleType: "blacklist",
    });

    const res = await POST(postRequest({ scanHistoryId: 10 }));
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.statusCode).toBe("BLOCKED");
    expect(json.error).toBe("This target cannot be scanned.");
    expect(mockCheckAccessRules).toHaveBeenCalledWith(
      "https://blocked.example",
    );
    expect(mockReserveAiTokens).not.toHaveBeenCalled();
    expect(mockRunAiVerification).not.toHaveBeenCalled();
  });

  it("checks a stored bare host the way the probe will reach it", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ id: 10, url: "example.com", findings }],
      })
      .mockResolvedValueOnce({ rows: [{ findings }] });

    const res = await POST(postRequest({ scanHistoryId: 10 }));
    expect(res.status).toBe(200);
    expect(mockCheckAccessRules).toHaveBeenCalledWith("https://example.com");
    expect(mockRunAiVerification).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/v3/scan/verify: the AI credit reservation", () => {
  const findings = [
    { id: "f1", title: "Missing CSP" },
    { id: "f2", title: "Missing HSTS" },
  ];

  it("returns 429 with the gate's message and never calls runAiVerification when the account cannot cover one finding", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
      rows: [{ id: 10, url: "https://example.com", findings }],
    });
    mockReserveAiTokens.mockResolvedValue({
      allowed: false,
      busy: false,
      message:
        "This needs up to 15,000 AI tokens and your account has 1 left: 0 in this 5-hour window and 1 in AI credits.",
    });

    const res = await POST(postRequest({ scanHistoryId: 10 }));
    expect(res.status).toBe(429);
    const json = await res.json();
    expect(json.error).toMatch(/needs up to 15,000 AI tokens/);
    expect(mockRunAiVerification).not.toHaveBeenCalled();
  });

  it("reserves the scan's estimate with a one-finding minimum before verifying", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ id: 10, url: "https://example.com", findings }],
      })
      .mockResolvedValueOnce({ rows: [{ findings }] });

    const res = await POST(postRequest({ scanHistoryId: 10 }));

    expect(res.status).toBe(200);
    expect(mockEstimateVerifyTokens).toHaveBeenCalledWith(findings);
    expect(mockReserveAiTokens).toHaveBeenCalledWith(42, 30_000, 15_000);
    expect(mockReserveAiTokens.mock.invocationCallOrder[0]).toBeLessThan(
      mockRunAiVerification.mock.invocationCallOrder[0],
    );
  });

  it("estimates and verifies only the finding a Re-run names", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ id: 10, url: "https://example.com", findings }],
      })
      .mockResolvedValueOnce({ rows: [{ findings }] });

    const res = await POST(postRequest({ scanId: 10, findingId: "f2" }));

    expect(res.status).toBe(200);
    expect(mockEstimateVerifyTokens).toHaveBeenCalledWith([findings[1]]);
    expect(mockRunAiVerification).toHaveBeenCalledWith(
      "https://example.com",
      findings,
      10,
      42,
      RESERVATION,
      "f2",
    );
  });

  it("answers 404 and reserves nothing for a finding the scan does not hold", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
      rows: [{ id: 10, url: "https://example.com", findings }],
    });

    const res = await POST(postRequest({ scanId: 10, findingId: "nope" }));

    expect(res.status).toBe(404);
    expect(mockReserveAiTokens).not.toHaveBeenCalled();
    expect(mockRunAiVerification).not.toHaveBeenCalled();
  });

  it("hands the reservation to runAiVerification, which holds the pass to it and settles it", async () => {
    const ownKey = { ...RESERVATION, usingOwnAi: true, budget: null };
    mockReserveAiTokens.mockResolvedValue({
      allowed: true,
      reservation: ownKey,
    });
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ id: 10, url: "https://example.com", findings: [] }],
      })
      .mockResolvedValueOnce({ rows: [{ findings: [] }] });

    const res = await POST(postRequest({ scanHistoryId: 10 }));
    expect(res.status).toBe(200);
    expect(mockRunAiVerification).toHaveBeenCalledWith(
      "https://example.com",
      [],
      10,
      42,
      ownKey,
    );
  });

  it("answers 429 while another verification of the same account is running", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
      rows: [{ id: 10, url: "https://example.com", findings }],
    });
    mockReserveAiTokens.mockResolvedValue({
      allowed: false,
      busy: true,
      message: "Another AI verification is still running on your account.",
    });

    const res = await POST(postRequest({ scanHistoryId: 10 }));

    expect(res.status).toBe(429);
    expect(mockRunAiVerification).not.toHaveBeenCalled();
  });
});

describe("POST /api/v4/scan/verify - the v4 contract", () => {
  const PUBLIC_ID = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4";

  function verified() {
    mockRunAiVerification.mockResolvedValueOnce({
      configured: true,
      verdicts: 1,
      attempted: 1,
    });
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 10,
            url: "https://example.com",
            findings: [{ id: "f1", title: "Missing CSP" }],
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            findings: [
              { id: "f1", title: "Missing CSP", aiVerdict: "confirmed" },
            ],
          },
        ],
      });
  }

  it("takes the scan as scanId and answers findings and ai, without success", async () => {
    verified();
    const res = await POST(
      await inSpace(postRequest({ scanId: PUBLIC_ID }), "v4"),
    );
    expect(res.status).toBe(200);
    const json = await expectSchema(res, "VerifyResult");
    expect(json).not.toHaveProperty("success");
    expect(mockQuery.mock.calls[1][1]).toEqual([PUBLIC_ID, null, 42]);
  });

  it("projects a /api/v4 request that arrives without the marker", async () => {
    verified();
    const res = await POST(
      await inSpace(postRequest({ scanId: PUBLIC_ID }), "v4 without marker"),
    );
    expect(await expectSchema(res, "VerifyResult")).not.toHaveProperty(
      "success",
    );
  });

  it("answers the v3 alias as v3 always did", async () => {
    verified();
    const res = await POST(
      await inSpace(postRequest({ scanHistoryId: 10 }), "v3 alias"),
    );
    expect((await res.json()).success).toBe(true);
  });

  it("answers a body with no scan in the envelope", async () => {
    const res = await POST(await inSpace(postRequest({}), "v4"));
    expect(res.status).toBe(400);
    expect((await expectSchema(res, "Error")).code).toBe("INVALID_REQUEST");
  });
});
