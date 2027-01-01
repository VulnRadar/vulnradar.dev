/**
 * Route-level tests for GET /api/v3/badge/[token].
 *
 * This endpoint is unauthenticated and public (it backs an <img> badge
 * embedded on third-party sites), so the priority is that an invalid,
 * malformed, or unknown token never leaks scan data and always degrades to
 * a generic SVG rather than an error page or partial payload.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseBadgeOptions } from "@/lib/badge/options";
import { renderBadgeSvg } from "@/lib/badge/svg";
import { getDangerScore } from "@/lib/scanner/safety-rating";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

// The per-IP limiter writes to the database itself, which would shift every
// positional mockQuery assertion below, and getClientIp reads next/headers,
// which only exists inside a request. Both are mocked at their own boundary.
const mockCheckRateLimit = vi.fn();
vi.mock("@/lib/rate-limiting/rate-limit", () => ({
  checkRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
}));
vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: async () => "203.0.113.9",
  rateLimitIpKey: (ip: string) => ip,
}));

const { GET } = await import("@/app/api/badge/[token]/route");
const { BRAND } = await import("@/lib/config/brand");

function callGet(
  token: string,
  path = "token",
  headers?: Record<string, string>,
) {
  return GET(
    new NextRequest(`http://localhost/api/v3/badge/${path}`, { headers }),
    { params: Promise.resolve({ token }) },
  );
}

beforeEach(() => {
  mockQuery.mockReset();
  mockCheckRateLimit.mockReset();
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 599,
    retryAfterSeconds: 0,
  });
});

describe("per-IP rate limit", () => {
  // The route is unauthenticated and every uncached hit parses a scan's whole
  // findings array to print a three-word rating. The sibling /host routes
  // already carry a per-IP cap; this one did not.
  it("answers 429 with a readable SVG and a Retry-After, without touching scan data", async () => {
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 37,
    });

    const res = await callGet("d".repeat(64));

    expect(res.status).toBe(429);
    // Still an image, so a throttled <img> draws something instead of a
    // broken-image icon.
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
    expect(res.headers.get("Retry-After")).toBe("37");
    // Never cached: the next minute is a new bucket.
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.text()).toContain("Busy, retry later");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("keys the bucket on the caller's address, with a ceiling that image proxies will not reach", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    await callGet("e".repeat(64));

    expect(mockCheckRateLimit).toHaveBeenCalledTimes(1);
    const [config] = mockCheckRateLimit.mock.calls[0];
    expect(config.key).toBe("badge-svg:203.0.113.9");
    // Ten a second from one address. The /host routes allow 60 a minute and
    // say outright that badges must be more lenient than that, because embeds
    // are fetched through proxies that funnel many readers through few
    // addresses.
    expect(config.windowSeconds).toBe(60);
    expect(config.maxAttempts).toBeGreaterThanOrEqual(300);
  });

  it("does not spend the limiter on a token that is not even 64 characters", async () => {
    await callGet("short-token");
    await callGet("");

    expect(mockCheckRateLimit).not.toHaveBeenCalled();
  });
});

describe("error handling", () => {
  it("answers 500 instead of rejecting when the lookup throws", async () => {
    // The handler is wrapped in withErrorHandling, so a database failure is a
    // response (and a system_error_logs row tied to a request id) rather than
    // an exception escaping the route.
    mockQuery.mockRejectedValue(new Error("db unavailable"));

    const res = await callGet("f".repeat(64));

    expect(res.status).toBe(500);
  });
});

/**
 * The lookup row as the route now selects it: the two stored values come out
 * of result_meta as text (null when the key is missing), never the findings.
 */
function scanRow(stored: {
  safety_rating?: string | null;
  site_grade?: string | null;
}) {
  return {
    id: 31,
    scanned_at: "2026-01-15T00:00:00.000Z",
    safety_rating: null,
    site_grade: null,
    ...stored,
  };
}

/**
 * The per-scan link matches `row`; when `findings` is given, the follow-up
 * read for a row missing a stored value answers with it.
 */
function resolveShareTo(row: Record<string, unknown>, findings?: unknown) {
  mockQuery.mockResolvedValueOnce({ rows: [row] });
  if (findings !== undefined) {
    mockQuery.mockResolvedValueOnce({ rows: [{ findings }] });
  }
}

const CRITICAL = [{ severity: "critical", id: "sql-injection-error-based--t" }];

describe("GET /api/v3/badge/[token]", () => {
  beforeEach(() => {
    // getSetting("BADGE_CACHE_MAX_AGE_SECONDS") and anything else past the
    // queued answers reads an empty table.
    mockQuery.mockResolvedValue({ rows: [] });
  });

  it("returns the generic Invalid Link SVG for an empty token without querying the database", async () => {
    const res = await callGet("");

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
    const body = await res.text();
    expect(body).toContain("<svg");
    expect(body).toContain("Invalid Link");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("returns the generic Invalid Link SVG for a short, malformed token", async () => {
    const res = await callGet("short-token");

    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("Invalid Link");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a token one character short of 64 before touching the database", async () => {
    const res = await callGet("a".repeat(63));

    const body = await res.text();
    expect(body).toContain("Invalid Link");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a token one character over 64 before touching the database", async () => {
    const res = await callGet("a".repeat(65));

    const body = await res.text();
    expect(body).toContain("Invalid Link");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("looks up the SHA-256 hash of the token, never the plaintext", async () => {
    const token = "b".repeat(64);

    await callGet(token);

    expect(mockQuery).toHaveBeenCalledTimes(2);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("share_token_hash = $1");
    const expectedHash = createHash("sha256").update(token).digest("hex");
    expect(params).toEqual([expectedHash]);
    expect(params[0]).not.toBe(token);
  });

  it("excludes an expired share link in SQL, so the badge falls back to the same Link Expired SVG", async () => {
    await callGet("9".repeat(64));

    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain(
      "AND (sh.share_expires_at IS NULL OR sh.share_expires_at > NOW())",
    );
  });

  // bug-api-6: a failed scan has no findings, and a badge counting them drew
  // a green A+ on a third-party page for a scan that never finished.
  it("only resolves a share link to a completed scan, so a failed one draws the unavailable badge", async () => {
    const res = await callGet("9".repeat(64));

    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain("sh.status = 'completed'");
    const body = await res.text();
    expect(body).toContain("Link Expired");
    expect(body).not.toContain("A+");
  });

  it("returns the generic Link Expired SVG with a 200 status when the token matches neither a share link nor a site badge, leaking no scan data", async () => {
    const res = await callGet("c".repeat(64));

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
    const body = await res.text();
    expect(body).toContain("<svg");
    expect(body).toContain("Link Expired");
    expect(body).not.toContain("example.com");
  });

  it("falls back to the host_badges lookup when no per-scan share token matches, resolving to the latest completed scan of that URL", async () => {
    const token = "5".repeat(64);
    mockQuery.mockResolvedValueOnce({ rows: [] }); // share_token_hash miss
    mockQuery.mockResolvedValueOnce({ rows: [scanRow({})] });
    mockQuery.mockResolvedValueOnce({ rows: [{ findings: CRITICAL }] });

    const res = await callGet(token);

    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("FROM host_badges hb");
    expect(sql).toContain("badge_token_hash = $1");
    expect(sql).toContain("hb.revoked_at IS NULL");
    expect(sql).toContain("sh.status = 'completed'");
    expect(sql).toContain("ORDER BY sh.scanned_at DESC");
    expect(sql).toContain(
      "(sh.user_id = hb.user_id OR (hb.scope = 'global' AND sh.target_type_source IS DISTINCT FROM 'user'",
    );
    const expectedHash = createHash("sha256").update(token).digest("hex");
    expect(params).toEqual([expectedHash]);

    const body = await res.text();
    expect(body).toContain("F -");
  });

  // sec-authz-1: the owner's own later scan used to match whatever it was,
  // so a private or logged-in rescan of the badge's URL became what the
  // badge (and the report behind it) published.
  it("follows a badge only to a public scan that did not run behind a login, the owner's own included", async () => {
    await callGet("5".repeat(64));

    const [sql] = mockQuery.mock.calls[1];
    expect(sql).toContain(
      "sh.is_public = true AND sh.authenticated IS NOT TRUE",
    );
    expect(sql).not.toContain("(hb.scope = 'global' AND sh.is_public = true)");
  });

  it("renders an A+ grade on a green badge for a scan with no findings", async () => {
    resolveShareTo(scanRow({}), []);

    const res = await callGet("d".repeat(64));

    expect(res.status).toBe(200);
    const body = await res.text();
    // The letter grade is now the label; the safe/caution/unsafe rating still
    // picks the colour, so the badge's at-a-glance meaning is unchanged.
    // ref: AUDIT-014#comp-03
    expect(body).toContain("A+ -");
    expect(body).toContain(BRAND.success);
    expect(body).not.toContain("example.com");
  });

  // perf-server-5: the route is public, cacheable and allowed 600 hits a
  // minute per address. A row that stored both values is drawn from them
  // alone, so the findings JSONB is never detoasted or parsed for it.
  it("never reads the findings for a row that stored both its rating and its grade", async () => {
    resolveShareTo(scanRow({ safety_rating: "unsafe", site_grade: "B" }));

    const body = await (await callGet("4".repeat(64))).text();

    expect(body).toContain("B -");
    expect(body).toContain(BRAND.severity.critical);
    const [lookupSql] = mockQuery.mock.calls[0];
    expect(lookupSql).toContain("sh.result_meta->>'safetyRating'");
    expect(lookupSql).toContain("sh.result_meta->>'siteGrade'");
    for (const [sql] of mockQuery.mock.calls) {
      expect(String(sql)).not.toContain("findings");
    }
  });

  // A stranger's stored rating leaves out what they marked false positive,
  // and the report behind a global badge recounts their scan from its
  // findings, so the badge colour has to as well.
  it("colours a stranger's scan behind a global badge from its findings, not their stored rating", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }); // share_token_hash miss
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          ...scanRow({ safety_rating: "safe", site_grade: "B" }),
          foreign_scan: true,
        },
      ],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ findings: CRITICAL }] });

    const body = await (await callGet("8".repeat(64))).text();

    expect(String(mockQuery.mock.calls[1][0])).toContain(
      "sh.user_id <> hb.user_id AS foreign_scan",
    );
    expect(body).toContain(BRAND.severity.critical);
    expect(body).not.toContain(BRAND.success);
  });

  it("draws the unavailable badge when the scan is gone by the time its findings are read", async () => {
    resolveShareTo(scanRow({}));
    mockQuery.mockResolvedValueOnce({ rows: [] }); // findings read: deleted

    const body = await (await callGet("6".repeat(64))).text();

    expect(body).toContain("Link Expired");
    expect(body).not.toContain("A+");
  });

  /**
   * execute-scan.ts stores the grade in result_meta.siteGrade specifically so
   * "the public host report and the badge agree with the scan record even if
   * the mapping is ever retuned". The badge recomputed it from findings
   * instead, which is exactly the drift that comment exists to prevent: a
   * retune would silently change what an already-embedded badge printed for a
   * scan that ran months ago.
   *
   * The rows below all carry findings that would recompute to a DIFFERENT
   * letter, so a test can only pass by reading the stored value.
   */
  it("prints the grade the scan stored, not one recomputed from findings", async () => {
    resolveShareTo(scanRow({ site_grade: "B" }), CRITICAL);

    const body = await (await callGet("7".repeat(64))).text();

    expect(body).toContain("B -");
    expect(body).not.toContain("F -");
    // With no stored rating the findings pick the colour, so a stored grade
    // never repaints a dangerous host green.
    expect(body).toContain(BRAND.severity.critical);
    const [findingsSql, findingsParams] = mockQuery.mock.calls[1];
    expect(findingsSql).toContain("SELECT findings FROM scan_history");
    expect(findingsParams).toEqual([31]);
  });

  it.each([
    ["a scan that predates the stored grade", null],
    ["a grade that is not one of the six letters", "Z"],
    ["a non-letter grade", "3"],
  ])("recomputes the grade for %s", async (_label, site_grade) => {
    resolveShareTo(scanRow({ safety_rating: "unsafe", site_grade }), CRITICAL);

    const body = await (await callGet("9".repeat(64))).text();
    expect(body).toContain("F -");
    expect(body).not.toContain("Z -");
  });

  it("recomputes the colour when the stored rating is not one of the three", async () => {
    resolveShareTo(
      scanRow({ safety_rating: "great", site_grade: "F" }),
      CRITICAL,
    );

    const body = await (await callGet("3".repeat(64))).text();
    expect(body).toContain(BRAND.severity.critical);
  });

  it("falls back to an empty findings array when the column is null", async () => {
    resolveShareTo(scanRow({}), null);

    const body = await (await callGet("2".repeat(64))).text();
    expect(body).toContain("A+ -");
  });

  it("keeps the caution colour while grading a single high-severity exploitable finding D", async () => {
    resolveShareTo(scanRow({}), [
      { severity: "high", id: "open-redirect-location-confirmed--t" },
    ]);

    const body = await (await callGet("e".repeat(64))).text();
    expect(body).toContain("D -");
    // Was a transcribed "#eab308", stock Tailwind yellow-500, which is not
    // the product's amber (#e7b008) - so the suite asserted the badge
    // route's private copy of the colour rather than checking it against
    // the palette. Reading BRAND here means the test cannot agree with a
    // drifted value again.
    expect(body).toContain(BRAND.severity.medium);
  });

  it("grades a critical exploitable finding F and keeps the unsafe colour", async () => {
    resolveShareTo(scanRow({}), CRITICAL);

    const res = await callGet("f".repeat(64));

    const body = await res.text();
    expect(body).toContain("F -");
    expect(body).toContain(BRAND.severity.critical);
    // The setting's default is 3600; the route caps it at 300 so an edit in
    // the builder reaches embeds within five minutes (decision B7).
    expect(res.headers.get("Cache-Control")).toBe(
      "public, max-age=300, s-maxage=300",
    );
  });

  it("parses findings stored as a JSON string", async () => {
    resolveShareTo(
      scanRow({}),
      JSON.stringify([
        { severity: "critical", id: "sql-injection-error-based--t" },
      ]),
    );

    const body = await (await callGet("1".repeat(64))).text();
    expect(body).toContain("F -");
  });
});

const GOLDEN_DIR = resolve(process.cwd(), "tests/lib/badge/legacy-golden");
const golden = (name: string) =>
  readFileSync(resolve(GOLDEN_DIR, `${name}.svg`), "utf8");

const NOV_29 = "2026-11-29T12:00:00.000Z";

/** A host_badges row with its saved options, reached through the fallback. */
function resolveBadgeTo(row: Record<string, unknown>, findings?: unknown) {
  mockQuery.mockResolvedValueOnce({ rows: [] }); // share_token_hash miss
  mockQuery.mockResolvedValueOnce({ rows: [row] });
  if (findings !== undefined) {
    mockQuery.mockResolvedValueOnce({ rows: [{ findings }] });
  }
}

function savedRow(
  options: unknown,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: 31,
    url: "https://shop.example.com/",
    scanned_at: NOV_29,
    safety_rating: "caution",
    site_grade: "B",
    danger_score: 5,
    checks_run: 312,
    score_version: 2,
    options,
    foreign_scan: false,
    ...extra,
  };
}

const CUSTOM = {
  v: 1,
  label: "host",
  parts: ["status", "grade", "risk", "checks"],
  date: "iso",
  style: "flat",
  size: "default",
  theme: "light",
};

describe("legacy badges render the bytes they rendered before options", () => {
  beforeEach(() => {
    mockQuery.mockResolvedValue({ rows: [] });
  });

  it.each([
    ["safe", "A"],
    ["caution", "C"],
    ["unsafe", "F"],
  ])(
    "draws the %s golden for a row with no saved options",
    async (state, grade) => {
      resolveShareTo({
        ...scanRow({ safety_rating: state, site_grade: grade }),
        scanned_at: NOV_29,
      });

      expect(await (await callGet("a".repeat(64))).text()).toBe(golden(state));
    },
  );

  it("draws the same golden for a host_badges row whose options are null", async () => {
    resolveBadgeTo({
      ...savedRow(null),
      safety_rating: "safe",
      site_grade: "A",
    });

    expect(await (await callGet("a".repeat(64))).text()).toBe(golden("safe"));
  });

  it("keeps the Invalid Link, Busy and Link Expired bytes", async () => {
    expect(await (await callGet("short")).text()).toBe(golden("invalid"));
    expect(await (await callGet("b".repeat(64))).text()).toBe(
      golden("expired"),
    );
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 5,
    });
    expect(await (await callGet("c".repeat(64))).text()).toBe(golden("busy"));
  });
});

describe("saved badge options", () => {
  beforeEach(() => {
    mockQuery.mockResolvedValue({ rows: [] });
  });

  it("draws a saved option set with the shared renderer", async () => {
    resolveBadgeTo(savedRow(CUSTOM));

    const res = await callGet("a".repeat(64));
    const body = await res.text();

    const parsed = parseBadgeOptions(CUSTOM);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(body).toBe(
      renderBadgeSvg(parsed.options, {
        status: "caution",
        grade: "B",
        scannedAt: NOV_29,
        dangerScore: 5,
        checksRun: 312,
        host: "shop.example.com",
      }),
    );
    expect(body).toContain("Caution - B - Risk 5/10 - 312 checks");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml");
  });

  it("selects the options from the badge row and none for a share link", async () => {
    await callGet("a".repeat(64));

    expect(String(mockQuery.mock.calls[0][0])).toContain(
      "NULL::jsonb AS options",
    );
    expect(String(mockQuery.mock.calls[1][0])).toContain("hb.options");
  });

  it("answers the same bytes and ETag whatever the URL asks for", async () => {
    const token = "a".repeat(64);
    resolveBadgeTo(savedRow(CUSTOM));
    const plain = await callGet(token, token);
    resolveBadgeTo(savedRow(CUSTOM));
    const query = await callGet(
      token,
      `${token}?style=minimal&parts=risk&label=brand&theme=dark&size=large&date=short`,
    );
    resolveBadgeTo(savedRow(CUSTOM));
    const suffix = await callGet(token, `${token}/style/minimal.svg`);

    const bytes = await plain.text();
    expect(await query.text()).toBe(bytes);
    expect(await suffix.text()).toBe(bytes);
    expect(plain.headers.get("ETag")).toBeTruthy();
    expect(query.headers.get("ETag")).toBe(plain.headers.get("ETag"));
    expect(suffix.headers.get("ETag")).toBe(plain.headers.get("ETag"));
  });

  it("gives every 200 a strong ETag of the bytes and answers a match with 304", async () => {
    const token = "a".repeat(64);
    resolveBadgeTo(savedRow(CUSTOM));
    const first = await callGet(token);
    const body = await first.text();
    const etag = first.headers.get("ETag")!;
    expect(etag).toBe(`"${createHash("sha256").update(body).digest("hex")}"`);

    resolveBadgeTo(savedRow(CUSTOM));
    const again = await callGet(token, "token", { "If-None-Match": etag });

    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
    expect(again.headers.get("ETag")).toBe(etag);
    expect(again.headers.get("Cache-Control")).toBe(
      first.headers.get("Cache-Control"),
    );

    resolveBadgeTo(savedRow(CUSTOM));
    const stale = await callGet(token, "token", { "If-None-Match": '"old"' });
    expect(stale.status).toBe(200);
  });

  it("caches for at most five minutes, at the CDN too", async () => {
    resolveBadgeTo(savedRow(CUSTOM));

    const cache = (await callGet("a".repeat(64))).headers.get("Cache-Control")!;

    const [, maxAge] = cache.match(/(?:^|[ ,])max-age=(\d+)/)!;
    const [, sMaxAge] = cache.match(/s-maxage=(\d+)/)!;
    expect(cache.startsWith("public")).toBe(true);
    expect(Number(maxAge)).toBeLessThanOrEqual(300);
    expect(Number(sMaxAge)).toBeLessThanOrEqual(300);
  });

  it("changes the ETag when the options change and when a newer scan resolves", async () => {
    const token = "a".repeat(64);
    resolveBadgeTo(savedRow(CUSTOM));
    const before = (await callGet(token)).headers.get("ETag");
    resolveBadgeTo(savedRow({ ...CUSTOM, style: "classic" }));
    const restyled = (await callGet(token)).headers.get("ETag");
    resolveBadgeTo(
      savedRow(CUSTOM, {
        id: 32,
        scanned_at: "2026-12-01T09:00:00Z",
        site_grade: "A",
        danger_score: 2,
      }),
    );
    const newer = (await callGet(token)).headers.get("ETag");

    expect(restyled).not.toBe(before);
    expect(newer).not.toBe(before);
  });

  it("grades and scores a stranger's scan from its findings, not their stored values", async () => {
    resolveBadgeTo(
      savedRow(
        { ...CUSTOM, parts: ["grade", "risk"] },
        {
          foreign_scan: true,
          safety_rating: "safe",
          site_grade: "A",
          danger_score: 0,
        },
      ),
      CRITICAL,
    );

    const body = await (await callGet("a".repeat(64))).text();

    const risk = getDangerScore(CRITICAL as never);
    expect(risk).toBeGreaterThan(0);
    expect(body).toContain(`F - Risk ${risk}/10`);
    expect(body).not.toContain("A - ");
    expect(String(mockQuery.mock.calls[2][0])).toContain(
      "SELECT findings FROM scan_history",
    );
  });

  // Decision B5: the legacy badge took the stranger's stored grade while its
  // colour was already recounted.
  describe("the baseline label", () => {
    const BASELINE = { ...CUSTOM, label: "baseline", parts: ["grade", "date"] };
    const DAY = 86_400_000;
    const draw = async (
      extra: Record<string, unknown>,
      findings = CRITICAL,
    ) => {
      resolveBadgeTo(
        savedRow(BASELINE, {
          scanned_at: new Date(Date.now() - 2 * DAY).toISOString(),
          domain_verified: true,
          whole_scan: true,
          rules_version: "1.0",
          ...extra,
        }),
        findings,
      );
      return (await callGet("a".repeat(64))).text();
    };

    it("grades from every finding, a marked false positive included", async () => {
      // The row's stored grade is B: the owner marked the finding away.
      const body = await draw({});
      expect(body).toContain("Baseline 1.0");
      expect(body).toMatch(/>F - /);
    });

    it.each([
      ["Domain not verified", { domain_verified: false }],
      [
        "Out of date",
        { scanned_at: new Date(Date.now() - 31 * DAY).toISOString() },
      ],
      ["Not graded", { rules_version: null }],
      ["Not graded", { whole_scan: false }],
      ["Not graded", { incomplete: ["tls"] }],
    ])("says %s instead of a grade", async (words, extra) => {
      const body = await draw(extra, []);
      expect(body).toContain(`>${words}<`);
    });
  });

  it("grades a stranger's scan from its findings on a legacy badge too", async () => {
    resolveBadgeTo(
      savedRow(null, {
        foreign_scan: true,
        safety_rating: "safe",
        site_grade: "A",
      }),
      CRITICAL,
    );

    const body = await (await callGet("a".repeat(64))).text();

    expect(body).toContain("F - Nov 29, 2026");
    expect(body).toContain(BRAND.severity.critical);
  });

  it("draws the legacy badge when the stored options do not parse", async () => {
    resolveBadgeTo({
      ...savedRow({ v: 9 }),
      safety_rating: "safe",
      site_grade: "A",
    });

    expect(await (await callGet("a".repeat(64))).text()).toBe(golden("safe"));
  });
});
