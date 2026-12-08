/**
 * Route-level tests for the per-check admin override on
 * /api/internal/admin/engine-feedback/checks: PUT sets one, DELETE clears it,
 * GET reports the ones in force.
 *
 * An override hides a check, or shows it as info, for every user of the
 * instance, so the claims worth pinning are the ones that keep it safe: only
 * the engine-feedback role may set one, the input is validated (a registered
 * check, a reason, 1 to 90 days, never permanent), and every set and clear
 * leaves exactly one audit row. Auth mocking mirrors ./route.test.ts.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

const mockLogAction = vi.fn();
vi.mock("@/lib/auth/authorization", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/auth/authorization")>();
  return {
    ...actual,
    logAction: (...args: unknown[]) => mockLogAction(...args),
  };
});

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "127.0.0.1"),
}));

vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: async (key: string) =>
    key === "ENGINE_FEEDBACK_MIN_SAMPLE_SIZE" ? 5 : 20,
}));

const REGISTERED = "cors-wildcard";
vi.mock("@/lib/scanner/registry", () => ({
  getCheckDef: (id: string) =>
    id === REGISTERED
      ? { title: "CORS Wildcard", category: "headers", severity: "medium" }
      : undefined,
}));

const mockAggregate = vi.fn();
vi.mock("@/lib/scanner/check-accuracy", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/scanner/check-accuracy")>();
  return { ...actual, aggregateCheckAccuracy: () => mockAggregate() };
});

const mockInvalidate = vi.fn();
vi.mock("@/lib/scanner/check-overrides", () => ({
  invalidateCheckOverridesCache: () => mockInvalidate(),
}));

const { GET, PUT, DELETE } =
  await import("@/app/api/internal/admin/engine-feedback/checks/route");

function withRole(role: string, userId = 7, impersonatedBy?: number) {
  mockGetSession.mockResolvedValue({ userId, impersonatedBy });
  mockQuery.mockResolvedValueOnce({
    rows: [{ id: userId, role, totp_enabled: true }],
  });
}

function put(body: unknown) {
  return PUT(
    new Request("http://localhost/api/internal/admin/engine-feedback/checks", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

function del(body: unknown) {
  return DELETE(
    new Request("http://localhost/api/internal/admin/engine-feedback/checks", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

const valid = {
  checkId: REGISTERED,
  action: "suppress",
  reason: "Fires on every CDN-fronted site.",
  expiresInDays: 30,
};

/** Statements sent to the pool after the role lookup. */
function writes() {
  return mockQuery.mock.calls
    .slice(1)
    .filter(([sql]) =>
      /INSERT INTO check_overrides|DELETE FROM check_overrides/.test(
        String(sql),
      ),
    );
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockLogAction.mockReset();
  mockInvalidate.mockReset();
  mockAggregate.mockReset();
});

describe("PUT /engine-feedback/checks (set an override)", () => {
  it("refuses a moderator and writes nothing", async () => {
    withRole("moderator");
    const res = await put(valid);
    expect(res.status).toBe(403);
    expect(writes()).toHaveLength(0);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("refuses ops staff, who can triage feedback but not hide a check for everyone", async () => {
    withRole("ops");
    const res = await put(valid);
    expect(res.status).toBe(403);
    expect(writes()).toHaveLength(0);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("refuses a request with no session", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await put(valid);
    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("refuses an impersonation session", async () => {
    withRole("admin", 7, 99);
    const res = await put(valid);
    expect(res.status).toBe(403);
    expect(writes()).toHaveLength(0);
  });

  it.each([
    ["an unknown check id", { ...valid, checkId: "no-such-check" }],
    ["a missing check id", { ...valid, checkId: undefined }],
    ["an unknown action", { ...valid, action: "delete" }],
    ["an empty reason", { ...valid, reason: "   " }],
    ["a reason over 500 characters", { ...valid, reason: "x".repeat(501) }],
    ["91 days", { ...valid, expiresInDays: 91 }],
    ["0 days", { ...valid, expiresInDays: 0 }],
    ["a fractional number of days", { ...valid, expiresInDays: 1.5 }],
    ["days as a string", { ...valid, expiresInDays: "30" }],
    ["no expiry at all", { ...valid, expiresInDays: undefined }],
  ])("answers 400 for %s", async (_label, body) => {
    withRole("admin");
    const res = await put(body);
    expect(res.status).toBe(400);
    expect(writes()).toHaveLength(0);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("accepts the 90 day limit", async () => {
    withRole("admin");
    mockQuery.mockResolvedValueOnce({
      rows: [{ expires_at: new Date("2027-03-08T00:00:00Z") }],
    });
    const res = await put({ ...valid, expiresInDays: 90 });
    expect(res.status).toBe(200);
  });

  it("stores the override with an expiry computed by the database and writes one audit row", async () => {
    withRole("admin", 12);
    mockQuery.mockResolvedValueOnce({
      rows: [{ expires_at: new Date("2027-01-07T00:00:00Z") }],
    });

    const res = await put({ ...valid, action: "info" });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      success: true,
      checkId: REGISTERED,
      action: "info",
      expiresAt: "2027-01-07T00:00:00.000Z",
    });
    const [[sql, params]] = writes();
    expect(sql).toContain("make_interval(days => $4::int)");
    expect(params).toEqual([
      REGISTERED,
      "info",
      "Fires on every CDN-fronted site.",
      30,
      12,
    ]);
    expect(mockInvalidate).toHaveBeenCalledTimes(1);

    expect(mockLogAction).toHaveBeenCalledTimes(1);
    const [adminId, target, action, details, ip] = mockLogAction.mock.calls[0];
    expect(adminId).toBe(12);
    expect(target).toBeNull();
    expect(action).toBe("engine_feedback.override_set");
    expect(details).toContain(REGISTERED);
    expect(details).toContain("info");
    expect(details).toContain("2027-01-07");
    expect(details).toContain("Fires on every CDN-fronted site.");
    expect(ip).toBe("127.0.0.1");
  });

  it("still reports the override when the audit write fails", async () => {
    withRole("admin");
    mockQuery.mockResolvedValueOnce({
      rows: [{ expires_at: new Date("2027-01-07T00:00:00Z") }],
    });
    mockLogAction.mockRejectedValueOnce(new Error("audit table missing"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await put(valid);
      expect(res.status).toBe(200);
    } finally {
      spy.mockRestore();
    }
  });

  it("answers 500 and writes no audit row when the insert fails", async () => {
    withRole("admin");
    mockQuery.mockRejectedValueOnce(new Error("db exploded"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await put(valid);
      expect(res.status).toBe(500);
    } finally {
      spy.mockRestore();
    }
    expect(mockLogAction).not.toHaveBeenCalled();
    expect(mockInvalidate).not.toHaveBeenCalled();
  });
});

describe("DELETE /engine-feedback/checks (clear an override)", () => {
  it("refuses a moderator", async () => {
    withRole("moderator");
    const res = await del({ checkId: REGISTERED });
    expect(res.status).toBe(403);
    expect(writes()).toHaveLength(0);
  });

  it("refuses ops staff and clears nothing", async () => {
    withRole("ops");
    const res = await del({ checkId: REGISTERED });
    expect(res.status).toBe(403);
    expect(writes()).toHaveLength(0);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("answers 400 without a check id", async () => {
    withRole("admin");
    const res = await del({});
    expect(res.status).toBe(400);
  });

  it("answers 404 and writes no audit row when the check has no override", async () => {
    withRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const res = await del({ checkId: REGISTERED });
    expect(res.status).toBe(404);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("deletes the row and writes one audit row naming what was cleared", async () => {
    withRole("admin", 12);
    mockQuery.mockResolvedValueOnce({
      rows: [{ action: "suppress" }],
      rowCount: 1,
    });

    const res = await del({ checkId: REGISTERED });

    expect(res.status).toBe(200);
    const [[sql, params]] = writes();
    expect(sql).toContain("WHERE check_id = $1");
    expect(params).toEqual([REGISTERED]);
    expect(mockInvalidate).toHaveBeenCalledTimes(1);

    expect(mockLogAction).toHaveBeenCalledTimes(1);
    const [adminId, target, action, details] = mockLogAction.mock.calls[0];
    expect(adminId).toBe(12);
    expect(target).toBeNull();
    expect(action).toBe("engine_feedback.override_cleared");
    expect(details).toContain(REGISTERED);
    expect(details).toContain("suppress");
  });
});

describe("GET /engine-feedback/checks (overrides in force)", () => {
  it("puts the active override on its row, and lists a check that has an override but no feedback", async () => {
    withRole("admin");
    mockAggregate.mockResolvedValue(
      new Map([
        [
          REGISTERED,
          {
            confirmed: 1,
            falsePositive: 0,
            notApplicable: 0,
            total: 1,
            users: 1,
            humanUsers: 1,
            humanRows: 1,
            aiRows: 0,
            aiHosts: 0,
            aiFpHosts: 0,
            falsePositiveRate: 0,
            retired: false,
          },
        ],
      ]),
    );
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          check_id: REGISTERED,
          action: "info",
          reason: "Noisy on CDNs",
          expires_at: new Date("2027-01-07T00:00:00Z"),
          set_by: "Ada",
        },
        {
          check_id: "quiet-check",
          action: "suppress",
          reason: "Retired upstream",
          expires_at: new Date("2027-01-08T00:00:00Z"),
          set_by: null,
        },
      ],
    });

    const res = await GET();
    const json = await res.json();

    expect(res.status).toBe(200);
    const cors = json.checks.find(
      (c: { checkId: string }) => c.checkId === REGISTERED,
    );
    expect(cors.override).toEqual({
      action: "info",
      reason: "Noisy on CDNs",
      expiresAt: "2027-01-07T00:00:00.000Z",
      setBy: "Ada",
    });
    const quiet = json.checks.find(
      (c: { checkId: string }) => c.checkId === "quiet-check",
    );
    expect(quiet.total).toBe(0);
    expect(quiet.override.action).toBe("suppress");
    expect(quiet.override.setBy).toBeNull();
    // Only unexpired rows are asked for.
    expect(String(mockQuery.mock.calls[1][0])).toContain("expires_at > now()");
  });

  it("tells the panel whether the caller may change an override", async () => {
    mockAggregate.mockResolvedValue(new Map());
    withRole("ops");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    expect((await (await GET()).json()).canOverride).toBe(false);

    withRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    expect((await (await GET()).json()).canOverride).toBe(true);
  });

  it("still answers with the accuracy table when the override read fails", async () => {
    withRole("admin");
    mockAggregate.mockResolvedValue(
      new Map([
        [
          REGISTERED,
          {
            confirmed: 1,
            falsePositive: 0,
            notApplicable: 0,
            total: 1,
            users: 1,
            humanUsers: 1,
            humanRows: 1,
            aiRows: 0,
            aiHosts: 0,
            aiFpHosts: 0,
            falsePositiveRate: 0,
            retired: false,
          },
        ],
      ]),
    );
    mockQuery.mockRejectedValueOnce(
      new Error('relation "check_overrides" does not exist'),
    );
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await GET();
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.checks).toHaveLength(1);
      expect(json.checks[0].override).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it("gives a check with no override a null override", async () => {
    withRole("admin");
    mockAggregate.mockResolvedValue(
      new Map([
        [
          REGISTERED,
          {
            confirmed: 1,
            falsePositive: 0,
            notApplicable: 0,
            total: 1,
            users: 1,
            humanUsers: 1,
            humanRows: 1,
            aiRows: 0,
            aiHosts: 0,
            aiFpHosts: 0,
            falsePositiveRate: 0,
            retired: false,
          },
        ],
      ]),
    );
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const json = await (await GET()).json();
    expect(json.checks[0].override).toBeNull();
  });
});
