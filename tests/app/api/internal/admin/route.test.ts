/**
 * Route-level tests for GET/PATCH /api/v3/admin (the user list/management
 * surface, the biggest and most security-sensitive admin route). This is
 * the highest-priority suite in this task: it exists primarily to prove the
 * staff role hierarchy (user < support < moderator < admin) is enforced
 * for real, not to chase branch coverage of every one of the ~30 PATCH
 * actions.
 *
 * requireStaff() (lib/auth/authorization.ts) runs for real — only
 * getSession and the database are mocked — so the actual role-hierarchy
 * check is exercised, not assumed. logAction is spied via importOriginal so
 * the rest of lib/auth/authorization.ts (verifyOwnership, etc.) stays real.
 * verifyPassword (real scrypt) also runs for real for the GATED_ACTIONS
 * re-auth flow, per this repo's rule against mocking below the network/DB
 * boundary — see tests/lib/auth/password-hash.test.ts.
 */
import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  beforeAll,
  vi,
} from "vitest";
import { NextRequest } from "next/server";
import { createHash, createHmac } from "node:crypto";
import { loginLockKey } from "@/lib/auth/login-lock";

const mockQuery = vi.fn();
const mockClientQuery = vi.fn();
const mockClientRelease = vi.fn();
const mockConnect = vi.fn(async () => ({
  query: mockClientQuery,
  release: mockClientRelease,
}));
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (...args: unknown[]) => mockQuery(...args),
    connect: () => mockConnect(),
  },
}));

const mockSendEmailVerification = vi.fn();
vi.mock("@/lib/auth/email-verification", () => ({
  sendEmailVerification: (...args: unknown[]) =>
    mockSendEmailVerification(...args),
}));

const mockGetSession = vi.fn();
// hashPassword is only reached by the reset-password route, which the reset
// link round trip below drives; the admin route itself hashes through
// @/lib/auth/auth. What it returns is never asserted, so it skips scrypt.
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
  hashPassword: async () => "scrypt-stub",
}));

// The reset route matches a presented token against every digest
// authTokenHashCandidates returns, and that list still carries the pre-HMAC
// sha256 one for links minted before the switch. dropLegacy narrows it to
// the keyed digest alone, which is what the lookup becomes once
// legacyHashAuthToken is retired.
const tokenHashMode = vi.hoisted(() => ({ dropLegacy: false }));
vi.mock("@/lib/auth/token-hash", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/token-hash")>();
  return {
    ...actual,
    authTokenHashCandidates: (token: string) =>
      tokenHashMode.dropLegacy
        ? [actual.hashAuthToken(token)]
        : actual.authTokenHashCandidates(token),
  };
});

const mockSendNotificationEmail =
  vi.fn<(...args: unknown[]) => Promise<void>>();
vi.mock("@/lib/notifications/notifications", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/notifications/notifications")>();
  return {
    ...actual,
    sendNotificationEmail: (...args: unknown[]) =>
      mockSendNotificationEmail(...args),
  };
});

// The usage read goes through the real quota helpers, which would take their
// own turns at the queued pool results below. Its own suite is
// tests/lib/admin/user-usage.test.ts; here it is only an input.
const mockGetUserUsage = vi.fn();
vi.mock("@/lib/admin/user-usage", () => ({
  getUserUsage: (...args: unknown[]) => mockGetUserUsage(...args),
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

// A wrong re-auth password queues a security.reauth_failed row, and the
// writer's flush a second later would take a queued pool answer meant for a
// later test.
vi.mock("@/lib/audit/record", () => ({
  emitAuditEvent: vi.fn(),
  recordAuditEvent: vi.fn(async () => {}),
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

// Mocked at the resolver boundary (same pattern as
// tests/app/api/v3/admin/features/route.test.ts) rather than reverse
// engineering system_settings row shapes through the pool mock: add_note
// and edit_note read MAX_DESCRIPTION_LENGTH through this resolver.
const mockGetSetting = vi.fn();
// The APP_URL row an admin can save from the settings page. Served as a
// foreign domain so a link that read it would show it.
const mockGetStoredSetting = vi.fn(async (key: string) =>
  key === "APP_URL" ? "https://evil.example" : undefined,
);
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: (...args: unknown[]) => mockGetSetting(...args),
  getStoredSetting: (key: string) => mockGetStoredSetting(key),
}));

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "127.0.0.1"),
  getUserAgent: vi.fn(async () => "vitest"),
  rateLimitIpKey: (ip: string) => ip,
}));

// The "impersonate" action (lib/auth/impersonation.ts) reads/writes the
// session cookie directly via next/headers -- every other action in this
// suite never touches cookies at all, so this is otherwise unused.
const cookieState = new Map<string, string>();
const cookieStore = {
  get: vi.fn((name: string) => {
    const value = cookieState.get(name);
    return value === undefined ? undefined : { name, value };
  }),
  set: vi.fn((name: string, value: string) => {
    cookieState.set(name, value);
  }),
  delete: vi.fn((name: string) => {
    cookieState.delete(name);
  }),
};
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStore),
}));

const mockGetStripe = vi.fn();
vi.mock("@/lib/billing/stripe", () => ({
  getStripe: () => mockGetStripe(),
}));

const mockSendEmail = vi.fn();
// Each builder hands back the language it was given, as the real ones do.
vi.mock("@/lib/email/email", () => ({
  isEmailConfigured: () => true,
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
  adminNotificationEmail: vi.fn((locale: string, ..._rest: unknown[]) => ({
    subject: "s",
    text: "t",
    html: "<p>h</p>",
    locale,
  })),
  adminAccountChangeEmail: vi.fn((locale: string, ..._rest: unknown[]) => ({
    subject: "s",
    text: "t",
    html: "<p>h</p>",
    locale,
  })),
  adminAccountNoticeEmail: vi.fn((locale: string, ..._rest: unknown[]) => ({
    subject: "notice",
    text: "t",
    html: "<p>h</p>",
    locale,
  })),
  passwordResetEmail: vi.fn((locale: string, ..._rest: unknown[]) => ({
    subject: "s",
    text: "t",
    html: "<p>h</p>",
    locale,
  })),
  passwordChangedEmail: vi.fn((locale: string, ..._rest: unknown[]) => ({
    subject: "s",
    text: "t",
    html: "<p>h</p>",
    locale,
  })),
  twoFactorRecoveryCodeEmail: vi.fn((locale: string, code: string) => ({
    subject: "s",
    text: `code ${code}`,
    html: "<p>h</p>",
    locale,
  })),
}));

// The bell row itself is one INSERT, proved by its own suite
// (tests/lib/admin/account-change-notice.test.ts). Here only which actions
// leave one, and with what, is in question, and a real call would take a
// queued pool answer meant for the action.
const mockNotice = vi.fn();
vi.mock("@/lib/admin/account-change-notice", () => ({
  noticeAccountChange: (...args: unknown[]) => mockNotice(...args),
}));

// Asked before the notice and the mail; its own suite is
// tests/lib/discord/roles.test.ts.
const mockOffersRole = vi.fn(async (_userId: number, _badge: string) => false);
vi.mock("@/lib/discord/roles", () => ({
  offersDiscordRole: (userId: number, badge: string) =>
    mockOffersRole(userId, badge),
}));

// Mocked at this module boundary (not the filesystem below it): the
// real fs behavior of deleteAvatarFilesIfLocal has its own dedicated
// suite (tests/lib/uploads/avatar-storage.test.ts). This suite only
// needs to prove each admin action that replaces/removes a user's
// avatar_url calls it, not re-prove the file I/O itself.
const mockDeleteAvatarFilesIfLocal = vi.fn();
vi.mock("@/lib/uploads/avatar-storage", () => ({
  deleteAvatarFilesIfLocal: (...args: unknown[]) =>
    mockDeleteAvatarFilesIfLocal(...args),
}));

// Mocked at this module boundary, same reasoning as deleteAvatarFilesIfLocal
// above: its own DB behavior (grant/revoke the real staff plan floor) has
// its own dedicated suite (tests/lib/billing/staff-plan.test.ts). This
// suite only needs to prove each role-changing action (set_role,
// make_admin, remove_admin) calls it with the right before/after roles.
const mockSyncPlanForRoleChange = vi.fn();
const mockSyncPreStaffPlan = vi.fn();
vi.mock("@/lib/billing/staff-plan", () => ({
  syncPlanForRoleChange: (...args: unknown[]) =>
    mockSyncPlanForRoleChange(...args),
  syncPreStaffPlanForManualPlanChange: (...args: unknown[]) =>
    mockSyncPreStaffPlan(...args),
}));

// Which accounts the guarded UPDATE refuses is Postgres's answer, proved for
// every subscription status in tests/integration/admin-plan-edit.test.ts.
const mockWriteAdminPlan = vi.fn();
vi.mock("@/lib/admin/plan-edit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin/plan-edit")>()),
  writeAdminPlan: (...args: unknown[]) => mockWriteAdminPlan(...args),
}));

const mockRevokeGithub = vi.fn();
vi.mock("@/lib/github/github-connections", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/github/github-connections")>()),
  revokeStoredGithubToken: (...args: unknown[]) => mockRevokeGithub(...args),
}));

const mockRevokeDiscord = vi.fn();
vi.mock("@/lib/discord/revoke", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/discord/revoke")>()),
  revokeStoredDiscordTokens: (...args: unknown[]) => mockRevokeDiscord(...args),
}));

// Mocked at the module boundary: which rows the two statements touch is
// Postgres's answer and is proved in tests/integration/account-schedules.test.ts.
// Here only the wiring is in question.
const mockSuspendSchedules = vi.fn();
const mockResumeSchedules = vi.fn();
vi.mock("@/lib/admin/account-schedules", () => ({
  suspendAccountSchedules: (...args: unknown[]) =>
    mockSuspendSchedules(...args),
  resumeAccountSchedules: (...args: unknown[]) => mockResumeSchedules(...args),
}));

// The refund is one statement against rate_limits, proved against a real
// table in tests/integration/rate-limit-refund.test.ts. Mocked so it does not
// take a turn at the queued pool results below.
const mockRefundRateLimitAttempt = vi.fn();
vi.mock("@/lib/rate-limiting/refund-attempt", () => ({
  refundRateLimitAttempt: (...args: unknown[]) =>
    mockRefundRateLimitAttempt(...args),
}));

// The team guard has its own suite and its race is proved against Postgres
// (tests/integration/account-deletion-team-owner.test.ts). Mocked so it does
// not take a turn at the queued pool and client results below.
const mockFindBlockingTeams = vi.fn();
vi.mock("@/lib/auth/team-ownership-guard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/team-ownership-guard")>()),
  findBlockingTeams: (...args: unknown[]) => mockFindBlockingTeams(...args),
}));

const routeModule = await import("@/app/api/internal/admin/route");
const { _resetAuditStatsCacheForTests } = await import("@/lib/audit/query");
const { GET, PATCH } = routeModule;
const { POST: resetPasswordPOST } =
  await import("@/app/api/internal/auth/reset-password/route");
const { hashPassword } = await import("@/lib/auth/password-hash");
const { AUTH_SESSION_COOKIE_NAME } = await import("@/lib/config/constants");
const { encryptApiKey } = await import("@/lib/auth/crypto");
const { generateTOTP } = await import("@/lib/auth/totp");

const ADMIN_PASSWORD = "correct-admin-password-42!";
let adminHash: string;

beforeAll(async () => {
  adminHash = await hashPassword(ADMIN_PASSWORD);
}, 20000);

function stripeForDelete(cancel: ReturnType<typeof vi.fn>) {
  mockGetStripe.mockReturnValue({
    subscriptions: {
      list: vi.fn().mockResolvedValue({ data: [] }),
      retrieve: vi.fn().mockResolvedValue({ id: "sub_1", status: "active" }),
      cancel,
    },
  });
}

/** requireStaff's own role lookup — must be queued first, before any other query. */
function queueRole(role: string | null) {
  mockQuery.mockResolvedValueOnce({ rows: role ? [{ role }] : [] });
}

/** The PATCH target-user lookup (email/totp/role/plan/name/unsubscribe_token). */
function queueTarget(target: Record<string, unknown>) {
  mockQuery.mockResolvedValueOnce({ rows: [target] });
}

/** The GATED_ACTIONS re-auth lookup of the ACTING admin's own password hash. */
function queueAdminPassword(hash: string | null) {
  mockQuery.mockResolvedValueOnce({
    rows: hash ? [{ password_hash: hash }] : [],
  });
}

/**
 * The second-factor lookup lib/auth/staff-step-up.ts makes for the ACTING
 * admin after the password check, on impersonate. `totp` on means an
 * authenticator account whose current code is totpNow().
 */
const TOTP_SEED = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const savedEncryptionKey = process.env.API_KEY_ENCRYPTION_KEY;
function queueSecondFactor(totp: boolean) {
  // The seed is stored encrypted, so the key has to be there to read it.
  process.env.API_KEY_ENCRYPTION_KEY = "d".repeat(64);
  mockQuery.mockResolvedValueOnce({
    rows: [
      {
        password_hash: adminHash,
        totp_enabled: totp,
        totp_secret: totp ? encryptApiKey(TOTP_SEED) : null,
        two_factor_method: totp ? "app" : null,
      },
    ],
  });
}
function totpNow(): string {
  return generateTOTP(TOTP_SEED);
}
afterEach(() => {
  if (savedEncryptionKey === undefined)
    delete process.env.API_KEY_ENCRYPTION_KEY;
  else process.env.API_KEY_ENCRYPTION_KEY = savedEncryptionKey;
});

/**
 * The user-detail request is one statement (lib/admin/user-detail.ts): the
 * account row with the permitted lookups as json columns. `extra` is those
 * columns.
 */
function queueBundle(extra: Record<string, unknown> = {}) {
  mockQuery.mockResolvedValueOnce({
    rows: [{ id: 9, email: "u@example.com", ...extra }],
  });
}

function session(userId = 2) {
  mockGetSession.mockResolvedValue({
    userId,
    email: "caller@example.com",
    name: "Caller",
    tosAcceptedAt: null,
    role: "unused-overwritten-by-requireStaff",
  });
}

beforeEach(() => {
  cookieState.clear();
  mockFindBlockingTeams.mockReset();
  mockFindBlockingTeams.mockResolvedValue([]);
  // The audit tiles are cached per process; each test queues its own.
  _resetAuditStatsCacheForTests();
  mockGetUserUsage.mockReset();
  mockGetUserUsage.mockResolvedValue({
    scans: { used: 3, limit: 25 },
    ai: {
      used: 1200,
      limit: 50000,
      windowEndsAt: "2026-10-01T05:00:00.000Z",
      usingOwnKey: false,
    },
    githubReview: {
      used: 0,
      limit: 100000,
      windowEndsAt: "2026-10-01T05:00:00.000Z",
    },
  });
  mockQuery.mockReset();
  mockGetStripe.mockReset();
  mockGetStripe.mockReturnValue(null);
  mockConnect.mockReset();
  mockClientQuery.mockReset();
  mockClientRelease.mockReset();
  mockConnect.mockImplementation(async () => ({
    query: mockClientQuery,
    release: mockClientRelease,
  }));
  mockClientQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  mockGetSession.mockReset();
  mockLogAction.mockReset();
  mockCheckRateLimit.mockReset();
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 9,
    retryAfterSeconds: 0,
  });
  mockGetSetting.mockReset();
  mockGetSetting.mockResolvedValue(1000);
  mockSendEmail.mockReset();
  mockSendEmail.mockResolvedValue(undefined);
  mockDeleteAvatarFilesIfLocal.mockReset();
  mockDeleteAvatarFilesIfLocal.mockResolvedValue(undefined);
  mockSyncPlanForRoleChange.mockReset();
  mockSyncPlanForRoleChange.mockResolvedValue(undefined);
  mockSyncPreStaffPlan.mockReset();
  mockSyncPreStaffPlan.mockResolvedValue(undefined);
  mockWriteAdminPlan.mockReset();
  mockWriteAdminPlan.mockResolvedValue(true);
  mockSuspendSchedules.mockReset();
  mockSuspendSchedules.mockResolvedValue(0);
  mockResumeSchedules.mockReset();
  mockResumeSchedules.mockResolvedValue(0);
  mockRefundRateLimitAttempt.mockReset();
  mockRefundRateLimitAttempt.mockResolvedValue(undefined);
  mockNotice.mockReset();
  mockNotice.mockResolvedValue(undefined);

  // Generic default for any query this suite doesn't specifically assert
  // on (e.g. getAdminName/getUserName lookups fired inside action handlers).
  mockQuery.mockResolvedValue({
    rows: [{ name: "Someone", email: "someone@example.com" }],
    rowCount: 0,
  });
  session(2);
});

function getRequest(url = "http://localhost/api/v3/admin"): NextRequest {
  return new NextRequest(url);
}

function patchRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v3/admin", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("module shape", () => {
  it("only exports GET and PATCH — a delete/disable-shaped action cannot be reached via any other HTTP method", () => {
    const mod = routeModule as unknown as Record<string, unknown>;
    expect(mod.DELETE).toBeUndefined();
    expect(mod.POST).toBeUndefined();
    expect(mod.PUT).toBeUndefined();
  });
});

describe("GET /api/v3/admin", () => {
  it("rejects an unauthenticated caller", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET(getRequest());
    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a plain user (not staff)", async () => {
    queueRole("user");
    const res = await GET(getRequest());
    expect(res.status).toBe(403);
  });

  it("returns the user list view for a support-tier caller", async () => {
    queueRole("support");
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1 }] }); // users
    mockQuery.mockResolvedValueOnce({ rows: [{ count: "1" }] }); // total
    const res = await GET(getRequest());
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.callerRole).toBe("support");
    expect(json.users).toHaveLength(1);
  });

  // The counters rode on every list request, so each pause in the search box,
  // each page change and each sort toggle recomputed ten COUNT subqueries
  // (three over scan_history) and discarded the answer.
  describe("the stats are their own request", () => {
    it("section=stats returns the counters and nothing else", async () => {
      queueRole("support");
      mockQuery.mockResolvedValueOnce({ rows: [{ total_users: 5 }] });
      mockQuery.mockResolvedValueOnce({ rows: [{ new_accounts_30d: 2 }] });
      const res = await GET(
        getRequest("http://localhost/api/v3/admin?section=stats"),
      );
      const json = await res.json();
      expect(res.status).toBe(200);
      expect(json).toEqual({
        stats: { total_users: 5, activation: { new_accounts_30d: 2 } },
      });
      // The role lookup, the counters and the activation counts: no list, no
      // count.
      expect(mockQuery).toHaveBeenCalledTimes(3);
      expect(String(mockQuery.mock.calls[1][0])).toContain("total_users");
      expect(String(mockQuery.mock.calls[2][0])).toContain("new_accounts_30d");
    });

    it("section=stats is readable by a role without VIEW_USERS (ops), which the panel's first request depends on", async () => {
      queueRole("ops");
      mockQuery.mockResolvedValueOnce({ rows: [{ total_users: 5 }] });
      mockQuery.mockResolvedValueOnce({ rows: [{}] });
      const res = await GET(
        getRequest("http://localhost/api/v3/admin?section=stats"),
      );
      expect(res.status).toBe(200);
    });

    it("section=stats still refuses someone who is not staff", async () => {
      queueRole("user");
      const res = await GET(
        getRequest("http://localhost/api/v3/admin?section=stats"),
      );
      expect(res.status).toBe(403);
      // The role lookup and the 2FA-lockout check; never the counters.
      expect(
        mockQuery.mock.calls.some((c) => String(c[0]).includes("total_users")),
      ).toBe(false);
    });

    it("section=stats writes no audit row", async () => {
      queueRole("admin");
      mockQuery.mockResolvedValueOnce({ rows: [{ total_users: 1 }] });
      mockQuery.mockResolvedValueOnce({ rows: [{}] });
      await GET(getRequest("http://localhost/api/v3/admin?section=stats"));
      expect(mockLogAction).not.toHaveBeenCalled();
    });

    it.each([
      ["a page change", "page=2&limit=10"],
      ["a search", "search=ada"],
      ["a sort", "sort=joined&dir=asc"],
      ["a filter", "status=disabled"],
    ])("%s runs no counter query", async (_name, query) => {
      queueRole("admin");
      mockQuery.mockResolvedValueOnce({ rows: [] }); // users
      mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] }); // count
      const res = await GET(
        getRequest(`http://localhost/api/v3/admin?${query}`),
      );
      const json = await res.json();
      expect(res.status).toBe(200);
      expect(json).not.toHaveProperty("stats");
      const sqlCalls = mockQuery.mock.calls.map((c) => String(c[0]));
      expect(sqlCalls.some((sql) => sql.includes("AS total_users"))).toBe(
        false,
      );
      expect(sqlCalls.some((sql) => sql.includes("total_users"))).toBe(false);
      // Role lookup, the page and its count: three, not thirteen.
      expect(mockQuery).toHaveBeenCalledTimes(3);
    });
  });

  // This asserted a 400 for `?page=abc`, which was this route's own behaviour
  // and nothing else's: the other six paginated routes fall back to page 1.
  // Both now go through parsePagination, so a nonsense page is a first page
  // everywhere rather than an error on one route and a default on six.
  it("falls back to the first page for a non-numeric page", async () => {
    queueRole("support");
    mockQuery.mockResolvedValue({ rows: [{ count: "0" }] });
    const res = await GET(getRequest("http://localhost/api/v3/admin?page=abc"));
    expect(res.status).toBe(200);
  });

  // The bug the old isNaN guard could not see. Number("1e21") is finite, so
  // it cleared the guard, survived Math.max and multiplied into an offset
  // past the range Postgres accepts for a bigint - a 500 from a query string.
  it("does not send an out-of-range offset for an absurd page", async () => {
    queueRole("support");
    mockQuery.mockResolvedValue({ rows: [{ count: "0" }] });
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?page=1e21&limit=100"),
    );
    expect(res.status).toBe(200);

    const offsets = mockQuery.mock.calls
      .flatMap((call) => (Array.isArray(call[1]) ? call[1] : []))
      .filter((v): v is number => typeof v === "number");
    for (const value of offsets) {
      expect(Number.isSafeInteger(value)).toBe(true);
    }
  });

  it("section=user-detail requires a userId", async () => {
    queueRole("support");
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail"),
    );
    expect(res.status).toBe(400);
  });

  it("section=user-detail returns 404 for an unknown user", async () => {
    queueRole("support");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // no such user
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    expect(res.status).toBe(404);
  });

  // The request used to run eleven queries in one Promise.all against a pool
  // of ten that serves every other request too. The lookups are json
  // sub-selects of the one account row now.
  it("section=user-detail reads the whole record in one statement", async () => {
    queueRole("admin");
    queueBundle();
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    expect(res.status).toBe(200);
    // requireStaff's role lookup, then the one record statement. The usage
    // read is a separate module, mocked above; it is the other connection.
    expect(mockQuery).toHaveBeenCalledTimes(2);
    const recordSql = String(mockQuery.mock.calls[1][0]);
    for (const column of [
      "recent_scans",
      "schedules",
      "api_keys",
      "webhooks",
      "active_sessions",
      "badges",
      "notes",
      "discord_connection",
      "github_repo_connection",
      "credits",
    ]) {
      expect(recordSql, column).toContain(`AS ${column}`);
    }
    expect(mockQuery.mock.calls[1][1]).toEqual([9]);
  });

  it("section=user-detail returns the full detail bundle", async () => {
    queueRole("support");
    queueBundle();
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.user.id).toBe(9);
    expect(json).toHaveProperty("recentScans");
    expect(json).toHaveProperty("apiKeys");
    expect(json).toHaveProperty("badges");
    expect(json).toHaveProperty("notes");
    // Support cannot read other tenants' teams, so it gets no team names.
    expect(json.blockingTeams).toBeNull();
    expect(mockFindBlockingTeams).not.toHaveBeenCalled();
  });

  it("section=user-detail lists the teams that would refuse the deletion, for a role that can see teams", async () => {
    queueRole("admin");
    queueBundle();
    const teams = [{ id: 4, name: "Kettle Labs", memberCount: 4 }];
    mockFindBlockingTeams.mockResolvedValue(teams);
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    expect(res.status).toBe(200);
    expect((await res.json()).blockingTeams).toEqual(teams);
    expect(mockFindBlockingTeams).toHaveBeenCalledWith(expect.anything(), 9);
  });

  it("section=audit requires moderator+ (support is read-only up to a point, but not audit)", async () => {
    queueRole("support");
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?section=audit"),
    );
    expect(res.status).toBe(403);
  });

  it("section=audit succeeds for a moderator", async () => {
    queueRole("moderator");
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 1, action: "disable_user" }],
    }); // auditRes
    mockQuery.mockResolvedValueOnce({ rows: [{ count: "1" }] }); // totalRes
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          last_24h: 2,
          needs_attention_7d: 1,
          staff_actions_7d: 6,
          system_events_7d: 3,
          last_7d: 9,
          active_admins_7d: 3,
          user_actions_7d: 5,
        },
      ],
    }); // statsRes
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?section=audit"),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.logs).toHaveLength(1);
    expect(json.total).toBe(1);
    expect(json.totalCapped).toBe(false);
    // Counted over the whole log, not over the page: these tiles used to be
    // computed from the ten rows on screen.
    expect(json.stats).toEqual({
      last24h: 2,
      needsAttention7d: 1,
      staffActions7d: 6,
      systemEvents7d: 3,
      last7d: 9,
      activeAdmins7d: 3,
      userActions7d: 5,
    });
  });

  it("section=audit answers 400 past the read depth, before any audit query", async () => {
    queueRole("admin");
    const res = await GET(
      getRequest(
        "http://localhost/api/v3/admin?section=audit&page=101&limit=100",
      ),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("Narrow the filters");
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  describe("section=audit filters", () => {
    function queueEmptyAuditPage() {
      mockQuery.mockResolvedValueOnce({ rows: [] });
      mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] });
      mockQuery.mockResolvedValueOnce({ rows: [{}] });
    }

    it("filters by target in SQL, so the answer is about the whole log", async () => {
      queueRole("security_analyst"); // holds VIEW_AUDIT_LOG
      queueEmptyAuditPage();
      const res = await GET(
        getRequest(
          "http://localhost/api/v3/admin?section=audit&targetUserId=9&limit=10",
        ),
      );
      expect(res.status).toBe(200);
      const pageCall = mockQuery.mock.calls.find((c) =>
        String(c[0]).includes("ORDER BY al.created_at DESC, al.id DESC"),
      );
      expect(pageCall).toBeDefined();
      const [sql, params] = pageCall as [string, unknown[]];
      expect(sql).toContain("WHERE al.target_user_id = $1");
      expect(sql).toContain("LIMIT $2 OFFSET $3");
      expect(params).toEqual([9, 10, 0]);
      // The count answers for the same filter, not the whole table.
      const countCall = mockQuery.mock.calls.find((c) =>
        String(c[0]).startsWith("SELECT COUNT(*)::int AS count"),
      );
      expect(String(countCall?.[0])).toContain("al.target_user_id = $1");
      // Capped: the count stops one past the deepest readable row.
      expect(String(countCall?.[0])).toContain("LIMIT $2");
      expect(countCall?.[1]).toEqual([9, 10001]);
    });

    it("escapes the search term and binds it", async () => {
      queueRole("admin");
      queueEmptyAuditPage();
      await GET(
        getRequest("http://localhost/api/v3/admin?section=audit&q=50%25_off"),
      );
      // $1 is the 30-day window a search with no range gets.
      const pageCall = mockQuery.mock.calls.find((c) =>
        String(c[0]).includes("ILIKE $2"),
      );
      expect(String(pageCall?.[0])).toContain("al.created_at >= $1");
      expect(pageCall?.[1]?.[1]).toBe("%50\\%\\_off%");
      expect(String(pageCall?.[0])).not.toContain("50%");
    });

    it("maps a category to its actions", async () => {
      queueRole("admin");
      queueEmptyAuditPage();
      await GET(
        getRequest(
          "http://localhost/api/v3/admin?section=audit&category=roles",
        ),
      );
      const pageCall = mockQuery.mock.calls.find((c) =>
        String(c[0]).includes("al.action = ANY($1::text[])"),
      );
      expect(pageCall?.[1]?.[0]).toEqual(expect.arrayContaining(["set_role"]));
    });

    it.each([
      "category=nope",
      "action=not_an_action",
      "adminId=abc",
      "targetUserId=-1",
      "from=yesterday",
    ])("rejects %s with a 400 instead of ignoring it", async (query) => {
      queueRole("admin");
      const res = await GET(
        getRequest(`http://localhost/api/v3/admin?section=audit&${query}`),
      );
      expect(res.status).toBe(400);
      // Only requireStaff's role lookup ran; no audit query was issued.
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    it("still refuses a role without VIEW_AUDIT_LOG, filters or not", async () => {
      queueRole("support");
      const res = await GET(
        getRequest(
          "http://localhost/api/v3/admin?section=audit&targetUserId=9",
        ),
      );
      expect(res.status).toBe(403);
    });
  });

  it("section=badges is available to support, but active-admins requires VIEW_AUDIT_LOG", async () => {
    queueRole("support");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const badgesRes = await GET(
      getRequest("http://localhost/api/v3/admin?section=badges"),
    );
    expect(badgesRes.status).toBe(200);

    // active-admins exposes staff IPs + action history, so it is gated like
    // the audit log -- support (no VIEW_AUDIT_LOG) is rejected.
    queueRole("support");
    const adminsRes = await GET(
      getRequest("http://localhost/api/v3/admin?section=active-admins"),
    );
    expect(adminsRes.status).toBe(403);
  });

  // The directory used to name four roles in its SQL, so an invited billing,
  // security_analyst, content_manager or ops account never appeared on the page
  // that invites them. The list is a bound parameter derived from the hierarchy.
  it("section=active-admins binds every staff role, specialists and super_admin included", async () => {
    queueRole("admin"); // admin holds VIEW_AUDIT_LOG
    mockQuery.mockResolvedValueOnce({ rows: [] });
    await GET(
      getRequest("http://localhost/api/v3/admin?section=active-admins"),
    );
    const directoryCall = mockQuery.mock.calls.find((c) =>
      String(c[0]).includes("FROM users u"),
    );
    expect(directoryCall).toBeDefined();
    const [sql, params] = directoryCall as [string, unknown[]];
    expect(sql).toContain("u.role = ANY($1::text[])");
    // Not a literal list: that is the bug.
    expect(sql).not.toContain("'moderator'");
    const roles = params[0] as string[];
    expect(roles).toEqual(
      expect.arrayContaining([
        "super_admin",
        "admin",
        "moderator",
        "support",
        "billing",
        "security_analyst",
        "content_manager",
        "ops",
      ]),
    );
    expect(roles).not.toContain("user");
    // Highest rank first, which is also the ORDER BY.
    expect(roles[0]).toBe("super_admin");
  });

  // A staff account also acts as a user (its own team, its own keys), and a
  // worker or Stripe row has no account at all: none of it is staff activity.
  it("section=active-admins counts staff rows only in every audit subquery", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    await GET(
      getRequest("http://localhost/api/v3/admin?section=active-admins"),
    );
    const sql = String(
      mockQuery.mock.calls.find((c) =>
        String(c[0]).includes("FROM users u"),
      )?.[0],
    );
    const subqueries = sql.match(/FROM admin_audit_log al WHERE [^)]*/g) ?? [];
    expect(subqueries).toHaveLength(5);
    for (const sub of subqueries) {
      expect(sub).toContain("al.actor_kind = 'staff'");
    }
  });

  it("the default user-list view writes no audit row — a mutating/audited action cannot be reached via GET", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [{ count: "0" }] });
    await GET(getRequest());
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  // Reads used to leave no trail at all, so a compromised or insider staff
  // account could page through every account's PII with nothing to
  // reconstruct afterwards. Only the full-record read is logged: the paged
  // list above deliberately is not, or the search box would write a row per
  // keystroke.
  it("section=user-detail writes a view_user_detail audit row naming the target", async () => {
    queueRole("support");
    queueBundle();
    await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    expect(mockLogAction).toHaveBeenCalledWith(
      expect.any(Number),
      9,
      "view_user_detail",
      expect.stringContaining("#9"),
      expect.anything(),
    );
  });

  // The specialist roles (ops/billing/security_analyst/content_manager) sit
  // at the same hierarchy tier as each other and pass requireStaff(), so
  // before VIEW_USERS was checked here an ops account could read any user's
  // email, billing identifiers and session IPs from one URL.
  it("section=user-detail rejects a role without VIEW_USERS (ops)", async () => {
    queueRole("ops");
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    expect(res.status).toBe(403);
  });

  // Session rows carry last-known IPs, so they ride on the narrower
  // VIEW_USER_SESSIONS grant. billing holds VIEW_USERS but not that one.
  it("section=user-detail omits activeSessions for a role without VIEW_USER_SESSIONS (billing)", async () => {
    queueRole("billing");
    queueBundle();
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.activeSessions).toEqual([]);
    const sqlCalls = mockQuery.mock.calls.map((c) => c[0] as string);
    expect(sqlCalls.some((sql) => sql.includes("ip_address"))).toBe(false);
  });

  // AUDIT-011#drift-18: VIEW_ALL_SCANS and VIEW_USER_API_KEYS existed but
  // gated nothing, so the scan history and the API-key list rode on VIEW_USERS
  // alone. Scan rows are the target's browsing history and key rows name live
  // credentials, so both are narrower than "may look at accounts".
  const SCAN_DETAIL_SELECT = "SELECT id, public_id, url, status";
  const API_KEY_DETAIL_SELECT = "SELECT id, key_prefix, name, daily_limit";

  it("section=user-detail omits recentScans and apiKeys for a role holding neither grant (billing)", async () => {
    queueRole("billing");
    queueBundle();
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.recentScans).toEqual([]);
    expect(json.apiKeys).toEqual([]);
    // Matched on each detail query's own SELECT list, not on the table name:
    // the main user row carries `(SELECT COUNT(*) FROM scan_history ...)` and
    // the same for api_keys as aggregate counters, so a bare "FROM x" test
    // would pass whether or not the row-level query ran.
    const sqlCalls = mockQuery.mock.calls.map((c) => c[0] as string);
    expect(sqlCalls.some((sql) => sql.includes(SCAN_DETAIL_SELECT))).toBe(
      false,
    );
    expect(sqlCalls.some((sql) => sql.includes(API_KEY_DETAIL_SELECT))).toBe(
      false,
    );
  });

  // support holds VIEW_ALL_SCANS but not VIEW_USER_API_KEYS, which pairs with
  // the admin-only REVOKE_USER_API_KEYS. The two gates are independent.
  it("section=user-detail returns recentScans but not apiKeys for support", async () => {
    queueRole("support");
    queueBundle({ recent_scans: [{ id: 1, url: "https://a.test" }] });
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.recentScans).toHaveLength(1);
    expect(json.apiKeys).toEqual([]);
    const sqlCalls = mockQuery.mock.calls.map((c) => c[0] as string);
    expect(sqlCalls.some((sql) => sql.includes(SCAN_DETAIL_SELECT))).toBe(true);
    expect(sqlCalls.some((sql) => sql.includes(API_KEY_DETAIL_SELECT))).toBe(
      false,
    );
  });

  it("section=user-detail returns both for an admin, who holds every grant", async () => {
    queueRole("admin");
    queueBundle({
      recent_scans: [{ id: 1, url: "https://a.test" }],
      api_keys: [{ id: 2, key_prefix: "vr_ab" }],
    });
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.recentScans).toHaveLength(1);
    expect(json.apiKeys).toHaveLength(1);
  });

  // Support resets limits, and used to do it blind: nothing showed whether the
  // account sat at 3% or 100% of the cap.
  it("section=user-detail includes what the user has spent against each allowance", async () => {
    queueRole("support");
    queueBundle();
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(mockGetUserUsage).toHaveBeenCalledWith(9);
    expect(json.usage.scans).toEqual({ used: 3, limit: 25 });
    expect(json.usage.ai.limit).toBe(50000);
  });

  it("section=user-detail still serves the record when the usage read fails, and logs it", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    mockGetUserUsage.mockRejectedValue(new Error("rate_limits unreadable"));
    queueRole("support");
    queueBundle();
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.user.id).toBe(9);
    expect(json.usage).toBeNull();
    expect(
      consoleError.mock.calls.some((call) =>
        call.some((arg) => arg instanceof Error),
      ),
    ).toBe(true);
    consoleError.mockRestore();
  });

  // The Delete All Scans confirmation says how many public host pages the
  // action takes down. That count is a fact about the user's scans, so it
  // rides on the same grant as the scan list and is not computed without it.
  it("section=user-detail counts public host reports only for a role that can see scans", async () => {
    queueRole("support");
    queueBundle({ public_host_report_count: 3 });
    const withScans = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    expect(withScans.status).toBe(200);
    const userSql = String(mockQuery.mock.calls[1][0]);
    expect(userSql).toContain("FROM host_reputation hr");

    mockQuery.mockReset();
    queueRole("billing");
    queueBundle();
    const withoutScans = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    expect(withoutScans.status).toBe(200);
    const sqlCalls = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(sqlCalls.some((sql) => sql.includes("host_reputation"))).toBe(false);
  });

  // Credits ride on GRANT_CREDITS, the same permission the grant_credits
  // PATCH action itself requires -- a role that cannot spend these dollars
  // cannot see the balance either.
  it("section=user-detail includes credits for a role with GRANT_CREDITS (billing)", async () => {
    queueRole("billing");
    queueBundle({
      credits: {
        ai_credit_balance: "1500",
        github_credit_balance: "2500",
        browserbase_credit_seconds_balance: "600",
      },
    });
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.credits).toEqual({
      aiCreditBalance: 1500,
      githubCreditBalance: 2500,
      browserbaseCreditSecondsBalance: 600,
    });
  });

  it("section=user-detail omits credits for a role without GRANT_CREDITS (support)", async () => {
    queueRole("support");
    queueBundle();
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.credits).toBeNull();
    const sqlCalls = mockQuery.mock.calls.map((c) => c[0] as string);
    expect(
      sqlCalls.some((sql) =>
        sql.includes("browserbase_credit_seconds_balance"),
      ),
    ).toBe(false);
  });

  // The billing card rides on VIEW_BILLING_OVERVIEW: a user's payments are the
  // per-account half of the Revenue page.
  it("section=user-detail includes the billing card for the billing role, not for support", async () => {
    queueRole("billing");
    queueBundle({
      billing: { amount_cents: 500, dunning: null, payments: [] },
    });
    const billing = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    expect((await billing.json()).billing).toMatchObject({
      amountCents: 500,
      dunning: null,
      payments: [],
    });

    mockQuery.mockClear();
    queueRole("support");
    queueBundle();
    const support = await GET(
      getRequest("http://localhost/api/v3/admin?section=user-detail&userId=9"),
    );
    expect((await support.json()).billing).toBeNull();
    const sqlCalls = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(sqlCalls.some((sql) => sql.includes("billing_events"))).toBe(false);
  });

  // The list took one optional WHERE, so "which accounts are disabled", "who
  // has no second factor" and "find user 1042" could not be answered. The
  // filters are a whitelist; whether they select the right rows is proven
  // against Postgres in tests/integration/users-list-filters.test.ts.
  describe("the user list's filters", () => {
    function queueEmptyList() {
      mockQuery.mockResolvedValueOnce({ rows: [] }); // page
      mockQuery.mockResolvedValueOnce({ rows: [{ count: 0 }] }); // count
    }

    it("applies status, plan, role and search in SQL, with limit and offset after them", async () => {
      queueRole("admin");
      queueEmptyList();
      const res = await GET(
        getRequest(
          "http://localhost/api/v3/admin?status=no2fa&plan=free&role=staff&search=42&limit=10",
        ),
      );
      expect(res.status).toBe(200);
      const listCall = mockQuery.mock.calls.find((c) =>
        String(c[0]).includes("gs.plan as gifted_plan"),
      );
      expect(listCall).toBeDefined();
      const [sql, params] = listCall as [string, unknown[]];
      expect(sql).toContain("u.totp_enabled IS NOT TRUE");
      expect(sql).toContain("u.plan = $1");
      expect(sql).toContain("u.role = ANY($2::text[])");
      expect(sql).toContain("u.id = $4");
      expect(sql).toContain("LIMIT $5 OFFSET $6");
      expect(params.slice(0, 1)).toEqual(["free"]);
      expect(params[2]).toBe("%42%");
      expect(params[3]).toBe(42);
      expect(params.slice(4)).toEqual([10, 0]);
      // The count answers for the same filter.
      const countCall = mockQuery.mock.calls.find((c) =>
        String(c[0]).includes("SELECT COUNT(*)::int AS count FROM users u"),
      );
      expect(String(countCall?.[0])).toContain("u.totp_enabled IS NOT TRUE");
      expect(countCall?.[1]).toHaveLength(4);
    });

    it.each([
      "status=banned",
      "plan=platinum",
      "role=root",
      "role=constructor",
    ])(
      "rejects %s with a 400 rather than returning an unfiltered list",
      async (query) => {
        queueRole("admin");
        const res = await GET(
          getRequest(`http://localhost/api/v3/admin?${query}`),
        );
        expect(res.status).toBe(400);
        // Only requireStaff's role lookup ran.
        expect(mockQuery).toHaveBeenCalledTimes(1);
      },
    );

    it("keeps the sort whitelist: an unknown column falls back to newest first", async () => {
      queueRole("admin");
      queueEmptyList();
      await GET(
        getRequest("http://localhost/api/v3/admin?sort=password_hash&dir=asc"),
      );
      const listCall = mockQuery.mock.calls.find((c) =>
        String(c[0]).includes("gs.plan as gifted_plan"),
      );
      expect(String(listCall?.[0])).toContain("ORDER BY u.created_at DESC");
      expect(String(listCall?.[0])).not.toContain("password_hash");
    });
  });

  // The default branch is fetched on mount by every staff member and the
  // client reads a 403 as "no admin access at all", so a role without
  // VIEW_USERS keeps the aggregate stats and gets an empty list instead.
  it("the default view returns no user rows, and no error, for a role without VIEW_USERS (ops)", async () => {
    queueRole("ops");
    const res = await GET(getRequest());
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.users).toEqual([]);
    expect(json.total).toBe(0);
    expect(json.callerRole).toBe("ops");
    // Only the role lookup ran: no list query for a role that may not list.
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });
});

describe("PATCH /api/v3/admin — authorization", () => {
  it("rejects an unauthenticated caller", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await PATCH(patchRequest({ action: "update_name", userId: 5 }));
    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a plain user (not staff at all)", async () => {
    queueRole("user");
    const res = await PATCH(patchRequest({ action: "update_name", userId: 5 }));
    expect(res.status).toBe(403);
  });

  it("rejects support on every mutating action — support is view-only", async () => {
    queueRole("support");
    const res = await PATCH(
      patchRequest({ action: "update_name", userId: 5, name: "x" }),
    );
    expect(res.status).toBe(403);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("allows a moderator to perform an action in its allow-list", async () => {
    queueRole("moderator");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "revoke_sessions",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(200);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "revoke_sessions",
      expect.any(String),
      "127.0.0.1",
    );
  }, 20000);

  it("rejects a moderator performing an action outside its allow-list (admin-only action)", async () => {
    queueRole("moderator");
    const res = await PATCH(patchRequest({ action: "make_admin", userId: 5 }));
    expect(res.status).toBe(403);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  /**
   * canPerformAction used to answer for a moderator out of a hand-maintained
   * `modActions` array instead of ROLE_PERMISSION_MAP, and that array had
   * drifted into naming 14 actions the map denies. The admin panel hid the
   * buttons (getAvailableActions filters by the same map), so the only way to
   * reach them was a direct PATCH -- and none of the case bodies carried a
   * second gate, so they all executed. Moderator now consults the map like
   * every other role.
   *
   * Each entry names the permission the map withholds, so a future grant is a
   * deliberate edit to this list rather than a silent re-widening.
   */
  it.each([
    ["create_badge", "CREATE_BADGE"],
    ["delete_badge", "DELETE_BADGE"],
    ["revoke_api_keys", "REVOKE_USER_API_KEYS"],
    ["revoke_api_key", "REVOKE_USER_API_KEYS"],
    ["delete_webhooks", "DELETE_USER_WEBHOOKS"],
    ["delete_schedules", "DELETE_USER_SCHEDULES"],
    ["clear_rate_limits", "MANAGE_RATE_LIMITS"],
    ["send_notification", "MANAGE_NOTIFICATIONS"],
    ["notify_account_changes", "MANAGE_NOTIFICATIONS"],
    ["gift_subscription", "GRANT_PREMIUM"],
    ["revoke_gift", "REVOKE_PREMIUM"],
    // Same permission as update_email, which was removed from the old list as
    // the moderator tier's account-takeover primitive (point a user's address
    // at one you control, then run forgot-password). Reaching it through
    // "verify" must not be a way back in.
    ["verify_email", "EDIT_USER_EMAIL"],
    ["unverify_email", "EDIT_USER_EMAIL"],
  ])(
    "refuses a moderator %s, which ROLE_PERMISSION_MAP denies (%s)",
    async (action) => {
      queueRole("moderator");
      const res = await PATCH(
        patchRequest({
          action,
          userId: 5,
          currentAdminPassword: ADMIN_PASSWORD,
        }),
      );
      const json = await res.json();
      expect(res.status).toBe(403);
      expect(json.error).toBe(
        "You don't have permission to perform this action.",
      );
      expect(mockLogAction).not.toHaveBeenCalled();
    },
  );

  // The two that WERE genuinely part of the job, and are now granted in the
  // map rather than through a parallel list. clear_avatar is content
  // moderation; add_note is how a moderator records why it disabled someone.
  // ADD_USER_NOTE is deliberately narrower than MANAGE_USER_NOTES so the
  // edit/delete-someone-else's-note case above still refuses.
  it.each(["clear_avatar", "add_note"])(
    "still allows a moderator %s, granted in the map rather than by a parallel list",
    async (action) => {
      queueRole("moderator");
      queueTarget({
        email: "t@example.com",
        role: "user",
        unsubscribe_token: null,
      });
      queueAdminPassword(adminHash);
      const res = await PATCH(
        patchRequest({
          action,
          userId: 5,
          note: "left a note",
          currentAdminPassword: ADMIN_PASSWORD,
        }),
      );
      const json = await res.json().catch(() => ({}));
      expect(json.error).not.toBe(
        "You don't have permission to perform this action.",
      );
    },
    20000,
  );

  // AUDIT-010 regression: DISABLE_USER/ENABLE_USER/MODERATE_CONTENT are
  // granted to STAFF_ROLES.MODERATOR in lib/auth/permissions-client.ts's
  // ROLE_PERMISSION_MAP, so the admin panel UI shows a moderator the
  // Disable/Enable/Toggle AI Ban buttons -- but "disable"/"enable"/
  // "toggle_ai_ban" were missing from this route's own modActions
  // allow-list, so clicking any of them 403'd. Locks in that these three
  // stay in sync with the client-side grant.
  it.each(["disable", "enable", "toggle_ai_ban"])(
    "does not reject %s as outside a moderator's allow-list, unlike an admin-only action",
    async (action) => {
      queueRole("moderator");
      queueTarget({
        email: "t@example.com",
        role: "user",
        unsubscribe_token: null,
      });
      queueAdminPassword(adminHash);
      const res = await PATCH(
        patchRequest({
          action,
          userId: 5,
          currentAdminPassword: ADMIN_PASSWORD,
        }),
      );
      // Not asserting a full 200: each case's own downstream queries
      // (getAdminName/getUserName/etc) aren't mocked here, and that's
      // covered by each action's own dedicated test elsewhere. This only
      // proves canPerformAction() itself no longer blocks these three.
      const json = await res.json().catch(() => ({}));
      expect(json.error).not.toBe(
        "You don't have permission to perform this action.",
      );
    },
    20000,
  );

  it("rejects a moderator acting on a peer or higher-privileged target, even for an allowed action", async () => {
    queueRole("moderator");
    queueTarget({
      email: "peer@example.com",
      role: "moderator",
      unsubscribe_token: null,
    });
    const res = await PATCH(
      patchRequest({ action: "revoke_sessions", userId: 5 }),
    );
    const json = await res.json();
    expect(res.status).toBe(403);
    expect(json.error).toMatch(/equal or higher roles/);
  });

  it("moderator cannot edit or delete an admin note, even one they authored themselves — canPerformAction blocks edit_note/delete_note before the switch's own ownership check ever runs (edit_note/delete_note are absent from modActions, unlike add_note)", async () => {
    queueRole("moderator");
    const res = await PATCH(
      patchRequest({ action: "edit_note", userId: 5, noteId: 1, note: "hi" }),
    );
    expect(res.status).toBe(403);
  });

  it("protects the owner account (user id 1) from any non-owner admin", async () => {
    queueRole("admin");
    const res = await PATCH(patchRequest({ action: "disable", userId: 1 }));
    const json = await res.json();
    expect(res.status).toBe(403);
    expect(json.error).toMatch(/protected/);
  });

  it("prevents an admin from disabling/deleting/resetting/re-roling their own account", async () => {
    queueRole("admin");
    const res = await PATCH(patchRequest({ action: "disable", userId: 2 }));
    expect(res.status).toBe(400);
  });

  it("requires userId and action", async () => {
    queueRole("admin");
    const res = await PATCH(patchRequest({ action: "disable" }));
    expect(res.status).toBe(400);
  });

  it("rejects a non-numeric userId", async () => {
    queueRole("admin");
    const res = await PATCH(
      patchRequest({ action: "disable", userId: "not-a-number" }),
    );
    expect(res.status).toBe(400);
  });

  it("returns 404 for a target user that does not exist", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // targetRes empty
    const res = await PATCH(
      patchRequest({ action: "revoke_sessions", userId: 999 }),
    );
    expect(res.status).toBe(404);
  });

  it("is rate limited before any mutation happens", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    mockCheckRateLimit.mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 90,
    });
    const res = await PATCH(
      patchRequest({ action: "revoke_sessions", userId: 5 }),
    );
    expect(res.status).toBe(429);
    expect(mockLogAction).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/v3/admin — GATED_ACTIONS re-auth (real scrypt)", () => {
  it("rejects a gated action with no currentAdminPassword supplied", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    // The gate now runs through lib/auth/reauth.ts's verifyReauthPassword,
    // which loads the acting admin's hash BEFORE inspecting what was
    // supplied (it has to: an account with no hash at all is the OAuth case
    // and skips the check). So the hash lookup is queued even on the
    // "nothing supplied" path.
    queueAdminPassword(adminHash);
    const res = await PATCH(patchRequest({ action: "disable", userId: 5 }));
    const json = await res.json();
    expect(res.status).toBe(403);
    expect(json.error).toMatch(/Re-enter your password/);
  });

  it("asks an OAuth-created admin for the mailed step-up: the session alone is not re-auth", async () => {
    // createOAuthUser leaves password_hash NULL. That used to let the session
    // through on its own, so a stolen staff session cookie could perform
    // every password-gated action. verifyReauthPassword now wants a code
    // mailed to the admin's address first (tests/lib/auth/reauth.test.ts).
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ password_hash: null }] });
    const res = await PATCH(patchRequest({ action: "make_admin", userId: 5 }));
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toMatch(/code from your email/);
    // What tells the Users panel to offer the mailed code instead of a
    // password field the account has nothing to type into.
    expect(json.stepUp).toBe(true);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("does not count a missing step-up against the password attempt budget", async () => {
    // A password-less admin opening the dialog before it has confirmed by
    // email made no guess at anything, so it must not use up the budget that
    // caps guesses at a password.
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ password_hash: null }] });
    const res = await PATCH(patchRequest({ action: "disable", userId: 5 }));
    expect(res.status).toBe(403);
    expect(mockRefundRateLimitAttempt).toHaveBeenCalledTimes(1);
  });

  it("rejects a gated action with the wrong currentAdminPassword", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "disable",
        userId: 5,
        currentAdminPassword: "definitely-wrong",
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(403);
    expect(json.error).toMatch(/incorrect/);
    expect(mockLogAction).not.toHaveBeenCalled();
  }, 20000);

  it("proceeds when the correct currentAdminPassword is supplied", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "make_admin",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(200);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "make_admin",
      expect.any(String),
      "127.0.0.1",
    );
  }, 20000);
});

describe("PATCH /api/v3/admin — update_email is admin-only (AUDIT-002#auth-01)", () => {
  // A moderator cannot reset a password, set one, or impersonate. Leaving
  // update_email in modActions handed them the one primitive that got round
  // all three: repoint a user's address at one you control, run
  // forgot-password, collect the reset link. ROLE_PERMISSION_MAP never
  // granted a moderator EDIT_USER_EMAIL, so the UI already hid the control
  // and only the route's hand-maintained allow-list disagreed.
  it("rejects a moderator changing a regular user's email", async () => {
    queueRole("moderator");
    queueTarget({
      email: "victim@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    const res = await PATCH(
      patchRequest({
        action: "update_email",
        userId: 5,
        email: "attacker@evil.example",
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(403);
    expect(json.error).toMatch(/permission/i);
    expect(mockLogAction).not.toHaveBeenCalled();
    // Nothing was written: the deny happens before the action switch.
    expect(
      mockQuery.mock.calls.some((c) =>
        /UPDATE users\s+SET email/.test(String(c[0])),
      ),
    ).toBe(false);
  });

  it("still lets an admin change a user's email, and clears email_verified_at when it does", async () => {
    queueRole("admin");
    queueTarget({
      email: "old@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    mockQuery.mockResolvedValueOnce({ rows: [] }); // duplicate-email check
    const res = await PATCH(
      patchRequest({
        action: "update_email",
        userId: 5,
        email: "New@Example.com",
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(200);
    const sent = mockClientQuery.mock.calls.map(([sql, params]) => [
      String(sql).replace(/\s+/g, " ").trim(),
      params,
    ]);
    // One transaction, the token rows locked before the user row: the order
    // auth/update writes them in and verify-email locks them in, so a
    // correction racing a click on the waiting change's link waits instead
    // of deadlocking. A waiting self-service change and its link go with the
    // correction, or the old link could swap its address back in afterwards.
    expect(sent).toEqual([
      ["BEGIN", undefined],
      ["DELETE FROM email_verification_tokens WHERE user_id = $1", [5]],
      [
        "UPDATE users SET email = $1, email_verified_at = NULL, pending_email = NULL, updated_at = NOW() WHERE id = $2",
        ["new@example.com", 5],
      ],
      ["COMMIT", undefined],
    ]);
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
    expect(
      mockQuery.mock.calls.some((c) =>
        /UPDATE users\s+SET email/.test(String(c[0])),
      ),
    ).toBe(false);
  }, 20000);

  // After the change neither address finds the account by lookup, so both
  // notices are built in the language read with the target row, before it.
  it("writes both notices in the account's saved language, read before the change", async () => {
    queueRole("admin");
    queueTarget({
      email: "old@example.com",
      role: "user",
      unsubscribe_token: null,
      locale: "de-DE",
    });
    queueAdminPassword(adminHash);
    mockQuery.mockResolvedValueOnce({ rows: [] }); // duplicate-email check
    const { adminAccountChangeEmail } = await import("@/lib/email/email");
    vi.mocked(adminAccountChangeEmail).mockClear();
    const res = await PATCH(
      patchRequest({
        action: "update_email",
        userId: 5,
        email: "new@example.com",
        currentAdminPassword: ADMIN_PASSWORD,
        notifyUser: true,
      }),
    );
    expect(res.status).toBe(200);
    const locales = vi
      .mocked(adminAccountChangeEmail)
      .mock.calls.map(([locale]) => locale);
    expect(locales).toEqual(["de", "de"]);
    const toOld = mockSendEmail.mock.calls.find(
      ([mail]) => mail.to === "old@example.com",
    );
    expect(toOld?.[0].locale).toBe("de");
  }, 20000);

  it("rolls the correction back whole when the user row cannot be written", async () => {
    queueRole("admin");
    queueTarget({
      email: "old@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    mockQuery.mockResolvedValueOnce({ rows: [] }); // duplicate-email check
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (/UPDATE users/.test(sql)) throw new Error("deadlock detected");
      return { rows: [], rowCount: 0 };
    });
    const res = await PATCH(
      patchRequest({
        action: "update_email",
        userId: 5,
        email: "new@example.com",
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(500);
    expect(mockClientQuery).toHaveBeenCalledWith("ROLLBACK");
    expect(mockClientQuery).not.toHaveBeenCalledWith("COMMIT");
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
    expect(mockLogAction).not.toHaveBeenCalled();
  }, 20000);

  it.each([
    ["a space inside the address", "new user@example.com"],
    ["a C1 control character", "new\u0085@example.com"],
    ["an address past 254 characters", `${"a".repeat(250)}@example.com`],
    ["a domain with no dot", "admin@localhost"],
  ])(
    "refuses %s with the rule every other new address follows",
    async (_label, email) => {
      queueRole("admin");
      queueTarget({
        email: "old@example.com",
        role: "user",
        unsubscribe_token: null,
      });
      queueAdminPassword(adminHash);
      const res = await PATCH(
        patchRequest({
          action: "update_email",
          userId: 5,
          email,
          currentAdminPassword: ADMIN_PASSWORD,
        }),
      );
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Invalid email format");
      expect(
        mockQuery.mock.calls.some((c) =>
          /UPDATE users\s+SET email/.test(String(c[0])),
        ),
      ).toBe(false);
      expect(mockLogAction).not.toHaveBeenCalled();
    },
    20000,
  );
});

describe("PATCH /api/v3/admin — the delete handler answers to one name", () => {
  it("refuses a synonym that used to reach the handler ungated", async () => {
    // PASSWORD_GATED_ACTIONS held "delete", and the switch accepted
    // "delete_user" and "delete_account" as fallthrough labels onto the same
    // permanent purge. So an attacker holding a stolen admin session but not
    // the admin's password sent a synonym and the re-auth prompt never ran.
    // The test suite's own alias-exclusion list is what let it sit there.
    for (const action of ["delete_user", "delete_account"]) {
      mockGetSession.mockResolvedValue({ userId: 1, role: "admin" });
      const res = await PATCH(patchRequest({ action, userId: 5 }));
      // Refused, and which refusal does not matter: with no ADMIN_ACTIONS
      // entry the permission check answers 403 before the switch is reached,
      // and an unrecognised label would fall to default and answer 400.
      // What matters is that neither one is the handler running.
      expect([400, 403], `${action} must not reach a handler`).toContain(
        res.status,
      );
      expect(mockConnect).not.toHaveBeenCalled();
    }
  });
});

describe("PATCH /api/v3/admin — delete_account transaction", () => {
  function queueDeleteWithSubscription() {
    queueRole("admin");
    queueTarget({
      email: "gone@example.com",
      role: "user",
      name: "Gone",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    mockQuery.mockResolvedValueOnce({
      rows: [{ stripe_subscription_id: "sub_1", stripe_customer_id: null }],
    });
  }

  function deleteTarget() {
    return PATCH(
      patchRequest({
        action: "delete",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
  }

  it("cancels the target's live subscription before deleting the account", async () => {
    const cancel = vi.fn().mockResolvedValue({});
    stripeForDelete(cancel);
    queueDeleteWithSubscription();

    const res = await deleteTarget();

    expect(res.status).toBe(200);
    expect(cancel).toHaveBeenCalledWith("sub_1", {
      prorate: false,
      invoice_now: false,
    });
    expect(cancel.mock.invocationCallOrder[0]).toBeLessThan(
      mockClientQuery.mock.invocationCallOrder[0],
    );
  }, 20000);

  it("revokes the stored provider tokens before the rows holding them are purged", async () => {
    mockRevokeGithub.mockClear();
    mockRevokeDiscord.mockClear();
    stripeForDelete(vi.fn().mockResolvedValue({}));
    queueDeleteWithSubscription();

    const res = await deleteTarget();

    expect(res.status).toBe(200);
    expect(mockRevokeGithub).toHaveBeenCalledWith(5);
    expect(mockRevokeDiscord).toHaveBeenCalledWith(5);
    for (const revoke of [mockRevokeGithub, mockRevokeDiscord]) {
      expect(revoke.mock.invocationCallOrder[0]).toBeLessThan(
        mockClientQuery.mock.invocationCallOrder[0],
      );
    }
  }, 20000);

  it("keeps the account and answers a retryable 503 when Stripe will not cancel", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockRevokeGithub.mockClear();
    mockRevokeDiscord.mockClear();
    stripeForDelete(vi.fn().mockRejectedValue(new Error("stripe is down")));
    queueDeleteWithSubscription();

    const res = await deleteTarget();

    expect(mockRevokeGithub).not.toHaveBeenCalled();
    expect(mockRevokeDiscord).not.toHaveBeenCalled();
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("60");
    expect((await res.json()).error).toMatch(/not deleted/);
    expect(mockClientQuery).not.toHaveBeenCalled();
    expect(mockDeleteAvatarFilesIfLocal).not.toHaveBeenCalled();
    expect(mockLogAction).not.toHaveBeenCalled();
    errSpy.mockRestore();
  }, 20000);

  it("deletes when the subscription no longer exists in Stripe", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const cancel = vi.fn();
    mockGetStripe.mockReturnValue({
      subscriptions: {
        list: vi.fn().mockResolvedValue({ data: [] }),
        retrieve: vi.fn().mockRejectedValue({ code: "resource_missing" }),
        cancel,
      },
    });
    queueDeleteWithSubscription();

    const res = await deleteTarget();

    expect(res.status).toBe(200);
    expect(cancel).not.toHaveBeenCalled();
    expect(mockClientQuery.mock.calls[0][0]).toBe("BEGIN");
    errSpy.mockRestore();
  }, 20000);

  it("deletes as before on a deployment with no billing configured", async () => {
    queueRole("admin");
    queueTarget({
      email: "gone@example.com",
      role: "user",
      name: "Gone",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);

    const res = await deleteTarget();

    expect(res.status).toBe(200);
    expect(mockClientQuery.mock.calls[0][0]).toBe("BEGIN");
  }, 20000);

  it("sends the deleted account's notice in that account's language, which no address lookup can find any more", async () => {
    stripeForDelete(vi.fn().mockResolvedValue({}));
    queueRole("admin");
    queueTarget({
      email: "gone@example.com",
      role: "user",
      name: "Gone",
      unsubscribe_token: null,
      locale: "de-DE",
    });
    queueAdminPassword(adminHash);
    mockQuery.mockResolvedValueOnce({
      rows: [{ stripe_subscription_id: null, stripe_customer_id: null }],
    });

    const res = await PATCH(
      patchRequest({
        action: "delete",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
        notifyUser: true,
      }),
    );

    expect(res.status).toBe(200);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(mockSendEmail.mock.calls[0][0]).toMatchObject({
      to: "gone@example.com",
      locale: "de",
    });
  }, 20000);

  it("cancels nothing for a request that fails the admin's password check", async () => {
    const cancel = vi.fn().mockResolvedValue({});
    stripeForDelete(cancel);
    queueRole("admin");
    queueTarget({
      email: "gone@example.com",
      role: "user",
      name: "Gone",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);

    const res = await PATCH(
      patchRequest({
        action: "delete",
        userId: 5,
        currentAdminPassword: "not-the-password",
      }),
    );

    expect(res.status).not.toBe(200);
    expect(cancel).not.toHaveBeenCalled();
    expect(mockClientQuery).not.toHaveBeenCalled();
  }, 20000);

  // Deleting the owner deleted the team for everyone in it.
  it("answers 409 with the blocking teams and touches nothing while the target owns a team with other members", async () => {
    const cancel = vi.fn().mockResolvedValue({});
    stripeForDelete(cancel);
    mockRevokeGithub.mockClear();
    queueDeleteWithSubscription();
    const teams = [{ id: 4, name: "Kettle Labs", memberCount: 4 }];
    mockFindBlockingTeams.mockResolvedValue(teams);

    const res = await deleteTarget();

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "team_ownership", teams });
    expect(cancel).not.toHaveBeenCalled();
    expect(mockRevokeGithub).not.toHaveBeenCalled();
    expect(mockClientQuery).not.toHaveBeenCalled();
    expect(mockLogAction).not.toHaveBeenCalled();
    expect(mockDeleteAvatarFilesIfLocal).not.toHaveBeenCalled();
  }, 20000);

  it("rolls back and answers 409 when a member joins between the check and the delete", async () => {
    queueRole("admin");
    queueTarget({
      email: "gone@example.com",
      role: "user",
      name: "Gone",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const teams = [{ id: 4, name: "Kettle Labs", memberCount: 2 }];
    // The pre-check finds nothing; the check under the lock finds the joiner.
    mockFindBlockingTeams.mockResolvedValueOnce([]).mockResolvedValue(teams);

    const res = await deleteTarget();

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "team_ownership", teams });
    const sqls = mockClientQuery.mock.calls.map((c) => c[0] as string);
    expect(sqls).toEqual(["BEGIN", "ROLLBACK"]);
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
    expect(mockLogAction).not.toHaveBeenCalled();
    expect(mockDeleteAvatarFilesIfLocal).not.toHaveBeenCalled();
  }, 20000);

  it("runs the delete inside BEGIN/COMMIT and audit-logs it", async () => {
    queueRole("admin");
    queueTarget({
      email: "gone@example.com",
      role: "user",
      name: "Gone",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "delete",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(200);
    expect(mockClientQuery.mock.calls[0][0]).toBe("BEGIN");
    const lastCall =
      mockClientQuery.mock.calls[mockClientQuery.mock.calls.length - 1];
    expect(lastCall[0]).toBe("COMMIT");
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
    // targetUserId is null, not the deleted user's id: admin_audit_log.
    // target_user_id's FK is ON DELETE SET NULL, which only relaxes the
    // constraint for existing rows when their target is deleted LATER --
    // it does not allow INSERTing a fresh row that references an id
    // that's already gone by the time this call runs (the DELETE FROM
    // users above, in the same transaction, already committed by now).
    // Passing the real userId here used to throw a foreign-key violation
    // on every single delete, reporting "Action failed" for a delete that
    // had, in fact, already fully succeeded.
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      null,
      "delete_account",
      expect.any(String),
      "127.0.0.1",
    );
  }, 20000);

  it("cleans up any avatar file for the deleted user after the transaction commits", async () => {
    queueRole("admin");
    queueTarget({
      email: "gone@example.com",
      role: "user",
      name: "Gone",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    await PATCH(
      patchRequest({
        action: "delete",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(mockDeleteAvatarFilesIfLocal).toHaveBeenCalledWith(5);
  }, 20000);

  it("nulls security_alerts.resolved_by and system_settings.updated_by before the final DELETE FROM users (GDPR audit: both columns have no ON DELETE clause, so a staff target who resolved an alert or changed a setting would otherwise fail this transaction with a foreign-key violation)", async () => {
    queueRole("admin");
    queueTarget({
      email: "gone@example.com",
      role: "user",
      name: "Gone",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    await PATCH(
      patchRequest({
        action: "delete",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );

    const calls = mockClientQuery.mock.calls.map((c) => c[0] as string);
    const nullResolvedBy = calls.findIndex((sql) =>
      sql.includes("UPDATE security_alerts SET resolved_by = NULL"),
    );
    const nullUpdatedBy = calls.findIndex((sql) =>
      sql.includes("UPDATE system_settings SET updated_by = NULL"),
    );
    const finalDelete = calls.findIndex(
      (sql) => sql === "DELETE FROM users WHERE id = $1",
    );

    expect(nullResolvedBy).toBeGreaterThanOrEqual(0);
    expect(nullUpdatedBy).toBeGreaterThanOrEqual(0);
    expect(finalDelete).toBeGreaterThan(nullResolvedBy);
    expect(finalDelete).toBeGreaterThan(nullUpdatedBy);
    expect(mockClientQuery.mock.calls[nullResolvedBy][1]).toEqual([5]);
    expect(mockClientQuery.mock.calls[nullUpdatedBy][1]).toEqual([5]);
  }, 20000);

  it("rolls back and releases the client when a delete step fails, and answers with a clean 500 JSON response", async () => {
    // The route is wrapped in withErrorHandling now. Before, a mid-transaction
    // failure surfaced as an unhandled exception instead.
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    queueRole("admin");
    queueTarget({
      email: "gone@example.com",
      role: "user",
      name: "Gone",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    mockClientQuery.mockResolvedValueOnce({ rows: [] }); // BEGIN
    mockClientQuery.mockRejectedValueOnce(new Error("mid-transaction failure"));
    const res = await PATCH(
      patchRequest({
        action: "delete",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({
      error: "An unexpected error occurred",
    });
    consoleError.mockRestore();
    const rollbackCall = mockClientQuery.mock.calls.find(
      (c) => c[0] === "ROLLBACK",
    );
    expect(rollbackCall).toBeTruthy();
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
  }, 20000);
});

describe("PATCH /api/v3/admin — spot checks across other actions (audit logging)", () => {
  it("award_badge: 404s for an unknown badge without logging", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // badge lookup: not found
    const res = await PATCH(
      patchRequest({ action: "award_badge", userId: 5, badgeId: 3 }),
    );
    expect(res.status).toBe(404);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("award_badge: succeeds and audit-logs", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ display_name: "Founder" }] }); // badge lookup
    mockQuery.mockResolvedValueOnce({ rows: [] }); // already-awarded check
    const res = await PATCH(
      patchRequest({ action: "award_badge", userId: 5, badgeId: 3 }),
    );
    expect(res.status).toBe(200);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "award_badge",
      expect.stringContaining("Founder"),
      "127.0.0.1",
    );
  });

  it.each([true, false])(
    "award_badge: offers the Discord role in the notice and the mail only when there is one (%s)",
    async (offers) => {
      const { adminAccountChangeEmail } = await import("@/lib/email/email");
      vi.mocked(adminAccountChangeEmail).mockClear();
      mockNotice.mockClear();
      mockOffersRole.mockResolvedValue(offers);
      const target = {
        email: "t@example.com",
        role: "user",
        unsubscribe_token: null,
      };

      queueRole("admin");
      queueTarget(target);
      mockQuery.mockResolvedValueOnce({ rows: [{ display_name: "Founder" }] });
      mockQuery.mockResolvedValueOnce({ rows: [] }); // not awarded yet
      await PATCH(
        patchRequest({
          action: "award_badge",
          userId: 5,
          badgeId: 3,
          notifyUser: true,
        }),
      );
      expect(mockNotice).toHaveBeenCalledWith(
        5,
        offers ? "badgeAwardedRole" : "badgeAwarded",
        { value: "Founder" },
      );

      // The panel's Save sends one mail for everything at the end instead.
      queueRole("admin");
      queueTarget(target);
      await PATCH(
        patchRequest({
          action: "notify_account_changes",
          userId: 5,
          changes: [
            { field: "Badge Awarded", oldValue: "None", newValue: "Founder" },
          ],
        }),
      );
      mockOffersRole.mockResolvedValue(false);
      const badges = vi
        .mocked(adminAccountChangeEmail)
        .mock.calls.map(
          ([, input]) =>
            (input as { discordRoleBadge?: string }).discordRoleBadge,
        );
      const expected = offers ? "Founder" : undefined;
      expect(badges).toEqual([expected, expected]);
    },
  );

  it("gift_subscription rejects an invalid plan", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    const res = await PATCH(
      patchRequest({
        action: "gift_subscription",
        userId: 5,
        giftPlan: "not_a_real_plan",
        giftEndDate: "2027-01-01",
      }),
    );
    expect(res.status).toBe(400);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("update_plan rejects an invalid plan", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      plan: "free",
      unsubscribe_token: null,
    });
    const res = await PATCH(
      patchRequest({
        action: "update_plan",
        userId: 5,
        plan: "not_a_real_plan",
      }),
    );
    expect(res.status).toBe(400);
    expect(mockWriteAdminPlan).not.toHaveBeenCalled();
  });

  it("update_plan answers 409 and changes nothing when Stripe bills the account", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      plan: "pro",
      unsubscribe_token: null,
    });
    mockWriteAdminPlan.mockResolvedValueOnce(false);
    const res = await PATCH(
      patchRequest({ action: "update_plan", userId: 5, plan: "free" }),
    );
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.code).toBe("CONFLICT");
    // The message names both ways forward, so the panel can show it as is.
    expect(json.error).toMatch(/Stripe/);
    expect(json.error).toMatch(/gift a plan/);
    expect(mockSyncPreStaffPlan).not.toHaveBeenCalled();
    expect(mockLogAction).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("update_plan writes, keeps the staff floor in sync and audit-logs when nothing bills the account", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "support",
      plan: "pro",
      unsubscribe_token: null,
    });
    const res = await PATCH(
      patchRequest({
        action: "update_plan",
        userId: 5,
        plan: "team",
      }),
    );
    expect(res.status).toBe(200);
    expect(mockWriteAdminPlan).toHaveBeenCalledWith(5, "team");
    expect(mockSyncPreStaffPlan).toHaveBeenCalledWith(5, "support", "team");
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "update_plan",
      expect.stringContaining('to "team"'),
      expect.anything(),
    );
  });

  it("toggle_ai_ban flips the flag and audit-logs", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    mockQuery.mockResolvedValueOnce({ rows: [{ ai_chat_banned: false }] });
    const res = await PATCH(
      patchRequest({
        action: "toggle_ai_ban",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.ai_chat_banned).toBe(true);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "toggle_ai_ban",
      expect.any(String),
      "127.0.0.1",
    );
  }, 20000);

  it("add_note is allowed for a moderator and audit-logged", async () => {
    queueRole("moderator");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // INSERT
    const res = await PATCH(
      patchRequest({
        action: "add_note",
        userId: 5,
        note: "flagged for review",
      }),
    );
    expect(res.status).toBe(200);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "add_note",
      expect.any(String),
      "127.0.0.1",
    );
  });

  it("edit_note as admin is rejected when the caller neither owns the note nor is admin — wait, is admin, so instead prove a non-owner admin CAN edit any note", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ admin_id: 999 }] }); // authored by someone else
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 }); // UPDATE
    const res = await PATCH(
      patchRequest({
        action: "edit_note",
        userId: 5,
        noteId: 1,
        note: "edited",
      }),
    );
    expect(res.status).toBe(200);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "edit_note",
      expect.any(String),
      "127.0.0.1",
    );
  });

  it("rejects an unknown action", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    const res = await PATCH(
      patchRequest({ action: "not_a_real_action", userId: 5 }),
    );
    expect(res.status).toBe(400);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("resend_verification: sends a fresh link to the account's own address and audit-logs", async () => {
    mockSendEmailVerification.mockReset();
    mockSendEmailVerification.mockResolvedValue(undefined);
    queueRole("admin");
    queueTarget({
      email: "unverified@example.com",
      name: "Una",
      role: "user",
      email_verified_at: null,
      unsubscribe_token: null,
    });
    const res = await PATCH(
      patchRequest({ action: "resend_verification", userId: 5 }),
    );
    expect(res.status).toBe(200);
    expect(mockSendEmailVerification).toHaveBeenCalledWith(
      5,
      "Una",
      "unverified@example.com",
    );
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "resend_verification",
      expect.stringContaining("unverified@example.com"),
      "127.0.0.1",
    );
  });

  it("resend_verification: refuses an address that is already verified", async () => {
    mockSendEmailVerification.mockReset();
    queueRole("admin");
    queueTarget({
      email: "done@example.com",
      name: "Dan",
      role: "user",
      email_verified_at: new Date().toISOString(),
      unsubscribe_token: null,
    });
    const res = await PATCH(
      patchRequest({ action: "resend_verification", userId: 5 }),
    );
    expect(res.status).toBe(400);
    expect(mockSendEmailVerification).not.toHaveBeenCalled();
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("clear_avatar: deletes any stored avatar file, nulls the column, and audit-logs", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE users SET avatar_url = NULL
    const res = await PATCH(
      patchRequest({ action: "clear_avatar", userId: 5 }),
    );
    expect(res.status).toBe(200);
    expect(mockDeleteAvatarFilesIfLocal).toHaveBeenCalledWith(5);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "clear_avatar",
      expect.any(String),
      "127.0.0.1",
    );
  });

  // Part 3 audit fix: clear_rate_limits previously only called logAction --
  // it never issued a single query against rate_limits, so "clearing" a
  // user's rate limits was a client-visible success that changed nothing.
  // This test would have failed against the old implementation (no
  // DELETE FROM rate_limits call exists at all).
  /**
   * revoke_api_keys revokes every key the account holds, and it was the only
   * thing this panel could do about one leaked key. The per-key action has to
   * be scoped by user_id as well as id, or a key id belonging to someone else
   * would be revocable through this user's panel.
   */
  it("revoke_api_key: revokes that one key, scoped to the account that owns it", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    mockQuery.mockResolvedValueOnce({
      rows: [{ key_prefix: "vr_live_ab12" }],
      rowCount: 1,
    });
    const res = await PATCH(
      patchRequest({
        action: "revoke_api_key",
        userId: 5,
        keyId: 7,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(200);
    const updateCall = mockQuery.mock.calls.find(
      (c) =>
        String(c[0]).includes("UPDATE api_keys") &&
        String(c[0]).includes("user_id = $2"),
    );
    expect(updateCall).toBeDefined();
    expect(updateCall?.[1]).toEqual([7, 5]);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "revoke_api_key",
      expect.stringContaining("vr_live_ab12"),
      "127.0.0.1",
    );
  }, 20000);

  it("revoke_api_key: a key that is not this account's active key is a 404 with nothing logged", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    const res = await PATCH(
      patchRequest({
        action: "revoke_api_key",
        userId: 5,
        keyId: 999,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(404);
    expect(mockLogAction).not.toHaveBeenCalled();
  }, 20000);

  it("revoke_api_key: refuses a missing or malformed key id before touching the table", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "revoke_api_key",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(400);
    expect(
      mockQuery.mock.calls.some((c) =>
        String(c[0]).includes("UPDATE api_keys"),
      ),
    ).toBe(false);
    expect(mockLogAction).not.toHaveBeenCalled();
  }, 20000);

  it("clear_rate_limits: actually deletes matching rate_limits rows and reports the real count in the audit log", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 3 }); // DELETE FROM rate_limits
    const res = await PATCH(
      patchRequest({ action: "clear_rate_limits", userId: 5 }),
    );
    expect(res.status).toBe(200);
    const deleteCall = mockQuery.mock.calls.find((c) =>
      String(c[0]).includes("DELETE FROM rate_limits"),
    );
    expect(deleteCall).toBeDefined();
    expect(deleteCall?.[1]).toEqual(["5"]);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "clear_rate_limits",
      expect.stringContaining("Cleared 3 rate limit bucket(s)"),
      "127.0.0.1",
    );
  });

  it("clear_rate_limits: also clears the sign-in lock, which is keyed on the address", async () => {
    queueRole("admin");
    queueTarget({
      email: "Locked@Example.com",
      role: "user",
      unsubscribe_token: null,
    });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 3 }); // DELETE ... key ~ pattern
    const res = await PATCH(
      patchRequest({ action: "clear_rate_limits", userId: 5 }),
    );
    expect(res.status).toBe(200);
    const lockDelete = mockQuery.mock.calls.find(
      (c) =>
        String(c[0]).includes("DELETE FROM rate_limits WHERE key = $1") &&
        Array.isArray(c[1]) &&
        c[1][0] === loginLockKey("locked@example.com"),
    );
    expect(lockDelete).toBeDefined();
  });

  // The bare DELETE this replaced orphaned host_reputation (ON DELETE SET
  // NULL) and left the user's findings live on /host/<hostname>. The purge is a
  // single statement that deletes the reports with the scans; whether nothing
  // survives is proven against Postgres in tests/integration.
  it("delete_scans: purges the public host reports with the scans and audit-logs both counts", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    mockQuery.mockResolvedValueOnce({ rows: [{ scans: 12, host_reports: 3 }] });
    const res = await PATCH(
      patchRequest({
        action: "delete_scans",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json).toEqual({
      success: true,
      deletedScans: 12,
      purgedHostReports: 3,
    });
    const purgeCall = mockQuery.mock.calls.find((c) =>
      String(c[0]).includes("DELETE FROM host_reputation"),
    );
    expect(purgeCall).toBeDefined();
    expect(String(purgeCall?.[0])).toContain("DELETE FROM scan_history");
    expect(purgeCall?.[1]).toEqual([5]);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "delete_scans",
      expect.stringMatching(/12 scans.*3 public host reports/),
      "127.0.0.1",
    );
  }, 20000);

  it("reset_daily_limit: deletes only today's daily_scan counter row (not every rate_limits row) and audit-logs", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 }); // DELETE FROM rate_limits
    const res = await PATCH(
      patchRequest({ action: "reset_daily_limit", userId: 5 }),
    );
    expect(res.status).toBe(200);
    const deleteCall = mockQuery.mock.calls.find(
      (c) =>
        String(c[0]).includes("DELETE FROM rate_limits") &&
        String(c[0]).includes("CURRENT_DATE"),
    );
    expect(deleteCall).toBeDefined();
    expect(deleteCall?.[1]).toEqual(["daily_scan:5"]);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "reset_daily_limit",
      expect.any(String),
      "127.0.0.1",
    );
  });

  it("reset_ai_usage: deletes the current-window ai_usage row for the target user and audit-logs", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // DELETE FROM ai_usage
    const res = await PATCH(
      patchRequest({ action: "reset_ai_usage", userId: 5 }),
    );
    expect(res.status).toBe(200);
    const deleteCall = mockQuery.mock.calls.find((c) =>
      String(c[0]).includes("DELETE FROM ai_usage"),
    );
    expect(deleteCall).toBeDefined();
    // The allowance is the verification row; the free features' rows stay.
    expect(String(deleteCall?.[0])).toContain("AND kind = 'verify'");
    expect(deleteCall?.[1]?.[0]).toBe(5);
    expect(deleteCall?.[1]?.[1]).toBeInstanceOf(Date);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "reset_ai_usage",
      expect.any(String),
      "127.0.0.1",
    );
  });

  it("reset_github_review_usage: deletes the current-window github_review_usage row for the target user and audit-logs", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // DELETE FROM github_review_usage
    const res = await PATCH(
      patchRequest({ action: "reset_github_review_usage", userId: 5 }),
    );
    expect(res.status).toBe(200);
    const deleteCall = mockQuery.mock.calls.find((c) =>
      String(c[0]).includes("DELETE FROM github_review_usage"),
    );
    expect(deleteCall).toBeDefined();
    expect(deleteCall?.[1]?.[0]).toBe(5);
    expect(deleteCall?.[1]?.[1]).toBeInstanceOf(Date);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "reset_github_review_usage",
      expect.any(String),
      "127.0.0.1",
    );
  });

  it("reset_free_github_trial: clears free_github_review_used_at and audit-logs", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE users SET free_github_review_used_at = NULL
    const res = await PATCH(
      patchRequest({ action: "reset_free_github_trial", userId: 5 }),
    );
    expect(res.status).toBe(200);
    const updateCall = mockQuery.mock.calls.find((c) =>
      String(c[0]).includes("free_github_review_used_at = NULL"),
    );
    expect(updateCall).toBeDefined();
    expect(updateCall?.[1]).toEqual([5]);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "reset_free_github_trial",
      expect.any(String),
      "127.0.0.1",
    );
  });

  it("a moderator can perform the 4 new reset actions (added to canPerformAction's modActions)", async () => {
    for (const action of [
      "reset_daily_limit",
      "reset_ai_usage",
      "reset_github_review_usage",
      "reset_free_github_trial",
    ]) {
      queueRole("moderator");
      queueTarget({
        email: "t@example.com",
        role: "user",
        unsubscribe_token: null,
      });
      mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });
      const res = await PATCH(patchRequest({ action, userId: 5 }));
      expect(res.status).toBe(200);
    }
  });
});

describe("PATCH /api/v3/admin — grant_credits", () => {
  it("ai: adds to ai_credit_balance in one UPDATE...RETURNING and returns the new balance", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    mockQuery.mockResolvedValueOnce({
      rows: [{ ai_credit_balance: "51000" }],
    });
    const res = await PATCH(
      patchRequest({
        action: "grant_credits",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
        creditType: "ai",
        amount: 1000,
        reason: "support ticket #123",
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json).toEqual({ success: true, balance: 51000 });
    const updateCall = mockQuery.mock.calls.find((c) =>
      String(c[0]).includes("ai_credit_balance = ai_credit_balance + $2"),
    );
    expect(updateCall).toBeDefined();
    expect(updateCall?.[1]).toEqual([5, 1000]);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "grant_credits",
      expect.stringContaining("1,000 tokens"),
      "127.0.0.1",
    );
  });

  it("github: adds to github_credit_balance", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    mockQuery.mockResolvedValueOnce({
      rows: [{ github_credit_balance: 2000 }],
    });
    const res = await PATCH(
      patchRequest({
        action: "grant_credits",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
        creditType: "github",
        amount: 2000,
        reason: "goodwill credit",
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json).toEqual({ success: true, balance: 2000 });
    const updateCall = mockQuery.mock.calls.find((c) =>
      String(c[0]).includes(
        "github_credit_balance = github_credit_balance + $2",
      ),
    );
    expect(updateCall?.[1]).toEqual([5, 2000]);
  });

  it("browser: converts minutes to seconds for the UPDATE and returns both balance (seconds) and balanceMinutes", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    mockQuery.mockResolvedValueOnce({
      rows: [{ browserbase_credit_seconds_balance: "3600" }],
    });
    const res = await PATCH(
      patchRequest({
        action: "grant_credits",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
        creditType: "browser",
        amount: 30,
        reason: "demo session",
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json).toEqual({
      success: true,
      balance: 3600,
      balanceMinutes: 60,
    });
    const updateCall = mockQuery.mock.calls.find((c) =>
      String(c[0]).includes(
        "browserbase_credit_seconds_balance = browserbase_credit_seconds_balance + $2",
      ),
    );
    // 30 minutes in -> 1800 seconds sent to the column.
    expect(updateCall?.[1]).toEqual([5, 1800]);
  });

  it.each([
    ["bad creditType", { creditType: "crypto", amount: 100, reason: "x" }],
    ["zero amount", { creditType: "ai", amount: 0, reason: "x" }],
    ["negative amount", { creditType: "ai", amount: -100, reason: "x" }],
    ["non-integer amount", { creditType: "ai", amount: 100.5, reason: "x" }],
    [
      "amount over the ai/github max",
      { creditType: "ai", amount: 20_000_001, reason: "x" },
    ],
    [
      "browser amount over the 500-minute max",
      { creditType: "browser", amount: 501, reason: "x" },
    ],
    ["missing reason", { creditType: "ai", amount: 100, reason: undefined }],
    ["blank reason", { creditType: "ai", amount: 100, reason: "   " }],
    [
      "reason over 200 characters",
      { creditType: "ai", amount: 100, reason: "x".repeat(201) },
    ],
  ])("rejects %s with 400 and does not audit-log", async (_label, body) => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "grant_credits",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
        ...body,
      }),
    );
    expect(res.status).toBe(400);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("rejects a role without GRANT_CREDITS (support) with 403", async () => {
    queueRole("support");
    const res = await PATCH(
      patchRequest({
        action: "grant_credits",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
        creditType: "ai",
        amount: 100,
        reason: "x",
      }),
    );
    expect(res.status).toBe(403);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("allows the billing role, which GRANT_CREDITS was added to", async () => {
    queueRole("billing");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    mockQuery.mockResolvedValueOnce({ rows: [{ ai_credit_balance: "100" }] });
    const res = await PATCH(
      patchRequest({
        action: "grant_credits",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
        creditType: "ai",
        amount: 100,
        reason: "billing role check",
      }),
    );
    expect(res.status).toBe(200);
  });

  it("requires the admin's password, like every other action that adds value", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "grant_credits",
        userId: 5,
        creditType: "ai",
        amount: 100,
        reason: "no password supplied",
      }),
    );
    expect(res.status).toBe(403);
    expect(mockLogAction).not.toHaveBeenCalled();
    expect(
      mockQuery.mock.calls.some((c) =>
        String(c[0]).includes("ai_credit_balance"),
      ),
    ).toBe(false);
  }, 20000);

  it("rejects a self-grant (staff cannot enrich their own balance)", async () => {
    queueRole("admin");
    const res = await PATCH(
      patchRequest({
        action: "grant_credits",
        userId: 2, // matches session(2)'s own userId
        creditType: "ai",
        amount: 100,
        reason: "self grant attempt",
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toMatch(/own account/);
    expect(mockLogAction).not.toHaveBeenCalled();
  });
});

// A typo such as 2,000,000 tokens for 200,000 is real, non-expiring balance,
// and the only undo used to be SQL: no audit row, and nothing to stop the
// balance going negative.
describe("PATCH /api/v3/admin — adjust_credits", () => {
  function queueAdjustable() {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
  }

  function adjustBody(extra: Record<string, unknown> = {}) {
    return {
      action: "adjust_credits",
      userId: 5,
      currentAdminPassword: ADMIN_PASSWORD,
      creditType: "ai",
      amount: 1_800_000,
      reason: "granted 2,000,000 instead of 200,000",
      ...extra,
    };
  }

  it("removes credit in one clamped UPDATE and audit-logs the reason and both balances", async () => {
    queueAdjustable();
    mockQuery.mockResolvedValueOnce({
      rows: [{ balance_before: "2000000", balance_after: "200000" }],
    });
    const res = await PATCH(patchRequest(adjustBody()));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json).toMatchObject({
      success: true,
      balance: 200000,
      removed: 1_800_000,
    });
    expect(json.message).toContain("1,800,000 tokens");
    const updateCall = mockQuery.mock.calls.find((c) =>
      String(c[0]).includes("GREATEST(u.ai_credit_balance - $2, 0)"),
    );
    expect(updateCall).toBeDefined();
    expect(String(updateCall?.[0])).toContain("FOR UPDATE");
    expect(updateCall?.[1]).toEqual([5, 1_800_000]);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "adjust_credits",
      expect.stringMatching(
        /Removed 1,800,000 tokens.*balance 2,000,000 tokens to 200,000 tokens.*granted 2,000,000 instead of 200,000/,
      ),
      "127.0.0.1",
    );
  }, 20000);

  it("says so when the balance was too small, instead of reporting what was asked for", async () => {
    queueAdjustable();
    mockQuery.mockResolvedValueOnce({
      rows: [{ balance_before: "500", balance_after: "0" }],
    });
    const res = await PATCH(patchRequest(adjustBody()));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.removed).toBe(500);
    expect(json.balance).toBe(0);
    expect(json.message).toBe(
      "Removed 500 tokens, all that was left. The balance is now 0.",
    );
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "adjust_credits",
      expect.stringContaining("cannot go below zero"),
      "127.0.0.1",
    );
  }, 20000);

  it("reports a balance that was already empty", async () => {
    queueAdjustable();
    mockQuery.mockResolvedValueOnce({
      rows: [{ balance_before: "0", balance_after: "0" }],
    });
    const json = await (await PATCH(patchRequest(adjustBody()))).json();
    expect(json.message).toBe("Nothing to remove: the balance was already 0.");
  }, 20000);

  it("converts browser minutes to seconds and reports minutes", async () => {
    queueAdjustable();
    mockQuery.mockResolvedValueOnce({
      rows: [{ balance_before: "7200", balance_after: "3600" }],
    });
    const res = await PATCH(
      patchRequest(adjustBody({ creditType: "browser", amount: 60 })),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    const updateCall = mockQuery.mock.calls.find((c) =>
      String(c[0]).includes("browserbase_credit_seconds_balance"),
    );
    expect(updateCall?.[1]).toEqual([5, 3600]);
    expect(json.balanceMinutes).toBe(60);
    expect(json.message).toContain("60 minutes");
  }, 20000);

  it("needs the calling admin's password, like the grant it reverses", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    // The admin has a password, so leaving it out is a refusal rather than the
    // OAuth-account case where the signed-in session is the re-auth signal.
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest(adjustBody({ currentAdminPassword: undefined })),
    );
    expect(res.status).toBe(403);
    expect(
      mockQuery.mock.calls.some((c) => String(c[0]).includes("GREATEST(")),
    ).toBe(false);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("rejects the wrong password", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest(adjustBody({ currentAdminPassword: "not-the-password" })),
    );
    expect(res.status).toBe(403);
    expect(mockLogAction).not.toHaveBeenCalled();
  }, 20000);

  it("refuses a role without GRANT_CREDITS", async () => {
    queueRole("support");
    const res = await PATCH(patchRequest(adjustBody()));
    expect(res.status).toBe(403);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("lets the billing role, which holds GRANT_CREDITS", async () => {
    queueRole("billing");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    mockQuery.mockResolvedValueOnce({
      rows: [{ balance_before: "10", balance_after: "0" }],
    });
    const res = await PATCH(patchRequest(adjustBody()));
    expect(res.status).toBe(200);
  }, 20000);

  it.each([
    ["a missing reason", { reason: undefined }],
    ["a blank reason", { reason: "   " }],
    ["a zero amount", { amount: 0 }],
    ["a negative amount, which is a grant by another name", { amount: -5 }],
    ["a non-integer amount", { amount: 1.5 }],
    ["a bad credit type", { creditType: "crypto" }],
    ["an amount over the ceiling", { amount: 20_000_001 }],
  ])(
    "rejects %s with a 400, before touching the balance",
    async (_n, patch) => {
      queueAdjustable();
      const res = await PATCH(patchRequest(adjustBody(patch)));
      expect(res.status).toBe(400);
      expect(
        mockQuery.mock.calls.some((c) => String(c[0]).includes("GREATEST(")),
      ).toBe(false);
      expect(mockLogAction).not.toHaveBeenCalled();
    },
    20000,
  );

  it("404s when the user disappears between the lookup and the update", async () => {
    queueAdjustable();
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await PATCH(patchRequest(adjustBody()));
    expect(res.status).toBe(404);
    expect(mockLogAction).not.toHaveBeenCalled();
  }, 20000);
});

describe("PATCH /api/v3/admin, super_admin target protection", () => {
  // userId 42 (not 1) is deliberate: it isolates the new role-based guard
  // from the pre-existing, unrelated "protect the owner account (user ID
  // 1)" check a few lines above it in the route, which would otherwise
  // reject these same requests for an unrelated reason and produce a
  // false pass.
  it.each(["admin", "moderator"] as const)(
    "rejects a %s caller from touching a super_admin target, even for an action that role could otherwise perform",
    async (callerRole) => {
      queueRole(callerRole);
      queueTarget({
        email: "root@example.com",
        role: "super_admin",
        unsubscribe_token: null,
      });
      const res = await PATCH(
        patchRequest({ action: "revoke_sessions", userId: 42 }),
      );
      const json = await res.json();
      expect(res.status).toBe(403);
      expect(json.error).toMatch(/cannot be modified/);
      expect(mockLogAction).not.toHaveBeenCalled();
    },
  );

  it("allows the super_admin to perform a benign action (e.g. award a badge) on their own account, unlike a non-self target", async () => {
    session(1);
    queueRole("super_admin");
    queueTarget({
      email: "root@example.com",
      role: "super_admin",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "revoke_sessions",
        userId: 1,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(200);
    expect(mockLogAction).toHaveBeenCalledWith(
      1,
      1,
      "revoke_sessions",
      expect.any(String),
      "127.0.0.1",
    );
  }, 20000);

  it("still rejects the super_admin's own dangerous self-actions (disable/delete/reset_password/set_role) even though benign self-actions are now allowed", async () => {
    session(1);
    queueRole("super_admin");
    const res = await PATCH(patchRequest({ action: "disable", userId: 1 }));
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toMatch(/own account/);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("rejects disable/delete/reset_password/set_role targeting a super_admin the same way as any other action", async () => {
    queueRole("admin");
    queueTarget({
      email: "root@example.com",
      role: "super_admin",
      unsubscribe_token: null,
    });
    const res = await PATCH(patchRequest({ action: "disable", userId: 42 }));
    const json = await res.json();
    expect(res.status).toBe(403);
    expect(json.error).toMatch(/cannot be modified/);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("set_role rejects an attempt to grant super_admin to any user, it is not an assignable role, even for an admin caller", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "set_role",
        userId: 5,
        role: "super_admin",
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toMatch(/Invalid role/);
    expect(mockLogAction).not.toHaveBeenCalled();
  }, 20000);
});

describe("PATCH /api/v3/admin — reset_2fa is permanently disabled (account-takeover hardening)", () => {
  it("rejects reset_2fa for a target with 2FA enabled", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      totp_enabled: true,
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "reset_2fa",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toMatch(/disabled/i);
    expect(mockLogAction).not.toHaveBeenCalled();
    // Never touches totp_secret/totp_enabled/backup_codes on the target row.
    expect(mockQuery).not.toHaveBeenCalledWith(
      expect.stringContaining("UPDATE users SET totp_secret"),
      expect.anything(),
    );
  }, 20000);

  it("rejects reset_2fa even for a target with no 2FA to begin with -- unconditional, not gated on totp_enabled", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      totp_enabled: false,
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "reset_2fa",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toMatch(/disabled/i);
    expect(mockLogAction).not.toHaveBeenCalled();
  }, 20000);
});

/**
 * The route back for an account that lost its authenticator, and the thing
 * reset_2fa above points at. It must never be a way to turn the second factor
 * off: it issues ONE backup code, mails it to the account's own verified
 * address, and never returns it to the caller.
 */
describe("PATCH /api/v3/admin — issue_2fa_recovery_code", () => {
  function queueRecoverableTarget(over: Record<string, unknown> = {}) {
    queueTarget({
      email: "t@example.com",
      role: "user",
      totp_enabled: true,
      two_factor_method: "app",
      email_verified_at: "2026-01-01T00:00:00.000Z",
      unsubscribe_token: null,
      ...over,
    });
  }

  it("mails one code to the target and never returns it to the caller", async () => {
    queueRole("admin");
    queueRecoverableTarget();
    queueAdminPassword(adminHash);

    const res = await PATCH(
      patchRequest({
        action: "issue_2fa_recovery_code",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    // The whole design: the mailbox is the proof of ownership, so the code
    // must not reach the staff member who asked for it.
    expect(JSON.stringify(json)).not.toMatch(/[0-9A-F]{5}-[0-9A-F]{5}/);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(mockSendEmail.mock.calls[0][0].to).toBe("t@example.com");

    const update = mockQuery.mock.calls.find(([sql]) =>
      String(sql).includes("UPDATE users SET backup_codes"),
    );
    expect(update).toBeDefined();
    // Exactly one hash replaces whatever was there: one code exists after
    // this, and none once it is spent.
    expect(JSON.parse(update![1][0] as string)).toHaveLength(1);
    expect(update![1][1]).toBe(5);
    // Never touches the factor itself.
    expect(mockQuery).not.toHaveBeenCalledWith(
      expect.stringContaining("totp_enabled = false"),
      expect.anything(),
    );
  }, 20000);

  it("audit-logs the issue", async () => {
    queueRole("admin");
    queueRecoverableTarget();
    queueAdminPassword(adminHash);

    await PATCH(
      patchRequest({
        action: "issue_2fa_recovery_code",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );

    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "issue_2fa_recovery_code",
      expect.stringContaining("recovery code"),
      "127.0.0.1",
    );
  }, 20000);

  it("refuses a target that has no second factor to recover", async () => {
    queueRole("admin");
    queueRecoverableTarget({ totp_enabled: false });
    queueAdminPassword(adminHash);

    const res = await PATCH(
      patchRequest({
        action: "issue_2fa_recovery_code",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(400);
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockLogAction).not.toHaveBeenCalled();
  }, 20000);

  // app/api/v3/auth/2fa/verify only accepts a backup code when the method is
  // "app", so a code issued to an email-2FA account would not open anything.
  it("refuses an email-2FA target, whose codes already go to that address", async () => {
    queueRole("admin");
    queueRecoverableTarget({ two_factor_method: "email" });
    queueAdminPassword(adminHash);

    const res = await PATCH(
      patchRequest({
        action: "issue_2fa_recovery_code",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(400);
    expect(mockSendEmail).not.toHaveBeenCalled();
  }, 20000);

  it("refuses when the target's address was never verified", async () => {
    queueRole("admin");
    queueRecoverableTarget({ email_verified_at: null });
    queueAdminPassword(adminHash);

    const res = await PATCH(
      patchRequest({
        action: "issue_2fa_recovery_code",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(400);
    expect(mockSendEmail).not.toHaveBeenCalled();
  }, 20000);

  it("requires the caller's own password", async () => {
    queueRole("admin");
    queueRecoverableTarget();
    queueAdminPassword(adminHash);

    const res = await PATCH(
      patchRequest({ action: "issue_2fa_recovery_code", userId: 5 }),
    );
    expect(res.status).toBe(403);
    expect(mockSendEmail).not.toHaveBeenCalled();
  }, 20000);

  it("refuses a support-tier caller, who holds no 2FA permission", async () => {
    queueRole("support");
    const res = await PATCH(
      patchRequest({
        action: "issue_2fa_recovery_code",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(403);
    expect(mockSendEmail).not.toHaveBeenCalled();
  }, 20000);

  // Send first, store second. The other order wipes the codes an already
  // locked-out account still had and then discovers SMTP is down.
  it("does not replace the stored codes when the email cannot be sent", async () => {
    queueRole("admin");
    queueRecoverableTarget();
    queueAdminPassword(adminHash);
    mockSendEmail.mockRejectedValueOnce(new Error("smtp down"));

    await PATCH(
      patchRequest({
        action: "issue_2fa_recovery_code",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    ).catch(() => undefined);

    expect(
      mockQuery.mock.calls.find(([sql]) =>
        String(sql).includes("UPDATE users SET backup_codes"),
      ),
    ).toBeUndefined();
  }, 20000);
});

describe("PATCH /api/v3/admin — reset_password still refuses a 2FA-enabled target (pre-existing, re-asserted alongside the reset_2fa hardening above)", () => {
  it("rejects reset_password for a target with 2FA enabled", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      totp_enabled: true,
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "reset_password",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.error).toMatch(/2FA/);
    expect(mockLogAction).not.toHaveBeenCalled();
  }, 20000);

  it("emails a reset link instead of returning a plaintext password to the admin", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      totp_enabled: false,
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);

    const res = await PATCH(
      patchRequest({
        action: "reset_password",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    // The admin-facing response must never carry a usable credential.
    expect(json).not.toHaveProperty("tempPassword");
    expect(JSON.stringify(json)).not.toMatch(/password/i);

    const insertCall = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO password_reset_tokens"),
    );
    expect(insertCall).toBeDefined();

    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: "t@example.com" }),
    );
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "reset_password",
      expect.stringContaining("Sent a password reset link"),
      "127.0.0.1",
    );
  }, 20000);

  // The link carries a live reset token for someone else's account, and the
  // saved APP_URL row is something any admin can change.
  it("builds the reset link from the environment, never the saved APP_URL", async () => {
    const savedEnv = process.env.APP_URL;
    process.env.APP_URL = "https://scanner.example.org";
    mockGetSetting.mockImplementation(async (key: string) =>
      key === "APP_URL" ? "https://evil.example" : 1000,
    );
    const { passwordResetEmail } = await import("@/lib/email/email");
    vi.mocked(passwordResetEmail).mockClear();
    try {
      queueRole("admin");
      queueTarget({
        email: "t@example.com",
        role: "user",
        totp_enabled: false,
        unsubscribe_token: null,
      });
      queueAdminPassword(adminHash);

      const res = await PATCH(
        patchRequest({
          action: "reset_password",
          userId: 5,
          currentAdminPassword: ADMIN_PASSWORD,
        }),
      );

      expect(res.status).toBe(200);
      expect(vi.mocked(passwordResetEmail).mock.calls[0][1]).toMatch(
        /^https:\/\/scanner\.example\.org\/reset-password\?token=[0-9a-f]{64}$/,
      );
    } finally {
      if (savedEnv === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = savedEnv;
    }
  }, 20000);
});

// The admin "send reset link" action minted its token like the self-service
// forgot-password flow but stored a bare sha256 of it, the digest every other
// minting site moved off when lib/auth/token-hash.ts went keyed. The link
// only resolved because the reset route still accepts the legacy digest for
// links that predate the switch, so retiring that fallback would have
// silently broken every admin-sent reset.
describe("PATCH /api/v3/admin, reset_password stores the keyed token digest", () => {
  const SECRET = "admin-reset-digest-test-secret";
  const NEW_PASSWORD = "Tr1cky-Horse-Battery-Staple-4291!";
  let savedAuthSecret: string | undefined;

  beforeEach(() => {
    savedAuthSecret = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = SECRET;
    tokenHashMode.dropLegacy = false;
    mockSendNotificationEmail.mockReset();
    mockSendNotificationEmail.mockResolvedValue(undefined);
  });

  afterEach(() => {
    if (savedAuthSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = savedAuthSecret;
    tokenHashMode.dropLegacy = false;
  });

  async function sendResetLink(): Promise<{
    token: string;
    storedHash: string;
  }> {
    const { passwordResetEmail } = await import("@/lib/email/email");
    vi.mocked(passwordResetEmail).mockClear();
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      totp_enabled: false,
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);

    const res = await PATCH(
      patchRequest({
        action: "reset_password",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(200);

    const link = String(vi.mocked(passwordResetEmail).mock.calls[0][1]);
    const token = new URL(link).searchParams.get("token") ?? "";
    const insert = mockClientQuery.mock.calls.find(([sql]) =>
      String(sql).includes("INSERT INTO password_reset_tokens"),
    );
    expect(insert).toBeDefined();
    const params = (insert?.[1] ?? []) as unknown[];
    return { token, storedHash: String(params[1]) };
  }

  it("stores the HMAC of the emailed token under the auth secret, not its bare sha256", async () => {
    const { token, storedHash } = await sendResetLink();

    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(storedHash).toBe(
      createHmac("sha256", SECRET).update(token).digest("hex"),
    );
    expect(storedHash).not.toBe(
      createHash("sha256").update(token).digest("hex"),
    );
  }, 20000);

  it("the emailed link still resets the password through the reset route once the legacy digest is no longer accepted", async () => {
    const { token, storedHash } = await sendResetLink();

    tokenHashMode.dropLegacy = true;
    mockGetSetting.mockImplementation(async (key: string) =>
      key === "PASSWORD_MIN_LENGTH" ? 12 : 1000,
    );
    // One password_reset_tokens row holding what the admin action stored,
    // matched the way Postgres evaluates token_hash = ANY($1::text[]).
    mockClientQuery.mockImplementation(
      async (sql: string, params?: unknown[]) => {
        if (String(sql).includes("FROM password_reset_tokens prt")) {
          const candidates = (params?.[0] ?? []) as string[];
          return candidates.includes(storedHash)
            ? {
                rows: [
                  {
                    id: 77,
                    user_id: 5,
                    expires_at: new Date(Date.now() + 60 * 60 * 1000),
                    email: "t@example.com",
                    name: "Target Person",
                    totp_enabled: false,
                  },
                ],
              }
            : { rows: [] };
        }
        return { rows: [], rowCount: 1 };
      },
    );

    const res = await resetPasswordPOST(
      new NextRequest("http://localhost/api/v3/auth/reset-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, password: NEW_PASSWORD }),
      }),
    );

    expect(res.status).toBe(200);
    expect(mockClientQuery).toHaveBeenCalledWith(
      "UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1",
      [77],
    );
  }, 20000);
});

// The action deleted the account's old reset tokens and inserted the new one
// as two autocommit statements, the same shape forgot-password had, so two
// requests for one account (two admins, or an admin and the account holder)
// could interleave and leave two live reset links. It now replaces the token
// through the one shared helper: one transaction, serialised per account.
describe("PATCH /api/v3/admin, reset_password replaces the token atomically", () => {
  it("deletes and inserts on one client, inside a transaction that holds the account's lock", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      totp_enabled: false,
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);

    const res = await PATCH(
      patchRequest({
        action: "reset_password",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );

    expect(res.status).toBe(200);
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("password_reset_tokens"),
      ),
    ).toBe(false);
    expect(mockClientQuery.mock.calls.map(([sql]) => String(sql))).toEqual([
      "BEGIN",
      "SELECT pg_advisory_xact_lock(hashtext($1))",
      "DELETE FROM password_reset_tokens WHERE user_id = $1",
      "INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)",
      "COMMIT",
    ]);
    expect(mockClientQuery.mock.calls[1][1]).toEqual([
      "password-reset-token:5",
    ]);
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
  }, 20000);
});

describe("PATCH /api/v3/admin — staff plan grant/revoke wiring (lib/billing/staff-plan.ts)", () => {
  it("set_role calls syncPlanForRoleChange with the before/after roles", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "set_role",
        userId: 5,
        role: "moderator",
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(200);
    expect(mockSyncPlanForRoleChange).toHaveBeenCalledWith(
      5,
      "user",
      "moderator",
    );
  }, 20000);

  it("set_role between two staff roles still reports the real before role, not a staff-generic one", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "moderator",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "set_role",
        userId: 5,
        role: "support",
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(200);
    expect(mockSyncPlanForRoleChange).toHaveBeenCalledWith(
      5,
      "moderator",
      "support",
    );
  }, 20000);

  it("make_admin calls syncPlanForRoleChange with the target's prior role and 'admin'", async () => {
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "make_admin",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(200);
    expect(mockSyncPlanForRoleChange).toHaveBeenCalledWith(5, "user", "admin");
  }, 20000);

  it("remove_admin calls syncPlanForRoleChange with the target's prior role and 'user'", async () => {
    // super_admin actor: removing a PEER admin is now super-admin-only (see the
    // rank rule below), but the plan-sync wiring this test pins is unchanged.
    queueRole("super_admin");
    queueTarget({
      email: "t@example.com",
      role: "admin",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "remove_admin",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(200);
    expect(mockSyncPlanForRoleChange).toHaveBeenCalledWith(5, "admin", "user");
  }, 20000);

  it("blocks an admin from acting on a PEER admin (rank rule)", async () => {
    // An admin may only act on a strictly lower-ranked target; a peer admin is
    // off-limits unless the actor is the super admin.
    queueRole("admin");
    queueTarget({
      email: "peer@example.com",
      role: "admin",
      unsubscribe_token: null,
    });
    const res = await PATCH(
      patchRequest({
        action: "disable",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(403);
    expect(mockSyncPlanForRoleChange).not.toHaveBeenCalled();
  }, 20000);
});

describe("PATCH /api/v3/admin, super_admin caller passes every check an admin passes", () => {
  it("can perform an admin-only action (make_admin) that a moderator cannot", async () => {
    queueRole("super_admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "make_admin",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(200);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "make_admin",
      expect.any(String),
      "127.0.0.1",
    );
  }, 20000);

  it("can impersonate a user (admin-only action)", async () => {
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "admin-session-id");
    queueRole("super_admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    queueSecondFactor(true);
    // startImpersonation's own independent lookups (see
    // lib/auth/impersonation.ts): the target user again (disabled_at
    // isn't in the PATCH handler's own targetRes columns), then whether
    // the CALLER's current session is itself an impersonation session.
    mockQuery.mockResolvedValueOnce({
      rows: [{ email: "t@example.com", role: "user", disabled_at: null }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ impersonated_by: null }] });

    const res = await PATCH(
      patchRequest({
        action: "impersonate",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
        totpCode: totpNow(),
      }),
    );
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.impersonating).toBe("t@example.com");
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("INSERT INTO sessions"),
      ),
    ).toBe(true);
    expect(cookieState.get(AUTH_SESSION_COOKIE_NAME)).not.toBe(
      "admin-session-id",
    );
    expect(cookieState.get("imp_return_session")).toBe("admin-session-id");
  });

  // AUDIT-010 regression: "impersonate" is in PASSWORD_GATED_ACTIONS
  // (components/admin/config.ts), so the admin panel shows a password
  // re-entry dialog before starting an impersonation session -- but this
  // route's own GATED_ACTIONS set (the thing that actually verifies the
  // submitted password) was missing "impersonate", so that password was
  // silently never checked and a hijacked admin session could impersonate
  // any plain user with no re-auth at all.
  it("requires re-entering the admin's password before impersonating", async () => {
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "admin-session-id");
    queueRole("super_admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    // verifyReauthPassword loads the acting admin's hash before inspecting
    // what was supplied, so the lookup is queued even on this path.
    queueAdminPassword(adminHash);

    const res = await PATCH(patchRequest({ action: "impersonate", userId: 5 }));
    const json = await res.json();
    expect(res.status).toBe(403);
    expect(json.error).toMatch(/re-enter your password/i);
    expect(cookieState.get(AUTH_SESSION_COOKIE_NAME)).toBe("admin-session-id");
  });

  it("refuses to impersonate a staff-tier target", async () => {
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "admin-session-id");
    queueRole("super_admin");
    queueTarget({
      email: "t@example.com",
      role: "support",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    queueSecondFactor(true);
    mockQuery.mockResolvedValueOnce({
      rows: [{ email: "t@example.com", role: "support", disabled_at: null }],
    });

    const res = await PATCH(
      patchRequest({
        action: "impersonate",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
        totpCode: totpNow(),
      }),
    );
    expect(res.status).toBe(403);
    expect(cookieState.get(AUTH_SESSION_COOKIE_NAME)).toBe("admin-session-id");
  });

  // ENFORCE_STAFF_2FA ships off, so the password used to be the whole gate:
  // one stolen admin password signed in as any customer. The second factor is
  // asked for whatever that setting says (lib/auth/staff-step-up.ts).
  it("refuses an admin without two-factor, right password and all, before any session is created", async () => {
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "admin-session-id");
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    queueSecondFactor(false);
    mockQuery.mockResolvedValueOnce({
      rows: [{ email: "t@example.com", role: "user", disabled_at: null }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ impersonated_by: null }] });

    const res = await PATCH(
      patchRequest({
        action: "impersonate",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.code).toBe("SECOND_FACTOR_REQUIRED");
    expect(json.secondFactor).toBe("none");
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("INSERT INTO sessions"),
      ),
    ).toBe(false);
    expect(cookieState.get(AUTH_SESSION_COOKIE_NAME)).toBe("admin-session-id");
    expect(cookieState.has("imp_return_session")).toBe(false);
    expect(mockLogAction).not.toHaveBeenCalled();
  }, 20000);

  it("refuses a wrong authenticator code, and the refusal stays counted", async () => {
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "admin-session-id");
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    queueSecondFactor(true);
    const code = totpNow();

    const res = await PATCH(
      patchRequest({
        action: "impersonate",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
        totpCode: code === "000000" ? "111111" : "000000",
      }),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).secondFactor).toBe("totp");
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("INSERT INTO sessions"),
      ),
    ).toBe(false);
    expect(cookieState.get(AUTH_SESSION_COOKIE_NAME)).toBe("admin-session-id");
    // The password check reserved and returned one attempt; the second
    // factor reserved another under the same key and kept it.
    const reauthKeys = mockCheckRateLimit.mock.calls
      .map(([arg]) => (arg as { key: string }).key)
      .filter((key) => key.startsWith("admin-reauth:2:"));
    expect(reauthKeys).toHaveLength(2);
    expect(mockRefundRateLimitAttempt).toHaveBeenCalledTimes(1);
  }, 20000);

  it("hands the second factor's attempt back when the code was right", async () => {
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "admin-session-id");
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    queueSecondFactor(true);
    mockQuery.mockResolvedValueOnce({
      rows: [{ email: "t@example.com", role: "user", disabled_at: null }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ impersonated_by: null }] });

    const res = await PATCH(
      patchRequest({
        action: "impersonate",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
        totpCode: totpNow(),
      }),
    );
    expect(res.status).toBe(200);
    expect(mockRefundRateLimitAttempt).toHaveBeenCalledTimes(2);
  }, 20000);

  it("refuses the second factor at the attempt cap without reading the account", async () => {
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "admin-session-id");
    queueRole("admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    queueAdminPassword(adminHash);
    mockCheckRateLimit
      .mockResolvedValueOnce({
        allowed: true,
        remaining: 0,
        retryAfterSeconds: 0,
      })
      .mockResolvedValueOnce({
        allowed: false,
        remaining: 0,
        retryAfterSeconds: 600,
      });

    const res = await PATCH(
      patchRequest({
        action: "impersonate",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
        totpCode: totpNow(),
      }),
    );
    expect(res.status).toBe(429);
    expect(cookieState.get(AUTH_SESSION_COOKIE_NAME)).toBe("admin-session-id");
  }, 20000);

  it("can edit a note it doesn't own (admin-or-higher-only capability)", async () => {
    queueRole("super_admin");
    queueTarget({
      email: "t@example.com",
      role: "user",
      unsubscribe_token: null,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ admin_id: 999 }] }); // authored by someone else
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 1 }], rowCount: 1 }); // UPDATE
    const res = await PATCH(
      patchRequest({
        action: "edit_note",
        userId: 5,
        noteId: 1,
        note: "edited",
      }),
    );
    expect(res.status).toBe(200);
  });
});

// lib/email/email.ts says security notices "deliberately have no token", and
// the admin route attached one to the password reset and the password-change
// notice anyway. A token puts a List-Unsubscribe header on the message whose
// one-click POST switches off every email preference the user has except the
// security one, and a preferences button on mail the user cannot opt out of.
describe("PATCH /api/v3/admin, security notices carry no unsubscribe token", () => {
  const TOKEN = "unsub-token-that-must-not-ride-along";
  const STRONG_PASSWORD = "Tr1cky-Horse-Battery-Staple-4291!";

  function target() {
    queueTarget({
      email: "t@example.com",
      role: "user",
      totp_enabled: false,
      unsubscribe_token: TOKEN,
    });
  }

  it("the reset link email is sent without the user's unsubscribe token", async () => {
    queueRole("admin");
    target();
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "reset_password",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(200);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    const sent = mockSendEmail.mock.calls[0][0];
    expect(sent.to).toBe("t@example.com");
    expect(sent.unsubscribeToken).toBeUndefined();
    expect(JSON.stringify(sent)).not.toContain(TOKEN);
  }, 20000);

  it("the password-change notice is sent without it, and the admin-set password still lands", async () => {
    mockGetSetting.mockImplementation(async (key: string) =>
      key === "PASSWORD_MIN_LENGTH" ? 12 : 1000,
    );
    queueRole("admin");
    target();
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "update_password",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
        newPassword: STRONG_PASSWORD,
      }),
    );
    expect(res.status).toBe(200);
    expect(
      mockQuery.mock.calls.some((c) =>
        String(c[0]).includes("UPDATE users SET password_hash"),
      ),
    ).toBe(true);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(mockSendEmail.mock.calls[0][0].unsubscribeToken).toBeUndefined();
  }, 30000);

  it("does not send either one when the admin turns the notice off", async () => {
    queueRole("admin");
    target();
    queueAdminPassword(adminHash);
    await PATCH(
      patchRequest({
        action: "reset_password",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
        notifyUser: false,
      }),
    );
    expect(mockSendEmail).not.toHaveBeenCalled();
  }, 20000);

  // The fix is aimed at the two security templates, not at every admin email:
  // an account-change notice is mail a preference can govern.
  it("still gives an ordinary account-change notice the token", async () => {
    queueRole("admin");
    target();
    queueAdminPassword(adminHash);
    await PATCH(
      patchRequest({
        action: "revoke_sessions",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(mockSendEmail.mock.calls[0][0].unsubscribeToken).toBe(TOKEN);
  }, 20000);
});

// Wrapped in withErrorHandling like the staff-invites route beside it: an
// uncaught throw used to leave an error-log row with no request id and answer
// with Next's bare 500 instead of the JSON envelope the panel reads.
describe("GET and PATCH /api/v3/admin, errors", () => {
  it("answers a thrown GET with the JSON envelope, not a bare 500", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    queueRole("admin");
    mockQuery.mockRejectedValueOnce(new Error("connection terminated"));
    const res = await GET(
      getRequest("http://localhost/api/v3/admin?section=stats"),
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({
      error: "An unexpected error occurred",
    });
    // Captured with the Error itself, so the stack reaches the error log.
    expect(
      consoleError.mock.calls.some((call) =>
        call.some((arg) => arg instanceof Error),
      ),
    ).toBe(true);
    consoleError.mockRestore();
  });

  it("answers a PATCH whose body is not JSON with 400, not 500", async () => {
    queueRole("admin");
    const res = await PATCH(
      new NextRequest("http://localhost/api/v3/admin", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: "{ this is not json",
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("JSON");
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("answers a PATCH whose body is JSON but not an object with 400", async () => {
    queueRole("admin");
    const res = await PATCH(
      new NextRequest("http://localhost/api/v3/admin", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: "null",
      }),
    );
    expect(res.status).toBe(400);
  });
});

/** Every statement the pool saw, collapsed to one line each. */
function statements(): { sql: string; params: unknown[] }[] {
  return mockQuery.mock.calls.map((c) => ({
    sql: String(c[0]).replace(/\s+/g, " ").trim(),
    params: (c[1] as unknown[]) ?? [],
  }));
}

function ranStatement(pattern: RegExp): { sql: string; params: unknown[] } {
  const hit = statements().find((s) => pattern.test(s.sql));
  if (!hit) throw new Error(`no statement matched ${pattern}`);
  return hit;
}

const USER_TARGET = {
  email: "t@example.com",
  role: "user",
  plan: "free",
  unsubscribe_token: null,
};

/** When each reservation reached checkRateLimit, for the refund-time check. */
const reservationTimes: number[] = [];

/**
 * The re-auth throttle is a fixed-window counter keyed per admin and IP. This
 * fake keeps the count the way checkRateLimit's guarded upsert does (refuse
 * at the cap, write nothing when refusing), and the refund takes one back.
 */
function statefulReauthBucket(max = 10) {
  const buckets = new Map<string, number>();
  mockCheckRateLimit.mockImplementation(async ({ key }: { key: string }) => {
    reservationTimes.push(Date.now());
    const n = buckets.get(key) ?? 0;
    if (n >= max) {
      return { allowed: false, remaining: 0, retryAfterSeconds: 600 };
    }
    buckets.set(key, n + 1);
    return { allowed: true, remaining: max - n - 1, retryAfterSeconds: 0 };
  });
  mockRefundRateLimitAttempt.mockImplementation(async (key: string) => {
    buckets.set(key, Math.max(0, (buckets.get(key) ?? 0) - 1));
  });
  reservationTimes.length = 0;
  return buckets;
}

describe("PATCH /api/v3/admin, the re-auth throttle counts failed passwords only", () => {
  // It was charged on every PATCH before the action was even known, so a
  // moderator working through an abusive account (note, clear avatar, revoke
  // a badge, note again) was refused everything on the eleventh click, and a
  // multi-field save from the panel failed halfway through.
  it("never refuses twelve consecutive add_note calls", async () => {
    statefulReauthBucket();
    for (let i = 0; i < 12; i++) {
      queueRole("moderator");
      queueTarget(USER_TARGET);
      mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 }); // INSERT
      const res = await PATCH(
        patchRequest({ action: "add_note", userId: 5, note: `note ${i}` }),
      );
      expect(res.status, `call ${i + 1}`).toBe(200);
    }
  });

  it("refuses the eleventh gated call after ten wrong passwords", async () => {
    statefulReauthBucket();
    for (let i = 0; i < 10; i++) {
      queueRole("admin");
      queueTarget(USER_TARGET);
      queueAdminPassword(adminHash);
      const res = await PATCH(
        patchRequest({
          action: "revoke_sessions",
          userId: 5,
          currentAdminPassword: "wrong-guess",
        }),
      );
      expect(res.status, `guess ${i + 1}`).toBe(403);
    }
    queueRole("admin");
    queueTarget(USER_TARGET);
    const res = await PATCH(
      patchRequest({
        action: "revoke_sessions",
        userId: 5,
        currentAdminPassword: ADMIN_PASSWORD,
      }),
    );
    expect(res.status).toBe(429);
    expect(mockLogAction).not.toHaveBeenCalled();
    // Refused before the password was looked at, let alone hashed.
    expect(
      statements().filter((s) => /SELECT password_hash/.test(s.sql)),
    ).toHaveLength(10);
  }, 60000);

  it("does not count a gated call whose password was right", async () => {
    statefulReauthBucket();
    for (let i = 0; i < 12; i++) {
      queueRole("admin");
      queueTarget(USER_TARGET);
      queueAdminPassword(adminHash);
      const res = await PATCH(
        patchRequest({
          action: "revoke_sessions",
          userId: 5,
          currentAdminPassword: ADMIN_PASSWORD,
        }),
      );
      expect(res.status, `call ${i + 1}`).toBe(200);
    }
    expect(mockRefundRateLimitAttempt).toHaveBeenCalledTimes(12);
    // Each refund is bounded by a time taken before its own reservation, so
    // it can only ever land on the bucket that reservation wrote, never on
    // the next window if the boundary passes while the password is checked.
    mockRefundRateLimitAttempt.mock.calls.forEach(([key, before], i) => {
      expect(key).toBe("admin-reauth:2:127.0.0.1");
      expect(before).toBeInstanceOf(Date);
      expect((before as Date).getTime()).toBeLessThanOrEqual(
        reservationTimes[i],
      );
    });
  }, 60000);

  it("does not count a gated call that sent no password, which is not a guess", async () => {
    statefulReauthBucket();
    for (let i = 0; i < 12; i++) {
      queueRole("admin");
      queueTarget(USER_TARGET);
      queueAdminPassword(adminHash);
      const res = await PATCH(
        patchRequest({ action: "revoke_sessions", userId: 5 }),
      );
      expect(res.status, `call ${i + 1}`).toBe(403);
      expect((await res.json()).error).toMatch(/Re-enter your password/);
    }
  });

  // clear_rate_limits is ungated and its pattern matches every bucket keyed by
  // the account id, admin-reauth:<id>:<ip> included. Aimed at the caller's own
  // account it was a reset button for the guess counter above.
  it.each(["admin", "super_admin"])(
    "%s: clear_rate_limits on its own account is refused and clears nothing",
    async (role) => {
      queueRole(role);
      const res = await PATCH(
        patchRequest({ action: "clear_rate_limits", userId: 2 }),
      );
      expect(res.status).toBe(400);
      expect(statements().filter((s) => /rate_limits/.test(s.sql))).toEqual([]);
      expect(mockLogAction).not.toHaveBeenCalled();
    },
  );

  it("does not let ungated calls spend a wrong-password allowance", async () => {
    statefulReauthBucket();
    for (let i = 0; i < 9; i++) {
      queueRole("admin");
      queueTarget(USER_TARGET);
      queueAdminPassword(adminHash);
      await PATCH(
        patchRequest({
          action: "revoke_sessions",
          userId: 5,
          currentAdminPassword: "wrong-guess",
        }),
      );
    }
    for (let i = 0; i < 3; i++) {
      queueRole("admin");
      queueTarget(USER_TARGET);
      mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 });
      await PATCH(patchRequest({ action: "add_note", userId: 5, note: "n" }));
    }
    queueRole("admin");
    queueTarget(USER_TARGET);
    queueAdminPassword(adminHash);
    const tenth = await PATCH(
      patchRequest({
        action: "revoke_sessions",
        userId: 5,
        currentAdminPassword: "wrong-guess",
      }),
    );
    expect(tenth.status).toBe(403);
  }, 60000);
});

describe("PATCH /api/v3/admin, force_logout_all says what it did", () => {
  it.each([
    ["admin", true],
    ["super_admin", true],
    ["moderator", false],
  ] as const)(
    "%s: ends every session, revokes keys only with REVOKE_USER_API_KEYS",
    async (role, revokesKeys) => {
      queueRole(role);
      queueTarget(USER_TARGET);
      queueAdminPassword(adminHash);
      const res = await PATCH(
        patchRequest({
          action: "force_logout_all",
          userId: 5,
          currentAdminPassword: ADMIN_PASSWORD,
        }),
      );
      const json = await res.json();
      expect(res.status).toBe(200);
      expect(
        ranStatement(/^DELETE FROM sessions WHERE user_id = \$1/).params,
      ).toEqual([5]);
      const keyRevokes = statements().filter((s) =>
        s.sql.startsWith("UPDATE api_keys SET revoked_at"),
      );
      expect(keyRevokes).toHaveLength(revokesKeys ? 1 : 0);
      expect(json.apiKeysRevoked).toBe(revokesKeys);
      expect(json.message).toBe(
        revokesKeys
          ? "Sessions ended and every API key revoked."
          : "Sessions ended. API keys were left in place: your role cannot revoke them.",
      );
      expect(mockLogAction).toHaveBeenCalledWith(
        2,
        5,
        "force_logout_all",
        revokesKeys
          ? expect.stringContaining("revoked all API keys")
          : expect.stringContaining("API keys left in place"),
        "127.0.0.1",
      );
    },
    20000,
  );
});

describe("PATCH /api/v3/admin, gift_subscription refuses an expiry that has passed", () => {
  it.each([
    ["a minute ago", () => new Date(Date.now() - 60_000).toISOString()],
    ["right now", () => new Date().toISOString()],
    ["a date-only value for a past day", () => "2020-01-01"],
  ])(
    "rejects %s with 400 and leaves the existing gift alone",
    async (_label, when) => {
      queueRole("admin");
      queueTarget(USER_TARGET);
      const res = await PATCH(
        patchRequest({
          action: "gift_subscription",
          userId: 5,
          giftPlan: "pro",
          giftEndDate: when(),
        }),
      );
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/future/);
      expect(
        statements().filter((s) =>
          /gifted_subscriptions|user_badges/.test(s.sql),
        ),
      ).toEqual([]);
      expect(mockLogAction).not.toHaveBeenCalled();
    },
  );

  it("replaces the gift and awards the premium badge for a future expiry", async () => {
    queueRole("admin");
    queueTarget(USER_TARGET);
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 }); // revoke old gift
    mockQuery.mockResolvedValueOnce({ rows: [{ active: true }], rowCount: 1 }); // INSERT
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 42 }] }); // premium badge id
    mockQuery.mockResolvedValueOnce({ rows: [] }); // not already awarded
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 }); // award
    const expiry = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const res = await PATCH(
      patchRequest({
        action: "gift_subscription",
        userId: 5,
        giftPlan: "pro",
        giftEndDate: expiry,
      }),
    );
    expect(res.status).toBe(200);
    expect(
      ranStatement(/^UPDATE gifted_subscriptions SET revoked_at/).params,
    ).toEqual([5, 2]);
    const insert = ranStatement(/^INSERT INTO gifted_subscriptions/);
    expect(insert.params.slice(0, 2)).toEqual([5, "pro"]);
    expect(ranStatement(/^INSERT INTO user_badges/).params).toEqual([5, 42, 2]);
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      5,
      "gift_subscription",
      expect.stringContaining("pro"),
      "127.0.0.1",
    );
  });

  it("awards no badge when the database does not see the new gift as active", async () => {
    queueRole("admin");
    queueTarget(USER_TARGET);
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 }); // revoke old gift
    mockQuery.mockResolvedValueOnce({ rows: [{ active: false }], rowCount: 1 }); // INSERT
    const res = await PATCH(
      patchRequest({
        action: "gift_subscription",
        userId: 5,
        giftPlan: "pro",
        giftEndDate: new Date(Date.now() + 5_000).toISOString(),
      }),
    );
    expect(res.status).toBe(200);
    expect(statements().filter((s) => /badges/.test(s.sql))).toEqual([]);
  });
});

describe("GET /api/v3/admin?section=user-detail, panel refreshes are not new views", () => {
  const detailUrl =
    "http://localhost/api/v3/admin?section=user-detail&userId=9";

  it("writes no view row for a refresh when this admin's view is already on record", async () => {
    queueRole("support");
    queueBundle();
    mockQuery.mockResolvedValueOnce({ rows: [{ viewed: 1 }] }); // recent view
    const res = await GET(getRequest(`${detailUrl}&refresh=1`));
    expect(res.status).toBe(200);
    expect(mockLogAction).not.toHaveBeenCalled();
    const lookup = ranStatement(/FROM admin_audit_log/);
    expect(lookup.sql).toContain("view_user_detail");
    expect(lookup.params.slice(0, 2)).toEqual([2, 9]);
  });

  // The flag comes from the client, so it cannot be what decides whether a
  // read is recorded: an insider adding refresh=1 to a first look at an
  // account would otherwise read it without a trace.
  it("still writes the view row for a refresh with no recent view on record", async () => {
    queueRole("support");
    queueBundle();
    mockQuery.mockResolvedValueOnce({ rows: [] }); // no recent view
    await GET(getRequest(`${detailUrl}&refresh=1`));
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      9,
      "view_user_detail",
      expect.any(String),
      expect.anything(),
    );
  });

  it("writes the view row for an ordinary open without looking anything up", async () => {
    queueRole("support");
    queueBundle();
    await GET(getRequest(detailUrl));
    expect(mockLogAction).toHaveBeenCalledWith(
      2,
      9,
      "view_user_detail",
      expect.any(String),
      expect.anything(),
    );
    expect(statements().filter((s) => /admin_audit_log/.test(s.sql))).toEqual(
      [],
    );
  });
});

describe("PATCH /api/v3/admin, disabling an account stops its scheduled scans", () => {
  it.each(["admin", "moderator", "super_admin"])(
    "%s: disable pauses the account's schedules and says how many",
    async (role) => {
      queueRole(role);
      queueTarget(USER_TARGET);
      queueAdminPassword(adminHash);
      mockSuspendSchedules.mockResolvedValueOnce(3);
      const res = await PATCH(
        patchRequest({
          action: "disable",
          userId: 5,
          currentAdminPassword: ADMIN_PASSWORD,
        }),
      );
      expect(res.status).toBe(200);
      expect(mockSuspendSchedules).toHaveBeenCalledWith(5);
      expect((await res.json()).schedulesPaused).toBe(3);
      expect(mockLogAction).toHaveBeenCalledWith(
        2,
        5,
        "disable_user",
        expect.stringContaining("paused 3 scheduled scans"),
        "127.0.0.1",
      );
    },
    20000,
  );

  it.each(["admin", "moderator", "super_admin"])(
    "%s: enable resumes the schedules the disable paused",
    async (role) => {
      queueRole(role);
      queueTarget(USER_TARGET);
      mockResumeSchedules.mockResolvedValueOnce(2);
      const res = await PATCH(patchRequest({ action: "enable", userId: 5 }));
      expect(res.status).toBe(200);
      expect(mockResumeSchedules).toHaveBeenCalledWith(5);
      expect((await res.json()).schedulesResumed).toBe(2);
      expect(mockSuspendSchedules).not.toHaveBeenCalled();
    },
  );

  it("pauses nothing when the password check fails", async () => {
    queueRole("admin");
    queueTarget(USER_TARGET);
    queueAdminPassword(adminHash);
    const res = await PATCH(
      patchRequest({
        action: "disable",
        userId: 5,
        currentAdminPassword: "wrong-guess",
      }),
    );
    expect(res.status).toBe(403);
    expect(mockSuspendSchedules).not.toHaveBeenCalled();
  }, 20000);
});

// The moderator-denial cases above prove what each role may not do. These
// prove what the action does once it is allowed, so a regression in the body
// of the case is not invisible behind a passing permission check.
describe("PATCH /api/v3/admin, allowed paths", () => {
  describe("revoke_badge", () => {
    it.each(["admin", "moderator", "super_admin"])(
      "%s: 400 without a badgeId",
      async (role) => {
        queueRole(role);
        queueTarget(USER_TARGET);
        const res = await PATCH(
          patchRequest({ action: "revoke_badge", userId: 5 }),
        );
        expect(res.status).toBe(400);
        expect(mockLogAction).not.toHaveBeenCalled();
      },
    );

    it.each(["admin", "moderator", "super_admin"])(
      "%s: 404 for a badge that does not exist",
      async (role) => {
        queueRole(role);
        queueTarget(USER_TARGET);
        mockQuery.mockResolvedValueOnce({ rows: [] });
        const res = await PATCH(
          patchRequest({ action: "revoke_badge", userId: 5, badgeId: 3 }),
        );
        expect(res.status).toBe(404);
        expect(statements().filter((s) => s.sql.startsWith("DELETE"))).toEqual(
          [],
        );
      },
    );

    it.each(["admin", "moderator", "super_admin"])(
      "%s: removes that badge from that account and audit-logs it",
      async (role) => {
        queueRole(role);
        queueTarget(USER_TARGET);
        mockQuery.mockResolvedValueOnce({
          rows: [{ display_name: "Founder" }],
        });
        const res = await PATCH(
          patchRequest({ action: "revoke_badge", userId: 5, badgeId: 3 }),
        );
        expect(res.status).toBe(200);
        expect(ranStatement(/^DELETE FROM user_badges/).params).toEqual([5, 3]);
        expect(mockLogAction).toHaveBeenCalledWith(
          2,
          5,
          "revoke_badge",
          expect.stringContaining("Founder"),
          "127.0.0.1",
        );
      },
    );
  });

  describe("export_data", () => {
    it.each(["admin", "super_admin"])(
      "%s: returns the account's record, scans, keys and badges, and audit-logs it",
      async (role) => {
        queueRole(role);
        queueTarget(USER_TARGET);
        mockQuery.mockResolvedValueOnce({
          rows: [{ id: 5, email: "t@example.com", name: "T", role: "user" }],
        });
        mockQuery.mockResolvedValueOnce({
          rows: [{ url: "https://a.example", findings_count: 2 }],
        });
        mockQuery.mockResolvedValueOnce({
          rows: [{ name: "ci", key_prefix: "vr_abc" }],
        });
        mockQuery.mockResolvedValueOnce({ rows: [{ name: "founder" }] });
        const res = await PATCH(
          patchRequest({ action: "export_data", userId: 5 }),
        );
        const json = await res.json();
        expect(res.status).toBe(200);
        expect(Object.keys(json.data).sort()).toEqual(
          [
            "apiKeys",
            "badges",
            "exportedAt",
            "exportedBy",
            "scans",
            "user",
          ].sort(),
        );
        expect(json.data.user.id).toBe(5);
        expect(json.data.scans).toHaveLength(1);
        expect(json.data.apiKeys[0].key_prefix).toBe("vr_abc");
        expect(json.data.badges[0].name).toBe("founder");
        expect(json.data.exportedBy).toBe("caller@example.com");
        expect(Number.isNaN(Date.parse(json.data.exportedAt))).toBe(false);
        // No secret column rides along in any of the four reads.
        for (const s of statements().slice(2, 6)) {
          expect(s.sql).not.toMatch(/password_hash|key_hash|totp_secret/);
          expect(s.params).toEqual([5]);
        }
        expect(mockLogAction).toHaveBeenCalledWith(
          2,
          5,
          "export_data",
          expect.any(String),
          "127.0.0.1",
        );
      },
    );

    it("is refused to a moderator, which does not hold EXPORT_SCAN_DATA", async () => {
      queueRole("moderator");
      const res = await PATCH(
        patchRequest({ action: "export_data", userId: 5 }),
      );
      expect(res.status).toBe(403);
    });
  });

  describe("badge catalogue", () => {
    it.each(["admin", "super_admin"])(
      "%s: create_badge inserts and returns the id",
      async (role) => {
        queueRole(role);
        queueTarget(USER_TARGET);
        mockQuery.mockResolvedValueOnce({ rows: [] }); // name is free
        mockQuery.mockResolvedValueOnce({ rows: [{ id: 77 }] }); // INSERT
        const res = await PATCH(
          patchRequest({
            action: "create_badge",
            userId: 5,
            name: "early",
            displayName: "Early",
          }),
        );
        expect(res.status).toBe(200);
        expect((await res.json()).badgeId).toBe(77);
        expect(ranStatement(/^INSERT INTO badges/).params).toEqual([
          "early",
          "Early",
          "",
          "#6366f1",
        ]);
        expect(mockLogAction).toHaveBeenCalledWith(
          2,
          5,
          "create_badge",
          expect.any(String),
          "127.0.0.1",
        );
      },
    );

    it("create_badge: 400 without both names, 409 for a name in use", async () => {
      queueRole("admin");
      queueTarget(USER_TARGET);
      const missing = await PATCH(
        patchRequest({ action: "create_badge", userId: 5, name: "x" }),
      );
      expect(missing.status).toBe(400);
      queueRole("admin");
      queueTarget(USER_TARGET);
      mockQuery.mockResolvedValueOnce({ rows: [{}] }); // taken
      const taken = await PATCH(
        patchRequest({
          action: "create_badge",
          userId: 5,
          name: "x",
          displayName: "X",
        }),
      );
      expect(taken.status).toBe(409);
      expect(statements().filter((s) => s.sql.startsWith("INSERT"))).toEqual(
        [],
      );
    });

    it.each(["admin", "super_admin"])(
      "%s: delete_badge removes it from the catalogue",
      async (role) => {
        queueRole(role);
        queueTarget(USER_TARGET);
        mockQuery.mockResolvedValueOnce({ rows: [{ display_name: "Early" }] });
        const res = await PATCH(
          patchRequest({ action: "delete_badge", userId: 5, badgeId: 8 }),
        );
        expect(res.status).toBe(200);
        expect(
          ranStatement(/^DELETE FROM badges WHERE id = \$1/).params,
        ).toEqual([8]);
        expect(mockLogAction).toHaveBeenCalledWith(
          2,
          5,
          "delete_badge",
          expect.stringContaining("Early"),
          "127.0.0.1",
        );
      },
    );

    it("delete_badge: 404 for a badge that does not exist", async () => {
      queueRole("admin");
      queueTarget(USER_TARGET);
      mockQuery.mockResolvedValueOnce({ rows: [] });
      const res = await PATCH(
        patchRequest({ action: "delete_badge", userId: 5, badgeId: 8 }),
      );
      expect(res.status).toBe(404);
      expect(statements().filter((s) => s.sql.startsWith("DELETE"))).toEqual(
        [],
      );
    });
  });

  describe("integrations", () => {
    it.each(["admin", "super_admin"])(
      "%s: revoke_api_keys revokes every live key on that account",
      async (role) => {
        queueRole(role);
        queueTarget(USER_TARGET);
        queueAdminPassword(adminHash);
        const res = await PATCH(
          patchRequest({
            action: "revoke_api_keys",
            userId: 5,
            currentAdminPassword: ADMIN_PASSWORD,
          }),
        );
        expect(res.status).toBe(200);
        const revoke = ranStatement(
          /^UPDATE api_keys SET revoked_at = NOW\(\)/,
        );
        expect(revoke.sql).toContain("revoked_at IS NULL");
        expect(revoke.params).toEqual([5]);
        expect(mockLogAction).toHaveBeenCalledWith(
          2,
          5,
          "revoke_api_keys",
          expect.any(String),
          "127.0.0.1",
        );
      },
      20000,
    );

    it.each([
      ["delete_webhooks", "webhooks", "webhooks"],
      ["delete_schedules", "scheduled_scans", "scheduled scans"],
    ])(
      "%s deletes the account's rows and logs how many",
      async (action, table, noun) => {
        queueRole("admin");
        queueTarget(USER_TARGET);
        queueAdminPassword(adminHash);
        mockQuery.mockResolvedValueOnce({ rows: [{ count: "4" }] });
        const res = await PATCH(
          patchRequest({
            action,
            userId: 5,
            currentAdminPassword: ADMIN_PASSWORD,
          }),
        );
        expect(res.status).toBe(200);
        expect(
          ranStatement(new RegExp(`^DELETE FROM ${table} WHERE user_id = \\$1`))
            .params,
        ).toEqual([5]);
        expect(mockLogAction).toHaveBeenCalledWith(
          2,
          5,
          action,
          expect.stringContaining(`4 ${noun}`),
          "127.0.0.1",
        );
      },
      20000,
    );
  });

  describe("messages", () => {
    it.each(["admin", "super_admin"])(
      "%s: send_notification mails the account and audit-logs the title",
      async (role) => {
        queueRole(role);
        queueTarget(USER_TARGET);
        const res = await PATCH(
          patchRequest({
            action: "send_notification",
            userId: 5,
            title: "Heads up",
            message: "Your scan quota changes on Monday.",
          }),
        );
        expect(res.status).toBe(200);
        expect(mockSendEmail).toHaveBeenCalledWith(
          expect.objectContaining({ to: "t@example.com" }),
        );
        expect(mockLogAction).toHaveBeenCalledWith(
          2,
          5,
          "send_notification",
          expect.stringContaining("Heads up"),
          "127.0.0.1",
        );
      },
    );

    it("send_notification: 400 without a title and message, and nothing sent", async () => {
      queueRole("admin");
      queueTarget(USER_TARGET);
      const res = await PATCH(
        patchRequest({ action: "send_notification", userId: 5, title: "x" }),
      );
      expect(res.status).toBe(400);
      expect(mockSendEmail).not.toHaveBeenCalled();
    });

    it("send_notification: sends nothing when the admin turns the notice off", async () => {
      queueRole("admin");
      queueTarget(USER_TARGET);
      const res = await PATCH(
        patchRequest({
          action: "send_notification",
          userId: 5,
          title: "x",
          message: "y",
          notifyUser: false,
        }),
      );
      expect(res.status).toBe(200);
      expect(mockSendEmail).not.toHaveBeenCalled();
    });

    it.each(["admin", "super_admin"])(
      "%s: notify_account_changes mails one summary, capped at twenty changes",
      async (role) => {
        queueRole(role);
        queueTarget(USER_TARGET);
        const { adminAccountChangeEmail } = await import("@/lib/email/email");
        vi.mocked(adminAccountChangeEmail).mockClear();
        const changes = Array.from({ length: 25 }, (_, i) => ({
          field: `Field ${i}`,
          oldValue: "a",
          newValue: "b",
        }));
        const res = await PATCH(
          patchRequest({
            action: "notify_account_changes",
            userId: 5,
            changes,
          }),
        );
        expect(res.status).toBe(200);
        expect(mockSendEmail).toHaveBeenCalledTimes(1);
        const arg = vi.mocked(adminAccountChangeEmail).mock.calls[0][1] as {
          changes: unknown[];
        };
        expect(arg.changes).toHaveLength(20);
      },
    );

    it("notify_account_changes: sends nothing for an empty list", async () => {
      queueRole("admin");
      queueTarget(USER_TARGET);
      const res = await PATCH(
        patchRequest({
          action: "notify_account_changes",
          userId: 5,
          changes: [],
        }),
      );
      expect(res.status).toBe(200);
      expect(mockSendEmail).not.toHaveBeenCalled();
    });
  });

  describe("billing and verification", () => {
    it.each([
      ["free", true],
      ["pro", false],
    ])(
      "revoke_gift on a %s account ends the gift (badge removed: %s)",
      async (plan, removesBadge) => {
        queueRole("admin");
        queueTarget({ ...USER_TARGET, plan });
        mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 }); // revoke
        if (removesBadge) {
          mockQuery.mockResolvedValueOnce({ rows: [{ id: 42 }] });
        }
        const res = await PATCH(
          patchRequest({ action: "revoke_gift", userId: 5 }),
        );
        expect(res.status).toBe(200);
        expect(
          ranStatement(/^UPDATE gifted_subscriptions SET revoked_at/).params,
        ).toEqual([5, 2]);
        const badgeDeletes = statements().filter((s) =>
          s.sql.startsWith("DELETE FROM user_badges"),
        );
        expect(badgeDeletes).toHaveLength(removesBadge ? 1 : 0);
        if (removesBadge) expect(badgeDeletes[0].params).toEqual([5, 42]);
        expect(mockLogAction).toHaveBeenCalledWith(
          2,
          5,
          "revoke_gift",
          expect.any(String),
          "127.0.0.1",
        );
      },
    );

    it.each([
      ["verify_email", /SET email_verified_at = NOW\(\)/],
      ["unverify_email", /SET email_verified_at = NULL/],
    ])(
      "%s writes the column for that account and audit-logs",
      async (action, pattern) => {
        for (const role of ["admin", "super_admin"]) {
          mockQuery.mockClear();
          mockLogAction.mockClear();
          queueRole(role);
          queueTarget(USER_TARGET);
          const res = await PATCH(patchRequest({ action, userId: 5 }));
          expect(res.status).toBe(200);
          expect(ranStatement(pattern).params).toEqual([5]);
          expect(mockLogAction).toHaveBeenCalledWith(
            2,
            5,
            action,
            expect.any(String),
            "127.0.0.1",
          );
        }
      },
    );
  });
});

describe("PATCH /api/v3/admin, staff changes are told to the account", () => {
  /**
   * One row per action that used to change an account and tell nobody: the
   * queries it needs after the target lookup, the bell notice it now leaves,
   * and whether it also mails. The mails are the account-access and data
   * deletion ones; a reset of a limit or a cleared avatar is the bell alone.
   */
  const cases: {
    action: string;
    body?: Record<string, unknown>;
    gated?: boolean;
    queue?: () => void;
    notice: [string, Record<string, unknown>?];
    mails: boolean;
  }[] = [
    {
      action: "make_admin",
      gated: true,
      notice: ["role", { value: "Admin" }],
      mails: true,
    },
    {
      action: "remove_admin",
      gated: true,
      notice: ["role", { value: "User" }],
      mails: true,
    },
    {
      action: "toggle_ai_ban",
      gated: true,
      queue: () =>
        mockQuery.mockResolvedValueOnce({ rows: [{ ai_chat_banned: false }] }),
      notice: ["aiBanned"],
      mails: true,
    },
    {
      action: "delete_webhooks",
      gated: true,
      queue: () => mockQuery.mockResolvedValueOnce({ rows: [{ count: "3" }] }),
      notice: ["webhooksDeleted", { count: 3 }],
      mails: true,
    },
    {
      action: "delete_schedules",
      gated: true,
      queue: () => mockQuery.mockResolvedValueOnce({ rows: [{ count: "2" }] }),
      notice: ["schedulesDeleted", { count: 2 }],
      mails: true,
    },
    { action: "unverify_email", notice: ["emailUnverified"], mails: true },
    {
      action: "revoke_gift",
      queue: () => mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 }),
      notice: ["giftRevoked"],
      mails: true,
    },
    {
      action: "grant_credits",
      gated: true,
      body: { creditType: "ai", amount: 1000, reason: "ticket #123 internal" },
      queue: () =>
        mockQuery.mockResolvedValueOnce({
          rows: [{ ai_credit_balance: "51000" }],
        }),
      notice: ["creditsGranted", { kind: "ai", amount: 1000 }],
      mails: true,
    },
    {
      action: "adjust_credits",
      gated: true,
      body: { creditType: "ai", amount: 500, reason: "ticket #123 internal" },
      queue: () =>
        mockQuery.mockResolvedValueOnce({
          rows: [{ balance_before: "2000", balance_after: "1500" }],
        }),
      notice: ["creditsRemoved", { kind: "ai", amount: 500 }],
      mails: true,
    },
    { action: "verify_email", notice: ["emailVerified"], mails: false },
    { action: "clear_avatar", notice: ["avatarCleared"], mails: false },
    { action: "reset_daily_limit", notice: ["dailyLimitReset"], mails: false },
    { action: "reset_ai_usage", notice: ["aiUsageReset"], mails: false },
    {
      action: "reset_github_review_usage",
      notice: ["githubReviewReset"],
      mails: false,
    },
    {
      action: "reset_free_github_trial",
      notice: ["githubTrialReset"],
      mails: false,
    },
    {
      action: "clear_rate_limits",
      notice: ["rateLimitsCleared"],
      mails: false,
    },
  ];

  async function run(c: (typeof cases)[number], notifyUser?: boolean) {
    queueRole("super_admin");
    queueTarget({ ...USER_TARGET, name: "Sam", locale: "de" });
    if (c.gated) queueAdminPassword(adminHash);
    c.queue?.();
    const { adminAccountNoticeEmail } = await import("@/lib/email/email");
    vi.mocked(adminAccountNoticeEmail).mockClear();
    const res = await PATCH(
      patchRequest({
        action: c.action,
        userId: 5,
        ...(c.gated ? { currentAdminPassword: ADMIN_PASSWORD } : {}),
        ...(notifyUser === undefined ? {} : { notifyUser }),
        ...c.body,
      }),
    );
    expect(res.status).toBe(200);
    return vi.mocked(adminAccountNoticeEmail);
  }

  it.each(cases)(
    "$action leaves a bell notice, and mails only when it should",
    async (c) => {
      const noticeEmail = await run(c);

      const [kind, values] = c.notice;
      expect(mockNotice).toHaveBeenCalledWith(
        5,
        kind,
        ...(values ? [expect.objectContaining(values)] : []),
      );
      const noticeMails = mockSendEmail.mock.calls.filter(
        ([mail]) => mail.subject === "notice",
      );
      expect(noticeMails).toHaveLength(c.mails ? 1 : 0);
      if (c.mails) {
        expect(noticeMails[0][0].to).toBe("t@example.com");
        // In the account's own language, as a sentence about the change.
        expect(noticeEmail).toHaveBeenCalledWith(
          "de",
          expect.objectContaining({ userName: "Sam", change: kind }),
        );
      }
    },
    20000,
  );

  it.each(cases.filter((c) => c.mails))(
    "$action still leaves the bell notice when staff untick the email",
    async (c) => {
      await run(c, false);
      expect(mockNotice).toHaveBeenCalledTimes(1);
      expect(
        mockSendEmail.mock.calls.filter(([mail]) => mail.subject === "notice"),
      ).toHaveLength(0);
    },
    20000,
  );

  it("never puts the staff member's name, address or reason in what the account is told", async () => {
    const grant = cases.find((c) => c.action === "grant_credits")!;
    const noticeEmail = await run(grant);
    const told = JSON.stringify([
      mockNotice.mock.calls,
      noticeEmail.mock.calls,
      mockSendEmail.mock.calls,
    ]);
    expect(told).not.toContain("caller@example.com");
    expect(told).not.toContain("Caller");
    expect(told).not.toContain("ticket #123 internal");
  }, 20000);

  it("gift_subscription tells the account the plan and the end date in its own language", async () => {
    queueRole("admin");
    queueTarget({ ...USER_TARGET, locale: "de" });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 1 }); // revoke old gift
    mockQuery.mockResolvedValueOnce({ rows: [{ active: false }], rowCount: 1 });
    const res = await PATCH(
      patchRequest({
        action: "gift_subscription",
        userId: 5,
        giftPlan: "pro",
        giftEndDate: "2099-03-04T12:00:00.000Z",
      }),
    );
    expect(res.status).toBe(200);
    const [userId, kind, values] = mockNotice.mock.calls[0];
    expect([userId, kind]).toEqual([5, "giftGranted"]);
    expect(values.date).toBe("4. März 2099");
    expect(values.value).not.toBe("");
    expect(
      mockSendEmail.mock.calls.filter(([mail]) => mail.subject === "notice"),
    ).toHaveLength(1);
  });

  it.each([
    ["set_role", { role: "moderator" }, true, ["role", { value: "Moderator" }]],
    ["update_plan", { plan: "pro" }, false, ["plan", {}]],
    [
      "update_name",
      { name: "New Name" },
      false,
      ["name", { value: "New Name" }],
    ],
    ["update_name", { name: "" }, false, ["nameCleared"]],
    ["revoke_sessions", {}, true, ["sessionsRevoked"]],
    ["revoke_api_keys", {}, true, ["apiKeysRevoked"]],
    [
      "update_password",
      { newPassword: "a-much-longer-correct-horse-42" },
      true,
      ["passwordSet"],
    ],
  ] as const)(
    "%s, which already mailed, now leaves a bell notice too",
    async (action, body, gated, [kind, values]) => {
      queueRole("super_admin");
      queueTarget(USER_TARGET);
      if (gated) queueAdminPassword(adminHash);
      // update_password reads the length floor through the same resolver.
      mockGetSetting.mockImplementation(async (key: string) =>
        key === "PASSWORD_MIN_LENGTH" ? 12 : 1000,
      );
      const res = await PATCH(
        patchRequest({
          action,
          userId: 5,
          ...(gated ? { currentAdminPassword: ADMIN_PASSWORD } : {}),
          ...body,
        }),
      );
      expect(res.status).toBe(200);
      expect(mockNotice).toHaveBeenCalledWith(
        5,
        kind,
        ...(values ? [expect.objectContaining(values)] : []),
      );
    },
    20000,
  );
});
