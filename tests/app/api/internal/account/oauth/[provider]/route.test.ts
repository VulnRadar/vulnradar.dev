/**
 * Route-level tests for GET/DELETE /api/v3/account/oauth/[provider] --
 * GitHub account-linking status + disconnect (Connections tab). Google was
 * removed as a sign-in provider in 4.0 and answers like any unknown one.
 * Mirrors tests/app/api/v3/account/discord/route.test.ts's mocking shape:
 * the pg pool and getSession are mocked directly, session-gating and
 * lock-out logic run for real.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockQuery = vi.fn();
// The recipient's saved language, mocked at the lookup so it neither
// consumes a queued query nor hides which language reached the builder.
const mockResolveLocale = vi.hoisted(() => vi.fn(async (_r: unknown) => "en"));
vi.mock("@/lib/i18n/recipient-locale", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/i18n/recipient-locale")>()),
  resolveRecipientLocale: mockResolveLocale,
}));

vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

const { GET, DELETE } =
  await import("@/app/api/internal/account/oauth/[provider]/route");

function ctx(provider: string) {
  return { params: Promise.resolve({ provider }) };
}

const req = new Request("http://localhost/api/v3/account/oauth/github");

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 3 });
});

describe("GET /api/v3/account/oauth/[provider]", () => {
  it("returns 404 for an unknown provider", async () => {
    const res = await GET(req, ctx("facebook"));
    expect(res.status).toBe(404);
  });

  it("answers google with the same 404 as any unknown provider", async () => {
    const google = await GET(req, ctx("google"));
    const unknown = await GET(req, ctx("facebook"));
    expect(google.status).toBe(404);
    expect(await google.json()).toEqual(await unknown.json());
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("returns 404 for discord (it has its own dedicated endpoint)", async () => {
    const res = await GET(req, ctx("discord"));
    expect(res.status).toBe(404);
  });

  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET(req, ctx("github"));
    expect(res.status).toBe(401);
  });

  it("reports not connected when the column is null", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: null, email: null, name: null, avatar_url: null }],
    });
    const res = await GET(req, ctx("github"));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json).toEqual({ connected: false });
  });

  it("returns the linked identity when connected", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "gh-1",
          email: "ada@example.com",
          name: "Ada Lovelace",
          avatar_url: "https://avatars.githubusercontent.com/u/1",
        },
      ],
    });
    const res = await GET(req, ctx("github"));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json).toEqual({
      connected: true,
      id: "gh-1",
      email: "ada@example.com",
      name: "Ada Lovelace",
      avatarUrl: "https://avatars.githubusercontent.com/u/1",
    });
    expect(mockQuery.mock.calls[0][0]).toContain("github_id");
  });

  it("returns 500 on a database error", async () => {
    mockQuery.mockRejectedValueOnce(new Error("db down"));
    const res = await GET(req, ctx("github"));
    expect(res.status).toBe(500);
  });
});

describe("DELETE /api/v3/account/oauth/[provider]", () => {
  it("returns 404 for an unknown provider", async () => {
    const res = await DELETE(req, ctx("facebook"));
    expect(res.status).toBe(404);
  });

  it("answers google with the same 404 as any unknown provider", async () => {
    const google = await DELETE(req, ctx("google"));
    const unknown = await DELETE(req, ctx("facebook"));
    expect(google.status).toBe(404);
    expect(await google.json()).toEqual(await unknown.json());
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await DELETE(req, ctx("github"));
    expect(res.status).toBe(401);
  });

  it("is refused during an impersonation", async () => {
    mockGetSession.mockResolvedValue({ userId: 3, impersonatedBy: 1 });
    const res = await DELETE(req, ctx("github"));
    expect(res.status).toBe(403);
    expect((await res.json()).impersonationBlocked).toBe(true);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("returns 404 when the account has no row at all", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await DELETE(req, ctx("github"));
    expect(res.status).toBe(404);
  });

  it("returns 404 when this provider isn't currently connected", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ github_id: null, discord_id: null, has_password: true }],
    });
    const res = await DELETE(req, ctx("github"));
    expect(res.status).toBe(404);
  });

  it("refuses to disconnect the user's only sign-in method", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ github_id: "gh-1", discord_id: null, has_password: false }],
    });
    const res = await DELETE(req, ctx("github"));
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toContain("only way to sign in");
    // Only the lookup query ran -- no UPDATE.
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("allows disconnecting when the account also has a password, and clears every github_* column", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ github_id: "gh-1", discord_id: null, has_password: true }],
    });
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 1 }] }); // UPDATE
    const res = await DELETE(req, ctx("github"));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(mockQuery).toHaveBeenCalledTimes(2);
    const update = String(mockQuery.mock.calls[1][0]);
    expect(update).toContain("github_id = NULL");
    // The @handle column is cleared alongside the rest so a later reconnect
    // starts fresh and the admin panel never shows a stale handle.
    expect(update).toContain("github_login = NULL");
    // The race guard counts only the ways in that still exist.
    expect(update).toContain(
      "AND (password_hash IS NOT NULL OR discord_id IS NOT NULL)",
    );
    expect(update).not.toContain("google_id");
  });

  it("allows disconnecting GitHub when Discord is also connected", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ github_id: "gh-1", discord_id: "disc-1", has_password: false }],
    });
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 1 }] });
    const res = await DELETE(req, ctx("github"));
    expect(res.status).toBe(200);
  });

  it("refuses when the guarded UPDATE matches nothing (a concurrent disconnect won)", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ github_id: "gh-1", discord_id: "disc-1", has_password: false }],
    });
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });
    const res = await DELETE(req, ctx("github"));
    expect(res.status).toBe(400);
  });

  it("returns 500 on a database error", async () => {
    mockQuery.mockRejectedValueOnce(new Error("db down"));
    const res = await DELETE(req, ctx("github"));
    expect(res.status).toBe(500);
  });
});
