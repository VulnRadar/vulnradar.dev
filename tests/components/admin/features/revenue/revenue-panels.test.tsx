import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next-intl", async (original) =>
  (await import("../../../../_helpers/intl-hooks")).intlHooks(await original()),
);
import { AttentionPanel } from "@/components/admin/features/revenue/attention-panel";
import { PaymentsPanel } from "@/components/admin/features/revenue/payments-panel";
import { PlanMixPanel } from "@/components/admin/features/revenue/plan-mix-panel";
import { RenewalsPanel } from "@/components/admin/features/revenue/renewals-panel";
import { RevenueHeadline } from "@/components/admin/features/revenue/revenue-headline";
import type { RevenueOverview } from "@/components/admin/features/revenue/types";

function overview(patch: Partial<RevenueOverview> = {}): RevenueOverview {
  return {
    generatedAt: "2026-10-31T14:02:00Z",
    billingEnabled: true,
    stripeMode: "live",
    hasWebhookHistory: true,
    currency: "usd",
    mrr: {
      cents: 6200,
      atRiskCents: 1000,
      leavingCents: 800,
      subscribers: 7,
      pastDue: 1,
      canceling: 1,
      arpaCents: 886,
      estimatedRows: 7,
      trialing: 1,
      movement30d: {
        startCents: 5000,
        newCents: 1500,
        expansionCents: 500,
        contractionCents: 300,
        churnCents: 500,
        endCents: 6200,
        unattributedCents: 0,
      },
    },
    attention: [],
    dunning: {
      policyAttempts: 2,
      accounts: [],
      cancelledForNonPayment30d: [],
    },
    renewals: [],
    payments: {
      recent: [],
      last30d: {
        paidCents: 9000,
        refundedCents: 1000,
        netCents: 8000,
        count: 4,
      },
      cashByMonth: [],
    },
    planMix: [],
    trend: [],
    unavailable: [],
    aiUsage: null,
    ...patch,
  };
}

const person = { userId: 6, email: "late@x.dev", name: null };
const gone = { userId: null, email: null };
const dunningFacts = {
  stripeCustomerId: "cus_1",
  firstFailedAt: "2026-10-27T10:00:00Z",
};

describe("RevenueHeadline", () => {
  it("prints the five numbers, the movement and the catalog-priced hint", () => {
    const html = renderToStaticMarkup(<RevenueHeadline data={overview()} />);
    expect(html).toContain("$62");
    expect(html).toContain("$10 (1)");
    expect(html).toContain("$8 (1)");
    expect(html).toContain("$80");
    expect(html).toContain("MRR +$12 vs 30 days ago");
    expect(html).toContain("7 subscriptions priced from the catalog");
  });

  it("does not claim a net figure when the payments section failed", () => {
    const html = renderToStaticMarkup(
      <RevenueHeadline data={overview({ payments: null })} />,
    );
    expect(html).toContain("Unavailable");
  });

  it("omits the catalog hint once every row has a billed amount", () => {
    const base = overview();
    const html = renderToStaticMarkup(
      <RevenueHeadline
        data={overview({ mrr: { ...base.mrr, estimatedRows: 0 } })}
      />,
    );
    expect(html).not.toContain("priced from the catalog");
  });
});

describe("AttentionPanel", () => {
  it("says nothing needs attention only when the lists are really empty", () => {
    expect(
      renderToStaticMarkup(<AttentionPanel data={overview()} />),
    ).toContain("Nothing needs attention.");
  });

  it("names the section instead of claiming good news when it failed to load", () => {
    const html = renderToStaticMarkup(
      <AttentionPanel data={overview({ dunning: null })} />,
    );
    expect(html).toContain("Couldn&#x27;t read the attention list");
    expect(html).not.toContain("Nothing needs attention");
    expect(html).not.toContain("No account is past due");
  });

  it("draws the dunning facts: attempt, next retry and the cancel warning", () => {
    const html = renderToStaticMarkup(
      <AttentionPanel
        data={overview({
          dunning: {
            policyAttempts: 2,
            cancelledForNonPayment30d: [],
            accounts: [
              {
                ...person,
                ...dunningFacts,
                plan: "team",
                amountDueCents: 1000,
                currency: "usd",
                stripeInvoiceId: "in_1",
                attemptCount: 1,
                nextAttemptAt: null,
                lastFailedAt: "2026-10-28T10:00:00Z",
                cancelsOnNextFailure: true,
                pastLimit: false,
              },
            ],
          },
        })}
      />,
    );
    expect(html).toContain("Attempt 1 of 2 failed");
    expect(html).toContain("No retry scheduled");
    expect(html).toContain("A second failure cancels this plan");
    expect(html).toContain('href="/admin?tab=users&amp;user=6"');
    expect(html).toContain('href="https://dashboard.stripe.com/invoices/in_1"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain("Past the limit");
  });

  it("flags an account still past due after the limit in red", () => {
    const html = renderToStaticMarkup(
      <AttentionPanel
        data={overview({
          dunning: {
            policyAttempts: 2,
            cancelledForNonPayment30d: [],
            accounts: [
              {
                ...person,
                ...dunningFacts,
                plan: "team",
                amountDueCents: 1000,
                currency: "usd",
                stripeInvoiceId: null,
                attemptCount: 2,
                nextAttemptAt: null,
                lastFailedAt: "2026-10-27T10:00:00Z",
                cancelsOnNextFailure: false,
                pastLimit: true,
              },
            ],
          },
        })}
      />,
    );
    expect(html).toContain("Past the limit");
    expect(html).toContain("bg-destructive/5");
    expect(html).not.toContain("dashboard.stripe.com");
  });

  it("lists non-payment cancellations and names a deleted account without a link", () => {
    const html = renderToStaticMarkup(
      <AttentionPanel
        data={overview({
          dunning: {
            policyAttempts: 2,
            accounts: [],
            cancelledForNonPayment30d: [
              {
                ...gone,
                at: "2026-10-23T10:00:00Z",
                plan: "pro",
                mrrLostCents: -500,
                attempts: 2,
              },
            ],
          },
        })}
      />,
    );
    expect(html).toContain("Cancelled for non-payment, last 30 days");
    expect(html).toContain("Deleted account");
    expect(html).toContain("2 failed attempts");
    expect(html).toContain("$5");
    expect(html).not.toContain("tab=users");
  });

  it("does not draw a past-due attention item a second time", () => {
    const html = renderToStaticMarkup(
      <AttentionPanel
        data={overview({
          attention: [
            {
              kind: "past_due",
              account: {
                ...person,
                ...dunningFacts,
                plan: "team",
                stripeInvoiceId: null,
                attemptCount: null,
                nextAttemptAt: null,
                amountDueCents: null,
                currency: null,
                lastFailedAt: null,
                cancelsOnNextFailure: false,
                pastLimit: false,
              },
            },
          ],
        })}
      />,
    );
    expect(html).toContain("Nothing needs attention.");
  });

  it("shows an open dispute with its deadline and a test-mode link", () => {
    const html = renderToStaticMarkup(
      <AttentionPanel
        data={overview({
          stripeMode: "test",
          attention: [
            {
              kind: "dispute_open",
              dispute: {
                ...person,
                stripeChargeId: "ch_1",
                amountCents: 2000,
                currency: "usd",
                reason: "fraudulent",
                openedAt: "2026-10-29T12:00:00Z",
                dueBy: "2026-11-05T12:00:00Z",
              },
            },
          ],
        })}
      />,
    );
    expect(html).toContain("Dispute open");
    expect(html).toContain("Respond by Nov 5, 2026");
    expect(html).toContain("dashboard.stripe.com/test/payments/ch_1");
  });
  it("draws an unmatched payment and an anomaly from the read model's items", () => {
    const html = renderToStaticMarkup(
      <AttentionPanel
        data={overview({
          attention: [
            {
              kind: "unmatched_payment",
              payment: {
                stripeEventId: "evt_1",
                stripeCustomerId: "cus_9",
                stripeInvoiceId: "in_9",
                amountCents: 1500,
                currency: "usd",
                at: "2026-10-29T12:00:00Z",
              },
            },
            {
              kind: "anomaly",
              anomaly: {
                kind: "paid_plan_without_subscription",
                userId: 7,
                email: "comp@x.dev",
                plan: "team",
                subscriptionStatus: null,
              },
            },
          ],
        })}
      />,
    );
    expect(html).toContain("with no matching account");
    expect(html).toContain("$15");
    expect(html).toContain("dashboard.stripe.com/customers/cus_9");
    expect(html).toContain("with no live Stripe subscription");
    expect(html).toContain("2 open");
  });
});

describe("PaymentsPanel", () => {
  it("shows a deleted account's payment and keeps the amount", () => {
    const html = renderToStaticMarkup(
      <PaymentsPanel
        data={overview({
          payments: {
            ...overview().payments!,
            recent: [
              {
                ...gone,
                id: 1,
                kind: "payment_succeeded",
                at: "2026-10-30T09:00:00Z",
                plan: "team",
                amountCents: 1000,
                currency: "usd",
                stripeCustomerId: null,
                stripeInvoiceId: "in_9",
              },
            ],
          },
        })}
      />,
    );
    expect(html).toContain("Deleted account");
    expect(html).toContain("$10");
    expect(html).toContain("Paid");
    expect(html).toContain("4 payments in 30 days");
  });

  it("separates a failed read from an empty list", () => {
    const failed = renderToStaticMarkup(
      <PaymentsPanel data={overview({ payments: null })} />,
    );
    expect(failed).toContain("Couldn&#x27;t read recent payments");
    expect(failed).not.toContain("No payments yet");
    expect(renderToStaticMarkup(<PaymentsPanel data={overview()} />)).toContain(
      "No payments yet.",
    );
  });
});

describe("RenewalsPanel", () => {
  it("says ends for a cancelling subscription and renews for the rest", () => {
    const html = renderToStaticMarkup(
      <RenewalsPanel
        data={overview({
          renewals: [
            {
              ...person,
              plan: "team",
              amountCents: 1000,
              billingInterval: "month",
              at: "2026-11-05T12:00:00Z",
              ends: true,
            },
            {
              ...person,
              userId: 8,
              plan: "pro",
              amountCents: 500,
              billingInterval: "month",
              at: "2026-11-06T12:00:00Z",
              ends: false,
            },
          ],
        })}
      />,
    );
    expect(html).toContain("Ends Nov 5, 2026");
    expect(html).toContain("Renews Nov 6, 2026");
  });

  it("has its own empty and failed wording", () => {
    expect(renderToStaticMarkup(<RenewalsPanel data={overview()} />)).toContain(
      "No renewals in the next 14 days.",
    );
    expect(
      renderToStaticMarkup(
        <RenewalsPanel data={overview({ renewals: null })} />,
      ),
    ).toContain("Couldn&#x27;t read upcoming renewals");
  });
});

describe("PlanMixPanel", () => {
  it("prints the four populations per plan", () => {
    const html = renderToStaticMarkup(
      <PlanMixPanel
        data={overview({
          planMix: [
            {
              planId: "team",
              planName: "Team",
              stripeSubscribers: 3,
              mrrCents: 2800,
              comped: 2,
              gifted: 1,
              free: 0,
            },
          ],
        })}
      />,
    );
    for (const label of ["Stripe", "Comped", "Gifted", "Free"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain("Team");
    expect(html).toContain("$28");
  });
});
