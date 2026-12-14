import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

/**
 * What runTrialReminderPass does with the trials its selection returns: ask
 * Stripe whether the trial still runs to its end, claim the reminder, send the
 * mail and the bell notice once, mark the claim reminded, and release the
 * claim when the mail fails so the next pass retries. Which rows DUE_SQL picks
 * is SQL, proved in tests/integration/trial-webhook-idempotency.test.ts.
 */

const ledger = new Set<string>();
const reminded: unknown[] = [];
let due: Array<Record<string, unknown>> = [];
const mockQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
  if (sql.includes("FROM trial_claims c")) return { rows: due };
  const key = params.join("|");
  if (sql.startsWith("INSERT INTO lifecycle_emails")) {
    if (ledger.has(key)) return { rows: [] };
    ledger.add(key);
    return { rows: [{ user_id: params[0] }] };
  }
  if (sql.startsWith("DELETE FROM lifecycle_emails")) {
    ledger.delete(`${params[0]}|trial_ending|${params[1]}`);
    return { rows: [] };
  }
  if (sql.startsWith("UPDATE trial_claims")) {
    reminded.push(params[0]);
    return { rows: [] };
  }
  throw new Error(`unexpected query: ${sql}`);
});
vi.mock("@/lib/database/db", () => ({
  default: {
    query: (sql: string, params: unknown[]) => mockQuery(sql, params),
  },
}));

const billing = vi.hoisted(() => ({ compiled: true, runtime: true }));
vi.mock("@/lib/config/constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/config/constants")>()),
  get BILLING_ENABLED() {
    return billing.compiled;
  },
}));
vi.mock("@/lib/config/runtime-config", () => ({
  getSettings: vi.fn(async () => ({
    BILLING_ENABLED: billing.runtime,
    TRIAL_REMINDER_HOURS: 48,
  })),
}));

// stripe-catalog carries Next's server-only marker.
vi.mock("server-only", () => ({}));

const mockSendEmail = vi.fn();
const mockTemplate = vi.fn(async (_locale: string, input: object) => ({
  template: "trialEnding",
  subject: "ends soon",
  input,
}));
vi.mock("@/lib/email/email", () => ({
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
  trialEndingEmail: (locale: string, input: object) =>
    mockTemplate(locale, input),
}));

const mockBell = vi.fn();
vi.mock("@/lib/notifications/user-notifications", () => ({
  createUserNotification: (...args: unknown[]) => mockBell(...args),
}));
vi.mock("@/lib/i18n/recipient-locale", () => ({
  resolveRecipientLocale: vi.fn(async () => "de"),
}));
const mockAudit = vi.fn();
vi.mock("@/lib/audit/record", () => ({
  emitAuditEvent: (...args: unknown[]) => mockAudit(...args),
}));
vi.mock("@/lib/logging/log", () => ({ logError: vi.fn() }));

const { runTrialReminderPass, DUE_SQL } =
  await import("@/lib/billing/trial-reminders");

const TRIAL_START = 1_800_000_000;
const TRIAL_END = TRIAL_START + 7 * 86_400;

let live: Partial<Stripe.Subscription> | Error;
const retrieve = vi.fn(async (_id: string, _opts?: unknown) => {
  if (live instanceof Error) throw live;
  return live;
});
const createPreview = vi.fn(async (_p: unknown) => ({
  amount_due: 500,
  currency: "usd",
  total_discount_amounts: [{ amount: 500, discount: "di_1" }],
}));
const stripe = {
  subscriptions: { retrieve },
  invoices: { createPreview },
  products: { retrieve: vi.fn() },
} as unknown as Stripe;

beforeEach(() => {
  ledger.clear();
  reminded.length = 0;
  billing.compiled = true;
  billing.runtime = true;
  due = [
    {
      id: "41",
      user_id: 7,
      plan: "pro_supporter",
      stripe_subscription_id: "sub_trial",
      email: "member@example.com",
    },
  ];
  live = {
    id: "sub_trial",
    status: "trialing",
    cancel_at_period_end: false,
    trial_start: TRIAL_START,
    trial_end: TRIAL_END,
    default_payment_method: {
      card: { last4: "4242" },
    } as Stripe.PaymentMethod,
    items: {
      data: [
        {
          price: {
            metadata: { planId: "pro_supporter" },
            recurring: { interval: "month" },
          },
        },
      ],
    } as unknown as Stripe.Subscription["items"],
  };
  mockQuery.mockClear();
  mockSendEmail.mockReset();
  mockTemplate.mockClear();
  mockBell.mockReset();
  mockAudit.mockReset();
  retrieve.mockClear();
});

describe("runTrialReminderPass", () => {
  it("selects trialing claims inside the window that no reminder was claimed for", async () => {
    await runTrialReminderPass(stripe);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toBe(DUE_SQL);
    expect(params).toEqual([48, 50]);
    expect(DUE_SQL).toContain("c.state = 'trialing'");
    expect(DUE_SQL).toContain("make_interval(hours => $1)");
    expect(DUE_SQL).toContain("le.kind = 'trial_ending'");
  });

  it("sends the mail and the notice once across two passes", async () => {
    const first = await runTrialReminderPass(stripe);
    const second = await runTrialReminderPass(stripe);
    expect(first).toMatchObject({ candidates: 1, sent: 1, errors: 0 });
    expect(second).toMatchObject({ candidates: 1, sent: 0, errors: 0 });
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    expect(mockBell).toHaveBeenCalledTimes(1);
    expect(reminded).toEqual(["41"]);
    expect(mockAudit).toHaveBeenCalledTimes(1);
    expect(mockAudit.mock.calls[0][0]).toMatchObject({
      event: "billing.trial_reminded",
      targetUserId: 7,
      metadata: { claimId: 41, plan: "pro_supporter" },
    });
    expect([...ledger]).toEqual(["7|trial_ending|sub_trial"]);
  });

  it("builds the mail from Stripe: the first invoice, its discount, the card and the trial length", async () => {
    await runTrialReminderPass(stripe);
    expect(retrieve).toHaveBeenCalledWith("sub_trial", {
      expand: ["default_payment_method", "items.data.price.product"],
    });
    expect(createPreview).toHaveBeenCalledWith({ subscription: "sub_trial" });
    expect(mockTemplate).toHaveBeenCalledWith("de", {
      planName: "Pro",
      days: 7,
      trialEnd: new Date(TRIAL_END * 1000),
      amountCents: 500,
      currency: "usd",
      interval: "month",
      cardLast4: "4242",
      discountCents: 500,
    });
    expect(mockSendEmail.mock.calls[0][0]).toMatchObject({
      to: "member@example.com",
      template: "trialEnding",
    });
    // Transactional: never handed an unsubscribe token.
    expect(mockSendEmail.mock.calls[0][0]).not.toHaveProperty(
      "unsubscribeToken",
    );
  });

  it("adds a notice that opens the cancel confirm, in words the bell can translate", async () => {
    await runTrialReminderPass(stripe);
    expect(mockBell.mock.calls[0][0]).toMatchObject({
      userId: 7,
      type: "trial_ending",
      key: "trialEnding",
      actionUrl: "/profile?tab=billing&cancel=1",
      relatedType: "trial",
      relatedId: 41,
      title: "Your Pro trial ends soon",
      params: { plan: "Pro" },
    });
    const { params, message } = mockBell.mock.calls[0][0];
    expect(params.amount).toMatch(/5,00/);
    expect(message).toContain("$5.00");
  });

  it("never reminds a trial that was canceled, has converted or is gone", async () => {
    for (const state of [
      { cancel_at_period_end: true },
      { status: "active" as const },
      { status: "canceled" as const },
    ]) {
      live = { ...(live as object), ...state };
      const stats = await runTrialReminderPass(stripe);
      expect(stats).toMatchObject({ skipped: 1, sent: 0 });
    }
    live = Object.assign(new Error("No such subscription"), {
      code: "resource_missing",
      statusCode: 404,
    });
    expect(await runTrialReminderPass(stripe)).toMatchObject({ skipped: 1 });
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(ledger.size).toBe(0);
  });

  it("releases the claim when the mail fails, so the next pass sends it", async () => {
    mockSendEmail.mockRejectedValueOnce(new Error("relay down"));
    expect(await runTrialReminderPass(stripe)).toMatchObject({
      errors: 1,
      sent: 0,
    });
    expect(ledger.size).toBe(0);
    expect(mockBell).not.toHaveBeenCalled();
    expect(reminded).toEqual([]);

    expect(await runTrialReminderPass(stripe)).toMatchObject({ sent: 1 });
    expect(mockSendEmail).toHaveBeenCalledTimes(2);
  });

  it("keeps the claim when the mail went out but the notice failed", async () => {
    mockBell.mockRejectedValueOnce(new Error("insert failed"));
    expect(await runTrialReminderPass(stripe)).toMatchObject({ sent: 1 });
    expect(ledger.size).toBe(1);
    expect(reminded).toEqual(["41"]);
  });

  it("does nothing while billing is off, compiled or at runtime, or Stripe is not set up", async () => {
    billing.runtime = false;
    await runTrialReminderPass(stripe);
    billing.runtime = true;
    billing.compiled = false;
    await runTrialReminderPass(stripe);
    billing.compiled = true;
    await runTrialReminderPass(null);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
