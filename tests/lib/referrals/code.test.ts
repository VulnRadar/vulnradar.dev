import { beforeEach, describe, expect, it, vi } from "vitest";

const queries: { sql: string; params: unknown[] }[] = [];
let existingRow: {
  code: string;
  left_at: Date | null;
  disabled_reason?: string | null;
} | null = null;
// How many inserts in a row come back empty: a taken or once-used candidate.
let refusedInserts = 0;

vi.mock("@/lib/database/db", () => ({
  default: {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (
        sql.startsWith(
          "SELECT code, left_at, disabled_reason FROM referral_codes",
        )
      ) {
        return { rows: existingRow ? [existingRow] : [] };
      }
      if (sql.includes("UPDATE referral_codes")) {
        return { rows: existingRow ? [{ code: existingRow.code }] : [] };
      }
      if (sql.includes("INSERT INTO referral_codes")) {
        if (refusedInserts > 0) {
          refusedInserts--;
          return { rows: [] };
        }
        return { rows: [{ code: params[1] }] };
      }
      return { rows: [] };
    }),
  },
}));

const { generateReferralCode, normaliseReferralCode, joinWithNewCode } =
  await import("@/lib/referrals/code");

beforeEach(() => {
  queries.length = 0;
  existingRow = null;
  refusedInserts = 0;
});

describe("referral code format", () => {
  it("is 8 characters of Crockford base32, never I, L, O or U", () => {
    for (let i = 0; i < 500; i++) {
      expect(generateReferralCode()).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    }
  });

  it("accepts a typed code in any case and refuses anything else", () => {
    expect(normaliseReferralCode("abcd2345")).toBe("ABCD2345");
    expect(normaliseReferralCode(" ABCD2345 ")).toBe("ABCD2345");
    expect(normaliseReferralCode("welcome20")).toBe("WELCOME20");
    expect(normaliseReferralCode("ABC")).toBeNull();
    expect(normaliseReferralCode("ABCD-345")).toBeNull();
    expect(normaliseReferralCode("")).toBeNull();
    expect(normaliseReferralCode(undefined)).toBeNull();
    expect(normaliseReferralCode(12345678)).toBeNull();
  });
});

describe("joinWithNewCode", () => {
  it("issues a code and records the terms version", async () => {
    const result = await joinWithNewCode(7, "2026-12-01");
    expect(result).toMatchObject({ joined: true, created: true });
    const insert = queries.find((q) =>
      q.sql.includes("INSERT INTO referral_codes"),
    )!;
    expect(insert.params[0]).toBe(7);
    expect(insert.params[2]).toBe("2026-12-01");
  });

  // A code whose row is gone (its owner deleted the account) still sits in
  // referrals and the click counters; reissuing it would hand its history
  // and old links to someone else.
  it("refuses a candidate ever used in referrals or the click counters", async () => {
    await joinWithNewCode(7, "v");
    const insert = queries.find((q) =>
      q.sql.includes("INSERT INTO referral_codes"),
    )!;
    expect(insert.sql).toMatch(
      /NOT EXISTS \(SELECT 1 FROM referrals WHERE code = \$2\)/,
    );
    expect(insert.sql).toMatch(
      /NOT EXISTS \(SELECT 1 FROM referral_click_days WHERE code = \$2\)/,
    );
  });

  it("tries a fresh candidate when one is refused", async () => {
    refusedInserts = 2;
    const result = await joinWithNewCode(7, "v");
    expect(result).toMatchObject({ joined: true, created: true });
    const candidates = queries
      .filter((q) => q.sql.includes("INSERT INTO referral_codes"))
      .map((q) => q.params[1]);
    expect(candidates).toHaveLength(3);
  });

  it("gives up rather than looping forever", async () => {
    refusedInserts = 99;
    await expect(joinWithNewCode(7, "v")).rejects.toThrow();
  });

  it("returns the existing code on a second join", async () => {
    existingRow = { code: "ABCD2345", left_at: null };
    expect(await joinWithNewCode(7, "v")).toEqual({
      joined: true,
      code: "ABCD2345",
      created: false,
    });
    expect(queries.some((q) => q.sql.includes("INSERT"))).toBe(false);
  });

  const leftAt = new Date("2026-12-01T00:00:00Z");

  it("gives a member who left their own code back, never a second one", async () => {
    existingRow = {
      code: "ABCD2345",
      left_at: leftAt,
      disabled_reason: "left",
    };
    expect(await joinWithNewCode(7, "v")).toEqual({
      joined: true,
      code: "ABCD2345",
      created: false,
    });
    expect(
      queries.some((q) => q.sql.includes("INSERT INTO referral_codes")),
    ).toBe(false);
  });

  it("does not turn a code back on that staff turned off", async () => {
    existingRow = {
      code: "ABCD2345",
      left_at: leftAt,
      disabled_reason: "staff",
    };
    expect(await joinWithNewCode(7, "v")).toEqual({ joined: false });
    expect(queries).toHaveLength(1);
  });
});
