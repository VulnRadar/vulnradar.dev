import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  makeCookieStore,
  makeHeaderStore,
} from "../api/internal/auth/_test-harness";

/**
 * GET /r/<code>. Everything that is not a live code lands on /signup the
 * same way, with no cookie and nothing counted; a live one counts a link
 * open, sets the first-touch cookie and fills the code in on the form.
 */

let programOn = true;
let session: { userId: number } | null = null;
let liveCodes: string[] = ["ABCD2345", "WXYZ6789"];
let rateAllowed = true;
const queries: { sql: string; params: unknown[] }[] = [];

vi.mock("@/lib/referrals/program", () => ({
  isReferralProgramOn: vi.fn(async () => programOn),
}));
vi.mock("@/lib/auth", () => ({ getSession: vi.fn(async () => session) }));
vi.mock("@/lib/rate-limiting/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({
    allowed: rateAllowed,
    remaining: 0,
    retryAfterSeconds: 1,
  })),
}));
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: vi.fn(async () => 30),
  resolveAppUrl: vi.fn(async () => "https://vr.test"),
}));
vi.mock("@/lib/database/db", () => ({
  default: {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("FROM referral_codes rc")) {
        const asked = params[0] as string[];
        return {
          rows: asked
            .filter((c) => liveCodes.includes(c))
            .map((code) => ({ code })),
        };
      }
      return { rows: [] };
    }),
  },
}));

const { store: cookieStore, state: cookieState } = makeCookieStore();
const { store: headerStore, state: headerState } = makeHeaderStore();
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => cookieStore),
  headers: vi.fn(async () => headerStore),
}));

const { checkRateLimit } = await import("@/lib/rate-limiting/rate-limit");
const { GET } = await import("@/app/r/[code]/route");

function open(code: string) {
  return GET(new Request(`https://vr.test/r/${code}`), {
    params: Promise.resolve({ code }),
  });
}

const counted = () =>
  queries.filter((q) => q.sql.includes("INSERT INTO referral_click_days"));

function expectPlainSignup(res: Response) {
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toBe("https://vr.test/signup");
  expect(res.headers.get("set-cookie")).toBeNull();
  expect(counted()).toHaveLength(0);
}

beforeEach(() => {
  programOn = true;
  session = null;
  liveCodes = ["ABCD2345", "WXYZ6789"];
  rateAllowed = true;
  queries.length = 0;
  cookieState.clear();
  headerState.clear();
  headerState.set("x-forwarded-for", "203.0.113.9");
});

describe("GET /r/<code>", () => {
  it("counts the open, sets the cookie and fills in the code", async () => {
    const res = await open("abcd2345");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(
      "https://vr.test/signup?ref=ABCD2345",
    );
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^vr_ref=ABCD2345/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).toMatch(/Max-Age=2592000/);
    expect(counted()).toHaveLength(1);
    expect(counted()[0].params).toEqual(["ABCD2345"]);
    expect(counted()[0].sql).toMatch(
      /ON CONFLICT \(code, day\) DO UPDATE SET clicks = referral_click_days\.clicks \+ 1/,
    );
  });

  it("is never indexed or cached", async () => {
    for (const res of [await open("ABCD2345"), await open("nope")]) {
      expect(res.headers.get("x-robots-tag")).toBe("noindex");
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("uses the __Host- cookie over HTTPS", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_INSECURE_HTTP", "");
    try {
      const cookie = (await open("ABCD2345")).headers.get("set-cookie") ?? "";
      expect(cookie).toMatch(/^__Host-vr_ref=ABCD2345/);
      expect(cookie).toMatch(/Secure/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("answers an unknown, a disabled and a malformed code alike", async () => {
    liveCodes = [];
    expectPlainSignup(await open("ABCD2345"));
    expectPlainSignup(await open("not-a-code"));
    // Both cost the same lookup, so timing does not separate them either.
    const lookups = queries.filter((q) =>
      q.sql.includes("FROM referral_codes rc"),
    );
    expect(lookups).toHaveLength(2);
  });

  it("does nothing while the program is off", async () => {
    programOn = false;
    expectPlainSignup(await open("ABCD2345"));
  });

  it("does nothing past the per-network limit", async () => {
    rateAllowed = false;
    expectPlainSignup(await open("ABCD2345"));
    expect(vi.mocked(checkRateLimit).mock.calls.at(-1)?.[0]).toMatchObject({
      key: "referral-link:203.0.113.9",
      maxAttempts: 30,
      windowSeconds: 60,
    });
  });

  it("sends a signed-in visitor to pricing with no cookie", async () => {
    session = { userId: 4 };
    const res = await open("ABCD2345");
    expect(res.headers.get("location")).toBe("https://vr.test/pricing");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(counted()).toHaveLength(0);
  });

  it("sends a signed-in visitor to sign-up, not pricing, while the program is off", async () => {
    // An instance without billing may have no /pricing to send anyone to.
    session = { userId: 4 };
    programOn = false;
    expectPlainSignup(await open("ABCD2345"));
  });

  it("keeps the first live code a visitor opened", async () => {
    cookieState.set("vr_ref", "WXYZ6789");
    const res = await open("ABCD2345");
    expect(res.headers.get("location")).toBe(
      "https://vr.test/signup?ref=WXYZ6789",
    );
    expect(res.headers.get("set-cookie")).toBeNull();
    // The open still happened, so it is still counted for the link opened.
    expect(counted()[0].params).toEqual(["ABCD2345"]);
  });

  it("replaces a held code that is no longer live", async () => {
    cookieState.set("vr_ref", "WXYZ6789");
    liveCodes = ["ABCD2345"];
    const res = await open("ABCD2345");
    expect(res.headers.get("set-cookie")).toMatch(/^vr_ref=ABCD2345/);
  });
});
