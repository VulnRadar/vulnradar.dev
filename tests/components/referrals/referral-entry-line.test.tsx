// @vitest-environment jsdom
/**
 * The one-line pointers to the Referrals section (billing tab, pricing page)
 * and the forfeited-credit line of the delete dialog: each draws only for a
 * member while the program is on, and quotes the percent the route reported.
 */
import "../../_helpers/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ReferralEntryLine } from "@/components/referrals/referral-entry-line";
import { ForfeitedCreditNotice } from "@/components/referrals/forfeited-credit-notice";
import { loadReferralStatus } from "@/components/referrals/referral-status";

const stats = {
  linkOpens: 0,
  signUps: 0,
  paidConversions: 0,
  pendingCents: 750,
  earnedCents: 0,
  notQualified: 0,
};
const body = (over: Record<string, unknown> = {}) => ({
  eligible: true,
  joined: true,
  termsVersion: "1.0",
  stats,
  program: { discountPercent: 50, rewardPercent: 50 },
  ...over,
});

const fetchMock = vi.fn();
function reply(status: number, json: unknown = {}) {
  fetchMock.mockImplementation(
    async () => new Response(JSON.stringify(json), { status }),
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("ReferralEntryLine", () => {
  it("on the pricing page links to the section with the percent from the route", async () => {
    reply(200, body({ program: { discountPercent: 40, rewardPercent: 30 } }));
    render(<ReferralEntryLine variant="pricing" />);
    const link = await screen.findByRole("link", {
      name: "Refer someone: they get 40% off a first month, you get credit.",
    });
    expect(link.getAttribute("href")).toBe("/profile?tab=referrals");
  });

  it("on the billing tab switches the section in place", async () => {
    reply(200, body());
    const onOpen = vi.fn();
    render(<ReferralEntryLine variant="billing" onOpen={onOpen} />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Refer someone: they get 50% off a first month, you get credit.",
      }),
    );
    expect(onOpen).toHaveBeenCalled();
  });

  it("is absent while the program is off", async () => {
    reply(404);
    const { container } = render(<ReferralEntryLine variant="pricing" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await loadReferralStatus();
    expect(container.textContent).toBe("");
  });

  it("is absent for a visitor who is not signed in, without asking", () => {
    const { container } = render(
      <ReferralEntryLine variant="pricing" signedIn={false} />,
    );
    expect(container.textContent).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is absent when the route reports no percent to quote", async () => {
    reply(200, body({ program: undefined }));
    const { container } = render(<ReferralEntryLine variant="pricing" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await loadReferralStatus();
    expect(container.textContent).toBe("");
  });
});

describe("ForfeitedCreditNotice", () => {
  it("names the unpaid credit the deletion forfeits", async () => {
    reply(200, body());
    render(<ForfeitedCreditNotice />);
    expect(
      await screen.findByText(
        "Your unpaid referral credit ($7.50) is forfeited when the account is deleted.",
      ),
    ).toBeTruthy();
  });

  it("says nothing when nothing is pending", async () => {
    reply(200, body({ stats: { ...stats, pendingCents: 0 } }));
    const { container } = render(<ForfeitedCreditNotice />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await loadReferralStatus();
    expect(container.textContent).toBe("");
  });

  it("says nothing while the program is off", async () => {
    reply(404);
    const { container } = render(<ForfeitedCreditNotice />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await loadReferralStatus();
    expect(container.textContent).toBe("");
  });
});
