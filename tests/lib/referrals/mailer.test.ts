import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What runReferralMailPass does with the rows its four selections return:
 * claim each message, send only a claimed one, keep the claim when the mail is
 * held back, release it when the send throws, and write nothing while mail or
 * the program is off. Which rows the SQL picks is proved against a real
 * database in tests/integration/referral-mail-once.test.ts.
 */

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const settings = vi.hoisted(() => ({
  FEATURE_EMAIL_NOTIFICATIONS: true,
  REFERRAL_DISCOUNT_PERCENT: 50,
  REFERRAL_DISCOUNT_WINDOW_DAYS: 90,
  REFERRAL_HOLD_DAYS: 30,
}));
vi.mock("@/lib/config/runtime-config", () => ({
  getSetting: vi.fn(async (key: keyof typeof settings) => settings[key]),
  getSettings: vi.fn(async (keys: (keyof typeof settings)[]) =>
    Object.fromEntries(keys.map((k) => [k, settings[k]])),
  ),
}));

const program = vi.hoisted(() => ({ on: true, ledger: true }));
vi.mock("@/lib/referrals/program", () => ({
  isReferralProgramOn: vi.fn(async () => program.on),
  referralLedgerRuns: vi.fn(async () => program.ledger),
}));

const mail = vi.hoisted(() => ({ configured: true }));
const mockSendEmail = vi.fn();
vi.mock("@/lib/email/email", () => ({
  isEmailConfigured: () => mail.configured,
  sendEmail: (...args: unknown[]) => mockSendEmail(...args),
  referralWelcomeEmail: vi.fn(async (_l: string, input: object) => ({
    template: "referralWelcome",
    subject: "welcome",
    input,
  })),
  referralSignupsEmail: vi.fn(async (_l: string, input: object) => ({
    template: "referralSignups",
    subject: "signups",
    input,
  })),
  referralCreditEarnedEmail: vi.fn(async (_l: string, input: object) => ({
    template: "referralCreditEarned",
    subject: "earned",
    input,
  })),
  referralCreditReversedEmail: vi.fn(async (_l: string, input: object) => ({
    template: "referralCreditReversed",
    subject: "reversed",
    input,
  })),
}));

const coupon = vi.hoisted(() => ({ cents: null as number | null }));
vi.mock("@/lib/billing/referral-coupon", () => ({
  referralDiscountCents: (plan: { priceInCents: number }, percent: number) =>
    coupon.cents ?? Math.round((plan.priceInCents * percent) / 100),
}));

const mockNotify = vi.fn();
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: (...args: unknown[]) => mockNotify(...args),
}));

const mockBell = vi.fn();
vi.mock("@/lib/notifications/user-notifications", () => ({
  createUserNotification: (...args: unknown[]) => mockBell(...args),
}));

vi.mock("@/lib/i18n/recipient-locale", () => ({
  resolveRecipientLocale: vi.fn(async () => "en"),
}));

const {
  runReferralMailPass,
  WELCOME_SQL,
  SIGNUPS_SQL,
  EARNED_SQL,
  REVERSED_SQL,
  REFERRAL_MAIL_BATCH,
} = await import("@/lib/referrals/mailer");

const welcomeRow = {
  user_id: 11,
  email: "referee@example.com",
  created_at: new Date("2026-12-01T10:00:00Z"),
};
const signupsRow = {
  user_id: 21,
  email: "referrer@example.com",
  day: "2026-12-10",
  signups: 3,
};
const earnedRow = {
  referral_id: 5,
  user_id: 21,
  email: "referrer@example.com",
  reward_cents: 250,
  credit_expires_at: new Date("2027-12-01T00:00:00Z"),
  unsubscribed: true,
};
const reversedRow = {
  referral_id: 6,
  user_id: 21,
  email: "referrer@example.com",
  amount_cents: 250,
  reason: "refunded",
};

/**
 * Serve the four selections and keep a real claim ledger, the way the table's
 * primary key does: a claim wins once, and a selection no longer returns what
 * is claimed (the NOT EXISTS in each query).
 */
function serve(data: {
  welcome?: unknown[];
  signups?: unknown[];
  earned?: unknown[];
  reversed?: unknown[];
}) {
  const claims = new Set<string>();
  const claimed = (userId: number, kind: string, key: string) =>
    claims.has(`${userId}|${kind}|${key}`);
  mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
    if (sql.includes("INSERT INTO lifecycle_emails")) {
      const [userId, kind, key] = params as [number, string, string];
      if (claimed(userId, kind, key)) return { rows: [] };
      claims.add(`${userId}|${kind}|${key}`);
      return { rows: [{ user_id: userId }] };
    }
    if (sql.includes("DELETE FROM lifecycle_emails")) {
      const [userId, kind, key] = params as [number, string, string];
      claims.delete(`${userId}|${kind}|${key}`);
      return { rows: [] };
    }
    const pick = (
      rows: {
        user_id: number;
        referral_id?: number | string;
        day?: string;
      }[] = [],
      kind: string,
      key: (r: { referral_id?: number | string; day?: string }) => string,
    ) => ({ rows: rows.filter((r) => !claimed(r.user_id, kind, key(r))) });
    if (sql === WELCOME_SQL) {
      return pick(data.welcome as never, "referral_welcome", () => "once");
    }
    if (sql === SIGNUPS_SQL) {
      return pick(data.signups as never, "referral_signups", (r) => r.day!);
    }
    if (sql === EARNED_SQL) {
      return pick(data.earned as never, "referral_earned", (r) =>
        String(r.referral_id),
      );
    }
    if (sql === REVERSED_SQL) {
      return pick(data.reversed as never, "referral_reversed", (r) =>
        String(r.referral_id),
      );
    }
    throw new Error(`unexpected query: ${sql}`);
  });
  return { claims };
}

const claimWrites = () =>
  mockQuery.mock.calls.filter(([sql]) =>
    String(sql).includes("INSERT INTO lifecycle_emails"),
  );

beforeEach(() => {
  mockQuery.mockReset();
  mockSendEmail.mockReset();
  mockSendEmail.mockResolvedValue(undefined);
  mockNotify.mockReset();
  mockNotify.mockResolvedValue(true);
  mockBell.mockReset();
  mockBell.mockResolvedValue(undefined);
  settings.FEATURE_EMAIL_NOTIFICATIONS = true;
  settings.REFERRAL_DISCOUNT_PERCENT = 50;
  program.on = true;
  program.ledger = true;
  coupon.cents = null;
  mail.configured = true;
});

const all = () => ({
  welcome: [welcomeRow],
  signups: [signupsRow],
  earned: [earnedRow],
  reversed: [reversedRow],
});

describe("runReferralMailPass", () => {
  it("sends each of the four mails once across two passes", async () => {
    serve(all());

    const first = await runReferralMailPass();
    const second = await runReferralMailPass();

    // welcome, earned and reversed go as billing mail; the note as optional mail.
    expect(mockSendEmail).toHaveBeenCalledTimes(3);
    expect(mockNotify).toHaveBeenCalledTimes(1);
    expect(first).toMatchObject({ candidates: 4, sent: 4, held: 0, errors: 0 });
    expect(second).toMatchObject({ candidates: 0, sent: 0 });
    expect(
      mockSendEmail.mock.calls.map(
        ([m]) => (m as { template: string }).template,
      ),
    ).toEqual([
      "referralWelcome",
      "referralCreditEarned",
      "referralCreditReversed",
    ]);
  });

  it("writes the bell notice for earned and reversed only, in the catalog key form", async () => {
    serve(all());

    await runReferralMailPass();

    expect(mockBell).toHaveBeenCalledTimes(2);
    expect(
      mockBell.mock.calls.map(([n]) => (n as { key: string }).key),
    ).toEqual(["referralEarned", "referralReversed"]);
    const earned = mockBell.mock.calls[0][0] as {
      params: { amount: string };
      userId: number;
    };
    expect(earned.userId).toBe(21);
    expect(earned.params.amount).toBe("$2.50");
  });

  it("applies email_referrals to the sign-up note and to nothing else", async () => {
    serve(all());
    mockNotify.mockResolvedValue(false);

    const stats = await runReferralMailPass();

    expect(mockNotify).toHaveBeenCalledTimes(1);
    expect(mockNotify.mock.calls[0][0]).toMatchObject({
      type: "referrals",
      userId: 21,
    });
    expect(stats).toMatchObject({ sent: 3, held: 1 });
    // The held note keeps its claim, so a later pass does not retry it.
    await runReferralMailPass();
    expect(mockNotify).toHaveBeenCalledTimes(1);
  });

  it("hands one day's sign-ups to one mail with their count", async () => {
    serve({ signups: [{ ...signupsRow, signups: 7 }] });

    await runReferralMailPass();

    expect(mockNotify).toHaveBeenCalledTimes(1);
    const content = mockNotify.mock.calls[0][0].emailContent;
    expect(content.input).toMatchObject({ count: 7, holdDays: 30 });
    expect(content.input.day).toEqual(new Date("2026-12-10T00:00:00Z"));
    expect(SIGNUPS_SQL).toMatch(/GROUP BY 1, 2, 3/);
    expect(SIGNUPS_SQL).toContain("r.state <> 'rejected'");
  });

  it("selects a reversal only when the credit had been paid out", () => {
    expect(REVERSED_SQL).toContain("e.from_state = 'paid'");
    expect(REVERSED_SQL).toContain("e.to_state = 'reversed'");
  });

  it("selects the earned mail only for the payout, never the paid-to-paid expiry marker", () => {
    expect(EARNED_SQL).toContain("e.from_state = 'pending_payout'");
    expect(EARNED_SQL).toContain("e.to_state = 'paid'");
  });

  it("selects a welcome only for a verified referee whose sign-up is still unpaid", () => {
    expect(WELCOME_SQL).toContain("r.state = 'signed_up'");
    expect(WELCOME_SQL).toContain("NOT r.on_hold");
    expect(WELCOME_SQL).toContain("email_verified_at IS NOT NULL");
  });

  it("bounds the welcome by the discount window and skips it when the discount is zero", async () => {
    serve({ welcome: [welcomeRow] });
    settings.REFERRAL_DISCOUNT_PERCENT = 0;

    await runReferralMailPass();

    expect(mockQuery.mock.calls.some(([sql]) => sql === WELCOME_SQL)).toBe(
      false,
    );
    expect(mockSendEmail).not.toHaveBeenCalled();

    settings.REFERRAL_DISCOUNT_PERCENT = 50;
    await runReferralMailPass();
    const call = mockQuery.mock.calls.find(([sql]) => sql === WELCOME_SQL);
    expect(call?.[1]).toEqual([REFERRAL_MAIL_BATCH, 90]);
  });

  it("names the discount and its end date for the referee, from the program settings", async () => {
    serve({ welcome: [welcomeRow] });

    await runReferralMailPass();

    const sent = mockSendEmail.mock.calls[0][0] as {
      to: string;
      input: {
        percent: number;
        discountCents: number;
        until: Date;
        currency: string;
      };
    };
    expect(sent.to).toBe("referee@example.com");
    expect(sent.input.percent).toBe(50);
    // 50% of the cheapest paid plan's month.
    expect(sent.input.discountCents).toBe(250);
    expect(sent.input.until).toEqual(new Date("2027-03-01T10:00:00Z"));
  });

  it("quotes the discount checkout charges, not its own rounding", async () => {
    coupon.cents = 123;
    serve({ welcome: [welcomeRow] });

    await runReferralMailPass();

    const sent = mockSendEmail.mock.calls[0][0] as {
      input: { discountCents: number };
    };
    expect(sent.input.discountCents).toBe(123);
  });

  it("gives the expiry date only to a referrer with no subscription", async () => {
    serve({
      earned: [
        earnedRow,
        { ...earnedRow, referral_id: 9, user_id: 22, unsubscribed: false },
      ],
    });

    await runReferralMailPass();

    const inputs = mockSendEmail.mock.calls.map(
      ([m]) => (m as { input: { expiresAt: Date | null } }).input.expiresAt,
    );
    expect(inputs).toEqual([new Date("2027-12-01T00:00:00Z"), null]);
  });

  it("reads a disputed reversal as disputed and any other as refunded", async () => {
    serve({
      reversed: [
        { ...reversedRow, reason: "payment_disputed" },
        { ...reversedRow, referral_id: 7, reason: "refunded" },
        { ...reversedRow, referral_id: 8, reason: null },
      ],
    });

    await runReferralMailPass();

    expect(
      mockSendEmail.mock.calls.map(
        ([m]) => (m as { input: { reason: string } }).input.reason,
      ),
    ).toEqual(["disputed", "refunded", "refunded"]);
  });

  it("tells the referrer staff reversed it, not that the payment was refunded", async () => {
    serve({
      reversed: [{ ...reversedRow, referral_id: 7, reason: "staff_reversed" }],
    });

    await runReferralMailPass();

    expect(
      (mockSendEmail.mock.calls[0][0] as { input: { reason: string } }).input
        .reason,
    ).toBe("staff");
    expect(mockBell.mock.calls[0][0]).toMatchObject({
      params: { reason: "staff" },
    });
    expect(JSON.stringify(mockBell.mock.calls[0][0])).toContain(
      "after our team reviewed the referral",
    );
  });

  it("writes no claim and sends nothing while mail is not configured", async () => {
    mail.configured = false;
    serve(all());

    const stats = await runReferralMailPass();

    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockSendEmail).not.toHaveBeenCalled();
    expect(mockNotify).not.toHaveBeenCalled();
    expect(stats.sent).toBe(0);
  });

  it("writes nothing while billing is off", async () => {
    program.on = false;
    program.ledger = false;
    serve(all());

    await runReferralMailPass();

    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("with only the program switched off, still sends the earned and reversed mail but not the welcome or the sign-up note", async () => {
    program.on = false;
    serve(all());

    await runReferralMailPass();

    const kinds = claimWrites().map(([, params]) => (params as string[])[1]);
    expect(kinds).toEqual(["referral_earned", "referral_reversed"]);
  });

  it("holds the optional note back, unclaimed, while the deployment turned optional mail off", async () => {
    settings.FEATURE_EMAIL_NOTIFICATIONS = false;
    const { claims } = serve(all());

    await runReferralMailPass();

    expect(mockNotify).not.toHaveBeenCalled();
    expect(claims.has("21|referral_signups|2026-12-10")).toBe(false);
    // Billing mail is not optional mail.
    expect(mockSendEmail).toHaveBeenCalledTimes(3);
  });

  it("releases the claim when the send throws, so the next pass retries it", async () => {
    serve({ welcome: [welcomeRow] });
    mockSendEmail.mockRejectedValueOnce(new Error("relay down"));

    const first = await runReferralMailPass();
    const second = await runReferralMailPass();

    expect(first).toMatchObject({ sent: 0, errors: 1 });
    expect(second).toMatchObject({ sent: 1, errors: 0 });
    expect(mockSendEmail).toHaveBeenCalledTimes(2);
  });

  it("keeps the claim when only the bell notice fails, so the mail is not sent twice", async () => {
    serve({ earned: [earnedRow] });
    mockBell.mockRejectedValueOnce(new Error("insert failed"));

    const first = await runReferralMailPass();
    await runReferralMailPass();

    expect(first).toMatchObject({ sent: 1, errors: 0 });
    expect(mockSendEmail).toHaveBeenCalledTimes(1);
  });

  it("sends nothing when another pass already holds the claim", async () => {
    // Both passes selected the row before either claimed it.
    const { claims } = serve(all());
    claims.add("11|referral_welcome|once");
    mockQuery.mockImplementationOnce(async () => ({ rows: [welcomeRow] }));

    await runReferralMailPass();

    expect(
      mockSendEmail.mock.calls.filter(
        ([m]) => (m as { template: string }).template === "referralWelcome",
      ),
    ).toHaveLength(0);
  });

  it("asks for at most one batch of each kind", async () => {
    serve({});

    await runReferralMailPass();

    const limits = mockQuery.mock.calls
      .filter(([sql]) =>
        [WELCOME_SQL, SIGNUPS_SQL, EARNED_SQL, REVERSED_SQL].includes(sql),
      )
      .map(([, params]) => (params as number[])[0]);
    expect(limits).toEqual([
      REFERRAL_MAIL_BATCH,
      REFERRAL_MAIL_BATCH,
      REFERRAL_MAIL_BATCH,
      REFERRAL_MAIL_BATCH,
    ]);
    expect(claimWrites()).toHaveLength(0);
  });
});
