/**
 * Tests for GET/DELETE /api/v3/scan/status/:id.
 *
 * Covers the response shape for each job status, ownership scoping (a
 * scan is only ever visible to the user who started it), and that DELETE
 * both flags the in-memory cancellation registry and writes the terminal
 * state immediately rather than waiting for the background job to notice.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { expectSchema, inSpace } from "../../../_contract";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSession: () => mockGetSession() };
});

const mockValidateApiKey = vi.fn();
const mockCheckRateLimit = vi.fn();
vi.mock("@/lib/api/api-keys", () => ({
  validateApiKey: (...args: unknown[]) => mockValidateApiKey(...args),
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
}));

const { GET, DELETE } = await import("@/app/api/v4/scan/status/[id]/route");
const { startCrawlProgress, clearCrawlProgress } =
  await import("@/lib/scanner/crawl-progress");
const { isCancelled, clearCancel } = await import("@/lib/scanner/scan-jobs");

function req(method: "GET" | "DELETE" = "GET", apiKey?: string) {
  return new NextRequest("http://localhost/api/v3/scan/status/1", {
    method,
    headers: apiKey ? { authorization: `Bearer ${apiKey}` } : undefined,
  });
}

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

const OWNER_ID = 42;

const KEY = {
  userId: OWNER_ID,
  keyId: 7,
  dailyLimit: 50,
  needsTermsAcceptance: false,
  scopes: ["scan:read", "scan:write"],
};

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    public_id: "b".repeat(32),
    user_id: OWNER_ID,
    url: "https://example.com/",
    status: "running",
    current_category: "headers",
    categories_completed: 2,
    categories_total: 5,
    started_at: new Date(Date.now() - 3000).toISOString(),
    duration: 0,
    scanned_at: new Date().toISOString(),
    summary: null,
    findings: null,
    response_headers: null,
    result_meta: null,
    error_message: null,
    failure_kind: null,
    ...overrides,
  };
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: OWNER_ID });
  mockValidateApiKey.mockReset();
  mockCheckRateLimit.mockReset();
  clearCancel(1);
});

describe("GET /api/v3/scan/status/:id", () => {
  it("returns pending/running progress fields without a result or error", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [row({ status: "running" })] });

    const res = await GET(req(), ctx("1"));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.status).toBe("running");
    expect(json.currentCategory).toBe("headers");
    expect(json.categoriesCompleted).toBe(2);
    expect(json.categoriesTotal).toBe(5);
    expect(json.elapsedMs).toBeGreaterThanOrEqual(3000);
    expect(json.result).toBeUndefined();
    expect(json.error).toBeUndefined();
  });

  it("says where each page of a running crawl stands, on v4 only", async () => {
    const progress = startCrawlProgress("b".repeat(32), [
      "https://example.com/",
    ]);
    progress.pages[0] = { ...progress.pages[0], state: "scanning" };
    try {
      const get = async (version: "v3" | "v4") => {
        mockQuery.mockResolvedValueOnce({ rows: [row({ status: "running" })] });
        const res = await GET(
          new NextRequest(`http://localhost/api/${version}/scan/status/x`),
          ctx("b".repeat(32)),
        );
        return res.json();
      };
      expect(await get("v4")).toMatchObject({
        crawlProgress: {
          pages: [{ url: "https://example.com/", state: "scanning" }],
        },
      });
      expect(await get("v3")).not.toHaveProperty("crawlProgress");
    } finally {
      clearCrawlProgress("b".repeat(32));
    }
  });

  it("includes the full result inline when completed, with its auto/user tags", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        row({
          status: "completed",
          current_category: null,
          categories_completed: 5,
          duration: 4321,
          summary: { critical: 0, high: 1, total: 1 },
          findings: [{ id: "f1" }],
          response_headers: { "x-test": "1" },
          result_meta: { checksRun: 40, dangerScore: 3 },
        }),
      ],
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ tag: "XSS Risk", source: "auto" }],
    }); // tags lookup
    // The owner's triage lookups (remediation map, then false-positive
    // verdicts). Both are best-effort and log on failure, so leaving them
    // unmocked passed the assertions while printing two errors per run.
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await GET(req(), ctx("1"));
    const json = await res.json();

    expect(json.status).toBe("completed");
    expect(json.elapsedMs).toBe(4321);
    expect(json.result).toMatchObject({
      url: "https://example.com/",
      duration: 4321,
      findings: [{ id: "f1" }],
      summary: { critical: 0, high: 1, total: 1 },
      responseHeaders: { "x-test": "1" },
      scanHistoryId: 1,
      checksRun: 40,
      dangerScore: 3,
      tags: [{ tag: "XSS Risk", source: "auto" }],
    });
    expect(json.error).toBeUndefined();

    const [tagsSql, tagsParams] = mockQuery.mock.calls[1];
    expect(tagsSql).toContain(
      "FROM scan_tags WHERE scan_id = $1 AND user_id = $2",
    );
    expect(tagsParams).toEqual([1, OWNER_ID]);
  });

  it("includes a real error reason when failed", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        row({
          status: "failed",
          error_message: "Scan exceeded the 120s time limit.",
          duration: 1500,
        }),
      ],
    });

    const res = await GET(req(), ctx("1"));
    const json = await res.json();

    expect(json.status).toBe("failed");
    // A reason the pipeline writes deliberately reaches the user unchanged.
    expect(json.error).toBe("Scan exceeded the 120s time limit.");
    expect(json.elapsedMs).toBe(1500);
    expect(json.result).toBeUndefined();
  });

  it("does not hand back a raw driver message stored in error_message", async () => {
    // The pipeline persists any exception's raw `.message`, so this column can
    // hold a pg or socket error naming an internal table, host or port. The
    // route sanitizes at the read boundary (lib/api/scan-error-message.ts).
    mockQuery.mockResolvedValueOnce({
      rows: [
        row({
          status: "failed",
          error_message: 'relation "scan_tags" does not exist',
          duration: 1500,
        }),
      ],
    });

    const res = await GET(req(), ctx("1"));
    const json = await res.json();

    expect(json.status).toBe("failed");
    expect(json.error).not.toContain("scan_tags");
    expect(json.error).toBe(
      "The scan could not be completed because of an internal error. Please try again.",
    );
  });

  it("returns 404 for a scan that does not exist", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await GET(req(), ctx("999"));
    expect(res.status).toBe(404);
  });

  it("scopes the read to the caller in SQL, not in JavaScript afterwards", async () => {
    // This used to assert the JS check: the mock returned a row owned by
    // somebody else and the handler rejected it. The check is in the WHERE
    // now, which is the whole point, and a faked pool.query answers a query
    // naming a predicate exactly as it answers one without it (see
    // tests/README.md). So the meaningful assertion here is the shape of the
    // statement; that Postgres honours it is the integration tier's job.
    //
    // Why it moved: the dashboard polls this every two seconds, and the row
    // carries four JSONB columns holding every finding's description, fix
    // steps and code examples, routinely megabytes and TOASTed. With the
    // check in JavaScript, walking sequential ids made the server read and
    // detoast other people's scans before deciding to return null.
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await GET(req(), ctx("1"));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Scan not found");

    const [sql, params] = mockQuery.mock.calls[0];
    expect(String(sql)).toContain("AND user_id = $3");
    // The id is resolved the way every History subroute resolves it: the raw
    // segment against the opaque public_id, and a numeric reading of it
    // against the primary key.
    expect(params).toEqual(["1", 1, OWNER_ID]);
  });

  // GET /history lists scans by public_id, and this route handed the raw
  // segment to `id = $1`. Postgres rejects a 32-character hex string as an
  // integer (22P02), nothing here caught it, and the answer was a 500 for a
  // scan that simply is not there.
  it("looks an opaque public id up by public_id, with no numeric reading of it", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [row({ status: "running", public_id: "a".repeat(32) })],
    });

    const res = await GET(req(), ctx("a".repeat(32)));

    expect(res.status).toBe(200);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(String(sql)).toContain("public_id = $1");
    expect(params).toEqual(["a".repeat(32), null, OWNER_ID]);
  });

  // The path segment is parsed before it reaches Postgres. Nothing in this list
  // can name a scan, so none of them costs a query.
  it.each([
    "not-a-scan",
    "99999999999999999999",
    "-3",
    "1.5",
    "12abc",
    "0",
    "A".repeat(32),
    "a".repeat(31),
  ])("answers 404, not 500, and runs no query for: %s", async (id) => {
    const res = await GET(req(), ctx(id));

    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe("SCAN_NOT_FOUND");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("refuses a zero-padded number with no query, as History does", async () => {
    const res = await GET(req(), ctx("007"));

    expect(res.status).toBe(404);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("answers a failed scan with errorMessage beside error, the same sentence", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        row({
          status: "failed",
          error_message: "Scan exceeded the 120s time limit.",
          failure_kind: "timeout",
        }),
      ],
    });

    const json = await (await GET(req(), ctx("1"))).json();

    expect(json.error).toBe("Scan exceeded the 120s time limit.");
    expect(json.errorMessage).toBe(json.error);
    expect(json.failureKind).toBe("timeout");
  });

  it("sends errorMessage on a failed scan only", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [row({ status: "running" })] });
    const running = await (await GET(req(), ctx("1"))).json();
    expect(running.errorMessage).toBeUndefined();
    expect(running.error).toBeUndefined();
  });

  it("names the scan by its public id on every status", async () => {
    const publicId = "c".repeat(32);
    mockQuery.mockResolvedValueOnce({
      rows: [row({ status: "running", public_id: publicId })],
    });

    const json = await (await GET(req(), ctx("1"))).json();

    expect(json.publicId).toBe(publicId);
  });

  it("reports why a failed scan failed, as a kind a client can branch on", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        row({
          status: "failed",
          error_message: "Cancelled",
          failure_kind: "cancelled",
          duration: 800,
        }),
      ],
    });

    const json = await (await GET(req(), ctx("1"))).json();

    expect(json.status).toBe("failed");
    expect(json.failureKind).toBe("cancelled");
    expect(json.error).toBe("Cancelled");
  });

  it("answers from the failure kind, not from what the raw text happens to say", async () => {
    // Recorded against the engine, but the text reads like a target refusal:
    // the kind wins, so the person who ran the scan is not told their site
    // refused a connection that was our own database's.
    mockQuery.mockResolvedValueOnce({
      rows: [
        row({
          status: "failed",
          error_message: "connect ECONNREFUSED 10.0.0.5:5432",
          failure_kind: "internal",
        }),
      ],
    });

    const json = await (await GET(req(), ctx("1"))).json();

    expect(json.failureKind).toBe("internal");
    expect(json.error).toBe(
      "The scan could not be completed because of an internal error. Please try again.",
    );
  });

  it("omits failureKind for a row that has none, and for a scan that has not failed", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        row({ status: "failed", error_message: "boom", failure_kind: null }),
      ],
    });
    expect((await (await GET(req(), ctx("1"))).json()).failureKind).toBe(
      undefined,
    );

    mockQuery.mockResolvedValueOnce({ rows: [row({ status: "running" })] });
    expect((await (await GET(req(), ctx("1"))).json()).failureKind).toBe(
      undefined,
    );
  });

  it("rejects an unauthenticated caller", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET(req(), ctx("1"));
    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("does not spend API-key daily quota on a status poll -- checkRateLimit is never called here", async () => {
    // A client polls this endpoint repeatedly to watch one scan it already
    // paid quota for at POST /scan time; charging quota again on every
    // poll would exhaust the key's daily limit on status checks alone.
    mockValidateApiKey.mockResolvedValue({
      userId: OWNER_ID,
      keyId: 7,
      dailyLimit: 50,
      needsTermsAcceptance: false,
    });
    mockQuery.mockResolvedValueOnce({ rows: [row({ status: "running" })] });

    const res = await GET(req("GET", "vr_live_test"), ctx("1"));

    expect(res.status).toBe(200);
    expect(mockCheckRateLimit).not.toHaveBeenCalled();
  });

  it("rejects an invalid or revoked API key", async () => {
    mockValidateApiKey.mockResolvedValue(null);
    const res = await GET(req("GET", "vr_live_bad"), ctx("1"));
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("INVALID_API_KEY");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("does not fall back to the session when a bad key is sent", async () => {
    mockValidateApiKey.mockResolvedValue(null);

    const res = await GET(req("GET", "vr_live_bad"), ctx("1"));

    expect(res.status).toBe(401);
    expect(mockGetSession).not.toHaveBeenCalled();
  });

  it("refuses a key whose account has not accepted the current Terms", async () => {
    mockValidateApiKey.mockResolvedValue({
      ...KEY,
      needsTermsAcceptance: true,
    });

    const res = await GET(req("GET", "vr_live_test"), ctx("1"));

    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("TERMS_ACCEPTANCE_REQUIRED");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("needs scan:read on a key", async () => {
    mockValidateApiKey.mockResolvedValue({ ...KEY, scopes: ["scan:write"] });

    const res = await GET(req("GET", "vr_live_test"), ctx("1"));

    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("SCOPE_MISSING");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("scopes the read to the key's own account", async () => {
    mockValidateApiKey.mockResolvedValue({ ...KEY, userId: 77 });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await GET(req("GET", "vr_live_test"), ctx("1"));

    expect(res.status).toBe(404);
    expect(mockQuery.mock.calls[0][1]).toEqual(["1", 1, 77]);
  });

  it("answers 401 with the envelope and a Bearer challenge when nothing is sent", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await GET(req(), ctx("1"));

    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.code).toBe("UNAUTHENTICATED");
    expect(json.error).toBeTruthy();
    expect(res.headers.get("WWW-Authenticate")).toContain("Bearer");
  });

  it("answers 500 with the envelope, not a thrown error, when the lookup fails", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockRejectedValueOnce(new Error("connection lost"));

    const res = await GET(req(), ctx("1"));

    expect(res.status).toBe(500);
    expect((await res.json()).code).toBe("INTERNAL_ERROR");
    logged.mockRestore();
  });
});

describe("DELETE /api/v3/scan/status/:id", () => {
  it("flags cancellation and marks a running scan failed with reason 'Cancelled'", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [row({ status: "running" })] });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 });

    const res = await DELETE(req("DELETE"), ctx("1"));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      publicId: "b".repeat(32),
      status: "failed",
      cancelled: true,
      failureKind: "cancelled",
    });

    // The flag has to survive the failure write, which is what the running
    // job reads to stop. finalizeScanFailure used to clear it here, so the
    // scan carried on with only its result blocked.
    expect(isCancelled(1)).toBe(true);
    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("status = 'failed'");
    expect(params[0]).toBe("Cancelled");
    expect(params[1]).toBe(1);
    // A cancel is the owner getting what they asked for. It used to be
    // recorded as an engine failure and counted toward the health alarm.
    expect(params[2]).toBe("cancelled");
  });

  it("returns 409 for a scan that already finished", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [row({ status: "completed" })] });

    const res = await DELETE(req("DELETE"), ctx("1"));

    expect(res.status).toBe(409);
    // Only the ownership SELECT ran — no UPDATE was attempted.
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("scopes the cancel read to the caller in SQL, and writes nothing when it misses", async () => {
    // Same move as the GET test above: the ownership check is a predicate
    // now rather than a comparison after the read, so a mock that ignores
    // the WHERE cannot express "somebody else owns it". A miss returns no
    // row, and what matters is that nothing is cancelled on the way past.
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await DELETE(req("DELETE"), ctx("1"));

    expect(res.status).toBe(404);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(String(sql)).toContain("user_id = $3");
    expect(params).toEqual(["1", 1, OWNER_ID]);
  });

  it("answers 404 for an id that is not a scan, without a query or a cancel", async () => {
    const res = await DELETE(req("DELETE"), ctx("not-a-scan"));

    expect(res.status).toBe(404);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("accepts the public id and answers it back", async () => {
    const publicId = "d".repeat(32);
    mockQuery.mockResolvedValueOnce({
      rows: [row({ status: "running", public_id: publicId })],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 });

    const res = await DELETE(req("DELETE"), ctx(publicId));

    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls[0][1]).toEqual([publicId, null, OWNER_ID]);
    expect((await res.json()).publicId).toBe(publicId);
  });

  it("answers an already finished scan with the not-cancellable code", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [row({ status: "failed" })] });

    const res = await DELETE(req("DELETE"), ctx("1"));

    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("SCAN_NOT_CANCELLABLE");
  });

  it("is not charged against an API key's quota", async () => {
    mockValidateApiKey.mockResolvedValue(KEY);
    mockQuery.mockResolvedValueOnce({ rows: [row({ status: "running" })] });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 });

    const res = await DELETE(req("DELETE", "vr_live_test"), ctx("1"));

    expect(res.status).toBe(200);
    expect(mockCheckRateLimit).not.toHaveBeenCalled();
  });

  it("needs scan:write on a key, and says which scope is missing", async () => {
    mockValidateApiKey.mockResolvedValue({ ...KEY, scopes: ["scan:read"] });

    const res = await DELETE(req("DELETE", "vr_live_test"), ctx("1"));

    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.code).toBe("SCOPE_MISSING");
    expect(json.error).toContain("scan:write");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("answers 401 with the envelope and a Bearer challenge when nothing is sent", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await DELETE(req("DELETE"), ctx("1"));

    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("UNAUTHENTICATED");
    expect(res.headers.get("WWW-Authenticate")).toContain("Bearer");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("returns 409 when the scan finishes in the race between the SELECT and the cancel UPDATE", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [row({ status: "pending" })] });
    // finalizeScanFailure's guarded UPDATE finds the row already terminal.
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = await DELETE(req("DELETE"), ctx("1"));

    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error).toMatch(/finished just before/);
  });
});

describe("/api/v4/scan/status/:id - the v4 contract", () => {
  const HEX = "b".repeat(32);

  function completed() {
    mockQuery.mockResolvedValueOnce({
      rows: [
        row({
          status: "completed",
          current_category: null,
          categories_completed: 5,
          duration: 4321,
          summary: {
            critical: 0,
            high: 1,
            medium: 0,
            low: 0,
            info: 0,
            total: 1,
          },
          findings: [],
          response_headers: { "x-test": "1" },
          result_meta: { checksRun: 40, dangerScore: 3, erroredChecks: 2 },
        }),
      ],
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ tag: "XSS Risk", source: "auto" }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [] });
  }

  it("answers a running scan as a ScanStatus named by its hex id", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [row({ status: "running" })] });
    const res = await GET(await inSpace(req(), "v4"), ctx(HEX));
    expect(res.status).toBe(200);
    const json = await expectSchema(res, "ScanStatus");
    expect(json).toMatchObject({ id: HEX, status: "running" });
  });

  it("answers a finished scan with a closed Scan as its result", async () => {
    completed();
    const res = await GET(await inSpace(req(), "v4"), ctx(HEX));
    const json = await expectSchema(res, "ScanStatus");
    const result = json.result as Record<string, unknown>;
    expect(result.id).toBe(HEX);
    expect(result).not.toHaveProperty("scanHistoryId");
    expect(result).not.toHaveProperty("erroredChecks");
  });

  it("answers a failed scan with errorMessage and no error key", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        row({
          status: "failed",
          error_message: "Scan exceeded the 120s time limit.",
          failure_kind: "timeout",
        }),
      ],
    });
    const res = await GET(await inSpace(req(), "v4"), ctx(HEX));
    expect(res.status).toBe(200);
    const json = await expectSchema(res, "ScanStatus");
    expect(json.errorMessage).toBe("Scan exceeded the 120s time limit.");
    expect(json).not.toHaveProperty("error");
  });

  it("projects a /api/v4 request that arrives without the marker", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [row({ status: "running" })] });
    const res = await GET(await inSpace(req(), "v4 without marker"), ctx(HEX));
    expect((await expectSchema(res, "ScanStatus")).id).toBe(HEX);
  });

  it("refuses the old numeric id with INVALID_ID, without a query", async () => {
    const res = await GET(await inSpace(req(), "v4"), ctx("1"));
    expect(res.status).toBe(400);
    expect((await expectSchema(res, "Error")).code).toBe("INVALID_ID");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("answers a missing scan in the envelope", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await GET(await inSpace(req(), "v4"), ctx(HEX));
    expect(res.status).toBe(404);
    await expectSchema(res, "Error");
  });

  it("answers the v3 alias as v3 always did, numeric id and all", async () => {
    completed();
    const res = await GET(await inSpace(req(), "v3 alias"), ctx("1"));
    const json = await res.json();
    expect(json.publicId).toBe(HEX);
    expect(json.result.scanHistoryId).toBe(1);
  });

  it("answers a cancel as a ScanCancelled", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [row({ status: "running" })] });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 });
    const res = await DELETE(await inSpace(req("DELETE"), "v4"), ctx(HEX));
    expect(res.status).toBe(200);
    expect(await expectSchema(res, "ScanCancelled")).toEqual({
      id: HEX,
      status: "failed",
      failureKind: "cancelled",
    });
  });

  it("answers a cancel of a finished scan with SCAN_NOT_CANCELLABLE", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [row({ status: "completed" })] });
    const res = await DELETE(await inSpace(req("DELETE"), "v4"), ctx(HEX));
    expect(res.status).toBe(409);
    expect((await expectSchema(res, "Error")).code).toBe(
      "SCAN_NOT_CANCELLABLE",
    );
  });
});
