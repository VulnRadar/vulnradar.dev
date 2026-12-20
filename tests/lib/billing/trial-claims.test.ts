/**
 * The trial ledger's writer against a faked pool: which unique violation
 * becomes which reason, when an extra is taken, what release may undo, and
 * that each move only starts from the states it names. Whether the indexes
 * really hold under a race is tests/integration/trial-claims.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

process.env.AUTH_SECRET = "trial-claims-test-secret";

const {
  TRIAL_STATES,
  claimTrial,
  grantExtraTrial,
  markFailed,
  markTrialing,
  releaseClaim,
  trialHash,
} = await import("@/lib/billing/trial-claims");
const claims = await import("@/lib/billing/trial-claims");
const { TRIAL_STATE_VALUES } =
  await import("@/lib/database/schema/07-trials.mjs");

const uniqueViolation = (constraint: string) =>
  Object.assign(new Error("duplicate key"), { code: "23505", constraint });

const input = {
  userId: 7,
  email: "Some.One+trial@googlemail.com",
  cardFingerprint: "fp_abc",
  plan: "pro_supporter",
  billingInterval: "month",
};

beforeEach(() => {
  mockQuery.mockReset();
});

describe("trialHash", () => {
  it("is a keyed digest that differs from the referral one", async () => {
    const { referralHash } = await import("@/lib/referrals/ledger");
    expect(trialHash("a@b.c")).toMatch(/^[0-9a-f]{64}$/);
    expect(trialHash("a@b.c")).not.toBe(referralHash("a@b.c"));
  });

  it("refuses to run without a server secret", () => {
    const saved = process.env.AUTH_SECRET;
    const savedKey = process.env.API_KEY_ENCRYPTION_KEY;
    delete process.env.AUTH_SECRET;
    delete process.env.API_KEY_ENCRYPTION_KEY;
    try {
      expect(() => trialHash("a@b.c")).toThrow(/AUTH_SECRET/);
    } finally {
      process.env.AUTH_SECRET = saved;
      if (savedKey !== undefined) process.env.API_KEY_ENCRYPTION_KEY = savedKey;
    }
  });
});

describe("TRIAL_STATES", () => {
  it("matches the CHECK in the boot schema", () => {
    expect([...TRIAL_STATES]).toEqual([...TRIAL_STATE_VALUES]);
  });
});

describe("claimTrial", () => {
  it("inserts a claimed row with the normalised email and card digests", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: "12" }] });
    expect(await claimTrial(input)).toEqual({ ok: true, id: 12, extra: false });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO trial_claims/);
    expect(sql).toMatch(/'claimed'/);
    expect(params).toEqual([
      7,
      trialHash("someone@gmail.com"),
      trialHash("fp_abc"),
      "pro_supporter",
      "month",
    ]);
  });

  it.each([
    ["uq_trial_claims_user", "used_account"],
    ["uq_trial_claims_email", "used_email"],
    ["uq_trial_claims_card", "used_card"],
  ])("maps a violation of %s to %s", async (constraint, reason) => {
    mockQuery
      .mockRejectedValueOnce(uniqueViolation(constraint))
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    expect(await claimTrial(input)).toEqual({ ok: false, reason });
  });

  it.each(["uq_trial_claims_email", "uq_trial_claims_card"])(
    "names the account when its own racing claim tripped %s first",
    async (constraint) => {
      mockQuery
        .mockRejectedValueOnce(uniqueViolation(constraint))
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ "?column?": 1 }] });
      expect(await claimTrial(input)).toEqual({
        ok: false,
        reason: "used_account",
      });
    },
  );

  it("takes the extra staff allowed once the ordinary claim is refused", async () => {
    mockQuery
      .mockRejectedValueOnce(uniqueViolation("uq_trial_claims_user"))
      .mockResolvedValueOnce({ rows: [{ id: "30" }] });
    expect(await claimTrial(input)).toEqual({ ok: true, id: 30, extra: true });
    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toMatch(/WHERE user_id = \$1 AND extra AND state = 'granted'/);
    expect(params[0]).toBe(7);
  });

  it("rethrows anything that is not one of the three indexes", async () => {
    const boom = new Error("connection reset");
    mockQuery.mockRejectedValueOnce(boom);
    await expect(claimTrial(input)).rejects.toBe(boom);
    mockQuery.mockRejectedValueOnce(uniqueViolation("trial_claims_pkey"));
    await expect(claimTrial(input)).rejects.toMatchObject({ code: "23505" });
  });
});

describe("releaseClaim", () => {
  it("undoes only a claimed row: an ordinary one goes, an extra is granted again", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ n: 1 }] });
    expect(await releaseClaim(12)).toBe(true);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(params).toEqual([12]);
    expect(sql).toMatch(
      /SET state = 'granted'[\s\S]*WHERE id = \$1 AND state = 'claimed' AND extra/,
    );
    expect(sql).toMatch(
      /DELETE FROM trial_claims\s+WHERE id = \$1 AND state = 'claimed' AND NOT extra/,
    );
  });

  it("reports nothing released for a row past claimed", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ n: 0 }] });
    expect(await releaseClaim(12)).toBe(false);
  });
});

describe("the moves", () => {
  it("leaves the Stripe-driven moves to trial-lifecycle, which lets a canceled trial run on", () => {
    expect(Object.keys(claims).filter((k) => k.startsWith("mark"))).toEqual([
      "markFailed",
      "markTrialing",
    ]);
  });

  it.each([
    ["markFailed", () => markFailed(5, "sub_1"), "failed", ["claimed"]],
    [
      "markTrialing",
      () =>
        markTrialing(5, {
          subscriptionId: "sub_1",
          trialEnd: new Date("2026-12-21T00:00:00Z"),
        }),
      "trialing",
      ["claimed", "failed"],
    ],
  ] as const)(
    "%s moves only from its starting states",
    async (_name, run, to, from) => {
      mockQuery.mockResolvedValueOnce({ rowCount: 1 });
      expect(await run()).toBe(true);
      const [sql, params] = mockQuery.mock.calls[0];
      expect(sql).toMatch(/WHERE id = \$1 AND state = ANY\(\$3::text\[\]\)/);
      expect(params.slice(0, 3)).toEqual([5, to, from]);
    },
  );

  it("changes nothing the second time", async () => {
    mockQuery.mockResolvedValueOnce({ rowCount: 0 });
    expect(await markFailed(5, "sub_1")).toBe(false);
  });

  it("records the subscription and the trial end on trialing", async () => {
    mockQuery.mockResolvedValueOnce({ rowCount: 1 });
    const trialEnd = new Date("2026-12-21T00:00:00Z");
    await markTrialing(5, { subscriptionId: "sub_9", trialEnd });
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/stripe_subscription_id = \$4, trial_end = \$5/);
    expect(params.slice(3)).toEqual(["sub_9", trialEnd]);
  });
});

describe("grantExtraTrial", () => {
  it("writes a granted extra keyed by the account and its address", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ email: "Person@Example.com" }] })
      .mockResolvedValueOnce({ rows: [{ id: "44" }] });
    expect(
      await grantExtraTrial({
        userId: 7,
        grantedBy: 1,
        reason: "Support case",
      }),
    ).toEqual({ ok: true, id: 44 });
    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toMatch(/'granted', true/);
    expect(params).toEqual([
      7,
      trialHash("person@example.com"),
      1,
      "Support case",
    ]);
  });

  it.each(["uq_trial_claims_extra_user", "uq_trial_claims_extra_email"])(
    "refuses a second extra (%s)",
    async (constraint) => {
      mockQuery
        .mockResolvedValueOnce({ rows: [{ email: "p@example.com" }] })
        .mockRejectedValueOnce(uniqueViolation(constraint));
      expect(
        await grantExtraTrial({ userId: 7, grantedBy: 1, reason: "again" }),
      ).toEqual({ ok: false, reason: "extra_used" });
    },
  );

  it("refuses an account that does not exist", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    expect(
      await grantExtraTrial({ userId: 99, grantedBy: 1, reason: "x" }),
    ).toEqual({ ok: false, reason: "no_account" });
  });
});
