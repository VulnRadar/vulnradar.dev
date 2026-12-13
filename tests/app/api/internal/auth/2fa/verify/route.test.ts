import {
  describe,
  it,
  expect,
  afterEach,
  beforeAll,
  beforeEach,
  vi,
} from "vitest";
import { NextRequest } from "next/server";
import {
  makeCookieStore,
  makeHeaderStore,
  computeTotpCode,
  defaultSessionRow,
} from "../../_test-harness";

/**
 * Route-level tests for POST /api/v3/auth/2fa/verify.
 *
 * Mocked at the network/database boundary only: the pg pool and outbound
 * email. verifyTOTP, decryptApiKey/encryptApiKey, verifyPassword,
 * createSession, and upsertTrustedDevice all run for real against the
 * mocked pool.
 *
 * The backup-code path is the regression target called out in the task:
 * app/api/v3/auth/2fa/verify/route.ts compares the submitted code against
 * every stored backup-code hash via `Promise.all(storedHashes.map(hash =>
 * verifyPassword(...)))` and then `comparisons.indexOf(true)` to find the
 * match. A prior version of this comparison only checked index 0. The
 * "matches a backup code that is not the first one" test below is a
 * regression test for that fix.
 */

process.env.API_KEY_ENCRYPTION_KEY = "b".repeat(64);
delete process.env.AUTH_SECRET;

const queries: { sql: string; params: unknown[] }[] = [];
const rateLimitCounts = new Map<string, number>();

let userRow: {
  totp_secret: string | null;
  totp_enabled: boolean;
  backup_codes: string | null;
  two_factor_method: string;
} | null = null;
let totpLastCounter: string | null = null;
let userEmailRow: { email: string } | null = null;
let emailCodeCandidates: {
  id: number;
  code_salt: string;
  purpose?: "login" | "reauth" | "setup";
}[] = [];
let sessionRow: Record<string, unknown> | null = null;
let storedPasswordHash: string | null = null;
let emailCodeHashes: Record<number, string> = {};

let sessionInsertCalls: unknown[][] = [];
let backupCodesUpdateCalls: unknown[][] = [];
let totpCounterUpdateCalls: unknown[][] = [];
let deviceTrustInsertCalls: unknown[][] = [];
let emailCodeDeleteCalls: number[] = [];

/** Transaction statements and hash checks, in the order the route ran them. */
const events: string[] = [];
/** What the locked re-read answers, when a test needs it to differ. */
let lockedBackupCodes: string | null | undefined;

const mockQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
  const s = sql.trim();
  queries.push({ sql: s, params });
  if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(s)) events.push(s);

  if (s.startsWith("DELETE FROM rate_limits")) return { rows: [] };
  if (s.startsWith("INSERT INTO rate_limits")) {
    const key = params[0] as string;
    if ((rateLimitCounts.get(key) ?? 0) >= (params[2] as number)) {
      return { rows: [] };
    }
    const next = (rateLimitCounts.get(key) ?? 0) + 1;
    rateLimitCounts.set(key, next);
    return { rows: [{ count: String(next) }] };
  }
  if (s.includes("SELECT backup_codes FROM users WHERE id = $1 FOR UPDATE")) {
    const locked =
      lockedBackupCodes === undefined
        ? userRow?.backup_codes
        : lockedBackupCodes;
    return { rows: userRow ? [{ backup_codes: locked }] : [] };
  }
  if (
    s.includes("totp_secret, totp_enabled, backup_codes, two_factor_method")
  ) {
    return { rows: userRow ? [userRow] : [] };
  }
  if (s.startsWith("UPDATE users SET backup_codes = $1")) {
    backupCodesUpdateCalls.push(params);
    return { rows: [] };
  }
  if (
    s.startsWith("SELECT totp_last_counter FROM users WHERE id = $1 FOR UPDATE")
  ) {
    return { rows: [{ totp_last_counter: totpLastCounter }] };
  }
  if (s.startsWith("UPDATE users SET totp_last_counter = $1")) {
    totpCounterUpdateCalls.push(params);
    totpLastCounter = params[0] as string;
    return { rows: [] };
  }
  if (s.startsWith("SELECT id, code_salt, code_hash FROM email_2fa_codes")) {
    // code_hash comes in the same query (no per-row lookup), and only codes
    // of the purpose asked for ($2) are candidates, as in Postgres.
    return {
      rows: emailCodeCandidates
        .filter((c) => (c.purpose ?? "login") === params[1])
        .map((c) => ({ ...c, code_hash: emailCodeHashes[c.id] ?? null })),
    };
  }
  if (s.startsWith("DELETE FROM sessions WHERE expires_at")) {
    return { rows: [] };
  }
  if (s.includes("SELECT s.user_id")) {
    return { rows: sessionRow ? [sessionRow] : [] };
  }
  if (s.startsWith("SELECT password_hash FROM users WHERE id = $1")) {
    return { rows: [{ password_hash: storedPasswordHash }] };
  }
  if (s.startsWith("DELETE FROM email_2fa_codes WHERE id = $1 RETURNING id")) {
    const id = params[0] as number;
    emailCodeDeleteCalls.push(id);
    const before = emailCodeCandidates.length;
    emailCodeCandidates = emailCodeCandidates.filter((c) => c.id !== id);
    return { rows: emailCodeCandidates.length < before ? [{ id }] : [] };
  }
  if (s.startsWith("INSERT INTO sessions")) {
    sessionInsertCalls.push(params);
    return { rows: [] };
  }
  if (s === "SELECT email FROM users WHERE id = $1") {
    return { rows: userEmailRow ? [userEmailRow] : [] };
  }
  if (s.includes("FROM notification_preferences WHERE user_id"))
    return { rows: [] };
  if (s.startsWith("SELECT unsubscribe_token FROM users WHERE id")) {
    return { rows: [{ unsubscribe_token: null }] };
  }
  if (s.startsWith("INSERT INTO device_trust")) {
    deviceTrustInsertCalls.push(params);
    return { rows: [] };
  }
  return { rows: [] };
});

vi.mock("@/lib/database/db", () => ({
  default: {
    query: (sql: string, params?: unknown[]) => mockQuery(sql, params),
    connect: async () => ({
      query: (sql: string, params?: unknown[]) => mockQuery(sql, params),
      release: () => {},
    }),
  },
}));

const { store: cookieStore, state: cookieState } = makeCookieStore();
const { store: headerStore, state: headerState } = makeHeaderStore();

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStore),
  headers: vi.fn(async () => headerStore),
}));

const mockEmitAuditEvent = vi.fn();
vi.mock("@/lib/audit/record", () => ({
  emitAuditEvent: (...args: unknown[]) => mockEmitAuditEvent(...args),
}));

const mockSendEmail = vi.fn(async (_params: unknown) => {});
vi.mock("@/lib/email/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/email")>();
  return { ...actual, sendEmail: (params: unknown) => mockSendEmail(params) };
});

// The real comparison, logged, so a test can see where it ran relative to
// the transaction.
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    verifyPassword: async (
      ...args: Parameters<typeof actual.verifyPassword>
    ) => {
      events.push("verify:start");
      try {
        return await actual.verifyPassword(...args);
      } finally {
        events.push("verify:end");
      }
    },
  };
});

const { hashPassword } = await import("@/lib/auth/password-hash");
const { generateSecret } = await import("@/lib/auth/totp");
const { encryptApiKey } = await import("@/lib/auth/crypto");
const { invalidateSettingsCache } = await import("@/lib/config/runtime-config");
const {
  AUTH_2FA_PENDING_COOKIE,
  AUTH_SESSION_COOKIE_NAME,
  DEVICE_TRUST_COOKIE_NAME,
} = await import("@/lib/config/constants");
const { signPendingToken } = await import("@/lib/auth/pending-2fa");
const { STEP_UP_COOKIE, verifyReauthPassword } =
  await import("@/lib/auth/reauth");
const { POST } = await import("@/app/api/internal/auth/2fa/verify/route");

// What lib/auth/email-codes.ts stores: HMAC-SHA256 of "<salt>:<code>" under
// the server key (enc-13), here API_KEY_ENCRYPTION_KEY since AUTH_SECRET is
// unset in this suite.
async function keyedCodeDigest(salt: string, code: string) {
  const { createHmac } = await import("node:crypto");
  return createHmac("sha256", "b".repeat(64))
    .update(`${salt}:${code}`)
    .digest("hex");
}

async function emailCode(
  id: number,
  code: string,
  purpose: "login" | "reauth" | "setup",
) {
  const { randomBytes } = await import("node:crypto");
  const salt = randomBytes(32).toString("hex");
  emailCodeCandidates.push({ id, code_salt: salt, purpose });
  emailCodeHashes[id] = await keyedCodeDigest(salt, code);
}

// The verify route now derives the userId ONLY from a cryptographically-signed
// pending cookie (never the request body), so tests must present a real signed
// token, not the bare String(userId) the old forgeable contract accepted.
function signedPending(userId: number, ts: number = Date.now()): string {
  return signPendingToken({ userId, ts });
}

const TOTP_SECRET = generateSecret();
let backupCodeHashes: string[];
const BACKUP_CODES_PLAIN = [
  "AAAAA-BBBBB-CCCCC-DDDDD",
  "EEEEE-FFFFF-GGGGG-HHHHH",
  "IIIII-JJJJJ-KKKKK-LLLLL",
];

beforeAll(async () => {
  backupCodeHashes = await Promise.all(
    BACKUP_CODES_PLAIN.map((c) => hashPassword(c.replace(/-/g, ""))),
  );
}, 20_000);

function verifyRequest(
  body: unknown,
  cookies: Record<string, string> = {},
): NextRequest {
  return new NextRequest("http://localhost/api/v3/auth/2fa/verify", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: Object.entries(cookies)
        .map(([k, v]) => `${k}=${v}`)
        .join("; "),
    },
    body: JSON.stringify(body),
  });
}

beforeEach(async () => {
  // Drain any background setImmediate email sends left pending by the
  // previous test before resetting mocks, so a leftover callback can't
  // fire mid-test and inflate a call count assertion.
  await new Promise((resolve) => setImmediate(resolve));
  // Ten seconds into a 30-second TOTP step, with the clock held there. On the
  // real clock a code computed by the test could land one step before the
  // route checks it, which is a rare red build under parallel forks.
  vi.setSystemTime(new Date("2026-01-01T00:00:10Z"));
  mockQuery.mockClear();
  queries.length = 0;
  cookieState.clear();
  headerState.clear();
  headerState.set("user-agent", "vitest-agent");
  mockSendEmail.mockClear();
  rateLimitCounts.clear();
  sessionRow = null;
  storedPasswordHash = null;
  userRow = null;
  totpLastCounter = null;
  userEmailRow = { email: "user@example.com" };
  emailCodeCandidates = [];
  emailCodeHashes = {};
  sessionInsertCalls = [];
  backupCodesUpdateCalls = [];
  totpCounterUpdateCalls = [];
  deviceTrustInsertCalls = [];
  emailCodeDeleteCalls = [];
  events.length = 0;
  lockedBackupCodes = undefined;
  invalidateSettingsCache();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("POST /api/v3/auth/2fa/verify", () => {
  it.each([null, [], "123456", 7])(
    "answers a body that is not a JSON object (%j) with a 400, not a 500",
    async (body) => {
      const res = await POST(
        verifyRequest(body, { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) }),
      );
      expect(res.status).toBe(400);
      expect(queries).toEqual([]);
    },
  );

  it.each([
    { code: 123456 },
    { backupCode: 12345678 },
    { backupCode: ["ABCD-1234"] },
  ])(
    "answers a code that is not text (%j) with a 400, not a 500",
    async (body) => {
      const res = await POST(
        verifyRequest(body, { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) }),
      );
      expect(res.status).toBe(400);
      expect(queries).toEqual([]);
    },
  );

  it("rejects a request with neither a code nor a backup code", async () => {
    const res = await POST(
      verifyRequest(
        { userId: 1 },
        { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
      ),
    );
    expect(res.status).toBe(400);
  });

  it("rejects a request with no pending cookie at all (401, not a body-userId path)", async () => {
    const res = await POST(verifyRequest({ code: "123456" }));
    expect(res.status).toBe(401);
  });

  it("rejects a forged (unsigned) pending cookie -- the old bare String(userId)", async () => {
    // This is the core of the fix: a cookie the client made up (here the bare
    // victim id the old contract accepted) has no valid signature, so the
    // userId can't be trusted and the request is rejected.
    const res = await POST(
      verifyRequest(
        { userId: 2, code: "123456" },
        { [AUTH_2FA_PENDING_COOKIE]: "2" },
      ),
    );
    expect(res.status).toBe(401);
    expect(sessionInsertCalls).toHaveLength(0);
  });

  it("rejects when there is no pending cookie at all", async () => {
    const res = await POST(verifyRequest({ userId: 1, code: "123456" }));
    expect(res.status).toBe(401);
  });

  describe("TOTP (authenticator app)", () => {
    beforeEach(() => {
      userRow = {
        totp_secret: encryptApiKey(TOTP_SECRET),
        totp_enabled: true,
        backup_codes: JSON.stringify(backupCodeHashes),
        two_factor_method: "app",
      };
    });

    it("accepts a correct TOTP code and creates a real session", async () => {
      const code = computeTotpCode(TOTP_SECRET);
      const res = await POST(
        verifyRequest(
          { userId: 1, code },
          { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
        ),
      );
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(sessionInsertCalls).toHaveLength(1);
      expect(sessionInsertCalls[0][1]).toBe(1);
      expect(totpCounterUpdateCalls).toHaveLength(1);
      // The pending-2FA cookie is cleared on the response.
      const setCookie = res.headers.get("set-cookie") || "";
      expect(setCookie).toContain(AUTH_2FA_PENDING_COOKIE);
    });

    it("rejects an incorrect TOTP code", async () => {
      const wrongCode =
        computeTotpCode(TOTP_SECRET) === "000000" ? "111111" : "000000";
      const res = await POST(
        verifyRequest(
          { userId: 1, code: wrongCode },
          { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
        ),
      );
      expect(res.status).toBe(400);
      expect(sessionInsertCalls).toHaveLength(0);
    });

    it("rejects a reused TOTP code within the same 30-second step (replay prevention)", async () => {
      const step = String(BigInt(Math.floor(Date.now() / 1000 / 30)));
      totpLastCounter = step; // simulate this step already having been consumed
      const code = computeTotpCode(TOTP_SECRET);

      const res = await POST(
        verifyRequest(
          { userId: 1, code },
          { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
        ),
      );
      const json = await res.json();

      expect(res.status).toBe(400);
      expect(json.error).toMatch(/already used/i);
      expect(sessionInsertCalls).toHaveLength(0);
    });
  });

  describe("backup codes", () => {
    beforeEach(() => {
      userRow = {
        totp_secret: encryptApiKey(TOTP_SECRET),
        totp_enabled: true,
        backup_codes: JSON.stringify(backupCodeHashes),
        two_factor_method: "app",
      };
    });

    it("accepts a valid backup code and removes only that code", async () => {
      const res = await POST(
        verifyRequest(
          { userId: 1, backupCode: BACKUP_CODES_PLAIN[0] },
          { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
        ),
      );
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(backupCodesUpdateCalls).toHaveLength(1);
      const remaining = JSON.parse(backupCodesUpdateCalls[0][0] as string);
      expect(remaining).toHaveLength(2);
      expect(remaining).not.toContain(backupCodeHashes[0]);
    }, 15_000);

    // Regression test: the verify route checks a submitted backup code
    // against every stored hash via
    //   Promise.all(storedHashes.map(hash => verifyPassword(input, hash)))
    //   matchIndex = comparisons.indexOf(true)
    // A prior version of this only worked when the match happened to be at
    // index 0. This exercises a match at index 2 (the last of three) to
    // prove the comparison isn't silently only checking the first hash.
    it("matches a backup code that is not the first one in the stored list", async () => {
      const res = await POST(
        verifyRequest(
          { userId: 1, backupCode: BACKUP_CODES_PLAIN[2] },
          { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
        ),
      );
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      const remaining = JSON.parse(backupCodesUpdateCalls[0][0] as string);
      expect(remaining).toHaveLength(2);
      // The code at index 2 was removed; the other two (index 0 and 1) remain.
      expect(remaining).toContain(backupCodeHashes[0]);
      expect(remaining).toContain(backupCodeHashes[1]);
      expect(remaining).not.toContain(backupCodeHashes[2]);
    }, 15_000);

    it("rejects an unknown backup code and leaves the stored codes untouched", async () => {
      const res = await POST(
        verifyRequest(
          { userId: 1, backupCode: "ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ" },
          { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
        ),
      );
      expect(res.status).toBe(400);
      expect(backupCodesUpdateCalls).toHaveLength(0);
      expect(sessionInsertCalls).toHaveLength(0);
    }, 15_000);

    // perf-server-6: each comparison is a 128 MiB scrypt, and running them
    // under FOR UPDATE held the row lock and a pooled connection for all of
    // them. The lock is only for the re-read and the splice.
    it("compares every code before the transaction opens, never inside it", async () => {
      const res = await POST(
        verifyRequest(
          { backupCode: BACKUP_CODES_PLAIN[1] },
          { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
        ),
      );

      expect(res.status).toBe(200);
      const begin = events.indexOf("BEGIN");
      const commit = events.indexOf("COMMIT");
      expect(begin).toBeGreaterThan(-1);
      expect(commit).toBeGreaterThan(begin);
      const locked = events.slice(begin, commit);
      expect(locked).not.toContain("verify:start");
      expect(locked).not.toContain("verify:end");
      expect(events.filter((e) => e === "verify:start")).toHaveLength(3);
    }, 15_000);

    it("opens no transaction for a code that matches nothing", async () => {
      const res = await POST(
        verifyRequest(
          { backupCode: "ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ" },
          { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
        ),
      );
      expect(res.status).toBe(400);
      expect(events).not.toContain("BEGIN");
    }, 15_000);

    it("refuses a code another request consumed between the comparison and the lock", async () => {
      lockedBackupCodes = JSON.stringify([
        backupCodeHashes[1],
        backupCodeHashes[2],
      ]);
      const res = await POST(
        verifyRequest(
          { backupCode: BACKUP_CODES_PLAIN[0] },
          { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
        ),
      );
      expect(res.status).toBe(400);
      expect(backupCodesUpdateCalls).toHaveLength(0);
      expect(sessionInsertCalls).toHaveLength(0);
      expect(events).toContain("ROLLBACK");
      expect(events).not.toContain("COMMIT");
    }, 15_000);

    it("accepts a backup code typed with different casing and separators", async () => {
      const loose = BACKUP_CODES_PLAIN[1].toLowerCase().replace(/-/g, " ");
      const res = await POST(
        verifyRequest(
          { userId: 1, backupCode: loose },
          { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
        ),
      );
      expect(res.status).toBe(200);
    }, 15_000);
  });

  describe("email 2FA", () => {
    beforeEach(() => {
      userRow = {
        totp_secret: null,
        totp_enabled: true,
        backup_codes: null,
        two_factor_method: "email",
      };
    });

    it("accepts the matching emailed code and deletes it", async () => {
      const { randomBytes } = await import("node:crypto");
      const salt = randomBytes(32).toString("hex");
      const code = "654321";
      emailCodeCandidates = [{ id: 9, code_salt: salt }];
      emailCodeHashes = { 9: await keyedCodeDigest(salt, code) };

      const res = await POST(
        verifyRequest(
          { userId: 1, code },
          { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
        ),
      );
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(emailCodeDeleteCalls).toEqual([9]);
      expect(sessionInsertCalls).toHaveLength(1);
    });

    it("rejects an incorrect emailed code", async () => {
      const { randomBytes } = await import("node:crypto");
      const salt = randomBytes(32).toString("hex");
      emailCodeCandidates = [{ id: 9, code_salt: salt }];
      emailCodeHashes = { 9: await keyedCodeDigest(salt, "654321") };

      const res = await POST(
        verifyRequest(
          { userId: 1, code: "000000" },
          { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
        ),
      );
      expect(res.status).toBe(400);
      expect(sessionInsertCalls).toHaveLength(0);
    });

    // enc-13: an unkeyed sha256 of "<salt>:<code>" beside its salt is the
    // code to anyone who can read the row, so a row stored that way no
    // longer verifies. Codes live minutes; one issued before the deploy just
    // fails and the person asks for another.
    it("rejects a code whose row holds the old unkeyed digest", async () => {
      const { createHash, randomBytes } = await import("node:crypto");
      const salt = randomBytes(32).toString("hex");
      emailCodeCandidates = [{ id: 9, code_salt: salt }];
      emailCodeHashes = {
        9: createHash("sha256").update(`${salt}:654321`).digest("hex"),
      };

      const res = await POST(
        verifyRequest(
          { userId: 1, code: "654321" },
          { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
        ),
      );
      expect(res.status).toBe(400);
      expect(sessionInsertCalls).toHaveLength(0);
    });

    it("only asks for codes that have not expired", async () => {
      emailCodeCandidates = [];

      const res = await POST(
        verifyRequest(
          { userId: 1, code: "654321" },
          { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
        ),
      );

      expect(res.status).toBe(400);
      const lookup = queries.find((q) =>
        q.sql.startsWith(
          "SELECT id, code_salt, code_hash FROM email_2fa_codes",
        ),
      );
      expect(lookup!.sql).toContain("expires_at > NOW()");
    });

    it("refuses the same code the second time", async () => {
      await emailCode(9, "654321", "login");
      const request = () =>
        POST(
          verifyRequest(
            { userId: 1, code: "654321" },
            { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
          ),
        );

      expect((await request()).status).toBe(200);
      expect((await request()).status).toBe(400);
      expect(sessionInsertCalls).toHaveLength(1);
    });
  });

  it("rate limits repeated verify attempts for the same user", async () => {
    userRow = {
      totp_secret: encryptApiKey(TOTP_SECRET),
      totp_enabled: true,
      backup_codes: JSON.stringify(backupCodeHashes),
      two_factor_method: "app",
    };
    rateLimitCounts.set("2fa-verify:1:unknown", 5); // maxAttempts is 5 -> next call denied
    mockEmitAuditEvent.mockClear();

    const res = await POST(
      verifyRequest(
        { userId: 1, code: computeTotpCode(TOTP_SECRET) },
        { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
      ),
    );

    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(sessionInsertCalls).toHaveLength(0);
    // The registry's hour per account is what keeps a long run to one row.
    expect(mockEmitAuditEvent).toHaveBeenCalledWith({
      event: "security.two_factor_locked",
      targetUserId: 1,
      ip: "unknown",
      metadata: { method: "sign-in" },
    });
  });

  it("sets a device-trust cookie when rememberDevice is true", async () => {
    userRow = {
      totp_secret: encryptApiKey(TOTP_SECRET),
      totp_enabled: true,
      backup_codes: JSON.stringify(backupCodeHashes),
      two_factor_method: "app",
    };
    const code = computeTotpCode(TOTP_SECRET);

    const res = await POST(
      verifyRequest(
        { userId: 1, code, rememberDevice: true },
        { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
      ),
    );

    expect(res.status).toBe(200);
    expect(deviceTrustInsertCalls).toHaveLength(1);
    const setCookie = res.headers.get("set-cookie") || "";
    expect(setCookie).toContain(DEVICE_TRUST_COOKIE_NAME);
  });

  describe("Discord pending login", () => {
    it("rejects an expired Discord pending login", async () => {
      // Validly signed but stale ts -> rejected on freshness, not signature.
      const pending = signedPending(1, Date.now() - 6 * 60 * 1000);
      const res = await POST(
        verifyRequest({ code: "123456" }, { discord_pending_login: pending }),
      );
      expect(res.status).toBe(401);
      expect(sessionInsertCalls).toHaveLength(0);
    });

    it("accepts a valid TOTP code via a fresh Discord pending login", async () => {
      userRow = {
        totp_secret: encryptApiKey(TOTP_SECRET),
        totp_enabled: true,
        backup_codes: JSON.stringify(backupCodeHashes),
        two_factor_method: "app",
      };
      const pending = signedPending(1);
      const code = computeTotpCode(TOTP_SECRET);

      const res = await POST(
        verifyRequest({ code }, { discord_pending_login: pending }),
      );
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(sessionInsertCalls).toHaveLength(1);
    });
  });

  // email-send used to read the password cookie first and this route the
  // provider cookies first, so with both present the code went to one account
  // and was checked against another. Both take the newest first factor now.
  it("checks the code against the newest sign-in when a password and an OAuth pending cookie are both present", async () => {
    userRow = {
      totp_secret: null,
      totp_enabled: true,
      backup_codes: null,
      two_factor_method: "email",
    };
    await emailCode(9, "654321", "login");
    const now = Date.now();

    const res = await POST(
      verifyRequest(
        { code: "654321" },
        {
          [AUTH_2FA_PENDING_COOKIE]: signedPending(2, now - 60_000),
          oauth_pending_login: signedPending(1, now),
        },
      ),
    );

    expect(res.status).toBe(200);
    expect(sessionInsertCalls[0][1]).toBe(1);
    // Both pending cookies are expired on the way out, not only the one used.
    const cleared = res.headers.getSetCookie().join("\n");
    expect(cleared).toContain(`${AUTH_2FA_PENDING_COOKIE}=;`);
    expect(cleared).toContain("oauth_pending_login=;");
    expect(cleared).toContain("discord_pending_login=;");
  });

  // The other way round is the order this route used to get wrong: it took
  // the provider cookie whenever one was present, however stale, while
  // email-send mailed the password sign-in.
  it("checks the code against a newer password sign-in over an older OAuth one", async () => {
    userRow = {
      totp_secret: null,
      totp_enabled: true,
      backup_codes: null,
      two_factor_method: "email",
    };
    await emailCode(9, "654321", "login");
    const now = Date.now();

    const res = await POST(
      verifyRequest(
        { code: "654321" },
        {
          [AUTH_2FA_PENDING_COOKIE]: signedPending(2, now),
          oauth_pending_login: signedPending(1, now - 60_000),
        },
      ),
    );

    expect(res.status).toBe(200);
    expect(sessionInsertCalls[0][1]).toBe(2);
  });

  it("refuses a step-up code at the sign-in step", async () => {
    userRow = {
      totp_secret: null,
      totp_enabled: true,
      backup_codes: null,
      two_factor_method: "email",
    };
    await emailCode(9, "654321", "reauth");

    const res = await POST(
      verifyRequest(
        { code: "654321" },
        { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
      ),
    );
    expect(res.status).toBe(400);
    expect(emailCodeDeleteCalls).toEqual([]);
    expect(sessionInsertCalls).toHaveLength(0);
  });

  it("answers the rate limit in words, not 'minute(s)'", async () => {
    userRow = {
      totp_secret: encryptApiKey(TOTP_SECRET),
      totp_enabled: true,
      backup_codes: null,
      two_factor_method: "app",
    };
    rateLimitCounts.set("2fa-verify:1:unknown", 5);
    const res = await POST(
      verifyRequest(
        { code: "123456" },
        { [AUTH_2FA_PENDING_COOKIE]: signedPending(1) },
      ),
    );
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(
      /^Too many 2FA attempts\. Try again in (under a minute|a minute|\d+ minutes)\.$/,
    );
  });
});

describe("POST /api/v3/auth/2fa/verify { purpose: 'reauth' }", () => {
  function signIn(overrides: Record<string, unknown> = {}) {
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
    sessionRow = defaultSessionRow({ user_id: 3, ...overrides });
  }

  function stepUpCookieFrom(res: Response): string | undefined {
    const line = res.headers
      .getSetCookie()
      .find((c) => c.startsWith(`${STEP_UP_COOKIE}=`));
    return line?.slice(STEP_UP_COOKIE.length + 1).split(";")[0];
  }

  it("answers 401 without a session, even with a pending cookie", async () => {
    await emailCode(4, "111222", "reauth");
    const res = await POST(
      verifyRequest(
        { purpose: "reauth", code: "111222" },
        { [AUTH_2FA_PENDING_COOKIE]: signedPending(3) },
      ),
    );
    expect(res.status).toBe(401);
    expect(emailCodeDeleteCalls).toEqual([]);
  });

  it("is refused while impersonating", async () => {
    signIn({ impersonated_by: 99 });
    await emailCode(4, "111222", "reauth");
    const res = await POST(
      verifyRequest({ purpose: "reauth", code: "111222" }),
    );
    expect(res.status).toBe(403);
    expect(stepUpCookieFrom(res)).toBeUndefined();
  });

  it("answers a code that is not six digits with a 400", async () => {
    signIn();
    const res = await POST(verifyRequest({ purpose: "reauth", code: 111222 }));
    expect(res.status).toBe(400);
  });

  it("consumes the code once and sets a step-up the re-auth gate accepts for this session", async () => {
    signIn();
    await emailCode(4, "111222", "reauth");

    const res = await POST(
      verifyRequest({ purpose: "reauth", code: "111222" }),
    );
    expect(res.status).toBe(200);
    expect(emailCodeDeleteCalls).toEqual([4]);
    // A step-up is not a sign-in: no session is created.
    expect(sessionInsertCalls).toHaveLength(0);

    const line = res.headers
      .getSetCookie()
      .find((c) => c.startsWith(`${STEP_UP_COOKIE}=`))!;
    expect(line).toMatch(/HttpOnly/i);
    expect(line).toMatch(/SameSite=strict/i);
    expect(line).toMatch(/Max-Age=600/);

    cookieState.set(STEP_UP_COOKIE, stepUpCookieFrom(res)!);
    storedPasswordHash = null;
    const messages = { missing: "m", wrong: "w" };
    expect(await verifyReauthPassword(3, undefined, messages)).toEqual({
      ok: true,
    });
    // The same cookie on another session, or for another user, is nothing.
    expect(await verifyReauthPassword(4, undefined, messages)).toMatchObject({
      ok: false,
    });
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-2");
    expect(await verifyReauthPassword(3, undefined, messages)).toMatchObject({
      ok: false,
    });
  });

  it("refuses a sign-in code as a step-up", async () => {
    signIn();
    await emailCode(4, "111222", "login");

    const res = await POST(
      verifyRequest({ purpose: "reauth", code: "111222" }),
    );
    expect(res.status).toBe(400);
    expect(emailCodeDeleteCalls).toEqual([]);
    expect(stepUpCookieFrom(res)).toBeUndefined();
  });

  it("counts step-up guesses against the same per-user bucket as sign-in", async () => {
    signIn();
    rateLimitCounts.set("2fa-verify-user:3", 5);
    mockEmitAuditEvent.mockClear();
    const res = await POST(
      verifyRequest({ purpose: "reauth", code: "111222" }),
    );
    expect(res.status).toBe(429);
    expect(mockEmitAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "security.two_factor_locked",
        targetUserId: 3,
        metadata: { method: "step-up" },
      }),
    );
  });

  it("records nothing while the code is still being tried under the cap", async () => {
    signIn();
    rateLimitCounts.set("2fa-verify-user:3", 3);
    mockEmitAuditEvent.mockClear();
    await POST(verifyRequest({ purpose: "reauth", code: "111222" }));
    expect(mockEmitAuditEvent).not.toHaveBeenCalled();
  });
});
