import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { makeHeaderStore } from "../_test-harness";

/**
 * Route-level tests for POST /api/v3/auth/forgot-password.
 *
 * Mocked at the network/database boundary only (see tests/README.md): the
 * pg pool and outbound email sends. checkRateLimit and the token hashing
 * (sha256, real node:crypto) run for real against the mocked pool.
 *
 * The route's whole point is not revealing whether an email exists, so the
 * central test here compares the full response (status + body) for an
 * unknown email against a known one.
 */

const queries: { sql: string; params: unknown[] }[] = [];
const rateLimitCounts = new Map<string, number>();

const knownUsers = new Map<string, { id: number; totp_enabled: boolean }>();
let tokenDeleteCalls: unknown[][] = [];
let tokenInsertCalls: unknown[][] = [];
// Admin overrides the route's rate limits should resolve through, exactly as a
// real system_settings row would.
let systemSettingsRows: { key: string; value: string }[] = [];

const mockQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
  const s = sql.trim();
  queries.push({ sql: s, params });

  if (s.startsWith("DELETE FROM rate_limits")) return { rows: [] };
  if (s.startsWith("INSERT INTO rate_limits")) {
    const key = params[0] as string;
    // rate_limits.key is VARCHAR(255), and Postgres refuses a longer value
    // rather than truncating it.
    if (key.length > 255) {
      throw new Error("value too long for type character varying(255)");
    }
    if ((rateLimitCounts.get(key) ?? 0) >= (params[2] as number)) {
      return { rows: [] };
    }
    const next = (rateLimitCounts.get(key) ?? 0) + 1;
    rateLimitCounts.set(key, next);
    return { rows: [{ count: String(next) }] };
  }
  if (s.startsWith("SELECT key, value FROM system_settings"))
    return { rows: systemSettingsRows };
  // Keyed by the address as stored and compared as Postgres would: `email =
  // $1` is exact, so a stored capital stays invisible to it, and only the
  // LOWER form folds case.
  if (s.includes("totp_enabled FROM users")) {
    const wanted = params[0] as string;
    const foldsCase = s.includes("WHERE LOWER(email) = LOWER($1)");
    for (const [stored, row] of knownUsers) {
      if (
        stored === wanted ||
        (foldsCase && stored.toLowerCase() === wanted.toLowerCase())
      ) {
        return { rows: [{ email: stored, ...row }] };
      }
    }
    return { rows: [] };
  }
  if (s.startsWith("DELETE FROM password_reset_tokens WHERE user_id = $1")) {
    tokenDeleteCalls.push(params);
    return { rows: [] };
  }
  if (s.startsWith("INSERT INTO password_reset_tokens")) {
    tokenInsertCalls.push(params);
    return { rows: [] };
  }
  return { rows: [] };
});

// Statements run on a connected client, tagged with which client, so a test
// can see which of them ran together in one transaction.
const clientStatements: { client: number; sql: string; params: unknown[] }[] =
  [];
let clientCount = 0;
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (sql: string, params?: unknown[]) => mockQuery(sql, params),
    connect: async () => {
      clientCount += 1;
      const client = clientCount;
      return {
        query: (sql: string, params: unknown[] = []) => {
          clientStatements.push({ client, sql: sql.trim(), params });
          return mockQuery(sql, params);
        },
        release: () => {},
      };
    },
  },
}));

const { store: headerStore, state: headerState } = makeHeaderStore();
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => headerStore),
  cookies: vi.fn(async () => ({
    get: () => undefined,
    set: () => {},
    delete: () => {},
  })),
}));

const mockSendEmail = vi.fn(async (_params: unknown) => {});
vi.mock("@/lib/email/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/email")>();
  return {
    ...actual,
    sendEmail: (params: unknown) => mockSendEmail(params),
  };
});

const { invalidateSettingsCache } = await import("@/lib/config/runtime-config");
const { POST } = await import("@/app/api/internal/auth/forgot-password/route");

/** The per-address reset bucket: a digest of the address, never the address. */
const emailKey = (email: string) =>
  `forgot-email:${createHash("sha256").update(email.trim().toLowerCase()).digest("hex")}`;

function forgotRequest(body: unknown) {
  return new NextRequest("http://localhost/api/v3/auth/forgot-password", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(async () => {
  // Drain any queueMicrotask/setImmediate email sends left pending by the
  // previous test before resetting mocks.
  await new Promise((resolve) => setImmediate(resolve));
  mockQuery.mockClear();
  mockSendEmail.mockClear();
  queries.length = 0;
  clientStatements.length = 0;
  rateLimitCounts.clear();
  headerState.clear();
  headerState.set("x-forwarded-for", "203.0.113.11");
  knownUsers.clear();
  tokenDeleteCalls = [];
  tokenInsertCalls = [];
  systemSettingsRows = [];
  invalidateSettingsCache();
});

describe("POST /api/v3/auth/forgot-password", () => {
  it("rejects a missing email", async () => {
    const res = await POST(forgotRequest({}));
    expect(res.status).toBe(400);
  });

  it("rejects a malformed email", async () => {
    const res = await POST(forgotRequest({ email: "not-an-email" }));
    expect(res.status).toBe(400);
  });

  // The per-address bucket key used to carry the address itself, so anything
  // past 242 characters overflowed rate_limits.key and answered 500, writing
  // an error-log row every time.
  it("refuses an address longer than any mailbox can be with a 400, before any limiter writes", async () => {
    const res = await POST(forgotRequest({ email: "a".repeat(300) + "@x.io" }));

    expect(res.status).toBe(400);
    expect(
      queries.some(
        (q) =>
          q.sql.startsWith("INSERT INTO rate_limits") &&
          q.params[0] !== "forgot:203.0.113.11",
      ),
    ).toBe(false);
  });

  it("serves a long address that is still a possible one", async () => {
    const email = "a".repeat(240) + "@example.com"; // 252 characters

    const res = await POST(forgotRequest({ email }));

    expect(res.status).toBe(200);
    const keys = queries
      .filter((q) => q.sql.startsWith("INSERT INTO rate_limits"))
      .map((q) => q.params[0] as string);
    expect(keys).toContain(emailKey(email));
    // Hashed, so the table holds no address and every key has one length.
    expect(keys.some((k) => k.includes("@"))).toBe(false);
  });

  it("returns the exact same response for an unknown email as for a known one, and only creates a token for the real account", async () => {
    knownUsers.set("account-owner@example.com", {
      id: 55,
      totp_enabled: false,
    });

    const unknownRes = await POST(
      forgotRequest({ email: "nobody@example.com" }),
    );
    const unknownJson = await unknownRes.json();
    expect(tokenInsertCalls).toHaveLength(0);

    const knownRes = await POST(
      forgotRequest({ email: "account-owner@example.com" }),
    );
    const knownJson = await knownRes.json();

    expect(unknownRes.status).toBe(knownRes.status);
    expect(unknownJson).toEqual(knownJson);
    expect(tokenInsertCalls).toHaveLength(1);
  });

  it("stores a hashed token, never the raw one, for a known email", async () => {
    knownUsers.set("account-owner@example.com", {
      id: 55,
      totp_enabled: false,
    });

    await POST(forgotRequest({ email: "account-owner@example.com" }));

    expect(tokenInsertCalls).toHaveLength(1);
    const [userId, tokenHash] = tokenInsertCalls[0];
    expect(userId).toBe(55);
    expect(tokenHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("deletes any pre-existing reset tokens for the account before issuing a new one", async () => {
    knownUsers.set("account-owner@example.com", {
      id: 55,
      totp_enabled: false,
    });

    await POST(forgotRequest({ email: "account-owner@example.com" }));

    expect(tokenDeleteCalls).toEqual([[55]]);
  });

  // Two requests for the same account used to interleave their DELETE and
  // INSERT as separate autocommit statements, leaving two live reset links.
  // Replacing the token is one transaction, serialised per account, so the
  // second request's DELETE sees the first one's row.
  it("replaces the account's reset token in one transaction serialised per account", async () => {
    knownUsers.set("account-owner@example.com", {
      id: 55,
      totp_enabled: false,
    });

    await POST(forgotRequest({ email: "account-owner@example.com" }));

    expect(
      queries.filter((q) => /password_reset_tokens/.test(q.sql)),
    ).toHaveLength(2);
    const tokenStatement = clientStatements.find((q) =>
      /password_reset_tokens/.test(q.sql),
    );
    expect(tokenStatement).toBeDefined();
    const tx = clientStatements.filter(
      (q) => q.client === tokenStatement?.client,
    );
    expect(tx.map((q) => q.sql)).toEqual([
      "BEGIN",
      "SELECT pg_advisory_xact_lock(hashtext($1))",
      "DELETE FROM password_reset_tokens WHERE user_id = $1",
      "INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)",
      "COMMIT",
    ]);
    expect(tx[1].params).toEqual(["password-reset-token:55"]);
  });

  it("serves an account whose stored address predates the new-address rule", async () => {
    knownUsers.set("admin@localhost", { id: 56, totp_enabled: false });

    const res = await POST(forgotRequest({ email: "admin@localhost" }));

    expect(res.status).toBe(200);
    expect(tokenInsertCalls).toHaveLength(1);
  });

  it("queues the reset email for a known account", async () => {
    knownUsers.set("account-owner@example.com", {
      id: 55,
      totp_enabled: false,
    });

    await POST(forgotRequest({ email: "account-owner@example.com" }));
    await Promise.resolve();
    await new Promise((resolve) => setImmediate(resolve));

    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(mockSendEmail.mock.calls[0][0]).toMatchObject({
      to: "account-owner@example.com",
    });
  });

  // Against Postgres: tests/integration/email-lower-lookups.test.ts.
  describe("an account stored in mixed case", () => {
    const flushMail = async () => {
      await Promise.resolve();
      await new Promise((resolve) => setImmediate(resolve));
    };

    it("issues a reset", async () => {
      knownUsers.set("Legacy.Owner@Example.com", {
        id: 57,
        totp_enabled: false,
      });

      await POST(forgotRequest({ email: "legacy.owner@example.com" }));

      expect(tokenInsertCalls).toHaveLength(1);
      expect(tokenInsertCalls[0]).toContain(57);
    });

    // The lookup no longer guarantees that what was typed is what is stored,
    // so the mail has to name the row. A link sent to the typed spelling
    // would go to an address the account never proved it owns.
    it("mails the address on file, not the spelling that was typed", async () => {
      knownUsers.set("Legacy.Owner@Example.com", {
        id: 57,
        totp_enabled: false,
      });

      await POST(forgotRequest({ email: "LEGACY.owner@example.COM" }));
      await flushMail();

      expect(mockSendEmail).toHaveBeenCalledTimes(1);
      expect(mockSendEmail.mock.calls[0][0]).toMatchObject({
        to: "Legacy.Owner@Example.com",
      });
    });

    it("reads one row with getUserByEmail's comparison", async () => {
      await POST(forgotRequest({ email: "Someone@Example.com" }));

      const read = queries.find((q) =>
        q.sql.includes("totp_enabled FROM users"),
      );
      expect(read?.sql).toContain("WHERE LOWER(email) = LOWER($1)");
      expect(read?.sql).toContain("ORDER BY (email = $1) DESC, id");
      expect(read?.sql).toContain("LIMIT 1");
      expect(read?.params).toEqual(["someone@example.com"]);
    });
  });

  describe("the link's origin", () => {
    const saved = process.env.APP_URL;
    afterEach(() => {
      if (saved === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = saved;
    });

    async function sentText(): Promise<string> {
      knownUsers.set("account-owner@example.com", {
        id: 55,
        totp_enabled: false,
      });
      await POST(forgotRequest({ email: "account-owner@example.com" }));
      await Promise.resolve();
      await new Promise((resolve) => setImmediate(resolve));
      return (mockSendEmail.mock.calls[0][0] as { text: string }).text;
    }

    // The build-time APP_URL constant was fixed when this module loaded; a
    // self-hosted container sets its own URL afterwards, at runtime.
    it("is the URL the running process was given, not the build-time one", async () => {
      process.env.APP_URL = "https://scanner.example.org";
      expect(await sentText()).toContain(
        "https://scanner.example.org/reset-password?token=",
      );
    });

    // Any admin can save the row. If the link followed it, an admin could
    // save a domain they own, ask this public endpoint for the super admin's
    // address, and collect the token when the link was clicked.
    it("ignores a URL saved in the admin settings", async () => {
      process.env.APP_URL = "https://scanner.example.org";
      systemSettingsRows = [{ key: "APP_URL", value: "https://evil.example" }];
      const text = await sentText();
      expect(text).toContain(
        "https://scanner.example.org/reset-password?token=",
      );
      expect(text).not.toContain("evil.example");
    });

    it("states the lifetime the link was really given", async () => {
      systemSettingsRows = [{ key: "PASSWORD_RESET_HOURS", value: "6" }];
      expect(await sentText()).toContain("6 hours");
    });
  });

  it("does not send an email for an unknown account", async () => {
    await POST(forgotRequest({ email: "nobody@example.com" }));
    await Promise.resolve();
    await new Promise((resolve) => setImmediate(resolve));

    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("rate limits repeated requests from the same IP", async () => {
    rateLimitCounts.set("forgot:203.0.113.11", 3); // maxAttempts is 3 -> next call denied

    const res = await POST(
      forgotRequest({ email: "account-owner@example.com" }),
    );

    expect(res.status).toBe(429);
    expect(tokenInsertCalls).toHaveLength(0);
  });

  it("rate limits repeated requests for the same email across different IPs", async () => {
    knownUsers.set("account-owner@example.com", {
      id: 55,
      totp_enabled: false,
    });
    rateLimitCounts.set(emailKey("account-owner@example.com"), 3); // maxAttempts is 3

    const res = await POST(
      forgotRequest({ email: "Account-Owner@Example.com" }),
    );

    expect(res.status).toBe(429);
    expect(tokenInsertCalls).toHaveLength(0);
  });

  // AUDIT-014#magic-08: this bucket was two inline literals, so an operator
  // tightening every limiter in the admin panel during a reset flood left the
  // per-email counter at its compiled value.
  it("resolves the per-email reset cap from the admin setting, not a compiled literal", async () => {
    systemSettingsRows = [
      { key: "RATE_LIMIT_FORGOT_PASSWORD_EMAIL_ATTEMPTS", value: "1" },
    ];
    invalidateSettingsCache();
    knownUsers.set("account-owner@example.com", {
      id: 55,
      totp_enabled: false,
    });
    // One prior attempt is under the shipped cap of 3, but at the admin's
    // tightened cap of 1 the next request must be refused.
    rateLimitCounts.set(emailKey("account-owner@example.com"), 1);

    const res = await POST(
      forgotRequest({ email: "account-owner@example.com" }),
    );

    expect(res.status).toBe(429);
    expect(tokenInsertCalls).toHaveLength(0);
  });

  it("checks the IP rate limit before even parsing the request body", async () => {
    rateLimitCounts.set("forgot:203.0.113.11", 3);

    // A malformed body would normally 400 on parseBody/Validate.email, but
    // the IP rate limit check runs first in the route, so this must still
    // be a 429, not a 400.
    const res = await POST(
      new NextRequest("http://localhost/api/v3/auth/forgot-password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "not-an-email" }),
      }),
    );

    expect(res.status).toBe(429);
  });
});
