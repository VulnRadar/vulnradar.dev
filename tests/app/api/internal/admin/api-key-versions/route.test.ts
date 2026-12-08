/**
 * Admin > API Versions: the key list by last API version and client, and the
 * v3 sunset notice, which goes out only on an admin's click.
 *
 * The pool is faked by the SQL it is asked, so these pin the route's
 * decisions (who may call it, when a send is refused, what is audited, one
 * message per owner). What the audience queries select is proven against a
 * real database in tests/integration/v3-sunset-audience.test.ts.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";

const mockQuery = vi.fn();
const mockClientQuery = vi.fn();
const mockRelease = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (...args: unknown[]) => mockQuery(...args),
    connect: async () => ({
      query: (...args: unknown[]) => mockClientQuery(...args),
      release: (...args: unknown[]) => mockRelease(...args),
    }),
  },
}));

const mockRequirePermission = vi.fn();
const mockLogAction = vi.fn();
vi.mock("@/lib/auth/authorization", () => ({
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
  logAction: (...args: unknown[]) => mockLogAction(...args),
}));

const mockList = vi.fn();
vi.mock("@/lib/api/api-keys", () => ({
  listApiKeysByVersionUsage: (...args: unknown[]) => mockList(...args),
}));

let emailConfigured = true;
vi.mock("@/lib/email/email", () => ({
  isEmailConfigured: () => emailConfigured,
}));

const mockSend = vi.fn();
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: (...args: unknown[]) => mockSend(...args),
}));

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: async () => "203.0.113.9",
}));

let sunset = "";
vi.mock("@/lib/config/config-values", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/config/config-values")>();
  return {
    ...actual,
    get CONFIG_API_V3_SUNSET() {
      return sunset;
    },
  };
});

const { GET, POST } =
  await import("@/app/api/internal/admin/api-key-versions/route");
const { STAFF_PERMISSIONS } = await import("@/lib/auth/permissions-client");

const URL_BASE = "https://vulnradar.test/api/internal/admin/api-key-versions";

interface Db {
  audit: { details: string; created_at: Date }[];
  counts: { recent: number; v3: number };
  audience: Record<string, unknown>[];
}
let db: Db;

beforeEach(() => {
  vi.clearAllMocks();
  emailConfigured = true;
  sunset = "2027-06-01T00:00:00Z";
  db = { audit: [], counts: { recent: 0, v3: 0 }, audience: [] };
  mockRequirePermission.mockResolvedValue({ id: 7, userId: 7, role: "admin" });
  mockList.mockResolvedValue([]);
  mockSend.mockResolvedValue(true);
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM admin_audit_log")) return { rows: db.audit };
    if (sql.includes("COUNT(DISTINCT")) return { rows: [db.counts] };
    if (sql.includes("AS user_id")) return { rows: db.audience };
    throw new Error(`unexpected query: ${sql}`);
  });
  mockClientQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("pg_try_advisory_lock"))
      return { rows: [{ locked: true }] };
    if (sql.includes("pg_advisory_unlock")) return { rows: [] };
    throw new Error(`unexpected query: ${sql}`);
  });
});

function post(body: unknown) {
  return POST(
    new Request(URL_BASE, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

const keyRow = (n: number) => ({
  keyId: n,
  keyPrefix: `vr_${n}`,
  keyName: `key ${n}`,
  userId: 1,
  ownerEmail: "a@example.test",
  lastUsedApiVersion: "v3",
  lastUsedClient: null,
  lastUsedAt: null,
});

describe("GET /api/internal/admin/api-key-versions", () => {
  it("is admin only, on the grant the nav gates the tab on", async () => {
    mockRequirePermission.mockResolvedValue(null);
    const res = await GET(new Request(URL_BASE));
    expect(res.status).toBe(403);
    expect(mockRequirePermission).toHaveBeenCalledWith(
      STAFF_PERMISSIONS.TRIGGER_MAINTENANCE,
    );
    expect(mockList).not.toHaveBeenCalled();
  });

  it("lists a page of keys and says whether there is another", async () => {
    mockList.mockResolvedValue(Array.from({ length: 51 }, (_, i) => keyRow(i)));
    const res = await GET(new Request(`${URL_BASE}?only=v3&page=2`));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(mockList).toHaveBeenCalledWith({
      only: "v3",
      limit: 51,
      offset: 50,
    });
    expect(body.keys).toHaveLength(50);
    expect(body.hasMore).toBe(true);
    expect(body.page).toBe(2);
  });

  it("pages by the limit it was asked for, so no row is skipped", async () => {
    mockList.mockResolvedValue(Array.from({ length: 11 }, (_, i) => keyRow(i)));
    const body = await (
      await GET(new Request(`${URL_BASE}?limit=10&page=2`))
    ).json();
    expect(mockList).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 11, offset: 10 }),
    );
    expect(body.keys).toHaveLength(10);
    expect(body.hasMore).toBe(true);
  });

  it("ignores an `only` it does not know", async () => {
    await GET(new Request(`${URL_BASE}?only=everything`));
    expect(mockList).toHaveBeenCalledWith(
      expect.objectContaining({ only: undefined }),
    );
  });

  it("gives each stage its audience size and when it last went out", async () => {
    db.counts = { recent: 5, v3: 2 };
    db.audit = [
      { details: "stage t0, 5 key owners", created_at: new Date("2027-01-02") },
      { details: "stage t0, 4 key owners", created_at: new Date("2026-12-01") },
    ];
    const body = await (await GET(new Request(URL_BASE))).json();
    const byId = Object.fromEntries(
      body.stages.map((s: { id: string }) => [s.id, s]),
    );
    expect(byId.t0).toMatchObject({ owners: 5, audience: "recent" });
    expect(byId.t0.lastSentAt).toBe(new Date("2027-01-02").toISOString());
    expect(byId["t+2m"]).toMatchObject({
      owners: 2,
      audience: "v3",
      lastSentAt: null,
    });
    expect(body.sunset).toBe(sunset);
  });

  it("reports no sunset while the release has not set one", async () => {
    sunset = "";
    const body = await (await GET(new Request(URL_BASE))).json();
    expect(body.sunset).toBeNull();
  });
});

describe("POST /api/internal/admin/api-key-versions", () => {
  const owner = (userId: number, name: string) => ({
    user_id: userId,
    email: `u${userId}@example.test`,
    name,
    key_prefix: `vr_${name}`,
    last_used_api_version: "v3",
    last_used_client: null,
  });

  it("is admin only", async () => {
    mockRequirePermission.mockResolvedValue(null);
    const res = await post({ stage: "t0" });
    expect(res.status).toBe(403);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("refuses a stage it does not know", async () => {
    const res = await post({ stage: "t+6m" });
    expect(res.status).toBe(400);
  });

  it("refuses to send before the sunset date exists, since the notice names it", async () => {
    sunset = "";
    const res = await post({ stage: "t0" });
    expect(res.status).toBe(409);
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("refuses when the deployment cannot send mail", async () => {
    emailConfigured = false;
    const res = await post({ stage: "t0" });
    expect(res.status).toBe(409);
  });

  it("refuses a stage that went out in the last week", async () => {
    db.audit = [
      { details: "stage t+2m, 3 key owners", created_at: new Date() },
    ];
    db.audience = [owner(1, "a")];
    const res = await post({ stage: "t+2m" });
    expect(res.status).toBe(409);
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("refuses while another admin's send of the same stage holds the lock", async () => {
    mockClientQuery.mockResolvedValueOnce({ rows: [{ locked: false }] });
    db.audience = [owner(1, "a")];
    const res = await post({ stage: "t0" });
    expect(res.status).toBe(409);
    expect(mockLogAction).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledWith(false);
  });

  it("audits inside the lock and lets go of it afterwards", async () => {
    db.audience = [owner(1, "a")];
    const res = await post({ stage: "t0" });
    expect(res.status).toBe(200);
    const order = mockClientQuery.mock.calls.map(([sql]) => String(sql));
    expect(order[0]).toContain("pg_try_advisory_lock");
    expect(order[1]).toContain("pg_advisory_unlock");
    expect(mockLogAction.mock.invocationCallOrder[0]).toBeLessThan(
      mockClientQuery.mock.invocationCallOrder[1],
    );
    expect(mockRelease).toHaveBeenCalledWith(false);
  });

  it("still sends a different stage the same week", async () => {
    db.audit = [{ details: "stage t0, 3 key owners", created_at: new Date() }];
    db.audience = [owner(1, "a")];
    const res = await post({ stage: "t+2m" });
    expect(res.status).toBe(200);
  });

  it("refuses an empty audience rather than auditing a send to nobody", async () => {
    const res = await post({ stage: "t-30d" });
    expect(res.status).toBe(422);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("audits the send and mails each owner once, naming all their keys", async () => {
    db.audience = [owner(1, "a"), owner(1, "b"), owner(2, "c")];
    const res = await post({ stage: "t+4m" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ queued: 2 });

    const audienceCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("AS user_id"),
    );
    expect(audienceCall?.[1]?.[0]).toBe("v3");

    expect(mockLogAction).toHaveBeenCalledWith(
      7,
      null,
      "api_v3_sunset_notice_sent",
      "stage t+4m, 2 key owners",
      "203.0.113.9",
    );

    await vi.waitFor(() => expect(mockSend).toHaveBeenCalledTimes(2));
    const first = mockSend.mock.calls[0][0];
    expect(first).toMatchObject({
      userId: 1,
      userEmail: "u1@example.test",
      type: "api_keys",
    });
    expect(first.emailContent.html).toContain("vr_a");
    expect(first.emailContent.html).toContain("vr_b");
    expect(first.emailContent.template).toBe("v3-sunset-notice-t+4m");
  });

  it("sends release day to the recent-use audience", async () => {
    db.audience = [owner(1, "a")];
    await post({ stage: "t0" });
    const audienceCall = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("AS user_id"),
    );
    expect(audienceCall?.[1]).toEqual(["recent", 90]);
  });

  it("keeps going when one owner's message fails", async () => {
    db.audience = [owner(1, "a"), owner(2, "b")];
    mockSend.mockRejectedValueOnce(new Error("smtp down"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await post({ stage: "t0" });
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(mockSend).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(logged).toHaveBeenCalled());
    logged.mockRestore();
  });
});
