import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { createHash } from "node:crypto";

/**
 * GET /api/v3/shared/[token]/screenshot: the screenshot behind a share link
 * or a site badge, for a visitor with no session at all.
 *
 * The token is the whole credential, so the route has to look it up by hash
 * the way /shared/[token] does, honour expiry and revocation in the SQL, and
 * fall back to host_badges only after the per-scan link misses. The pool is
 * faked; readScanScreenshot runs for real over it.
 */

// An empty answer until each test installs its own, for the concurrency
// queue's startup reconciliation, which queries while the route module loads.
const mockQuery = vi.fn(async (..._args: unknown[]) => ({
  rows: [] as unknown[],
}));
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const { GET } =
  await import("@/app/api/internal/shared/[token]/screenshot/route");

const TOKEN = "c".repeat(64);
const TOKEN_HASH = createHash("sha256").update(TOKEN).digest("hex");
const IMAGE = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

/** What each lookup answers: the share link, the badge, the screenshot. */
let shareRow: { id: number; limited?: boolean } | null;
let badgeRow: { id: number } | null;
let screenshot: { image_data: Buffer; content_type: string | null } | null;

function callGet(token: string) {
  return GET(new NextRequest("http://localhost/api/v3/shared/x/screenshot"), {
    params: Promise.resolve({ token }),
  });
}

function queriesMatching(pattern: RegExp) {
  return mockQuery.mock.calls.filter(([sql]) => pattern.test(String(sql)));
}

beforeEach(() => {
  mockQuery.mockReset();
  shareRow = null;
  badgeRow = null;
  screenshot = { image_data: IMAGE, content_type: "image/jpeg" };
  mockQuery.mockImplementation(async (...args: unknown[]) => {
    const sql = String(args[0]);
    if (/FROM host_badges/.test(sql))
      return { rows: badgeRow ? [{ limited: false, ...badgeRow }] : [] };
    if (/FROM scan_history/.test(sql))
      return { rows: shareRow ? [{ limited: false, ...shareRow }] : [] };
    if (/FROM scan_screenshots/.test(sql)) {
      return { rows: screenshot ? [screenshot] : [] };
    }
    throw new Error(`unexpected query: ${sql}`);
  });
});

describe("GET /api/v3/shared/[token]/screenshot, the token", () => {
  it.each([
    ["empty", ""],
    ["short", "abc"],
    ["one under 64", "c".repeat(63)],
    ["one over 64", "c".repeat(65)],
  ])("400s a %s token before touching the database", async (_label, token) => {
    const res = await callGet(token);
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("looks the link up by the SHA-256 of the token, never the token itself", async () => {
    shareRow = { id: 41 };
    await callGet(TOKEN);
    const [, params] = queriesMatching(/share_token_hash/)[0];
    expect(params).toEqual([TOKEN_HASH]);
    for (const [, args] of mockQuery.mock.calls) {
      expect(args ?? []).not.toContain(TOKEN);
    }
  });

  it("puts expiry in the share-link SQL, so an expired link misses like a revoked one", async () => {
    await callGet(TOKEN);
    const [sql] = queriesMatching(/share_token_hash/)[0];
    expect(String(sql)).toMatch(
      /share_expires_at IS NULL OR sh\.share_expires_at > NOW\(\)/,
    );
  });

  it("only follows a badge that has not been revoked, to a completed scan", async () => {
    await callGet(TOKEN);
    const [sql, params] = queriesMatching(/FROM host_badges/)[0];
    expect(String(sql)).toMatch(/hb\.revoked_at IS NULL/);
    expect(String(sql)).toMatch(/sh\.status = 'completed'/);
    expect(params).toEqual([TOKEN_HASH]);
  });

  // sec-authz-1: the same rule as the report the screenshot sits in. A later
  // private or logged-in scan of the badge's URL is not what the badge
  // publishes, so its screenshot is never what the badge token serves.
  it("follows a badge only to a public scan that did not run behind a login", async () => {
    await callGet(TOKEN);
    const [sql] = queriesMatching(/FROM host_badges/)[0];
    expect(String(sql)).toContain(
      "sh.is_public = true AND sh.authenticated IS NOT TRUE",
    );
    expect(String(sql)).toContain(
      "(sh.user_id = hb.user_id OR (hb.scope = 'global' AND sh.target_type_source IS DISTINCT FROM 'user'",
    );
  });

  it("only resolves a share link to a completed scan", async () => {
    await callGet(TOKEN);
    const [sql] = queriesMatching(/share_token_hash/)[0];
    expect(String(sql)).toMatch(/sh\.status = 'completed'/);
  });

  it("404s a token that matches neither a link nor a badge, without reading an image", async () => {
    const res = await callGet(TOKEN);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
    expect(queriesMatching(/FROM scan_screenshots/)).toHaveLength(0);
  });
});

describe("GET /api/v3/shared/[token]/screenshot, a match", () => {
  it("serves a share link's screenshot, without asking host_badges", async () => {
    shareRow = { id: 41 };
    const res = await callGet(TOKEN);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(IMAGE);
    expect(queriesMatching(/FROM host_badges/)).toHaveLength(0);
    expect(queriesMatching(/FROM scan_screenshots/)[0][1]).toEqual([41]);
  });

  it("has no picture on a report that is cut down for strangers", async () => {
    shareRow = { id: 41, limited: true };
    expect((await callGet("d".repeat(64))).status).toBe(404);
  });

  it("falls back to a badge token and serves the scan it resolves to", async () => {
    badgeRow = { id: 52 };
    const res = await callGet(TOKEN);
    expect(res.status).toBe(200);
    expect(queriesMatching(/FROM scan_screenshots/)[0][1]).toEqual([52]);
  });

  it("404s a matching link whose scan has no screenshot", async () => {
    shareRow = { id: 41 };
    screenshot = null;
    const res = await callGet(TOKEN);
    expect(res.status).toBe(404);
  });

  it("sends the image sandboxed, with nosniff and a private cache", async () => {
    shareRow = { id: 41 };
    const res = await callGet(TOKEN);
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
    expect(res.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; sandbox",
    );
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Cache-Control")).toMatch(/^private\b/);
  });

  it("labels an image stored without a type as JPEG, not as whatever it sniffs to", async () => {
    shareRow = { id: 41 };
    screenshot = { image_data: IMAGE, content_type: null };
    const res = await callGet(TOKEN);
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
  });
});
