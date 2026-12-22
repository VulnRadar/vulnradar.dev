/**
 * /shared/<token>.md publishes a shared scan to anyone holding the link, so it
 * must refuse exactly what the share page refuses and print no more than the
 * page shows. Both come from loadSharedScan, the loader the page's own data
 * route calls: these tests pin that the twin goes through it, answers every
 * miss with the same detail-free 404, and keeps noindex.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { invalidateSettingsCache } from "@/lib/config/runtime-config";
import { LIVE_SHARE_LINK_SQL } from "@/lib/shared/publishable-scan-sql";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const { GET } = await import("@/app/md/shared/[token]/route");

const TOKEN = "d".repeat(64);

function call(token: string) {
  return GET(new NextRequest(`http://localhost/shared/${token}.md`), {
    params: Promise.resolve({ token }),
  });
}

/** Answers by what each query asks for, so the order of the parallel reads does not matter. */
function database(scanRow: Record<string, unknown> | null) {
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("share_token_hash")) {
      return { rows: scanRow ? [scanRow] : [] };
    }
    return { rows: [] };
  });
}

const SCAN = {
  id: 99,
  public_id: "9".repeat(32),
  url: "https://example.com",
  scanned_at: "2026-01-15T00:00:00.000Z",
  duration: 1200,
  summary: { critical: 0, high: 1, medium: 0, low: 0, info: 0, total: 1 },
  findings: [
    {
      id: "csp-missing",
      severity: "high",
      title: "No Content-Security-Policy",
      category: "headers",
      description: "The page sends no CSP.",
      evidence: "content-security-policy: (absent)",
      riskImpact: "Injected script runs.",
      explanation: "",
      fixSteps: ["Send a CSP header."],
      // Fields a share must never print, whatever a stored finding carries.
      poc: "POC-MARKER curl -d payload",
      proofOfConcept: "POC-MARKER exploit",
      remediation: { status: "accepted", note: "TRIAGE-MARKER" },
      suppressed: true,
    },
  ],
  findings_count: 1,
  response_headers: {},
  notes: "NOTES-MARKER private note",
  user_id: 42,
  authenticated: false,
  result_meta: { dangerScore: 6 },
  scanned_by: "Alice",
  scanned_by_avatar: null,
  scanned_by_role: "user",
};

beforeEach(() => {
  mockQuery.mockReset();
  invalidateSettingsCache();
});

describe("GET /shared/<token>.md", () => {
  it("renders a live share as Markdown, noindex and uncached", async () => {
    database(SCAN);
    const res = await call(TOKEN);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(
      "text/markdown; charset=utf-8",
    );
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const text = await res.text();
    expect(text).toContain("# Security report for https://example.com");
    expect(text).toContain("No Content-Security-Policy");
    expect(text).toContain("1. Send a CSP header.");
    expect(text).toContain("Risk score: 6/10");
  });

  it("looks the token up through the share page's own live-link rule", async () => {
    database(SCAN);
    await call(TOKEN);
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain(LIVE_SHARE_LINK_SQL);
  });

  it("prints no proof of concept, no triage and no notes", async () => {
    database(SCAN);
    const text = await (await call(TOKEN)).text();
    expect(text).not.toContain("POC-MARKER");
    expect(text).not.toContain("TRIAGE-MARKER");
    expect(text).not.toContain("NOTES-MARKER");
    expect(text).not.toMatch(/proof of concept/i);
    expect(text).not.toContain("Status:");
  });

  // Revoked, expired, private (no link) and never-issued tokens all fail the
  // same WHERE clause, which the fake database answers with no rows.
  it.each(["revoked", "expired", "private", "unknown"])(
    "404s a %s link with nothing in the body",
    async () => {
      database(null);
      const res = await call(TOKEN);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("Not found\n");
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    },
  );

  it("404s a malformed token without asking the database", async () => {
    database(SCAN);
    for (const token of ["", "short", "a".repeat(63), "a".repeat(65)]) {
      const res = await call(token);
      expect(res.status, token).toBe(404);
    }
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
