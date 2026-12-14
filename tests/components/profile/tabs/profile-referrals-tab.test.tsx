// @vitest-environment jsdom
/**
 * The Referrals tab is the section with the page's status handed down, and the
 * page lists it only after the program has answered. The tab's own job is the
 * hand-off: its states and the way out of "verify your email".
 */
import "../../../_helpers/dom";
import { describe, expect, it, vi } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../shared/_intl")).englishIntl(await importOriginal()),
);

import { fireEvent, render, screen } from "@testing-library/react";
import { Intl } from "@/tests/_helpers/intl";
import { ProfileReferralsTab } from "@/components/profile/tabs/profile-referrals-tab";
import type { ComponentProps } from "react";

type Props = ComponentProps<typeof ProfileReferralsTab>;

const base = {
  user: null,
  loading: false,
  error: null,
  success: null,
  setError: () => undefined,
  setSuccess: () => undefined,
  pendingChanges: {},
  setPendingChanges: () => undefined,
  reloadReferral: () => undefined,
} satisfies Omit<Props, "onTabChange" | "referral">;

const stats = {
  linkOpens: 0,
  signUps: 0,
  paidConversions: 0,
  pendingCents: 0,
  earnedCents: 0,
  notQualified: 0,
};

describe("ProfileReferralsTab", () => {
  it("sends an unverified member to General", () => {
    const onTabChange = vi.fn();
    render(
      <Intl>
        <ProfileReferralsTab
          {...base}
          onTabChange={onTabChange}
          referral={{
            kind: "ready",
            data: {
              eligible: false,
              reason: "unverified",
              joined: false,
              termsVersion: "1.0",
              stats,
            },
          }}
        />
      </Intl>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Go to General" }));
    expect(onTabChange).toHaveBeenCalledWith("general");
  });

  it("shows the joined member their code", () => {
    render(
      <Intl>
        <ProfileReferralsTab
          {...base}
          onTabChange={() => undefined}
          referral={{
            kind: "ready",
            data: {
              eligible: true,
              joined: true,
              code: "ABCD2345",
              link: "https://x.test/r/ABCD2345",
              termsVersion: "1.0",
              stats,
            },
          }}
        />
      </Intl>,
    );
    expect(screen.getByText("ABCD2345")).toBeTruthy();
  });
});
