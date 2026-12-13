/**
 * Route-level tests for POST /api/v3/teams/members (send a team invite),
 * focused on the in-app notification delivery this route now does in
 * addition to the pre-existing email. The database is mocked (network/DB
 * boundary), same pattern as tests/app/api/v3/scan/credentials/route.test.ts.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockQuery = vi.fn();
// A removal runs in a transaction on a checked-out client. Its statements go
// through the same mockQuery, so a test reads one ordered list of everything
// the route asked, and mockRelease shows the client went back to the pool.
const mockRelease = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (...args: unknown[]) => mockQuery(...args),
    connect: async () => ({
      query: (...args: unknown[]) => mockQuery(...args),
      release: mockRelease,
    }),
  },
}));

// This route only calls getSession() from @/lib/auth, so mock the module
// outright rather than pulling in the real one (importOriginal), which
// transitively loads lib/config/registry.ts and other modules this suite
// doesn't need to exercise.
const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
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

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "127.0.0.1"),
}));

// Mocked at the resolver boundary (not pool.query) so it doesn't consume
// one of the queueUpToInsert() slots below: the route reads
// TEAM_INVITE_EXPIRY_DAYS through this resolver before the INSERT.
const mockGetSetting = vi.fn();
// The APP_URL row an admin can save from the settings page, served as a
// foreign domain so an invite link that read it would show it.
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: (...args: unknown[]) => mockGetSetting(...args),
  getStoredSetting: async (key: string) =>
    key === "APP_URL" ? "https://evil.example" : undefined,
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

const mockSendEmail = vi.fn();
const mockTeamInviteEmail = vi.fn((..._args: unknown[]) => ({
  subject: "You're invited",
  text: "text",
  html: "<p>html</p>",
}));
// The recipient's saved language, mocked at the lookup so it neither
// consumes a queued query nor hides which language reached the builder.
const mockResolveLocale = vi.hoisted(() => vi.fn(async (_r: unknown) => "de"));
vi.mock("@/lib/i18n/recipient-locale", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/i18n/recipient-locale")>()),
  resolveRecipientLocale: mockResolveLocale,
}));

vi.mock("@/lib/email/email", () => ({
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
  teamInviteEmail: (...args: unknown[]) => mockTeamInviteEmail(...args),
  teamMemberRemovedEmail: () => ({ subject: "s", text: "t", html: "<p>h</p>" }),
  teamRoleChangedEmail: () => ({ subject: "s", text: "t", html: "<p>h</p>" }),
}));

const mockSendNotificationEmail = vi.fn();
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: (...args: unknown[]) =>
    mockSendNotificationEmail(...args),
}));

const mockCreateUserNotification = vi.fn();
vi.mock("@/lib/notifications/user-notifications", () => ({
  createUserNotification: (...args: unknown[]) =>
    mockCreateUserNotification(...args),
}));

// getUserPlanLimits (lib/billing/plan-limits.ts) is mocked directly: default
// null (unlimited) reproduces every existing test's original no-seat-cap
// assumption without changing them. The route still issues its own real
// "SELECT owner_id FROM teams" query before consulting this, which is why
// queueUpToInsert below queues one extra row for it.
const mockGetUserPlanLimits = vi.fn();
vi.mock("@/lib/billing/plan-limits", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/billing/plan-limits")>();
  return {
    ...actual,
    getUserPlanLimits: (...args: unknown[]) => mockGetUserPlanLimits(...args),
  };
});

const { GET, POST, DELETE, PATCH } =
  await import("@/app/api/internal/teams/members/route");

beforeEach(async () => {
  // A removal sends its mail on setImmediate, so the previous test's can still
  // be pending here. Let it land before the mocks are reset, or it is counted
  // against whichever test happens to run next.
  await new Promise((resolve) => setImmediate(resolve));
  mockQuery.mockReset();
  mockRelease.mockReset();
  mockSendNotificationEmail.mockReset();
  mockSendNotificationEmail.mockResolvedValue(undefined);
  mockGetSession.mockReset();
  mockCheckRateLimit.mockReset();
  mockLogAction.mockReset();
  mockLogAction.mockResolvedValue(undefined);
  mockSendEmail.mockReset();
  mockSendEmail.mockResolvedValue(undefined);
  mockTeamInviteEmail.mockClear();
  mockCreateUserNotification.mockReset();
  mockCreateUserNotification.mockResolvedValue(undefined);
  mockGetUserPlanLimits.mockReset();
  mockGetUserPlanLimits.mockResolvedValue(null);
  mockGetSetting.mockReset();
  mockGetSetting.mockResolvedValue(7);
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 19,
    retryAfterSeconds: 0,
  });
  mockGetSession.mockResolvedValue({ userId: 1 });
});

function postRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v3/teams/members", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

// Sets up the query sequence common to every successful invite send up to
// (and including) the invite INSERT.
function queueUpToInsert({
  existingUserId,
  inviteId = 7,
  ownerId = 1,
  emailVerifiedAt = "2026-01-01T00:00:00.000Z",
}: {
  existingUserId: number | null;
  inviteId?: number;
  ownerId?: number;
  emailVerifiedAt?: string | null;
}) {
  mockQuery.mockResolvedValueOnce({ rows: [{ role: "owner" }] }); // memberRes
  mockQuery.mockResolvedValueOnce({
    rows: existingUserId
      ? [
          {
            id: existingUserId,
            email_verified_at: emailVerifiedAt,
            is_member: false,
          },
        ]
      : [],
  }); // existingUser, with whether it is already on the team
  mockQuery.mockResolvedValueOnce({ rows: [] }); // existingInvite
  mockQuery.mockResolvedValueOnce({ rows: [{ owner_id: ownerId }] }); // ownerRes
  mockQuery.mockResolvedValueOnce({ rows: [{ id: inviteId }] }); // INSERT ... RETURNING id
}

describe("POST /api/v3/teams/members", () => {
  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await POST(postRequest({ teamId: 1, email: "a@b.com" }));
    expect(res.status).toBe(401);
  });

  it("creates an in-app notification when the invited email belongs to an existing user", async () => {
    queueUpToInsert({ existingUserId: 99, inviteId: 7 });
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Acme" }] }); // teamInfo
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Alice" }] }); // inviterInfo

    const res = await POST(
      postRequest({ teamId: 1, email: "bob@example.com", role: "viewer" }),
    );

    expect(res.status).toBe(200);
    expect(mockCreateUserNotification).toHaveBeenCalledTimes(1);
    const call = mockCreateUserNotification.mock.calls[0][0];
    expect(call.userId).toBe(99);
    expect(call.type).toBe("team_invite");
    expect(call.relatedType).toBe("team_invite");
    expect(call.relatedId).toBe(7);
    expect(call.title).toContain("Alice");
    expect(call.message).toContain("Acme");
    // The bell renders the key in the reader's language; the English above
    // is the fallback.
    expect(call.key).toBe("teamInvite");
    expect(call.params).toMatchObject({ team: "Acme", inviter: "Alice" });
    // The invite mail is in the invitee's saved language, by their id.
    await vi.waitFor(() => expect(mockTeamInviteEmail).toHaveBeenCalled());
    expect(mockResolveLocale).toHaveBeenCalledWith({ userId: 99 });
    expect(mockTeamInviteEmail.mock.calls[0][0]).toBe("de");
    // The email still goes out too — this is additive, not a replacement.
    expect(mockTeamInviteEmail).toHaveBeenCalled();
  });

  // The bell carries the team name, the inviter and the role, and the invite
  // list refuses all three to an account that never proved the address.
  it("does not ring the bell of an account that never verified the address, and still mails it", async () => {
    queueUpToInsert({ existingUserId: 99, inviteId: 7, emailVerifiedAt: null });
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Acme" }] }); // teamInfo
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Alice" }] }); // inviterInfo

    const res = await POST(
      postRequest({ teamId: 1, email: "bob@example.com", role: "viewer" }),
    );

    expect(res.status).toBe(200);
    expect(mockCreateUserNotification).not.toHaveBeenCalled();
    expect(mockTeamInviteEmail).toHaveBeenCalled();
  });

  it("does not error and simply skips the in-app notification for an email with no account", async () => {
    queueUpToInsert({ existingUserId: null, inviteId: 8 });
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Acme" }] }); // teamInfo
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Alice" }] }); // inviterInfo

    const res = await POST(
      postRequest({
        teamId: 1,
        email: "nobody@example.com",
        role: "viewer",
      }),
    );

    expect(res.status).toBe(200);
    expect(mockCreateUserNotification).not.toHaveBeenCalled();
    // The email invite still works even with no in-app notification.
    expect(mockTeamInviteEmail).toHaveBeenCalled();
  });

  // The token joins whoever redeems it to the team, so the link must not
  // follow a URL that someone other than the operator can change.
  it("builds the invite link from the environment, never the saved APP_URL", async () => {
    const savedEnv = process.env.APP_URL;
    process.env.APP_URL = "https://scanner.example.org";
    mockGetSetting.mockImplementation(async (key: string) =>
      key === "APP_URL" ? "https://evil.example" : 7,
    );
    try {
      queueUpToInsert({ existingUserId: null, inviteId: 8 });
      mockQuery.mockResolvedValueOnce({ rows: [{ name: "Acme" }] }); // teamInfo
      mockQuery.mockResolvedValueOnce({ rows: [{ name: "Alice" }] }); // inviterInfo

      const res = await POST(
        postRequest({ teamId: 1, email: "new@example.com", role: "viewer" }),
      );

      expect(res.status).toBe(200);
      expect(mockTeamInviteEmail.mock.calls[0][2]).toMatch(
        /^https:\/\/scanner\.example\.org\/teams\/join\?token=[0-9a-f]{64}$/,
      );
    } finally {
      if (savedEnv === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = savedEnv;
    }
  });

  it("audit-logs the invite send with logAction", async () => {
    queueUpToInsert({ existingUserId: 99, inviteId: 7 });
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Acme" }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Alice" }] });

    await POST(
      postRequest({ teamId: 1, email: "bob@example.com", role: "viewer" }),
    );

    expect(mockLogAction).toHaveBeenCalledTimes(1);
    const [adminId, targetUserId, action] = mockLogAction.mock.calls[0];
    expect(adminId).toBe(1);
    expect(targetUserId).toBe(99);
    expect(action).toBe("team_invite.sent");
  });

  it("a failure creating the notification does not fail the invite response", async () => {
    queueUpToInsert({ existingUserId: 99, inviteId: 7 });
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Acme" }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Alice" }] });
    mockCreateUserNotification.mockRejectedValueOnce(new Error("db down"));

    const res = await POST(
      postRequest({ teamId: 1, email: "bob@example.com", role: "viewer" }),
    );

    expect(res.status).toBe(200);
  });

  it("rejects the invite once the team is at the owner's plan seat cap", async () => {
    mockGetUserPlanLimits.mockResolvedValue({
      dailyScans: 0,
      apiKeys: 0,
      apiRequestsPerDay: 0,
      teams: 0,
      teamMembers: 3,
      webhooks: 0,
      scheduledScans: 0,
      bulkScanUrls: 0,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "owner" }] }); // memberRes
    mockQuery.mockResolvedValueOnce({ rows: [] }); // existingUser
    mockQuery.mockResolvedValueOnce({ rows: [] }); // existingInvite
    mockQuery.mockResolvedValueOnce({ rows: [{ owner_id: 5 }] }); // ownerRes
    mockQuery.mockResolvedValueOnce({ rows: [{ seats: 3 }] }); // seat count, at cap

    const res = await POST(
      postRequest({ teamId: 1, email: "new@example.com", role: "viewer" }),
    );
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.error).toContain("up to 3 Team members");
    expect(mockGetUserPlanLimits).toHaveBeenCalledWith(5); // the owner, not the inviter
  });

  it("re-applies the seat cap and the duplicate check inside the INSERT", async () => {
    // Both gates are check-then-act. Two admins inviting at the same moment
    // each read a seat count taken before the other wrote, so both passed
    // and the team went a seat over the cap its owner pays for; two invites
    // to the same address raced the same way and produced two live tokens
    // for one person.
    mockGetUserPlanLimits.mockResolvedValue({
      dailyScans: 0,
      apiKeys: 0,
      apiRequestsPerDay: 0,
      teams: 0,
      teamMembers: 5,
      webhooks: 0,
      scheduledScans: 0,
      bulkScanUrls: 0,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "owner" }] }); // memberRes
    mockQuery.mockResolvedValueOnce({ rows: [] }); // existingUser
    mockQuery.mockResolvedValueOnce({ rows: [] }); // existingInvite
    mockQuery.mockResolvedValueOnce({ rows: [{ owner_id: 5 }] }); // ownerRes
    mockQuery.mockResolvedValueOnce({ rows: [{ seats: 2 }] }); // seat count
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 11 }] }); // guarded INSERT
    mockQuery.mockResolvedValue({ rows: [] }); // team name / inviter lookups

    await POST(
      postRequest({ teamId: 1, email: "new@example.com", role: "viewer" }),
    );

    const [sql, params] = mockQuery.mock.calls[5];
    expect(sql).toContain("INSERT INTO team_invites");
    expect(sql).toContain("NOT EXISTS");
    expect(sql).toContain("FROM team_members WHERE team_id = $1");
    // Assigned to a varchar column and compared in the NOT EXISTS: a bare $2
    // resolves to varchar for one and text for the other, and Postgres refuses
    // the statement at parse time (42P08), which a faked pool cannot show. The
    // real statement runs in tests/integration/email-lower-lookups.test.ts.
    expect(sql).toContain("SELECT $1, $2::varchar, $3, $4, $5, $6");
    expect(sql).toContain("WHERE team_id = $1 AND email = $2::varchar");
    // The owner's cap, bound last.
    expect(params[6]).toBe(5);
  });

  it("reports a lost seat race as a plan limit, not a crash", async () => {
    mockGetUserPlanLimits.mockResolvedValue({
      dailyScans: 0,
      apiKeys: 0,
      apiRequestsPerDay: 0,
      teams: 0,
      teamMembers: 5,
      webhooks: 0,
      scheduledScans: 0,
      bulkScanUrls: 0,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "owner" }] });
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [{ owner_id: 5 }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ seats: 4 }] });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // the guard refused
    mockQuery.mockResolvedValueOnce({ rows: [] }); // no pending invite, so it was the cap

    const res = await POST(
      postRequest({ teamId: 1, email: "new@example.com", role: "viewer" }),
    );
    const json = await res.json();

    // The old code read rows[0].id straight off an empty result.
    expect(res.status).toBe(400);
    expect(json.error).toContain("up to 5 Team members");
  });

  it("reports a lost duplicate race as a pending invite, not as a plan limit", async () => {
    mockGetUserPlanLimits.mockResolvedValue({
      dailyScans: 0,
      apiKeys: 0,
      apiRequestsPerDay: 0,
      teams: 0,
      teamMembers: 5,
      webhooks: 0,
      scheduledScans: 0,
      bulkScanUrls: 0,
    });
    mockQuery.mockResolvedValueOnce({ rows: [{ role: "owner" }] });
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [{ owner_id: 5 }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ seats: 1 }] });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // the guard refused
    mockQuery.mockResolvedValueOnce({ rows: [{ "?column?": 1 }] }); // an invite is pending

    const res = await POST(
      postRequest({ teamId: 1, email: "new@example.com", role: "viewer" }),
    );
    const json = await res.json();

    expect(res.status).toBe(400);
    expect(json.error).toContain("already pending");
  });

  it("is rate limited", async () => {
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 60,
    });

    const res = await POST(
      postRequest({ teamId: 1, email: "bob@example.com" }),
    );

    expect(res.status).toBe(429);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  // The answer was already "Invite sent." either way, but an address with a
  // confirmed account also waited on its bell write, and on a membership
  // lookup, before answering, so the timing still said which addresses had
  // accounts.
  it("answers an address with an account and one without the same way", async () => {
    const statementsSince = (from: number) =>
      mockQuery.mock.calls.slice(from).map(([sql]) => String(sql));

    queueUpToInsert({ existingUserId: 99, inviteId: 7 });
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Acme" }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Alice" }] });
    const withAccount = await POST(
      postRequest({ teamId: 1, email: "bob@example.com", role: "viewer" }),
    );
    const split = mockQuery.mock.calls.length;

    queueUpToInsert({ existingUserId: null, inviteId: 8 });
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Acme" }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Alice" }] });
    const withoutAccount = await POST(
      postRequest({ teamId: 1, email: "nobody@example.com", role: "viewer" }),
    );

    expect(withAccount.status).toBe(200);
    expect(withoutAccount.status).toBe(withAccount.status);
    expect(await withoutAccount.json()).toEqual(await withAccount.json());
    expect(statementsSince(split)).toEqual(statementsSince(0).slice(0, split));
  });

  it("does not wait for the bell write before answering", async () => {
    queueUpToInsert({ existingUserId: 99, inviteId: 7 });
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Acme" }] });
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Alice" }] });
    mockCreateUserNotification.mockImplementation(
      () => new Promise<void>(() => {}),
    );

    const answered = await Promise.race([
      POST(
        postRequest({ teamId: 1, email: "bob@example.com", role: "viewer" }),
      ),
      new Promise<"waited">((resolve) =>
        setTimeout(() => resolve("waited"), 2_000),
      ),
    ]);

    expect(answered).not.toBe("waited");
    expect((answered as Response).status).toBe(200);
    expect(mockCreateUserNotification).toHaveBeenCalledTimes(1);
  });
});

function deleteRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v3/teams/members", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * Answers the DELETE route's queries by what they ask, not by position: the
 * leave path and the remove path issue different numbers of them, and
 * dropOrphanedTicketShares adds one more. `roles` maps a user id to that
 * user's role on the team; an id that is absent is not a member.
 */
function routeMemberQueries(
  roles: Record<number, string>,
  invite: { email: string; role: string } | null = {
    email: "bob@example.com",
    role: "viewer",
  },
) {
  mockQuery.mockImplementation(async (sql: string, params: unknown[]) => {
    if (sql.startsWith("SELECT role FROM team_members")) {
      const role = roles[params[1] as number];
      return { rows: role ? [{ role }] : [] };
    }
    if (sql.includes("FROM team_members tm JOIN users u")) {
      const role = roles[params[1] as number];
      return {
        rows: role ? [{ role, email: "target@example.com", name: "T" }] : [],
      };
    }
    if (
      sql.startsWith("DELETE FROM team_members") ||
      sql.startsWith("UPDATE team_members")
    ) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith("DELETE FROM team_invites")) {
      return { rows: invite ? [invite] : [], rowCount: invite ? 1 : 0 };
    }
    if (sql.includes("SELECT name FROM teams")) {
      return { rows: [{ name: "Acme" }] };
    }
    if (sql.includes("SELECT email FROM users")) {
      return { rows: [{ email: "gone@example.com" }] };
    }
    return { rows: [] };
  });
}

/** The membership DELETE the route issued, or undefined when it never did. */
function membershipDelete() {
  return mockQuery.mock.calls.find(([sql]) =>
    String(sql).startsWith("DELETE FROM team_members"),
  );
}

// Against Postgres: tests/integration/email-lower-lookups.test.ts.
describe("POST /api/v3/teams/members, invitee stored in mixed case", () => {
  /** Answers by statement, comparing users.email as Postgres would. */
  function databaseWith(opts: { alreadyMember: boolean }) {
    const stored = "Bob@Example.com";
    mockQuery.mockImplementation(async (sql: string, params: unknown[]) => {
      const s = sql.trim();
      if (s.startsWith("SELECT role FROM team_members")) {
        return { rows: [{ role: "owner" }] };
      }
      if (s.includes("FROM users") && s.includes("email")) {
        const wanted = params[0] as string;
        const visible =
          stored === wanted ||
          (s.includes("WHERE LOWER(email) = LOWER($1)") &&
            stored.toLowerCase() === wanted.toLowerCase());
        if (!visible) return { rows: [] };
        return {
          rows: [
            {
              id: 99,
              email_verified_at: "2026-01-01T00:00:00.000Z",
              is_member: s.includes("FROM team_members") && opts.alreadyMember,
            },
          ],
        };
      }
      if (s.startsWith("SELECT owner_id FROM teams")) {
        return { rows: [{ owner_id: 1 }] };
      }
      if (s.startsWith("INSERT INTO team_invites")) {
        return { rows: [{ id: 7 }] };
      }
      if (s.startsWith("SELECT name FROM teams")) {
        return { rows: [{ name: "Acme" }] };
      }
      if (s.startsWith("SELECT name FROM users")) {
        return { rows: [{ name: "Alice" }] };
      }
      return { rows: [] };
    });
  }

  const invite = () =>
    POST(postRequest({ teamId: 1, email: "bob@example.com", role: "viewer" }));

  it("finds the account: the bell rings and the mail goes through its preferences", async () => {
    databaseWith({ alreadyMember: false });

    const res = await invite();
    await new Promise((resolve) => setImmediate(resolve));

    expect(res.status).toBe(200);
    expect(mockCreateUserNotification).toHaveBeenCalledTimes(1);
    expect(mockCreateUserNotification.mock.calls[0][0].userId).toBe(99);
    expect(mockSendNotificationEmail.mock.calls[0][0]).toMatchObject({
      userId: 99,
      type: "team_invites",
    });
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("refuses to invite someone already on the team", async () => {
    databaseWith({ alreadyMember: true });

    const res = await invite();

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/already a team member/i);
  });

  it("reads one row with getUserByEmail's comparison", async () => {
    databaseWith({ alreadyMember: false });

    await invite();

    const reads = mockQuery.mock.calls
      .map(([sql, params]) => ({ sql: sql as string, params }))
      .filter((c) => c.sql.includes("FROM users") && c.sql.includes("email"));
    expect(reads).toHaveLength(1);
    for (const read of reads) {
      expect(read.sql).toContain("WHERE LOWER(email) = LOWER($1)");
      expect(read.sql).toContain("ORDER BY (email = $1) DESC, id");
      expect(read.sql).toContain("LIMIT 1");
      expect(read.params).toEqual(["bob@example.com", 1]);
    }
  });
});

describe("DELETE /api/v3/teams/members", () => {
  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await DELETE(deleteRequest({ teamId: 5, userId: "self" }));
    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  describe("leaving", () => {
    // The Leave button sends "self". It used to be compared with ===
    // against the numeric session id, so it never matched: a member or
    // viewer fell through to the manage_members check and got a 403, and an
    // admin or manager passed that check and hit a query that cast "self"
    // to an integer, which Postgres rejected with a 500.
    it.each(["viewer", "member", "operator", "manager", "admin"])(
      'lets a %s leave by sending "self"',
      async (role) => {
        routeMemberQueries({ 1: role });

        const res = await DELETE(deleteRequest({ teamId: 5, userId: "self" }));

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ success: true });
        // The caller's own id, never the literal.
        expect(membershipDelete()?.[1]).toEqual([5, 1]);
        expect(
          mockQuery.mock.calls.some(([, params]) =>
            (params as unknown[] | undefined)?.includes("self"),
          ),
        ).toBe(false);
      },
    );

    it('treats the caller\'s own numeric id the same as "self"', async () => {
      routeMemberQueries({ 1: "member" });

      const res = await DELETE(deleteRequest({ teamId: 5, userId: 1 }));

      expect(res.status).toBe(200);
      expect(membershipDelete()?.[1]).toEqual([5, 1]);
    });

    it("accepts the caller's own id as a numeric string", async () => {
      routeMemberQueries({ 1: "viewer" });

      const res = await DELETE(deleteRequest({ teamId: 5, userId: "1" }));

      expect(res.status).toBe(200);
      expect(membershipDelete()?.[1]).toEqual([5, 1]);
    });

    it("cleans up the support-ticket shares of the member who left", async () => {
      routeMemberQueries({ 1: "member" });

      await DELETE(deleteRequest({ teamId: 5, userId: "self" }));

      const shares = mockQuery.mock.calls.find(([sql]) =>
        String(sql).includes("DELETE FROM support_ticket_shares"),
      );
      expect(shares?.[1]).toEqual([5, 1]);
    });

    it("refuses an owner, whichever way they name themselves", async () => {
      routeMemberQueries({ 1: "owner" });

      for (const userId of ["self", 1]) {
        const res = await DELETE(deleteRequest({ teamId: 5, userId }));
        const json = await res.json();

        expect(res.status).toBe(400);
        expect(json.error).toContain("Transfer ownership to another member");
      }
      expect(membershipDelete()).toBeUndefined();
    });

    it("refuses someone who is not on the team", async () => {
      routeMemberQueries({});

      const res = await DELETE(deleteRequest({ teamId: 5, userId: "self" }));

      expect(res.status).toBe(403);
      expect(membershipDelete()).toBeUndefined();
    });
  });

  describe("a userId that is not an id", () => {
    // Each of these used to reach Postgres as a bind parameter, where an
    // integer column rejects it with 22P02 and the caller sees a bare 500.
    it.each([
      ["a word", "abc"],
      ["a fraction", 1.5],
      ["a boolean", true],
      ["an array", [1]],
      ["an object", { id: 1 }],
      ["scientific notation", "1e3"],
      ["a negative number", -4],
      ["a negative string", "-4"],
      ["trailing text", "7; DROP TABLE users"],
      ["more than an INTEGER holds", 99999999999],
    ])("answers 400 for %s", async (_label, userId) => {
      routeMemberQueries({ 1: "admin" });

      const res = await DELETE(deleteRequest({ teamId: 5, userId }));
      const json = await res.json();

      expect(res.status).toBe(400);
      expect(typeof json.error).toBe("string");
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it("still asks for both ids when one is missing", async () => {
      const res = await DELETE(deleteRequest({ teamId: 5 }));
      expect(res.status).toBe(400);
      expect(mockQuery).not.toHaveBeenCalled();
    });
  });

  describe("removing someone else", () => {
    it("lets an admin remove a member", async () => {
      routeMemberQueries({ 1: "admin", 2: "member" });

      const res = await DELETE(deleteRequest({ teamId: 5, userId: 2 }));

      expect(res.status).toBe(200);
      expect(membershipDelete()?.[1]).toEqual([5, 2]);
    });

    it("tells the member they were removed", async () => {
      routeMemberQueries({ 1: "admin", 2: "member" });

      await DELETE(deleteRequest({ teamId: 5, userId: 2 }));
      // The mail goes out on setImmediate, after the response.
      await new Promise((resolve) => setImmediate(resolve));

      expect(mockSendNotificationEmail).toHaveBeenCalledTimes(1);
      expect(mockSendNotificationEmail.mock.calls[0][0]).toMatchObject({
        userId: 2,
        userEmail: "gone@example.com",
        type: "team_changes",
      });
    });

    it("does not act, or send a removal mail, for someone who is not on the team", async () => {
      // Without this stop an admin could name any account's id and have the
      // platform mail it "you were removed from <their team's name>".
      routeMemberQueries({ 1: "admin" });

      const res = await DELETE(deleteRequest({ teamId: 5, userId: 77 }));
      await new Promise((resolve) => setImmediate(resolve));

      expect(res.status).toBe(200);
      expect(membershipDelete()).toBeUndefined();
      expect(mockSendNotificationEmail).not.toHaveBeenCalled();
      expect(
        mockQuery.mock.calls.some(([sql]) =>
          String(sql).includes("SELECT email FROM users"),
        ),
      ).toBe(false);
    });

    it("accepts the target as a numeric string", async () => {
      routeMemberQueries({ 1: "admin", 2: "member" });

      const res = await DELETE(deleteRequest({ teamId: 5, userId: "2" }));

      expect(res.status).toBe(200);
      expect(membershipDelete()?.[1]).toEqual([5, 2]);
    });

    it("refuses a caller without manage_members", async () => {
      routeMemberQueries({ 1: "member", 2: "viewer" });

      const res = await DELETE(deleteRequest({ teamId: 5, userId: 2 }));

      expect(res.status).toBe(403);
      expect(membershipDelete()).toBeUndefined();
    });

    it("never removes the owner", async () => {
      routeMemberQueries({ 1: "admin", 2: "owner" });

      const res = await DELETE(deleteRequest({ teamId: 5, userId: 2 }));
      const json = await res.json();

      expect(res.status).toBe(400);
      expect(json.error).toContain("owner");
      expect(membershipDelete()).toBeUndefined();
      expect(mockLogAction).not.toHaveBeenCalled();
    });

    it("keeps the role ceiling: a manager cannot remove an admin", async () => {
      routeMemberQueries({ 1: "manager", 2: "admin" });

      const res = await DELETE(deleteRequest({ teamId: 5, userId: 2 }));

      expect(res.status).toBe(403);
      expect(membershipDelete()).toBeUndefined();
    });
  });

  describe("cancelling an invite", () => {
    it("lets a caller with manage_members cancel", async () => {
      routeMemberQueries({ 1: "manager" });

      const res = await DELETE(deleteRequest({ teamId: 5, inviteId: 9 }));

      expect(res.status).toBe(200);
      expect(
        mockQuery.mock.calls.find(([sql]) =>
          String(sql).startsWith("DELETE FROM team_invites"),
        )?.[1],
      ).toEqual([9, 5]);
    });

    it("refuses a viewer", async () => {
      routeMemberQueries({ 1: "viewer" });

      const res = await DELETE(deleteRequest({ teamId: 5, inviteId: 9 }));

      expect(res.status).toBe(403);
    });
  });

  it("answers a database failure with a JSON 500 instead of throwing", async () => {
    // DELETE had no try/catch, so the 22P02 above surfaced as a thrown error
    // out of the route handler.
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockRejectedValue(new Error("connection terminated"));

    const res = await DELETE(deleteRequest({ teamId: 5, userId: "self" }));
    const json = await res.json();

    expect(res.status).toBe(500);
    expect(typeof json.error).toBe("string");
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("the invite mail", () => {
  async function invite(opts: Parameters<typeof queueUpToInsert>[0]) {
    queueUpToInsert(opts);
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Acme" }] }); // team
    mockQuery.mockResolvedValueOnce({ rows: [{ name: "Ada" }] }); // inviter

    await POST(postRequest({ teamId: 1, email: "bob@example.com" }));
    await new Promise((resolve) => queueMicrotask(() => resolve(null)));
  }

  it("goes through the Team invitations switch for a confirmed account", async () => {
    await invite({ existingUserId: 2 });

    expect(mockSendNotificationEmail).toHaveBeenCalledTimes(1);
    expect(mockSendNotificationEmail.mock.calls[0][0]).toMatchObject({
      userId: 2,
      userEmail: "bob@example.com",
      type: "team_invites",
    });
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("is mailed directly to an address with no account, which has no switch", async () => {
    await invite({ existingUserId: null });

    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(mockSendEmail.mock.calls[0][0].to).toBe("bob@example.com");
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });

  // The route says this account has not shown it owns the address, so its
  // preferences cannot speak for whoever does.
  it("is mailed directly when the matching account never confirmed the address", async () => {
    await invite({ existingUserId: 2, emailVerifiedAt: null });

    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(mockSendEmail.mock.calls[0][0].unsubscribeToken).toBeUndefined();
    expect(mockSendNotificationEmail).not.toHaveBeenCalled();
  });
});

describe("audit rows for what happens to a team", () => {
  function patchRequest(body: unknown): NextRequest {
    return new NextRequest("http://localhost/api/v3/teams/members", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("records a member leaving, naming the team", async () => {
    routeMemberQueries({ 1: "member" });

    await DELETE(deleteRequest({ teamId: 5, userId: "self" }));

    expect(mockLogAction).toHaveBeenCalledTimes(1);
    const [actor, target, action, details, ip] = mockLogAction.mock.calls[0];
    expect([actor, target, action, ip]).toEqual([
      1,
      null,
      "team_member.left",
      "127.0.0.1",
    ]);
    expect(details).toBe('Left team "Acme" (#5), role was member.');
  });

  it("records a removal against the member who was removed", async () => {
    routeMemberQueries({ 1: "admin", 2: "member" });

    await DELETE(deleteRequest({ teamId: 5, userId: 2 }));

    expect(mockLogAction).toHaveBeenCalledTimes(1);
    const [actor, target, action, details] = mockLogAction.mock.calls[0];
    expect([actor, target, action]).toEqual([1, 2, "team_member.removed"]);
    expect(details).toBe('Removed from team "Acme" (#5), role was member.');
  });

  it("writes nothing when a racing request already removed the member", async () => {
    routeMemberQueries({ 1: "admin", 2: "member" });
    const answer = mockQuery.getMockImplementation()!;
    mockQuery.mockImplementation(async (sql: string, params: unknown[]) =>
      sql.startsWith("DELETE FROM team_members")
        ? { rows: [], rowCount: 0 }
        : answer(sql, params),
    );

    const res = await DELETE(deleteRequest({ teamId: 5, userId: 2 }));

    expect(res.status).toBe(200);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("records nothing for someone who was not on the team", async () => {
    routeMemberQueries({ 1: "admin" });

    await DELETE(deleteRequest({ teamId: 5, userId: 77 }));

    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("records a cancelled invite, with the address and role it was for", async () => {
    routeMemberQueries({ 1: "manager" });

    await DELETE(deleteRequest({ teamId: 5, inviteId: 9 }));

    expect(mockLogAction).toHaveBeenCalledTimes(1);
    const [actor, target, action, details] = mockLogAction.mock.calls[0];
    expect([actor, target, action]).toEqual([1, null, "team_invite.cancelled"]);
    expect(details).toBe(
      'Cancelled invite #9 for bob@example.com (viewer) on team "Acme" (#5).',
    );
  });

  it("does not record a cancel that deleted nothing", async () => {
    // An id from another team: the statement is scoped to this team, so
    // nothing goes, and a row saying it did would be a false record.
    routeMemberQueries({ 1: "manager" }, null);

    const res = await DELETE(deleteRequest({ teamId: 5, inviteId: 9 }));

    expect(res.status).toBe(200);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("records a role change with both roles", async () => {
    routeMemberQueries({ 1: "owner", 2: "member" });

    const res = await PATCH(
      patchRequest({ teamId: 5, userId: 2, role: "admin" }),
    );

    expect(res.status).toBe(200);
    expect(mockLogAction).toHaveBeenCalledTimes(1);
    const [actor, target, action, details] = mockLogAction.mock.calls[0];
    expect([actor, target, action]).toEqual([1, 2, "team_member.role_changed"]);
    expect(details).toBe(
      'Changed role on team "Acme" (#5) from member to admin.',
    );
  });

  it("records nothing for a role change that changes nothing", async () => {
    routeMemberQueries({ 1: "owner", 2: "member" });

    await PATCH(patchRequest({ teamId: 5, userId: 2, role: "member" }));

    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("still answers success when the audit row cannot be written", async () => {
    // The removal has happened by then. A 500 would say it had not, and would
    // skip the mail telling the member.
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    routeMemberQueries({ 1: "admin", 2: "member" });
    mockLogAction.mockRejectedValue(new Error("connection terminated"));

    const res = await DELETE(deleteRequest({ teamId: 5, userId: 2 }));
    await new Promise((resolve) => setImmediate(resolve));

    expect(res.status).toBe(200);
    expect(mockSendNotificationEmail).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("the error an owner gets for trying to leave", () => {
  // PATCH /api/v3/teams { teamId, newOwnerId } exists now, so the refusal
  // names it instead of sending the owner to support.
  it("names the ownership transfer as the way out", async () => {
    routeMemberQueries({ 1: "owner" });

    const res = await DELETE(deleteRequest({ teamId: 5, userId: "self" }));
    const { error } = await res.json();

    expect(res.status).toBe(400);
    expect(error).toBe(
      "Transfer ownership to another member first, or delete the team.",
    );
    expect(mockLogAction).not.toHaveBeenCalled();
  });
});

/**
 * sec-authz-3 / gap-domain-verification-active-gating-3: a member's domains,
 * schedules and webhooks used to stay assigned to the team after they left or
 * were removed, so the team kept a verified domain's active-probing grant and
 * kept receiving that member's scheduled results. Leaving or being removed
 * un-shares them, in the same transaction as the membership delete, so there
 * is no moment when the person is gone and their resources are still shared.
 */
describe("what leaving or being removed does to the member's shared resources", () => {
  const UNSHARED = ["domains", "scheduled_scans", "webhooks"];

  /** Every statement the route ran, in order, as [sql, params]. */
  const statements = () =>
    mockQuery.mock.calls.map(([sql, params]) => [
      String(sql).replace(/\s+/g, " ").trim(),
      params as unknown[],
    ]) as [string, unknown[]][];

  function expectUnsharedInTransaction(teamId: number, userId: number) {
    const ran = statements();
    const begin = ran.findIndex(([sql]) => sql === "BEGIN");
    const commit = ran.findIndex(([sql]) => sql === "COMMIT");
    const membership = ran.findIndex(([sql]) =>
      sql.startsWith("DELETE FROM team_members"),
    );
    expect(begin).toBeGreaterThanOrEqual(0);
    expect(membership).toBeGreaterThan(begin);
    expect(commit).toBeGreaterThan(membership);
    for (const table of UNSHARED) {
      const at = ran.findIndex(([sql]) =>
        sql.startsWith(`UPDATE ${table} SET team_id = NULL`),
      );
      expect(at, `${table} un-shared`).toBeGreaterThan(begin);
      expect(at, `${table} un-shared before COMMIT`).toBeLessThan(commit);
      const [sql, params] = ran[at];
      expect(sql).toContain("WHERE user_id = $1 AND team_id = $2");
      expect(params).toEqual([userId, teamId]);
    }
    expect(mockRelease).toHaveBeenCalledTimes(1);
  }

  it("un-shares a member's domains, schedules and webhooks when they leave", async () => {
    routeMemberQueries({ 1: "member" });

    const res = await DELETE(deleteRequest({ teamId: 5, userId: "self" }));

    expect(res.status).toBe(200);
    expectUnsharedInTransaction(5, 1);
  });

  it("un-shares them when an admin removes the member", async () => {
    routeMemberQueries({ 1: "admin", 2: "member" });

    const res = await DELETE(deleteRequest({ teamId: 5, userId: 2 }));

    expect(res.status).toBe(200);
    expectUnsharedInTransaction(5, 2);
  });

  it("rolls the whole removal back when un-sharing fails", async () => {
    routeMemberQueries({ 1: "admin", 2: "member" });
    const answer = mockQuery.getMockImplementation()!;
    mockQuery.mockImplementation(async (sql: string, params: unknown[]) => {
      if (String(sql).startsWith("UPDATE webhooks")) {
        throw new Error("connection reset");
      }
      return answer(sql, params);
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await DELETE(deleteRequest({ teamId: 5, userId: 2 }));
    spy.mockRestore();

    expect(res.status).toBe(500);
    const ran = statements().map(([sql]) => sql);
    expect(ran).toContain("ROLLBACK");
    expect(ran).not.toContain("COMMIT");
    expect(mockLogAction).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  /**
   * The route reads the target's role before it removes them, and an
   * ownership transfer can land in between. The removal re-reads the role
   * under a row lock, so it is the role at the moment of the delete that
   * decides, and the owner's membership is never the one that goes.
   */
  function lockedRoleIs(role: string | null) {
    const answer = mockQuery.getMockImplementation()!;
    mockQuery.mockImplementation(async (sql: string, params: unknown[]) =>
      String(sql).includes("FOR UPDATE")
        ? { rows: role ? [{ role }] : [] }
        : answer(sql, params),
    );
  }

  it("will not remove someone a transfer made the owner after the role check", async () => {
    routeMemberQueries({ 1: "admin", 2: "member" });
    lockedRoleIs("owner");

    const res = await DELETE(deleteRequest({ teamId: 5, userId: 2 }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Cannot remove the team owner.");
    const ran = statements().map(([sql]) => sql);
    expect(ran).toContain("ROLLBACK");
    expect(ran).not.toContain("COMMIT");
    expect(membershipDelete()).toBeUndefined();
    expect(ran.some((sql) => sql.includes("SET team_id = NULL"))).toBe(false);
    expect(mockLogAction).not.toHaveBeenCalled();
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it("will not let someone leave once a transfer has made them the owner", async () => {
    routeMemberQueries({ 1: "member" });
    lockedRoleIs("owner");

    const res = await DELETE(deleteRequest({ teamId: 5, userId: "self" }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(
      "Transfer ownership to another member first, or delete the team.",
    );
    expect(membershipDelete()).toBeUndefined();
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("writes nothing when the locked re-read finds the member already gone", async () => {
    routeMemberQueries({ 1: "admin", 2: "member" });
    lockedRoleIs(null);

    const res = await DELETE(deleteRequest({ teamId: 5, userId: 2 }));

    expect(res.status).toBe(200);
    expect(membershipDelete()).toBeUndefined();
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("touches nobody's resources when the caller may not remove the target", async () => {
    routeMemberQueries({ 1: "member", 2: "viewer" });

    const res = await DELETE(deleteRequest({ teamId: 5, userId: 2 }));

    expect(res.status).toBe(403);
    expect(
      statements().some(([sql]) => sql.includes("SET team_id = NULL")),
    ).toBe(false);
  });
});

describe("ids that are not ids", () => {
  const BAD_IDS: [string, unknown][] = [
    ["a word", "abc"],
    ["a fraction", 1.5],
    ["a boolean", true],
    ["an array", [1]],
    ["a negative number", -4],
    ["trailing text", "7; DROP TABLE users"],
    ["more than an INTEGER holds", 99999999999],
  ];

  function patchRequest(body: unknown): NextRequest {
    return new NextRequest("http://localhost/api/v3/teams/members", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it.each(BAD_IDS)(
    "PATCH answers 400 for a teamId that is %s",
    async (_l, id) => {
      const res = await PATCH(
        patchRequest({ teamId: id, userId: 2, role: "admin" }),
      );
      expect(res.status).toBe(400);
      expect(mockQuery).not.toHaveBeenCalled();
    },
  );

  it.each(BAD_IDS)(
    "PATCH answers 400 for a userId that is %s",
    async (_l, id) => {
      const res = await PATCH(
        patchRequest({ teamId: 5, userId: id, role: "admin" }),
      );
      expect(res.status).toBe(400);
      expect(mockQuery).not.toHaveBeenCalled();
    },
  );

  it("PATCH binds integers when the ids arrive as digit strings", async () => {
    routeMemberQueries({ 1: "owner", 2: "member" });

    const res = await PATCH(
      patchRequest({ teamId: "5", userId: "2", role: "admin" }),
    );

    expect(res.status).toBe(200);
    const update = mockQuery.mock.calls.find(([sql]) =>
      String(sql).startsWith("UPDATE team_members"),
    );
    expect(update?.[1]).toEqual(["admin", 5, 2]);
  });

  it("PATCH refuses your own id as a digit string", async () => {
    routeMemberQueries({ 1: "admin" });

    const res = await PATCH(
      patchRequest({ teamId: 5, userId: "1", role: "viewer" }),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("your own role");
  });

  it("GET answers 400 for a teamId that is not a number", async () => {
    const res = await GET(
      new NextRequest("http://localhost/api/v3/teams/members?teamId=abc"),
    );
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("GET binds an integer", async () => {
    routeMemberQueries({ 1: "viewer" });

    const res = await GET(
      new NextRequest("http://localhost/api/v3/teams/members?teamId=5"),
    );

    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls[0][1]).toEqual([5, 1]);
  });

  it.each(BAD_IDS)(
    "POST answers 400 for a teamId that is %s",
    async (_l, id) => {
      const res = await POST(postRequest({ teamId: id, email: "a@b.com" }));
      expect(res.status).toBe(400);
      expect(mockQuery).not.toHaveBeenCalled();
    },
  );

  it.each(BAD_IDS)(
    "DELETE answers 400 for a teamId that is %s",
    async (_l, id) => {
      const res = await DELETE(deleteRequest({ teamId: id, userId: "self" }));
      expect(res.status).toBe(400);
      expect(mockQuery).not.toHaveBeenCalled();
    },
  );

  it.each(BAD_IDS)(
    "DELETE answers 400 for an inviteId that is %s",
    async (_l, id) => {
      const res = await DELETE(deleteRequest({ teamId: 5, inviteId: id }));
      expect(res.status).toBe(400);
      expect(mockQuery).not.toHaveBeenCalled();
    },
  );
});

describe("the other members handlers", () => {
  it("answer a database failure with a JSON 500 as well", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockRejectedValue(new Error("connection terminated"));

    const res = await GET(
      new NextRequest("http://localhost/api/v3/teams/members?teamId=5"),
    );

    expect(res.status).toBe(500);
    expect(typeof (await res.json()).error).toBe("string");
    spy.mockRestore();
  });
});
