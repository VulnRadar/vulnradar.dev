// @vitest-environment jsdom
/**
 * /checkout/[productId] in trial mode: the summary that promises $0.00 today
 * and the real charge on a date, the referral discount against the first paid
 * invoice, and what happens when the server refuses the trial. Card entry is
 * covered in trial-checkout.test.tsx; here the card step is a stub that reports
 * the two outcomes the page has to handle.
 */
import "../../_helpers/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Suspense } from "react";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);
// Stable, like the real router: the page re-reads the session when it changes.
const router = { push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/hooks/use-plan-limits", () => ({
  usePlanLimits: () => ({
    core_supporter: { dailyScans: 25 },
    pro_supporter: { dailyScans: 100 },
    elite_supporter: { dailyScans: 500 },
  }),
}));

const previewReferralDiscount = vi.fn();
vi.mock("@/app/actions/stripe", () => ({
  previewReferralDiscount: (...a: unknown[]) => previewReferralDiscount(...a),
  createSubscription: vi.fn(),
  confirmSubscription: vi.fn(),
}));
const getTrialOffer = vi.fn();
vi.mock("@/app/actions/trial", () => ({
  getTrialOffer: () => getTrialOffer(),
  getTrialNotice: vi.fn(),
}));

vi.mock("@/components/billing/stripe-checkout", () => ({
  StripeCheckout: ({ amountCents }: { amountCents: number }) => (
    <div data-qa="paid-checkout">paid checkout {amountCents}</div>
  ),
}));
vi.mock("@/components/billing/trial-checkout", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("@/components/billing/trial-checkout")
    >();
  return {
    ...real,
    TrialCheckout: ({
      onStarted,
      onRefused,
    }: {
      onStarted: () => void;
      onRefused: (reason: "used_account") => void;
    }) => (
      <div data-qa="trial-card-step">
        <button onClick={onStarted}>stub start</button>
        <button onClick={() => onRefused("used_account")}>stub refuse</button>
      </div>
    ),
  };
});

import { act, fireEvent, render, screen } from "@testing-library/react";
import { Intl } from "@/tests/_helpers/intl";

const { default: CheckoutPage } =
  await import("@/app/checkout/[productId]/page");

const me = (over: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({ userId: 1, role: "user", ...over }), {
    status: 200,
  });

beforeEach(() => {
  previewReferralDiscount.mockResolvedValue(null);
  getTrialOffer.mockResolvedValue({ days: 7, eligible: true });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => me()),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function open(productId = "pro_supporter_monthly") {
  await act(async () => {
    render(
      <Intl>
        <Suspense fallback={null}>
          <CheckoutPage params={Promise.resolve({ productId })} />
        </Suspense>
      </Intl>,
    );
  });
}

describe("checkout in trial mode", () => {
  it("says nothing is taken today and what is charged on the date", async () => {
    await open();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Start your 7-day free trial",
    );
    const summary = screen.getByText(/^Today: \$0\.00\. On /);
    expect(summary.textContent).toContain(
      "$10.00 for Pro, monthly, unless you cancel before then.",
    );
    expect(
      document.querySelector('[data-qa="trial-card-step"]'),
    ).not.toBeNull();
    expect(document.querySelector('[data-qa="paid-checkout"]')).toBeNull();
  });

  it("shows the referral discount against the first paid invoice, not today", async () => {
    previewReferralDiscount.mockResolvedValue({ discountCents: 500 });
    await open();
    expect(
      screen.getByText(
        "Referral discount, on the first payment after the trial",
      ),
    ).toBeTruthy();
    expect(screen.getByText("-$5")).toBeTruthy();
    // The first payment after the trial is the discounted one.
    expect(screen.getByText(/^Today: \$0\.00\. On /).textContent).toContain(
      "$5.00 for Pro, monthly",
    );
  });

  it("is the ordinary paid checkout when the server offers no trial", async () => {
    getTrialOffer.mockResolvedValue(null);
    await open();
    expect(document.querySelector('[data-qa="paid-checkout"]')).not.toBeNull();
    expect(screen.queryByText(/Today: \$0\.00/)).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Start your subscription",
    );
  });

  it("is the ordinary paid checkout when the program is on but this member is not eligible", async () => {
    getTrialOffer.mockResolvedValue({ days: 7, eligible: false });
    await open();
    expect(document.querySelector('[data-qa="paid-checkout"]')).not.toBeNull();
    expect(screen.queryByText(/Today: \$0\.00/)).toBeNull();
  });

  it("is the ordinary paid checkout for an account that already subscribes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => me({ subscriptionStatus: "active" })),
    );
    await open();
    expect(document.querySelector('[data-qa="trial-card-step"]')).toBeNull();
    expect(document.querySelector('[data-qa="paid-checkout"]')).not.toBeNull();
  });

  it("is the ordinary paid checkout for a staff account", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => me({ role: "admin" })),
    );
    await open("elite_supporter_monthly");
    expect(document.querySelector('[data-qa="trial-card-step"]')).toBeNull();
  });

  it("shows the reason in plain words and offers the paid checkout when the trial is refused", async () => {
    await open();
    await act(async () => {
      fireEvent.click(screen.getByText("stub refuse"));
    });
    expect(
      screen.getByText(
        "This account has already used its free trial. You can still subscribe below and be charged today.",
      ),
    ).toBeTruthy();
    expect(document.querySelector('[data-qa="paid-checkout"]')).not.toBeNull();
    expect(document.querySelector('[data-qa="trial-card-step"]')).toBeNull();
    // The summary no longer promises a trial.
    expect(screen.queryByText(/Today: \$0\.00/)).toBeNull();
  });

  it("confirms the start once the server has started the trial", async () => {
    await open();
    await act(async () => {
      fireEvent.click(screen.getByText("stub start"));
    });
    expect(screen.getByText("Your trial has started")).toBeTruthy();
    expect(
      screen.getByText(/Nothing was charged today\./).textContent,
    ).toContain("7 days");
  });
});
