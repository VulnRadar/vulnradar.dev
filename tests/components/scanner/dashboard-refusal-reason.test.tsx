// @vitest-environment jsdom
/**
 * A target refused by an access rule says which kind of rule, in the reader's
 * language. It used to say "private, loopback or otherwise reserved address
 * space" for every refusal, so someone locked out by an allowlist had no idea
 * an allowlist existed.
 */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import {
  DashboardErrorState,
  type AccessRuleDetail,
} from "@/components/scanner/dashboard-error-state";
import en from "@/lib/i18n/messages/en/scan.json";
import { ACCESS_REFUSAL_CODES } from "@/lib/scanner/access-refusal-codes";

function mount(reasonCode?: string, rule?: AccessRuleDetail) {
  return render(
    <Intl>
      <DashboardErrorState
        error="This target cannot be scanned."
        status={403}
        code="BLOCKED"
        reasonCode={reasonCode}
        rule={rule}
        url="https://blocked.example/"
        onRetry={() => {}}
        onBack={() => {}}
      />
    </Intl>,
  );
}

describe("DashboardErrorState for an access-rule refusal", () => {
  it.each(ACCESS_REFUSAL_CODES)("shows the text mapped to %s", (code) => {
    mount(code);
    expect(screen.getByText(en.refusal[code])).toBeTruthy();
    expect(screen.queryByText(/loopback/)).toBeNull();
  });

  it("keeps the address-space explanation when no rule was named", () => {
    mount();
    expect(screen.getByText(/loopback/)).toBeTruthy();
  });

  it("shows no rule detail without one", () => {
    mount("BLOCKED_BY_ADMIN");
    expect(screen.queryByText(en.refusal.staffTitle)).toBeNull();
  });

  it("shows an admin the rule, its reason and the way to it", () => {
    mount("BLOCKED_BY_ADMIN", {
      type: "blacklist",
      value: "blocked.example",
      reason: "Abuse report",
      adminUrl: "/admin?tab=access-rules",
    });
    expect(screen.getByText(/blocklist rule blocked\.example/)).toBeTruthy();
    expect(screen.getByText(/Abuse report/)).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: en.refusal.staffOpen })
        .getAttribute("href"),
    ).toBe("/admin?tab=access-rules");
  });

  it("tells an admin who hit their own allowlist that it is the allowlist", () => {
    mount("NOT_ON_ALLOWLIST", {
      type: "whitelist",
      value: null,
      reason: "Target is not on the active whitelist.",
      adminUrl: "/admin?tab=access-rules",
    });
    expect(screen.getByText(en.refusal.staffAllowlist)).toBeTruthy();
  });
});

describe("the refusal list", () => {
  it("is the shared one, not a second hand-typed copy", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(
      "components/scanner/dashboard-error-state.tsx",
      "utf8",
    );
    expect(src).toContain("isAccessRefusalCode");
    expect(src).not.toMatch(/"BLOCKED_BY_ADMIN"/);
  });
});
