/**
 * What a refused scan tells the caller. The kind of rule is for everyone; the
 * rule itself (its value and the admin's reason, which can name an abuse
 * report or a person) only for someone who can already read it in the admin
 * access-rules panel.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRequireAdmin = vi.fn();
vi.mock("@/lib/auth/authorization", () => ({
  requireAdmin: () => mockRequireAdmin(),
}));

const { accessRefusalBody, accessRefusalFields, canSeeAccessRule } =
  await import("@/lib/scanner/access-refusal");

const PRIVATE_REASON = "Abuse report #4411 filed by Jane Doe";
const blocked = {
  allowed: false,
  reason: PRIVATE_REASON,
  ruleType: "blacklist" as const,
  matchedValue: "secret-target.example",
  refusal: "BLOCKED_BY_ADMIN" as const,
};

beforeEach(() => {
  mockRequireAdmin.mockReset();
});

describe("accessRefusalFields", () => {
  it.each([
    ["BLOCKED_BY_ADMIN", /admin of this server has blocked/],
    ["BLOCKED_BY_OWNER", /site's owner has blocked/],
    ["NOT_ON_ALLOWLIST", /approved list of sites.*Ask an admin/],
    ["RULES_UNAVAILABLE", /cannot check its rules.*Try again/],
  ] as const)("gives %s its own code and sentence", (code, sentence) => {
    const body = accessRefusalFields({ allowed: false, refusal: code }, false);
    expect(body.reasonCode).toBe(code);
    expect(body.details).toMatch(sentence);
    // What v3 clients already read stays as it was.
    expect(body.error).toBe("This target cannot be scanned.");
    expect(body.statusCode).toBe("BLOCKED");
  });

  it("never gives a non-admin the rule's value or reason", () => {
    const text = JSON.stringify(accessRefusalFields(blocked, false));
    expect(text).not.toContain(PRIVATE_REASON);
    expect(text).not.toContain("secret-target.example");
    expect(text).not.toContain("rule");
  });

  it("gives an admin the rule's type, value, reason and the admin page", () => {
    const body = accessRefusalFields(blocked, true);
    expect(body.rule).toEqual({
      type: "blacklist",
      value: "secret-target.example",
      reason: PRIVATE_REASON,
      adminUrl: "/admin?tab=access-rules",
    });
  });

  it("tells an admin who hits their own allowlist that it is the allowlist", () => {
    const body = accessRefusalFields(
      {
        allowed: false,
        reason: "Target is not on the active whitelist.",
        ruleType: "whitelist",
        refusal: "NOT_ON_ALLOWLIST",
      },
      true,
    );
    expect(body.reasonCode).toBe("NOT_ON_ALLOWLIST");
    expect(body.rule?.type).toBe("whitelist");
  });

  it("reads a refusal with no code as an admin block", () => {
    expect(accessRefusalFields({ allowed: false }, false).reasonCode).toBe(
      "BLOCKED_BY_ADMIN",
    );
  });

  it("never puts an em dash in the sentences", () => {
    for (const code of [
      "BLOCKED_BY_ADMIN",
      "BLOCKED_BY_OWNER",
      "NOT_ON_ALLOWLIST",
      "RULES_UNAVAILABLE",
    ] as const) {
      expect(
        accessRefusalFields({ allowed: false, refusal: code }, false).details,
      ).not.toContain("—");
    }
  });
});

describe("accessRefusalBody", () => {
  it("adds the rule for an admin session", async () => {
    mockRequireAdmin.mockResolvedValue({ userId: 1, role: "admin" });
    expect((await accessRefusalBody(blocked)).rule?.reason).toBe(
      PRIVATE_REASON,
    );
  });

  it("leaves it out for anyone requireAdmin refuses", async () => {
    mockRequireAdmin.mockResolvedValue(null);
    expect(JSON.stringify(await accessRefusalBody(blocked))).not.toContain(
      PRIVATE_REASON,
    );
  });

  it("leaves it out when the admin check itself fails", async () => {
    mockRequireAdmin.mockRejectedValue(new Error("db down"));
    expect(await canSeeAccessRule()).toBe(false);
  });
});
