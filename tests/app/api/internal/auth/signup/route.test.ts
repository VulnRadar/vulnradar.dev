import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { makeHeaderStore } from "../_test-harness";

/**
 * Route-level tests for POST /api/v3/auth/signup.
 *
 * Mocked at the network/database boundary only (see tests/README.md): the
 * pg pool, outbound email sends, and the outbound fetch calls to Gravatar
 * and Cloudflare Turnstile (both real network I/O). createUser,
 * hashPassword, analyzePassword, checkPasswordRequirements, and
 * checkRateLimit all run for real against the mocked pool.
 */

const queries: { sql: string; params: unknown[] }[] = [];
const rateLimitCounts = new Map<string, number>();
let existingUserRow: Record<string, unknown> | null = null;
let createdUserId = 100;
let insertedUserCalls: unknown[][] = [];
let verificationTokenInserts: unknown[][] = [];
// Admin overrides the route's rate limits should resolve through, exactly as a
// real system_settings row would.
let systemSettingsRows: { key: string; value: string }[] = [];
// When set, the users-by-email lookup rejects, as it does while the database
// is down or failing over.
let usersLookupError: Error | null = null;

const mockQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
  const s = sql.trim();
  queries.push({ sql: s, params });

  if (
    usersLookupError &&
    s.includes("WHERE LOWER(email) = $1") &&
    s.includes("password_hash")
  ) {
    throw usersLookupError;
  }

  if (s.startsWith("SELECT key, value FROM system_settings"))
    return { rows: systemSettingsRows };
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
  if (s.includes("WHERE LOWER(email) = $1") && s.includes("password_hash")) {
    return { rows: existingUserRow ? [existingUserRow] : [] };
  }
  if (s.startsWith("INSERT INTO users")) {
    insertedUserCalls.push(params);
    return {
      rows: [
        {
          id: createdUserId,
          email: (params[0] as string).toLowerCase().trim(),
          name: params[2] ?? null,
          plan: "free",
          beta_access: false,
          role: "user",
        },
      ],
    };
  }
  if (s.startsWith("DELETE FROM email_verification_tokens"))
    return { rows: [] };
  if (s.startsWith("INSERT INTO email_verification_tokens")) {
    verificationTokenInserts.push(params);
    return { rows: [] };
  }
  if (s.startsWith("INSERT INTO notification_preferences")) return { rows: [] };
  if (s.startsWith("UPDATE users SET avatar_url")) return { rows: [] };
  return { rows: [] };
});

vi.mock("@/lib/database/db", () => ({
  default: {
    query: (sql: string, params?: unknown[]) => mockQuery(sql, params),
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
  return { ...actual, sendEmail: (params: unknown) => mockSendEmail(params) };
});

let turnstileSuccess = true;
// How the siteverify call goes wrong, when it does: a timeout (what
// AbortSignal.timeout raises), an HTML error page in place of JSON, or a 5xx.
let turnstileFailure: "timeout" | "html" | "status" | null = null;
// Matched on the parsed host, not a substring of the URL, so a request to some
// other host that merely contains one of these names is never answered as it.
const GRAVATAR_HOST = "www.gravatar.com";
const TURNSTILE_HOST = "challenges.cloudflare.com";
function hostOf(input: unknown): string {
  try {
    return new URL(input instanceof Request ? input.url : String(input))
      .hostname;
  } catch {
    return "";
  }
}

const mockFetch = vi.fn(
  async (input: RequestInfo | URL, _init?: RequestInit) => {
    const host = hostOf(input);
    if (host === GRAVATAR_HOST) {
      return new Response(null, { status: 404 });
    }
    if (host === TURNSTILE_HOST) {
      if (turnstileFailure === "timeout") {
        throw new DOMException(
          "The operation was aborted due to timeout",
          "TimeoutError",
        );
      }
      if (turnstileFailure === "html") {
        return new Response("<html>502 Bad Gateway</html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }
      if (turnstileFailure === "status") {
        return new Response("upstream error", { status: 503 });
      }
      return new Response(JSON.stringify({ success: turnstileSuccess }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(null, { status: 404 });
  },
);
vi.stubGlobal("fetch", mockFetch);

// Faked at its own module boundary: what attachReferral writes is proved in
// tests/lib/referrals/attribution.test.ts and the integration tier. Here the
// question is only whether the route calls it, with what, and survives it.
const mockAttachReferral = vi.fn(async (_input: unknown) => {});
vi.mock("@/lib/referrals/attribution", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/referrals/attribution")>();
  return {
    ...actual,
    attachReferral: (input: unknown) => mockAttachReferral(input),
  };
});

const { invalidateSettingsCache } = await import("@/lib/config/runtime-config");
const { APP_NAME } = await import("@/lib/config/constants");
const { POST } = await import("@/app/api/internal/auth/signup/route");

const STRONG_PASSWORD = "Qx7#Lm2Wdftz9";

function postSignup(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest("http://localhost/api/v3/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

beforeEach(async () => {
  // Drain any background setImmediate email sends left pending by the
  // previous test before resetting mocks, so a leftover callback can't
  // fire mid-test and inflate a call count assertion.
  await new Promise((resolve) => setImmediate(resolve));
  mockQuery.mockClear();
  mockSendEmail.mockClear();
  mockFetch.mockClear();
  queries.length = 0;
  rateLimitCounts.clear();
  headerState.clear();
  headerState.set("x-forwarded-for", "203.0.113.7");
  existingUserRow = null;
  createdUserId = 100;
  insertedUserCalls = [];
  verificationTokenInserts = [];
  systemSettingsRows = [];
  usersLookupError = null;
  turnstileSuccess = true;
  turnstileFailure = null;
  invalidateSettingsCache();
});

/** The per-address signup bucket: a digest of the address, never the address. */
const emailKey = (email: string) =>
  `signup-email:${createHash("sha256").update(email.trim().toLowerCase()).digest("hex")}`;

describe("POST /api/v3/auth/signup", () => {
  it("rejects a missing name", async () => {
    const res = await POST(
      postSignup({ email: "alex@example.com", password: STRONG_PASSWORD }),
    );
    expect(res.status).toBe(400);
    expect(insertedUserCalls).toHaveLength(0);
  });

  it("rejects a missing email", async () => {
    const res = await POST(
      postSignup({ name: "Alex Morgan", password: STRONG_PASSWORD }),
    );
    expect(res.status).toBe(400);
  });

  it("refuses an address longer than any mailbox can be with a 400", async () => {
    const res = await POST(
      postSignup({
        name: "Alex Morgan",
        email: "a".repeat(300) + "@x.io",
        password: STRONG_PASSWORD,
      }),
    );
    expect(res.status).toBe(400);
    expect(insertedUserCalls).toHaveLength(0);
  });

  // The per-address bucket key used to carry the address itself, so a valid
  // address of 243 to 254 characters overflowed rate_limits.key and the
  // signup answered 500.
  it("signs up a long address that is still a possible one", async () => {
    const email = "a".repeat(240) + "@example.com"; // 252 characters

    const res = await POST(
      postSignup({ name: "Alex Morgan", email, password: STRONG_PASSWORD }),
    );

    expect(res.status).toBe(200);
    expect(insertedUserCalls).toHaveLength(1);
    const keys = queries
      .filter((q) => q.sql.startsWith("INSERT INTO rate_limits"))
      .map((q) => q.params[0] as string);
    expect(keys).toContain(emailKey(email));
    expect(keys.some((k) => k.includes("@"))).toBe(false);
  }, 20_000);

  it("rejects a malformed email", async () => {
    const res = await POST(
      postSignup({
        name: "Alex Morgan",
        email: "not-an-email",
        password: STRONG_PASSWORD,
      }),
    );
    expect(res.status).toBe(400);
  });

  it("rejects a password shorter than the configured minimum (12 chars)", async () => {
    const res = await POST(
      postSignup({
        name: "Alex Morgan",
        email: "alex.morgan@example.com",
        password: "Short1!",
      }),
    );
    expect(res.status).toBe(400);
    expect(insertedUserCalls).toHaveLength(0);
  });

  it("rejects a weak (low-entropy) password that passes the length floor", async () => {
    const res = await POST(
      postSignup({
        name: "Alex Morgan",
        email: "alex.morgan@example.com",
        // Long enough (>=12) but all-repeated-character -- low analyzePassword score.
        password: "aaaaaaaaaaaa",
      }),
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toMatch(/too weak/i);
    expect(insertedUserCalls).toHaveLength(0);
  });

  it("rejects a password that contains the user's own name", async () => {
    const res = await POST(
      postSignup({
        name: "Zorblaxx",
        email: "person@example.com",
        password: "Zorblaxx99$Kf",
      }),
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain("name");
    expect(insertedUserCalls).toHaveLength(0);
  });

  it("rejects a password that contains the user's own email local part", async () => {
    const res = await POST(
      postSignup({
        name: "Random Person",
        email: "thequickfox@example.com",
        password: "Thequickfox42$",
      }),
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain("email");
    expect(insertedUserCalls).toHaveLength(0);
  });

  it("rejects a password that contains the app name", async () => {
    const res = await POST(
      postSignup({
        name: "Random Person",
        email: "rand.person@example.com",
        password: `${APP_NAME}123$xy`,
      }),
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain(APP_NAME);
    expect(insertedUserCalls).toHaveLength(0);
  });

  // AUDIT-012#auth-09: signup used to answer 409 for a registered address and
  // 200 for an unregistered one, which enumerates accounts in one request per
  // address. The response must now be byte-identical either way, and the real
  // answer must go to the inbox instead.
  describe("duplicate email (account enumeration)", () => {
    it("answers a registered address with the same 200 body a new one gets, and creates nothing", async () => {
      existingUserRow = {
        id: 1,
        email: "alex.morgan@example.com",
        name: "Alex Morgan",
      };
      const res = await POST(
        postSignup({
          name: "Someone Else",
          email: "alex.morgan@example.com",
          password: STRONG_PASSWORD,
        }),
      );

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.requiresVerification).toBe(true);
      expect(insertedUserCalls).toHaveLength(0);
      expect(verificationTokenInserts).toHaveLength(0);
    });

    it("is indistinguishable from a fresh signup: same status and same body", async () => {
      const fresh = await POST(
        postSignup({
          name: "Alex Morgan",
          email: "alex.morgan@example.com",
          password: STRONG_PASSWORD,
        }),
      );
      const freshBody = await fresh.json();
      await new Promise((resolve) => setImmediate(resolve));

      existingUserRow = {
        id: 1,
        email: "taken@example.com",
        name: "Alex Morgan",
      };
      const duplicate = await POST(
        postSignup({
          name: "Alex Morgan",
          email: "taken@example.com",
          password: STRONG_PASSWORD,
        }),
      );
      const duplicateBody = await duplicate.json();

      expect(duplicate.status).toBe(fresh.status);
      expect(duplicateBody).toEqual(freshBody);
    });

    it("emails the existing account instead of creating a row, so a real owner is never stranded on a silent 200", async () => {
      existingUserRow = {
        id: 1,
        email: "alex.morgan@example.com",
        name: "Alex Morgan",
      };
      await POST(
        postSignup({
          name: "Someone Else",
          email: "alex.morgan@example.com",
          password: STRONG_PASSWORD,
        }),
      );

      // The notice is queued via setImmediate, like the verification email.
      await new Promise((resolve) => setImmediate(resolve));
      expect(mockSendEmail).toHaveBeenCalledTimes(1);
      const sent = mockSendEmail.mock.calls[0][0] as {
        to: string;
        subject: string;
        text: string;
      };
      expect(sent.to).toBe("alex.morgan@example.com");
      expect(sent.subject).toMatch(/tried to sign up/i);
      // It has to point the real owner somewhere useful, not just say "no".
      expect(sent.text).toContain("/login");
      expect(sent.text).toContain("/forgot-password");
    });

    // Whoever submitted the form may not own the address, so the notice is
    // in the language the existing account saved, never this request's.
    it("writes the notice in the existing account's language, not the form's", async () => {
      existingUserRow = {
        id: 1,
        email: "alex.morgan@example.com",
        name: "Alex Morgan",
      };
      const base = mockQuery.getMockImplementation()!;
      mockQuery.mockImplementation(async (sql: string, params?: unknown[]) =>
        sql === "SELECT locale FROM users WHERE id = $1" && params?.[0] === 1
          ? { rows: [{ locale: "de" }] }
          : base(sql, params),
      );
      try {
        await POST(
          postSignup(
            {
              name: "Someone Else",
              email: "alex.morgan@example.com",
              password: STRONG_PASSWORD,
            },
            { cookie: "vr_locale=fr", "accept-language": "fr-FR" },
          ),
        );
        await vi.waitFor(() => expect(mockSendEmail).toHaveBeenCalledTimes(1));
        const sent = mockSendEmail.mock.calls[0][0] as {
          locale: string;
          subject: string;
        };
        expect(sent.locale).toBe("de");
        expect(sent.subject).toBe(
          `Jemand wollte sich mit deiner E-Mail-Adresse bei ${APP_NAME} registrieren`,
        );
      } finally {
        mockQuery.mockImplementation(base);
      }
    });
  });

  it("answers 500 and creates nothing when the user lookup itself fails", async () => {
    // getUserByEmail used to swallow the error and return null, so a database
    // outage looked like "this address is new" and signup went on to insert.
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    usersLookupError = new Error("connection terminated unexpectedly");

    const res = await POST(
      postSignup({
        name: "Alex Morgan",
        email: "alex.morgan@example.com",
        password: STRONG_PASSWORD,
      }),
    );

    expect(res.status).toBe(500);
    expect(insertedUserCalls).toHaveLength(0);
    expect(verificationTokenInserts).toHaveLength(0);
    await new Promise((resolve) => setImmediate(resolve));
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it("creates the account on a valid signup and stores a hashed (not raw) verification token", async () => {
    const res = await POST(
      postSignup({
        name: "Alex Morgan",
        email: "alex.morgan@example.com",
        password: STRONG_PASSWORD,
      }),
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.requiresVerification).toBe(true);
    expect(insertedUserCalls).toHaveLength(1);
    // password_hash param (index 1) is a real scrypt hash, never the raw password.
    const storedHash = insertedUserCalls[0][1] as string;
    expect(storedHash).not.toBe(STRONG_PASSWORD);
    expect(storedHash.split(":")).toHaveLength(5);

    expect(verificationTokenInserts).toHaveLength(1);
    const [, tokenHash] = verificationTokenInserts[0] as [number, string];
    expect(tokenHash).toMatch(/^[a-f0-9]{64}$/); // sha256 hex digest, not a raw token

    // Verification email is queued via setImmediate.
    await new Promise((resolve) => setImmediate(resolve));
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });

  // verify-email refuses a token whose address the account no longer holds,
  // so a signup token that recorded no address could never verify anything.
  it("binds the verification token to the address it was mailed to", async () => {
    const res = await POST(
      postSignup({
        name: "Alex Morgan",
        email: " Alex.Morgan@Example.com ",
        password: STRONG_PASSWORD,
      }),
    );
    expect(res.status).toBe(200);

    const insert = queries.find((q) =>
      q.sql.startsWith("INSERT INTO email_verification_tokens"),
    );
    expect(insert?.sql).toMatch(/\(user_id, token_hash, expires_at, email\)/);
    expect(insert?.params[3]).toBe("alex.morgan@example.com");
  });

  // The address is normalised once and that one value is used everywhere.
  // The link used to be mailed to the raw body string while the token was
  // bound to its trimmed, lowercased form, so the account, the inbox and the
  // binding could each name a different string for the same person.
  it("uses one normalised address for the lookup, the account, the token and the mail", async () => {
    const res = await POST(
      postSignup({
        name: "Alex Morgan",
        email: "  Alex.Morgan@Example.COM ",
        password: STRONG_PASSWORD,
      }),
    );
    expect(res.status).toBe(200);
    await new Promise((resolve) => setImmediate(resolve));

    const lookup = queries.find(
      (q) =>
        q.sql.includes("WHERE LOWER(email) = $1") &&
        q.sql.includes("password_hash"),
    );
    expect(lookup?.params[0]).toBe("alex.morgan@example.com");
    expect(insertedUserCalls[0][0]).toBe("alex.morgan@example.com");
    expect(verificationTokenInserts[0][3]).toBe("alex.morgan@example.com");
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect((mockSendEmail.mock.calls[0][0] as { to: string }).to).toBe(
      "alex.morgan@example.com",
    );
  });

  it.each([
    "alex@morgan@example.com",
    "alex morgan@example.com",
    "alex@localhost",
  ])("refuses an address no mail could reach: %s", async (address) => {
    const res = await POST(
      postSignup({
        name: "Alex Morgan",
        email: address,
        password: STRONG_PASSWORD,
      }),
    );
    expect(res.status).toBe(400);
    expect(insertedUserCalls).toHaveLength(0);
    expect(verificationTokenInserts).toHaveLength(0);
  });

  describe("language", () => {
    const BODY = {
      name: "Alex Morgan",
      email: "alex.morgan@example.com",
      password: STRONG_PASSWORD,
    };

    function localeWrites() {
      return queries.filter((q) => q.sql.startsWith("UPDATE users SET locale"));
    }

    it("saves the language the site was switched to, ahead of what the browser asks for", async () => {
      await POST(
        postSignup(BODY, {
          cookie: "vr_locale=de",
          "accept-language": "fr-FR,fr;q=0.9",
        }),
      );

      // Saved on the account, so the resend and every later mail follow it.
      // It used to be read from the header alone and never written, so the
      // first mail ignored the switcher and every later one came out English.
      expect(localeWrites()).toHaveLength(1);
      expect(localeWrites()[0].params).toEqual(["de", 100]);

      await new Promise((resolve) => setImmediate(resolve));
      const sent = mockSendEmail.mock.calls[0][0] as { subject: string };
      expect(sent.subject).toBe(
        `Bestätige deine E-Mail-Adresse für ${APP_NAME}`,
      );
    });

    it("falls back to the browser's language when the switcher was never used", async () => {
      await POST(postSignup(BODY, { "accept-language": "fr-FR,fr;q=0.9" }));
      expect(localeWrites()[0].params).toEqual(["fr", 100]);
    });

    it("saves English when nothing says otherwise, which is what the site rendered", async () => {
      await POST(postSignup(BODY));
      expect(localeWrites()[0].params).toEqual(["en", 100]);
    });

    it("ignores a language cookie it does not speak", async () => {
      await POST(
        postSignup(BODY, {
          cookie: "vr_locale=klingon",
          "accept-language": "es",
        }),
      );
      expect(localeWrites()[0].params).toEqual(["es", 100]);
    });
  });

  it("lets the schema decide the notification defaults instead of spelling the columns out", async () => {
    await POST(
      postSignup({
        name: "Alex Morgan",
        email: "alex.morgan@example.com",
        password: STRONG_PASSWORD,
      }),
    );

    const prefs = queries.filter((q) =>
      q.sql.startsWith("INSERT INTO notification_preferences"),
    );
    expect(prefs).toHaveLength(1);
    // A positional list of twenty columns and values was a second copy of the
    // schema's defaults, and it was the copy that had to be edited with it.
    expect(prefs[0].sql).toBe(
      "INSERT INTO notification_preferences (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING",
    );
    expect(prefs[0].params).toEqual([100]);
  });

  it("leaves a link-bearing name out of the verification email sent to the unverified address", async () => {
    await POST(
      postSignup({
        name: "Claim your payout at example.tld/x",
        email: "alex.morgan@example.com",
        password: STRONG_PASSWORD,
      }),
    );
    await new Promise((resolve) => setImmediate(resolve));

    const sent = mockSendEmail.mock.calls[0][0] as {
      text: string;
      html: string;
    };
    expect(sent.text).not.toContain("example.tld");
    expect(sent.html).not.toContain("example.tld");
    expect(sent.text).toContain("/verify-email?token=");
  });

  // The build-time APP_URL constant was fixed when the route loaded; a
  // self-hosted container sets its own URL afterwards, at runtime. The row an
  // admin can save in the settings page is set to another domain throughout,
  // and neither email may follow it.
  describe("links use the URL the running process was given", () => {
    const saved = process.env.APP_URL;
    beforeEach(() => {
      process.env.APP_URL = "https://scanner.example.org";
      systemSettingsRows = [{ key: "APP_URL", value: "https://evil.example" }];
    });
    afterEach(() => {
      if (saved === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = saved;
    });

    it("in the verification email", async () => {
      await POST(
        postSignup({
          name: "Alex Morgan",
          email: "alex.morgan@example.com",
          password: STRONG_PASSWORD,
        }),
      );
      await new Promise((resolve) => setImmediate(resolve));

      const sent = mockSendEmail.mock.calls[0][0] as {
        text: string;
        html: string;
      };
      expect(sent.text).toContain(
        "https://scanner.example.org/verify-email?token=",
      );
      expect(sent.text + sent.html).not.toContain("evil.example");
    });

    it("in the notice to an existing account", async () => {
      existingUserRow = {
        id: 1,
        email: "alex.morgan@example.com",
        name: "Alex Morgan",
      };
      await POST(
        postSignup({
          name: "Someone Else",
          email: "alex.morgan@example.com",
          password: STRONG_PASSWORD,
        }),
      );
      await new Promise((resolve) => setImmediate(resolve));

      const sent = mockSendEmail.mock.calls[0][0] as {
        text: string;
        html: string;
      };
      expect(sent.text).toContain("https://scanner.example.org/login");
      expect(sent.text).toContain(
        "https://scanner.example.org/forgot-password",
      );
      expect(sent.text + sent.html).not.toContain("evil.example");
    });
  });

  it("rate limits repeated signups from the same IP", async () => {
    rateLimitCounts.set("signup:203.0.113.7", 3); // maxAttempts is 3 -> next call is denied

    const res = await POST(
      postSignup({
        name: "Alex Morgan",
        email: "alex.morgan@example.com",
        password: STRONG_PASSWORD,
      }),
    );

    expect(res.status).toBe(429);
    expect(insertedUserCalls).toHaveLength(0);
  });

  it("rate limits repeated signups for the same email across different IPs", async () => {
    rateLimitCounts.set(emailKey("alex.morgan@example.com"), 5); // maxAttempts is 5

    const res = await POST(
      postSignup({
        name: "Alex Morgan",
        email: "Alex.Morgan@Example.com", // different casing, same normalized key
        password: STRONG_PASSWORD,
      }),
    );

    expect(res.status).toBe(429);
    expect(insertedUserCalls).toHaveLength(0);
  });

  // AUDIT-014#magic-08: the per-email bucket was two inline literals, so an
  // operator tightening every limiter in the admin panel during a signup flood
  // left the one bucket that actually stops it at its compiled value.
  it("resolves the per-email signup cap from the admin setting, not a compiled literal", async () => {
    systemSettingsRows = [
      { key: "RATE_LIMIT_SIGNUP_EMAIL_ATTEMPTS", value: "1" },
    ];
    invalidateSettingsCache();
    // One prior attempt is already under the shipped cap of 5, but at the
    // admin's tightened cap of 1 the next request must be refused.
    rateLimitCounts.set(emailKey("alex.morgan@example.com"), 1);

    const res = await POST(
      postSignup({
        name: "Alex Morgan",
        email: "alex.morgan@example.com",
        password: STRONG_PASSWORD,
      }),
    );

    expect(res.status).toBe(429);
    expect(insertedUserCalls).toHaveLength(0);
  });

  describe("Turnstile captcha gating", () => {
    const originalSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
    const originalSecretKey = process.env.TURNSTILE_SECRET_KEY;

    afterEach(() => {
      if (originalSiteKey === undefined)
        delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
      else process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = originalSiteKey;
      if (originalSecretKey === undefined)
        delete process.env.TURNSTILE_SECRET_KEY;
      else process.env.TURNSTILE_SECRET_KEY = originalSecretKey;
      vi.resetModules();
    });

    it("rejects signup with no captcha token once Turnstile is configured", async () => {
      process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "test-site-key";
      process.env.TURNSTILE_SECRET_KEY = "test-secret-key";
      vi.resetModules();
      const { POST: gatedPOST } =
        await import("@/app/api/internal/auth/signup/route");

      const res = await gatedPOST(
        postSignup({
          name: "Alex Morgan",
          email: "alex.morgan@example.com",
          password: STRONG_PASSWORD,
        }),
      );
      expect(res.status).toBe(400);
      expect(insertedUserCalls).toHaveLength(0);
    });

    it("rejects signup when Cloudflare reports the captcha token invalid", async () => {
      process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "test-site-key";
      process.env.TURNSTILE_SECRET_KEY = "test-secret-key";
      vi.resetModules();
      turnstileSuccess = false;
      const { POST: gatedPOST } =
        await import("@/app/api/internal/auth/signup/route");

      const res = await gatedPOST(
        postSignup({
          name: "Alex Morgan",
          email: "alex.morgan@example.com",
          password: STRONG_PASSWORD,
          turnstileToken: "bad-token",
        }),
      );
      expect(res.status).toBe(400);
      expect(insertedUserCalls).toHaveLength(0);
    });

    it("allows signup once Cloudflare reports the captcha token valid", async () => {
      process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "test-site-key";
      process.env.TURNSTILE_SECRET_KEY = "test-secret-key";
      vi.resetModules();
      turnstileSuccess = true;
      const { POST: gatedPOST } =
        await import("@/app/api/internal/auth/signup/route");

      const res = await gatedPOST(
        postSignup({
          name: "Alex Morgan",
          email: "alex.morgan@example.com",
          password: STRONG_PASSWORD,
          turnstileToken: "good-token",
        }),
      );
      expect(res.status).toBe(200);
      expect(insertedUserCalls).toHaveLength(1);
    });

    // The siteverify call had no timeout, so a slow Cloudflare held every
    // signup open for as long as the socket lasted, and an HTML error page in
    // place of JSON threw out of .json() as a 500.
    it("bounds the siteverify call with a timeout", async () => {
      process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "test-site-key";
      process.env.TURNSTILE_SECRET_KEY = "test-secret-key";
      vi.resetModules();
      const { POST: gatedPOST } =
        await import("@/app/api/internal/auth/signup/route");

      await gatedPOST(
        postSignup({
          name: "Alex Morgan",
          email: "alex.morgan@example.com",
          password: STRONG_PASSWORD,
          turnstileToken: "good-token",
        }),
      );

      const call = mockFetch.mock.calls.find(
        ([input]) => hostOf(input) === TURNSTILE_HOST,
      );
      expect(call?.[1]?.signal).toBeInstanceOf(AbortSignal);
    });

    it.each(["timeout", "html", "status"] as const)(
      "answers 503 and creates nothing when siteverify fails (%s)",
      async (failure) => {
        process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "test-site-key";
        process.env.TURNSTILE_SECRET_KEY = "test-secret-key";
        vi.resetModules();
        turnstileFailure = failure;
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const { POST: gatedPOST } =
          await import("@/app/api/internal/auth/signup/route");

        const res = await gatedPOST(
          postSignup({
            name: "Alex Morgan",
            email: "alex.morgan@example.com",
            password: STRONG_PASSWORD,
            turnstileToken: "good-token",
          }),
        );

        expect(res.status).toBe(503);
        expect(insertedUserCalls).toHaveLength(0);
        logged.mockRestore();
      },
    );
  });

  it("bounds the Gravatar lookup with a timeout", async () => {
    const res = await POST(
      postSignup({
        name: "Alex Morgan",
        email: "alex.morgan@example.com",
        password: STRONG_PASSWORD,
      }),
    );
    expect(res.status).toBe(200);
    await new Promise((resolve) => setImmediate(resolve));

    const call = mockFetch.mock.calls.find(
      ([input]) => hostOf(input) === GRAVATAR_HOST,
    );
    expect(call?.[1]?.signal).toBeInstanceOf(AbortSignal);
  }, 20_000);
});

describe("POST /api/v3/auth/signup: referral capture", () => {
  beforeEach(() => {
    mockAttachReferral.mockReset();
    mockAttachReferral.mockResolvedValue(undefined);
  });

  const body = {
    name: "Alex Morgan",
    email: "alex@example.com",
    password: STRONG_PASSWORD,
  };

  it("attributes the new account to the code the form sent", async () => {
    const res = await POST(postSignup({ ...body, ref: "abcd2345" }));
    expect(res.status).toBe(200);
    expect(mockAttachReferral).toHaveBeenCalledTimes(1);
    expect(mockAttachReferral.mock.calls[0][0]).toEqual({
      userId: 100,
      email: "alex@example.com",
      ip: "203.0.113.7",
      code: "ABCD2345",
      source: "form",
    });
  });

  it("falls back to the link's cookie and spends it", async () => {
    const res = await POST(postSignup(body, { cookie: "vr_ref=ABCD2345" }));
    expect(mockAttachReferral.mock.calls[0][0]).toMatchObject({
      code: "ABCD2345",
      source: "link",
    });
    expect(res.headers.get("set-cookie")).toMatch(/^vr_ref=;/);
  });

  it("removing the code on the form wins over the cookie", async () => {
    await POST(postSignup({ ...body, ref: "" }, { cookie: "vr_ref=ABCD2345" }));
    expect(mockAttachReferral.mock.calls[0][0]).toMatchObject({ code: null });
  });

  it("still creates the account when attaching the referral throws", async () => {
    mockAttachReferral.mockRejectedValueOnce(new Error("boom"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await POST(postSignup({ ...body, ref: "ABCD2345" }));
      expect(res.status).toBe(200);
      expect(insertedUserCalls).toHaveLength(1);
      expect(verificationTokenInserts).toHaveLength(1);
    } finally {
      errors.mockRestore();
    }
  });

  // The existing-account answer must look like the new-account one, headers
  // included, so the cookie is spent there too and nothing is attributed.
  it("attributes nothing to an address that already has an account, and spends the cookie alike", async () => {
    existingUserRow = {
      id: 5,
      email: "alex@example.com",
      name: "Alex",
      password_hash: "x",
    };
    const res = await POST(postSignup(body, { cookie: "vr_ref=ABCD2345" }));
    expect(res.status).toBe(200);
    expect(mockAttachReferral).not.toHaveBeenCalled();
    expect(res.headers.get("set-cookie")).toMatch(/^vr_ref=;/);
  });

  it("sets no cookie header when there was no referral cookie", async () => {
    const res = await POST(postSignup(body));
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});
