import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

/**
 * What applyTrialSubscriptionEvent does to a trial claim for each Stripe
 * subscription event, and that delivering the same event again moves nothing.
 *
 * The pool is a small stand-in for trial_claims that applies each UPDATE the
 * way its own SQL says: the states it moves from (its WHERE), the state it
 * moves to (its SET), and the claim match (this subscription, or the unlinked
 * claim the metadata names for the same account). Whether Postgres agrees,
 * concurrency included, is tests/integration/trial-webhook-idempotency.test.ts.
 */

interface Claim {
  id: number;
  user_id: number | null;
  plan: string;
  billing_interval: string;
  state: string;
  stripe_subscription_id: string | null;
  trial_end: Date | null;
}

const claims: Claim[] = [];
const mockQuery = vi.fn(async (sql: string, params: unknown[]) => {
  const [sub, id, userId, trialEnd] = params as [
    string,
    number,
    number | null,
    Date | null,
  ];
  if (/SET plan = \$2, billing_interval = \$3/.test(sql)) {
    const [, plan, interval] = params as [string, string, string];
    const hit = claims.find(
      (c) =>
        c.stripe_subscription_id === sub &&
        ["trialing", "canceled"].includes(c.state) &&
        (c.plan !== plan || c.billing_interval !== interval),
    );
    if (hit) Object.assign(hit, { plan, billing_interval: interval });
    return { rows: [] };
  }
  if (sql.trimStart().startsWith("SELECT")) {
    return {
      rows: claims.filter(
        (c) =>
          c.stripe_subscription_id === sub &&
          ["trialing", "canceled"].includes(c.state),
      ),
    };
  }
  const [set, where] = sql.split("WHERE");
  const to = /state = '(\w+)'/.exec(set)![1];
  const from = /state IN \(([^)]*)\)/.exec(where)
    ? /state IN \(([^)]*)\)/
        .exec(where)![1]
        .split(",")
        .map((s) => s.trim().replace(/'/g, ""))
    : [/state = '(\w+)'/.exec(where)![1]];
  const hit = claims.find(
    (c) =>
      (c.stripe_subscription_id === sub ||
        (c.id === id &&
          c.stripe_subscription_id === null &&
          c.user_id === userId)) &&
      from.includes(c.state),
  );
  if (!hit) return { rows: [] };
  hit.state = to;
  if (/stripe_subscription_id = \$1/.test(set))
    hit.stripe_subscription_id = sub;
  if (/trial_end = COALESCE\(\$4/.test(set) && trialEnd)
    hit.trial_end = trialEnd;
  return { rows: [{ id: hit.id, user_id: hit.user_id, plan: hit.plan }] };
});
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (sql: string, params: unknown[]) => mockQuery(sql, params),
  },
}));

const mockAudit = vi.fn();
vi.mock("@/lib/audit/record", () => ({
  emitAuditEvent: (...args: unknown[]) => mockAudit(...args),
}));

const { applyTrialSubscriptionEvent } =
  await import("@/lib/billing/trial-lifecycle");

const TRIAL_END = 1_800_604_800;

function sub(over: Partial<Stripe.Subscription> = {}): Stripe.Subscription {
  return {
    id: "sub_trial",
    status: "trialing",
    cancel_at_period_end: false,
    trial_end: TRIAL_END,
    metadata: { userId: "7", productId: "prod_pro", trialClaimId: "41" },
    ...over,
  } as Stripe.Subscription;
}

function event(type: string, id = `evt_${type}`): Stripe.Event {
  return { id, type } as Stripe.Event;
}

const claim = () => claims[0];

/** The trial events audited so far, as [event, claimId]. */
const audited = () =>
  mockAudit.mock.calls.map(([a]) => [a.event, a.metadata.claimId]);

beforeEach(() => {
  claims.length = 0;
  claims.push({
    id: 41,
    user_id: 7,
    plan: "pro_supporter",
    billing_interval: "month",
    state: "claimed",
    stripe_subscription_id: null,
    trial_end: null,
  });
  mockQuery.mockClear();
  mockAudit.mockReset();
});

async function twice(e: Stripe.Event, s: Stripe.Subscription) {
  await applyTrialSubscriptionEvent(e, s);
  const after = { ...claim() };
  const writes = mockAudit.mock.calls.length;
  await applyTrialSubscriptionEvent(e, s);
  expect(claim()).toEqual(after);
  return writes;
}

describe("customer.subscription.created", () => {
  it("links the claim the checkout made and starts the trial, once", async () => {
    await twice(event("customer.subscription.created"), sub());
    expect(claim()).toMatchObject({
      state: "trialing",
      stripe_subscription_id: "sub_trial",
      trial_end: new Date(TRIAL_END * 1000),
    });
    // The second delivery moves nothing. It is the same event, so both
    // carry its id, and the route's event claim and the registry's dedupe
    // on stripeEventId keep it to one row.
    expect(
      new Set(mockAudit.mock.calls.map(([a]) => a.metadata.stripeEventId)),
    ).toEqual(new Set(["evt_customer.subscription.created"]));
    expect(mockAudit.mock.calls[0][0]).toMatchObject({
      event: "billing.trial_started",
      actorLabel: "stripe",
      targetUserId: 7,
      metadata: { claimId: 41, plan: "pro_supporter" },
    });
  });

  it("confirms a claim the checkout already moved, and audits the start", async () => {
    Object.assign(claim(), {
      state: "trialing",
      stripe_subscription_id: "sub_trial",
    });
    await applyTrialSubscriptionEvent(
      event("customer.subscription.created"),
      sub(),
    );
    expect(audited()).toEqual([["billing.trial_started", 41]]);
  });

  it("repairs a claim left failed with the subscription on it", async () => {
    Object.assign(claim(), {
      state: "failed",
      stripe_subscription_id: "sub_trial",
    });
    await applyTrialSubscriptionEvent(
      event("customer.subscription.created"),
      sub(),
    );
    expect(claim().state).toBe("trialing");
  });

  it("never takes over a claim of another account or another subscription", async () => {
    await applyTrialSubscriptionEvent(
      event("customer.subscription.created"),
      sub({ metadata: { userId: "8", trialClaimId: "41" } }),
    );
    expect(claim().state).toBe("claimed");
    Object.assign(claim(), { stripe_subscription_id: "sub_other" });
    await applyTrialSubscriptionEvent(
      event("customer.subscription.created"),
      sub(),
    );
    expect(claim()).toMatchObject({
      state: "claimed",
      stripe_subscription_id: "sub_other",
    });
    expect(mockAudit).not.toHaveBeenCalled();
  });

  it("does nothing for a subscription that is not a trial", async () => {
    await applyTrialSubscriptionEvent(
      event("customer.subscription.created"),
      sub({ metadata: { userId: "7" }, status: "incomplete" }),
    );
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("does not start a trial from a created event that was already active", async () => {
    await applyTrialSubscriptionEvent(
      event("customer.subscription.created"),
      sub({ status: "active" }),
    );
    expect(claim().state).toBe("claimed");
  });
});

describe("customer.subscription.updated", () => {
  beforeEach(() => {
    Object.assign(claim(), {
      state: "trialing",
      stripe_subscription_id: "sub_trial",
    });
  });

  it("converts when the trial becomes active, once", async () => {
    await twice(
      event("customer.subscription.updated"),
      sub({ status: "active" }),
    );
    expect(claim().state).toBe("converted");
    expect(audited()).toEqual([["billing.trial_converted", 41]]);
  });

  it("cancels on cancel_at_period_end, once, and returns to trialing when it is unset", async () => {
    await twice(
      event("customer.subscription.updated", "evt_cancel"),
      sub({ cancel_at_period_end: true }),
    );
    expect(claim().state).toBe("canceled");
    expect(audited()).toEqual([["billing.trial_canceled", 41]]);

    await twice(event("customer.subscription.updated", "evt_resume"), sub());
    expect(claim().state).toBe("trialing");
    expect(audited()).toEqual([["billing.trial_canceled", 41]]);
  });

  it("follows a plan switch during the trial, so the claim and its audit name what will charge", async () => {
    const switched = (planId: string, interval: string) =>
      sub({
        metadata: { userId: "7", trialClaimId: "41", planId },
        items: {
          data: [{ price: { recurring: { interval } } }],
        } as unknown as Stripe.Subscription["items"],
      });
    await twice(
      event("customer.subscription.updated", "evt_switch"),
      switched("core_supporter", "year"),
    );
    expect(claim()).toMatchObject({
      plan: "core_supporter",
      billing_interval: "year",
      state: "trialing",
    });
    // A cancel after the switch keeps the new plan too.
    await applyTrialSubscriptionEvent(
      event("customer.subscription.updated", "evt_cancel"),
      { ...switched("core_supporter", "year"), cancel_at_period_end: true },
    );
    expect(claim()).toMatchObject({
      plan: "core_supporter",
      state: "canceled",
    });
    expect(mockAudit.mock.calls[0][0].metadata.plan).toBe("core_supporter");
  });

  it("ignores a plan the catalog does not know and an interval that is not a month or a year", async () => {
    const withPlan = (planId: string, interval: string) =>
      sub({
        metadata: { userId: "7", trialClaimId: "41", planId },
        items: {
          data: [{ price: { recurring: { interval } } }],
        } as unknown as Stripe.Subscription["items"],
      });
    for (const [planId, interval] of [
      ["legacy", "month"],
      ["free", "month"],
      ["pro_supporter", "week"],
    ]) {
      await applyTrialSubscriptionEvent(
        event("customer.subscription.updated"),
        withPlan(planId, interval),
      );
    }
    expect(claim()).toMatchObject({
      plan: "pro_supporter",
      billing_interval: "month",
    });
  });

  it("links a claim first when the update arrives before the created event", async () => {
    Object.assign(claim(), { state: "claimed", stripe_subscription_id: null });
    await applyTrialSubscriptionEvent(
      event("customer.subscription.updated"),
      sub({ cancel_at_period_end: true }),
    );
    expect(claim()).toMatchObject({
      state: "canceled",
      stripe_subscription_id: "sub_trial",
    });
    // The start is the created event's to audit, whenever it lands.
    await applyTrialSubscriptionEvent(
      event("customer.subscription.created"),
      sub(),
    );
    expect(claim().state).toBe("canceled");
    expect(audited()).toEqual([
      ["billing.trial_canceled", 41],
      ["billing.trial_started", 41],
    ]);
  });

  it("ends the trial when the live subscription is canceled", async () => {
    await twice(
      event("customer.subscription.updated"),
      sub({ status: "canceled" }),
    );
    expect(claim().state).toBe("ended");
    expect(audited()).toEqual([["billing.trial_ended", 41]]);
  });

  it("leaves a first charge that failed alone", async () => {
    await applyTrialSubscriptionEvent(
      event("customer.subscription.updated"),
      sub({ status: "past_due" }),
    );
    expect(claim().state).toBe("trialing");
    expect(mockAudit).not.toHaveBeenCalled();
  });

  it("never turns a converted trial back", async () => {
    claim().state = "converted";
    for (const s of [sub(), sub({ cancel_at_period_end: true })]) {
      await applyTrialSubscriptionEvent(
        event("customer.subscription.updated"),
        s,
      );
    }
    expect(claim().state).toBe("converted");
  });
});

describe("customer.subscription.deleted", () => {
  it("ends a trial that was canceled, once", async () => {
    Object.assign(claim(), {
      state: "canceled",
      stripe_subscription_id: "sub_trial",
    });
    await twice(
      event("customer.subscription.deleted"),
      sub({ status: "canceled", cancel_at_period_end: true }),
    );
    expect(claim().state).toBe("ended");
    expect(audited()).toEqual([["billing.trial_ended", 41]]);
  });

  it("ends a trial that reached its end with no payment", async () => {
    Object.assign(claim(), {
      state: "trialing",
      stripe_subscription_id: "sub_trial",
    });
    await applyTrialSubscriptionEvent(
      event("customer.subscription.deleted"),
      sub({ status: "canceled" }),
    );
    expect(claim().state).toBe("ended");
  });

  it("does not end a trial that converted: that is a paid plan ending", async () => {
    Object.assign(claim(), {
      state: "converted",
      stripe_subscription_id: "sub_trial",
    });
    await applyTrialSubscriptionEvent(
      event("customer.subscription.deleted"),
      sub({ status: "canceled" }),
    );
    expect(claim().state).toBe("converted");
    expect(mockAudit).not.toHaveBeenCalled();
  });
});

it("throws a database error, so the route answers 500 and Stripe redelivers", async () => {
  mockQuery.mockRejectedValueOnce(new Error("connection reset"));
  await expect(
    applyTrialSubscriptionEvent(event("customer.subscription.created"), sub()),
  ).rejects.toThrow("connection reset");
});
