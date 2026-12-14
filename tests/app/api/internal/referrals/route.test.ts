import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * /api/internal/referrals: the member's own referral standing, and join and
 * leave. The pool is faked, so this proves what is asked and answered; the
 * SQL itself is proved in tests/integration/referral-attribution.test.ts.
 */

let programOn = true;
let session: { userId: number; impersonatedBy?: number } | null = null;
let user = {
  email_verified_at: new Date("2026-01-01T00:00:00Z") as Date | null,
  disabled_at: null as Date | null,
  role: "user",
};
let codeRow: {
  code: string;
  left_at: Date | null;
  disabled_at?: Date | null;
} | null = null;
let leaveUpdates = 0;
let subscribed = false;
let rateAllowed = true;
const queries: { sql: string; params: unknown[] }[] = [];

vi.mock("@/lib/referrals/program", () => ({
  isReferralProgramOn: vi.fn(async () => programOn),
  readReferralSettings: vi.fn(async () => ({
    discountPercent: 40,
    rewardPercent: 25,
  })),
}));
vi.mock("@/lib/referrals/states", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  REFERRAL_TERMS_VERSION: "2026-12-01",
}));
vi.mock("@/lib/auth", () => ({ getSession: vi.fn(async () => session) }));
vi.mock("@/lib/rate-limiting/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({
    allowed: rateAllowed,
    remaining: 0,
    retryAfterSeconds: 600,
  })),
}));
vi.mock("@/lib/config/runtime-config", () => ({
  resolveAppUrl: vi.fn(async () => "https://vr.test"),
}));
vi.mock("@/lib/database/db", () => ({
  default: {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("INSERT INTO referral_codes")) {
        return { rows: [{ code: params[1] }] };
      }
      if (sql.startsWith("SELECT email_verified_at")) return { rows: [user] };
      if (sql.startsWith("SELECT code, left_at")) {
        return { rows: codeRow ? [codeRow] : [] };
      }
      if (sql.includes("FROM referral_click_days")) {
        return { rows: [{ n: "41" }] };
      }
      if (sql.includes("u.stripe_subscription_id IS NULL")) {
        return {
          rows: [
            { n: subscribed ? "0" : "2", cents: subscribed ? "0" : "500" },
          ],
        };
      }
      if (sql.includes("FROM referrals") && sql.includes("count(*)")) {
        return {
          rows: [
            {
              sign_ups: "6",
              paid_conversions: "3",
              pending_cents: "500",
              earned_cents: "750",
              not_qualified: "2",
              next_expiry: new Date("2027-06-01T00:00:00Z"),
            },
          ],
        };
      }
      if (sql.includes("UPDATE referral_codes")) {
        leaveUpdates++;
        return { rows: codeRow && !codeRow.left_at ? [{ user_id: 1 }] : [] };
      }
      return { rows: [] };
    }),
  },
}));

const { checkRateLimit } = await import("@/lib/rate-limiting/rate-limit");
const { GET, POST } = await import("@/app/api/internal/referrals/route");

const get = () => GET(new Request("https://vr.test/api/internal/referrals"));
const post = (body: unknown) =>
  POST(
    new NextRequest("https://vr.test/api/internal/referrals", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  programOn = true;
  session = { userId: 1 };
  user = {
    email_verified_at: new Date("2026-01-01T00:00:00Z"),
    disabled_at: null,
    role: "user",
  };
  codeRow = null;
  subscribed = false;
  leaveUpdates = 0;
  rateAllowed = true;
  queries.length = 0;
  vi.mocked(checkRateLimit).mockClear();
});

describe("GET /api/internal/referrals", () => {
  it("needs a session and a running program", async () => {
    session = null;
    expect((await get()).status).toBe(401);
    session = { userId: 1 };
    programOn = false;
    expect((await get()).status).toBe(404);
  });

  it("returns counts and amounts for a member, and the share link", async () => {
    codeRow = { code: "ABCD2345", left_at: null };
    const body = await (await get()).json();
    expect(body).toEqual({
      eligible: true,
      joined: true,
      code: "ABCD2345",
      link: "https://vr.test/r/ABCD2345",
      termsVersion: "2026-12-01",
      stats: {
        linkOpens: 41,
        signUps: 6,
        paidConversions: 3,
        pendingCents: 500,
        earnedCents: 750,
        notQualified: 2,
      },
      nextExpiry: "2027-06-01T00:00:00.000Z",
      nextExpiryCents: 500,
      program: { discountPercent: 40, rewardPercent: 25 },
    });
  });

  it("gives no expiry to a member with a live subscription, whose credit comes off their invoices", async () => {
    codeRow = { code: "ABCD2345", left_at: null };
    subscribed = true;
    const body = await (await get()).json();
    expect(body).not.toHaveProperty("nextExpiry");
    expect(body).not.toHaveProperty("nextExpiryCents");
  });

  // RF11: nothing in the answer identifies a referee, and the only rows read
  // from referrals are the caller's own, as aggregates.
  it("never reads or returns who signed up", async () => {
    codeRow = { code: "ABCD2345", left_at: null };
    const text = JSON.stringify(await (await get()).json());
    expect(text).not.toMatch(/referee|email|userId/i);
    const fromReferrals = queries.filter((q) =>
      q.sql.includes("FROM referrals"),
    );
    expect(fromReferrals).toHaveLength(2);
    for (const q of fromReferrals) {
      expect(q.sql).toMatch(/WHERE (r\.)?referrer_user_id = \$1/);
      expect(q.sql).not.toMatch(/referee_/);
      expect(q.params[0]).toBe(1);
    }
  });

  it("says why someone cannot join", async () => {
    user = { ...user, email_verified_at: null };
    const body = await (await get()).json();
    expect(body).toMatchObject({
      eligible: false,
      reason: "unverified",
      joined: false,
    });
    expect(body.code).toBeUndefined();
  });

  it("reports impersonation as the reason rather than refusing to show it", async () => {
    session = { userId: 1, impersonatedBy: 9 };
    const body = await (await get()).json();
    expect(body).toMatchObject({ eligible: false, reason: "impersonating" });
  });

  it("shows a member who left as not joined, with the date", async () => {
    codeRow = { code: "ABCD2345", left_at: new Date("2026-11-01T00:00:00Z") };
    const body = await (await get()).json();
    expect(body.joined).toBe(false);
    expect(body.code).toBeUndefined();
    expect(body.leftAt).toBe("2026-11-01T00:00:00.000Z");
  });

  it("hands out no link once staff disabled the code, and says when", async () => {
    codeRow = {
      code: "ABCD2345",
      left_at: null,
      disabled_at: new Date("2026-12-02T00:00:00Z"),
    };
    const body = await (await get()).json();
    expect(body.joined).toBe(true);
    expect(body.code).toBeUndefined();
    expect(body.link).toBeUndefined();
    expect(body.codeDisabledAt).toBe("2026-12-02T00:00:00.000Z");
    expect(body.stats.signUps).toBe(6);
  });
});

describe("POST /api/internal/referrals", () => {
  it("joins with the current terms and returns the code and link", async () => {
    const res = await post({ action: "join", termsVersion: "2026-12-01" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.joined).toBe(true);
    expect(body.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    expect(body.link).toBe(`https://vr.test/r/${body.code}`);
    const insert = queries.find((q) =>
      q.sql.includes("INSERT INTO referral_codes"),
    )!;
    expect(insert.params[2]).toBe("2026-12-01");
  });

  it("refuses a join against terms the member did not read", async () => {
    const res = await post({ action: "join", termsVersion: "2026-01-01" });
    expect(res.status).toBe(409);
    expect(queries.some((q) => q.sql.includes("INSERT"))).toBe(false);
  });

  it("returns the existing code on a second join", async () => {
    codeRow = { code: "ABCD2345", left_at: null };
    const body = await (
      await post({ action: "join", termsVersion: "2026-12-01" })
    ).json();
    expect(body.code).toBe("ABCD2345");
  });

  it("refuses an ineligible member with the reason", async () => {
    user = { ...user, role: "admin" };
    const res = await post({ action: "join", termsVersion: "2026-12-01" });
    expect(res.status).toBe(403);
    expect((await res.json()).reason).toBe("staff");
  });

  it("is refused while impersonating", async () => {
    session = { userId: 1, impersonatedBy: 9 };
    const res = await post({ action: "join", termsVersion: "2026-12-01" });
    expect(res.status).toBe(403);
    expect((await res.json()).impersonationBlocked).toBe(true);
    expect(queries).toHaveLength(0);
  });

  it("answers 404 with the program off", async () => {
    programOn = false;
    expect((await post({ action: "leave" })).status).toBe(404);
  });

  it("leaves: the code is disabled with reason left", async () => {
    codeRow = { code: "ABCD2345", left_at: null };
    const res = await post({ action: "leave" });
    expect(res.status).toBe(200);
    const update = queries.find((q) =>
      q.sql.includes("UPDATE referral_codes"),
    )!;
    expect(update.sql).toMatch(/left_at = now\(\)/);
    expect(update.sql).toMatch(
      /disabled_reason = COALESCE\(disabled_reason, 'left'\)/,
    );
    expect(update.sql).not.toMatch(/referrals\b(?!_)/);
  });

  it("refuses to leave a program the member is not in", async () => {
    expect((await post({ action: "leave" })).status).toBe(409);
  });

  it("is limited to five changes an hour per member", async () => {
    await post({ action: "leave" });
    expect(vi.mocked(checkRateLimit).mock.calls[0][0]).toEqual({
      key: "referrals:1",
      maxAttempts: 5,
      windowSeconds: 3600,
    });
    rateAllowed = false;
    const res = await post({ action: "join", termsVersion: "2026-12-01" });
    expect(res.status).toBe(429);
    expect(leaveUpdates).toBe(1);
  });

  it("refuses an unknown action", async () => {
    expect((await post({ action: "delete" })).status).toBe(400);
  });
});
