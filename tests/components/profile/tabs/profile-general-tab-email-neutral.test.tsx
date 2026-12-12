/**
 * PATCH /auth/update answers an email change the same whether or not another
 * account holds the address: it used to answer 409 "Email is already in use.",
 * which let any signed-in account test whether an address had an account.
 * The profile screen has to match: its message comes from the pendingEmail the
 * route answers with, and nothing on it may branch on, or show, a taken
 * address.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProfileUser } from "@/components/profile/types";
import { sayIn } from "@/tests/components/profile/_say";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {} }),
}));

vi.mock("@/components/shared/language-select", () => ({
  LanguageSelect: () => null,
}));

vi.mock("@/components/providers/auth-provider", () => ({
  refreshAuthCache: () => {},
  clearAuthCache: () => {},
  useAuth: () => ({ me: null, isStaff: false }),
}));

const { profileDetailsDraftFrom, saveProfileDetails, withDetailsEmail } =
  await import("@/components/profile/tabs/profile-general-tab");

const user = {
  userId: 7,
  name: "Ada Lovelace",
  email: "ada@example.com",
  hasPassword: true,
} as ProfileUser;

function answerWith(body: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, status: 200, json: async () => body })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the email change message", () => {
  it("names the address the route says is pending", async () => {
    // Not the typed address: the server's normalised one is what was mailed.
    answerWith({ email: "ada@example.com", pendingEmail: "ada@new.example" });
    const draft = {
      ...withDetailsEmail(
        profileDetailsDraftFrom(user),
        " Ada@New.Example ",
        user,
      ),
      currentPassword: "pw",
    };

    const out = await saveProfileDetails(
      draft,
      user,
      undefined,
      sayIn("profile.general"),
    );

    expect(out).toEqual({
      ok: true,
      message:
        "We sent a confirmation link to ada@new.example. Your email changes once you open it.",
      pendingEmail: "ada@new.example",
    });
  });

  it("has no copy for an address that is already in use", () => {
    const source = readFileSync(
      join(process.cwd(), "components/profile/tabs/profile-general-tab.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/already in use/i);
    expect(source).not.toMatch(/\b409\b/);
  });
});
