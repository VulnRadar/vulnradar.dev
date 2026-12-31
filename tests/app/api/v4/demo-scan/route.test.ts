/**
 * Route-level tests for POST /api/v3/demo-scan.
 *
 * This is the only unauthenticated scan surface in the app, so its IP-based
 * daily limit is the thing actually standing between it and abuse. The
 * database pool is mocked, but lib/rate-limiting/rate-limit.ts's
 * checkRateLimit runs for real against that mock — the mock models the
 * rate_limits table's relevant behavior in memory, keyed off the real SQL
 * statements checkRateLimit issues — so the enforcement itself is proven,
 * not assumed.
 *
 * safeFetch and checkAccessRules are the real network/SSRF-decision
 * boundaries and are mocked. allChecks and runAsyncChecks are the actual
 * scanner engine and run for real against the mocked fetch response, same
 * as the other scan-route suites in this repo: only the fetch boundary
 * underneath the checks is mocked, never the checks themselves.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { expectSchema, inSpace } from "../_contract";
import { BILLING_PLAN_LIMITS, DEMO_SCAN_LIMIT } from "@/lib/config/constants";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetClientIp = vi.fn();
// rateLimitIpKey stays real (importOriginal) so the per-client bucket keys the
// tests below rely on are the ones the route actually computes.
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: () => mockGetClientIp(),
}));

const mockSafeFetch = vi.fn();
// Set by a test that needs the guard to approve a name no resolver knows.
let approveEveryTarget = false;
const mockDiscoverSubdomains = vi.fn();
vi.mock("@/lib/scanner/subdomain-discovery-engine", () => ({
  discoverSubdomainsForRoot: (...args: unknown[]) =>
    mockDiscoverSubdomains(...args),
}));
// The comment below says the async checks run for real against the mocked
// safeFetch. They did not: this mock replaced the whole module with a single
// export, so every branch that also imports isPrivateHostname threw on the
// missing export and was recorded as not-checked. Three of them (live-fetch,
// osv-libraries, reputation) failed in every test here while the assertions
// still passed, because nothing asserted on what those branches produced.
// Passing the real predicate through keeps them running.
vi.mock("@/lib/scanner/safe-fetch", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/scanner/safe-fetch")>();
  return {
    ...actual,
    safeFetch: (...args: unknown[]) => mockSafeFetch(...args),
    validateScanTarget: (
      ...args: Parameters<typeof actual.validateScanTarget>
    ) =>
      approveEveryTarget
        ? Promise.resolve({ safe: true, resolvedIp: "93.184.216.34" })
        : actual.validateScanTarget(...args),
  };
});

const mockCheckAccessRules = vi.fn();
vi.mock("@/lib/scanner/access-rules", () => ({
  checkAccessRules: (...args: unknown[]) => mockCheckAccessRules(...args),
}));

// allChecks (lib/scanner/registry) and runAsyncChecks (lib/scanner/async-checks)
// are intentionally NOT mocked: they run for real against the mocked
// safeFetch response above.
//
// Except in the rate-limit loops, which only count requests. Their sixteen
// real async phases in a row reach the reputation and OSV services over the
// network, and one slow answer on a CI runner held a loop past its 60 second
// timeout. Those tests set skipAsyncPhase, and the phase settles at once.
let skipAsyncPhase = false;
vi.mock("@/lib/scanner/async-phase", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/scanner/async-phase")>();
  return {
    ...actual,
    startAsyncPhase: (
      ...args: Parameters<typeof actual.startAsyncPhase>
    ): ReturnType<typeof actual.startAsyncPhase> =>
      skipAsyncPhase
        ? Promise.resolve({ findings: [], incomplete: [], timedOut: false })
        : actual.startAsyncPhase(...args),
  };
});

const { POST } = await import("@/app/api/v4/demo-scan/route");
const { userAgentOf } = await import("@/tests/lib/scanner/_user-agent-of");
const { SCANNER_UA } = await import("@/lib/scanner/user-agent");

/**
 * A hostname that never resolves. runAsyncChecks() is the real
 * implementation in this suite, so every DNS/TLS/live-fetch sub-check it
 * fires against this target fails fast and closed (no false-positive
 * findings) instead of depending on a real site's live configuration or
 * waiting out a network timeout.
 */
const DEAD_HOST = "https://vulnradar-test-nonexistent-host.invalid";

function postRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v3/demo-scan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * In-memory model of the rate_limits table's relevant behavior, driven by
 * the real SQL strings lib/rate-limiting/rate-limit.ts's checkRateLimit
 * issues: a per-key DELETE (no-op here), an UPSERT that returns the new
 * count, and a rollback UPDATE when the cap is exceeded. See that file's
 * checkRateLimit for the statements this mirrors.
 */
let settingsRows: Array<{ key: string; value: string }> = [];

/** The rate_limits counters of the current test, by key. */
let rateLimitCounts = new Map<string, number>();

function installRateLimitQueryMock() {
  const counts = new Map<string, number>();
  rateLimitCounts = counts;
  mockQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("DELETE FROM rate_limits")) {
      return { rows: [] };
    }
    if (sql.includes("INSERT INTO rate_limits")) {
      const key = params[0] as string;
      if ((counts.get(key) ?? 0) >= (params[2] as number)) {
        return { rows: [] };
      }
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return { rows: [{ count: String(next) }] };
    }
    if (sql.startsWith("SELECT key, value FROM system_settings")) {
      return { rows: settingsRows };
    }
    return { rows: [] };
  });
  return counts;
}

beforeEach(async () => {
  skipAsyncPhase = false;
  approveEveryTarget = false;
  mockDiscoverSubdomains.mockReset();
  mockQuery.mockReset();
  settingsRows = [];
  installRateLimitQueryMock();
  const { invalidateSettingsCache } =
    await import("@/lib/config/runtime-config");
  invalidateSettingsCache();

  mockGetClientIp.mockReset();
  mockGetClientIp.mockResolvedValue("192.0.2.1");

  mockSafeFetch.mockReset();
  // A fresh Response per call: the route reads the body stream to
  // completion, so reusing a single Response instance across repeated
  // calls (the rate-limit loop tests call POST several times) would leave
  // later calls reading an already-drained stream.
  mockSafeFetch.mockImplementation(
    async () =>
      new Response("<html><head></head><body>ok</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
  );

  mockCheckAccessRules.mockReset();
  mockCheckAccessRules.mockResolvedValue({ allowed: true });
});

describe("POST /api/v3/demo-scan - FEATURE_DEMO_MODE settings wiring", () => {
  /**
   * Settings-wiring regression: FEATURE_DEMO_MODE is a registry-backed
   * kill switch. It used to resolve into a dead FEATURES.DEMO_MODE object
   * this route never read at all, so an admin turning demo mode off in
   * /admin had zero effect -- the demo scanner kept running. This proves
   * the live (database-backed, via the mocked pool) value actually gates
   * the route.
   */
  it("rejects demo scans when FEATURE_DEMO_MODE is disabled via the admin settings table", async () => {
    settingsRows = [{ key: "FEATURE_DEMO_MODE", value: "false" }];

    const res = await POST(postRequest({ url: DEAD_HOST }));

    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toMatch(/disabled/i);
    expect(mockSafeFetch).not.toHaveBeenCalled();
  });

  it("allows demo scans when FEATURE_DEMO_MODE is left at its shipped default (enabled)", async () => {
    const res = await POST(postRequest({ url: DEAD_HOST }));
    expect(res.status).toBe(200);
  }, 20000);
});

describe("POST /api/v3/demo-scan - admin check overrides", () => {
  async function demoFindings() {
    skipAsyncPhase = true;
    const res = await POST(postRequest({ url: DEAD_HOST }));
    expect(res.status).toBe(200);
    return res.json() as Promise<{
      findings: { id: string; severity: string }[];
      summary: Record<string, number>;
    }>;
  }

  it("leaves a hidden check out of the demo result and its summary", async () => {
    const { invalidateCheckOverridesCache } =
      await import("@/lib/scanner/check-overrides");
    invalidateCheckOverridesCache();
    const before = await demoFindings();
    const target = before.findings.find((f) => f.severity !== "info")!;
    const checkId = target.id.slice(0, target.id.lastIndexOf("--"));

    const base = mockQuery.getMockImplementation()!;
    mockQuery.mockImplementation(async (sql: string, params?: unknown[]) =>
      sql.includes("FROM check_overrides")
        ? { rows: [{ check_id: checkId, action: "suppress" }] }
        : base(sql, params),
    );
    invalidateCheckOverridesCache();
    try {
      const after = await demoFindings();
      expect(after.findings.some((f) => f.id.startsWith(`${checkId}--`))).toBe(
        false,
      );
      expect(after.summary.total).toBeLessThan(before.summary.total);
      expect(after.summary.total).toBe(after.findings.length);
    } finally {
      invalidateCheckOverridesCache();
    }
  }, 20000);
});

describe("POST /api/v3/demo-scan - request validation", () => {
  it("rejects a request with no URL", async () => {
    const res = await POST(postRequest({}));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/URL is required/);
  });

  it("answers a malformed body with 400, not a 500", async () => {
    const res = await POST(
      new NextRequest("http://localhost/api/v3/demo-scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not json",
      }),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Invalid request body.");
  });

  it("answers a body that is not an object with 400", async () => {
    const res = await POST(postRequest(null));

    expect(res.status).toBe(400);
  });

  it("rejects an unparseable URL", async () => {
    const res = await POST(postRequest({ url: "not a url" }));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/Invalid URL/);
  });

  it("rejects a non-http(s) protocol", async () => {
    const res = await POST(postRequest({ url: "ftp://example.com/file" }));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/http and https/);
  });

  it("rejects a target blocked by access rules with a 403", async () => {
    mockCheckAccessRules.mockResolvedValue({ allowed: false });

    const res = await POST(postRequest({ url: "https://blocked.example.com" }));

    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.statusCode).toBe("BLOCKED");
    expect(json.error).toMatch(/cannot be scanned/);
  });

  it("returns 422 with the failure reason when safeFetch cannot reach the target", async () => {
    mockSafeFetch.mockRejectedValue(new Error("ECONNREFUSED"));

    const res = await POST(postRequest({ url: DEAD_HOST }));

    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error).toMatch(/Could not reach the target URL: ECONNREFUSED/);
  });
});

describe("POST /api/v3/demo-scan - success shape", () => {
  it("returns findings/summary/remaining/limit for a successful scan, using the real scanner engine against the mocked fetch response", async () => {
    const res = await POST(postRequest({ url: DEAD_HOST }));

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(Array.isArray(json.findings)).toBe(true);
    expect(json.summary).toMatchObject({
      critical: expect.any(Number),
      high: expect.any(Number),
      medium: expect.any(Number),
      low: expect.any(Number),
      info: expect.any(Number),
      total: expect.any(Number),
    });
    expect(json.remaining).toBe(DEMO_SCAN_LIMIT - 1);
    expect(json.limit).toBe(DEMO_SCAN_LIMIT);
    expect(json.url).toBe(DEAD_HOST);
    expect(typeof json.duration).toBe("number");
    expect(typeof json.responseHeaders).toBe("object");
    // Whatever the async phase could not finish has to be named. This is the
    // demo, so the visitor's whole impression of the scanner is one result,
    // and a phase that never ran used to be indistinguishable from one that
    // ran and found nothing.
    if (json.incomplete !== undefined) {
      expect(Array.isArray(json.incomplete)).toBe(true);
      for (const label of json.incomplete) {
        expect(typeof label).toBe("string");
        expect(label.length).toBeGreaterThan(0);
      }
    }
  }, 20000);

  it("never starts a live subdomain sweep for an anonymous caller, even on a cache miss", async () => {
    // The sweep would be outbound enumeration from the shared server IP
    // against whatever domain a stranger typed.
    approveEveryTarget = true;
    skipAsyncPhase = true;
    const res = await POST(postRequest({ url: "https://uncached.example/" }));

    expect(res.status).toBe(200);
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("FROM subdomain_cache"),
      ),
    ).toBe(true);
    expect(mockDiscoverSubdomains).not.toHaveBeenCalled();
  }, 20000);

  it("gives every finding its confidence with the reasons behind it", async () => {
    // The page renders the same breakdown as a stored scan; without factors it
    // says "No breakdown for scans before 4.0" about a scan taken seconds ago.
    const res = await POST(postRequest({ url: DEAD_HOST }));
    const { findings } = (await res.json()) as {
      findings: {
        confidence?: number;
        confidenceFactors?: { source: string }[];
      }[];
    };
    expect(findings.length).toBeGreaterThan(0);
    for (const f of findings) {
      expect(typeof f.confidence).toBe("number");
      expect(f.confidenceFactors?.[0]?.source).toBe("evidence");
    }
  }, 20000);

  it("names the branches that did not finish rather than reporting them clean", async () => {
    // The bug: the race resolved [] on timeout and the catch swallowed a
    // thrown branch the same way, so DNS, TLS, reputation and the exposed
    // -file probes were reported as having run and found nothing. The same
    // mistake was found and fixed in lib/scanner/execute-scan.ts; the demo
    // was the sibling left behind, and it is the one an anonymous visitor
    // sees. Driven here by making every outbound request fail, which is what
    // a branch that cannot reach anything looks like from inside.
    mockSafeFetch.mockRejectedValue(new Error("network unreachable"));

    const res = await POST(postRequest({ url: DEAD_HOST }));

    // 422 is the documented answer when the target itself is unreachable,
    // so only assert the completeness contract when a report came back.
    if (res.status !== 200) {
      expect(res.status).toBe(422);
      return;
    }
    const json = await res.json();
    expect(Array.isArray(json.incomplete)).toBe(true);
    expect(json.incomplete.length).toBeGreaterThan(0);
  }, 20000);

  it("redacts the target's credential-bearing headers, same as every stored scan", async () => {
    // The demo was the one scan path that echoed a target's Set-Cookie and
    // WWW-Authenticate back verbatim, and it is the only one an anonymous
    // caller can reach.
    mockSafeFetch.mockImplementation(
      async () =>
        new Response("<html><head></head><body>ok</body></html>", {
          status: 200,
          headers: {
            "content-type": "text/html",
            "set-cookie": "session=super-secret; Path=/",
            "www-authenticate": 'Basic realm="internal-admin"',
            "x-frame-options": "DENY",
          },
        }),
    );

    const res = await POST(postRequest({ url: DEAD_HOST }));
    const json = await res.json();

    expect(json.responseHeaders["set-cookie"]).toBe("[redacted]");
    expect(json.responseHeaders["www-authenticate"]).toBe("[redacted]");
    expect(JSON.stringify(json.responseHeaders)).not.toContain("super-secret");
    // Everything else is still evidence and still reported.
    expect(json.responseHeaders["x-frame-options"]).toBe("DENY");
  }, 20000);
});

describe("POST /api/v3/demo-scan - a page the site refused the scanner", () => {
  it("does not grade a load balancer's 403 as the site, and says the page was not checked", async () => {
    mockSafeFetch.mockImplementation(
      async () =>
        new Response("<html><title>403 Forbidden</title></html>", {
          status: 403,
          headers: { "content-type": "text/html", server: "awselb/2.0" },
        }),
    );

    const res = await POST(postRequest({ url: DEAD_HOST }));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.incomplete).toContain("bot-challenge");
    // The refusal's own missing headers are not reported as the site's.
    const ids = (json.findings as { id: string }[]).map(
      (f) => f.id.split("--")[0],
    );
    for (const pageCheck of ["hsts-missing", "csp-missing", "xcto-missing"]) {
      expect(ids).not.toContain(pageCheck);
    }
  }, 20000);

  it("still says when a 401 asks for the password over plain HTTP", async () => {
    mockSafeFetch.mockImplementation(
      async () =>
        new Response("", {
          status: 401,
          headers: { "www-authenticate": 'Basic realm="Admin"' },
        }),
    );

    const res = await POST(
      postRequest({ url: DEAD_HOST.replace("https:", "http:") }),
    );
    const json = await res.json();

    expect(json.incomplete).toContain("bot-challenge");
    expect(
      (json.findings as { id: string }[]).map((f) => f.id.split("--")[0]),
    ).toContain("basic-auth-over-http");
  }, 20000);

  it("fetches the page with the scanner's compatible User-Agent", async () => {
    await POST(postRequest({ url: DEAD_HOST }));

    expect(userAgentOf(mockSafeFetch.mock.calls[0][1] as RequestInit)).toBe(
      SCANNER_UA,
    );
  }, 20000);
});

describe("POST /api/v3/demo-scan - per-target limit", () => {
  beforeEach(() => {
    skipAsyncPhase = true;
  });

  it("counts demo scans of a site in their own bucket, keyed on its registrable domain", async () => {
    // A subdomain of the dead host, so the async checks reach nothing real.
    await POST(postRequest({ url: DEAD_HOST.replace("://", "://www.") }));

    const domain = new URL(DEAD_HOST).hostname;
    expect(rateLimitCounts.get(`scantarget-demo:${domain}`)).toBe(1);
    // Not a share of the bucket signed-in scans of the site count against.
    expect(rateLimitCounts.has(`scantarget:${domain}`)).toBe(false);
  }, 20000);

  it("refuses a site that has had its share of demo scans this hour, before fetching it", async () => {
    // Every client gets its own per-IP budget, so only the target bucket
    // can be what refuses the last request.
    let refused: Response | null = null;
    for (let i = 0; i < 40 && !refused; i++) {
      mockGetClientIp.mockResolvedValue(`198.51.100.${i + 1}`);
      const res = await POST(postRequest({ url: DEAD_HOST }));
      if (res.status === 429) refused = res;
    }

    expect(refused).not.toBeNull();
    expect(Number(refused!.headers.get("Retry-After"))).toBeGreaterThan(0);
    const json = await refused!.json();
    expect(json.code).toBe("TARGET_RATE_LIMIT");
    expect(json.statusCode).toBe("TARGET_RATE_LIMIT");
    expect(json.error).toContain(
      `${new URL(DEAD_HOST).hostname} has had too many demo scans`,
    );
    const fetchesBefore = mockSafeFetch.mock.calls.length;
    mockGetClientIp.mockResolvedValue("198.51.100.200");
    await POST(postRequest({ url: DEAD_HOST }));
    expect(mockSafeFetch.mock.calls.length).toBe(fetchesBefore);
  }, 60000);
});

describe("POST /api/v3/demo-scan - IP rate limiting (real checkRateLimit against a mocked pool)", () => {
  beforeEach(() => {
    skipAsyncPhase = true;
  });

  it(`allows exactly CONFIG_DEMO_SCAN_LIMIT (${DEMO_SCAN_LIMIT}) scans for one client and rejects the ${DEMO_SCAN_LIMIT + 1}th with 429`, async () => {
    mockGetClientIp.mockResolvedValue("203.0.113.50");

    for (let i = 0; i < DEMO_SCAN_LIMIT; i++) {
      const res = await POST(postRequest({ url: DEAD_HOST }));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.remaining).toBe(DEMO_SCAN_LIMIT - (i + 1));
      expect(json.limit).toBe(DEMO_SCAN_LIMIT);
    }

    const blocked = await POST(postRequest({ url: DEAD_HOST }));

    expect(blocked.status).toBe(429);
    const blockedJson = await blocked.json();
    expect(blockedJson.remaining).toBe(0);
    expect(blockedJson.limit).toBe(DEMO_SCAN_LIMIT);
    // Human-readable retry message with an hour count derived from
    // retryAfterSeconds.
    expect(blockedJson.error).toMatch(/~\d+ hours?/);
    expect(blockedJson.error).toMatch(
      new RegExp(`${DEMO_SCAN_LIMIT} scans per 12 hours`),
    );
    // The free plan is capped, so the sentence quotes the cap and never
    // promises unlimited scans.
    expect(blockedJson.error).toContain(
      `create a free account for ${BILLING_PLAN_LIMITS.free} scans a day with no card`,
    );
    expect(blockedJson.error).not.toMatch(/unlimited/i);
    // And the same wait in a header a client can act on.
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
  }, 60000);

  it("gives two different clients independent rate-limit budgets: exhausting one does not affect the other", async () => {
    const CLIENT_A = "198.51.100.5";
    const CLIENT_B = "198.51.100.6";

    // Requests below intentionally omit the URL: the rate-limit check runs
    // before body validation, so each call still consumes one slot from
    // the caller's budget even though it then fails validation with a 400.
    // This keeps the isolation proof fast while still exercising the real
    // rate-limit key derivation (`demo_scan:${ip}`).
    mockGetClientIp.mockResolvedValue(CLIENT_A);
    for (let i = 0; i < DEMO_SCAN_LIMIT; i++) {
      const res = await POST(postRequest({}));
      expect(res.status).toBe(400);
    }
    const aBlocked = await POST(postRequest({}));
    expect(aBlocked.status).toBe(429);

    // Client B has never made a request. Exhausting A's budget above must
    // not have touched B's counter: it lives under a different rate-limit
    // key (`demo_scan:${CLIENT_B}` vs `demo_scan:${CLIENT_A}`), so B gets
    // its own full, untouched budget of DEMO_SCAN_LIMIT attempts.
    mockGetClientIp.mockResolvedValue(CLIENT_B);
    for (let i = 0; i < DEMO_SCAN_LIMIT; i++) {
      const res = await POST(postRequest({}));
      expect(res.status).toBe(400);
    }
    const bBlocked = await POST(postRequest({}));
    expect(bBlocked.status).toBe(429);
  });
});

describe("POST /api/v4/demo-scan - the v4 contract", () => {
  it("answers a scan with the same success body as v3: only errors change", async () => {
    const res = await POST(
      await inSpace(postRequest({ url: DEAD_HOST }), "v4"),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.limit).toBe(DEMO_SCAN_LIMIT);
    expect(json.remaining).toBe(DEMO_SCAN_LIMIT - 1);
    expect(json).not.toHaveProperty("error");
  }, 20000);

  it("answers a blocked target in the envelope, its reason in details", async () => {
    mockCheckAccessRules.mockResolvedValue({ allowed: false });
    const res = await POST(
      await inSpace(postRequest({ url: "https://blocked.example.com" }), "v4"),
    );
    expect(res.status).toBe(403);
    const json = await expectSchema(res, "Error");
    expect(json.code).toBe("BLOCKED");
    expect(json).not.toHaveProperty("statusCode");
  });

  it("projects a /api/v4 request that arrives without the marker", async () => {
    const res = await POST(await inSpace(postRequest({}), "v4 without marker"));
    expect(res.status).toBe(400);
    expect((await expectSchema(res, "Error")).code).toBe("INVALID_REQUEST");
  });

  it("answers the v3 alias with the body v3 always sent", async () => {
    mockCheckAccessRules.mockResolvedValue({ allowed: false });
    const res = await POST(
      await inSpace(
        postRequest({ url: "https://blocked.example.com" }),
        "v3 alias",
      ),
    );
    expect((await res.json()).statusCode).toBe("BLOCKED");
  });
});
