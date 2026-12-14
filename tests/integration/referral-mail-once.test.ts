import { it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";
import { randomBytes } from "node:crypto";
import pool from "@/lib/database/db";
import { runReferralMailPass } from "@/lib/referrals/mailer";
import {
  describeIntegration,
  createUser,
  setSettings,
  clearSettings,
  unique,
} from "./_db";

const sent = vi.hoisted(
  () => [] as { to: string; template: string; subject: string }[],
);
const noted = vi.hoisted(() => [] as { userId: number; type: string }[]);

vi.mock("@/lib/email/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email/email")>()),
  isEmailConfigured: () => true,
  sendEmail: vi.fn(
    async (m: { to: string; template?: string; subject: string }) => {
      sent.push({ to: m.to, template: m.template ?? "", subject: m.subject });
    },
  ),
}));
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: vi.fn(
    async (a: { userId: number; emailContent: { template?: string } }) => {
      noted.push({ userId: a.userId, type: a.emailContent.template ?? "" });
      return true;
    },
  ),
}));
// The program's own switches belong to referral-ledger-core; this suite is
// about what the mail pass does once the program is on. The REFERRAL_*
// settings keep their shipped defaults.
vi.mock("@/lib/referrals/program", () => ({
  isReferralProgramOn: async () => true,
  referralLedgerRuns: async () => true,
}));
// The mailer reads the discount through referral-coupon, which imports
// server-only; Next resolves that to an empty module, plain Node does not.
vi.mock("server-only", () => ({}));

/**
 * The referral mail pass against a real PostgreSQL and the real boot schema:
 * its four selections, the claim in lifecycle_emails (whose kind CHECK has to
 * accept the four referral kinds), and two passes running at once.
 */

const created: number[] = [];
const codes: string[] = [];

async function verifiedUser(): Promise<{ id: number; email: string }> {
  const user = await createUser();
  await pool.query("UPDATE users SET email_verified_at = NOW() WHERE id = $1", [
    user.id,
  ]);
  created.push(user.id);
  return user;
}

interface SeedReferral {
  referrer: number;
  referee: number;
  state: string;
  rewardCents?: number;
}

async function seedReferral(r: SeedReferral): Promise<number> {
  const code = unique("rm").slice(0, 16);
  codes.push(code);
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO referrals
       (referrer_user_id, referee_user_id, referee_email_hash, code, state, source, reward_cents)
     VALUES ($1, $2, $3, $4, $5, 'link', $6)
     RETURNING id`,
    [
      r.referrer,
      r.referee,
      randomBytes(32).toString("hex"),
      code,
      r.state,
      r.rewardCents ?? null,
    ],
  );
  return Number(rows[0].id);
}

async function seedEvent(
  referralId: number,
  from: string | null,
  to: string,
  hoursAgo = 1,
  extra: { amountCents?: number; reason?: string } = {},
): Promise<void> {
  await pool.query(
    `INSERT INTO referral_events
       (referral_id, from_state, to_state, actor_kind, reason, amount_cents, created_at)
     VALUES ($1, $2, $3, 'system', $4, $5, NOW() - make_interval(hours => $6))`,
    [
      referralId,
      from,
      to,
      extra.reason ?? null,
      extra.amountCents ?? null,
      hoursAgo,
    ],
  );
}

const claimsOf = async (userId: number): Promise<string[]> =>
  (
    await pool.query<{ kind: string; subject_key: string }>(
      `SELECT kind, subject_key FROM lifecycle_emails
        WHERE user_id = $1 AND kind LIKE 'referral\\_%' ORDER BY kind, subject_key`,
      [userId],
    )
  ).rows.map((r) => `${r.kind}|${r.subject_key}`);

const mailTo = (email: string) => sent.filter((s) => s.to === email);

describeIntegration("referral mail, against the real schema", () => {
  beforeAll(async () => {
    await setSettings({ FEATURE_EMAIL_NOTIFICATIONS: true });
  });
  afterAll(async () => {
    await pool.query("DELETE FROM referrals WHERE code = ANY($1)", [codes]);
    await pool.query("DELETE FROM users WHERE id = ANY($1)", [created]);
    await clearSettings();
  });
  beforeEach(() => {
    sent.length = 0;
    noted.length = 0;
  });

  it("sends each of the four mails once when two passes run at the same time", async () => {
    const referrer = await verifiedUser();
    const referee = await verifiedUser();
    const welcomed = await seedReferral({
      referrer: referrer.id,
      referee: referee.id,
      state: "signed_up",
    });
    // 30 hours ago is before today's UTC midnight whatever the hour, so the
    // day has ended and its sign-ups are counted.
    await seedEvent(welcomed, null, "signed_up", 30);
    const secondReferee = await verifiedUser();
    const second = await seedReferral({
      referrer: referrer.id,
      referee: secondReferee.id,
      state: "signed_up",
    });
    await seedEvent(second, null, "signed_up", 30);
    const earnedReferee = await verifiedUser();
    const earned = await seedReferral({
      referrer: referrer.id,
      referee: earnedReferee.id,
      state: "paid",
      rewardCents: 250,
    });
    await seedEvent(earned, "pending_payout", "paid", 2, { amountCents: 250 });
    const reversedReferee = await verifiedUser();
    const reversed = await seedReferral({
      referrer: referrer.id,
      referee: reversedReferee.id,
      state: "reversed",
      rewardCents: 250,
    });
    await seedEvent(reversed, "paid", "reversed", 1, {
      amountCents: 250,
      reason: "refunded",
    });

    await Promise.all([runReferralMailPass(), runReferralMailPass()]);
    await runReferralMailPass();

    expect(
      mailTo(referee.email).map((m) => m.template),
      "welcome",
    ).toEqual(["referralWelcome"]);
    expect(
      mailTo(referrer.email)
        .map((m) => m.template)
        .sort(),
    ).toEqual(["referralCreditEarned", "referralCreditReversed"]);
    // One note for the day, counting both sign-ups, through the preference path.
    expect(noted.filter((n) => n.userId === referrer.id)).toEqual([
      { userId: referrer.id, type: "referralSignups" },
    ]);
    const claims = await claimsOf(referrer.id);
    expect(
      claims.filter((c) => c.startsWith("referral_signups|")),
    ).toHaveLength(1);
    expect(claims).toContain(`referral_earned|${earned}`);
    expect(claims).toContain(`referral_reversed|${reversed}`);
    expect(await claimsOf(referee.id)).toEqual(["referral_welcome|once"]);

    const bell = await pool.query(
      `SELECT message_key FROM user_notifications
        WHERE user_id = $1 AND type = 'referral_credit' ORDER BY message_key`,
      [referrer.id],
    );
    expect(bell.rows.map((r) => r.message_key)).toEqual([
      "referralEarned",
      "referralReversed",
    ]);
  });

  it("says nothing about a credit that was reversed before it was paid out", async () => {
    const referrer = await verifiedUser();
    const referee = await verifiedUser();
    const id = await seedReferral({
      referrer: referrer.id,
      referee: referee.id,
      state: "reversed",
      rewardCents: 250,
    });
    await seedEvent(id, "pending_payout", "reversed", 1, {
      amountCents: 250,
      reason: "refunded",
    });

    await runReferralMailPass();

    expect(mailTo(referrer.email)).toHaveLength(0);
    expect(await claimsOf(referrer.id)).toEqual([]);
  });

  it("does not welcome a rejected, held or paid sign-up", async () => {
    const referrer = await verifiedUser();
    const rejected = await verifiedUser();
    const paid = await verifiedUser();
    const held = await verifiedUser();
    const h = await seedReferral({
      referrer: referrer.id,
      referee: held.id,
      state: "signed_up",
    });
    await pool.query("UPDATE referrals SET on_hold = true WHERE id = $1", [h]);
    const a = await seedReferral({
      referrer: referrer.id,
      referee: rejected.id,
      state: "rejected",
    });
    await seedEvent(a, null, "signed_up", 30);
    const b = await seedReferral({
      referrer: referrer.id,
      referee: paid.id,
      state: "converted",
    });
    await seedEvent(b, null, "signed_up", 30);

    await runReferralMailPass();

    expect(mailTo(rejected.email)).toHaveLength(0);
    expect(mailTo(paid.email)).toHaveLength(0);
    expect(mailTo(held.email)).toHaveLength(0);
    // Only the converted one counts toward the note: the rejected row does not.
    const day = (await claimsOf(referrer.id)).filter((c) =>
      c.startsWith("referral_signups|"),
    );
    expect(day).toHaveLength(1);
    expect(noted.filter((n) => n.userId === referrer.id)).toHaveLength(1);
  });

  it("does not mail a day that is not over yet", async () => {
    const referrer = await verifiedUser();
    const referee = await verifiedUser();
    const id = await seedReferral({
      referrer: referrer.id,
      referee: referee.id,
      state: "signed_up",
    });
    // One second into today's UTC day, which has not ended whatever the hour.
    await pool.query(
      `INSERT INTO referral_events (referral_id, from_state, to_state, actor_kind, created_at)
       VALUES ($1, NULL, 'signed_up', 'system', date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' + INTERVAL '1 second')`,
      [id],
    );

    await runReferralMailPass();

    expect(noted.filter((n) => n.userId === referrer.id)).toHaveLength(0);
  });
});
