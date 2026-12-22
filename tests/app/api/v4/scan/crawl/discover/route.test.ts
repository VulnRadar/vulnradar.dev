/**
 * Route-level tests for POST /api/v3/scan/crawl/discover.
 *
 * Covers auth (session or API key), rate limiting, request validation, and
 * the same-origin link discovery crawl itself. The network boundary
 * (safeFetch) is mocked; the crawl/filtering logic in the route is real.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { expectSchema, inSpace } from "../../../_contract";
import { SCANNING } from "@/lib/config/constants";

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

// Not used directly by this route, but lib/rate-limiting/rate-limit.ts (kept
// real below via importOriginal, for RATE_LIMITS) imports pool from here, so
// it needs a mock to avoid requiring a real DATABASE_URL in the test env.
vi.mock("@/lib/database/db", () => ({
  default: { query: vi.fn() },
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

const mockValidateApiKey = vi.fn();
vi.mock("@/lib/api/api-keys", () => ({
  validateApiKey: (...args: unknown[]) => mockValidateApiKey(...args),
}));

const mockSafeFetch = vi.fn();
vi.mock("@/lib/scanner/safe-fetch", () => ({
  safeFetch: (...args: unknown[]) => mockSafeFetch(...args),
}));

// Authenticated discovery (AUDIT-011#drift-21): the login itself and the
// verified-domain lookup are the two boundaries this route crosses for an
// `auth` block, so both are stubbed and the route's own gating is real.
const mockEstablishScanSession = vi.fn();
vi.mock("@/lib/scanner/auth/login", () => ({
  establishScanSession: (...args: unknown[]) =>
    mockEstablishScanSession(...args),
}));

const mockIsUrlOwnedByUser = vi.fn();
vi.mock("@/lib/domains/scope", () => ({
  isUrlOwnedByUser: (...args: unknown[]) => mockIsUrlOwnedByUser(...args),
}));

// The blocklist and the per-target bucket are the two gates crawl discovery
// shares with the crawl route itself (gap-domain-verification-active-gating-5).
const mockCheckAccessRules = vi.fn();
vi.mock("@/lib/scanner/access-rules", () => ({
  checkAccessRules: (...args: unknown[]) => mockCheckAccessRules(...args),
}));

const mockCheckTargetScanLimit = vi.fn();
vi.mock("@/lib/rate-limiting/target-limits", () => ({
  checkTargetScanLimit: (...args: unknown[]) =>
    mockCheckTargetScanLimit(...args),
  targetScanLimitMessage: (root: string) => `Too many scans of ${root}.`,
}));

const mockProveTargetControl = vi.fn();
vi.mock("@/lib/domains/target-proof", () => ({
  proveTargetControl: (...args: unknown[]) => mockProveTargetControl(...args),
  // Zone ownership first, then the server, as the real one does.
  proveUrlTarget: async (url: string, userId: number) =>
    (await mockIsUrlOwnedByUser(url, userId))
      ? mockProveTargetControl(new URL(url).hostname, userId)
      : { ok: false, code: "DOMAIN_NOT_VERIFIED", reason: "Not verified." },
}));

const { POST } = await import("@/app/api/v4/scan/crawl/discover/route");

function postRequest(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest("http://localhost/api/v3/scan/crawl/discover", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function htmlResponse(
  url: string,
  body: string,
  contentType = "text/html; charset=utf-8",
): Response {
  const res = new Response(body, {
    status: 200,
    headers: { "content-type": contentType },
  });
  Object.defineProperty(res, "url", { value: url, configurable: true });
  return res;
}

beforeEach(() => {
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 42 });
  mockCheckRateLimit.mockReset();
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 9,
    retryAfterSeconds: 0,
  });
  mockValidateApiKey.mockReset();
  mockSafeFetch.mockReset();
  mockSafeFetch.mockImplementation(async (url: string) =>
    htmlResponse(url, "<html><body>empty</body></html>"),
  );
  mockEstablishScanSession.mockReset();
  mockEstablishScanSession.mockResolvedValue({
    ok: true,
    session: {
      origin: "https://example.com",
      authType: "cookie",
      lost: false,
      headersFor: () => ({}),
    },
  });
  mockIsUrlOwnedByUser.mockReset();
  mockIsUrlOwnedByUser.mockResolvedValue(true);
  mockCheckAccessRules.mockReset();
  mockCheckAccessRules.mockResolvedValue({ allowed: true });
  mockProveTargetControl.mockReset();
  mockProveTargetControl.mockResolvedValue({
    ok: true,
    target: {
      host: "example.com",
      ip: "93.184.216.34",
      domainId: 3,
      domain: "example.com",
    },
  });
  mockCheckTargetScanLimit.mockReset();
  mockCheckTargetScanLimit.mockResolvedValue({
    allowed: true,
    retryAfterSeconds: 0,
    rootDomain: "example.com",
  });
});

const COOKIE_AUTH = {
  method: "cookie",
  cookies: [{ name: "session_id", value: "abc123" }],
};
const FORM_AUTH = {
  method: "form",
  username: "tester",
  password: "hunter2",
};

describe("POST /api/v3/scan/crawl/discover: auth", () => {
  it("rejects an unauthenticated request before rate limiting or fetching", async () => {
    mockGetSession.mockResolvedValue(null);

    const res = await POST(postRequest({ url: "https://example.com" }));

    expect(res.status).toBe(401);
    expect(mockCheckRateLimit).not.toHaveBeenCalled();
    expect(mockSafeFetch).not.toHaveBeenCalled();
  });

  it("rejects an invalid or revoked API key", async () => {
    mockGetSession.mockResolvedValue(null);
    mockValidateApiKey.mockResolvedValue(null);

    const res = await POST(
      postRequest(
        { url: "https://example.com" },
        { authorization: "Bearer vr_live_bad" },
      ),
    );

    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.error).toBe("Invalid or revoked API key.");
  });

  it("rejects an API key whose owner has not accepted updated terms", async () => {
    mockGetSession.mockResolvedValue(null);
    mockValidateApiKey.mockResolvedValue({
      userId: 7,
      needsTermsAcceptance: true,
    });

    const res = await POST(
      postRequest(
        { url: "https://example.com" },
        { authorization: "Bearer vr_live_good" },
      ),
    );

    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("TERMS_ACCEPTANCE_REQUIRED");
    expect(mockCheckRateLimit).not.toHaveBeenCalled();
  });

  it("accepts a valid API key and uses its userId for rate limiting", async () => {
    mockGetSession.mockResolvedValue(null);
    mockValidateApiKey.mockResolvedValue({
      userId: 77,
      needsTermsAcceptance: false,
    });

    const res = await POST(
      postRequest(
        { url: "https://example.com" },
        { authorization: "Bearer vr_live_good" },
      ),
    );

    expect(res.status).toBe(200);
    expect(mockCheckRateLimit).toHaveBeenCalledWith(
      expect.objectContaining({ key: "crawl-discover:77", limit: "scan" }),
    );
  });
});

describe("POST /api/v3/scan/crawl/discover: rate limiting", () => {
  it("returns 429 when the rate limit is exceeded", async () => {
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 30,
    });

    const res = await POST(postRequest({ url: "https://example.com" }));

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("30");
    expect((await res.json()).code).toBe("RATE_LIMITED");
    expect(mockSafeFetch).not.toHaveBeenCalled();
  });
});

describe("POST /api/v3/scan/crawl/discover: request validation", () => {
  // `await request.json()` threw on each of these, and the route answered
  // the caller's mistake with a 500.
  it.each<[string, string]>([
    ["malformed JSON", "{not json"],
    ["the literal null", "null"],
    ["an array", '["https://example.com"]'],
    ["a string", '"https://example.com"'],
    ["an empty body", ""],
  ])("answers %s with a 400, not a 500", async (_label, body) => {
    const res = await POST(
      new NextRequest("http://localhost/api/v3/scan/crawl/discover", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      }),
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe("INVALID_REQUEST");
    expect(json.error).toBe("Invalid request body.");
    expect(mockSafeFetch).not.toHaveBeenCalled();
  });

  it("rejects a missing URL", async () => {
    const res = await POST(postRequest({}));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("URL is required");
  });

  it("rejects a URL longer than the configured maximum", async () => {
    const longUrl = `https://example.com/${"a".repeat(SCANNING.MAX_URL_LENGTH)}`;
    const res = await POST(postRequest({ url: longUrl }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain("exceeds maximum length");
  });

  it("rejects a malformed URL", async () => {
    const res = await POST(postRequest({ url: "not a url" }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("Invalid URL");
  });

  it("rejects a non-http(s) protocol", async () => {
    const res = await POST(postRequest({ url: "ftp://example.com/file" }));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("Only http and https URLs are allowed");
  });
});

describe("POST /api/v3/scan/crawl/discover: access rules and target volume", () => {
  it("refuses a blocked target with the crawl route's 403 BLOCKED body, before any fetch", async () => {
    mockCheckAccessRules.mockResolvedValue({
      allowed: false,
      reason: "Blocked by the verified owner of example.com.",
      ruleType: "blacklist",
    });

    const res = await POST(postRequest({ url: "https://example.com/" }));

    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.statusCode).toBe("BLOCKED");
    expect(json.error).toBe("This target cannot be scanned.");
    expect(mockCheckAccessRules).toHaveBeenCalledWith("https://example.com/");
    expect(mockSafeFetch).not.toHaveBeenCalled();
  });

  it("refuses a blocked target before signing in to it", async () => {
    mockCheckAccessRules.mockResolvedValue({ allowed: false });

    const res = await POST(
      postRequest({ url: "https://example.com/", auth: COOKIE_AUTH }),
    );

    expect(res.status).toBe(403);
    expect(mockEstablishScanSession).not.toHaveBeenCalled();
    expect(mockSafeFetch).not.toHaveBeenCalled();
  });

  it("charges the target's bucket and answers 429 when it is spent and the caller does not own the domain", async () => {
    mockCheckTargetScanLimit.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 120,
      rootDomain: "example.com",
    });
    mockIsUrlOwnedByUser.mockResolvedValue(false);

    const res = await POST(postRequest({ url: "https://example.com/" }));

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("120");
    const json = await res.json();
    expect(json.statusCode).toBe("TARGET_RATE_LIMIT");
    expect(mockCheckTargetScanLimit).toHaveBeenCalledWith(
      "https://example.com/",
      42,
    );
    expect(mockSafeFetch).not.toHaveBeenCalled();
  });

  it("lets a verified owner through a spent target bucket, as the crawl route does", async () => {
    mockCheckTargetScanLimit.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 120,
      rootDomain: "example.com",
    });

    const res = await POST(postRequest({ url: "https://example.com/" }));

    expect(res.status).toBe(200);
    expect(mockSafeFetch).toHaveBeenCalled();
  });
});

describe("POST /api/v3/scan/crawl/discover: authenticated discovery", () => {
  it("never signs in when no auth block is supplied", async () => {
    const res = await POST(postRequest({ url: "https://example.com/" }));

    expect(res.status).toBe(200);
    expect(mockEstablishScanSession).not.toHaveBeenCalled();
    // Third positional arg only: no session is threaded into safeFetch.
    expect(mockSafeFetch).toHaveBeenCalledWith(
      "https://example.com/",
      expect.objectContaining({ method: "GET" }),
      ["example.com"],
    );
  });

  it("signs in and threads the session into every discovery fetch", async () => {
    const res = await POST(
      postRequest({ url: "https://example.com/", auth: COOKIE_AUTH }),
    );

    expect(res.status).toBe(200);
    expect(mockEstablishScanSession).toHaveBeenCalledTimes(1);
    expect(mockSafeFetch).toHaveBeenCalledWith(
      "https://example.com/",
      expect.objectContaining({ method: "GET" }),
      ["example.com"],
      expect.objectContaining({ origin: "https://example.com" }),
    );
  });

  it("rejects a form login against a domain the caller has not verified", async () => {
    mockIsUrlOwnedByUser.mockResolvedValue(false);

    const res = await POST(
      postRequest({ url: "https://example.com/", auth: FORM_AUTH }),
    );

    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.statusCode).toBe("DOMAIN_NOT_VERIFIED");
    // The credential-stuffing oracle is closed before any login is attempted.
    expect(mockEstablishScanSession).not.toHaveBeenCalled();
  });

  it("rejects a form login when the server behind the verified name never proved itself", async () => {
    mockProveTargetControl.mockResolvedValue({
      ok: false,
      code: "DOMAIN_NOT_VERIFIED",
      reason: "Serve the token first.",
    });

    const res = await POST(
      postRequest({ url: "https://example.com/", auth: FORM_AUTH }),
    );

    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.statusCode).toBe("DOMAIN_NOT_VERIFIED");
    expect(json.error).toBe("Serve the token first.");
    expect(mockProveTargetControl).toHaveBeenCalledWith("example.com", 42);
    expect(mockEstablishScanSession).not.toHaveBeenCalled();
  });

  it("signs in with a form login once the server has proved itself", async () => {
    const res = await POST(
      postRequest({ url: "https://example.com/", auth: FORM_AUTH }),
    );

    expect(res.status).toBe(200);
    expect(mockEstablishScanSession).toHaveBeenCalledTimes(1);
  });

  it("does not ask for a target proof for cookie auth", async () => {
    await POST(postRequest({ url: "https://example.com/", auth: COOKIE_AUTH }));

    expect(mockProveTargetControl).not.toHaveBeenCalled();
  });

  it("does not gate header or cookie auth on domain verification", async () => {
    mockIsUrlOwnedByUser.mockResolvedValue(false);

    const res = await POST(
      postRequest({ url: "https://example.com/", auth: COOKIE_AUTH }),
    );

    expect(res.status).toBe(200);
    expect(mockEstablishScanSession).toHaveBeenCalledTimes(1);
  });

  it("returns 422 with a non-secret reason when the login fails", async () => {
    mockEstablishScanSession.mockResolvedValue({
      ok: false,
      reason: "The login page did not accept those credentials.",
    });

    const res = await POST(
      postRequest({ url: "https://example.com/", auth: COOKIE_AUTH }),
    );

    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.statusCode).toBe("AUTH_FAILED");
    expect(json.error).toContain("did not accept those credentials");
    expect(JSON.stringify(json)).not.toContain("abc123");
    expect(mockSafeFetch).not.toHaveBeenCalled();
  });

  it("rejects a malformed auth block before attempting a login", async () => {
    const res = await POST(
      postRequest({ url: "https://example.com/", auth: { method: "cookie" } }),
    );

    expect(res.status).toBe(400);
    expect(mockEstablishScanSession).not.toHaveBeenCalled();
  });
});

describe("POST /api/v3/scan/crawl/discover: crawl behavior", () => {
  it("discovers same-host links, skips assets/API paths/off-host/non-web links, and dedupes", async () => {
    mockSafeFetch.mockImplementation(async (url: string) => {
      if (url === "https://example.com/") {
        return htmlResponse(
          url,
          `
            <a href="/about">About</a>
            <a href="https://example.com/contact">Contact</a>
            <a href="/about">About again</a>
            <a href="/style.css">Stylesheet</a>
            <a href="https://other.com/page">External</a>
            <a href="mailto:test@example.com">Mail</a>
            <a href="/api/internal">Internal API</a>
            <a href="/api-data">Api-ish data page</a>
          `,
        );
      }
      if (url === "https://example.com/api-data") {
        return htmlResponse(url, "{}", "application/json");
      }
      return htmlResponse(url, "<html><body>leaf</body></html>");
    });

    const res = await POST(postRequest({ url: "https://example.com/" }));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.urls).toEqual(
      expect.arrayContaining([
        "https://example.com/",
        "https://example.com/about",
        "https://example.com/contact",
        "https://example.com/api-data",
      ]),
    );
    expect(json.urls).not.toContain("https://example.com/style.css");
    expect(json.urls).not.toContain("https://other.com/page");
    expect(json.urls).not.toContain("https://example.com/api/internal");
    // /about was linked twice but must be deduped.
    expect(
      json.urls.filter((u: string) => u === "https://example.com/about"),
    ).toHaveLength(1);
  });

  it("calls safeFetch with the entry hostname as the only allowed redirect target", async () => {
    await POST(postRequest({ url: "https://example.com/" }));

    expect(mockSafeFetch).toHaveBeenCalledWith(
      "https://example.com/",
      expect.objectContaining({ method: "GET", redirect: "follow" }),
      ["example.com"],
    );
  });

  it("drops a page whose response redirected off the entry hostname", async () => {
    mockSafeFetch.mockImplementation(async () =>
      htmlResponse(
        "https://redirected-elsewhere.com/",
        "<a href='/should-not-be-found'>x</a>",
      ),
    );

    const res = await POST(postRequest({ url: "https://example.com/" }));
    const json = await res.json();

    expect(json.urls).toEqual(["https://example.com/"]);
  });

  it("skips a page whose fetch throws and keeps crawling the rest of the queue", async () => {
    mockSafeFetch.mockImplementation(async (url: string) => {
      if (url === "https://example.com/") {
        throw new Error("connection reset");
      }
      return htmlResponse(url, "<html></html>");
    });

    const res = await POST(postRequest({ url: "https://example.com/" }));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.urls).toEqual(["https://example.com/"]);
  });

  it("crawls a discovered page for ITS links, going deeper than one level", async () => {
    mockSafeFetch.mockImplementation(async (url: string) => {
      if (url === "https://example.com/") {
        return htmlResponse(url, `<a href="/docs">Docs</a>`);
      }
      if (url === "https://example.com/docs") {
        return htmlResponse(
          url,
          `<a href="/docs/self-hosting">Self hosting</a>`,
        );
      }
      if (url === "https://example.com/docs/self-hosting") {
        return htmlResponse(
          url,
          `<a href="/docs/self-hosting/config">Config</a>`,
        );
      }
      return htmlResponse(url, "<html></html>");
    });

    const res = await POST(postRequest({ url: "https://example.com/" }));
    const json = await res.json();

    // /docs is depth 1, /docs/self-hosting depth 2, /docs/self-hosting/config
    // depth 3 -- each discovered page is crawled for its own links, not treated
    // as a dead end after one hop.
    expect(json.urls).toEqual(
      expect.arrayContaining([
        "https://example.com/",
        "https://example.com/docs",
        "https://example.com/docs/self-hosting",
        "https://example.com/docs/self-hosting/config",
      ]),
    );
  });

  it("lists more than the old 20-page cap when the entry links to many pages", async () => {
    const links = Array.from(
      { length: 30 },
      (_, i) => `<a href="/page-${i}">Page ${i}</a>`,
    ).join("\n");
    mockSafeFetch.mockImplementation(async (url: string) => {
      if (url === "https://example.com/") return htmlResponse(url, links);
      return htmlResponse(url, "<html></html>");
    });

    const res = await POST(postRequest({ url: "https://example.com/" }));
    const json = await res.json();

    expect(json.urls.length).toBeGreaterThan(20);
    expect(json.urls).toContain("https://example.com/page-29");
  });
});

describe("POST /api/v3/scan/crawl/discover: sitemap as a URL source", () => {
  it("seeds discovery from /sitemap.xml <url><loc> entries", async () => {
    mockSafeFetch.mockImplementation(async (url: string) => {
      if (url === "https://example.com/sitemap.xml") {
        return htmlResponse(
          url,
          `<?xml version="1.0"?><urlset>
             <url><loc>https://example.com/pricing</loc></url>
             <url><loc>https://example.com/docs/deep/page</loc></url>
           </urlset>`,
          "application/xml",
        );
      }
      return htmlResponse(url, "<html></html>");
    });

    const res = await POST(postRequest({ url: "https://example.com/" }));
    const json = await res.json();

    expect(json.urls).toEqual(
      expect.arrayContaining([
        "https://example.com/",
        "https://example.com/pricing",
        "https://example.com/docs/deep/page",
      ]),
    );
  });

  it("follows a sitemap INDEX to its child sitemaps", async () => {
    mockSafeFetch.mockImplementation(async (url: string) => {
      if (url === "https://example.com/sitemap.xml") {
        return htmlResponse(
          url,
          `<sitemapindex>
             <sitemap><loc>https://example.com/sitemap-pages.xml</loc></sitemap>
           </sitemapindex>`,
          "application/xml",
        );
      }
      if (url === "https://example.com/sitemap-pages.xml") {
        return htmlResponse(
          url,
          `<urlset><url><loc>https://example.com/from-child</loc></url></urlset>`,
          "application/xml",
        );
      }
      return htmlResponse(url, "<html></html>");
    });

    const res = await POST(postRequest({ url: "https://example.com/" }));
    const json = await res.json();

    expect(json.urls).toContain("https://example.com/from-child");
  });

  it("honors a Sitemap directive in /robots.txt", async () => {
    mockSafeFetch.mockImplementation(async (url: string) => {
      if (url === "https://example.com/robots.txt") {
        return htmlResponse(
          url,
          "User-agent: *\nDisallow:\nSitemap: https://example.com/custom-sitemap.xml\n",
          "text/plain",
        );
      }
      if (url === "https://example.com/custom-sitemap.xml") {
        return htmlResponse(
          url,
          `<urlset><url><loc>https://example.com/via-robots</loc></url></urlset>`,
          "application/xml",
        );
      }
      return htmlResponse(url, "<html></html>");
    });

    const res = await POST(postRequest({ url: "https://example.com/" }));
    const json = await res.json();

    expect(json.urls).toContain("https://example.com/via-robots");
  });

  it("keeps only same-origin http(s) sitemap URLs (drops subdomains, other hosts, non-http)", async () => {
    mockSafeFetch.mockImplementation(async (url: string) => {
      if (url === "https://example.com/sitemap.xml") {
        return htmlResponse(
          url,
          `<urlset>
             <url><loc>https://example.com/keep</loc></url>
             <url><loc>https://evil.com/nope</loc></url>
             <url><loc>https://sub.example.com/nope</loc></url>
             <url><loc>ftp://example.com/nope</loc></url>
             <url><loc>https://example.com/sitemap-other.xml</loc></url>
           </urlset>`,
          "application/xml",
        );
      }
      return htmlResponse(url, "<html></html>");
    });

    const res = await POST(postRequest({ url: "https://example.com/" }));
    const json = await res.json();

    expect(json.urls).toContain("https://example.com/keep");
    expect(json.urls).not.toContain("https://evil.com/nope");
    expect(json.urls).not.toContain("https://sub.example.com/nope");
    expect(json.urls.some((u: string) => u.startsWith("ftp:"))).toBe(false);
    // The sitemap file itself is a URL SOURCE, never a listed scan target.
    expect(json.urls).not.toContain("https://example.com/sitemap-other.xml");
  });
});

describe("POST /api/v4/scan/crawl/discover - the v4 contract", () => {
  it("answers the pages it found with the body the v3 alias gets", async () => {
    const v4 = await POST(
      await inSpace(postRequest({ url: "https://example.com/" }), "v4"),
    );
    const v3 = await POST(
      await inSpace(postRequest({ url: "https://example.com/" }), "v3 alias"),
    );
    expect(v4.status).toBe(200);
    expect(await v4.text()).toBe(await v3.text());
  });

  it("answers a blocked target in the envelope, without the marker too", async () => {
    mockCheckAccessRules.mockResolvedValue({ allowed: false });
    const res = await POST(
      await inSpace(
        postRequest({ url: "https://example.com/" }),
        "v4 without marker",
      ),
    );
    expect(res.status).toBe(403);
    const json = await expectSchema(res, "Error");
    expect(json.code).toBe("BLOCKED");
    expect(json).not.toHaveProperty("statusCode");
  });
});
