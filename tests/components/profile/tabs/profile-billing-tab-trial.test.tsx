// @vitest-environment jsdom
/**
 * The billing section while a trial is running: the end date, the card and
 * the amount that will be charged, and Cancel trial behind a confirm. The
 * reminder links here with ?cancel=1, which opens that confirm once.
 */
import "../../../_helpers/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import type { BillingInfo } from "@/components/profile/types";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../shared/_intl")).englishIntl(await importOriginal()),
);
vi.mock("@/app/actions/stripe", () => ({
  createBillingPortalSession: vi.fn(),
}));
const refreshAuthCache = vi.fn();
vi.mock("@/components/providers/auth-provider", () => ({
  refreshAuthCache: () => refreshAuthCache(),
}));

import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Intl } from "@/tests/_helpers/intl";
import { API } from "@/lib/config/client-constants";

const { ProfileBillingTab } =
  await import("@/components/profile/tabs/profile-billing-tab");

type Props = ComponentProps<typeof ProfileBillingTab>;

const trialing: NonNullable<BillingInfo["subscription"]> = {
  id: "sub_trial",
  status: "trialing",
  currentPeriodStart: "2026-12-03T00:00:00.000Z",
  currentPeriodEnd: "2026-12-10T00:00:00.000Z",
  cancelAtPeriodEnd: false,
  cancelAt: null,
  priceAmount: 10,
  priceCurrency: "usd",
  priceInterval: "month",
  priceIntervalCount: 1,
  cardBrand: "visa",
  cardLast4: "4242",
  cardExpMonth: 4,
  cardExpYear: 2030,
  lastPaymentAmount: null,
  lastPaymentStatus: null,
  lastPaymentDate: null,
  nextBillingDate: "2026-12-10T00:00:00.000Z",
};

function info(
  sub: Partial<NonNullable<BillingInfo["subscription"]>> = {},
): BillingInfo {
  return {
    billingEnabled: true,
    plan: "pro_supporter",
    subscriptionStatus: "trialing",
    stripeCustomerId: "cus_1",
    subscription: { ...trialing, ...sub },
    giftedSubscription: null,
    usage: {
      used: 4,
      limit: 100,
      remaining: 96,
      resetsAt: "2026-12-04T00:00:00.000Z",
      unlimited: false,
    },
    limits: {
      free: 5,
      core_supporter: 25,
      pro_supporter: 100,
      elite_supporter: -1,
    },
    aiUsage: {
      used: 0,
      limit: 1000,
      resetsAt: "2026-12-04T05:00:00.000Z",
      windowHours: 5,
      unlimited: false,
      usingOwnAi: false,
      creditBalance: 0,
    },
    githubReviewUsage: {
      used: 0,
      limit: 100,
      resetsAt: "2026-12-04T05:00:00.000Z",
      windowHours: 5,
      unlimited: false,
      usingOwnAi: false,
      creditBalance: 0,
    },
    browserbaseUsage: {
      usedSeconds: 0,
      limitMinutes: 60,
      resetsAt: "2027-01-01T00:00:00.000Z",
      unlimited: false,
      creditBalanceSeconds: 0,
    },
  } as BillingInfo;
}

const setError = vi.fn();
const setSuccess = vi.fn();
const fetchMock = vi.fn();
// Everything else on the tab (the referral line) is asked too, and answers
// "off"; only the cancel route is what these tests are about.
let cancelAnswer: () => Response = () => new Response("{}", { status: 200 });
const cancelCalls = () =>
  fetchMock.mock.calls.filter(([url]) => url === API.SUBSCRIPTION_CANCEL);

function open(billing: BillingInfo) {
  const props = {
    user: { email: "user@example.com" },
    setError,
    setSuccess,
    preloadedBillingInfo: billing,
  } as unknown as Props;
  return render(
    <Intl>
      <ProfileBillingTab {...props} />
    </Intl>,
  );
}

beforeEach(() => {
  cancelAnswer = () => new Response("{}", { status: 200 });
  fetchMock.mockImplementation(async (url: string) =>
    url === API.SUBSCRIPTION_CANCEL
      ? cancelAnswer()
      : new Response("{}", { status: 404 }),
  );
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/profile?tab=billing");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  fetchMock.mockReset();
});

describe("the billing section during a trial", () => {
  it("shows the trial tag, the end date, the card and the amount that will be charged", () => {
    open(info());
    expect(screen.getByText("Trial")).toBeTruthy();
    expect(
      screen.getByText(
        /^Free until .*2026\. Then \$10\.00\/month, billed monthly\.$/,
      ),
    ).toBeTruthy();
    expect(screen.getByText("Card charged")).toBeTruthy();
    expect(screen.getByText("visa ending 4242")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel trial" })).toBeTruthy();
    expect(screen.queryByText("Cancel subscription")).toBeNull();
  });

  it("says yearly for a yearly trial", () => {
    open(info({ priceAmount: 96, priceInterval: "year" }));
    expect(
      screen.getByText(/Then \$96\.00\/year, billed yearly\./),
    ).toBeTruthy();
  });

  it("asks first, then cancels at the end of the trial through the existing route", async () => {
    open(info());
    fireEvent.click(screen.getByRole("button", { name: "Cancel trial" }));

    expect(await screen.findByText("Cancel your trial?")).toBeTruthy();
    expect(
      screen.getByText(/You keep Pro until .*2026 and are not charged\./),
    ).toBeTruthy();
    // Nothing has been sent yet.
    expect(cancelCalls()).toHaveLength(0);

    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Cancel trial" }),
    );
    await waitFor(() => expect(cancelCalls()).toHaveLength(1));
    const [url, init] = cancelCalls()[0];
    expect(url).toBe(API.SUBSCRIPTION_CANCEL);
    expect(init.method).toBe("POST");
    // At the end of the trial, never an immediate cancel.
    expect(JSON.parse(init.body)).toEqual({ immediate: false });
    await waitFor(() => expect(setSuccess).toHaveBeenCalled());
    expect(refreshAuthCache).toHaveBeenCalled();
    // The section now reads as a cancelled trial.
    expect(
      await screen.findByText(
        /Trial canceled\. You keep Pro until .*2026 and are not charged\./,
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel trial" })).toBeNull();
  });

  it("keeps the confirm open with the reason when the route refuses", async () => {
    cancelAnswer = () =>
      new Response(JSON.stringify({ error: "Stripe is down" }), {
        status: 502,
      });
    open(info());
    fireEvent.click(screen.getByRole("button", { name: "Cancel trial" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Cancel trial" }),
    );
    expect(await screen.findByText(/Stripe is down/)).toBeTruthy();
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(setSuccess).not.toHaveBeenCalled();
  });

  it("opens the cancel confirm by itself for ?cancel=1", async () => {
    window.history.replaceState(null, "", "/profile?tab=billing&cancel=1");
    open(info());
    expect(await screen.findByText("Cancel your trial?")).toBeTruthy();
    expect(cancelCalls()).toHaveLength(0);
    // A remount or a reload must not ask a second time.
    expect(window.location.search).toBe("?tab=billing");
  });

  it("does not open the confirm without the parameter", () => {
    open(info());
    expect(screen.queryByText("Cancel your trial?")).toBeNull();
  });

  it("ignores ?cancel=1 for a trial that is already canceled", () => {
    window.history.replaceState(null, "", "/profile?tab=billing&cancel=1");
    open(info({ cancelAtPeriodEnd: true }));
    expect(screen.queryByText("Cancel your trial?")).toBeNull();
    expect(
      screen.getByText(/Trial canceled\. You keep Pro until/),
    ).toBeTruthy();
  });

  it("ignores ?cancel=1 for a paid subscription", () => {
    window.history.replaceState(null, "", "/profile?tab=billing&cancel=1");
    open(info({ status: "active" }));
    expect(screen.queryByText("Cancel your trial?")).toBeNull();
    expect(screen.getByText("Cancel subscription")).toBeTruthy();
  });

  it("keeps the ordinary subscription controls for a paid plan", () => {
    open(info({ status: "active" }));
    expect(screen.queryByText("Cancel trial")).toBeNull();
    expect(screen.queryByText(/^Free until/)).toBeNull();
    expect(screen.getByText("Cancel subscription")).toBeTruthy();
  });
});
