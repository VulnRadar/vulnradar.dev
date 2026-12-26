import { it, expect, vi } from "vitest";
import pool from "@/lib/database/db";
import { joinWithNewCode, REFERRAL_BADGE } from "@/lib/referrals/code";
import { listReferralMembers, setReferralCode } from "@/lib/admin/referrals";
import { REFERRAL_BADGE_SQL } from "@/lib/database/schema/seeds.mjs";
import { describeIntegration, createUser } from "./_db";
import { insertReferral } from "./_referrals";

// The claw-back's module graph is server-only; see admin-referrals.test.ts.
vi.mock("server-only", () => ({}));

/**
 * Joining the referral program and staff changing a member's code, against
 * real Postgres: the insert names the code once for a varchar column and twice
 * in comparisons, and a faked pool cannot say that Postgres refuses to give
 * one parameter two types.
 */

async function join(userId: number): Promise<string> {
  const joined = await joinWithNewCode(userId, "1");
  if (!joined.joined) throw new Error("did not join");
  return joined.code;
}

async function hasBadge(userId: number): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT 1 FROM user_badges ub JOIN badges b ON b.id = ub.badge_id
      WHERE ub.user_id = $1 AND b.name = $2`,
    [userId, REFERRAL_BADGE],
  );
  return rows.length === 1;
}

const custom = () =>
  `VIP${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`
    .toUpperCase()
    .slice(0, 16);

describeIntegration("joining the referral program", () => {
  it("issues a code once, and gives it back after the member left", async () => {
    const user = await createUser();
    const first = await joinWithNewCode(user.id, "1");
    expect(first).toMatchObject({ joined: true, created: true });
    expect(await joinWithNewCode(user.id, "1")).toEqual({
      ...first,
      created: false,
    });

    const leave = (reason: string) =>
      pool.query(
        `UPDATE referral_codes
            SET left_at = now(), disabled_at = now(), disabled_reason = $2
          WHERE user_id = $1`,
        [user.id, reason],
      );
    await leave("left");
    await pool.query("DELETE FROM user_badges WHERE user_id = $1", [user.id]);
    // Two tabs at once: both get the same code, neither fails.
    const again = await Promise.all([
      joinWithNewCode(user.id, "2"),
      joinWithNewCode(user.id, "2"),
    ]);
    for (const result of again) {
      expect(result).toEqual({ ...first, created: false });
    }
    const { rows } = await pool.query(
      "SELECT terms_version, left_at, disabled_at, disabled_reason FROM referral_codes WHERE user_id = $1",
      [user.id],
    );
    expect(rows).toEqual([
      {
        terms_version: "2",
        left_at: null,
        disabled_at: null,
        disabled_reason: null,
      },
    ]);
    expect(await hasBadge(user.id)).toBe(true);

    await leave("staff");
    expect(await joinWithNewCode(user.id, "2")).toEqual({ joined: false });
  });

  it("gives the badge to who already joined, then to each new member", async () => {
    await pool.query("DELETE FROM badges WHERE name = $1", [REFERRAL_BADGE]);
    const early = await createUser();
    await join(early.id);
    expect(await hasBadge(early.id)).toBe(false);

    await pool.query(REFERRAL_BADGE_SQL);
    expect(await hasBadge(early.id)).toBe(true);
    const later = await createUser();
    await join(later.id);
    expect(await hasBadge(later.id)).toBe(true);

    // A badge staff took away does not come back on the next boot.
    await pool.query("DELETE FROM user_badges WHERE user_id = $1", [early.id]);
    await pool.query(REFERRAL_BADGE_SQL);
    expect(await hasBadge(early.id)).toBe(false);
  });
});

describeIntegration("a code staff chose", () => {
  it("replaces the old one and takes its link opens along", async () => {
    const user = await createUser();
    const old = await join(user.id);
    await pool.query(
      "INSERT INTO referral_click_days (code, day, clicks) VALUES ($1, CURRENT_DATE, 3)",
      [old],
    );
    const code = custom();
    expect(await setReferralCode(user.id, code)).toMatchObject({
      ok: true,
      targetUserId: user.id,
    });
    const { rows } = await pool.query(
      `SELECT rc.code, d.clicks FROM referral_codes rc
         JOIN referral_click_days d ON d.code = rc.code WHERE rc.user_id = $1`,
      [user.id],
    );
    expect(rows).toEqual([{ code, clicks: 3 }]);
    // Their own earlier code can be given back.
    await insertReferral({
      referrerId: user.id,
      state: "signed_up",
      code: old,
    });
    expect(await setReferralCode(user.id, old)).toMatchObject({ ok: true });
  });

  it("refuses a code somebody holds or used, and a member who left", async () => {
    const holder = await createUser();
    const held = await join(holder.id);
    const user = await createUser();
    await join(user.id);
    expect(await setReferralCode(user.id, held)).toMatchObject({ status: 409 });

    const used = custom();
    await insertReferral({ referrerId: null, state: "signed_up", code: used });
    expect(await setReferralCode(user.id, used)).toMatchObject({ status: 409 });

    await pool.query(
      "UPDATE referral_codes SET left_at = now() WHERE user_id = $1",
      [user.id],
    );
    expect(await setReferralCode(user.id, custom())).toMatchObject({
      status: 409,
    });
    const outsider = await createUser();
    expect(await setReferralCode(outsider.id, custom())).toMatchObject({
      status: 404,
    });
  });

  it("lists members nobody signed up with, by email or code", async () => {
    const user = await createUser();
    const code = await join(user.id);
    for (const search of [user.email.toUpperCase(), code.toLowerCase()]) {
      const { rows, total } = await listReferralMembers(search, 10, 0);
      expect(total).toBe(1);
      expect(rows[0]).toMatchObject({
        userId: user.id,
        code,
        status: "active",
        signups: 0,
        earnedCents: 0,
      });
    }
    expect((await listReferralMembers(null, 1, 0)).total).toBeGreaterThan(1);
  });
});
