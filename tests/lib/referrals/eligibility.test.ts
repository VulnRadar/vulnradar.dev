import { beforeEach, describe, expect, it, vi } from "vitest";

let programOn = true;
vi.mock("@/lib/referrals/program", () => ({
  isReferralProgramOn: vi.fn(async () => programOn),
}));

const { canJoin, JOIN_REFUSAL_TEXT } =
  await import("@/lib/referrals/eligibility");

const member = {
  emailVerifiedAt: "2026-01-01T00:00:00Z",
  disabledAt: null,
  role: "user",
};

beforeEach(() => {
  programOn = true;
});

describe("canJoin", () => {
  it("lets a verified, active member join", async () => {
    expect(await canJoin(member)).toEqual({ ok: true });
  });

  it.each([
    ["program_off", () => ((programOn = false), member)],
    ["unverified", () => ({ ...member, emailVerifiedAt: null })],
    ["disabled", () => ({ ...member, disabledAt: "2026-02-01T00:00:00Z" })],
    ["staff", () => ({ ...member, role: "admin" })],
    ["impersonating", () => ({ ...member, impersonatedBy: 3 })],
  ] as const)(
    "refuses with %s and the sentence for it",
    async (reason, make) => {
      const result = await canJoin(make());
      expect(result).toEqual({
        ok: false,
        reason,
        message: JOIN_REFUSAL_TEXT[reason],
      });
    },
  );

  it("writes every sentence without a dash", () => {
    for (const text of Object.values(JOIN_REFUSAL_TEXT)) {
      expect(text).not.toMatch(/[–—·]/);
    }
  });
});
