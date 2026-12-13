import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockRecord = vi.fn();
vi.mock("@/lib/audit/record", () => ({
  recordAuditEvent: (...args: unknown[]) => mockRecord(...args),
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

const mockGetSetting = vi.fn();
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: (...args: unknown[]) => mockGetSetting(...args),
}));

const mockCheckRateLimit = vi.fn();
// RATE_LIMITS comes from the real module, not a stub: the route has to name
// its limit for checkRateLimit to resolve the live admin value, and a stubbed
// table would let a regression back to inline numbers pass unnoticed.
vi.mock("@/lib/rate-limiting/rate-limit", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/rate-limiting/rate-limit")>();
  return {
    ...actual,
    checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  };
});

const mockGetTeamResourceAccess = vi.fn();
vi.mock("@/lib/auth/team-resource-access", () => ({
  getTeamResourceAccess: (...args: unknown[]) =>
    mockGetTeamResourceAccess(...args),
}));

const mockCheckDnsVerification = vi.fn();
vi.mock("@/lib/domains/verification", () => ({
  checkDnsVerification: (...args: unknown[]) =>
    mockCheckDnsVerification(...args),
}));

const { POST } = await import("@/app/api/internal/domains/[id]/verify/route");

const SESSION = { userId: 42, email: "u@x.com", name: null, role: "user" };

function verifyRequest(): NextRequest {
  return new NextRequest("http://localhost/api/v3/domains/1/verify", {
    method: "POST",
  });
}

function params(id: string) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  mockRecord.mockReset();
  mockQuery.mockReset();
  mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue(SESSION);
  mockGetSetting.mockReset();
  mockGetSetting.mockResolvedValue(true);
  mockCheckRateLimit.mockReset();
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 29,
    retryAfterSeconds: 0,
  });
  mockGetTeamResourceAccess.mockReset();
  mockGetTeamResourceAccess.mockResolvedValue({
    canRead: true,
    canWrite: true,
  });
  mockCheckDnsVerification.mockReset();
});

describe("POST /api/v3/domains/[id]/verify", () => {
  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await POST(verifyRequest(), params("1"));
    expect(res.status).toBe(401);
  });

  it("returns 403 when domain verification is disabled", async () => {
    mockGetSetting.mockResolvedValue(false);
    const res = await POST(verifyRequest(), params("1"));
    expect(res.status).toBe(403);
  });

  it("rejects an invalid id", async () => {
    const res = await POST(verifyRequest(), params("not-a-number"));
    expect(res.status).toBe(400);
  });

  it("rejects when the per-user rate limit is exceeded", async () => {
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 60,
    });
    const res = await POST(verifyRequest(), params("1"));
    expect(res.status).toBe(429);
    expect(mockCheckDnsVerification).not.toHaveBeenCalled();
  });

  // AUDIT-014#magic-08: the cap used to be two inline numbers, which meant the
  // number the API docs quote could not be edited from the admin panel.
  it("names its rate limit so checkRateLimit resolves the admin-configured cap", async () => {
    // Denied, so the route returns before the DNS path this test does not care
    // about; the assertion is on what it asked the limiter for.
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 60,
    });
    await POST(verifyRequest(), params("1"));

    expect(mockCheckRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({
        key: "domain-verify:42",
        limit: "domainVerify",
      }),
    );
  });

  it("404s when the domain doesn't exist", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await POST(verifyRequest(), params("999"));
    expect(res.status).toBe(404);
  });

  it("denies verifying a domain the caller doesn't own and isn't shared with them", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          user_id: 7,
          team_id: null,
          domain: "example.com",
          verification_token: "tok",
        },
      ],
    });
    mockGetTeamResourceAccess.mockResolvedValue({
      canRead: false,
      canWrite: false,
    });
    const res = await POST(verifyRequest(), params("1"));
    expect(res.status).toBe(404);
    expect(mockCheckDnsVerification).not.toHaveBeenCalled();
  });

  it("marks the domain verified and records verified_at on success", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          user_id: 42,
          team_id: null,
          domain: "example.com",
          verification_token: "tok",
        },
      ],
    });
    mockCheckDnsVerification.mockResolvedValue({ outcome: "verified" });
    const res = await POST(verifyRequest(), params("1"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({ verified: true, status: "verified" });

    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    // Both usages of $1 must carry the SAME explicit cast -- Postgres raises
    // "42P08 inconsistent types deduced for parameter" (text vs character
    // varying) when the same unadorned parameter is compared to a string
    // literal in a CASE expression AND assigned to a varchar column in the
    // same query, reproduced against the real database while fixing this.
    expect(updateSql).toContain("SET status = $1::varchar");
    expect(updateSql).toContain(
      "verified_at = CASE WHEN $1::varchar = 'verified'",
    );
    expect(updateParams).toEqual(["verified", null, 1]);
  });

  describe("the audit row", () => {
    const row = (status: string) => ({
      rows: [
        {
          user_id: 7,
          team_id: 3,
          domain: "example.com",
          verification_token: "tok",
          status,
        },
      ],
    });

    it("is written when a domain becomes verified, as the person who pressed verify", async () => {
      mockQuery.mockResolvedValueOnce(row("pending"));
      mockCheckDnsVerification.mockResolvedValue({ outcome: "verified" });
      await POST(verifyRequest(), params("5"));
      expect(mockRecord).toHaveBeenCalledTimes(1);
      expect(mockRecord).toHaveBeenCalledWith({
        event: "domain.verified",
        adminId: 42,
        targetUserId: 7,
        targetRef: 5,
        metadata: { domainId: 5, domain: "example.com" },
      });
    });

    it("is not written again for a re-check of a domain that was already verified", async () => {
      mockQuery.mockResolvedValueOnce(row("verified"));
      mockCheckDnsVerification.mockResolvedValue({ outcome: "verified" });
      await POST(verifyRequest(), params("5"));
      expect(mockRecord).not.toHaveBeenCalled();
    });

    it("is not written when the check fails", async () => {
      mockQuery.mockResolvedValueOnce(row("pending"));
      mockCheckDnsVerification.mockResolvedValue({
        outcome: "not_found",
        error: "No TXT record found.",
      });
      await POST(verifyRequest(), params("5"));
      expect(mockRecord).not.toHaveBeenCalled();
    });
  });

  it("marks the domain failed and records the reason when the DNS check fails", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          user_id: 42,
          team_id: null,
          domain: "example.com",
          verification_token: "tok",
        },
      ],
    });
    mockCheckDnsVerification.mockResolvedValue({
      outcome: "not_found",
      error: "No TXT record found.",
    });
    const res = await POST(verifyRequest(), params("1"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.verified).toBe(false);
    // "reverify_failed", not "failed": domains_status_check allows only
    // ('pending','verified','reverify_failed'), so the old value raised a
    // check violation and last_check_error was never stored.
    expect(json.status).toBe("reverify_failed");
    expect(json.error).toBe("No TXT record found.");

    const [, updateParams] = mockQuery.mock.calls[1];
    expect(updateParams).toEqual([
      "reverify_failed",
      "No TXT record found.",
      1,
    ]);
  });

  // A resolver that did not answer says nothing about the domain. Storing it
  // as a failed check downgraded a verified domain (revoking active-probes
  // scope) and reset its re-check window because DNS blinked.
  it("answers 503 and writes nothing when DNS did not answer", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          user_id: 42,
          team_id: null,
          domain: "example.com",
          verification_token: "tok",
        },
      ],
    });
    mockCheckDnsVerification.mockResolvedValue({
      outcome: "lookup_error",
      error: "DNS lookup timed out. Try again in a moment.",
      cause: new Error("DNS lookup timed out"),
    });

    const res = await POST(verifyRequest(), params("1"));

    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json).toEqual({
      error: "DNS lookup timed out. Try again in a moment.",
    });
    // Only the SELECT ran: no UPDATE of status, last_checked_at or the error.
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  // The route is wrapped in withErrorHandling so a failure carries a request id
  // into the Error Logs; unwrapped, a thrown query surfaced as a bare 500 with
  // no row to find.
  it("answers 500 with the generic message instead of throwing when a query fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockRejectedValueOnce(new Error("connection terminated"));

    const res = await POST(verifyRequest(), params("1"));

    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain(
      "connection terminated",
    );
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("allows a team member with write access to verify a team-assigned domain", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          user_id: 7,
          team_id: 3,
          domain: "example.com",
          verification_token: "tok",
        },
      ],
    });
    mockGetTeamResourceAccess.mockResolvedValue({
      canRead: true,
      canWrite: true,
    });
    mockCheckDnsVerification.mockResolvedValue({ outcome: "verified" });
    const res = await POST(verifyRequest(), params("1"));
    expect(res.status).toBe(200);
    expect(mockGetTeamResourceAccess).toHaveBeenCalledWith(42, 7, 3);
  });
});
