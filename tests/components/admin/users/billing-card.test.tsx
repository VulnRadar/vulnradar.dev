/**
 * The billing card on one account: what it says for a paying account, one in
 * dunning, and one nothing bills. The numbers are the read model's
 * (tests/integration/admin-user-detail.test.ts); this is what they become.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BillingCard } from "@/components/admin/users/billing-card";
import type { UserBilling, UserDetail } from "@/components/admin/types";

vi.mock("next-intl", async (original) =>
  (await import("../../../_helpers/intl-hooks")).intlHooks(await original()),
);

const user = {
  id: 7,
  email: "ada@example.com",
  name: "Ada",
  plan: "pro",
  subscription_status: "active",
  billing_interval: "month",
  current_period_end: "2027-01-09T12:00:00Z",
  cancel_at_period_end: false,
  stripe_customer_id: "cus_123",
} as unknown as UserDetail["user"];

const billing: UserBilling = {
  stripeMode: "test",
  amountCents: 500,
  dunning: null,
  payments: [
    {
      at: "2026-12-09T12:00:00Z",
      amountCents: 500,
      currency: "usd",
      plan: "pro",
      stripeInvoiceId: "in_1",
    },
  ],
  trial: { last: null, extra: null, canGrantExtra: false },
};

const render = (
  u: Partial<UserDetail["user"]> = {},
  b: Partial<UserBilling> = {},
  canGrantTrial = false,
) =>
  renderToStaticMarkup(
    <BillingCard
      user={{ ...user, ...u }}
      billing={{ ...billing, ...b }}
      canGrantTrial={canGrantTrial}
    />,
  );

const trial = (t: Partial<UserBilling["trial"]>): Partial<UserBilling> => ({
  trial: { last: null, extra: null, canGrantExtra: false, ...t },
});
const last = (
  state: string,
  dates: Partial<NonNullable<UserBilling["trial"]["last"]>> = {},
) => ({
  state,
  plan: "pro",
  trialEnd: null,
  convertedAt: null,
  canceledAt: null,
  ...dates,
});

describe("BillingCard", () => {
  it("shows what Stripe bills, when it renews, and the payments", () => {
    const html = render();
    expect(html).toContain("Active");
    expect(html).toContain("$5 per month");
    expect(html).toContain("Renews");
    expect(html).toContain("Jan 9, 2027");
    expect(html).toContain("Dec 9, 2026");
    expect(html).toContain(
      'href="https://dashboard.stripe.com/test/customers/cus_123"',
    );
    expect(html).toContain(
      'href="https://dashboard.stripe.com/test/invoices/in_1"',
    );
  });

  it("says Ends for a subscription that is leaving", () => {
    const html = render({ cancel_at_period_end: true });
    expect(html).toContain("Leaving");
    expect(html).toContain("Ends");
    expect(html).not.toContain("Renews");
  });

  it("gives a past-due account its dunning line and the warning the rule implies", () => {
    const html = render(
      { subscription_status: "past_due" },
      {
        dunning: {
          attemptCount: 1,
          nextAttemptAt: null,
          amountDueCents: 500,
          currency: "usd",
          stripeInvoiceId: "in_2",
          lastFailedAt: new Date().toISOString(),
        },
      },
    );
    expect(html).toContain("Attempt 1 of 2 failed");
    expect(html).toContain("No retry scheduled");
    expect(html).toContain("A second failure cancels this plan");
    expect(html).not.toContain("Past the limit");

    const beyond = render(
      { subscription_status: "past_due" },
      {
        dunning: {
          attemptCount: 2,
          nextAttemptAt: null,
          amountDueCents: 500,
          currency: "usd",
          stripeInvoiceId: "in_2",
          lastFailedAt: null,
        },
      },
    );
    expect(beyond).toContain("Past the limit");

    // Past due with nothing in the ledger says so rather than inventing one.
    expect(render({ subscription_status: "past_due" })).toContain(
      "Past due, no failed renewal recorded",
    );
  });

  it("says nothing bills an account with no live subscription, and links nowhere when the key mode is unknown", () => {
    const html = render(
      { subscription_status: "canceled" },
      { stripeMode: "unknown", payments: [] },
    );
    expect(html).toContain("No live Stripe subscription");
    expect(html).toContain("No payments recorded.");
    expect(html).not.toContain("dashboard.stripe.com");
  });

  it("says which trial the account had and where refusals are", () => {
    expect(render()).toContain("Free trial");
    expect(render()).toContain("None");
    expect(render()).toContain(
      "Refused trial attempts and their reasons are in the audit log.",
    );
    expect(
      render(
        {},
        trial({ last: last("trialing", { trialEnd: "2027-01-09T12:00:00Z" }) }),
      ),
    ).toContain("Pro: trialing until Jan 9, 2027");
    expect(
      render(
        {},
        trial({
          last: last("converted", { convertedAt: "2026-12-09T12:00:00Z" }),
        }),
      ),
    ).toContain("Pro: converted on Dec 9, 2026");
    expect(render({}, trial({ last: last("canceled") }))).toContain(
      "Pro: cancelled<",
    );
    expect(render({}, trial({ last: last("ended") }))).toContain("Pro: ended");
  });

  it("offers one more trial only to GRANT_PREMIUM, only once", () => {
    const used = trial({ last: last("ended"), canGrantExtra: true });
    expect(render({}, used, true)).toContain("Allow one more trial");
    // Support sees the state but not the action.
    expect(render({}, used, false)).not.toContain("Allow one more trial");
    // Never trialled: nothing to allow again.
    expect(render({}, trial({}), true)).not.toContain("Allow one more trial");

    const granted = render(
      {},
      trial({
        last: last("ended"),
        extra: { reason: "Card was declined", used: false },
      }),
      true,
    );
    expect(granted).not.toContain("Allow one more trial");
    expect(granted).toContain("One more trial is allowed and not used yet.");
    expect(granted).toContain("Reason: Card was declined");
    expect(
      render(
        {},
        trial({ last: last("trialing"), extra: { reason: null, used: true } }),
        true,
      ),
    ).toContain("Their one extra trial was used.");
  });

  it("keeps the house copy rules", () => {
    const src = readFileSync(
      join(process.cwd(), "components/admin/users/billing-card.tsx"),
      "utf8",
    );
    expect(src).not.toMatch(/[–—·]/);
    expect(src).not.toMatch(/rounded-2xl|text-\[(?:9|10)px\]/);
  });
});
