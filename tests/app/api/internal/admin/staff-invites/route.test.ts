/**
 * Route-level tests for POST /api/v3/admin/staff-invites (create + email a
 * staff invite, AUDIT-010 admin-feature-gap). requireAdmin() (lib/auth/
 * authorization.ts) runs for real -- only getSession and the database are
 * mocked -- so the actual admin-tier gate is exercised, not assumed.
 *
 * Primary focus: this is a privilege-escalation-sensitive endpoint.
 *  - Only admin-tier (admin/super_admin) callers can reach it at all.
 *  - INVITABLE_ROLES caps out at "admin" (never super_admin), so even the
 *    lowest-privileged caller who can reach this route can never grant a
 *    role above their own.
 *  - An existing super_admin's email can never be targeted (regression test
 *    for the fix in app/api/v3/admin/staff-invites/route.ts: without it, a
 *    plain admin could invite the super_admin's own address into a lower
 *    role and silently demote them if the invite were ever accepted).
 *  - The token mailed to the invitee is never the value stored in the DB
 *    (SHA-256 hash only), same as team_invites/password_reset_tokens.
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

const mockLogAction = vi.fn();
vi.mock("@/lib/auth/authorization", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/auth/authorization")>();
  return {
    ...actual,
    logAction: (...args: unknown[]) => mockLogAction(...args),
  };
});

// The re-auth gate reads the session and step-up cookies itself. No cookie
// in this suite, so a password-less admin never holds a step-up.
vi.mock("next/headers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/headers")>()),
  cookies: vi.fn(async () => ({ get: () => undefined })),
}));

vi.mock("@/lib/api/request-utils", () => ({
  getClientIp: vi.fn(async () => "127.0.0.1"),
}));

// The throttle in front of the re-auth gate. Mocked so it doesn't spend
// entries in the pool-query sequence every case below depends on; the
// "throttles" case drives it directly.
const mockCheckRateLimit = vi.fn(async () => ({
  allowed: true,
  remaining: 9,
  retryAfterSeconds: 0,
}));
vi.mock("@/lib/rate-limiting/rate-limit", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/rate-limiting/rate-limit")>();
  return { ...actual, checkRateLimit: () => mockCheckRateLimit() };
});

// Sending an invite is password-gated (send_staff_invite in
// PASSWORD_GATED_ACTIONS): it grants the same privilege PATCH
// /api/v3/admin's set_role does, so it requires the same re-auth. Only the
// hash comparison is mocked; the route's own gate runs for real.
const mockVerifyPassword = vi.fn(
  async (plain: string, _hash: string) => plain === "correct-admin-pw",
);
vi.mock("@/lib/auth/password-hash", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/auth/password-hash")>();
  return {
    ...actual,
    verifyPassword: (plain: string, hash: string) =>
      mockVerifyPassword(plain, hash),
  };
});

// staffInviteEmail runs for real (importOriginal) so the invite link built
// from the plaintext token is exercised; only the outbound send is mocked.
const mockSendEmail = vi.fn(async (_params: unknown) => {});
vi.mock("@/lib/email/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/email")>();
  return { ...actual, sendEmail: (params: unknown) => mockSendEmail(params) };
});

// The APP_URL row an admin can save from the settings page, served as a
// foreign domain so an invite link that read it would show it. Everything
// else in the resolver stays real.
vi.mock("@/lib/config/runtime-config", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/config/runtime-config")>();
  return {
    ...actual,
    getStoredSetting: async (key: string) =>
      key === "APP_URL" ? "https://evil.example" : undefined,
  };
});

const { POST, GET, DELETE } =
  await import("@/app/api/internal/admin/staff-invites/route");
const { hashStaffInviteToken } = await import("@/lib/admin/staff-invites");

// requireAdmin: SELECT id, role, totp_enabled FROM users WHERE id = $1
function queueRole(role: string | null, id = 1) {
  mockQuery.mockResolvedValueOnce({
    rows: role ? [{ id, role, totp_enabled: true }] : [],
  });
}

// Supplies the re-auth password unless a test overrides it, so the existing
// cases keep testing what they were written to test.
function postRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest("http://localhost/api/v3/admin/staff-invites", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ currentAdminPassword: "correct-admin-pw", ...body }),
  });
}

/** The route's password-hash lookup, queued right after requireAdmin's. */
function queueAdminPassword() {
  mockQuery.mockResolvedValueOnce({ rows: [{ password_hash: "hashed" }] });
}

function deleteRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v3/admin/staff-invites", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockLogAction.mockReset();
  mockSendEmail.mockReset();
  mockVerifyPassword.mockClear();
  mockCheckRateLimit.mockClear();
  mockCheckRateLimit.mockResolvedValue({
    allowed: true,
    remaining: 9,
    retryAfterSeconds: 0,
  });
  mockGetSession.mockResolvedValue({ userId: 1 });
});

describe("POST /api/v3/admin/staff-invites — authorization", () => {
  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await POST(
      postRequest({ email: "new@example.com", role: "support" }),
    );
    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a moderator (below the admin tier requireAdmin enforces)", async () => {
    queueRole("moderator");
    const res = await POST(
      postRequest({ email: "new@example.com", role: "support" }),
    );
    expect(res.status).toBe(401);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("rejects a support account", async () => {
    queueRole("support");
    const res = await POST(
      postRequest({ email: "new@example.com", role: "support" }),
    );
    expect(res.status).toBe(401);
  });

  it("rejects an attempt to invite someone as super_admin — never invitable through this endpoint", async () => {
    queueRole("super_admin");
    const res = await POST(
      postRequest({ email: "new@example.com", role: "super_admin" }),
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/invalid staff role/i);
    // Only requireAdmin's own lookup ran; role validation happens before
    // any invite-table query.
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  // An address given for the first time: the strict rule, not the lenient
  // one sign-in uses for accounts that already exist.
  it.each([
    "staff@localhost",
    "staff@.example.com",
    "st\u0001aff@example.com",
    "st\u0085aff@example.com",
  ])("refuses to invite %j", async (email) => {
    queueRole("admin");
    const res = await POST(postRequest({ email, role: "support" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/valid email/i);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("rejects an invalid/unknown role string", async () => {
    queueRole("admin");
    const res = await POST(
      postRequest({ email: "new@example.com", role: "owner" }),
    );
    expect(res.status).toBe(400);
  });

  // send_staff_invite is in PASSWORD_GATED_ACTIONS. Granting the same role
  // through PATCH /api/v3/admin has always required re-auth; this route used
  // to grant it on requireAdmin() alone.
  it("rejects an invite sent without the admin's own password", async () => {
    queueRole("admin");
    queueAdminPassword();
    const res = await POST(
      new NextRequest("http://localhost/api/v3/admin/staff-invites", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "new@example.com", role: "admin" }),
      }),
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toMatch(/re-enter your password/i);
    // requireAdmin's lookup plus verifyReauthPassword's own hash read, which
    // it does before deciding whether a password was supplied at all (it has
    // to know whether the account HAS one). Nothing was written.
    expect(mockQuery).toHaveBeenCalledTimes(2);
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("rejects an invite sent with the wrong password", async () => {
    queueRole("admin");
    queueAdminPassword();
    const res = await POST(
      postRequest({
        email: "new@example.com",
        role: "admin",
        currentAdminPassword: "wrong-pw",
      }),
    );
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toMatch(/password is incorrect/i);
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  // An admin created through Google/GitHub/Discord has password_hash NULL.
  // That used to let the session through on its own, so a stolen staff
  // session could mail a staff-role invite to any address. The gate now wants
  // the mailed step-up (tests/lib/auth/reauth.test.ts covers the pass).
  it("asks an OAuth-created admin with no password for the step-up", async () => {
    queueRole("admin", 1);
    mockQuery.mockResolvedValueOnce({ rows: [{ password_hash: null }] });

    const res = await POST(
      new NextRequest("http://localhost/api/v3/admin/staff-invites", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "new@example.com", role: "support" }),
      }),
    );
    expect(res.status).toBe(403);
    // What tells the invite dialog to offer the mailed code.
    expect((await res.json()).stepUp).toBe(true);
    expect(mockVerifyPassword).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  // This endpoint mails an attacker-chosen address a link that grants a staff
  // role, admin included, and its password check was the only thing in front
  // of it. It was the one privileged admin surface with no throttle at all.
  it("throttles repeated attempts before the password is even checked", async () => {
    queueRole("admin");
    mockCheckRateLimit.mockResolvedValue({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 300,
    });

    const res = await POST(
      postRequest({ email: "new@example.com", role: "admin" }),
    );

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("300");
    // requireAdmin's lookup and nothing more: no password read, no INSERT.
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockVerifyPassword).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockLogAction).not.toHaveBeenCalled();
  });
});

describe("POST /api/v3/admin/staff-invites — super_admin account protection", () => {
  it("refuses to invite an existing super_admin's email into a lower role (would silently demote them on accept)", async () => {
    queueRole("admin"); // caller: a plain admin, not super_admin
    queueAdminPassword();
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 9, role: "super_admin" }],
    }); // existingUser lookup finds the super_admin

    const res = await POST(
      postRequest({ email: "root@example.com", role: "admin" }),
    );

    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toMatch(/cannot be modified/i);
    // Stops immediately: no pending-invite check, no INSERT, no email, no log.
    // Three queries ran: requireAdmin's role lookup, the re-auth password
    // lookup, and the existingUser lookup. No CREATE TABLE: the route no
    // longer runs staff_invites' DDL per request (AUDIT-013#schema-02).
    expect(mockQuery).toHaveBeenCalledTimes(3);
    expect(mockLogAction).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("still allows inviting an existing non-super_admin account (the guard only blocks super_admin targets)", async () => {
    queueRole("super_admin", 1);
    queueAdminPassword();
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 9, role: "moderator" }] }); // existingUser
    mockQuery.mockResolvedValueOnce({ rows: [] }); // existingInvite (none pending)
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 501 }] }); // INSERT ... RETURNING id
    mockQuery.mockResolvedValueOnce({
      rows: [{ name: "Root", email: "root@example.com" }],
    }); // inviterRes

    const res = await POST(
      postRequest({ email: "mod@example.com", role: "admin" }),
    );

    expect(res.status).toBe(200);
    expect(mockLogAction).toHaveBeenCalledWith(
      1,
      9,
      "staff_invite_sent",
      expect.stringContaining("mod@example.com"),
      "127.0.0.1",
    );
  });
});

describe("POST /api/v3/admin/staff-invites — invite lifecycle", () => {
  it("rejects when the target already holds that exact role", async () => {
    queueRole("admin");
    queueAdminPassword();
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 9, role: "moderator" }] });

    const res = await POST(
      postRequest({ email: "mod@example.com", role: "moderator" }),
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/already holds that role/i);
  });

  it("rejects a duplicate pending invite for the same email", async () => {
    queueRole("admin");
    queueAdminPassword();
    mockQuery.mockResolvedValueOnce({ rows: [] }); // existingUser: no account yet
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 42 }] }); // existingInvite: pending

    const res = await POST(
      postRequest({ email: "new@example.com", role: "support" }),
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/already pending/i);
  });

  it("looks up the account and the pending invite by lower(email), the form the unique index compares", async () => {
    // A legacy row stored as Root@Example.com is missed by `email = $1`, which
    // skipped the super_admin guard, the same-role check and the duplicate
    // invite check. The real match is proven in
    // tests/integration/email-case-lookup.test.ts.
    queueRole("admin", 1);
    queueAdminPassword();
    mockQuery.mockResolvedValueOnce({ rows: [] }); // existingUser
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 42 }] }); // existingInvite

    const res = await POST(
      postRequest({ email: "root@example.com", role: "support" }),
    );
    expect(res.status).toBe(400);

    const [userSql, userParams] = mockQuery.mock.calls[2] as [
      string,
      unknown[],
    ];
    expect(userSql).toMatch(/FROM users\s+WHERE\s+LOWER\(email\)\s*=\s*\$1/i);
    expect(userParams).toEqual(["root@example.com"]);
    const [inviteSql, inviteParams] = mockQuery.mock.calls[3] as [
      string,
      unknown[],
    ];
    expect(inviteSql).toMatch(
      /FROM staff_invites\s+WHERE\s+LOWER\(email\)\s*=\s*\$1/i,
    );
    expect(inviteParams).toEqual(["root@example.com"]);
  });

  it("creates the invite, stores only the hashed token, and audit-logs the action", async () => {
    queueRole("admin", 1);
    queueAdminPassword();
    mockQuery.mockResolvedValueOnce({ rows: [] }); // existingUser: no account
    mockQuery.mockResolvedValueOnce({ rows: [] }); // existingInvite: none pending
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 501 }] }); // INSERT ... RETURNING id
    mockQuery.mockResolvedValueOnce({
      rows: [{ name: "Root Admin", email: "root@example.com" }],
    }); // inviterRes

    const res = await POST(
      postRequest({ email: "New@Example.com ", role: "support" }),
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.inviteId).toBe(501);

    // Email is normalized (trimmed + lowercased) before storage.
    // Index 4, not 3: the re-auth password lookup runs between requireAdmin
    // and the existingUser lookup.
    const insertCall = mockQuery.mock.calls[4];
    expect(insertCall[0]).toContain("INSERT INTO staff_invites");
    const [tokenHash, storedEmail, storedRole] = insertCall[1] as string[];
    expect(storedEmail).toBe("new@example.com");
    expect(storedRole).toBe("support");
    // The same statement clears this address's lapsed, unaccepted invites, so
    // re-inviting someone also clears the Overview's expired-invite warning.
    // What Postgres deletes is proven in tests/integration/staff-invites.test.ts.
    expect(insertCall[0]).toMatch(
      /DELETE FROM staff_invites\s+WHERE LOWER\(email\) = \$2 AND accepted_at IS NULL AND expires_at <= NOW\(\)/,
    );
    // 64 hex chars = SHA-256 digest, never the raw mailed token.
    expect(tokenHash).toMatch(/^[a-f0-9]{64}$/);

    // The link mailed to the invitee carries the plaintext token, whose
    // hash must match what was persisted — proving the DB never stores
    // the plaintext value itself.
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    const emailArgs = mockSendEmail.mock.calls[0][0] as {
      to: string;
      text: string;
    };
    expect(emailArgs.to).toBe("new@example.com");
    const linkMatch = emailArgs.text.match(/staff-invite\/([a-f0-9]{64})/);
    expect(linkMatch).not.toBeNull();
    const plaintextToken = linkMatch![1];
    expect(plaintextToken).not.toBe(tokenHash);
    expect(hashStaffInviteToken(plaintextToken)).toBe(tokenHash);

    expect(mockLogAction).toHaveBeenCalledWith(
      1,
      null,
      "staff_invite_sent",
      'Invited new@example.com to staff role "support"',
      "127.0.0.1",
    );
  });

  // The invite token grants a staff role to whoever redeems it, so its link
  // must not follow the APP_URL row an admin can save.
  it("builds the invite link from the environment, never the saved APP_URL", async () => {
    const savedEnv = process.env.APP_URL;
    process.env.APP_URL = "https://scanner.example.org";
    try {
      queueRole("admin", 1);
      queueAdminPassword();
      mockQuery.mockResolvedValueOnce({ rows: [] }); // existingUser
      mockQuery.mockResolvedValueOnce({ rows: [] }); // existingInvite
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 501 }] }); // INSERT
      mockQuery.mockResolvedValueOnce({ rows: [] }); // inviterRes

      const res = await POST(
        postRequest({ email: "new@example.com", role: "support" }),
      );
      expect(res.status).toBe(200);

      const sent = mockSendEmail.mock.calls[0][0] as {
        text: string;
        html: string;
      };
      const link = sent.text
        .split(/\s+/)
        .find((word) => word.includes("/staff-invite/"));
      expect(link).toBeDefined();
      const inviteUrl = new URL(link!);
      expect(inviteUrl.origin).toBe("https://scanner.example.org");
      expect(inviteUrl.pathname).toMatch(/^\/staff-invite\/[a-f0-9]{64}$/);
      expect(sent.text + sent.html).not.toContain("evil.example");
    } finally {
      if (savedEnv === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = savedEnv;
    }
  });

  it("does not fail the request if the invite email fails to send", async () => {
    queueRole("admin", 1);
    queueAdminPassword();
    mockQuery.mockResolvedValueOnce({ rows: [] }); // existingUser
    mockQuery.mockResolvedValueOnce({ rows: [] }); // existingInvite
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 501 }] }); // INSERT
    mockQuery.mockResolvedValueOnce({ rows: [] }); // inviterRes
    mockSendEmail.mockRejectedValueOnce(new Error("smtp down"));

    const res = await POST(
      postRequest({ email: "new@example.com", role: "support" }),
    );
    expect(res.status).toBe(200);
  });
});

describe("GET /api/v3/admin/staff-invites — authorization", () => {
  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
    // requireAdmin returns before any table lookup runs.
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a moderator (below the admin tier requireAdmin enforces)", async () => {
    queueRole("moderator");
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("rejects a support account", async () => {
    queueRole("support");
    const res = await GET();
    expect(res.status).toBe(401);
  });
});

describe("GET /api/v3/admin/staff-invites — listing", () => {
  it("returns every unaccepted invite, expired ones flagged, for an admin", async () => {
    // Expired rows used to be filtered out, so the Overview counted them as
    // a warning that no screen could show or clear.
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 8,
          email: "pending@example.com",
          role: "support",
          created_at: "2026-08-18T00:00:00.000Z",
          expires_at: "2026-08-25T00:00:00.000Z",
          expired: false,
          invited_by_name: "Root Admin",
          invited_by_email: "root@example.com",
        },
        {
          id: 7,
          email: "lapsed@example.com",
          role: "ops",
          created_at: "2026-08-01T00:00:00.000Z",
          expires_at: "2026-08-08T00:00:00.000Z",
          expired: true,
          invited_by_name: "Root Admin",
          invited_by_email: "root@example.com",
        },
      ],
    });

    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(
      json.invites.map((i: { email: string; expired: boolean }) => [
        i.email,
        i.expired,
      ]),
    ).toEqual([
      ["pending@example.com", false],
      ["lapsed@example.com", true],
    ]);

    const selectCall = mockQuery.mock.calls[1];
    expect(selectCall[0]).toContain("FROM staff_invites");
    expect(selectCall[0]).toContain("accepted_at IS NULL");
    expect(selectCall[0]).not.toContain("expires_at > NOW()");
    // The flag is computed by the database clock, not the browser's.
    expect(selectCall[0]).toContain("expires_at <= NOW() AS expired");
    // A tie-breaker, so two invites sent in the same instant keep an order.
    expect(selectCall[0]).toMatch(/ORDER BY si\.created_at DESC, si\.id DESC/);
  });

  it("returns an empty list when nothing is pending", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // no pending invites

    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.invites).toEqual([]);
  });
});

describe("DELETE /api/v3/admin/staff-invites — authorization", () => {
  it("requires authentication", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await DELETE(deleteRequest({ id: 7 }));
    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a moderator (below the admin tier requireAdmin enforces)", async () => {
    queueRole("moderator");
    const res = await DELETE(deleteRequest({ id: 7 }));
    expect(res.status).toBe(401);
    expect(mockLogAction).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/v3/admin/staff-invites — revoke", () => {
  it("rejects a missing or non-numeric invite id", async () => {
    queueRole("admin");
    const res = await DELETE(deleteRequest({ id: "not-a-number" }));
    expect(res.status).toBe(400);
    // Only requireAdmin's own lookup ran; no table touch, no delete.
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockLogAction).not.toHaveBeenCalled();
  });

  it("deletes a pending invite row and audit-logs the revoke", async () => {
    queueRole("admin", 1);
    mockQuery.mockResolvedValueOnce({
      rows: [{ email: "pending@example.com", role: "support" }],
    }); // DELETE ... RETURNING

    const res = await DELETE(deleteRequest({ id: 7 }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({ success: true, id: 7 });

    // The revoke only ever removes a still-pending row.
    const deleteCall = mockQuery.mock.calls[1];
    expect(deleteCall[0]).toContain("DELETE FROM staff_invites");
    expect(deleteCall[0]).toContain("accepted_at IS NULL");
    expect(deleteCall[1]).toEqual([7]);

    expect(mockLogAction).toHaveBeenCalledWith(
      1,
      null,
      "staff_invite_revoked",
      expect.stringContaining("pending@example.com"),
      "127.0.0.1",
    );
  });

  it("returns 404 when no pending invite matches that id", async () => {
    queueRole("admin");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // DELETE matched nothing

    const res = await DELETE(deleteRequest({ id: 999 }));
    expect(res.status).toBe(404);
    expect(mockLogAction).not.toHaveBeenCalled();
  });
});
