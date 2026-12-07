import { describe, it, expect, beforeEach, vi } from "vitest";
import { oauthCallbackUrl } from "@/tests/_helpers/external-urls";
import {
  makeCookieStore,
  makeHeaderStore,
  defaultSessionRow,
} from "../../../../../internal/auth/_test-harness";

/**
 * Route-level tests for GET /api/v3/auth/oauth/[provider]/callback -- the
 * new sign-up/sign-in flow, distinct from the existing Discord
 * account-linking callback (app/api/v3/auth/discord/callback/route.ts),
 * which has its own test suite and is untouched by this feature.
 *
 * Mocked at the network/database boundary only: the pg pool, next/headers,
 * outbound email, and global fetch (the provider's token + userinfo
 * endpoints). verifyOAuthState, createOAuthUser, createSession, and
 * findTrustedDevice all run for real against the mocked pool.
 *
 * The core behavior this suite exists to prove: the email-collision rules
 * (create on first sight, reject a different provider/password owner,
 * log in normally for the same provider) and that a tampered/expired
 * state is rejected before any provider API call or database write.
 */

process.env.GOOGLE_CLIENT_ID = "google-client-id";
process.env.GOOGLE_CLIENT_SECRET = "google-client-secret";
process.env.GITHUB_CLIENT_ID = "github-client-id";
process.env.GITHUB_CLIENT_SECRET = "github-client-secret";
process.env.API_KEY_ENCRYPTION_KEY = "f".repeat(64);
delete process.env.AUTH_SECRET;

const queries: { sql: string; params: unknown[] }[] = [];
// email_verified_at and the provider-id columns are optional here and filled
// in by the mock below (verified, nothing linked), so every fixture that is
// not about them reads as the ordinary returning account it always was.
let userByEmailRow: {
  id: number;
  auth_provider: string | null;
  disabled_at: string | null;
  email_verified_at?: string | null;
  google_id?: string | null;
  github_id?: string | null;
  discord_id?: string | null;
} | null = null;
// The address userByEmailRow is stored under, for a fixture about how the
// lookup compares. Null means the row matches whatever was asked for.
let userByEmailStoredAs: string | null = null;
const VERIFIED_AT = "2026-01-01T00:00:00.000Z";
let twoFARow: {
  totp_enabled: boolean;
  two_factor_method: string;
  email: string;
} | null = null;
let trustedDeviceRow: Record<string, unknown> | null = null;

let insertUserCalls: unknown[][] = [];
let notifPrefsInsertCalls: unknown[][] = [];
let avatarUpdateCalls: unknown[][] = [];
let sessionInsertCalls: unknown[][] = [];
let emailCodeInsertCalls: unknown[][] = [];

// Account-linking (?purpose=link / handleOAuthLink) fixtures.
let linkSessionRow: Record<string, unknown> | null = null;
let existingGoogleIdRow: { id: number } | null = null;
let googleLinkUpdateCalls: unknown[][] = [];
// The account a link is about to write to, read for the creating-provider rule.
let linkTargetRow: {
  auth_provider: string | null;
  email: string;
  linked_id: string | null;
} | null = null;
let googleLinkUpdateThrowsUniqueViolation = false;

// Provider-id-first lookup + legacy backfill fixtures.
let byProviderIdRow: { id: number; disabled_at: string | null } | null = null;
let backfillIdentityCalls: { sql: string; params: unknown[] }[] = [];

// github_login persistence (persistGithubLogin) fixtures.
let githubLoginUpdateCalls: { sql: string; params: unknown[] }[] = [];

// GitHub repo-connect (?purpose=github-connect / handleGithubConnect) fixtures.
let githubConnectionInsertCalls: unknown[][] = [];
let githubTokenExchangeOk = true;
let githubUserFetchOk = true;
let githubConnectionThrowsUniqueViolation = false;
let settingsRows: { key: string; value: string }[] = [];
let githubUserFixture: { id?: number; login?: string } = {
  id: 5551234,
  login: "octocat",
};

const mockQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
  const s = sql.trim();
  queries.push({ sql: s, params });

  if (s.startsWith("DELETE FROM sessions WHERE expires_at"))
    return { rows: [] };
  if (s.startsWith("SELECT key, value FROM system_settings"))
    return { rows: settingsRows };
  if (s.startsWith("SELECT id, auth_provider, disabled_at")) {
    const wanted = params[0] as string;
    const visible =
      userByEmailStoredAs === null ||
      userByEmailStoredAs === wanted ||
      (s.includes("WHERE LOWER(email) = LOWER($1)") &&
        userByEmailStoredAs.toLowerCase() === wanted.toLowerCase());
    return {
      rows:
        userByEmailRow && visible
          ? [
              {
                email_verified_at: VERIFIED_AT,
                google_id: null,
                github_id: null,
                discord_id: null,
                ...userByEmailRow,
              },
            ]
          : [],
    };
  }
  // More specific than -- and checked before -- the link flow's own
  // "UPDATE users SET google_id" 4-column update below: this is the
  // provider-id-first lookup and its legacy-account backfill, both exact
  // single-column shapes that would otherwise collide on startsWith().
  if (
    /^SELECT id, disabled_at FROM users WHERE (google_id|github_id|discord_id) = \$1$/.test(
      s,
    )
  ) {
    return { rows: byProviderIdRow ? [byProviderIdRow] : [] };
  }
  if (
    /^UPDATE users SET (google_id|github_id|discord_id) = \$1 WHERE id = \$2( AND \1 IS NULL RETURNING id)?$/.test(
      s,
    )
  ) {
    backfillIdentityCalls.push({ sql: s, params });
    return { rows: [{ id: params[1] }] };
  }
  if (s.startsWith("INSERT INTO users")) {
    // createOAuthUser's INSERT ... RETURNING
    insertUserCalls.push(params);
    return {
      rows: [
        {
          id: 900,
          email: params[0],
          name: params[1],
          plan: "free",
          beta_access: false,
          role: "user",
        },
      ],
    };
  }
  if (s.startsWith("INSERT INTO notification_preferences")) {
    notifPrefsInsertCalls.push(params);
    return { rows: [] };
  }
  if (s.startsWith("UPDATE users SET avatar_url")) {
    avatarUpdateCalls.push(params);
    return { rows: [] };
  }
  if (s.startsWith("UPDATE users SET github_login")) {
    githubLoginUpdateCalls.push({ sql: s, params });
    return { rows: [] };
  }
  // The column list grew a `role` (the PAUSE_LOGINS gate needs it and
  // signInOAuthUser already had to read the row), so match on the stable
  // prefix rather than the whole projection.
  if (s.startsWith("SELECT totp_enabled, two_factor_method, email")) {
    return { rows: twoFARow ? [twoFARow] : [] };
  }
  if (s.startsWith("SELECT 1 FROM device_trust")) {
    return { rows: trustedDeviceRow ? [trustedDeviceRow] : [] };
  }
  if (s.startsWith("INSERT INTO sessions")) {
    sessionInsertCalls.push(params);
    return { rows: [] };
  }
  if (s.startsWith("DELETE FROM email_2fa_codes WHERE user_id"))
    return { rows: [] };
  if (s.startsWith("INSERT INTO email_2fa_codes")) {
    emailCodeInsertCalls.push(params);
    return { rows: [] };
  }
  if (s.includes("SELECT s.user_id")) {
    return { rows: linkSessionRow ? [linkSessionRow] : [] };
  }
  if (s.startsWith("SELECT auth_provider, email,")) {
    return { rows: linkTargetRow ? [linkTargetRow] : [] };
  }
  if (s.startsWith("SELECT id FROM users WHERE google_id")) {
    return { rows: existingGoogleIdRow ? [existingGoogleIdRow] : [] };
  }
  if (s.startsWith("UPDATE users SET google_id")) {
    if (googleLinkUpdateThrowsUniqueViolation) {
      const err = new Error("duplicate key value violates unique constraint");
      (err as unknown as { code: string }).code = "23505";
      throw err;
    }
    googleLinkUpdateCalls.push(params);
    return { rows: [] };
  }
  if (s.startsWith("INSERT INTO github_connections")) {
    if (githubConnectionThrowsUniqueViolation) {
      const err = new Error("duplicate key value violates unique constraint");
      (err as unknown as { code: string }).code = "23505";
      throw err;
    }
    githubConnectionInsertCalls.push(params);
    return { rows: [] };
  }
  return { rows: [] };
});

vi.mock("@/lib/database/db", () => ({
  default: {
    query: (sql: string, params?: unknown[]) => mockQuery(sql, params),
  },
}));

const { store: cookieStore, state: cookieState } = makeCookieStore();
const { store: headerStore, state: headerState } = makeHeaderStore();
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStore),
  headers: vi.fn(async () => headerStore),
}));

const mockSendEmail = vi.fn(async (_params: unknown) => {});
vi.mock("@/lib/email/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email/email")>();
  return { ...actual, sendEmail: (params: unknown) => mockSendEmail(params) };
});

let tokenExchangeOk = true;
let userFetchOk = true;
let googleUserFixture: {
  sub?: string;
  email: string;
  email_verified: boolean;
  name: string;
  picture: string;
} = {
  sub: "google-sub-1",
  email: "owner@example.com",
  email_verified: true,
  name: "Test Owner",
  picture: "https://example.com/avatar.png",
};

const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input.toString();
  if (url === "https://oauth2.googleapis.com/token") {
    if (!tokenExchangeOk) {
      return new Response(JSON.stringify({ error: "invalid_grant" }), {
        status: 400,
      });
    }
    return new Response(JSON.stringify({ access_token: "fake-access-token" }), {
      status: 200,
    });
  }
  if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
    if (!userFetchOk) return new Response("unauthorized", { status: 401 });
    return new Response(JSON.stringify(googleUserFixture), { status: 200 });
  }
  if (url === "https://github.com/login/oauth/access_token") {
    if (!githubTokenExchangeOk) {
      return new Response(JSON.stringify({ error: "bad_verification_code" }), {
        status: 200,
      });
    }
    return new Response(
      JSON.stringify({ access_token: "fake-github-token", scope: "repo" }),
      { status: 200 },
    );
  }
  if (url === "https://api.github.com/user") {
    if (!githubUserFetchOk)
      return new Response("unauthorized", { status: 401 });
    return new Response(JSON.stringify(githubUserFixture), { status: 200 });
  }
  // GitHub SIGN-IN (fetchGithubUserInfo) reads the verified primary email
  // here. The repo-connect flow (fetchGithubUser) never calls this endpoint,
  // so it's inert for those tests.
  if (url === "https://api.github.com/user/emails") {
    return new Response(
      JSON.stringify([
        { email: "octo@example.com", primary: true, verified: true },
      ]),
      { status: 200 },
    );
  }
  return new Response(null, { status: 404 });
});
vi.stubGlobal("fetch", mockFetch);

const { invalidateSettingsCache } = await import("@/lib/config/runtime-config");
const {
  DEVICE_TRUST_COOKIE_NAME,
  AUTH_SESSION_COOKIE_NAME,
  AUTH_2FA_PENDING_COOKIE,
} = await import("@/lib/config/constants");
const { signOAuthState, OAUTH_NONCE_COOKIE } =
  await import("@/lib/auth/oauth-state");
const { verifyPendingToken } = await import("@/lib/auth/pending-2fa");
const { GET } =
  await import("@/app/api/v3/auth/oauth/[provider]/callback/route");

function ctx(provider: string) {
  return { params: Promise.resolve({ provider }) };
}

// Sign a plain sign-in/sign-up state AND seed the matching browser-binding
// nonce cookie the callback now requires (login-CSRF / session-fixation
// protection). The start route sets this cookie; here we replicate that. The
// link / github-connect flows are bound by userId instead and never use it.
function signLoginState(
  provider: string,
  opts?: { intent?: "login" | "signup"; redirect?: string },
): string {
  const nonce = "test-oauth-nonce";
  const state = signOAuthState(provider, { ...opts, nonce });
  cookieState.set(OAUTH_NONCE_COOKIE, nonce);
  return state;
}

function callbackRequest(
  provider: string,
  params: Record<string, string>,
): Request {
  const url = new URL(
    `http://localhost/api/v3/auth/oauth/${provider}/callback`,
  );
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new Request(url.toString(), {
    headers: { "user-agent": "vitest-agent" },
  });
}

function locationOf(res: Response): URL {
  return new URL(res.headers.get("location") || "http://localhost/");
}

beforeEach(async () => {
  await new Promise((resolve) => setImmediate(resolve));
  mockQuery.mockClear();
  mockFetch.mockClear();
  mockSendEmail.mockClear();
  queries.length = 0;
  cookieState.clear();
  headerState.clear();
  headerState.set("user-agent", "vitest-agent");
  userByEmailRow = null;
  userByEmailStoredAs = null;
  twoFARow = null;
  trustedDeviceRow = null;
  insertUserCalls = [];
  notifPrefsInsertCalls = [];
  avatarUpdateCalls = [];
  sessionInsertCalls = [];
  emailCodeInsertCalls = [];
  tokenExchangeOk = true;
  userFetchOk = true;
  linkSessionRow = null;
  existingGoogleIdRow = null;
  googleLinkUpdateCalls = [];
  linkTargetRow = null;
  googleLinkUpdateThrowsUniqueViolation = false;
  byProviderIdRow = null;
  backfillIdentityCalls = [];
  githubLoginUpdateCalls = [];
  githubConnectionInsertCalls = [];
  githubTokenExchangeOk = true;
  githubUserFetchOk = true;
  githubConnectionThrowsUniqueViolation = false;
  settingsRows = [];
  githubUserFixture = { id: 5551234, login: "octocat" };
  googleUserFixture = {
    sub: "google-sub-1",
    email: "owner@example.com",
    email_verified: true,
    name: "Test Owner",
    picture: "https://example.com/avatar.png",
  };
  invalidateSettingsCache();
});

describe("GET /api/v3/auth/oauth/[provider]/callback", () => {
  it("redirects with oauth_invalid for an unknown provider", async () => {
    const res = await GET(
      callbackRequest("facebook", { code: "x", state: "y" }),
      ctx("facebook"),
    );
    expect(locationOf(res).searchParams.get("error")).toBe("oauth_invalid");
  });

  it("redirects with oauth_denied when the provider reports an error", async () => {
    const res = await GET(
      callbackRequest("google", { error: "access_denied" }),
      ctx("google"),
    );
    expect(locationOf(res).searchParams.get("error")).toBe("oauth_denied");
  });

  it("redirects with oauth_invalid when code or state is missing", async () => {
    const res = await GET(
      callbackRequest("google", { code: "abc" }),
      ctx("google"),
    );
    expect(locationOf(res).searchParams.get("error")).toBe("oauth_invalid");
  });

  it("redirects with oauth_not_configured when the provider has no client id/secret", async () => {
    // Discord is the one provider left unconfigured at module scope in
    // this file (github now has GITHUB_CLIENT_ID/SECRET set for the
    // github-connect suite below).
    const state = signOAuthState("discord");
    const res = await GET(
      callbackRequest("discord", { code: "somecode", state }),
      ctx("discord"),
    );
    expect(locationOf(res).searchParams.get("error")).toBe(
      "oauth_not_configured",
    );
  });

  it("rejects a tampered state instead of trusting it", async () => {
    const validState = signLoginState("google");
    const dot = validState.lastIndexOf(".");
    const sig = validState.slice(dot + 1);
    const tamperedChar = sig[0] === "A" ? "B" : "A";
    const tamperedState =
      validState.slice(0, dot + 1) + tamperedChar + sig.slice(1);

    const res = await GET(
      callbackRequest("google", { code: "somecode", state: tamperedState }),
      ctx("google"),
    );

    expect(locationOf(res).searchParams.get("error")).toBe(
      "oauth_invalid_state",
    );
    expect(mockFetch).not.toHaveBeenCalled();
    expect(sessionInsertCalls).toHaveLength(0);
    expect(insertUserCalls).toHaveLength(0);
  });

  it("rejects a sign-in whose browser-binding nonce cookie is missing (login CSRF)", async () => {
    // Attacker mints a validly-signed state for their own identity and lures a
    // victim to the callback. The victim's browser never received the matching
    // nonce cookie, so the state must be rejected before any session is made.
    const state = signOAuthState("google", { intent: "login" });
    // Deliberately do NOT seed the cookie (signLoginState would have).
    const res = await GET(
      callbackRequest("google", { code: "somecode", state }),
      ctx("google"),
    );
    expect(locationOf(res).searchParams.get("error")).toBe(
      "oauth_invalid_state",
    );
    expect(mockFetch).not.toHaveBeenCalled();
    expect(sessionInsertCalls).toHaveLength(0);
    expect(insertUserCalls).toHaveLength(0);
  });

  // Over HTTPS the nonce cookie is __Host- prefixed. A sibling subdomain can
  // set the plain name for the parent domain, carrying the nonce of a flow
  // the attacker started for their own account, so the plain name must not
  // satisfy the check even when its value matches the state.
  it("ignores a matching nonce under the plain name over HTTPS", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_INSECURE_HTTP", "");
    try {
      const state = signOAuthState("google", {
        intent: "login",
        nonce: "attacker-nonce",
      });
      cookieState.set(OAUTH_NONCE_COOKIE, "attacker-nonce");
      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );
      expect(locationOf(res).searchParams.get("error")).toBe(
        "oauth_invalid_state",
      );
      expect(mockFetch).not.toHaveBeenCalled();
      expect(sessionInsertCalls).toHaveLength(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("rejects a sign-in whose nonce cookie does not match the state", async () => {
    const state = signOAuthState("google", { intent: "login" });
    cookieState.set(OAUTH_NONCE_COOKIE, "a-different-nonce");
    const res = await GET(
      callbackRequest("google", { code: "somecode", state }),
      ctx("google"),
    );
    expect(locationOf(res).searchParams.get("error")).toBe(
      "oauth_invalid_state",
    );
    expect(sessionInsertCalls).toHaveLength(0);
  });

  it("rejects a state signed for a different provider than the callback path", async () => {
    const state = signOAuthState("github");
    const res = await GET(
      callbackRequest("google", { code: "somecode", state }),
      ctx("google"),
    );
    expect(locationOf(res).searchParams.get("error")).toBe(
      "oauth_invalid_state",
    );
  });

  it("rejects an expired state", async () => {
    // signOAuthState always stamps "now", so build one manually far in the past.
    const { createHmac } = await import("node:crypto");
    const payload = JSON.stringify({
      nonce: "n",
      provider: "google",
      ts: Date.now() - 10 * 60 * 1000,
    });
    const json = Buffer.from(payload).toString("base64url");
    const sig = createHmac("sha256", process.env.API_KEY_ENCRYPTION_KEY!)
      .update(json)
      .digest("base64url");
    const state = `${json}.${sig}`;

    const res = await GET(
      callbackRequest("google", { code: "somecode", state }),
      ctx("google"),
    );
    expect(locationOf(res).searchParams.get("error")).toBe("oauth_expired");
  });

  it("redirects with oauth_token_failed when the token exchange fails", async () => {
    tokenExchangeOk = false;
    const state = signLoginState("google");
    const res = await GET(
      callbackRequest("google", { code: "somecode", state }),
      ctx("google"),
    );
    expect(locationOf(res).searchParams.get("error")).toBe(
      "oauth_token_failed",
    );
  });

  it("redirects with oauth_user_failed when the userinfo fetch fails", async () => {
    userFetchOk = false;
    const state = signLoginState("google");
    const res = await GET(
      callbackRequest("google", { code: "somecode", state }),
      ctx("google"),
    );
    expect(locationOf(res).searchParams.get("error")).toBe("oauth_user_failed");
  });

  it("redirects with oauth_email_unverified when the provider's email isn't verified", async () => {
    googleUserFixture = { ...googleUserFixture, email_verified: false };
    const state = signLoginState("google");
    const res = await GET(
      callbackRequest("google", { code: "somecode", state }),
      ctx("google"),
    );
    expect(locationOf(res).searchParams.get("error")).toBe(
      "oauth_email_unverified",
    );
    googleUserFixture = { ...googleUserFixture, email_verified: true };
  });

  it("redirects with oauth_failed when an unexpected error is thrown", async () => {
    // A network blip during the token/userinfo fetch is handled gracefully
    // by lib/auth/oauth-userinfo.ts itself (logged, returns null), which
    // the route turns into oauth_token_failed/oauth_user_failed -- see the
    // dedicated tests above. This case exercises the route's own outer
    // try/catch for something that isn't already handled that way, e.g. an
    // unexpected database error while looking up the user by email.
    //
    // resolveAppUrl() (called before the try/catch, to build `baseUrl` for
    // every branch including the early-return error paths) is itself the
    // first query of the request and fails open on a database error rather
    // than throwing, so it does not exercise this path -- queue its normal
    // empty-table response first, then fail the NEXT query, which is the
    // one actually inside the try block this test targets.
    mockQuery.mockImplementationOnce(async () => ({ rows: [] }));
    mockQuery.mockImplementationOnce(async () => {
      throw new Error("db blip");
    });
    const state = signLoginState("google");
    const res = await GET(
      callbackRequest("google", { code: "somecode", state }),
      ctx("google"),
    );
    expect(locationOf(res).searchParams.get("error")).toBe("oauth_failed");
  });

  describe("no account with this email", () => {
    it("creates a new account, marks it 'google', seeds notification prefs, sets the avatar, and logs in", async () => {
      userByEmailRow = null;
      const state = signLoginState("google");

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(insertUserCalls).toHaveLength(1);
      expect(insertUserCalls[0]).toEqual([
        googleUserFixture.email,
        googleUserFixture.name,
        "google",
        googleUserFixture.sub,
        googleUserFixture.email,
        googleUserFixture.name,
        googleUserFixture.picture,
        // scans_private_by_default: NEW_ACCOUNT_SCANS_PRIVATE ships off.
        false,
      ]);
      expect(locationOf(res).pathname).toBe("/dashboard");
      expect(sessionInsertCalls).toHaveLength(1);
      expect(sessionInsertCalls[0][1]).toBe(900);
      expect(notifPrefsInsertCalls).toEqual([[900]]);
      expect(avatarUpdateCalls).toEqual([[googleUserFixture.picture, 900]]);
    });

    it("saves the language the site was in on the new account, switcher cookie first", async () => {
      userByEmailRow = null;
      const state = signLoginState("google");
      cookieState.set("vr_locale", "de");

      const url = new URL("http://localhost/api/v3/auth/oauth/google/callback");
      url.searchParams.set("code", "somecode");
      url.searchParams.set("state", state);
      await GET(
        new Request(url.toString(), {
          headers: {
            "user-agent": "vitest-agent",
            "accept-language": "fr-FR,fr;q=0.9",
          },
        }),
        ctx("google"),
      );

      // An account made through this route had no saved language at all, so
      // every email after the first came out in English however the site was
      // set. Same rule as the password signup route.
      const writes = queries.filter((q) =>
        q.sql.startsWith("UPDATE users SET locale"),
      );
      expect(writes).toHaveLength(1);
      expect(writes[0].params).toEqual(["de", 900]);
    });

    it("falls back to the browser's language when the switcher was never used", async () => {
      userByEmailRow = null;
      const state = signLoginState("google");

      const url = new URL("http://localhost/api/v3/auth/oauth/google/callback");
      url.searchParams.set("code", "somecode");
      url.searchParams.set("state", state);
      await GET(
        new Request(url.toString(), {
          headers: {
            "user-agent": "vitest-agent",
            "accept-language": "ja,en;q=0.5",
          },
        }),
        ctx("google"),
      );

      const writes = queries.filter((q) =>
        q.sql.startsWith("UPDATE users SET locale"),
      );
      expect(writes[0].params).toEqual(["ja", 900]);
    });

    it("never touches the language of an account that already exists", async () => {
      userByEmailRow = {
        id: 77,
        auth_provider: "google",
        disabled_at: null,
      };
      const state = signLoginState("google", { intent: "login" });
      await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );
      expect(
        queries.some((q) => q.sql.startsWith("UPDATE users SET locale")),
      ).toBe(false);
    });

    it("intent=login refuses to create an account and sends the user to sign up instead", async () => {
      // The exact bug reported: clicking "Sign in with X" on the login
      // page silently created a brand new, disconnected account instead
      // of telling the user no account uses that identity yet.
      userByEmailRow = null;
      const state = signLoginState("google", { intent: "login" });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(insertUserCalls).toHaveLength(0);
      expect(sessionInsertCalls).toHaveLength(0);
      const location = locationOf(res);
      expect(location.pathname).toBe("/login");
      expect(location.searchParams.get("error")).toBe("oauth_no_account");
      expect(location.searchParams.get("provider")).toBe("google");
      expect(location.searchParams.has("message")).toBe(false);
    });

    it("intent=signup (the default) still creates the account as before", async () => {
      userByEmailRow = null;
      const state = signLoginState("google", { intent: "signup" });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(insertUserCalls).toHaveLength(1);
      expect(locationOf(res).pathname).toBe("/dashboard");
    });
  });

  describe("provider-id-first matching", () => {
    it("signs into the linked account even when the OAuth email doesn't match the account's email", async () => {
      // The other half of the bug: an account already had Google linked
      // (google_id set, via the Connections tab), but the Google identity
      // itself uses a different email than the one on file. Matching by
      // email alone found nothing and created a second account; matching
      // by google_id first finds the real one regardless of email.
      userByEmailRow = null; // no match by email
      byProviderIdRow = { id: 777, disabled_at: null };
      const state = signLoginState("google", { intent: "login" });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(insertUserCalls).toHaveLength(0);
      expect(sessionInsertCalls).toHaveLength(1);
      expect(sessionInsertCalls[0][1]).toBe(777);
      expect(locationOf(res).pathname).toBe("/dashboard");
    });

    it("intent=signup refuses to silently sign in when the identity is already linked to an account", async () => {
      // The reverse of the intent=login/no-account bug: clicking "Sign up
      // with X" when that identity already belongs to an account must not
      // silently log the user into it -- that reads as "nothing happened"
      // and hides that they already have an account.
      userByEmailRow = null;
      byProviderIdRow = { id: 777, disabled_at: null };
      const state = signLoginState("google", { intent: "signup" });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(sessionInsertCalls).toHaveLength(0);
      const location = locationOf(res);
      expect(location.pathname).toBe("/signup");
      expect(location.searchParams.get("error")).toBe("oauth_already_exists");
      expect(location.searchParams.get("provider")).toBe("google");
      expect(location.searchParams.has("message")).toBe(false);
    });

    it("rejects a disabled account found via provider-id match without signing in", async () => {
      userByEmailRow = null;
      byProviderIdRow = { id: 777, disabled_at: "2026-01-01T00:00:00.000Z" };
      const state = signLoginState("google");

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(sessionInsertCalls).toHaveLength(0);
      expect(locationOf(res).searchParams.get("error")).toBe(
        "oauth_account_disabled",
      );
    });

    it("backfills the provider id on a legacy same-provider account matched only by email", async () => {
      // An account created before this column existed (or before this
      // account ever went through this flow): auth_provider already says
      // "google", but google_id was never set, so the provider-id lookup
      // finds nothing and falls through to the email match. Once matched,
      // the id gets backfilled so the NEXT sign-in matches on identity
      // directly.
      userByEmailRow = { id: 55, auth_provider: "google", disabled_at: null };
      byProviderIdRow = null;
      const state = signLoginState("google", { intent: "login" });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(sessionInsertCalls).toHaveLength(1);
      expect(sessionInsertCalls[0][1]).toBe(55);
      expect(locationOf(res).pathname).toBe("/dashboard");
      expect(backfillIdentityCalls).toHaveLength(1);
      expect(backfillIdentityCalls[0].sql).toContain("google_id");
      expect(backfillIdentityCalls[0].params).toEqual([
        googleUserFixture.sub,
        55,
      ]);
      // Fills an empty column only: the statement itself refuses to replace
      // an id that landed between the read and the write.
      expect(backfillIdentityCalls[0].sql).toContain("AND google_id IS NULL");
    });

    it("intent=signup refuses to silently sign in a legacy same-provider account matched only by email", async () => {
      userByEmailRow = { id: 55, auth_provider: "google", disabled_at: null };
      byProviderIdRow = null;
      const state = signLoginState("google", { intent: "signup" });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(sessionInsertCalls).toHaveLength(0);
      expect(backfillIdentityCalls).toHaveLength(0);
      const location = locationOf(res);
      expect(location.pathname).toBe("/signup");
      expect(location.searchParams.get("error")).toBe("oauth_already_exists");
      expect(location.searchParams.get("provider")).toBe("google");
      expect(location.searchParams.has("message")).toBe(false);
    });
  });

  describe("an account already exists with this email", () => {
    it("rejects with oauth_email_in_use when it was created by password signup", async () => {
      userByEmailRow = { id: 42, auth_provider: "password", disabled_at: null };
      const state = signLoginState("google");

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      const location = locationOf(res);
      expect(location.searchParams.get("error")).toBe("oauth_email_in_use");
      expect(location.searchParams.has("provider")).toBe(false);
      expect(location.searchParams.has("message")).toBe(false);
      expect(sessionInsertCalls).toHaveLength(0);
    });

    it("rejects with oauth_email_in_use and names the other provider when it was created by GitHub", async () => {
      userByEmailRow = { id: 42, auth_provider: "github", disabled_at: null };
      const state = signLoginState("google");

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      const location = locationOf(res);
      expect(location.searchParams.get("error")).toBe("oauth_email_in_use");
      expect(location.searchParams.get("provider")).toBe("github");
      expect(location.searchParams.has("message")).toBe(false);
    });

    it("rejects with oauth_email_in_use for a legacy row with no auth_provider (treated as password)", async () => {
      userByEmailRow = { id: 42, auth_provider: null, disabled_at: null };
      const state = signLoginState("google");

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      const location = locationOf(res);
      expect(location.searchParams.get("error")).toBe("oauth_email_in_use");
      expect(location.searchParams.has("provider")).toBe(false);
      expect(location.searchParams.has("message")).toBe(false);
    });

    it("rejects with oauth_account_disabled for a suspended account owned by the same provider", async () => {
      userByEmailRow = {
        id: 42,
        auth_provider: "google",
        disabled_at: new Date().toISOString(),
      };
      const state = signLoginState("google");

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(locationOf(res).searchParams.get("error")).toBe(
        "oauth_account_disabled",
      );
      expect(sessionInsertCalls).toHaveLength(0);
    });

    it("logs in directly when the same provider created the account and it has no 2FA", async () => {
      userByEmailRow = { id: 42, auth_provider: "google", disabled_at: null };
      twoFARow = {
        totp_enabled: false,
        two_factor_method: "app",
        email: "u@example.com",
      };
      const state = signLoginState("google", { intent: "login" });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(sessionInsertCalls).toHaveLength(1);
      expect(sessionInsertCalls[0][1]).toBe(42);
      expect(locationOf(res).pathname).toBe("/dashboard");
      // No new account or notification-prefs row for a returning user.
      expect(notifPrefsInsertCalls).toHaveLength(0);
    });

    it("requires 2FA (untrusted device) instead of creating a session directly", async () => {
      userByEmailRow = { id: 42, auth_provider: "google", disabled_at: null };
      twoFARow = {
        totp_enabled: true,
        two_factor_method: "app",
        email: "u@example.com",
      };
      const state = signLoginState("google", { intent: "login" });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(sessionInsertCalls).toHaveLength(0);
      const location = locationOf(res);
      expect(location.pathname).toBe("/login");
      expect(location.searchParams.get("oauth_2fa")).toBe("pending");
      expect(location.searchParams.get("method")).toBe("app");
      expect(cookieState.get("oauth_pending_login")).toBeTruthy();
      // The pending cookie is a signed token now, not raw JSON.
      const pending = verifyPendingToken<{ userId: number }>(
        cookieState.get("oauth_pending_login")!,
      );
      expect(pending?.userId).toBe(42);
    });

    // Two pending cookies at once made email-send and verify disagree on
    // whose sign-in it was (lib/auth/pending-user.ts).
    it("clears a leftover password or Discord pending cookie when it sets its own", async () => {
      cookieState.set(AUTH_2FA_PENDING_COOKIE, "stale-password-pending");
      cookieState.set("discord_pending_login", "stale-discord-pending");
      userByEmailRow = { id: 42, auth_provider: "google", disabled_at: null };
      twoFARow = {
        totp_enabled: true,
        two_factor_method: "app",
        email: "u@example.com",
      };
      const state = signLoginState("google", { intent: "login" });

      await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(cookieState.get("oauth_pending_login")).toBeTruthy();
      expect(cookieState.get(AUTH_2FA_PENDING_COOKIE)).toBeUndefined();
      expect(cookieState.get("discord_pending_login")).toBeUndefined();
    });

    it("sends the email 2FA code in the background for email-method 2FA", async () => {
      userByEmailRow = { id: 42, auth_provider: "google", disabled_at: null };
      twoFARow = {
        totp_enabled: true,
        two_factor_method: "email",
        email: "u@example.com",
      };
      const state = signLoginState("google", { intent: "login" });

      await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );
      await new Promise((resolve) => setImmediate(resolve));

      expect(emailCodeInsertCalls).toHaveLength(1);
      // Stored for the login purpose by the one issuer, not left to the
      // column default by a hand-rolled INSERT.
      expect(emailCodeInsertCalls[0]![4]).toBe("login");
      expect(mockSendEmail).toHaveBeenCalledTimes(1);
    });

    it("skips 2FA and creates a session directly for a trusted device", async () => {
      userByEmailRow = { id: 42, auth_provider: "google", disabled_at: null };
      twoFARow = {
        totp_enabled: true,
        two_factor_method: "app",
        email: "u@example.com",
      };
      trustedDeviceRow = { "?column?": 1 };
      cookieState.set(DEVICE_TRUST_COOKIE_NAME, "e".repeat(64));
      const state = signLoginState("google", { intent: "login" });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(sessionInsertCalls).toHaveLength(1);
      expect(locationOf(res).pathname).toBe("/dashboard");
    });
  });

  // An email match is only a claim about who owns the address. PATCH
  // /api/v3/auth/update lets any account move to an address no other account
  // holds, clearing email_verified_at, so an unverified row may belong to
  // someone who merely typed the victim's address. Signing the address's real
  // owner into that row, and rewriting its provider id to theirs, handed the
  // squatter a live account the victim was now using.
  describe("email match only trusts a verified address (sec-auth-1)", () => {
    function identityWrites() {
      return queries.filter((q) =>
        /^UPDATE users SET (google_id|github_id|discord_id)\b/.test(q.sql),
      );
    }

    it("refuses an unverified row that holds a different provider id, and writes nothing", async () => {
      userByEmailRow = {
        id: 66,
        auth_provider: "google",
        disabled_at: null,
        email_verified_at: null,
        google_id: "other-sub",
      };
      twoFARow = {
        totp_enabled: false,
        two_factor_method: "app",
        email: "owner@example.com",
      };
      const state = signLoginState("google", { intent: "login" });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      const location = locationOf(res);
      expect(location.pathname).toBe("/login");
      expect(location.searchParams.get("error")).toBe("oauth_email_in_use");
      expect(identityWrites()).toHaveLength(0);
      expect(sessionInsertCalls).toHaveLength(0);
      expect(cookieState.get("oauth_pending_login")).toBeUndefined();
    });

    it("refuses an unverified row even when its provider id is empty, without backfilling it", async () => {
      userByEmailRow = {
        id: 66,
        auth_provider: "google",
        disabled_at: null,
        email_verified_at: null,
        google_id: null,
      };
      const state = signLoginState("google", { intent: "login" });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(locationOf(res).searchParams.get("error")).toBe(
        "oauth_email_in_use",
      );
      expect(identityWrites()).toHaveLength(0);
      expect(sessionInsertCalls).toHaveLength(0);
    });

    it("refuses a verified row already linked to a different identity of the same provider", async () => {
      // The row owns the address, but a different Google account is the one
      // linked to it. Rewriting google_id would move the account's sign-in
      // from that identity to this one.
      userByEmailRow = {
        id: 66,
        auth_provider: "google",
        disabled_at: null,
        google_id: "other-sub",
      };
      const state = signLoginState("google", { intent: "login" });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      const location = locationOf(res);
      expect(location.searchParams.get("error")).toBe("oauth_email_in_use");
      expect(location.searchParams.has("provider")).toBe(false);
      expect(location.searchParams.has("message")).toBe(false);
      expect(identityWrites()).toHaveLength(0);
      expect(sessionInsertCalls).toHaveLength(0);
    });

    it("refuses when the empty provider id was filled between the read and the write", async () => {
      userByEmailRow = { id: 55, auth_provider: "google", disabled_at: null };
      const backfill = /^UPDATE users SET google_id = \$1 WHERE id = \$2/;
      const original = mockQuery.getMockImplementation()!;
      mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
        if (backfill.test(sql.trim())) {
          queries.push({ sql: sql.trim(), params: params ?? [] });
          return { rows: [] };
        }
        return original(sql, params);
      });
      const state = signLoginState("google", { intent: "login" });

      try {
        const res = await GET(
          callbackRequest("google", { code: "somecode", state }),
          ctx("google"),
        );
        expect(locationOf(res).searchParams.get("error")).toBe(
          "oauth_email_in_use",
        );
        expect(sessionInsertCalls).toHaveLength(0);
      } finally {
        mockQuery.mockImplementation(original);
      }
    });

    it("refuses an unverified row on the sign-up button too, rather than pointing at it", async () => {
      userByEmailRow = {
        id: 66,
        auth_provider: "google",
        disabled_at: null,
        email_verified_at: null,
      };
      const state = signLoginState("google", { intent: "signup" });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(locationOf(res).searchParams.get("error")).toBe(
        "oauth_email_in_use",
      );
      expect(insertUserCalls).toHaveLength(0);
      expect(sessionInsertCalls).toHaveLength(0);
    });
  });

  describe("github_login (@handle) persistence", () => {
    it("persists the GitHub @handle on a new GitHub sign-up", async () => {
      userByEmailRow = null;
      byProviderIdRow = null;
      const state = signLoginState("github", { intent: "signup" });

      const res = await GET(
        callbackRequest("github", { code: "somecode", state }),
        ctx("github"),
      );

      expect(insertUserCalls).toHaveLength(1);
      expect(githubLoginUpdateCalls).toHaveLength(1);
      // COALESCE order guarantees a null login can never wipe an existing one.
      expect(githubLoginUpdateCalls[0].sql).toContain(
        "COALESCE($1, github_login)",
      );
      expect(githubLoginUpdateCalls[0].params).toEqual(["octocat", 900]);
      expect(locationOf(res).pathname).toBe("/dashboard");
    });

    it("persists the GitHub @handle when an existing account signs in via provider-id match", async () => {
      // A returning GitHub user whose row predates this column gets
      // github_login filled in on this next sign-in, without any extra
      // GitHub API call at boot.
      userByEmailRow = null;
      byProviderIdRow = { id: 777, disabled_at: null };
      const state = signLoginState("github", { intent: "login" });

      const res = await GET(
        callbackRequest("github", { code: "somecode", state }),
        ctx("github"),
      );

      expect(sessionInsertCalls[0][1]).toBe(777);
      expect(githubLoginUpdateCalls).toHaveLength(1);
      expect(githubLoginUpdateCalls[0].sql).toContain(
        "COALESCE($1, github_login)",
      );
      expect(githubLoginUpdateCalls[0].params).toEqual(["octocat", 777]);
      expect(locationOf(res).pathname).toBe("/dashboard");
    });

    it("does not write github_login for a Google sign-in", async () => {
      userByEmailRow = null;
      const state = signLoginState("google", { intent: "signup" });

      await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(githubLoginUpdateCalls).toHaveLength(0);
    });
  });

  describe("account linking (purpose: link)", () => {
    it("redirects with oauth_session_expired when there's no session", async () => {
      const state = signOAuthState("google", { purpose: "link", userId: 7 });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      const location = locationOf(res);
      expect(location.pathname).toBe("/profile");
      expect(location.searchParams.get("tab")).toBe("social");
      expect(location.searchParams.get("error")).toBe("oauth_session_expired");
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("redirects with oauth_session_expired when the current session is a different user", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      linkSessionRow = defaultSessionRow({ user_id: 999 });
      const state = signOAuthState("google", { purpose: "link", userId: 7 });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(locationOf(res).searchParams.get("error")).toBe(
        "oauth_session_expired",
      );
      expect(googleLinkUpdateCalls).toHaveLength(0);
    });

    it("links the identity onto the session's account and redirects with google_connected=true", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      linkSessionRow = defaultSessionRow({ user_id: 7 });
      const state = signOAuthState("google", { purpose: "link", userId: 7 });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(googleLinkUpdateCalls).toEqual([
        [
          "google-sub-1",
          googleUserFixture.email,
          googleUserFixture.name,
          googleUserFixture.picture,
          7,
        ],
      ]);
      const location = locationOf(res);
      expect(location.pathname).toBe("/profile");
      expect(location.searchParams.get("tab")).toBe("social");
      expect(location.searchParams.get("google_connected")).toBe("true");
      // Only the flag: the sync modals read the stored row, so a name or
      // avatar here would be something a crafted link could also supply.
      expect([...location.searchParams.keys()].sort()).toEqual([
        "google_connected",
        "tab",
      ]);
      // The sign-up/sign-in path's account-creation queries must never run
      // for a link.
      expect(insertUserCalls).toHaveLength(0);
      expect(sessionInsertCalls).toHaveLength(0);
    });

    it("rejects with oauth_already_linked when the identity already belongs to a different account", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      linkSessionRow = defaultSessionRow({ user_id: 7 });
      existingGoogleIdRow = { id: 999 };
      const state = signOAuthState("google", { purpose: "link", userId: 7 });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      const location = locationOf(res);
      expect(location.searchParams.get("error")).toBe("oauth_already_linked");
      expect(location.searchParams.has("message")).toBe(false);
      expect(googleLinkUpdateCalls).toHaveLength(0);
    });

    it("allows re-linking an identity already connected to the SAME account", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      linkSessionRow = defaultSessionRow({ user_id: 7 });
      existingGoogleIdRow = { id: 7 };
      const state = signOAuthState("google", { purpose: "link", userId: 7 });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(googleLinkUpdateCalls).toHaveLength(1);
      expect(locationOf(res).searchParams.get("google_connected")).toBe("true");
    });

    // A password reset leaves the creating provider's columns alone, so a link
    // must not be able to put somebody else's identity into them.
    describe("the provider that created the account", () => {
      function linkAsOwner() {
        cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
        linkSessionRow = defaultSessionRow({ user_id: 7 });
        return GET(
          callbackRequest("google", {
            code: "somecode",
            state: signOAuthState("google", { purpose: "link", userId: 7 }),
          }),
          ctx("google"),
        );
      }

      it("refuses to replace the identity already there with a different one", async () => {
        linkTargetRow = {
          auth_provider: "google",
          email: "victim@example.com",
          linked_id: "google-sub-of-the-owner",
        };
        googleUserFixture.email = "attacker@example.com";

        const res = await linkAsOwner();

        const location = locationOf(res);
        expect(location.pathname).toBe("/profile");
        expect(location.searchParams.get("error")).toBe(
          "oauth_creating_identity",
        );
        expect(location.searchParams.has("message")).toBe(false);
        expect(googleLinkUpdateCalls).toHaveLength(0);
      });

      it("refuses a stranger's identity in the slot a disconnect emptied", async () => {
        linkTargetRow = {
          auth_provider: "google",
          email: "victim@example.com",
          linked_id: null,
        };
        googleUserFixture.email = "attacker@example.com";

        const res = await linkAsOwner();

        expect(locationOf(res).searchParams.get("error")).toBe(
          "oauth_creating_identity",
        );
        expect(googleLinkUpdateCalls).toHaveLength(0);
      });

      it("lets the owner reconnect the same identity, whatever its email says now", async () => {
        linkTargetRow = {
          auth_provider: "google",
          email: "changed-on-the-account@example.com",
          linked_id: "google-sub-1",
        };

        const res = await linkAsOwner();

        expect(googleLinkUpdateCalls).toHaveLength(1);
        expect(locationOf(res).searchParams.get("google_connected")).toBe(
          "true",
        );
      });

      it("lets in an identity whose verified email is the account's address", async () => {
        linkTargetRow = {
          auth_provider: "google",
          email: "Owner@Example.com",
          linked_id: null,
        };

        const res = await linkAsOwner();

        expect(googleLinkUpdateCalls).toHaveLength(1);
        expect(locationOf(res).searchParams.get("google_connected")).toBe(
          "true",
        );
      });

      it("does not constrain a provider that did not create the account", async () => {
        linkTargetRow = {
          auth_provider: "password",
          email: "owner-of-a-password-account@example.com",
          linked_id: "an-earlier-google-link",
        };
        googleUserFixture.email = "a-different-address@example.com";

        const res = await linkAsOwner();

        expect(googleLinkUpdateCalls).toHaveLength(1);
        expect(locationOf(res).searchParams.get("google_connected")).toBe(
          "true",
        );
      });
    });

    it("turns a unique-constraint race into oauth_already_linked instead of a raw failure", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      linkSessionRow = defaultSessionRow({ user_id: 7 });
      googleLinkUpdateThrowsUniqueViolation = true;
      const state = signOAuthState("google", { purpose: "link", userId: 7 });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(locationOf(res).searchParams.get("error")).toBe(
        "oauth_already_linked",
      );
    });

    it("redirects with oauth_user_failed when the provider response has no stable id", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      linkSessionRow = defaultSessionRow({ user_id: 7 });
      googleUserFixture = { ...googleUserFixture, sub: undefined };
      const state = signOAuthState("google", { purpose: "link", userId: 7 });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(locationOf(res).searchParams.get("error")).toBe(
        "oauth_user_failed",
      );
    });

    it("redirects with oauth_email_unverified when the provider's email isn't verified", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      linkSessionRow = defaultSessionRow({ user_id: 7 });
      googleUserFixture = { ...googleUserFixture, email_verified: false };
      const state = signOAuthState("google", { purpose: "link", userId: 7 });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(locationOf(res).searchParams.get("error")).toBe(
        "oauth_email_unverified",
      );
    });

    it("redirects with oauth_token_failed when the token exchange fails", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      linkSessionRow = defaultSessionRow({ user_id: 7 });
      tokenExchangeOk = false;
      const state = signOAuthState("google", { purpose: "link", userId: 7 });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(locationOf(res).searchParams.get("error")).toBe(
        "oauth_token_failed",
      );
    });

    it("refuses an impersonation session before the provider is called, and writes nothing", async () => {
      // A state issued to the real owner still has to fail once the browser
      // holding it is staff signed in as that owner.
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      linkSessionRow = defaultSessionRow({ user_id: 5, impersonated_by: 1 });
      const state = signOAuthState("google", { purpose: "link", userId: 5 });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      const location = locationOf(res);
      expect(location.pathname).toBe("/profile");
      expect(location.searchParams.get("tab")).toBe("social");
      expect(location.searchParams.get("error")).toBe(
        "oauth_impersonation_blocked",
      );
      expect(location.searchParams.has("message")).toBe(false);
      expect(mockFetch).not.toHaveBeenCalled();
      expect(googleLinkUpdateCalls).toHaveLength(0);
      expect(queries.some((q) => q.sql.startsWith("UPDATE users"))).toBe(false);
    });

    it("refuses to link discord even if a caller forges a link-purpose discord state", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      linkSessionRow = defaultSessionRow({ user_id: 7 });
      process.env.DISCORD_CLIENT_ID = "discord-client-id";
      process.env.DISCORD_CLIENT_SECRET = "discord-client-secret";
      const state = signOAuthState("discord", { purpose: "link", userId: 7 });

      const res = await GET(
        callbackRequest("discord", { code: "somecode", state }),
        ctx("discord"),
      );

      expect(locationOf(res).searchParams.get("error")).toBe("oauth_invalid");
      delete process.env.DISCORD_CLIENT_ID;
      delete process.env.DISCORD_CLIENT_SECRET;
    });
  });

  // GitHub repo-connect (app/api/v3/account/github/connect/) completes
  // through this SAME callback instead of its own dedicated route, because
  // GitHub OAuth Apps only accept one registered callback URL -- see the
  // comment on OAuthStatePayload.purpose in lib/auth/oauth-state.ts.
  describe("GitHub repo-connect (purpose: github-connect)", () => {
    it("saves the connection and redirects to the Developer tab with github_connected=true", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      linkSessionRow = defaultSessionRow({ user_id: 7 });
      const state = signOAuthState("github", {
        purpose: "github-connect",
        userId: 7,
      });

      const res = await GET(
        callbackRequest("github", { code: "somecode", state }),
        ctx("github"),
      );

      expect(githubConnectionInsertCalls).toHaveLength(1);
      const [userId, githubUserId, githubUsername, , scopes] =
        githubConnectionInsertCalls[0]!;
      expect(userId).toBe(7);
      expect(githubUserId).toBe(githubUserFixture.id);
      expect(githubUsername).toBe(githubUserFixture.login);
      expect(scopes).toBe("repo");

      const location = locationOf(res);
      expect(location.pathname).toBe("/profile");
      expect(location.searchParams.get("tab")).toBe("developer");
      expect(location.searchParams.get("dtab")).toBe("github");
      expect(location.searchParams.get("github_connected")).toBe("true");
      // Never touches the sign-up/sign-in or identity-link code paths.
      expect(insertUserCalls).toHaveLength(0);
      expect(sessionInsertCalls).toHaveLength(0);
      expect(googleLinkUpdateCalls).toHaveLength(0);
    });

    it("redirects to the Developer tab with github_error=session_expired when the session no longer matches", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      linkSessionRow = defaultSessionRow({ user_id: 999 }); // different user
      const state = signOAuthState("github", {
        purpose: "github-connect",
        userId: 7,
      });

      const res = await GET(
        callbackRequest("github", { code: "somecode", state }),
        ctx("github"),
      );

      const location = locationOf(res);
      expect(location.pathname).toBe("/profile");
      expect(location.searchParams.get("github_error")).toBe("session_expired");
      expect(githubConnectionInsertCalls).toHaveLength(0);
    });

    it("redirects with github_error=failed when the token exchange fails", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      linkSessionRow = defaultSessionRow({ user_id: 7 });
      githubTokenExchangeOk = false;
      const state = signOAuthState("github", {
        purpose: "github-connect",
        userId: 7,
      });

      const res = await GET(
        callbackRequest("github", { code: "somecode", state }),
        ctx("github"),
      );

      expect(locationOf(res).searchParams.get("github_error")).toBe("failed");
      expect(githubConnectionInsertCalls).toHaveLength(0);
    });

    it("redirects with github_error=failed when the user lookup fails", async () => {
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      linkSessionRow = defaultSessionRow({ user_id: 7 });
      githubUserFetchOk = false;
      const state = signOAuthState("github", {
        purpose: "github-connect",
        userId: 7,
      });

      const res = await GET(
        callbackRequest("github", { code: "somecode", state }),
        ctx("github"),
      );

      expect(locationOf(res).searchParams.get("github_error")).toBe("failed");
      expect(githubConnectionInsertCalls).toHaveLength(0);
    });

    it("refuses during impersonation before it reaches GitHub or replaces the token", async () => {
      // Saving replaces the customer's token and revokes the old one at
      // GitHub, which is what DELETE /account/github refuses for this session.
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      linkSessionRow = defaultSessionRow({ user_id: 7, impersonated_by: 1 });
      const state = signOAuthState("github", {
        purpose: "github-connect",
        userId: 7,
      });

      const res = await GET(
        callbackRequest("github", { code: "somecode", state }),
        ctx("github"),
      );

      expect(locationOf(res).searchParams.get("github_error")).toBe(
        "impersonation_blocked",
      );
      expect(mockFetch).not.toHaveBeenCalled();
      expect(githubConnectionInsertCalls).toHaveLength(0);
    });

    it("names the real problem when that GitHub account is already granted to another account", async () => {
      // github_connections.github_user_id is unique, and the upsert only
      // covers user_id, so this one can never succeed by trying again.
      cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
      linkSessionRow = defaultSessionRow({ user_id: 7 });
      githubConnectionThrowsUniqueViolation = true;
      const state = signOAuthState("github", {
        purpose: "github-connect",
        userId: 7,
      });

      const res = await GET(
        callbackRequest("github", { code: "somecode", state }),
        ctx("github"),
      );

      const location = locationOf(res);
      expect(location.pathname).toBe("/profile");
      expect(location.searchParams.get("github_error")).toBe("already_linked");
    });
  });

  // A team invite or an emailed scan link sends the visitor to sign in with a
  // destination; the signed state is what carries it through the provider.
  describe("the redirect signed into the state", () => {
    function returningAccount() {
      userByEmailRow = { id: 42, auth_provider: "google", disabled_at: null };
      twoFARow = {
        totp_enabled: false,
        two_factor_method: "app",
        email: "u@example.com",
      };
    }

    it("lands on the signed path after a sign-in", async () => {
      returningAccount();
      const state = signLoginState("google", {
        intent: "login",
        redirect: "/history?scan=x",
      });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      const location = locationOf(res);
      expect(location.pathname + location.search).toBe("/history?scan=x");
      expect(sessionInsertCalls).toHaveLength(1);
    });

    it.each([
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "/\t/evil.example",
    ])("falls back to /dashboard for %j", async (redirect) => {
      returningAccount();
      const state = signLoginState("google", { intent: "login", redirect });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      const location = locationOf(res);
      expect(location.origin).toBe("http://localhost");
      expect(location.pathname).toBe("/dashboard");
    });

    it("goes to /dashboard when the state carries no redirect", async () => {
      returningAccount();
      const state = signLoginState("google", { intent: "login" });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(locationOf(res).pathname).toBe("/dashboard");
    });

    it("carries it across the 2FA hop", async () => {
      returningAccount();
      twoFARow = {
        totp_enabled: true,
        two_factor_method: "app",
        email: "u@example.com",
      };
      const state = signLoginState("google", {
        intent: "login",
        redirect: "/history?scan=x",
      });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      const location = locationOf(res);
      expect(location.pathname).toBe("/login");
      expect(location.searchParams.get("oauth_2fa")).toBe("pending");
      expect(location.searchParams.get("redirect")).toBe("/history?scan=x");
      expect(sessionInsertCalls).toHaveLength(0);
    });

    it("adds nothing to the 2FA hop for a state with no redirect", async () => {
      returningAccount();
      twoFARow = {
        totp_enabled: true,
        two_factor_method: "app",
        email: "u@example.com",
      };
      const state = signLoginState("google", { intent: "login" });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      expect(locationOf(res).searchParams.has("redirect")).toBe(false);
    });

    it("skips the hop on a trusted device and still lands on the signed path", async () => {
      returningAccount();
      twoFARow = {
        totp_enabled: true,
        two_factor_method: "app",
        email: "u@example.com",
      };
      trustedDeviceRow = { "?column?": 1 };
      cookieState.set(DEVICE_TRUST_COOKIE_NAME, "e".repeat(64));
      const state = signLoginState("google", {
        intent: "login",
        redirect: "/history?scan=x",
      });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      const location = locationOf(res);
      expect(location.pathname + location.search).toBe("/history?scan=x");
    });

    it("lands a brand-new account on the signed path too", async () => {
      const state = signLoginState("google", {
        intent: "signup",
        redirect: "/teams/invite?t=1",
      });

      const res = await GET(
        callbackRequest("google", { code: "somecode", state }),
        ctx("google"),
      );

      const location = locationOf(res);
      expect(location.pathname + location.search).toBe("/teams/invite?t=1");
      expect(insertUserCalls).toHaveLength(1);
    });
  });

  it("mails the code lifetime the operator configured, not the default", async () => {
    settingsRows = [{ key: "EMAIL_2FA_CODE_EXPIRY_MINUTES", value: "3" }];
    invalidateSettingsCache();
    userByEmailRow = { id: 42, auth_provider: "google", disabled_at: null };
    twoFARow = {
      totp_enabled: true,
      two_factor_method: "email",
      email: "u@example.com",
    };
    const state = signLoginState("google", { intent: "login" });

    await GET(
      callbackRequest("google", { code: "somecode", state }),
      ctx("google"),
    );
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    await vi.waitFor(() => expect(mockSendEmail).toHaveBeenCalledTimes(1));

    expect(emailCodeInsertCalls[0]![3]).toBe(3);
    const mail = mockSendEmail.mock.calls[0]![0] as { text: string };
    expect(mail.text).toContain("3 minutes");
  });

  // enc-13: the code mailed for email two-factor is stored as HMAC-SHA256
  // of "<salt>:<code>" under the server key, not a sha256 the row's own salt
  // reverses in a million tries.
  it("stores the mailed sign-in code as a keyed digest", async () => {
    userByEmailRow = { id: 42, auth_provider: "google", disabled_at: null };
    twoFARow = {
      totp_enabled: true,
      two_factor_method: "email",
      email: "u@example.com",
    };
    const state = signLoginState("google", { intent: "login" });

    await GET(
      callbackRequest("google", { code: "somecode", state }),
      ctx("google"),
    );
    await vi.waitFor(() => expect(mockSendEmail).toHaveBeenCalledTimes(1));

    const { createHash, createHmac } = await import("node:crypto");
    const [userId, codeHash, codeSalt, , purpose] = emailCodeInsertCalls[0]!;
    const mail = mockSendEmail.mock.calls[0]![0] as { text: string };
    const code = /sign-in code is (\d{6})/.exec(mail.text)![1];
    expect(userId).toBe(42);
    expect(purpose).toBe("login");
    expect(codeHash).toBe(
      createHmac("sha256", process.env.API_KEY_ENCRYPTION_KEY!)
        .update(`${codeSalt}:${code}`)
        .digest("hex"),
    );
    expect(codeHash).not.toBe(
      createHash("sha256").update(`${codeSalt}:${code}`).digest("hex"),
    );
  });

  // The state's purpose picks which of three flows runs. Only the start
  // routes mint it, with one of two values or none, so a value outside that
  // set is a state this server never meant to issue. It used to fall through
  // to sign-in, which is the one flow that creates a session.
  describe("state purpose outside the issued set", () => {
    it.each(["linked", "github_connect", "", "LINK"])(
      "refuses purpose %j before exchanging the code, instead of signing in",
      async (purpose) => {
        userByEmailRow = { id: 42, auth_provider: "google", disabled_at: null };
        twoFARow = {
          totp_enabled: false,
          two_factor_method: "app",
          email: "u@example.com",
        };
        const nonce = "test-oauth-nonce";
        cookieState.set(OAUTH_NONCE_COOKIE, nonce);
        const state = signOAuthState("google", {
          purpose: purpose as unknown as "link",
          intent: "login",
          nonce,
        });

        const res = await GET(
          callbackRequest("google", { code: "somecode", state }),
          ctx("google"),
        );

        expect(locationOf(res).pathname).toBe("/login");
        expect(locationOf(res).searchParams.get("error")).toBe(
          "oauth_invalid_state",
        );
        expect(mockFetch).not.toHaveBeenCalled();
        expect(sessionInsertCalls).toHaveLength(0);
      },
    );
  });
});

// Against Postgres: tests/integration/email-lower-lookups.test.ts.
describe("an account whose address is stored in mixed case", () => {
  beforeEach(() => {
    userByEmailStoredAs = "Owner@Example.com";
  });

  it("signs into it instead of answering that no account exists", async () => {
    userByEmailRow = { id: 55, auth_provider: "google", disabled_at: null };
    const state = signLoginState("google", { intent: "login" });

    const res = await GET(
      callbackRequest("google", { code: "somecode", state }),
      ctx("google"),
    );

    expect(locationOf(res).pathname).toBe("/dashboard");
    expect(sessionInsertCalls).toHaveLength(1);
    expect(sessionInsertCalls[0][1]).toBe(55);
    expect(insertUserCalls).toHaveLength(0);
  });

  it("intent=signup never tries to create a second account for the address", async () => {
    userByEmailRow = { id: 55, auth_provider: "google", disabled_at: null };
    const state = signLoginState("google", { intent: "signup" });

    const res = await GET(
      callbackRequest("google", { code: "somecode", state }),
      ctx("google"),
    );

    expect(insertUserCalls).toHaveLength(0);
    expect(sessionInsertCalls).toHaveLength(0);
    expect(locationOf(res).searchParams.get("error")).toBe(
      "oauth_already_exists",
    );
  });

  it("keeps the rule that a password account is not opened by a provider", async () => {
    userByEmailRow = { id: 55, auth_provider: null, disabled_at: null };
    const state = signLoginState("google", { intent: "signup" });

    const res = await GET(
      callbackRequest("google", { code: "somecode", state }),
      ctx("google"),
    );

    expect(insertUserCalls).toHaveLength(0);
    expect(sessionInsertCalls).toHaveLength(0);
    expect(locationOf(res).searchParams.get("error")).toBe(
      "oauth_email_in_use",
    );
  });

  // The wider match must not reach past the proof the exact one needed.
  it("keeps refusing a row that never verified the address", async () => {
    userByEmailRow = {
      id: 55,
      auth_provider: "google",
      disabled_at: null,
      email_verified_at: null,
    };
    const state = signLoginState("google", { intent: "login" });

    const res = await GET(
      callbackRequest("google", { code: "somecode", state }),
      ctx("google"),
    );

    expect(sessionInsertCalls).toHaveLength(0);
    expect(locationOf(res).searchParams.get("error")).toBe(
      "oauth_email_in_use",
    );
  });

  it("reads one row with getUserByEmail's comparison", async () => {
    const state = signLoginState("google", { intent: "login" });

    await GET(
      callbackRequest("google", { code: "somecode", state }),
      ctx("google"),
    );

    const read = queries.find((q) =>
      q.sql.startsWith("SELECT id, auth_provider, disabled_at"),
    );
    expect(read?.sql).toContain("WHERE LOWER(email) = LOWER($1)");
    expect(read?.sql).toContain("ORDER BY (email = $1) DESC, id");
    expect(read?.sql).toContain("LIMIT 1");
    expect(read?.params).toEqual(["owner@example.com"]);
  });
});

// The provider console holds one callback URL per provider, and the token
// exchange has to send the same string the authorize request did. Three
// separate sites in the route build it, one per purpose of the state.
describe("the redirect_uri sent with the token exchange", () => {
  function exchangeRedirectUri(tokenUrl: string): string | null {
    const calls = mockFetch.mock.calls as unknown as Array<
      [RequestInfo | URL, RequestInit | undefined]
    >;
    const call = calls.find(([input]) => String(input) === tokenUrl);
    return new URLSearchParams(String(call?.[1]?.body)).get("redirect_uri");
  }

  it("is the registered callback on a sign-in", async () => {
    const state = signLoginState("google");
    await GET(
      callbackRequest("google", { code: "somecode", state }),
      ctx("google"),
    );
    expect(exchangeRedirectUri("https://oauth2.googleapis.com/token")).toBe(
      `http://localhost${oauthCallbackUrl("google")}`,
    );
  });

  it("is the registered callback when linking an account", async () => {
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
    linkSessionRow = defaultSessionRow({ user_id: 7 });
    const state = signOAuthState("google", { purpose: "link", userId: 7 });
    await GET(
      callbackRequest("google", { code: "somecode", state }),
      ctx("google"),
    );
    expect(exchangeRedirectUri("https://oauth2.googleapis.com/token")).toBe(
      `http://localhost${oauthCallbackUrl("google")}`,
    );
  });

  it("is the GitHub sign-in callback on a repo connect, the only one GitHub holds", async () => {
    cookieState.set(AUTH_SESSION_COOKIE_NAME, "session-1");
    linkSessionRow = defaultSessionRow({ user_id: 7 });
    const state = signOAuthState("github", {
      purpose: "github-connect",
      userId: 7,
    });
    await GET(
      callbackRequest("github", { code: "somecode", state }),
      ctx("github"),
    );
    expect(
      exchangeRedirectUri("https://github.com/login/oauth/access_token"),
    ).toBe(`http://localhost${oauthCallbackUrl("github")}`);
  });
});
