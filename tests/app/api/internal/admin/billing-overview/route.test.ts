/**
 * Route tests for /api/internal/admin/billing-overview: who may read the
 * Revenue page, that one unreadable ledger section degrades only itself, and
 * the "Compare with Stripe" action's gates (permission, Stripe configured,
 * six an hour per admin).
 *
 * pool.query is faked and routed by SQL text, so these prove the routing and
 * the arithmetic, not the SQL: that is tests/integration/revenue-read-model
 * .test.ts, against a real database.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({
  getSession: () => mockGetSession(),
}));

const mockGetSetting = vi.fn();
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: (...args: unknown[]) => mockGetSetting(...args),
}));

// The AI usage section has its own suite; here it is an input, so a failure
// in it can be shown to leave the revenue numbers alone.
const mockAiReport = vi.fn();
vi.mock("@/lib/admin/ai-usage-report", () => ({
  getAiUsageReport: (...args: unknown[]) => mockAiReport(...args),
}));

// A fixed-window counter that honours the limit the route asks for.
let rateLimitCalls = 0;
const mockCheckRateLimit = vi.fn(async (config: { maxAttempts: number }) => {
  rateLimitCalls += 1;
  return {
    allowed: rateLimitCalls <= config.maxAttempts,
    remaining: Math.max(0, config.maxAttempts - rateLimitCalls),
    retryAfterSeconds: 1200,
  };
});
vi.mock("@/lib/rate-limiting/rate-limit", () => ({
  checkRateLimit: (config: { maxAttempts: number }) =>
    mockCheckRateLimit(config),
}));

const mockGetStripe = vi.fn();
vi.mock("@/lib/billing/stripe", () => ({
  getStripe: () => mockGetStripe(),
}));

const mockReconcile = vi.fn();
vi.mock("@/lib/admin/revenue/reconcile", () => ({
  reconcileWithStripe: (...args: unknown[]) => mockReconcile(...args),
}));

const { GET, POST } =
  await import("@/app/api/internal/admin/billing-overview/route");

function signInAs(role: string, userId = 7) {
  mockGetSession.mockResolvedValue({ userId });
  // totp_enabled: true so the staff 2FA enforcement check passes; that gate
  // has its own suite in lib/auth/authorization.
  mockQuery.mockImplementationOnce(() =>
    Promise.resolve({ rows: [{ id: userId, role, totp_enabled: true }] }),
  );
}

type Rows = { rows: Record<string, unknown>[] };

/** Route the read model's queries by a distinguishing SQL fragment. */
function respond(overrides: Record<string, Rows | Error> = {}) {
  const tables: Array<[string, string]> = [
    [
      "mrrRows",
      "SELECT plan, subscription_status, billing_interval, subscription_amount_cents",
    ],
    ["webhooks", "processed_stripe_events"],
    ["dunning", "subscription_status = 'past_due'"],
    ["cancelled", "'subscription_canceled'"],
    ["disputes", "'dispute_opened'"],
    ["unmatched", "'unmatched_payment'"],
    ["anomalies", "subscription_on_free_plan"],
    ["renewals", "current_period_end <="],
    [
      "payments",
      "billing_events e\n       LEFT JOIN users u ON u.id = e.user_id\n      WHERE e.kind = ANY",
    ],
    ["trend", "snapshot_date::text"],
  ];
  mockQuery.mockImplementation((sql: string) => {
    for (const [key, fragment] of tables) {
      if (sql.includes(fragment) && key in overrides) {
        const value = overrides[key];
        return value instanceof Error
          ? Promise.reject(value)
          : Promise.resolve(value);
      }
    }
    if (sql.includes("processed_stripe_events")) {
      return Promise.resolve({ rows: [{ any: true }] });
    }
    return Promise.resolve({ rows: [] });
  });
}

const subscriber = (
  plan: string,
  status: string,
  interval = "month",
  amount: number | null = null,
) => ({
  plan,
  subscription_status: status,
  billing_interval: interval,
  subscription_amount_cents: amount,
});

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockGetSetting.mockReset().mockResolvedValue(true);
  mockAiReport.mockReset().mockResolvedValue(null);
  mockGetStripe.mockReset().mockReturnValue({});
  mockReconcile.mockReset().mockResolvedValue({ drift: [], driftTotal: 0 });
  mockCheckRateLimit.mockClear();
  rateLimitCalls = 0;
});

describe("GET /api/internal/admin/billing-overview", () => {
  it("requires a session", async () => {
    mockGetSession.mockResolvedValue(null);
    expect((await GET()).status).toBe(403);
  });

  it.each(["support", "moderator", "ops"])(
    "refuses %s, which cannot see site-wide billing",
    async (role) => {
      signInAs(role);
      respond();
      expect((await GET()).status).toBe(403);
    },
  );

  it.each(["billing", "admin"])("serves the read model to %s", async (role) => {
    signInAs(role);
    respond({
      mrrRows: {
        rows: [
          subscriber("core_supporter", "active"),
          subscriber("core_supporter", "active", "year"),
          subscriber("pro_supporter", "past_due"),
          subscriber("pro_supporter", "canceling", "year"),
          subscriber("elite_supporter", "trialing"),
          subscriber("core_supporter", "active", "month", 400),
        ],
      },
    });

    const res = await GET();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.mrr).toMatchObject({
      cents: 500 + 400 + 1000 + 800 + 400,
      atRiskCents: 1000,
      leavingCents: 800,
      subscribers: 5,
      pastDue: 1,
      canceling: 1,
      trialing: 1,
      estimatedRows: 4,
      movement30d: null,
    });
    expect(json.billingEnabled).toBe(true);
    expect(json.hasWebhookHistory).toBe(true);
    expect(json.currency).toBe("usd");
    expect(json.unavailable).toEqual([]);
    expect(json.dunning).toEqual({
      policyAttempts: 2,
      accounts: [],
      cancelledForNonPayment30d: [],
    });
    expect(json.planMix.map((p: { planId: string }) => p.planId)).toEqual([
      "free",
      "core_supporter",
      "pro_supporter",
      "elite_supporter",
    ]);
    expect(json.planMix[1]).toMatchObject({
      stripeSubscribers: 3,
      mrrCents: 1300,
    });
    // The keys the old page read are gone with it.
    expect(json).not.toHaveProperty("totals");
    expect(json).not.toHaveProperty("failedPayments");
  });

  it("puts an account past the two-strike limit at the top of the attention list", async () => {
    signInAs("admin");
    const dunningRow = (userId: number, attempts: number) => ({
      user_id: userId,
      email: `u${userId}@example.test`,
      name: null,
      plan: "pro_supporter",
      stripe_customer_id: `cus_${userId}`,
      stripe_invoice_id: `in_${userId}`,
      attempt_count: attempts,
      next_attempt_at: null,
      amount_cents: 1000,
      currency: "usd",
      first_failed_at: new Date("2026-10-27T10:00:00Z"),
      last_failed_at: new Date("2026-10-27T10:00:00Z"),
    });
    respond({
      dunning: { rows: [dunningRow(6, 1), dunningRow(17, 2)] },
      anomalies: {
        rows: [
          {
            id: 13,
            email: "u13@example.test",
            plan: "free",
            subscription_status: "active",
            kind: "subscription_on_free_plan",
          },
        ],
      },
    });

    const json = await (await GET()).json();

    expect(json.attention.map((a: { kind: string }) => a.kind)).toEqual([
      "past_due_beyond_policy",
      "past_due",
      "anomaly",
    ]);
    expect(json.attention[0].account).toMatchObject({
      userId: 17,
      pastLimit: true,
    });
    expect(json.attention[1].account).toMatchObject({
      userId: 6,
      cancelsOnNextFailure: true,
    });
  });

  it("degrades one unreadable ledger section instead of failing the page", async () => {
    signInAs("admin");
    respond({
      mrrRows: { rows: [subscriber("pro_supporter", "active")] },
      disputes: new Error('relation "billing_events" does not exist'),
      payments: new Error("statement timeout"),
    });

    const res = await GET();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.mrr.cents).toBe(1000);
    expect(json.unavailable).toEqual(["disputes", "payments"]);
    expect(json.payments).toBeNull();
    expect(json.renewals).toEqual([]);
  });

  it("does not claim no webhook ever arrived when it could not check", async () => {
    signInAs("admin");
    respond({ webhooks: new Error("relation does not exist") });
    const json = await (await GET()).json();
    expect(json.hasWebhookHistory).toBe(true);
  });

  it("carries the AI usage report, and still serves revenue when it fails", async () => {
    signInAs("admin");
    respond();
    mockAiReport.mockRejectedValue(new Error("ai_usage missing"));

    const res = await GET();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.aiUsage).toBeNull();
    expect(json.mrr.cents).toBe(0);
  });

  it("answers 500 when the subscriptions themselves cannot be read", async () => {
    signInAs("admin");
    respond({ mrrRows: new Error("connection refused") });
    expect((await GET()).status).toBe(500);
  });
});

function reconcileRequest(body: unknown = { action: "reconcile" }) {
  return new NextRequest(
    "http://localhost/api/internal/admin/billing-overview",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}

describe("POST /api/internal/admin/billing-overview (compare with Stripe)", () => {
  it.each(["support", "moderator", "ops"])("refuses %s", async (role) => {
    signInAs(role);
    expect((await POST(reconcileRequest())).status).toBe(403);
    expect(mockReconcile).not.toHaveBeenCalled();
  });

  it("refuses an unknown action", async () => {
    signInAs("admin");
    expect((await POST(reconcileRequest({ action: "apply" }))).status).toBe(
      400,
    );
    expect(mockReconcile).not.toHaveBeenCalled();
  });

  it("answers 503 when this deployment has no Stripe key", async () => {
    signInAs("billing");
    mockGetStripe.mockReturnValue(null);
    expect((await POST(reconcileRequest())).status).toBe(503);
    expect(mockReconcile).not.toHaveBeenCalled();
  });

  it("allows six runs an hour per admin and refuses the seventh", async () => {
    for (let i = 0; i < 6; i++) {
      signInAs("billing");
      expect((await POST(reconcileRequest())).status).toBe(200);
    }
    signInAs("billing");
    const res = await POST(reconcileRequest());

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("1200");
    expect(mockReconcile).toHaveBeenCalledTimes(6);
    expect(mockCheckRateLimit).toHaveBeenLastCalledWith({
      key: "admin-billing-reconcile:7",
      maxAttempts: 6,
      windowSeconds: 3600,
    });
  });

  it("answers 502 when Stripe cannot be read", async () => {
    signInAs("admin");
    mockReconcile.mockRejectedValue(new Error("timeout"));
    expect((await POST(reconcileRequest())).status).toBe(502);
  });
});
