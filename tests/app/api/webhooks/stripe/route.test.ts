/**
 * Tests for POST /api/webhooks/stripe, and its v3 spelling.
 *
 * This is the most security-critical route in the billing surface: it is
 * the one endpoint an attacker can call without a session, so signature
 * verification has to be real, not mocked away. The pg pool is mocked
 * (network/DB boundary) and getStripe() is mocked to return a client whose
 * `.webhooks` namespace is a REAL Stripe SDK instance (pure local
 * HMAC-SHA256 verification, no network call, no API-key validation) so
 * `constructEvent` runs its actual signature check against a genuinely
 * signed (or genuinely tampered) payload. Only the Stripe *business* API
 * calls (subscriptions.retrieve, customers.retrieve) are mocked.
 */
import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  beforeAll,
  afterAll,
  vi,
  type MockInstance,
} from "vitest";
import { NextRequest } from "next/server";
import Stripe from "stripe";

const mockQuery = vi.fn();
// A dispute's credit reversal runs in a transaction on one checked-out client.
const mockClientQuery = vi.fn();
const mockClientRelease = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (...args: unknown[]) => mockQuery(...args),
    connect: async () => ({
      query: (...args: unknown[]) => mockClientQuery(...args),
      release: () => mockClientRelease(),
    }),
  },
}));

// The ledger writes its own row and never throws (tests/lib/billing/billing-ledger.test.ts);
// here it is only checked for what the route hands it.
const mockRecordBillingEvent = vi.fn(async (_event: unknown) => true);
vi.mock("@/lib/billing/billing-ledger", () => ({
  recordBillingEvent: (event: unknown) => mockRecordBillingEvent(event),
}));

// The subscription rows and the daily snapshot read and write through their
// own connection (tests/integration/stripe-webhook-ledger.test.ts proves
// them against Postgres). Here they would eat the answers queued for the
// handler, so only what the route hands them is checked.
const mockRecordSubscriptionMovement = vi.fn(async (_m: unknown) => true);
vi.mock("@/lib/billing/subscription-ledger", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/billing/subscription-ledger")
  >()),
  recordSubscriptionMovement: (m: unknown) => mockRecordSubscriptionMovement(m),
}));
const mockUpsertTodaySnapshot = vi.fn(async () => true);
vi.mock("@/lib/billing/mrr", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/billing/mrr")>()),
  upsertTodaySnapshot: () => mockUpsertTodaySnapshot(),
}));

// The route reads the plan through lib/billing/stripe-catalog, which carries
// Next's `server-only` marker. Under plain Node that package throws on load.
vi.mock("server-only", () => ({}));

const mockSubRetrieve = vi.fn();
const mockSubCancel = vi.fn();
const mockCustomerRetrieve = vi.fn();
const mockProductRetrieve = vi.fn();
const mockPaymentIntentRetrieve = vi.fn();
const mockChargeRetrieve = vi.fn();
const mockDisputeUpdate = vi.fn();
const mockGetStripe = vi.fn();
vi.mock("@/lib/billing/stripe", () => ({
  getStripe: () => mockGetStripe(),
}));

/**
 * What stripe.subscriptions.retrieve answers, keyed by subscription id.
 *
 * The subscription and invoice handlers re-read the live subscription rather
 * than trusting the event's snapshot, because Stripe does not deliver in order.
 * signedRequest() records each subscription event's own object here, and an
 * invoice's subscription as plainly active, unless the test already put
 * something there: a test about a snapshot that has gone stale sets the live
 * answer first.
 */
const liveSubscriptions = new Map<string, Record<string, unknown>>();

// Billing emails are asserted on directly. The templates stay real, so a
// test still sees exactly what would have been sent.
const mockSendEmail = vi.fn();
vi.mock("@/lib/email/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email/email")>()),
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
}));

// The three credit-reversal calls behind charge.refunded and
// charge.dispute.created. Their internals are covered by their own suites;
// what was untested is the WIRING -- the case labels, the partial-refund
// early break, and the payment_intent extraction that has to handle both a
// bare id string and an expanded object. Everything else in these modules
// stays real so the payment_intent.succeeded tests above keep exercising the
// crediting path through the mocked pool (AUDIT-013#cov-11).
const mockReverseAiCreditPurchase = vi.fn();
// creditAiCreditPurchase still runs for real against the mocked pool; the spy
// is only there so a test can say it was never reached.
const mockCreditAiCreditPurchase = vi.fn();
let realCreditAiCreditPurchase: (typeof import("@/lib/billing/ai-usage"))["creditAiCreditPurchase"];
vi.mock("@/lib/billing/ai-usage", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/billing/ai-usage")>();
  realCreditAiCreditPurchase = actual.creditAiCreditPurchase;
  return {
    ...actual,
    reverseAiCreditPurchase: (...args: unknown[]) =>
      mockReverseAiCreditPurchase(...args),
    creditAiCreditPurchase: (
      ...args: Parameters<typeof actual.creditAiCreditPurchase>
    ) => mockCreditAiCreditPurchase(...args),
  };
});

const mockReverseGithubCreditPurchase = vi.fn();
vi.mock("@/lib/billing/github-review-usage", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/billing/github-review-usage")
  >()),
  reverseGithubCreditPurchase: (...args: unknown[]) =>
    mockReverseGithubCreditPurchase(...args),
}));

const mockReverseBrowserbaseCreditPurchase = vi.fn();
vi.mock("@/lib/billing/browserbase-usage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/billing/browserbase-usage")>()),
  reverseBrowserbaseCreditPurchase: (...args: unknown[]) =>
    mockReverseBrowserbaseCreditPurchase(...args),
}));

// The unmatched-payment alert is asserted on directly. Left real, it would
// resolve the webhook URL through the same mocked pool and consume queued
// answers meant for the handler.
const mockSendAdminAlert = vi.fn();
vi.mock("@/lib/admin/alert-webhook", () => ({
  sendAdminAlert: (...args: unknown[]) => mockSendAdminAlert(...args),
}));

// Audit rows are asserted on directly. Left real, the writer would INSERT
// through the mocked pool and eat the answers queued for the handler.
const mockEmitAuditEvent = vi.fn();
vi.mock("@/lib/audit/record", () => ({
  emitAuditEvent: (...args: unknown[]) => mockEmitAuditEvent(...args),
}));

// The client IP is read from next/headers, which has no request scope here.
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "203.0.113.9",
}));

// The referral moves have their own suites (tests/lib/referrals). Left real
// they would read the mocked pool and eat the answers queued for the handler,
// so only the wiring is checked here.
const mockConvertReferral = vi.fn(async (..._args: unknown[]) => {});
const mockReverseReferral = vi.fn(async (..._args: unknown[]) => {});
vi.mock("@/lib/referrals/conversion", () => ({
  convertReferralForInvoice: (...args: unknown[]) =>
    mockConvertReferral(...args),
}));
vi.mock("@/lib/referrals/payout", () => ({
  reverseReferralForCharge: (...args: unknown[]) =>
    mockReverseReferral(...args),
}));

// The trial moves have their own suite (tests/lib/billing/trial-lifecycle.test.ts)
// and are proved against Postgres in tests/integration/trial-webhook-idempotency.
// Here only the wiring: which subscription each event hands over.
const mockApplyTrial = vi.fn(async (..._args: unknown[]) => {});
vi.mock("@/lib/billing/trial-lifecycle", () => ({
  applyTrialSubscriptionEvent: (...args: unknown[]) => mockApplyTrial(...args),
}));

const { POST } = await import("@/app/api/webhooks/stripe/route");
const { getAuditEventDef } = await import("@/lib/audit/registry");
const { subscriptionMovementKind } =
  await import("@/lib/billing/subscription-ledger");

// A real Stripe SDK instance purely to get the real, local, network-free
// webhooks.constructEvent / generateTestHeaderString implementation.
const realWebhooks = new Stripe("sk_test_fake_key_for_signature_tests_only")
  .webhooks;

const WEBHOOK_SECRET = "whsec_test_secret_for_signing_only";
const originalWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

beforeAll(() => {
  process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
});

afterAll(() => {
  if (originalWebhookSecret === undefined) {
    delete process.env.STRIPE_WEBHOOK_SECRET;
  } else {
    process.env.STRIPE_WEBHOOK_SECRET = originalWebhookSecret;
  }
});

function recordLiveSubscription(payload: string): void {
  let event: {
    type?: string;
    data?: { object?: Record<string, unknown> };
  };
  try {
    event = JSON.parse(payload);
  } catch {
    return;
  }
  const object = event.data?.object;
  if (!object || typeof event.type !== "string") return;
  if (event.type.startsWith("customer.subscription.")) {
    const id = object.id;
    if (typeof id === "string" && !liveSubscriptions.has(id)) {
      liveSubscriptions.set(id, object);
    }
  } else if (event.type.startsWith("invoice.")) {
    const parent = object.parent as {
      subscription_details?: { subscription?: unknown };
    } | null;
    const id = parent?.subscription_details?.subscription;
    if (typeof id === "string" && !liveSubscriptions.has(id)) {
      liveSubscriptions.set(id, { id, status: "active", metadata: {} });
    }
  }
}

function signedRequest(
  payload: string,
  secret = WEBHOOK_SECRET,
  path = "/api/webhooks/stripe",
): NextRequest {
  recordLiveSubscription(payload);
  const header = realWebhooks.generateTestHeaderString({ payload, secret });
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "stripe-signature": header },
    body: payload,
  });
}

function unsignedRequest(
  payload: string,
  signatureHeader?: string,
  path = "/api/webhooks/stripe",
): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: signatureHeader ? { "stripe-signature": signatureHeader } : {},
    body: payload,
  });
}

function fakeStripe() {
  return {
    webhooks: realWebhooks,
    subscriptions: { retrieve: mockSubRetrieve, cancel: mockSubCancel },
    customers: { retrieve: mockCustomerRetrieve },
    products: { retrieve: mockProductRetrieve },
    paymentIntents: { retrieve: mockPaymentIntentRetrieve },
    charges: { retrieve: mockChargeRetrieve },
    disputes: { update: mockDisputeUpdate },
  };
}

/**
 * Stripe's own error shape for an object it does not have. The handler now
 * tells this apart from an unreachable Stripe, so a suite that wants the
 * "product has no metadata" path has to throw the right one.
 */
function resourceMissing(message: string) {
  return Object.assign(new Error(message), {
    code: "resource_missing",
    statusCode: 404,
  });
}

beforeEach(() => {
  mockQuery.mockReset();
  mockRecordBillingEvent.mockClear();
  mockRecordSubscriptionMovement.mockClear();
  mockUpsertTodaySnapshot.mockClear();
  liveSubscriptions.clear();
  mockSubRetrieve.mockReset();
  mockSubRetrieve.mockImplementation(async (id: string) => {
    const live = liveSubscriptions.get(id);
    if (!live) throw resourceMissing(`No such subscription: '${id}'`);
    return live;
  });
  mockSubCancel.mockReset();
  mockSubCancel.mockImplementation(async (id: string) => ({
    id,
    status: "canceled",
  }));
  mockCustomerRetrieve.mockReset();
  mockProductRetrieve.mockReset();
  mockProductRetrieve.mockResolvedValue({ metadata: {} });
  mockPaymentIntentRetrieve.mockReset();
  mockPaymentIntentRetrieve.mockImplementation(async (id: string) => ({
    id,
    metadata: {},
  }));
  mockChargeRetrieve.mockReset();
  mockChargeRetrieve.mockImplementation(async (id: string) => ({
    id,
    amount: 0,
    amount_refunded: 0,
    refunded: false,
    disputed: false,
  }));
  mockDisputeUpdate.mockReset();
  mockDisputeUpdate.mockImplementation(async (id: string) => ({ id }));
  mockSendEmail.mockReset();
  mockSendEmail.mockResolvedValue(undefined);
  mockGetStripe.mockReset();
  mockGetStripe.mockReturnValue(fakeStripe());
  mockSendAdminAlert.mockReset();
  mockSendAdminAlert.mockResolvedValue({ delivered: false, reason: "test" });
  mockEmitAuditEvent.mockReset();
  mockReverseAiCreditPurchase.mockReset();
  mockReverseAiCreditPurchase.mockResolvedValue({ reversed: false });
  mockCreditAiCreditPurchase.mockReset();
  mockCreditAiCreditPurchase.mockImplementation(
    (...args: Parameters<typeof realCreditAiCreditPurchase>) =>
      realCreditAiCreditPurchase(...args),
  );
  mockClientQuery.mockReset();
  mockClientQuery.mockResolvedValue({ rows: [], rowCount: 0 });
  mockClientRelease.mockReset();
  mockReverseGithubCreditPurchase.mockReset();
  mockReverseGithubCreditPurchase.mockResolvedValue({ reversed: false });
  mockReverseBrowserbaseCreditPurchase.mockReset();
  mockReverseBrowserbaseCreditPurchase.mockResolvedValue({ reversed: false });
});

const badgeRow = { rows: [{ id: 9 }] };

// What the ownership guard binds for "this row is still on a live
// subscription". Spelled out rather than imported from the source: asserting a
// parameter against the very constant that produced it proves nothing.
const LIVE_STATUSES = ["active", "trialing", "past_due", "canceling"];

// The billing stamp of a subscription object with no priced items: no
// amount, no period end, not cancelling.
const NO_STAMP = [null, null, false];

describe("POST /api/webhooks/stripe: transport and signature verification", () => {
  it("returns 503 without reading the body/signature when Stripe is not configured", async () => {
    mockGetStripe.mockReturnValue(null);
    const res = await POST(unsignedRequest("{}"));
    expect(res.status).toBe(503);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a request with no stripe-signature header at all", async () => {
    const res = await POST(unsignedRequest(JSON.stringify({ id: "evt_1" })));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("Invalid signature");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a tampered payload signed for a different body", async () => {
    const signedForA = realWebhooks.generateTestHeaderString({
      payload: JSON.stringify({ id: "evt_A" }),
      secret: WEBHOOK_SECRET,
    });
    const res = await POST(
      unsignedRequest(JSON.stringify({ id: "evt_B_tampered" }), signedForA),
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("Invalid signature");
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a syntactically-present but garbage signature", async () => {
    const garbage = `t=${Math.floor(Date.now() / 1000)},v1=deadbeef`;
    const res = await POST(
      unsignedRequest(JSON.stringify({ id: "evt_1" }), garbage),
    );
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a payload signed with the wrong secret", async () => {
    const payload = JSON.stringify({ id: "evt_1" });
    const wrongSecretHeader = realWebhooks.generateTestHeaderString({
      payload,
      secret: "whsec_totally_different_secret",
    });
    const res = await POST(unsignedRequest(payload, wrongSecretHeader));
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("accepts a genuinely, correctly signed payload", async () => {
    mockQuery.mockResolvedValueOnce({
      rowCount: 1,
      rows: [{ event_id: "evt_ok" }],
    });
    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_ok",
          type: "customer.created",
          data: { object: {} },
        }),
      ),
    );
    expect(res.status).toBe(200);
  });
});

describe("POST /api/v3/webhooks/stripe: the address Stripe was given before 4.0", () => {
  it("is answered by the same handler, and only a signed delivery tells the operator to move it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const forged = await POST(
      unsignedRequest(
        JSON.stringify({ id: "evt_1" }),
        "t=1,v1=deadbeef",
        "/api/v3/webhooks/stripe",
      ),
    );
    expect(forged.status).toBe(400);
    expect(warn).not.toHaveBeenCalled();

    mockQuery.mockResolvedValue({
      rowCount: 1,
      rows: [{ event_id: "evt_v3" }],
    });
    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_v3",
          type: "customer.created",
          data: { object: {} },
        }),
        WEBHOOK_SECRET,
        "/api/v3/webhooks/stripe",
      ),
    );
    expect(res.status).toBe(200);
    expect(warn.mock.calls[0]?.[0]).toContain(
      "Stripe is still calling /api/v3/webhooks/stripe: change the webhook endpoint URL in the Stripe dashboard to /api/webhooks/stripe",
    );
    warn.mockRestore();
  });
});

describe("POST /api/webhooks/stripe: idempotency", () => {
  it("short-circuits on a replayed event without running any handler logic", async () => {
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });
    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_replay",
          type: "invoice.payment_failed",
          data: { object: { customer: "cus_1" } },
        }),
      ),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({ received: true, replay: true });
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("still processes the event when the idempotency check itself fails (table missing)", async () => {
    mockQuery.mockRejectedValueOnce(new Error("relation does not exist"));
    mockQuery.mockResolvedValueOnce({
      rowCount: 1,
      rows: [{ id: 42, email: "a@b.com" }],
    }); // UPDATE users
    mockQuery.mockResolvedValueOnce(badgeRow); // badge SELECT
    mockQuery.mockResolvedValueOnce({ rows: [] }); // badge INSERT

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_no_idem_table",
          type: "checkout.session.completed",
          data: {
            object: {
              customer: "cus_1",
              subscription: "sub_1",
              customer_email: null,
              metadata: { userId: "42", planId: "pro" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.received).toBe(true);
    expect(json.replay).toBeUndefined();
    // Idempotency insert attempt + UPDATE + 2 badge queries.
    expect(mockQuery).toHaveBeenCalledTimes(4);
  });
});

function withIdempotency(eventId: string) {
  mockQuery.mockResolvedValueOnce({
    rowCount: 1,
    rows: [{ event_id: eventId }],
  });
}

describe("POST /api/webhooks/stripe: checkout.session.completed", () => {
  it("upgrades the user by userId and grants the premium badge", async () => {
    withIdempotency("evt_checkout_1");
    mockQuery.mockResolvedValueOnce({
      rowCount: 1,
      rows: [{ id: 42, email: "a@b.com" }],
    }); // UPDATE by userId
    mockQuery.mockResolvedValueOnce(badgeRow); // badge SELECT
    mockQuery.mockResolvedValueOnce({ rows: [] }); // badge INSERT

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_checkout_1",
          type: "checkout.session.completed",
          data: {
            object: {
              customer: "cus_1",
              subscription: "sub_1",
              customer_email: "ignored@example.com",
              metadata: { userId: "42", planId: "pro" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(4);

    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("WHERE id = $5");
    expect(params).toEqual(["pro", "cus_1", "sub_1", "active", 42]);

    const [badgeSelectSql] = mockQuery.mock.calls[2];
    expect(badgeSelectSql).toContain("badges WHERE name = 'premium'");
    const [badgeInsertSql, badgeInsertParams] = mockQuery.mock.calls[3];
    expect(badgeInsertSql).toContain("user_badges");
    expect(badgeInsertParams).toEqual([42, 9]);
  });

  it("falls back to matching by email when there is no userId, without granting a badge or throwing when no user matches", async () => {
    withIdempotency("evt_checkout_2");
    // No valid planId in metadata -> tries the subscription-metadata fallback.
    mockSubRetrieve.mockResolvedValue({
      metadata: {},
      items: { data: [{ price: { nickname: "" } }] },
    });
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // UPDATE by email, no match
    mockQuery.mockResolvedValueOnce({ rows: [] }); // account lookup: nobody, so it is reported

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_checkout_2",
          type: "checkout.session.completed",
          data: {
            object: {
              customer: "cus_9",
              subscription: "sub_9",
              customer_email: "who@example.com",
              metadata: {},
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockSubRetrieve).toHaveBeenCalledWith("sub_9", expect.anything());
    expect(mockQuery).toHaveBeenCalledTimes(3); // idempotency + email UPDATE + account lookup, no badge queries

    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("LOWER(email) = LOWER($5)");
    expect(params[0]).toBe("free");
    expect(params[4]).toBe("who@example.com");
  });

  it("withholds BOTH the plan and the badge when the session's payment_status is unpaid", async () => {
    withIdempotency("evt_checkout_unpaid");
    mockQuery.mockResolvedValueOnce({
      rowCount: 1,
      rows: [{ id: 42, email: "a@b.com" }],
    }); // UPDATE by userId

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_checkout_unpaid",
          type: "checkout.session.completed",
          data: {
            object: {
              customer: "cus_1",
              subscription: "sub_1",
              customer_email: "ignored@example.com",
              payment_status: "unpaid",
              metadata: { userId: "42", planId: "pro" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    // Idempotency + UPDATE only -- no badge SELECT/INSERT.
    expect(mockQuery).toHaveBeenCalledTimes(2);
    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("plan = $1");
    expect(params[0]).toBe("free");
    expect(params[3]).toBe("incomplete");
  });

  it("an unpaid session cannot downgrade a row already on another live subscription", async () => {
    // The scenario: a subscriber on an active plan opens a second checkout to
    // change plans and does not finish paying. Stripe still sends
    // checkout.session.completed with payment_status "unpaid", and the write
    // below is plan=free, status=incomplete, keyed on the metadata userId
    // alone. Without a guard that wipes a live plan and repoints
    // stripe_subscription_id at the abandoned subscription, from an event
    // that reports itself as handled.
    //
    // The paid branch stays unguarded on purpose (the test above proves it
    // still writes unconditionally): this handler is what grants the plan on
    // the normal path and usually arrives before customer.subscription.updated.
    withIdempotency("evt_checkout_unpaid_guard");
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // guard refused
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // email fallback, also refused
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 42 }] }); // the account exists: refused, not unmatched

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_checkout_unpaid_guard",
          type: "checkout.session.completed",
          data: {
            object: {
              customer: "cus_1",
              subscription: "sub_abandoned",
              customer_email: "a@b.com",
              payment_status: "unpaid",
              metadata: { userId: "42", planId: "pro" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);

    const [sql, params] = mockQuery.mock.calls[1];
    // The ownership predicate, same rule the subscription handlers use: a row
    // bound to a live subscription is only moved by that subscription's own
    // events. A first-time buyer's row is NULL here, so a genuinely pending
    // first checkout is still recorded.
    expect(sql).toContain("stripe_subscription_id IS NULL");
    expect(sql).toContain("stripe_subscription_id = $3");
    expect(sql).toContain("subscription_status = ANY($6::text[])");
    expect(params[5]).toEqual(
      expect.arrayContaining(["active", "trialing", "canceling"]),
    );
  });
});

describe("POST /api/webhooks/stripe: payment_intent.succeeded (AI credit purchase)", () => {
  it("credits the purchasing user's AI token balance via the idempotent credit function", async () => {
    withIdempotency("evt_pi_1");
    // The credit guard-insert + balance increment is one atomic CTE now.
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 42 }] }); // credit CTE
    mockQuery.mockResolvedValueOnce({
      rows: [{ email: "buyer@example.dev" }],
    }); // recipient lookup for the credit receipt

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_pi_1",
          type: "payment_intent.succeeded",
          data: {
            object: {
              id: "pi_1",
              // Must match the ai_credits_1m tier price (1000c); the handler
              // refuses to credit on an amount/tier-price mismatch.
              amount_received: 1000,
              metadata: { userId: "42", aiCreditTierId: "ai_credits_1m" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    // The idempotency INSERT, then exactly one credit statement.
    //
    // Asserted by statement shape rather than by call count. A credited
    // purchase now also looks the buyer's address up and sends them a
    // receipt, so the handler issues more queries than it used to, and a bare
    // count cannot tell that read apart from a second credit write, which is
    // what this test is actually about.
    const creditCalls = mockQuery.mock.calls.filter((c) =>
      String(c[0]).includes("INSERT INTO ai_credit_purchases"),
    );
    expect(creditCalls).toHaveLength(1);
    const [creditSql, creditParams] = creditCalls[0];
    expect(creditSql).toContain("ai_credit_balance = ai_credit_balance +");
    expect(creditParams).toEqual(["pi_1", 42, 1_000_000]);
    expect(mockRecordBillingEvent.mock.calls[0][0]).toMatchObject({
      stripeEventId: "evt_pi_1",
      kind: "credit_purchase",
      userId: 42,
      stripePaymentIntentId: "pi_1",
      amountCents: 1000,
      detail: { credit: "ai" },
    });
  });

  it("records a donation as money received, with no account and no alert", async () => {
    withIdempotency("evt_don_1");
    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_don_1",
          type: "payment_intent.succeeded",
          created: 1_800_000_000,
          data: {
            object: {
              id: "pi_don_1",
              amount_received: 1000,
              currency: "usd",
              metadata: { purpose: "donation" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockRecordBillingEvent).toHaveBeenCalledTimes(1);
    const event = mockRecordBillingEvent.mock.calls[0][0];
    expect(event).toMatchObject({
      kind: "credit_purchase",
      reason: "donation",
      stripePaymentIntentId: "pi_don_1",
      amountCents: 1000,
    });
    expect(event).not.toHaveProperty("userId");
  });

  it("does not double-credit when the ai_credit_purchases guard already has this payment intent recorded (e.g. confirmAiCreditPurchase already applied it)", async () => {
    withIdempotency("evt_pi_2");
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // ai_credit_purchases INSERT conflicts

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_pi_2",
          type: "payment_intent.succeeded",
          data: {
            object: {
              id: "pi_2",
              amount_received: 1000,
              metadata: { userId: "42", aiCreditTierId: "ai_credits_1m" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    // Idempotency INSERT + the ai_credit_purchases INSERT attempt only --
    // addAiCreditBalance was never reached.
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("silently no-ops for a PaymentIntent with no aiCreditTierId metadata (e.g. a subscription invoice's own PaymentIntent)", async () => {
    withIdempotency("evt_pi_sub");

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_pi_sub",
          type: "payment_intent.succeeded",
          data: {
            object: {
              id: "pi_sub_1",
              metadata: { userId: "42" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    // Idempotency INSERT only -- every PaymentIntent Stripe creates fires
    // this event, including a subscription's own invoice PaymentIntent.
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("logs and does not credit anything when aiCreditTierId is present but does not resolve to a known tier", async () => {
    withIdempotency("evt_pi_bad_tier");

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_pi_bad_tier",
          type: "payment_intent.succeeded",
          data: {
            object: {
              id: "pi_bad",
              metadata: { userId: "42", aiCreditTierId: "not_a_real_tier" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("logs and does not credit anything when aiCreditTierId is present but userId is missing", async () => {
    withIdempotency("evt_pi_no_user");

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_pi_no_user",
          type: "payment_intent.succeeded",
          data: {
            object: {
              id: "pi_no_user",
              metadata: { aiCreditTierId: "ai_credits_1m" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("refuses to credit when the settled amount does not match the tier price", async () => {
    // Anti-fraud drift guard: ai_credits_1m is 1000c, but this PaymentIntent
    // settled only 500c. The handler must NOT credit -- only the idempotency
    // INSERT runs, never the ai_credit_purchases INSERT or the balance UPDATE.
    withIdempotency("evt_pi_underpaid");

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_pi_underpaid",
          type: "payment_intent.succeeded",
          data: {
            object: {
              id: "pi_underpaid",
              amount_received: 500,
              metadata: { userId: "42", aiCreditTierId: "ai_credits_1m" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/webhooks/stripe: customer.subscription.created", () => {
  it("upgrades by userId metadata and grants the badge for a paid plan", async () => {
    withIdempotency("evt_sub_created_1");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 42 }] }); // UPDATE by userId
    mockQuery.mockResolvedValueOnce(badgeRow);
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // recipient lookup (best-effort "subscription started" email)

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_created_1",
          type: "customer.subscription.created",
          data: {
            object: {
              id: "sub_1",
              customer: "cus_1",
              status: "active",
              metadata: { userId: "42", planId: "team" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(5);
    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("WHERE id = $7");
    expect(params).toEqual([
      "team",
      "sub_1",
      "active",
      "cus_1",
      null,
      LIVE_STATUSES,
      42,
      ...NO_STAMP,
    ]);
    // Priced from the catalog, since the object names no amount.
    expect(mockRecordSubscriptionMovement).toHaveBeenCalledTimes(1);
    expect(mockRecordSubscriptionMovement.mock.calls[0][0]).toMatchObject({
      stripeEventId: "evt_sub_created_1",
      userId: 42,
      subscriptionId: "sub_1",
      after: { plan: "team", mrrCents: 2900 },
      fallbackBefore: { mrrCents: 0 },
    });
  });

  it("stamps what the subscription bills and hands the ledger its MRR", async () => {
    withIdempotency("evt_sub_created_stamped");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 42 }] }); // UPDATE by userId
    mockQuery.mockResolvedValue({ rows: [] }); // badge, recipient

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_created_stamped",
          created: 1_800_000_000,
          type: "customer.subscription.created",
          data: {
            object: {
              id: "sub_y",
              customer: "cus_1",
              status: "active",
              cancel_at_period_end: false,
              metadata: { userId: "42", planId: "pro" },
              items: {
                data: [
                  {
                    quantity: 1,
                    current_period_end: 1_831_536_000,
                    price: {
                      unit_amount: 4800,
                      recurring: { interval: "year", interval_count: 1 },
                    },
                  },
                ],
              },
            },
          },
        }),
      ),
    );

    expect(res.status).toBe(200);
    const [, params] = mockQuery.mock.calls[1];
    expect(params.slice(4)).toEqual([
      "year",
      LIVE_STATUSES,
      42,
      4800,
      new Date(1_831_536_000 * 1000),
      false,
    ]);
    expect(mockRecordSubscriptionMovement.mock.calls[0][0]).toEqual({
      stripeEventId: "evt_sub_created_stamped",
      occurredAt: new Date(1_800_000_000 * 1000),
      userId: 42,
      customerId: "cus_1",
      subscriptionId: "sub_y",
      // 4800 a year is 400 a month: the billed amount, not the catalog's.
      after: {
        plan: "pro",
        billingInterval: "year",
        mrrCents: 400,
        estimated: false,
      },
      fallbackBefore: {
        plan: null,
        billingInterval: null,
        mrrCents: 0,
        estimated: true,
      },
    });
  });

  it("writes no ledger row when the create matched no account", async () => {
    withIdempotency("evt_sub_created_nobody");
    mockQuery.mockResolvedValue({ rowCount: 0, rows: [] });
    mockCustomerRetrieve.mockResolvedValue({ email: null });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_created_nobody",
          type: "customer.subscription.created",
          data: {
            object: {
              id: "sub_nobody",
              customer: "cus_nobody",
              status: "incomplete",
              metadata: {},
            },
          },
        }),
      ),
    );

    expect(res.status).toBe(200);
    expect(mockRecordSubscriptionMovement).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });

  it("refuses to overwrite a row that already records this subscription, so a redelivered create cannot undo the activation that followed it", async () => {
    // Stripe promises delivery, not order. `created` is the one event whose
    // place in the sequence is knowable -- it is always first -- so anything
    // already written against this subscription id came later and must win.
    // Without the guard, a create redelivered after the buyer confirmed
    // payment wrote "free"/"incomplete" back over an active elite plan.
    withIdempotency("evt_sub_created_late");
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // UPDATE by userId, guard refuses
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // UPDATE by customer, guard refuses
    mockCustomerRetrieve.mockResolvedValue({ email: null });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 42 }] }); // the account exists: refused, not unmatched

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_created_late",
          type: "customer.subscription.created",
          data: {
            object: {
              id: "sub_late",
              customer: "cus_late",
              status: "incomplete",
              metadata: { userId: "42", planId: "team" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    const [sql] = mockQuery.mock.calls[1];
    expect(sql).toContain("stripe_subscription_id IS DISTINCT FROM $2");
    // No badge work and no "subscription started" email lookup ran: nothing
    // was written. The one extra query is the read that tells a refusal
    // from an event with no account at all.
    expect(mockQuery).toHaveBeenCalledTimes(4);
  });

  it("recovers the plan from the Stripe product's vulnradar_id when the subscription carries no metadata", async () => {
    // Products are stamped with metadata.vulnradar_id by getOrCreateStripePriceId
    // (lib/billing/stripe-catalog.ts). The lookup used to read
    // metadata.productId, a key no product has carried since the catalog was
    // reused, so this fallback always answered "free" for a paying customer.
    withIdempotency("evt_sub_created_2");
    mockProductRetrieve.mockResolvedValue({
      id: "prod_REAL_STRIPE_ID",
      metadata: { vulnradar_id: "team_monthly" },
    });
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 55 }] }); // UPDATE by stripe_customer_id
    mockQuery.mockResolvedValueOnce(badgeRow); // badge SELECT
    mockQuery.mockResolvedValueOnce({ rows: [] }); // badge INSERT
    mockQuery.mockResolvedValueOnce({ rows: [] }); // recipient lookup

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_created_2",
          type: "customer.subscription.created",
          data: {
            object: {
              id: "sub_2",
              customer: "cus_2",
              status: "active",
              metadata: {},
              items: { data: [{ price: { product: "prod_REAL_STRIPE_ID" } }] },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockProductRetrieve).toHaveBeenCalledWith("prod_REAL_STRIPE_ID");
    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("WHERE stripe_customer_id = $4");
    expect(params[0]).toBe("team");
    const [badgeInsertSql] = mockQuery.mock.calls[3];
    expect(badgeInsertSql).toContain("user_badges");
  });

  it("takes the plan from the billed price over subscription metadata that a plan change left behind", async () => {
    // A plan change made in Stripe (the dashboard, the billing portal) swaps
    // the price and leaves the metadata stamped at checkout untouched. The
    // price is what the customer is charged for, so it decides.
    withIdempotency("evt_sub_created_price_first");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 42 }] }); // UPDATE by userId
    mockQuery.mockResolvedValueOnce(badgeRow);
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // recipient lookup

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_created_price_first",
          type: "customer.subscription.created",
          data: {
            object: {
              id: "sub_pf",
              customer: "cus_pf",
              status: "active",
              metadata: { userId: "42", planId: "pro" },
              items: {
                data: [
                  {
                    price: {
                      product: "prod_pf",
                      metadata: { vulnradar_id: "pro_monthly" },
                    },
                  },
                ],
              },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    const [, params] = mockQuery.mock.calls[1];
    expect(params[0]).toBe("pro");
  });

  it("still resolves to free when neither the price, the product nor the metadata names a plan", async () => {
    withIdempotency("evt_sub_created_unknown");
    mockProductRetrieve.mockResolvedValue({ id: "prod_x", metadata: {} });
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 55 }] }); // UPDATE by stripe_customer_id

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_created_unknown",
          type: "customer.subscription.created",
          data: {
            object: {
              id: "sub_x",
              customer: "cus_x",
              status: "active",
              metadata: {},
              items: { data: [{ price: { product: "prod_x" } }] },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    // No badge grant: nothing named a paid plan.
    expect(mockQuery).toHaveBeenCalledTimes(2);
    const [, params] = mockQuery.mock.calls[1];
    expect(params[0]).toBe("free");
  });

  it("falls all the way through to the customers.retrieve + email fallback when neither userId nor customer-id matches", async () => {
    withIdempotency("evt_sub_created_3");
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // customer-id UPDATE, no match
    mockCustomerRetrieve.mockResolvedValue({ email: "found@example.com" });
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 88 }] }); // email UPDATE
    mockQuery.mockResolvedValueOnce(badgeRow);
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [] }); // recipient lookup (best-effort "subscription started" email)

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_created_3",
          type: "customer.subscription.created",
          data: {
            object: {
              id: "sub_3",
              customer: "cus_3",
              status: "active",
              metadata: { planId: "pro" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockCustomerRetrieve).toHaveBeenCalledWith("cus_3");
    expect(mockQuery).toHaveBeenCalledTimes(6);
    const [emailSql, emailParams] = mockQuery.mock.calls[2];
    expect(emailSql).toContain("LOWER(email) = LOWER($7)");
    expect(emailParams[6]).toBe("found@example.com");
  });

  it("withholds BOTH the plan and the badge while the subscription is still incomplete", async () => {
    // payment_behavior: "default_incomplete" (app/actions/stripe.ts) makes
    // this the normal state of a subscription the instant it's created --
    // the client hasn't confirmed the PaymentElement yet, so no money has
    // actually moved. Writing the real plan here is the exact bug reported:
    // clicking a plan (before ever paying) immediately upgraded the
    // account's plan column, granting real feature limits with nothing
    // charged. The badge is a secondary, less severe instance of the same
    // bug and was the only thing an earlier fix caught here.
    withIdempotency("evt_sub_created_incomplete");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 42 }] }); // UPDATE by userId

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_created_incomplete",
          type: "customer.subscription.created",
          data: {
            object: {
              id: "sub_incomplete",
              customer: "cus_1",
              status: "incomplete",
              metadata: { userId: "42", planId: "team" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    // Idempotency + UPDATE only -- no badge SELECT/INSERT.
    expect(mockQuery).toHaveBeenCalledTimes(2);
    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("plan = $1");
    expect(params[0]).toBe("free");
  });
});

describe("POST /api/webhooks/stripe: customer.subscription.updated", () => {
  it("updates plan and status by stripe_customer_id, resolving the plan from subscription metadata", async () => {
    withIdempotency("evt_sub_updated_1");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // previous email/plan pre-read (best-effort change email)
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_updated_1",
          type: "customer.subscription.updated",
          data: {
            object: {
              id: "sub_5",
              customer: "cus_5",
              status: "active",
              metadata: { productId: "team_monthly" },
              items: { data: [{ price: { product: "prod_unrelated" } }] },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(3);
    const [sql, params] = mockQuery.mock.calls[2];
    expect(sql).toContain("WHERE stripe_customer_id = $3");
    expect(params).toEqual([
      "team",
      "active",
      "cus_5",
      null,
      "sub_5",
      LIVE_STATUSES,
      ...NO_STAMP,
    ]);
  });

  // A subscription bought before 4.0 keeps billing a price whose vulnradar_id
  // and checkout metadata still say core_supporter / pro_supporter /
  // elite_supporter until it ends. The webhook must write the plan that
  // replaced the old one (the users.plan CHECK only accepts the new ids).
  it.each([
    ["core_supporter_monthly", "pro"],
    ["core_supporter_yearly", "pro"],
    ["pro_supporter_monthly", "pro"],
    ["elite_supporter_monthly", "team"],
  ])(
    "resolves the still-billing pre-4.0 price %s to the %s plan",
    async (productId, expected) => {
      withIdempotency("evt_sub_updated_legacy");
      mockQuery.mockResolvedValueOnce({ rows: [] }); // previous email/plan pre-read
      mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE

      const res = await POST(
        signedRequest(
          JSON.stringify({
            id: "evt_sub_updated_legacy",
            type: "customer.subscription.updated",
            data: {
              object: {
                id: "sub_5",
                customer: "cus_5",
                status: "active",
                metadata: { productId },
                items: { data: [{ price: { product: "prod_unrelated" } }] },
              },
            },
          }),
        ),
      );

      expect(res.status).toBe(200);
      const [sql, params] = mockQuery.mock.calls[2];
      expect(sql).toContain("WHERE stripe_customer_id = $3");
      expect(params[0]).toBe(expected);
    },
  );

  it("resolves a pre-4.0 planId in the subscription metadata to the plan that replaced it", async () => {
    withIdempotency("evt_sub_updated_legacy_plan");
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_updated_legacy_plan",
          type: "customer.subscription.updated",
          data: {
            object: {
              id: "sub_5",
              customer: "cus_5",
              status: "active",
              metadata: { planId: "core_supporter" },
              items: { data: [{ price: { product: "prod_unrelated" } }] },
            },
          },
        }),
      ),
    );

    expect(res.status).toBe(200);
    expect(mockQuery.mock.calls[2][1][0]).toBe("pro");
  });

  it("persists the recurring interval so the admin MRR estimate can amortize yearly subs", async () => {
    withIdempotency("evt_sub_updated_yearly");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // previous email/plan pre-read
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_updated_yearly",
          type: "customer.subscription.updated",
          data: {
            object: {
              id: "sub_5",
              customer: "cus_5",
              status: "active",
              metadata: { productId: "team_yearly" },
              items: {
                data: [
                  {
                    price: {
                      product: "prod_unrelated",
                      recurring: { interval: "year" },
                    },
                  },
                ],
              },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    const [sql, params] = mockQuery.mock.calls[2];
    expect(sql).toContain("billing_interval = $4");
    expect(params).toEqual([
      "team",
      "active",
      "cus_5",
      "year",
      "sub_5",
      LIVE_STATUSES,
      ...NO_STAMP,
    ]);
  });

  it("grants the premium badge when an incomplete subscription transitions to active", async () => {
    // This is the transition that happens the moment the client confirms
    // the PaymentElement -- customer.subscription.created already fired
    // once (while still "incomplete", badge withheld), and this update
    // event is the only place the badge can be granted for that checkout.
    withIdempotency("evt_sub_updated_activates");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // previous email/plan pre-read
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 42 }] }); // UPDATE ... RETURNING id
    mockQuery.mockResolvedValueOnce(badgeRow); // badge SELECT
    mockQuery.mockResolvedValueOnce({ rows: [] }); // badge INSERT

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_updated_activates",
          type: "customer.subscription.updated",
          data: {
            object: {
              id: "sub_5",
              customer: "cus_5",
              status: "active",
              metadata: { productId: "team_monthly" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(5);
    const [badgeInsertSql, badgeInsertParams] = mockQuery.mock.calls[4];
    expect(badgeInsertSql).toContain("user_badges");
    expect(badgeInsertParams).toEqual([42, 9]);
  });

  it("downgrades to free and revokes the badge when the subscription expires without ever being paid", async () => {
    // No customer.subscription.deleted event fires for this transition --
    // the 23-hour PaymentElement confirmation window just lapses and Stripe
    // moves the subscription straight to "incomplete_expired". This is the
    // only event that ever tells us to claw back access in that case.
    withIdempotency("evt_sub_updated_expires");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // previous email/plan pre-read
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 42 }] }); // UPDATE ... RETURNING id
    mockQuery.mockResolvedValueOnce(badgeRow); // badge SELECT
    mockQuery.mockResolvedValueOnce({ rows: [] }); // badge DELETE

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_updated_expires",
          type: "customer.subscription.updated",
          data: {
            object: {
              id: "sub_5",
              customer: "cus_5",
              status: "incomplete_expired",
              metadata: { productId: "team_monthly" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(5);
    const [, updateParams] = mockQuery.mock.calls[2];
    expect(updateParams).toEqual([
      "free",
      "incomplete_expired",
      "cus_5",
      null,
      "sub_5",
      LIVE_STATUSES,
      ...NO_STAMP,
    ]);
    const [badgeDeleteSql, badgeDeleteParams] = mockQuery.mock.calls[4];
    expect(badgeDeleteSql).toContain("DELETE FROM user_badges");
    expect(badgeDeleteParams).toEqual([42, 9]);
  });

  it("downgrades to free and revokes the badge for a plain still-incomplete subscription, not just incomplete_expired", async () => {
    // Regression test for the actual bug reported: this event isn't only
    // sent for incomplete_expired/unpaid -- Stripe can send
    // customer.subscription.updated while a subscription is still plain
    // "incomplete" (e.g. its items changed), and the earlier fix's
    // "neverPaid" check only covered incomplete_expired/unpaid, missing
    // this status entirely and writing the real plan anyway.
    withIdempotency("evt_sub_updated_still_incomplete");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // previous email/plan pre-read
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 42 }] }); // UPDATE ... RETURNING id
    mockQuery.mockResolvedValueOnce(badgeRow); // badge SELECT
    mockQuery.mockResolvedValueOnce({ rows: [] }); // badge DELETE

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_updated_still_incomplete",
          type: "customer.subscription.updated",
          data: {
            object: {
              id: "sub_5",
              customer: "cus_5",
              status: "incomplete",
              metadata: { productId: "team_monthly" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    const [, updateParams] = mockQuery.mock.calls[2];
    expect(updateParams).toEqual([
      "free",
      "incomplete",
      "cus_5",
      null,
      "sub_5",
      LIVE_STATUSES,
      ...NO_STAMP,
    ]);
  });

  it("preserves the plan and badge during a past_due grace period instead of immediately downgrading", async () => {
    // past_due means a renewal payment failed on a subscription that WAS
    // already paying -- Stripe gives a multi-day retry window before
    // actually canceling, and app/actions/stripe.ts already treats
    // past_due as still-active for plan-switch purposes. Yanking access
    // over one failed card charge instead of during Stripe's own grace
    // period would be a worse outcome than this webhook staying quiet.
    withIdempotency("evt_sub_updated_past_due");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // previous email/plan pre-read
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 42 }] }); // UPDATE ... RETURNING id
    mockQuery.mockResolvedValueOnce(badgeRow); // badge SELECT
    mockQuery.mockResolvedValueOnce({ rows: [] }); // badge INSERT

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_updated_past_due",
          type: "customer.subscription.updated",
          data: {
            object: {
              id: "sub_5",
              customer: "cus_5",
              status: "past_due",
              metadata: { productId: "team_monthly" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    const [, updateParams] = mockQuery.mock.calls[2];
    expect(updateParams).toEqual([
      "team",
      "past_due",
      "cus_5",
      null,
      "sub_5",
      LIVE_STATUSES,
      ...NO_STAMP,
    ]);
    const [badgeInsertSql] = mockQuery.mock.calls[4];
    expect(badgeInsertSql).toContain("user_badges");
  });

  it("skips the badge grant/revoke and log when the event is a no-op (plan and status already match)", async () => {
    // Regression test: Stripe fires customer.subscription.updated on ANY
    // field change to the subscription object, not just plan/status -- a
    // subscription stuck in a bad state (e.g. incomplete_expired) can keep
    // generating genuinely distinct events (each with its own event id, so
    // idempotency correctly lets each one through) that are still no-ops
    // from our side. The UPDATE's "IS DISTINCT FROM" guard means a no-op
    // event matches zero rows even though the customer exists.
    withIdempotency("evt_sub_updated_noop");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // previous email/plan pre-read
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // UPDATE matched nothing -- already up to date

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_updated_noop",
          type: "customer.subscription.updated",
          data: {
            object: {
              id: "sub_5",
              customer: "cus_5",
              status: "incomplete_expired",
              metadata: { productId: "team_monthly" },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    // Idempotency INSERT, the best-effort previous-plan pre-read, and the
    // no-op UPDATE ran -- no badge SELECT/INSERT/DELETE, and no change email
    // (the UPDATE matched nothing).
    expect(mockQuery).toHaveBeenCalledTimes(3);
  });

  describe("the plan-change email", () => {
    const previous = {
      rows: [
        {
          id: 42,
          email: "payer@example.com",
          plan: "team",
          stripe_subscription_id: "sub_5",
          subscription_status: "active",
        },
      ],
    };

    async function renewal(id: string, changed: boolean) {
      withIdempotency(id);
      mockQuery.mockResolvedValueOnce(previous);
      mockQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 42, changed }],
      });
      mockQuery.mockResolvedValue(badgeRow);
      return POST(
        signedRequest(
          JSON.stringify({
            id,
            type: "customer.subscription.updated",
            data: {
              object: {
                id: "sub_5",
                customer: "cus_5",
                status: "active",
                metadata: { productId: "team_monthly" },
              },
            },
          }),
        ),
      );
    }

    it("is not sent when the update only moved the billing period", async () => {
      const res = await renewal("evt_sub_renewal", false);
      expect(res.status).toBe(200);
      expect(mockSendEmail).not.toHaveBeenCalled();
    });

    it("is sent when the plan or status really changed", async () => {
      const res = await renewal("evt_sub_changed", true);
      expect(res.status).toBe(200);
      expect(mockSendEmail).toHaveBeenCalledTimes(1);
    });
  });
});

describe("POST /api/webhooks/stripe: customer.subscription.updated reads the live subscription", () => {
  function updatedEvent(id: string, object: Record<string, unknown>) {
    return signedRequest(
      JSON.stringify({
        id,
        type: "customer.subscription.updated",
        data: { object },
      }),
    );
  }

  const eliteSnapshot = {
    id: "sub_late",
    customer: "cus_late",
    status: "active",
    metadata: { productId: "team_monthly" },
  };

  it("keeps a cancelled account on free when an older active snapshot arrives after the cancellation", async () => {
    // Stripe does not order its deliveries. The row was cancelled (free,
    // canceled, no subscription id), so the ownership guard lets any
    // subscription claim it, and an `updated` snapshot taken while the
    // subscription was still active wrote Elite straight back. The live
    // subscription says canceled, and that is what gets written.
    liveSubscriptions.set("sub_late", { ...eliteSnapshot, status: "canceled" });
    withIdempotency("evt_up_stale_active");
    // The row is { plan: free, status: canceled, subscription id: null }. The
    // write is the cancellation's own, which leaves it exactly that.
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 42 }] }); // the write
    mockQuery.mockResolvedValueOnce(badgeRow); // badge SELECT
    mockQuery.mockResolvedValueOnce({ rows: [] }); // badge DELETE

    const res = await POST(updatedEvent("evt_up_stale_active", eliteSnapshot));

    expect(res.status).toBe(200);
    expect(mockSubRetrieve).toHaveBeenCalledWith(
      "sub_late",
      expect.objectContaining({
        expand: expect.arrayContaining(["items.data.price.product"]),
      }),
    );
    for (const [, params] of mockQuery.mock.calls) {
      expect(params ?? []).not.toContain("team");
    }
    const writes = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).startsWith("UPDATE users"),
    );
    expect(writes).toHaveLength(1);
    expect(writes[0][0]).toContain("subscription_status = 'canceled'");
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("writes free when the live subscription has expired unpaid, whatever the snapshot said", async () => {
    liveSubscriptions.set("sub_late", {
      ...eliteSnapshot,
      status: "incomplete_expired",
    });
    withIdempotency("evt_up_stale_expired");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // pre-read
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 42 }] }); // UPDATE
    mockQuery.mockResolvedValueOnce(badgeRow);
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await POST(updatedEvent("evt_up_stale_expired", eliteSnapshot));

    expect(res.status).toBe(200);
    const [, params] = mockQuery.mock.calls[2];
    expect(params.slice(0, 2)).toEqual(["free", "incomplete_expired"]);
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("treats a subscription Stripe no longer has as ended", async () => {
    mockSubRetrieve.mockRejectedValue(
      resourceMissing("No such subscription: 'sub_late'"),
    );
    withIdempotency("evt_up_gone");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // pre-read
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // the write

    const res = await POST(updatedEvent("evt_up_gone", eliteSnapshot));

    expect(res.status).toBe(200);
    for (const [, params] of mockQuery.mock.calls) {
      expect(params ?? []).not.toContain("team");
    }
  });

  it("answers 500 so Stripe redelivers when the live read cannot reach Stripe", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockSubRetrieve.mockRejectedValue(
      Object.assign(new Error("Request timed out"), { statusCode: 500 }),
    );
    withIdempotency("evt_up_unreachable");
    mockQuery.mockResolvedValue({ rows: [] });

    const res = await POST(updatedEvent("evt_up_unreachable", eliteSnapshot));

    expect(res.status).toBe(500);
    const writes = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).startsWith("UPDATE users"),
    );
    expect(writes).toHaveLength(0);
    errorSpy.mockRestore();
  });

  it("takes the plan from the live billed price over stale subscription metadata", async () => {
    liveSubscriptions.set("sub_late", {
      ...eliteSnapshot,
      metadata: { productId: "pro_monthly" },
      items: {
        data: [
          {
            price: {
              id: "price_elite",
              product: {
                id: "prod_elite",
                object: "product",
                metadata: { vulnradar_id: "team_monthly" },
              },
            },
          },
        ],
      },
    });
    withIdempotency("evt_up_price_first");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // pre-read
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // UPDATE

    const res = await POST(
      updatedEvent("evt_up_price_first", {
        ...eliteSnapshot,
        metadata: { productId: "pro_monthly" },
      }),
    );

    expect(res.status).toBe(200);
    const [, params] = mockQuery.mock.calls[2];
    expect(params[0]).toBe("team");
    // The product came back expanded on the live read: no second lookup.
    expect(mockProductRetrieve).not.toHaveBeenCalled();
  });

  it("recovers the plan from the expanded product when the subscription carries no metadata at all", async () => {
    liveSubscriptions.set("sub_bare", {
      id: "sub_bare",
      customer: "cus_bare",
      status: "active",
      metadata: {},
      items: {
        data: [
          {
            price: {
              id: "price_pro",
              product: {
                id: "prod_pro",
                object: "product",
                metadata: { vulnradar_id: "pro_yearly" },
              },
              recurring: { interval: "year" },
            },
          },
        ],
      },
    });
    withIdempotency("evt_up_bare");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // pre-read
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // UPDATE

    const res = await POST(
      updatedEvent("evt_up_bare", {
        id: "sub_bare",
        customer: "cus_bare",
        status: "active",
        metadata: {},
        items: { data: [{ price: { product: "prod_pro" } }] },
      }),
    );

    expect(res.status).toBe(200);
    const [, params] = mockQuery.mock.calls[2];
    expect(params.slice(0, 4)).toEqual(["pro", "active", "cus_bare", "year"]);
  });
});

describe("POST /api/webhooks/stripe: customer.subscription.deleted", () => {
  it("downgrades to free and revokes the premium badge", async () => {
    withIdempotency("evt_sub_deleted_1");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 77 }] }); // UPDATE ... RETURNING id
    mockQuery.mockResolvedValueOnce(badgeRow); // badge SELECT
    mockQuery.mockResolvedValueOnce({ rows: [] }); // badge DELETE
    mockQuery.mockResolvedValueOnce({ rows: [] }); // recipient lookup (best-effort cancellation email)

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_deleted_1",
          type: "customer.subscription.deleted",
          data: { object: { id: "sub_7", customer: "cus_7" } },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(5);
    const [sql, params] = mockQuery.mock.calls[1];
    // billing: plan is a CASE on role -- a staff account (whose real paid
    // subscription just ended) falls back to their granted floor instead of
    // free. The CASE is built from lib/billing/staff-plan.ts's own constants:
    // the previous inline version listed three of the seven staff roles and
    // left super_admin out entirely, so those accounts dropped to free.
    expect(sql).toContain("WHEN role = 'super_admin' THEN 'business'");
    expect(sql).toContain("WHEN role = ANY($3::text[]) THEN 'pro'");
    expect(sql).toContain("ELSE 'free' END");
    expect(sql).toContain("stripe_subscription_id = NULL");
    expect(params[0]).toBe("cus_7");
    // The delete only lands on a row that is actually on this subscription.
    expect(params[1]).toBe("sub_7");
    expect(params[2]).toEqual(
      expect.arrayContaining([
        "admin",
        "moderator",
        "support",
        "billing",
        "security_analyst",
        "content_manager",
        "ops",
      ]),
    );
    expect(params[3]).toEqual(LIVE_STATUSES);
    const [deleteSql, deleteParams] = mockQuery.mock.calls[3];
    expect(deleteSql).toContain("DELETE FROM user_badges");
    // The DELETE is now guarded so a live admin gift keeps the badge; the
    // parameters are unchanged.
    expect(deleteSql).toContain("gifted_subscriptions");
    expect(deleteParams).toEqual([77, 9]);
  });

  it("does not attempt to revoke a badge when no user matched", async () => {
    withIdempotency("evt_sub_deleted_2");
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_deleted_2",
          type: "customer.subscription.deleted",
          data: { object: { id: "sub_missing", customer: "cus_missing" } },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("scopes the cancellation to the subscription the row is on, so an abandoned second subscription ending cannot cancel the live one", async () => {
    // A customer can hold two subscriptions at once: an incomplete one they
    // walked away from beside the one they actually paid for. Stripe sends a
    // delete for the abandoned one, and keying that on the customer alone
    // downgraded the paying account and revoked its badge.
    withIdempotency("evt_sub_deleted_other");
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // guard refuses: row is on another live subscription

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_sub_deleted_other",
          type: "customer.subscription.deleted",
          data: { object: { id: "sub_abandoned", customer: "cus_7" } },
        }),
      ),
    );
    expect(res.status).toBe(200);
    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("stripe_subscription_id = $2");
    expect(params[1]).toBe("sub_abandoned");
    // Idempotency INSERT and the refused UPDATE: no badge revoke, no
    // cancellation email lookup.
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });
});

describe("POST /api/webhooks/stripe: invoice events", () => {
  it("invoice.payment_succeeded marks the subscription active and records billing history", async () => {
    withIdempotency("evt_invoice_1");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE subscription_status
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          user_id: 7,
          plan: "pro",
          subscription_status: "active",
          billing_interval: "month",
          subscription_amount_cents: 900,
        },
      ],
    }); // INSERT billing_history, returning the account's plan
    mockQuery.mockResolvedValueOnce({ rows: [] }); // recipient lookup (best-effort receipt email)

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_invoice_1",
          type: "invoice.payment_succeeded",
          data: {
            object: {
              id: "in_1",
              customer: "cus_2",
              billing_reason: "subscription_cycle",
              // Only a subscription invoice says anything about a subscription.
              // Stripe moved this out of the top level and under parent.
              parent: { subscription_details: { subscription: "sub_2" } },
              amount_paid: 500,
              currency: "usd",
              description: "Pro Supporter subscription",
              invoice_pdf: "https://stripe.example/invoice.pdf",
              // The CURRENT shape. This fixture used to carry a top-level
              // `payment_intent: "pi_1"`, which Stripe removed from Invoice:
              // the test asserted the route read a field the API had stopped
              // sending, so it passed while production wrote NULL into
              // billing_history on every payment. A fixture that models a
              // dead API is worse than no fixture, because it reports the
              // code as correct.
              payments: {
                data: [
                  {
                    payment: { type: "payment_intent", payment_intent: "pi_1" },
                  },
                ],
              },
              lines: { data: [{ description: "Pro Supporter" }] },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(4);
    const [updateSql, updateParams] = mockQuery.mock.calls[1];
    expect(updateSql).toContain("subscription_status = 'active'");
    // Scoped to the subscription the invoice names, and it never overwrites a
    // pending cancel-at-period-end the customer asked for.
    expect(updateSql).toContain(
      "subscription_status IS DISTINCT FROM 'canceling'",
    );
    expect(updateParams).toEqual(["cus_2", "sub_2", LIVE_STATUSES]);
    const [historySql, historyParams] = mockQuery.mock.calls[2];
    expect(historySql).toContain("billing_history");
    // The payer's plan and subscription columns come back with the row.
    expect(historySql).toMatch(/WITH payer AS \(\s+SELECT id, plan,/);
    expect(historyParams).toEqual([
      "in_1",
      "pi_1",
      500,
      "usd",
      "succeeded",
      "Pro Supporter subscription",
      "https://stripe.example/invoice.pdf",
      "cus_2",
    ]);
    // The anonymised copy that outlives the account, with no name or email.
    expect(mockRecordBillingEvent).toHaveBeenCalledTimes(1);
    expect(mockRecordBillingEvent.mock.calls[0][0]).toEqual({
      stripeEventId: "evt_invoice_1",
      occurredAt: expect.any(Date),
      kind: "payment_succeeded",
      userId: 7,
      plan: "pro",
      // The subscription's MRR after the payment: the stamped amount, not
      // the invoice (which a coupon or proration can move either way).
      billingInterval: "month",
      mrrCents: 900,
      stripeCustomerId: "cus_2",
      stripeSubscriptionId: "sub_2",
      stripeInvoiceId: "in_1",
      stripePaymentIntentId: "pi_1",
      amountCents: 500,
      currency: "usd",
      detail: { billingReason: "subscription_cycle" },
    });
    // Nothing was past_due (the UPDATE matched no row), so no snapshot.
    expect(mockUpsertTodaySnapshot).not.toHaveBeenCalled();
  });

  it("invoice.payment_succeeded for a customer with no account records an unmatched payment", async () => {
    withIdempotency("evt_invoice_unmatched");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // INSERT billing_history: no user row
    mockQuery.mockResolvedValueOnce({ rows: [] }); // recipient lookup

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_invoice_unmatched",
          type: "invoice.payment_succeeded",
          data: {
            object: {
              id: "in_orphan",
              customer: "cus_gone",
              amount_paid: 900,
              currency: "usd",
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockRecordBillingEvent.mock.calls[0][0]).toMatchObject({
      kind: "unmatched_payment",
      userId: null,
      stripeInvoiceId: "in_orphan",
      amountCents: 900,
    });
  });

  it("invoice.payment_succeeded still returns 200 when billing_history's table is missing (42P01), and logs it as expected via console.log, not console.error", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    withIdempotency("evt_invoice_2");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE subscription_status
    mockQuery.mockRejectedValueOnce(
      Object.assign(new Error("relation billing_history does not exist"), {
        code: "42P01",
      }),
    );
    mockQuery.mockResolvedValueOnce({ rows: [] }); // receipt recipient lookup (returns none)

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_invoice_2",
          type: "invoice.payment_succeeded",
          data: {
            object: {
              id: "in_2",
              customer: "cus_2",
              parent: { subscription_details: { subscription: "sub_2" } },
              amount_paid: 100,
              currency: "usd",
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.received).toBe(true);
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining("billing_history table does not exist"),
    );
    expect(errorSpy).not.toHaveBeenCalled();
    logSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it("invoice.payment_succeeded still returns 200 but logs via console.error (so it reaches the admin Error Logs panel) when the billing_history insert fails for a reason OTHER than a missing table", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    withIdempotency("evt_invoice_2b");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // UPDATE subscription_status
    mockQuery.mockRejectedValueOnce(
      Object.assign(
        new Error("duplicate key value violates unique constraint"),
        {
          code: "23505",
        },
      ),
    );
    mockQuery.mockResolvedValueOnce({ rows: [] }); // receipt recipient lookup (returns none)

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_invoice_2b",
          type: "invoice.payment_succeeded",
          data: {
            object: {
              id: "in_2b",
              customer: "cus_2",
              parent: { subscription_details: { subscription: "sub_2" } },
              amount_paid: 100,
              currency: "usd",
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.received).toBe(true);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining("Could not record billing history"),
      expect.anything(),
    );
    errorSpy.mockRestore();
  });

  it("invoice.payment_failed marks the subscription past_due", async () => {
    withIdempotency("evt_invoice_3");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 5 }] }); // UPDATE subscription_status = past_due
    mockQuery.mockResolvedValueOnce({ rows: [] }); // recipient lookup (best-effort dunning email)

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_invoice_3",
          type: "invoice.payment_failed",
          data: {
            object: {
              id: "in_3",
              customer: "cus_3",
              parent: { subscription_details: { subscription: "sub_3" } },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(3);
    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("subscription_status = 'past_due'");
    expect(params).toEqual([
      "cus_3",
      "sub_3",
      ["active", "trialing", "past_due"],
    ]);
  });

  it("invoice.payment_failed writes nothing, and sends nothing, for an invoice that is not a subscription renewal", async () => {
    // The permanent past_due. A one-off invoice failing used to stamp
    // past_due onto the customer's row, and there is no later invoice on any
    // subscription to clear it, so the account read "past due" for good and
    // the customer got a dunning email about a subscription they do not have.
    withIdempotency("evt_invoice_oneoff");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_invoice_oneoff",
          type: "invoice.payment_failed",
          data: {
            object: { id: "in_oneoff", customer: "cus_3", parent: null },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    // Idempotency INSERT and nothing else: no status write, no recipient
    // lookup for the dunning email.
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining("not a renewal of their current subscription"),
    );
    logSpy.mockRestore();
  });

  it("invoice.payment_failed sends no dunning notice when the row it would dun was not on a paying subscription", async () => {
    withIdempotency("evt_invoice_no_match");
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // UPDATE matched nothing

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_invoice_no_match",
          type: "invoice.payment_failed",
          data: {
            object: {
              id: "in_no_match",
              customer: "cus_cancelled",
              parent: { subscription_details: { subscription: "sub_gone" } },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("invoice.payment_succeeded leaves subscription status alone for a one-off invoice", async () => {
    withIdempotency("evt_invoice_oneoff_paid");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // INSERT billing_history
    mockQuery.mockResolvedValueOnce({ rows: [] }); // recipient lookup

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_invoice_oneoff_paid",
          type: "invoice.payment_succeeded",
          data: {
            object: {
              id: "in_oneoff_paid",
              customer: "cus_2",
              amount_paid: 100,
              currency: "usd",
              parent: null,
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    // The payment is still receipted and recorded; only the subscription
    // status write is skipped, because this invoice is not about one.
    expect(mockQuery).toHaveBeenCalledTimes(3);
    const [historySql] = mockQuery.mock.calls[1];
    expect(historySql).toContain("billing_history");
  });
});

describe("POST /api/webhooks/stripe: invoice events read the live subscription", () => {
  it("invoice.payment_succeeded does not mark active a subscription that has since been cancelled", async () => {
    // A late receipt for the last paid cycle of a subscription that is now
    // over. The row is already free with no subscription id, which the
    // ownership guard lets any subscription write to, so it was stamped
    // "active" again.
    liveSubscriptions.set("sub_over", {
      id: "sub_over",
      status: "canceled",
      metadata: {},
    });
    withIdempotency("evt_inv_paid_late");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // INSERT billing_history
    mockQuery.mockResolvedValueOnce({ rows: [] }); // recipient lookup

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_inv_paid_late",
          type: "invoice.payment_succeeded",
          data: {
            object: {
              id: "in_late",
              customer: "cus_over",
              parent: { subscription_details: { subscription: "sub_over" } },
              amount_paid: 500,
              currency: "usd",
            },
          },
        }),
      ),
    );

    expect(res.status).toBe(200);
    expect(mockSubRetrieve).toHaveBeenCalledWith("sub_over", expect.anything());
    const statusWrites = mockQuery.mock.calls.filter(([sql]) =>
      String(sql).includes("subscription_status = 'active'"),
    );
    expect(statusWrites).toHaveLength(0);
    const [historySql] = mockQuery.mock.calls[1];
    expect(historySql).toContain("billing_history");
  });

  it("invoice.payment_failed neither duns nor emails for a subscription that has already ended", async () => {
    liveSubscriptions.set("sub_over", {
      id: "sub_over",
      status: "canceled",
      metadata: {},
    });
    withIdempotency("evt_inv_failed_late");

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_inv_failed_late",
          type: "invoice.payment_failed",
          data: {
            object: {
              id: "in_late_fail",
              customer: "cus_over",
              parent: { subscription_details: { subscription: "sub_over" } },
              attempt_count: 1,
              billing_reason: "subscription_cycle",
            },
          },
        }),
      ),
    );

    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockSubCancel).not.toHaveBeenCalled();
  });
});

describe("POST /api/webhooks/stripe: invoice.payment_failed, two strikes", () => {
  // Stripe retries a failed renewal on the owner's schedule. The first failure
  // keeps the plan and warns; the second cancels the subscription, and the
  // customer.subscription.deleted that follows moves the account to free.
  // Before this the account kept its paid plan for as long as Stripe kept
  // reporting past_due.
  function failedRenewal(
    id: string,
    attempt: number,
    over: Record<string, unknown> = {},
  ) {
    return signedRequest(
      JSON.stringify({
        id,
        type: "invoice.payment_failed",
        data: {
          object: {
            id: `in_${id}`,
            customer: "cus_dun",
            parent: { subscription_details: { subscription: "sub_dun" } },
            billing_reason: "subscription_cycle",
            attempt_count: attempt,
            amount_due: 1000,
            currency: "usd",
            next_payment_attempt: 1_763_200_000,
            ...over,
          },
        },
      }),
    );
  }

  const recipient = {
    rows: [{ email: "payer@example.com", plan: "pro" }],
  };

  // What Stripe reports for a renewal that is still failing.
  beforeEach(() => {
    liveSubscriptions.set("sub_dun", {
      id: "sub_dun",
      status: "past_due",
      metadata: {},
    });
  });

  function sentSubjects() {
    return mockSendEmail.mock.calls.map(
      ([msg]) => (msg as { subject: string }).subject,
    );
  }

  const ordinary = { rows: [{ role: "user", has_gift: false }] };
  const CANCEL_SENTENCE = "If the retry fails too";

  /** Both parts of the one email sent, so a check covers HTML and text alike. */
  function sentBody() {
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    const { text, html } = mockSendEmail.mock.calls[0][0] as {
      text: string;
      html: string;
    };
    return `${text}\n${html}`;
  }

  it("on the first failure marks past_due, sends the retry notice and cancels nothing", async () => {
    withIdempotency("evt_dun_1");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 5 }] }); // past_due
    mockQuery.mockResolvedValueOnce(ordinary); // exemptions
    mockQuery.mockResolvedValueOnce(recipient);

    const res = await POST(failedRenewal("evt_dun_1", 1));

    expect(res.status).toBe(200);
    expect(mockSubCancel).not.toHaveBeenCalled();
    expect(String(mockQuery.mock.calls[1][0])).toContain(
      "subscription_status = 'past_due'",
    );
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(sentSubjects()[0]).toContain("couldn't process your payment");
    const { text } = mockSendEmail.mock.calls[0][0] as { text: string };
    expect(text).toMatch(/retry/i);
  });

  it("tells an ordinary renewal on its first failure that a second one cancels the plan", async () => {
    withIdempotency("evt_dun_1_warn");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 5 }] });
    mockQuery.mockResolvedValueOnce(ordinary);
    mockQuery.mockResolvedValueOnce(recipient);

    await POST(failedRenewal("evt_dun_1_warn", 1));

    const { text, html } = mockSendEmail.mock.calls[0][0] as {
      text: string;
      html: string;
    };
    expect(text).toContain(CANCEL_SENTENCE);
    expect(html).toContain(CANCEL_SENTENCE);
    expect(text).toContain("free plan");
  });

  // The two-strike rule never cancels these, so the first email must not say
  // it will (D30). The retry wording stays.
  it.each([
    ["a staff account", { role: "support", has_gift: false }],
    ["a gift holder", { role: "user", has_gift: true }],
  ])(
    "does not tell %s that a second failure cancels the plan",
    async (_who, row) => {
      withIdempotency("evt_dun_1_exempt");
      mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 5 }] });
      mockQuery.mockResolvedValueOnce({ rows: [row] });
      mockQuery.mockResolvedValueOnce(recipient);

      await POST(failedRenewal("evt_dun_1_exempt", 1));

      const body = sentBody();
      expect(body).toMatch(/retry/i);
      expect(body).not.toContain(CANCEL_SENTENCE);
      expect(body).not.toContain("free plan");
    },
  );

  it("does not tell the payer of an invoice that is not a renewal that a second failure cancels the plan", async () => {
    withIdempotency("evt_dun_1_oneoff");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 5 }] });
    mockQuery.mockResolvedValueOnce(recipient);

    await POST(
      failedRenewal("evt_dun_1_oneoff", 1, { billing_reason: "manual" }),
    );

    const body = sentBody();
    expect(body).toMatch(/retry/i);
    expect(body).not.toContain(CANCEL_SENTENCE);
  });

  it("on the second failure cancels the subscription once and sends the cancellation notice", async () => {
    withIdempotency("evt_dun_2");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 5 }] }); // past_due
    mockQuery.mockResolvedValueOnce({
      rows: [{ role: "user", has_gift: false }],
    }); // exemptions
    mockQuery.mockResolvedValueOnce(recipient);

    const res = await POST(failedRenewal("evt_dun_2", 2));

    expect(res.status).toBe(200);
    expect(mockSubCancel).toHaveBeenCalledTimes(1);
    const [cancelId, cancelParams, cancelOptions] = mockSubCancel.mock.calls[0];
    expect(cancelId).toBe("sub_dun");
    // No credit for the unpaid period, and no final invoice for it either.
    expect(cancelParams).toMatchObject({ prorate: false, invoice_now: false });
    expect(cancelParams.cancellation_details.comment).toBeTruthy();
    expect(cancelOptions).toMatchObject({
      idempotencyKey: expect.stringContaining("sub_dun"),
    });
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(sentSubjects()[0]).toMatch(/cancel/i);
    const { to } = mockSendEmail.mock.calls[0][0] as { to: string };
    expect(to).toBe("payer@example.com");
  });

  it("cancels on a later attempt too, if the second one somehow got through", async () => {
    withIdempotency("evt_dun_3");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 5 }] });
    mockQuery.mockResolvedValueOnce({
      rows: [{ role: "user", has_gift: false }],
    });
    mockQuery.mockResolvedValueOnce(recipient);

    await POST(failedRenewal("evt_dun_3", 3));

    expect(mockSubCancel).toHaveBeenCalledTimes(1);
  });

  it("leaves a gifted account's subscription alone", async () => {
    withIdempotency("evt_dun_gift");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 5 }] });
    mockQuery.mockResolvedValueOnce({
      rows: [{ role: "user", has_gift: true }],
    });
    mockQuery.mockResolvedValueOnce(recipient);

    const res = await POST(failedRenewal("evt_dun_gift", 2));

    expect(res.status).toBe(200);
    expect(mockSubCancel).not.toHaveBeenCalled();
    expect(sentSubjects()[0]).toContain("couldn't process your payment");
    expect(sentBody()).not.toContain(CANCEL_SENTENCE);
  });

  it("leaves a staff account's subscription alone", async () => {
    withIdempotency("evt_dun_staff");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 5 }] });
    mockQuery.mockResolvedValueOnce({
      rows: [{ role: "support", has_gift: false }],
    });
    mockQuery.mockResolvedValueOnce(recipient);

    await POST(failedRenewal("evt_dun_staff", 2));

    expect(mockSubCancel).not.toHaveBeenCalled();
    expect(sentBody()).not.toContain(CANCEL_SENTENCE);
  });

  it("never cancels over a one-off invoice", async () => {
    withIdempotency("evt_dun_oneoff");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    await POST(
      failedRenewal("evt_dun_oneoff", 2, {
        parent: null,
        billing_reason: "manual",
      }),
    );

    expect(mockSubCancel).not.toHaveBeenCalled();
    expect(mockQuery).toHaveBeenCalledTimes(1);
    logSpy.mockRestore();
  });

  it("never cancels over an invoice that is not a renewal, such as a mid-cycle plan change", async () => {
    withIdempotency("evt_dun_update");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 5 }] });
    mockQuery.mockResolvedValueOnce(recipient);

    await POST(
      failedRenewal("evt_dun_update", 2, {
        billing_reason: "subscription_update",
      }),
    );

    expect(mockSubCancel).not.toHaveBeenCalled();
    expect(sentBody()).not.toContain(CANCEL_SENTENCE);
  });

  it("does not cancel or dun a renewal for a subscription the account is no longer on", async () => {
    withIdempotency("evt_dun_other");
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // past_due guard refused

    await POST(failedRenewal("evt_dun_other", 2));

    expect(mockSubCancel).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("cancels once across a redelivery of the same event", async () => {
    withIdempotency("evt_dun_redeliver");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 5 }] });
    mockQuery.mockResolvedValueOnce({
      rows: [{ role: "user", has_gift: false }],
    });
    mockQuery.mockResolvedValueOnce(recipient);
    await POST(failedRenewal("evt_dun_redeliver", 2));

    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // marker already there
    const replay = await POST(failedRenewal("evt_dun_redeliver", 2));

    expect(await replay.json()).toEqual({ received: true, replay: true });
    expect(mockSubCancel).toHaveBeenCalledTimes(1);
  });

  it("does not cancel over a second strike delivered after the renewal was paid", async () => {
    // Stripe does not deliver in order. The card was fixed and the retry
    // went through, so Stripe has the subscription active again, and then
    // the earlier attempt-2 failure arrives.
    liveSubscriptions.set("sub_dun", {
      id: "sub_dun",
      status: "active",
      metadata: {},
    });
    withIdempotency("evt_dun_late");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 5 }] });
    mockQuery.mockResolvedValueOnce(ordinary);
    mockQuery.mockResolvedValueOnce(recipient);

    const res = await POST(failedRenewal("evt_dun_late", 2));

    expect(res.status).toBe(200);
    expect(mockSubCancel).not.toHaveBeenCalled();
    expect(sentSubjects().some((s) => /canceled/i.test(s))).toBe(false);
  });

  it("does nothing more once the subscription is already cancelled in Stripe", async () => {
    // A retry of the second strike after the first attempt had already
    // cancelled (the marker was rolled back on a later failure), or a third
    // attempt racing the cancellation.
    liveSubscriptions.set("sub_dun", {
      id: "sub_dun",
      status: "canceled",
      metadata: {},
    });
    withIdempotency("evt_dun_after_cancel");

    await POST(failedRenewal("evt_dun_after_cancel", 2));

    expect(mockSubCancel).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it("answers 500 so Stripe redelivers when the cancellation cannot reach Stripe", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    withIdempotency("evt_dun_cancel_down");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 5 }] });
    mockQuery.mockResolvedValueOnce({
      rows: [{ role: "user", has_gift: false }],
    });
    mockQuery.mockResolvedValue({ rows: [] }); // idempotency rollback
    mockSubCancel.mockRejectedValue(
      Object.assign(new Error("Request timed out"), { statusCode: 500 }),
    );

    const res = await POST(failedRenewal("evt_dun_cancel_down", 2));

    expect(res.status).toBe(500);
    expect(mockSendEmail).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("customer.subscription.deleted does not send a second cancellation email for a two-strike cancel", async () => {
    // The two-strike handler already told the customer why and how to come
    // back. The generic "your subscription was canceled" on top of it would
    // be a second message about the same thing, and a misleading one: it
    // says access lasts to the end of the period.
    withIdempotency("evt_deleted_two_strike");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 5 }] }); // UPDATE
    mockQuery.mockResolvedValueOnce(badgeRow);
    mockQuery.mockResolvedValueOnce({ rows: [] });
    mockQuery.mockResolvedValueOnce(recipient);

    const sent = mockSendEmail.mock.calls.length;
    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_deleted_two_strike",
          type: "customer.subscription.deleted",
          data: {
            object: {
              id: "sub_dun",
              customer: "cus_dun",
              metadata: { planId: "pro" },
              cancellation_details: {
                reason: "cancellation_requested",
                comment: "Renewal payment failed twice",
              },
            },
          },
        }),
      ),
    );

    expect(res.status).toBe(200);
    expect(mockSendEmail.mock.calls.length).toBe(sent);
  });
});

describe("POST /api/webhooks/stripe: charge.refunded", () => {
  function refundEvent(id: string, charge: Record<string, unknown>) {
    return signedRequest(
      JSON.stringify({ id, type: "charge.refunded", data: { object: charge } }),
    );
  }

  it("reverses nothing on a partial refund", async () => {
    withIdempotency("evt_refund_partial");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const res = await POST(
      refundEvent("evt_refund_partial", {
        id: "ch_1",
        refunded: false,
        payment_intent: "pi_1",
      }),
    );

    expect(res.status).toBe(200);
    expect(mockReverseAiCreditPurchase).not.toHaveBeenCalled();
    expect(mockReverseGithubCreditPurchase).not.toHaveBeenCalled();
    expect(mockReverseBrowserbaseCreditPurchase).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });

  it("claws back all three credit ledgers for a string payment_intent", async () => {
    withIdempotency("evt_refund_full");
    mockReverseAiCreditPurchase.mockResolvedValue({
      reversed: true,
      tokens: 500,
      userId: 42,
    });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const res = await POST(
      refundEvent("evt_refund_full", {
        id: "ch_2",
        refunded: true,
        payment_intent: "pi_full",
      }),
    );

    expect(res.status).toBe(200);
    expect(mockReverseAiCreditPurchase).toHaveBeenCalledWith("pi_full");
    expect(mockReverseGithubCreditPurchase).toHaveBeenCalledWith("pi_full");
    expect(mockReverseBrowserbaseCreditPurchase).toHaveBeenCalledWith(
      "pi_full",
    );
    logSpy.mockRestore();
  });

  it("extracts the id when Stripe sends an expanded payment_intent object", async () => {
    withIdempotency("evt_refund_expanded");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const res = await POST(
      refundEvent("evt_refund_expanded", {
        id: "ch_3",
        refunded: true,
        payment_intent: { id: "pi_expanded", object: "payment_intent" },
      }),
    );

    expect(res.status).toBe(200);
    expect(mockReverseAiCreditPurchase).toHaveBeenCalledWith("pi_expanded");
    logSpy.mockRestore();
  });

  it("does nothing when the charge carries no payment_intent at all", async () => {
    withIdempotency("evt_refund_no_pi");
    const res = await POST(
      refundEvent("evt_refund_no_pi", {
        id: "ch_4",
        refunded: true,
        payment_intent: null,
      }),
    );

    expect(res.status).toBe(200);
    expect(mockReverseAiCreditPurchase).not.toHaveBeenCalled();
  });
});

describe("POST /api/webhooks/stripe: a refund that lands before the credit", () => {
  it("records the refunded purchase so a credit arriving afterwards is refused", async () => {
    // Refund first, credit second. With no ledger row to reverse, the refund
    // did nothing, and the credit that followed went through: the customer
    // had their money back and kept the tokens.
    withIdempotency("evt_refund_first");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    mockPaymentIntentRetrieve.mockResolvedValue({
      id: "pi_refund_first",
      metadata: { userId: "42", aiCreditTierId: "ai_credits_1m" },
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ payment_intent_id: "pi_refund_first" }],
      rowCount: 1,
    }); // the reversed-purchase record

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_refund_first",
          type: "charge.refunded",
          data: {
            object: {
              id: "ch_rf",
              refunded: true,
              amount: 500,
              amount_refunded: 500,
              currency: "usd",
              payment_intent: "pi_refund_first",
            },
          },
        }),
      ),
    );

    expect(res.status).toBe(200);
    expect(mockPaymentIntentRetrieve).toHaveBeenCalledWith("pi_refund_first");
    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("INSERT INTO ai_credit_purchases");
    expect(sql).toContain("refunded_at");
    expect(sql).toContain("ON CONFLICT (payment_intent_id) DO NOTHING");
    expect(params).toEqual(["pi_refund_first", 42, 1_000_000]);
    expect(mockSendEmail).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });

  it("does not record anything for a refund of a subscription invoice", async () => {
    withIdempotency("evt_refund_sub");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_refund_sub",
          type: "charge.refunded",
          data: {
            object: {
              id: "ch_sub",
              refunded: true,
              amount: 500,
              amount_refunded: 500,
              currency: "usd",
              payment_intent: "pi_sub_invoice",
            },
          },
        }),
      ),
    );

    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    logSpy.mockRestore();
  });

  it("payment_intent.succeeded never credits a purchase whose charge has already been refunded", async () => {
    withIdempotency("evt_pi_after_refund");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    mockChargeRetrieve.mockResolvedValue({
      id: "ch_refunded",
      amount: 500,
      amount_refunded: 500,
      refunded: true,
      disputed: false,
    });
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 }); // reversed-purchase record (refund already wrote it)

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_pi_after_refund",
          type: "payment_intent.succeeded",
          data: {
            object: {
              id: "pi_after_refund",
              amount: 1000,
              amount_received: 1000,
              currency: "usd",
              latest_charge: "ch_refunded",
              metadata: { userId: "42", aiCreditTierId: "ai_credits_1m" },
            },
          },
        }),
      ),
    );

    expect(res.status).toBe(200);
    expect(mockChargeRetrieve).toHaveBeenCalledWith("ch_refunded");
    expect(mockCreditAiCreditPurchase).not.toHaveBeenCalled();
    const [sql, params] = mockQuery.mock.calls[1];
    expect(sql).toContain("INSERT INTO ai_credit_purchases");
    expect(params).toEqual(["pi_after_refund", 42, 1_000_000]);
    expect(mockSendEmail).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });

  it("treats a charge refunded down to nothing as refunded even before the flag catches up", async () => {
    withIdempotency("evt_pi_amount_refunded");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    mockQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 });

    await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_pi_amount_refunded",
          type: "payment_intent.succeeded",
          data: {
            object: {
              id: "pi_amount_refunded",
              amount: 1000,
              amount_received: 1000,
              currency: "usd",
              latest_charge: {
                id: "ch_inline",
                object: "charge",
                amount: 500,
                amount_refunded: 500,
                refunded: false,
                disputed: false,
              },
              metadata: { userId: "42", aiCreditTierId: "ai_credits_1m" },
            },
          },
        }),
      ),
    );

    expect(mockChargeRetrieve).not.toHaveBeenCalled();
    expect(mockCreditAiCreditPurchase).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });

  it("payment_intent.succeeded never credits a purchase whose charge is under dispute", async () => {
    withIdempotency("evt_pi_disputed");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockChargeRetrieve.mockResolvedValue({
      id: "ch_disputed",
      amount: 500,
      amount_refunded: 0,
      refunded: false,
      disputed: true,
    });

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_pi_disputed",
          type: "payment_intent.succeeded",
          data: {
            object: {
              id: "pi_disputed_credit",
              amount: 1000,
              amount_received: 1000,
              currency: "usd",
              latest_charge: "ch_disputed",
              metadata: { userId: "42", aiCreditTierId: "ai_credits_1m" },
            },
          },
        }),
      ),
    );

    expect(res.status).toBe(200);
    expect(mockCreditAiCreditPurchase).not.toHaveBeenCalled();
    // The dispute handler owns the record for a disputed purchase.
    expect(mockQuery).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
  });

  it("still credits when the latest charge is clean", async () => {
    withIdempotency("evt_pi_clean");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    mockChargeRetrieve.mockResolvedValue({
      id: "ch_clean",
      amount: 500,
      amount_refunded: 0,
      refunded: false,
      disputed: false,
    });
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 42 }] }); // credit CTE
    mockQuery.mockResolvedValueOnce({ rows: [] }); // receipt recipient

    await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_pi_clean",
          type: "payment_intent.succeeded",
          data: {
            object: {
              id: "pi_clean",
              amount: 1000,
              amount_received: 1000,
              currency: "usd",
              latest_charge: "ch_clean",
              metadata: { userId: "42", aiCreditTierId: "ai_credits_1m" },
            },
          },
        }),
      ),
    );

    expect(mockCreditAiCreditPurchase).toHaveBeenCalledWith(
      "pi_clean",
      42,
      1_000_000,
    );
    logSpy.mockRestore();
  });
});

describe("POST /api/webhooks/stripe: charge.dispute.created", () => {
  function disputeEvent(id: string, dispute: Record<string, unknown>) {
    return signedRequest(
      JSON.stringify({
        id,
        type: "charge.dispute.created",
        data: { object: dispute },
      }),
    );
  }

  /** The ledger reversals the transaction ran, by table. */
  function ledgerClaims() {
    return mockClientQuery.mock.calls.filter(([sql]) =>
      /UPDATE \w+_credit_purchases SET refunded_at = NOW\(\)/.test(String(sql)),
    );
  }

  it("claws back all three credit ledgers for a string payment_intent, inside one transaction", async () => {
    withIdempotency("evt_dispute_1");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const res = await POST(
      disputeEvent("evt_dispute_1", {
        id: "dp_1",
        reason: "fraudulent",
        amount: 1000,
        currency: "usd",
        payment_intent: "pi_disputed",
      }),
    );

    expect(res.status).toBe(200);
    const claims = ledgerClaims();
    expect(
      claims.map(([sql]) => String(sql).match(/UPDATE (\w+)/)?.[1]),
    ).toEqual([
      "ai_credit_purchases",
      "github_credit_purchases",
      "browserbase_credit_purchases",
    ]);
    for (const [, params] of claims) expect(params).toEqual(["pi_disputed"]);
    const statements = mockClientQuery.mock.calls.map(([sql]) => String(sql));
    expect(statements[0]).toBe("BEGIN");
    expect(statements[statements.length - 1]).toBe("COMMIT");
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
    logSpy.mockRestore();
  });

  it("records on the dispute how much it actually took, so a win can give back exactly that", async () => {
    // Bought 1,000,000 tokens and had spent all but 200,000 when the dispute
    // opened. The reversal can only take the 200,000 that are left. A win
    // that restored the full purchase would hand back 800,000 tokens that
    // were already used: buy, spend, dispute, lose the dispute, keep both.
    withIdempotency("evt_dispute_partial");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (/UPDATE ai_credit_purchases SET refunded_at = NOW\(\)/.test(sql)) {
        return { rows: [{ user_id: 42, amount: "1000000" }], rowCount: 1 };
      }
      if (/FOR UPDATE/.test(sql)) {
        return { rows: [{ balance: "200000" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await POST(
      disputeEvent("evt_dispute_partial", {
        id: "dp_partial",
        reason: "fraudulent",
        amount: 500,
        currency: "usd",
        payment_intent: "pi_partial",
      }),
    );

    expect(res.status).toBe(200);
    const debit = mockClientQuery.mock.calls.find(([sql]) =>
      /UPDATE users SET ai_credit_balance = ai_credit_balance - \$1/.test(
        String(sql),
      ),
    );
    expect(debit?.[1]).toEqual([200000, 42]);
    expect(mockDisputeUpdate).toHaveBeenCalledWith("dp_partial", {
      metadata: {
        vulnradar_reversal_recorded: "1",
        vulnradar_restorable_ai: "200000",
      },
      // Stripe's default is to submit the evidence with any update, and a
      // submission is final: a metadata write must never be one.
      submit: false,
    });
    // The Stripe write happens before COMMIT: if it fails, the reversal rolls
    // back with it and the redelivery starts from the same balance.
    const commitOrder =
      mockClientQuery.mock.invocationCallOrder[
        mockClientQuery.mock.calls.findIndex(([sql]) => sql === "COMMIT")
      ];
    expect(mockDisputeUpdate.mock.invocationCallOrder[0]).toBeLessThan(
      commitOrder,
    );
    errSpy.mockRestore();
    logSpy.mockRestore();
  });

  it("rolls the reversal back when the dispute cannot be annotated, so the redelivery can redo it", async () => {
    withIdempotency("evt_dispute_annotate_fail");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (/UPDATE ai_credit_purchases SET refunded_at = NOW\(\)/.test(sql)) {
        return { rows: [{ user_id: 42, amount: "1000000" }], rowCount: 1 };
      }
      if (/FOR UPDATE/.test(sql)) {
        return { rows: [{ balance: "1000000" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    mockDisputeUpdate.mockRejectedValue(
      Object.assign(new Error("Request timed out"), { statusCode: 500 }),
    );
    mockQuery.mockResolvedValue({ rows: [] }); // idempotency rollback

    const res = await POST(
      disputeEvent("evt_dispute_annotate_fail", {
        id: "dp_fail",
        reason: "fraudulent",
        amount: 500,
        currency: "usd",
        payment_intent: "pi_fail",
      }),
    );

    expect(res.status).toBe(500);
    const statements = mockClientQuery.mock.calls.map(([sql]) => String(sql));
    expect(statements).toContain("ROLLBACK");
    expect(statements).not.toContain("COMMIT");
    errSpy.mockRestore();
  });

  it("keeps the reversal when Stripe refuses the record outright, and tells an admin what a win owes", async () => {
    // A restricted key without dispute write access gets a 403 on every
    // redelivery. Rolling back on that left the credit unreversed for good.
    withIdempotency("evt_dispute_refused");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (/UPDATE ai_credit_purchases SET refunded_at = NOW\(\)/.test(sql)) {
        return { rows: [{ user_id: 42, amount: "1000000" }], rowCount: 1 };
      }
      if (/FOR UPDATE/.test(sql)) {
        return { rows: [{ balance: "300000" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    mockDisputeUpdate.mockRejectedValue(
      Object.assign(
        new Error("The provided key does not have the required permissions"),
        { type: "StripePermissionError", statusCode: 403 },
      ),
    );

    const res = await POST(
      disputeEvent("evt_dispute_refused", {
        id: "dp_refused",
        reason: "fraudulent",
        amount: 500,
        currency: "usd",
        payment_intent: "pi_refused",
      }),
    );

    expect(res.status).toBe(200);
    const statements = mockClientQuery.mock.calls.map(([sql]) => String(sql));
    expect(statements).toContain("COMMIT");
    expect(statements).not.toContain("ROLLBACK");
    expect(mockSendAdminAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "stripe_dispute_reversal_unrecorded",
        context: expect.objectContaining({
          disputeId: "dp_refused",
          restorable: "ai:300000",
        }),
      }),
    );
    errSpy.mockRestore();
    logSpy.mockRestore();
  });

  it("still rolls back on a rate limit, which a redelivery gets past", async () => {
    withIdempotency("evt_dispute_rate_limited");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (/UPDATE ai_credit_purchases SET refunded_at = NOW\(\)/.test(sql)) {
        return { rows: [{ user_id: 42, amount: "1000000" }], rowCount: 1 };
      }
      if (/FOR UPDATE/.test(sql)) {
        return { rows: [{ balance: "1000000" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    mockDisputeUpdate.mockRejectedValue(
      Object.assign(new Error("Too many requests"), { statusCode: 429 }),
    );
    mockQuery.mockResolvedValue({ rows: [] }); // idempotency rollback

    const res = await POST(
      disputeEvent("evt_dispute_rate_limited", {
        id: "dp_rate",
        reason: "fraudulent",
        amount: 500,
        currency: "usd",
        payment_intent: "pi_rate",
      }),
    );

    expect(res.status).toBe(500);
    const statements = mockClientQuery.mock.calls.map(([sql]) => String(sql));
    expect(statements).toContain("ROLLBACK");
    expect(mockSendAdminAlert).not.toHaveBeenCalledWith(
      expect.objectContaining({ event: "stripe_dispute_reversal_unrecorded" }),
    );
    errSpy.mockRestore();
  });

  it("records a dispute on a purchase that was never credited, so the credit cannot land afterwards and a win grants it", async () => {
    withIdempotency("evt_dispute_uncredited");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    mockPaymentIntentRetrieve.mockResolvedValue({
      id: "pi_uncredited",
      metadata: { userId: "42", aiCreditTierId: "ai_credits_1m" },
    });
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (/INSERT INTO ai_credit_purchases/.test(sql)) {
        return { rows: [{ payment_intent_id: "pi_uncredited" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const res = await POST(
      disputeEvent("evt_dispute_uncredited", {
        id: "dp_uncredited",
        reason: "fraudulent",
        amount: 500,
        currency: "usd",
        payment_intent: "pi_uncredited",
      }),
    );

    expect(res.status).toBe(200);
    const tombstone = mockClientQuery.mock.calls.find(([sql]) =>
      /INSERT INTO ai_credit_purchases/.test(String(sql)),
    );
    expect(String(tombstone?.[0])).toContain("refunded_at");
    expect(tombstone?.[1]).toEqual(["pi_uncredited", 42, 1_000_000]);
    expect(mockDisputeUpdate).toHaveBeenCalledWith("dp_uncredited", {
      metadata: {
        vulnradar_reversal_recorded: "1",
        vulnradar_restorable_ai: "1000000",
      },
      submit: false,
    });
    // Nothing came off a balance, so nobody is told credits were removed.
    expect(mockSendEmail).not.toHaveBeenCalled();
    errSpy.mockRestore();
    logSpy.mockRestore();
  });

  it("extracts the id when Stripe sends an expanded payment_intent object", async () => {
    withIdempotency("evt_dispute_expanded");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await POST(
      disputeEvent("evt_dispute_expanded", {
        id: "dp_2",
        reason: "duplicate",
        amount: 2000,
        currency: "usd",
        payment_intent: { id: "pi_dispute_expanded", object: "payment_intent" },
      }),
    );

    expect(res.status).toBe(200);
    expect(ledgerClaims()[0][1]).toEqual(["pi_dispute_expanded"]);
    errSpy.mockRestore();
  });

  it("still logs and acknowledges a dispute with no payment_intent", async () => {
    withIdempotency("evt_dispute_no_pi");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await POST(
      disputeEvent("evt_dispute_no_pi", {
        id: "dp_3",
        reason: "fraudulent",
        amount: 500,
        currency: "usd",
        payment_intent: null,
      }),
    );

    expect(res.status).toBe(200);
    expect(mockClientQuery).not.toHaveBeenCalled();
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });
});

describe("POST /api/webhooks/stripe: charge.dispute.closed", () => {
  function closedEvent(id: string, dispute: Record<string, unknown>) {
    return signedRequest(
      JSON.stringify({
        id,
        type: "charge.dispute.closed",
        data: { object: dispute },
      }),
    );
  }

  function restores() {
    return mockQuery.mock.calls.filter(([sql]) =>
      /SET refunded_at = NULL/.test(String(sql)),
    );
  }

  it("gives back exactly what the dispute took when the dispute is won", async () => {
    withIdempotency("evt_dispute_won");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 42 }], rowCount: 1 });

    const res = await POST(
      closedEvent("evt_dispute_won", {
        id: "dp_won",
        status: "won",
        payment_intent: "pi_won",
        metadata: { vulnradar_restorable_ai: "200000" },
      }),
    );

    expect(res.status).toBe(200);
    const [restore] = restores();
    expect(String(restore[0])).toContain("ai_credit_purchases");
    expect(String(restore[0])).toContain(
      "ai_credit_balance = ai_credit_balance + $2",
    );
    expect(restore[1]).toEqual(["pi_won", 200000]);
    expect(restores()).toHaveLength(1);
    logSpy.mockRestore();
  });

  it("restores the same way when an inquiry closes without becoming a chargeback", async () => {
    withIdempotency("evt_inquiry_closed");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: 42 }], rowCount: 1 });

    await POST(
      closedEvent("evt_inquiry_closed", {
        id: "dp_inq",
        status: "warning_closed",
        payment_intent: "pi_inq",
        metadata: { vulnradar_restorable_browserbase: "1800" },
      }),
    );

    const [restore] = restores();
    expect(String(restore[0])).toContain("browserbase_credit_purchases");
    expect(restore[1]).toEqual(["pi_inq", 1800]);
    logSpy.mockRestore();
  });

  it("restores nothing when the dispute is lost", async () => {
    withIdempotency("evt_dispute_lost");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const res = await POST(
      closedEvent("evt_dispute_lost", {
        id: "dp_lost",
        status: "lost",
        payment_intent: "pi_lost",
        metadata: { vulnradar_restorable_ai: "200000" },
      }),
    );

    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    logSpy.mockRestore();
  });

  it("flags a won dispute whose reversal predates the record, instead of guessing an amount", async () => {
    withIdempotency("evt_dispute_won_legacy");
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockQuery.mockResolvedValueOnce({ rows: [{ kind: "ai" }], rowCount: 1 }); // reversed ledgers for the intent

    const res = await POST(
      closedEvent("evt_dispute_won_legacy", {
        id: "dp_legacy",
        status: "won",
        payment_intent: "pi_legacy",
        metadata: {},
      }),
    );

    expect(res.status).toBe(200);
    expect(restores()).toHaveLength(0);
    expect(mockSendAdminAlert).toHaveBeenCalledWith(
      expect.objectContaining({ event: "stripe_dispute_won_unrestored" }),
    );
    errSpy.mockRestore();
  });

  it("restores nothing and raises nothing for a won dispute on a purchase a refund had already reversed", async () => {
    // Refunded, then disputed anyway. The dispute recorded that it took
    // nothing; without that record the win asked an admin to restore credit
    // the customer already had the money back for.
    withIdempotency("evt_dispute_won_after_refund");
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const res = await POST(
      closedEvent("evt_dispute_won_after_refund", {
        id: "dp_after_refund",
        status: "won",
        payment_intent: "pi_after_refund",
        metadata: { vulnradar_reversal_recorded: "1" },
      }),
    );

    expect(res.status).toBe(200);
    expect(restores()).toHaveLength(0);
    expect(mockSendAdminAlert).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });
});

describe("POST /api/webhooks/stripe: registered events and handled events agree", () => {
  // Registering an event with Stripe that the switch does not handle means
  // silently dropped webhooks; handling one that is never registered means it
  // never arrives. Neither shows up as a failure anywhere else, so compare the
  // two lists directly (AUDIT-013#cov-11).
  // The switch is read from source (there is no list of its case labels to
  // import). REQUIRED_EVENTS is imported: it moved out of stripe-webhook-setup,
  // which pulls in `server-only` and throws under the test runner, into
  // lib/billing/stripe-webhook-events, which has no such marker precisely so
  // that this suite and /docs/self-hosting can both read the real array.
  it("every REQUIRED_EVENTS entry has a matching case label, and vice versa", async () => {
    const { readFileSync } = await import("node:fs");
    const { REQUIRED_EVENTS } =
      await import("@/lib/billing/stripe-webhook-events");

    const routeSource = readFileSync(
      new URL(
        "../../../../../app/api/webhooks/stripe/route.ts",
        import.meta.url,
      ),
      "utf8",
    );
    const handled = [...routeSource.matchAll(/^\s*case "([^"]+)": \{/gm)].map(
      (m) => m[1],
    );

    const required = [...REQUIRED_EVENTS];
    expect(required.length).toBeGreaterThan(0);
    expect([...handled].sort()).toEqual([...required].sort());
  });
});

describe("POST /api/webhooks/stripe: unhandled event types and failures", () => {
  it("acknowledges an event type it does not handle without writing anything else to the database", async () => {
    withIdempotency("evt_unknown_1");
    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_unknown_1",
          type: "customer.created",
          data: { object: {} },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it("returns 500 rather than downgrading to free when the product lookup that resolves the plan cannot reach Stripe", async () => {
    // The plan falls back to "free" when a product carries no metadata, and
    // that answer used to be given for an unreachable Stripe too: one timed
    // out API call downgraded an active subscriber and revoked their badge.
    // 500 instead, so the marker is rolled back and Stripe redelivers.
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    withIdempotency("evt_product_unreachable");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // previous-plan pre-read
    mockProductRetrieve.mockRejectedValue(
      Object.assign(new Error("Request timed out"), { statusCode: 500 }),
    );
    mockQuery.mockResolvedValueOnce({ rows: [] }); // idempotency rollback DELETE

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_product_unreachable",
          type: "customer.subscription.updated",
          data: {
            object: {
              id: "sub_9",
              customer: "cus_9",
              status: "active",
              metadata: {},
              items: { data: [{ price: { product: "prod_real" } }] },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(500);
    const [rollbackSql] = mockQuery.mock.calls[mockQuery.mock.calls.length - 1];
    expect(rollbackSql).toContain("DELETE FROM processed_stripe_events");
    errorSpy.mockRestore();
  });

  it("still resolves to free when Stripe answers that the product genuinely does not exist", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    withIdempotency("evt_product_deleted");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // previous-plan pre-read
    mockProductRetrieve.mockRejectedValue(
      resourceMissing("No such product: 'prod_gone'"),
    );
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // UPDATE

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_product_deleted",
          type: "customer.subscription.updated",
          data: {
            object: {
              id: "sub_10",
              customer: "cus_10",
              status: "active",
              metadata: {},
              items: { data: [{ price: { product: "prod_gone" } }] },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    const [, params] = mockQuery.mock.calls[2];
    expect(params[0]).toBe("free");
    errorSpy.mockRestore();
  });

  it("returns 500 when a handler's database write throws", async () => {
    withIdempotency("evt_fail_1");
    mockQuery.mockRejectedValueOnce(new Error("connection reset"));

    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_fail_1",
          type: "invoice.payment_failed",
          data: {
            object: {
              id: "in_fail",
              customer: "cus_1",
              parent: { subscription_details: { subscription: "sub_1" } },
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.error).toBe("Webhook handler failed");
  });
});

/**
 * A customer who paid and matched no account used to leave a console.log, or
 * nothing at all: the log sat inside an `&& customerEmail` guard, so a session
 * with no email said nothing, and `customer.subscription.updated`, where a
 * paid activation actually lands, had no branch for "nobody to give the plan
 * to". console.log is not captured into the error log and no alert fired, so
 * staff learned of it when the customer wrote in.
 *
 * Two outcomes look identical from the write ("no row updated") and must not
 * be treated alike:
 *   - no account exists for the event: a paid customer with nobody to receive
 *     the plan. This is the one that pages.
 *   - an account exists and the ownership guard refused to touch it, because
 *     it already knows this subscription or is on another live one. Routine:
 *     a `created` delivered after the buyer confirmed payment is refused on
 *     purpose. Alerting on it would raise a critical alarm on a successful
 *     purchase.
 */
describe("POST /api/webhooks/stripe: a paid event that matches no account", () => {
  let errSpy: MockInstance<typeof console.error>;
  let logSpy: MockInstance<typeof console.log>;

  beforeEach(() => {
    errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    errSpy.mockRestore();
    logSpy.mockRestore();
  });

  function send(id: string, type: string, object: Record<string, unknown>) {
    return POST(signedRequest(JSON.stringify({ id, type, data: { object } })));
  }

  /** The error-level rows this suite's logError calls produced for the event. */
  function unmatchedRows() {
    return errSpy.mock.calls.filter((c) =>
      String(c[0]).includes("matched no account"),
    );
  }

  function expectReported(
    eventId: string,
    eventType: string,
    ids: { customerId?: string; subscriptionId?: string },
  ) {
    expect(unmatchedRows()).toHaveLength(1);
    expect(unmatchedRows()[0][1]).toEqual({
      eventId,
      eventType,
      customerId: ids.customerId,
      subscriptionId: ids.subscriptionId,
    });
    expect(mockSendAdminAlert).toHaveBeenCalledTimes(1);
    expect(mockSendAdminAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "stripe_payment_unmatched",
        severity: "critical",
        context: {
          eventId,
          eventType,
          customerId: ids.customerId,
          subscriptionId: ids.subscriptionId,
        },
      }),
    );
    // And a ledger row, so the revenue page can list it after the alert.
    expect(mockRecordBillingEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        stripeEventId: eventId,
        kind: "unmatched_payment",
        stripeCustomerId: ids.customerId ?? null,
        stripeSubscriptionId: ids.subscriptionId ?? null,
      }),
    );
  }

  function expectQuiet() {
    expect(unmatchedRows()).toHaveLength(0);
    expect(mockSendAdminAlert).not.toHaveBeenCalled();
    expect(mockRecordBillingEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "unmatched_payment" }),
    );
  }

  describe("checkout.session.completed", () => {
    it("reports a paid session with a user id that matches nothing and no email to fall back on", async () => {
      withIdempotency("evt_co_noemail");
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // UPDATE by userId
      mockQuery.mockResolvedValueOnce({ rows: [] }); // account lookup

      const res = await send("evt_co_noemail", "checkout.session.completed", {
        customer: "cus_1",
        subscription: "sub_1",
        customer_email: null,
        metadata: { userId: "42", planId: "pro" },
      });

      expect(res.status).toBe(200);
      expectReported("evt_co_noemail", "checkout.session.completed", {
        customerId: "cus_1",
        subscriptionId: "sub_1",
      });
    });

    it("reports a paid session with neither a user id nor an email, without needing a lookup", async () => {
      withIdempotency("evt_co_nokeys");
      mockSubRetrieve.mockResolvedValue({
        metadata: {},
        items: { data: [{ price: { nickname: "" } }] },
      });

      const res = await send("evt_co_nokeys", "checkout.session.completed", {
        customer: "cus_2",
        subscription: "sub_2",
        customer_email: null,
        metadata: {},
      });

      expect(res.status).toBe(200);
      // Idempotency only: with nothing to look an account up by, there is no
      // query to run and no account to find.
      expect(mockQuery).toHaveBeenCalledTimes(1);
      expectReported("evt_co_nokeys", "checkout.session.completed", {
        customerId: "cus_2",
        subscriptionId: "sub_2",
      });
    });

    it("reports a paid session whose email fallback matched nothing", async () => {
      withIdempotency("evt_co_email");
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // UPDATE by email
      mockQuery.mockResolvedValueOnce({ rows: [] }); // account lookup

      await send("evt_co_email", "checkout.session.completed", {
        customer: "cus_3",
        subscription: "sub_3",
        customer_email: "nobody@example.com",
        metadata: { planId: "pro" },
      });

      expectReported("evt_co_email", "checkout.session.completed", {
        customerId: "cus_3",
        subscriptionId: "sub_3",
      });
      // No address in any log or alert.
      expect(JSON.stringify(errSpy.mock.calls)).not.toContain(
        "nobody@example.com",
      );
      expect(JSON.stringify(mockSendAdminAlert.mock.calls)).not.toContain(
        "nobody@example.com",
      );
    });

    it("does not report an unpaid session the ownership guard refused: an account exists and was left alone", async () => {
      withIdempotency("evt_co_refused");
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // by userId, refused
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // by email, refused
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 42 }] }); // account exists

      await send("evt_co_refused", "checkout.session.completed", {
        customer: "cus_1",
        subscription: "sub_abandoned",
        customer_email: "a@b.com",
        payment_status: "unpaid",
        metadata: { userId: "42", planId: "pro" },
      });

      expectQuiet();
    });

    it("does not alert for an unpaid session with no account: nothing was charged", async () => {
      withIdempotency("evt_co_unpaid_nobody");
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });
      mockQuery.mockResolvedValueOnce({ rows: [] }); // account lookup

      await send("evt_co_unpaid_nobody", "checkout.session.completed", {
        customer: "cus_1",
        subscription: "sub_1",
        customer_email: null,
        payment_status: "unpaid",
        metadata: { userId: "42", planId: "pro" },
      });

      expectQuiet();
    });

    it("stays quiet when the session matched its account", async () => {
      withIdempotency("evt_co_ok");
      mockQuery.mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ id: 42, email: "a@b.com" }],
      });
      mockQuery.mockResolvedValueOnce(badgeRow);
      mockQuery.mockResolvedValueOnce({ rows: [] });

      await send("evt_co_ok", "checkout.session.completed", {
        customer: "cus_1",
        subscription: "sub_1",
        customer_email: null,
        metadata: { userId: "42", planId: "pro" },
      });

      expectQuiet();
    });
  });

  describe("customer.subscription.created", () => {
    it("reports an active subscription with no account behind it, even though the Stripe customer has no email", async () => {
      withIdempotency("evt_cr_nobody");
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // by customer
      mockCustomerRetrieve.mockResolvedValue({ email: null });
      mockQuery.mockResolvedValueOnce({ rows: [] }); // account lookup

      const res = await send("evt_cr_nobody", "customer.subscription.created", {
        id: "sub_n",
        customer: "cus_n",
        status: "active",
        metadata: { planId: "pro" },
      });

      expect(res.status).toBe(200);
      expectReported("evt_cr_nobody", "customer.subscription.created", {
        customerId: "cus_n",
        subscriptionId: "sub_n",
      });
    });

    it("looks the account up by every key the write tried, and only those", async () => {
      withIdempotency("evt_cr_keys");
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // by id
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // by customer
      mockCustomerRetrieve.mockResolvedValue({ email: "Who@Example.com" });
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // by email
      mockQuery.mockResolvedValueOnce({ rows: [] }); // account lookup

      await send("evt_cr_keys", "customer.subscription.created", {
        id: "sub_k",
        customer: "cus_k",
        status: "active",
        metadata: { userId: "42", planId: "pro" },
      });

      const [, params] = mockQuery.mock.calls[mockQuery.mock.calls.length - 1];
      expect(params).toEqual([42, "cus_k", "Who@Example.com"]);
    });

    it("does NOT alert when the ownership guard refused an active subscription the account already holds", async () => {
      // The scenario the audit warned about: a subscription that settles
      // straight to active has its plan written by the checkout confirmation
      // first. This `created` is then refused by all three lookups, and the
      // account is exactly where it should be. Raising a critical alert here
      // would fire on a successful purchase.
      withIdempotency("evt_cr_late_active");
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // by id, refused
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // by customer, refused
      mockCustomerRetrieve.mockResolvedValue({ email: null });
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 42 }] }); // account exists

      const res = await send(
        "evt_cr_late_active",
        "customer.subscription.created",
        {
          id: "sub_late",
          customer: "cus_late",
          status: "active",
          metadata: { userId: "42", planId: "team" },
        },
      );

      expect(res.status).toBe(200);
      expectQuiet();
    });

    it("does not alert for an incomplete subscription with no account: nothing has been paid yet", async () => {
      withIdempotency("evt_cr_incomplete");
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // by customer
      mockCustomerRetrieve.mockResolvedValue({ email: null });
      mockQuery.mockResolvedValueOnce({ rows: [] }); // account lookup

      await send("evt_cr_incomplete", "customer.subscription.created", {
        id: "sub_i",
        customer: "cus_i",
        status: "incomplete",
        metadata: { planId: "pro" },
      });

      expectQuiet();
    });
  });

  describe("customer.subscription.updated", () => {
    const activeSub = (over: Record<string, unknown> = {}) => ({
      id: "sub_u",
      customer: "cus_u",
      status: "active",
      metadata: { productId: "team_monthly" },
      ...over,
    });

    it("reports a paid activation when no account holds the Stripe customer, which used to log nothing", async () => {
      withIdempotency("evt_up_nobody");
      mockQuery.mockResolvedValueOnce({ rows: [] }); // pre-read: no such customer
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // UPDATE

      const res = await send(
        "evt_up_nobody",
        "customer.subscription.updated",
        activeSub(),
      );

      expect(res.status).toBe(200);
      expectReported("evt_up_nobody", "customer.subscription.updated", {
        customerId: "cus_u",
        subscriptionId: "sub_u",
      });
    });

    it("does not alert when the guard refused it: the account is on another live subscription", async () => {
      withIdempotency("evt_up_refused");
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 42,
            email: "a@b.com",
            plan: "team",
            stripe_subscription_id: "sub_other",
            subscription_status: "active",
          },
        ],
      });
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // UPDATE, refused

      await send(
        "evt_up_refused",
        "customer.subscription.updated",
        activeSub(),
      );

      expectQuiet();
    });

    it("does not alert when the event changed nothing: the account is already up to date", async () => {
      withIdempotency("evt_up_noop");
      mockQuery.mockResolvedValueOnce({
        rows: [
          {
            id: 42,
            email: "a@b.com",
            plan: "team",
            stripe_subscription_id: "sub_u",
            subscription_status: "active",
          },
        ],
      });
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // UPDATE, no-op
      mockQuery.mockResolvedValueOnce(badgeRow); // badge reconcile
      mockQuery.mockResolvedValueOnce({ rows: [] });

      await send("evt_up_noop", "customer.subscription.updated", activeSub());

      expectQuiet();
      expect(
        errSpy.mock.calls.filter((c) => String(c[0]).startsWith("[stripe]")),
      ).toHaveLength(0);
    });

    it("does not alert for a subscription that was never paid and has no account", async () => {
      withIdempotency("evt_up_unpaid");
      mockQuery.mockResolvedValueOnce({ rows: [] });
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });

      await send(
        "evt_up_unpaid",
        "customer.subscription.updated",
        activeSub({ status: "incomplete_expired" }),
      );

      expectQuiet();
    });

    it("does not claim the account is missing when the pre-read itself failed", async () => {
      // previousRow is null both when no account exists and when the read
      // threw. The read's failure is logged where it happens; calling it an
      // unmatched payment would be a guess.
      withIdempotency("evt_up_readfail");
      mockQuery.mockRejectedValueOnce(new Error("connection reset"));
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });

      const res = await send(
        "evt_up_readfail",
        "customer.subscription.updated",
        activeSub(),
      );

      expect(res.status).toBe(200);
      expectQuiet();
    });
  });

  describe("the route wrapper", () => {
    it("turns an error thrown outside the handler's own try into a JSON 500 rather than an unhandled throw", async () => {
      mockGetStripe.mockImplementation(() => {
        throw new Error("stripe client exploded");
      });

      const res = await POST(unsignedRequest("{}"));

      expect(res.status).toBe(500);
      await expect(res.json()).resolves.toHaveProperty("error");
    });

    it("leaves the raw body untouched for signature verification", async () => {
      // Stripe signs the exact bytes it sent. Whitespace and key order in this
      // payload are deliberately not what JSON.stringify of its parse would
      // give, so a wrapper that parsed and re-serialised the body would fail
      // verification with a 400.
      const payload =
        '{ "id":"evt_raw",  "type":"customer.created",\n "data":{"object":{}} }';
      withIdempotency("evt_raw");

      const res = await POST(signedRequest(payload));

      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toEqual({ received: true });
    });
  });
});

/**
 * The webhook's ledger rows (lib/billing/billing-ledger.ts and
 * lib/billing/subscription-ledger.ts). What each row does in Postgres, the
 * unique event id, the per-subscription lock and the deltas adding up, is
 * proven in tests/integration/stripe-webhook-ledger.test.ts; here it is what
 * the route hands them for each event, and that none of it can change the
 * answer Stripe gets.
 */
describe("POST /api/webhooks/stripe: the billing ledger", () => {
  let logSpy: MockInstance<typeof console.log>;
  let errSpy: MockInstance<typeof console.error>;

  beforeEach(() => {
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
    errSpy.mockRestore();
  });

  function send(
    id: string,
    type: string,
    object: Record<string, unknown>,
    extra: Record<string, unknown> = {},
  ) {
    return POST(
      signedRequest(
        JSON.stringify({
          id,
          type,
          created: 1_800_000_000,
          data: { object, ...extra },
        }),
      ),
    );
  }

  const monthlyElite = {
    id: "sub_led",
    customer: "cus_led",
    status: "active",
    metadata: { planId: "team" },
    items: {
      data: [
        {
          quantity: 1,
          current_period_end: 1_802_000_000,
          price: {
            unit_amount: 2000,
            recurring: { interval: "month", interval_count: 1 },
          },
        },
      ],
    },
  };

  it("hands a renewal that only moved the period to the ledger as no change", async () => {
    withIdempotency("evt_led_renewal");
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 42,
          email: "payer@example.com",
          plan: "team",
          stripe_subscription_id: "sub_led",
          subscription_status: "active",
          billing_interval: "month",
          subscription_amount_cents: 2000,
        },
      ],
    }); // pre-read
    mockQuery.mockResolvedValueOnce({
      rowCount: 1,
      rows: [{ id: 42, changed: false }],
    }); // the write moved only current_period_end
    mockQuery.mockResolvedValue(badgeRow);

    const res = await send(
      "evt_led_renewal",
      "customer.subscription.updated",
      monthlyElite,
    );

    expect(res.status).toBe(200);
    expect(mockSendEmail).not.toHaveBeenCalled();
    const movement = mockRecordSubscriptionMovement.mock.calls[0][0] as {
      after: Parameters<typeof subscriptionMovementKind>[0];
      fallbackBefore: Parameters<typeof subscriptionMovementKind>[0];
    };
    expect(movement).toMatchObject({
      stripeEventId: "evt_led_renewal",
      userId: 42,
      subscriptionId: "sub_led",
      after: { plan: "team", mrrCents: 2000 },
      fallbackBefore: { plan: "team", mrrCents: 2000 },
    });
    expect(
      subscriptionMovementKind(movement.fallbackBefore, movement.after, false),
    ).toBeNull();
  });

  it("writes no subscription row when the guard refused the update", async () => {
    withIdempotency("evt_led_refused");
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 42,
          email: "payer@example.com",
          plan: "pro",
          stripe_subscription_id: "sub_other",
          subscription_status: "active",
        },
      ],
    });
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });

    const res = await send(
      "evt_led_refused",
      "customer.subscription.updated",
      monthlyElite,
    );

    expect(res.status).toBe(200);
    expect(mockRecordSubscriptionMovement).not.toHaveBeenCalled();
  });

  it("records an unpaid subscription as lost to non-payment", async () => {
    liveSubscriptions.set("sub_led", { ...monthlyElite, status: "unpaid" });
    withIdempotency("evt_led_unpaid");
    mockQuery.mockResolvedValueOnce({ rows: [] }); // pre-read
    mockQuery.mockResolvedValueOnce({
      rowCount: 1,
      rows: [{ id: 42, changed: true }],
    });
    mockQuery.mockResolvedValue(badgeRow);

    await send("evt_led_unpaid", "customer.subscription.updated", monthlyElite);

    expect(mockRecordSubscriptionMovement.mock.calls[0][0]).toMatchObject({
      after: { plan: "free", mrrCents: 0 },
      reason: "non_payment",
    });
  });

  it("records a deletion as the end of the subscription, with Stripe's reason", async () => {
    withIdempotency("evt_led_deleted");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 77 }] }); // the write
    mockQuery.mockResolvedValue({ rows: [] }); // badge, recipient

    const res = await send("evt_led_deleted", "customer.subscription.deleted", {
      ...monthlyElite,
      status: "canceled",
      cancellation_details: { reason: "cancellation_requested" },
    });

    expect(res.status).toBe(200);
    expect(mockRecordSubscriptionMovement.mock.calls[0][0]).toEqual({
      stripeEventId: "evt_led_deleted",
      occurredAt: new Date(1_800_000_000 * 1000),
      userId: 77,
      customerId: "cus_led",
      subscriptionId: "sub_led",
      after: {
        plan: null,
        billingInterval: null,
        mrrCents: 0,
        estimated: true,
      },
      // Only used when the ledger has nothing for this subscription yet.
      fallbackBefore: {
        plan: "team",
        billingInterval: "month",
        mrrCents: 2000,
        estimated: false,
      },
      ended: true,
      reason: "customer",
    });
  });

  it("counts no churn for an abandoned checkout that expired", async () => {
    withIdempotency("evt_led_expired");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 77 }] });
    mockQuery.mockResolvedValue({ rows: [] });

    await send("evt_led_expired", "customer.subscription.deleted", {
      ...monthlyElite,
      status: "incomplete_expired",
    });

    const movement = mockRecordSubscriptionMovement.mock.calls[0][0] as {
      after: Parameters<typeof subscriptionMovementKind>[0];
      fallbackBefore: Parameters<typeof subscriptionMovementKind>[0];
    };
    expect(movement.fallbackBefore.mrrCents).toBe(0);
    expect(
      subscriptionMovementKind(movement.fallbackBefore, movement.after, true),
    ).toBeNull();
  });

  it("tags the two-strike cancel as non-payment", async () => {
    withIdempotency("evt_led_two_strike");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 77 }] });
    mockQuery.mockResolvedValue({ rows: [] });

    await send("evt_led_two_strike", "customer.subscription.deleted", {
      ...monthlyElite,
      cancellation_details: {
        reason: "cancellation_requested",
        comment: "Renewal payment failed twice",
      },
    });

    expect(mockRecordSubscriptionMovement.mock.calls[0][0]).toMatchObject({
      reason: "non_payment",
    });
  });

  it("writes nothing for a deletion of a subscription the account is not on", async () => {
    withIdempotency("evt_led_deleted_other");
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });

    await send("evt_led_deleted_other", "customer.subscription.deleted", {
      id: "sub_abandoned",
      customer: "cus_led",
    });

    expect(mockRecordSubscriptionMovement).not.toHaveBeenCalled();
  });

  function failedRenewal(attempt: number) {
    return {
      id: `in_led_${attempt}`,
      customer: "cus_led",
      parent: { subscription_details: { subscription: "sub_led" } },
      billing_reason: "subscription_cycle",
      attempt_count: attempt,
      amount_due: 2000,
      currency: "usd",
      next_payment_attempt: 1_800_300_000,
    };
  }

  it("records each failed attempt with its count and the next retry", async () => {
    liveSubscriptions.set("sub_led", { ...monthlyElite, status: "past_due" });
    withIdempotency("evt_led_failed_1");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 42 }] }); // past_due
    mockQuery.mockResolvedValueOnce({
      rows: [{ role: "user", has_gift: false }],
    }); // exemptions
    mockQuery.mockResolvedValueOnce({ rows: [] }); // recipient

    const res = await send(
      "evt_led_failed_1",
      "invoice.payment_failed",
      failedRenewal(1),
    );

    expect(res.status).toBe(200);
    expect(mockRecordBillingEvent.mock.calls[0][0]).toEqual({
      stripeEventId: "evt_led_failed_1",
      occurredAt: new Date(1_800_000_000 * 1000),
      kind: "payment_failed",
      userId: 42,
      stripeCustomerId: "cus_led",
      stripeSubscriptionId: "sub_led",
      stripeInvoiceId: "in_led_1",
      amountCents: 2000,
      currency: "usd",
      attemptCount: 1,
      nextAttemptAt: new Date(1_800_300_000 * 1000),
      detail: { renewal: true, billingReason: "subscription_cycle" },
    });
    expect(mockUpsertTodaySnapshot).toHaveBeenCalledTimes(1);
  });

  it("records a failure that put no account past_due as not a renewal", async () => {
    withIdempotency("evt_led_failed_oneoff");

    await send("evt_led_failed_oneoff", "invoice.payment_failed", {
      ...failedRenewal(1),
      parent: null,
      billing_reason: "manual",
      next_payment_attempt: null,
    });

    expect(mockRecordBillingEvent.mock.calls[0][0]).toMatchObject({
      kind: "payment_failed",
      userId: null,
      stripeSubscriptionId: null,
      nextAttemptAt: null,
      detail: { renewal: false, billingReason: "manual" },
    });
    expect(mockUpsertTodaySnapshot).not.toHaveBeenCalled();
  });

  it("records the second failure as well as the two-strike cancel it causes", async () => {
    liveSubscriptions.set("sub_led", { ...monthlyElite, status: "past_due" });
    withIdempotency("evt_led_failed_2");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 42 }] });
    mockQuery.mockResolvedValueOnce({
      rows: [{ role: "user", has_gift: false }],
    });
    mockQuery.mockResolvedValueOnce({ rows: [] });

    const res = await send(
      "evt_led_failed_2",
      "invoice.payment_failed",
      failedRenewal(2),
    );

    expect(res.status).toBe(200);
    expect(mockSubCancel).toHaveBeenCalledTimes(1);
    expect(mockRecordBillingEvent.mock.calls[0][0]).toMatchObject({
      kind: "payment_failed",
      attemptCount: 2,
    });
  });

  it("records a partial refund as only what this refund added", async () => {
    withIdempotency("evt_led_refund");

    const res = await send(
      "evt_led_refund",
      "charge.refunded",
      {
        id: "ch_led",
        customer: "cus_led",
        payment_intent: { id: "pi_led" },
        amount: 2000,
        amount_refunded: 1500,
        refunded: false,
        currency: "usd",
      },
      { previous_attributes: { amount_refunded: 500 } },
    );

    expect(res.status).toBe(200);
    expect(mockRecordBillingEvent.mock.calls[0][0]).toEqual({
      stripeEventId: "evt_led_refund",
      occurredAt: new Date(1_800_000_000 * 1000),
      kind: "refund",
      userId: null,
      stripeCustomerId: "cus_led",
      stripePaymentIntentId: "pi_led",
      stripeChargeId: "ch_led",
      amountCents: -1000,
      currency: "usd",
    });
  });

  it("records a full refund of a credit purchase against the buyer", async () => {
    withIdempotency("evt_led_refund_full");
    mockReverseAiCreditPurchase.mockResolvedValue({
      reversed: true,
      tokens: 500,
      userId: 42,
    });
    mockQuery.mockResolvedValue({ rows: [] }); // receipt lookup

    await send("evt_led_refund_full", "charge.refunded", {
      id: "ch_full",
      payment_intent: "pi_full",
      amount: 1000,
      amount_refunded: 1000,
      refunded: true,
      currency: "usd",
    });

    expect(mockRecordBillingEvent.mock.calls[0][0]).toMatchObject({
      kind: "refund",
      userId: 42,
      amountCents: -1000,
    });
  });

  it("records an opened dispute and tells an admin before the deadline passes", async () => {
    withIdempotency("evt_led_dispute");

    const res = await send("evt_led_dispute", "charge.dispute.created", {
      id: "dp_led",
      charge: "ch_led",
      payment_intent: null,
      amount: 2000,
      currency: "usd",
      reason: "fraudulent",
      evidence_details: { due_by: 1_800_500_000 },
    });

    expect(res.status).toBe(200);
    expect(mockRecordBillingEvent.mock.calls[0][0]).toEqual({
      stripeEventId: "evt_led_dispute",
      occurredAt: new Date(1_800_000_000 * 1000),
      kind: "dispute_opened",
      userId: null,
      stripePaymentIntentId: null,
      stripeChargeId: "ch_led",
      amountCents: 2000,
      currency: "usd",
      detail: {
        reason: "fraudulent",
        dueBy: new Date(1_800_500_000 * 1000).toISOString(),
      },
    });
    expect(mockSendAdminAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "stripe_dispute_opened",
        context: {
          eventId: "evt_led_dispute",
          disputeId: "dp_led",
          paymentIntentId: undefined,
        },
      }),
    );
  });

  it("records a closed dispute whatever its outcome", async () => {
    withIdempotency("evt_led_dispute_lost");

    const res = await send("evt_led_dispute_lost", "charge.dispute.closed", {
      id: "dp_led",
      charge: { id: "ch_led" },
      payment_intent: "pi_led",
      amount: 2000,
      currency: "usd",
      reason: "fraudulent",
      status: "lost",
    });

    expect(res.status).toBe(200);
    expect(mockRecordBillingEvent.mock.calls[0][0]).toMatchObject({
      kind: "dispute_closed",
      stripePaymentIntentId: "pi_led",
      stripeChargeId: "ch_led",
      detail: { status: "lost", reason: "fraudulent" },
    });
  });

  it("writes nothing for a redelivered event", async () => {
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] }); // already claimed

    const res = await send(
      "evt_led_replay",
      "invoice.payment_failed",
      failedRenewal(1),
    );

    expect(await res.json()).toEqual({ received: true, replay: true });
    expect(mockRecordBillingEvent).not.toHaveBeenCalled();
    expect(mockRecordSubscriptionMovement).not.toHaveBeenCalled();
    expect(mockUpsertTodaySnapshot).not.toHaveBeenCalled();
  });

  it("answers Stripe and still emails when the ledger write fails", async () => {
    mockRecordBillingEvent.mockResolvedValueOnce(false);
    liveSubscriptions.set("sub_led", { ...monthlyElite, status: "past_due" });
    withIdempotency("evt_led_down");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 42 }] });
    mockQuery.mockResolvedValueOnce({
      rows: [{ role: "user", has_gift: false }],
    });
    mockQuery.mockResolvedValueOnce({
      rows: [{ email: "payer@example.com", plan: "team" }],
    });

    const res = await send(
      "evt_led_down",
      "invoice.payment_failed",
      failedRenewal(1),
    );

    expect(res.status).toBe(200);
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });
});

/**
 * The Stripe lifecycle used to change plans, credits and access with a log
 * line only. Each processed event now leaves one audit row against the account
 * it changed, after its writes, and nothing for a replay or an event that
 * matched nobody. The metadata is the registry's closed schema: never the
 * payer's email, a card detail or the raw payload.
 */
describe("POST /api/webhooks/stripe: audit events", () => {
  function send(id: string, type: string, object: Record<string, unknown>) {
    return POST(signedRequest(JSON.stringify({ id, type, data: { object } })));
  }

  type Emitted = {
    event: string;
    actorLabel?: string;
    targetUserId?: number;
    targetRef?: string;
    ip?: string;
    metadata?: Record<string, unknown>;
  };

  /** The one row the event produced, checked against the registry. */
  function onlyRow(): Emitted {
    expect(mockEmitAuditEvent).toHaveBeenCalledTimes(1);
    const row = mockEmitAuditEvent.mock.calls[0][0] as Emitted;
    const fields = Object.keys(getAuditEventDef(row.event)?.fields ?? {});
    for (const key of Object.keys(row.metadata ?? {})) {
      expect(fields).toContain(key);
    }
    const serialised = JSON.stringify(row.metadata ?? {});
    expect(serialised).not.toContain("@");
    expect(serialised).not.toMatch(/card|last4|pm_|cus_|pi_|ch_|sub_/);
    return row;
  }

  let logSpy: MockInstance;
  let errSpy: MockInstance;
  beforeEach(() => {
    logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    logSpy.mockRestore();
    errSpy.mockRestore();
  });

  it("records a subscription created already paying against its account", async () => {
    withIdempotency("evt_aud_created");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 42 }] });
    mockQuery.mockResolvedValue(badgeRow);

    const res = await send("evt_aud_created", "customer.subscription.created", {
      id: "sub_a1",
      customer: "cus_a1",
      status: "active",
      metadata: { userId: "42", planId: "team" },
    });

    expect(res.status).toBe(200);
    expect(onlyRow()).toEqual({
      event: "billing.subscription_started",
      actorLabel: "stripe",
      targetUserId: 42,
      targetRef: "evt_aud_created",
      metadata: {
        plan: "team",
        interval: undefined,
        stripeEventId: "evt_aud_created",
      },
    });
  });

  it("records nothing for a subscription created incomplete: nothing is paid yet", async () => {
    withIdempotency("evt_aud_incomplete");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 42 }] });

    await send("evt_aud_incomplete", "customer.subscription.created", {
      id: "sub_a2",
      customer: "cus_a2",
      status: "incomplete",
      metadata: { userId: "42", planId: "team" },
    });

    expect(mockEmitAuditEvent).not.toHaveBeenCalled();
  });

  async function updated(
    id: string,
    previousPlan: string,
    planId: string,
    changed = true,
  ) {
    withIdempotency(id);
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 42,
          email: "payer@example.com",
          plan: previousPlan,
          stripe_subscription_id: "sub_a3",
          subscription_status: "active",
        },
      ],
    });
    mockQuery.mockResolvedValueOnce({
      rowCount: 1,
      rows: [{ id: 42, changed }],
    });
    mockQuery.mockResolvedValue(badgeRow);
    return send(id, "customer.subscription.updated", {
      id: "sub_a3",
      customer: "cus_a3",
      status: "active",
      metadata: { planId },
    });
  }

  it("records the activation of a checkout as the subscription starting", async () => {
    await updated("evt_aud_activate", "free", "team");

    expect(onlyRow()).toMatchObject({
      event: "billing.subscription_started",
      targetUserId: 42,
      metadata: { plan: "team", stripeEventId: "evt_aud_activate" },
    });
  });

  it("records a move between paid plans as a plan change", async () => {
    await updated("evt_aud_change", "team", "pro");

    expect(onlyRow()).toMatchObject({
      event: "billing.plan_changed",
      targetUserId: 42,
      metadata: {
        from: "team",
        to: "pro",
        stripeEventId: "evt_aud_change",
      },
    });
  });

  it("records nothing for a renewal that only moved the period", async () => {
    await updated("evt_aud_renewal", "team", "team", false);

    expect(mockEmitAuditEvent).not.toHaveBeenCalled();
  });

  it("records a cancellation against the account it ended", async () => {
    withIdempotency("evt_aud_deleted");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 77 }] });
    mockQuery.mockResolvedValue({ rows: [] });

    await send("evt_aud_deleted", "customer.subscription.deleted", {
      id: "sub_a4",
      customer: "cus_a4",
      metadata: { planId: "pro" },
    });

    expect(onlyRow()).toMatchObject({
      event: "billing.subscription_canceled",
      targetUserId: 77,
      metadata: {
        previousPlan: "pro",
        stripeEventId: "evt_aud_deleted",
      },
    });
  });

  it("records nothing for a deletion of a subscription the account is not on", async () => {
    withIdempotency("evt_aud_deleted_other");
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });

    await send("evt_aud_deleted_other", "customer.subscription.deleted", {
      id: "sub_a5",
      customer: "cus_a5",
    });

    expect(mockEmitAuditEvent).not.toHaveBeenCalled();
  });

  it("records a failed renewal that put the account past due, without the payer's email", async () => {
    withIdempotency("evt_aud_failed");
    mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ id: 5 }] });
    mockQuery.mockResolvedValueOnce({
      rows: [{ email: "payer@example.com", plan: "pro" }],
    });

    await send("evt_aud_failed", "invoice.payment_failed", {
      id: "in_a6",
      customer: "cus_a6",
      amount_due: 1000,
      currency: "usd",
      parent: { subscription_details: { subscription: "sub_a6" } },
    });

    expect(onlyRow()).toEqual({
      event: "billing.payment_failed",
      actorLabel: "stripe",
      targetUserId: 5,
      targetRef: "evt_aud_failed",
      metadata: {
        plan: "pro",
        amountCents: 1000,
        currency: "usd",
        pastDue: true,
        stripeEventId: "evt_aud_failed",
      },
    });
  });

  it("records nothing for a failed invoice that is not a renewal", async () => {
    withIdempotency("evt_aud_failed_oneoff");

    await send("evt_aud_failed_oneoff", "invoice.payment_failed", {
      id: "in_a7",
      customer: "cus_a7",
    });

    expect(mockEmitAuditEvent).not.toHaveBeenCalled();
  });

  it("records a refund that clawed back credit, with how much of each", async () => {
    withIdempotency("evt_aud_refund");
    mockReverseAiCreditPurchase.mockResolvedValue({
      reversed: true,
      tokens: 500,
      userId: 42,
    });

    await send("evt_aud_refund", "charge.refunded", {
      id: "ch_a8",
      refunded: true,
      amount_refunded: 1500,
      currency: "usd",
      payment_intent: "pi_a8",
    });

    expect(onlyRow()).toMatchObject({
      event: "billing.refunded",
      targetUserId: 42,
      metadata: {
        amountCents: 1500,
        currency: "usd",
        partial: false,
        credits: { ai: 500, github: 0, browserbase: 0 },
        stripeEventId: "evt_aud_refund",
      },
    });
  });

  it("records nothing for a partial refund, which matches no account", async () => {
    withIdempotency("evt_aud_refund_partial");

    await send("evt_aud_refund_partial", "charge.refunded", {
      id: "ch_a9",
      refunded: false,
      payment_intent: "pi_a9",
    });

    expect(mockEmitAuditEvent).not.toHaveBeenCalled();
  });

  it("records a dispute on a credit purchase against the buyer", async () => {
    withIdempotency("evt_aud_dispute");
    mockPaymentIntentRetrieve.mockResolvedValue({
      id: "pi_a10",
      metadata: { userId: "42", aiCreditTierId: "ai_credits_1m" },
    });

    await send("evt_aud_dispute", "charge.dispute.created", {
      id: "dp_a10",
      reason: "fraudulent",
      amount: 1000,
      currency: "usd",
      payment_intent: "pi_a10",
    });

    expect(onlyRow()).toMatchObject({
      event: "billing.dispute_opened",
      targetUserId: 42,
      metadata: {
        reason: "fraudulent",
        amountCents: 1000,
        currency: "usd",
        stripeEventId: "evt_aud_dispute",
      },
    });
  });

  it("records nothing for a replayed event", async () => {
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });

    const res = await send("evt_aud_created", "customer.subscription.created", {
      id: "sub_a1",
      customer: "cus_a1",
      status: "active",
      metadata: { userId: "42", planId: "team" },
    });

    expect(await res.json()).toEqual({ received: true, replay: true });
    expect(mockEmitAuditEvent).not.toHaveBeenCalled();
  });

  it("records a refused signature with the caller's address and nothing from the body", async () => {
    const res = await POST(
      unsignedRequest(
        JSON.stringify({ id: "evt_forged", customer: "x@example.com" }),
        `t=${Math.floor(Date.now() / 1000)},v1=deadbeef`,
      ),
    );

    expect(res.status).toBe(400);
    expect(onlyRow()).toEqual({
      event: "billing.webhook_signature_invalid",
      actorLabel: "stripe",
      ip: "203.0.113.9",
    });
  });

  it("records a failed handler once, and not the change it failed to make", async () => {
    withIdempotency("evt_aud_fail");
    mockQuery.mockRejectedValueOnce(new Error("connection reset"));

    const res = await send("evt_aud_fail", "invoice.payment_failed", {
      id: "in_a11",
      customer: "cus_a11",
      parent: { subscription_details: { subscription: "sub_a11" } },
    });

    expect(res.status).toBe(500);
    expect(onlyRow()).toEqual({
      event: "billing.webhook_failed",
      actorLabel: "stripe",
      targetRef: "evt_aud_fail",
      metadata: {
        eventType: "invoice.payment_failed",
        stripeEventId: "evt_aud_fail",
      },
    });
  });
});

describe("POST /api/webhooks/stripe: referral moves", () => {
  beforeEach(() => {
    mockConvertReferral.mockReset();
    mockReverseReferral.mockReset();
    // The event's own handling reads and writes; none of it is under test.
    mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const invoice = {
    id: "in_ref",
    customer: "cus_ref",
    parent: { subscription_details: { subscription: "sub_ref" } },
    amount_paid: 250,
    currency: "usd",
    lines: { data: [] },
  };

  it("converts the referral after a paid invoice, with the event and the invoice", async () => {
    withIdempotency("evt_ref_paid");
    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_ref_paid",
          type: "invoice.payment_succeeded",
          data: { object: invoice },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockConvertReferral).toHaveBeenCalledTimes(1);
    const [stripe, event, paid] = mockConvertReferral.mock.calls[0];
    expect(stripe).toBe(mockGetStripe.mock.results[0].value);
    expect(event).toMatchObject({ id: "evt_ref_paid" });
    expect(paid).toMatchObject({ id: "in_ref", customer: "cus_ref" });
    expect(mockReverseReferral).not.toHaveBeenCalled();
  });

  it("still answers 200 when the conversion throws, so the receipt is not sent twice", async () => {
    withIdempotency("evt_ref_paid_throw");
    mockConvertReferral.mockRejectedValueOnce(new Error("stripe down"));
    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_ref_paid_throw",
          type: "invoice.payment_succeeded",
          data: { object: invoice },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockConvertReferral).toHaveBeenCalledTimes(1);
  });

  it("reverses on a refund, a partial one included, by the charge id", async () => {
    withIdempotency("evt_ref_refund");
    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_ref_refund",
          type: "charge.refunded",
          data: {
            object: {
              id: "ch_ref",
              refunded: false,
              amount_refunded: 100,
              payment_intent: "pi_ref",
              currency: "usd",
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockReverseReferral).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: "evt_ref_refund" }),
      { chargeId: "ch_ref", invoiceId: null, reason: "refunded" },
    );
  });

  it("matches a refund by the invoice an older API version still sends", async () => {
    withIdempotency("evt_ref_refund_legacy");
    await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_ref_refund_legacy",
          type: "charge.refunded",
          data: {
            object: {
              id: "ch_ref",
              refunded: false,
              invoice: "in_ref",
              currency: "usd",
            },
          },
        }),
      ),
    );
    expect(mockReverseReferral.mock.calls[0][2]).toEqual({
      chargeId: "ch_ref",
      invoiceId: "in_ref",
      reason: "refunded",
    });
  });

  it("reverses on a dispute, by the disputed charge", async () => {
    withIdempotency("evt_ref_dispute");
    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_ref_dispute",
          type: "charge.dispute.created",
          data: {
            object: {
              id: "dp_ref",
              charge: "ch_ref",
              reason: "fraudulent",
              amount: 250,
              currency: "usd",
              payment_intent: null,
            },
          },
        }),
      ),
    );
    expect(res.status).toBe(200);
    expect(mockReverseReferral.mock.calls[0][2]).toEqual({
      chargeId: "ch_ref",
      invoiceId: null,
      reason: "disputed",
    });
  });

  it("fails the delivery when a reversal throws, so Stripe redelivers it", async () => {
    withIdempotency("evt_ref_refund_throw");
    mockReverseReferral.mockRejectedValueOnce(new Error("stripe down"));
    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_ref_refund_throw",
          type: "charge.refunded",
          data: { object: { id: "ch_ref", refunded: false, currency: "usd" } },
        }),
      ),
    );
    expect(res.status).toBe(500);
  });

  it("moves no referral for any other event", async () => {
    withIdempotency("evt_ref_other");
    await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_ref_other",
          type: "charge.dispute.closed",
          data: {
            object: {
              id: "dp_ref",
              status: "lost",
              amount: 1,
              currency: "usd",
            },
          },
        }),
      ),
    );
    expect(mockConvertReferral).not.toHaveBeenCalled();
    expect(mockReverseReferral).not.toHaveBeenCalled();
  });
});

describe("POST /api/webhooks/stripe: the trial lifecycle", () => {
  const trialSub = {
    id: "sub_trial",
    customer: "cus_trial",
    status: "trialing",
    cancel_at_period_end: false,
    trial_end: 1_800_604_800,
    metadata: {
      userId: "7",
      productId: "pro_monthly",
      trialClaimId: "41",
    },
  };

  function deliver(id: string, type: string, object: Record<string, unknown>) {
    withIdempotency(id);
    mockQuery.mockResolvedValue({ rows: [], rowCount: 0 });
    mockCustomerRetrieve.mockResolvedValue({ email: null });
    return POST(signedRequest(JSON.stringify({ id, type, data: { object } })));
  }

  beforeEach(() => {
    mockApplyTrial.mockReset();
    mockApplyTrial.mockResolvedValue(undefined);
  });

  it("hands the created event its own subscription", async () => {
    const res = await deliver(
      "evt_trial_created",
      "customer.subscription.created",
      trialSub,
    );
    expect(res.status).toBe(200);
    expect(mockApplyTrial).toHaveBeenCalledTimes(1);
    const [event, subscription] = mockApplyTrial.mock.calls[0] as [
      { id: string; type: string },
      { id: string; status: string },
    ];
    expect(event).toMatchObject({
      id: "evt_trial_created",
      type: "customer.subscription.created",
    });
    expect(subscription).toMatchObject({ id: "sub_trial", status: "trialing" });
  });

  it("hands the updated event the live subscription, not the snapshot", async () => {
    liveSubscriptions.set("sub_trial", { ...trialSub, status: "active" });
    const res = await deliver(
      "evt_trial_converted",
      "customer.subscription.updated",
      trialSub,
    );
    expect(res.status).toBe(200);
    expect(mockApplyTrial.mock.calls[0][1]).toMatchObject({ status: "active" });
  });

  it("hands over a live subscription that is canceled too", async () => {
    liveSubscriptions.set("sub_trial", { ...trialSub, status: "canceled" });
    await deliver(
      "evt_trial_live_canceled",
      "customer.subscription.updated",
      trialSub,
    );
    expect(mockApplyTrial).toHaveBeenCalledTimes(1);
    expect(mockApplyTrial.mock.calls[0][1]).toMatchObject({
      status: "canceled",
    });
  });

  it("hands the deleted event its subscription", async () => {
    await deliver("evt_trial_deleted", "customer.subscription.deleted", {
      ...trialSub,
      status: "canceled",
    });
    expect(mockApplyTrial).toHaveBeenCalledTimes(1);
    expect(mockApplyTrial.mock.calls[0][0]).toMatchObject({
      type: "customer.subscription.deleted",
    });
  });

  it("records trial_will_end and does nothing else with it", async () => {
    withIdempotency("evt_trial_will_end");
    const res = await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_trial_will_end",
          type: "customer.subscription.trial_will_end",
          data: { object: trialSub },
        }),
      ),
    );
    expect(res.status).toBe(200);
    // The event claim, and nothing after it.
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(String(mockQuery.mock.calls[0][0])).toContain(
      "INSERT INTO processed_stripe_events",
    );
    expect(mockApplyTrial).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockEmitAuditEvent).not.toHaveBeenCalled();
  });

  it("does not run the trial moves for a redelivered event", async () => {
    mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });
    await POST(
      signedRequest(
        JSON.stringify({
          id: "evt_trial_replay",
          type: "customer.subscription.updated",
          data: { object: trialSub },
        }),
      ),
    );
    expect(mockApplyTrial).not.toHaveBeenCalled();
  });

  it("answers 500 and releases the event claim when a trial move fails, so Stripe redelivers", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockApplyTrial.mockRejectedValueOnce(new Error("connection reset"));
    const res = await deliver(
      "evt_trial_fails",
      "customer.subscription.deleted",
      {
        ...trialSub,
        status: "canceled",
      },
    );
    expect(res.status).toBe(500);
    expect(
      mockQuery.mock.calls.some(([sql]) =>
        String(sql).includes("DELETE FROM processed_stripe_events"),
      ),
    ).toBe(true);
    errorSpy.mockRestore();
  });
});
