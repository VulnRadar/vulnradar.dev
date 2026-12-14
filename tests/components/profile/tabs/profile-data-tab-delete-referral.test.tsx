// @vitest-environment jsdom
/**
 * The delete-account dialog says what happens to unpaid referral credit, and
 * only when there is some.
 */
import "../../../_helpers/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../shared/_intl")).englishIntl(await importOriginal()),
);
vi.mock("@/components/providers/auth-provider", () => ({
  refreshAuthCache: vi.fn(),
  clearAuthCache: vi.fn(),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({ emailConfigured: true, featureTeams: false }),
}));

import { fireEvent, render, screen } from "@testing-library/react";
import { Intl } from "@/tests/_helpers/intl";
import { API } from "@/lib/config/client-constants";

const { ProfileDataTab } =
  await import("@/components/profile/tabs/profile-data-tab");

const fetchMock = vi.fn();
const referrals = (pendingCents: number) =>
  new Response(
    JSON.stringify({
      eligible: true,
      joined: true,
      termsVersion: "1.0",
      stats: {
        linkOpens: 0,
        signUps: 1,
        paidConversions: 1,
        pendingCents,
        earnedCents: 0,
        notQualified: 0,
      },
    }),
    { status: 200 },
  );

function open(referralAnswer: () => Response) {
  fetchMock.mockImplementation(async (url: string) =>
    url === API.REFERRALS
      ? referralAnswer()
      : new Response(JSON.stringify({ teams: [] }), { status: 200 }),
  );
  render(
    <Intl>
      <ProfileDataTab
        user={{
          userId: 7,
          email: "oa@example.com",
          name: null,
          hasPassword: true,
        }}
        loading={false}
        error={null}
        success={null}
        setError={() => undefined}
        setSuccess={() => undefined}
        onTabChange={() => undefined}
        pendingChanges={{}}
        setPendingChanges={() => undefined}
        preloadedDataReqInfo={{ hasData: false, canDownloadNew: true }}
      />
    </Intl>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Delete account/ }));
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("the delete dialog and referral credit", () => {
  it("names the unpaid credit that goes with the account", async () => {
    open(() => referrals(750));
    expect(
      await screen.findByText(
        "Your unpaid referral credit ($7.50) is forfeited when the account is deleted.",
      ),
    ).toBeTruthy();
  });

  it("adds nothing when no credit is pending", async () => {
    open(() => referrals(0));
    await screen.findByLabelText("Type DELETE to confirm");
    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => u === API.REFERRALS)).toBe(
        true,
      ),
    );
    expect(
      screen.queryByText(/forfeited when the account is deleted/),
    ).toBeNull();
  });

  it("adds nothing while the program is off", async () => {
    open(() => new Response("{}", { status: 404 }));
    await screen.findByLabelText("Type DELETE to confirm");
    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => u === API.REFERRALS)).toBe(
        true,
      ),
    );
    expect(
      screen.queryByText(/forfeited when the account is deleted/),
    ).toBeNull();
  });
});
