/**
 * GET/PATCH /api/internal/account/ui-state: the tour and getting-started
 * state kept on the account (lib/account/ui-state.ts). What the SQL does
 * against a real database is in tests/integration/ui-state.test.ts.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

const { GET, PATCH } =
  await import("@/app/api/internal/account/ui-state/route");

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 9 });
});

function patch(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/internal/account/ui-state", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("GET /api/internal/account/ui-state", () => {
  it("answers 401 without a session", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("returns the stored state with its defaults filled in", async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ ui_state: { tours: { dashboard: "done" } } }],
    });
    const res = await GET();
    expect(res.status).toBe(200);
    expect((await res.json()).uiState).toEqual({
      tours: { dashboard: "done" },
      tourHints: {},
      checklistDismissed: false,
    });
    expect(mockQuery.mock.calls[0][1]).toEqual([9]);
  });
});

describe("PATCH /api/internal/account/ui-state", () => {
  it("answers 401 without a session", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await PATCH(patch({ checklistDismissed: true }));
    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("is refused while impersonating", async () => {
    mockGetSession.mockResolvedValue({ userId: 9, impersonatedBy: 1 });
    const res = await PATCH(patch({ checklistDismissed: true }));
    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown key", { theme: "dark" }],
    ["a bad tour id", { tour: "../admin", state: "done" }],
    ["a state outside the enum", { tour: "dashboard", state: "started" }],
    ["two changes at once", { tourHint: "history", checklistDismissed: true }],
  ])("answers 400 on %s and writes nothing", async (_name, body) => {
    const res = await PATCH(patch(body));
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("answers 400 on a body that is not a JSON object", async () => {
    for (const body of ["[]", "null", "{not json"]) {
      const res = await PATCH(patch(body));
      expect(res.status, body).toBe(400);
    }
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("writes one path with jsonb_set, never the whole object, and checks the limits in the same statement", async () => {
    const stored = { tours: { dashboard: "done" } };
    mockQuery.mockResolvedValueOnce({ rows: [{ ui_state: stored }] });

    const res = await PATCH(patch({ tour: "dashboard", state: "done" }));

    expect(res.status).toBe(200);
    expect((await res.json()).uiState.tours).toEqual({ dashboard: "done" });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/UPDATE users SET ui_state = jsonb_set\(/);
    expect(sql).toContain("ARRAY['tours', $2::text]");
    expect(sql).toMatch(/WHERE id = \$1/);
    expect(sql).toContain("jsonb_object_keys");
    expect(sql).toContain("octet_length");
    expect(params).toEqual([9, "dashboard", "done"]);
  });

  it("marks a hint seen and sets the checklist flag on their own paths", async () => {
    mockQuery.mockResolvedValue({ rows: [{ ui_state: {} }] });

    await PATCH(patch({ tourHint: "history" }));
    await PATCH(patch({ checklistDismissed: true }));

    expect(mockQuery.mock.calls[0][0]).toContain(
      "ARRAY['tourHints', $2::text]",
    );
    expect(mockQuery.mock.calls[0][1]).toEqual([9, "history"]);
    expect(mockQuery.mock.calls[1][0]).toContain(
      "jsonb_build_object('checklistDismissed', $2::boolean)",
    );
    expect(mockQuery.mock.calls[1][1]).toEqual([9, true]);
  });

  it("answers 400 when the change would take the state past its limits", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await PATCH(patch({ tour: "one-more", state: "dismissed" }));
    expect(res.status).toBe(400);
  });
});
