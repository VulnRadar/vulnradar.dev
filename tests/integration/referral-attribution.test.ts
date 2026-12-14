import { afterAll, beforeAll, expect, it } from "vitest";
import pool from "@/lib/database/db";
import { attachReferral, countLinkOpen } from "@/lib/referrals/attribution";
import { generateReferralCode } from "@/lib/referrals/code";
import {
  clearSettings,
  createUser,
  describeIntegration,
  setSettings,
  unique,
  type TestUser,
} from "./_db";

/**
 * What attribution leaves in the real referral tables (lib/referrals). The
 * unit tier fakes the pool, so it cannot tell whether the UNIQUE on the
 * referee's email hash holds, whether the CTE writes the row and its event
 * together, or whether the counter's upsert loses increments under load.
 */
describeIntegration("referral attribution against the real schema", () => {
  let referrer: TestUser;
  let code: string;

  beforeAll(async () => {
    await setSettings({ BILLING_ENABLED: true, REFERRALS_ENABLED: true });
    referrer = await createUser();
    await pool.query(
      "UPDATE users SET email_verified_at = now() WHERE id = $1",
      [referrer.id],
    );
    code = generateReferralCode();
    await pool.query(
      "INSERT INTO referral_codes (user_id, code, terms_version) VALUES ($1, $2, 'test')",
      [referrer.id, code],
    );
  });

  afterAll(async () => {
    await pool.query("DELETE FROM referrals WHERE code = $1", [code]);
    await pool.query("DELETE FROM referral_click_days WHERE code = $1", [code]);
    await clearSettings();
  });

  const rowsFor = async (userIds: number[]) =>
    (
      await pool.query<{
        id: string;
        state: string;
        reject_reason: string | null;
        referee_user_id: number;
      }>(
        `SELECT id, state, reject_reason, referee_user_id FROM referrals
          WHERE referee_user_id = ANY($1::int[])`,
        [userIds],
      )
    ).rows;

  it("writes one row for two sign-ups with the same normalised email", async () => {
    const first = await createUser();
    const second = await createUser();
    const mailbox = unique("dup").replace(/[^a-z0-9]/gi, "");

    await attachReferral({
      userId: first.id,
      email: `${mailbox}+one@gmail.com`,
      code,
      ip: "198.51.100.7",
      source: "link",
    });
    await attachReferral({
      userId: second.id,
      email: `${mailbox.slice(0, 2)}.${mailbox.slice(2)}@googlemail.com`,
      code,
      ip: "198.51.100.8",
      source: "form",
    });

    const rows = await rowsFor([first.id, second.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      state: "signed_up",
      referee_user_id: first.id,
    });
    const events = await pool.query(
      "SELECT from_state, to_state, actor_kind FROM referral_events WHERE referral_id = $1",
      [rows[0].id],
    );
    expect(events.rows).toEqual([
      { from_state: null, to_state: "signed_up", actor_kind: "system" },
    ]);
  });

  it("rejects the referrer's own sign-up under a plus-tag, with its reason", async () => {
    const self = await createUser();
    const [local, domain] = referrer.email.split("@");

    await attachReferral({
      userId: self.id,
      email: `${local}+again@${domain}`,
      code,
      ip: "198.51.100.9",
      source: "link",
    });

    const rows = await rowsFor([self.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      state: "rejected",
      reject_reason: "same_email",
    });
  });

  it("adds up ten link opens made at once", async () => {
    await Promise.all(Array.from({ length: 10 }, () => countLinkOpen(code)));
    const { rows } = await pool.query<{ clicks: number }>(
      "SELECT clicks FROM referral_click_days WHERE code = $1 AND day = CURRENT_DATE",
      [code],
    );
    expect(rows).toEqual([{ clicks: 10 }]);
  });
});
