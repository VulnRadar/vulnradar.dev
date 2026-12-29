import { beforeEach, describe, expect, it, vi } from "vitest";
import { LOCALES } from "@/lib/i18n/config";
import { getTranslator } from "@/lib/i18n/translate";
import type { AccountChange } from "@/lib/admin/account-change-notice";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const { noticeAccountChange } =
  await import("@/lib/admin/account-change-notice");

/** Every branch, with the values it takes. */
const CHANGES: Record<AccountChange, Record<string, string | number>> = {
  role: { value: "Admin" },
  plan: { value: "Pro Supporter" },
  name: { value: "Sam" },
  nameCleared: {},
  email: { value: "new@example.com" },
  passwordSet: {},
  passwordReset: {},
  sessionsRevoked: {},
  apiKeyRevoked: { value: "vr_abc1" },
  apiKeysRevoked: {},
  enabled: {},
  badgeAwarded: { value: "Founder" },
  badgeAwardedRole: { value: "Founder" },
  badgeRevoked: { value: "Founder" },
  recoveryCode: {},
  scansDeleted: { count: 3 },
  webhooksDeleted: { count: 1 },
  schedulesDeleted: { count: 2 },
  rateLimitsCleared: {},
  dailyLimitReset: {},
  aiUsageReset: {},
  githubReviewReset: {},
  githubTrialReset: {},
  aiBanned: {},
  aiUnbanned: {},
  emailVerified: {},
  emailUnverified: {},
  avatarCleared: {},
  giftGranted: { value: "Pro Supporter", date: "Mar 4, 2099" },
  giftRevoked: {},
  creditsGranted: { kind: "browser", amount: 120 },
  creditsRemoved: { kind: "ai", amount: 5000 },
  trialAllowed: {},
};

beforeEach(() => {
  mockQuery.mockReset();
  mockQuery.mockResolvedValue({ rows: [] });
});

describe("noticeAccountChange", () => {
  it("writes one keyed bell row with the English kept as a fallback", async () => {
    await noticeAccountChange(5, "scansDeleted", { count: 3 });

    expect(mockQuery).toHaveBeenCalledTimes(1);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain("INSERT INTO user_notifications");
    expect(params[0]).toBe(5);
    expect(params[1]).toBe("account_change");
    expect(params[2]).toBe("Our staff updated your account");
    expect(params[3]).toBe("3 scans were deleted from your account.");
    expect(params[8]).toBe("accountChange");
    expect(JSON.parse(params[9])).toEqual({ count: 3, change: "scansDeleted" });
  });

  it("opens the Discord switch when the badge can be a role there", async () => {
    await noticeAccountChange(5, "badgeAwarded", { value: "Founder" });
    await noticeAccountChange(5, "badgeAwardedRole", { value: "Founder" });
    expect(mockQuery.mock.calls[0][1]).toContain("/profile");
    expect(mockQuery.mock.calls[1][1]).toContain("/profile?tab=social");
  });

  it("never throws: the change it reports has already been made", async () => {
    mockQuery.mockRejectedValueOnce(new Error("db down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(noticeAccountChange(5, "enabled")).resolves.toBeUndefined();
    error.mockRestore();
  });
});

describe("the accountChange catalog entry", () => {
  it.each(LOCALES)(
    "%s has its own sentence for every change, and none falls through to the generic one",
    async (locale) => {
      const t = await getTranslator(locale);
      const generic = t("notifications.accountChange.message", {
        change: "other",
      });
      for (const [change, values] of Object.entries(CHANGES)) {
        const sentence = t("notifications.accountChange.message", {
          ...values,
          change,
        });
        expect(sentence, `${locale} ${change}`).not.toBe(generic);
        expect(sentence, `${locale} ${change}`).not.toMatch(/[{}]/);
      }
    },
  );
});
