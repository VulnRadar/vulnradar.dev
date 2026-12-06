import { it, expect, beforeAll, afterAll } from "vitest";
import pool from "@/lib/database/db";
import {
  countBroadcastAudience,
  selectBroadcastAudience,
} from "@/lib/admin/broadcast-audience";
import { describeIntegration, createUser, type TestUser } from "./_db";

/**
 * Who each segment reaches, judged by Postgres.
 *
 * selectBroadcastAudience builds a WHERE clause as a string, and a faked pool
 * answers a clause that is wrong exactly as it answers one that is right. The
 * rows below are one account per way of being in or out of an audience, and
 * the table reads back which of them each segment picks, through the same
 * builder the send, the resend and the dialog's count all share.
 */
describeIntegration("broadcast audience selection", () => {
  let verifiedFree: TestUser;
  let verifiedCore: TestUser;
  let verifiedElite: TestUser;
  let unverified: TestUser;
  let disabled: TestUser;
  let optedOutAnnouncements: TestUser;
  let tipsOptIn: TestUser;
  let all: TestUser[];
  const messageIds: number[] = [];

  async function verified(plan = "free"): Promise<TestUser> {
    const user = await createUser({ plan });
    await pool.query(
      "UPDATE users SET email_verified_at = NOW() WHERE id = $1",
      [user.id],
    );
    return user;
  }

  /** The accounts this suite created that a segment filter reaches. */
  async function reached(segmentFilter: unknown): Promise<number[]> {
    const { join, conditions, params } = selectBroadcastAudience(segmentFilter);
    const { rows } = await pool.query<{ id: number }>(
      `SELECT u.id FROM users u ${join}
        WHERE ${conditions.join(" AND ")}
          AND u.id = ANY($${params.length + 1}::int[])
        ORDER BY u.id`,
      [...params, all.map((u) => u.id)],
    );
    return rows.map((r) => r.id);
  }

  const ids = (...users: TestUser[]) =>
    users.map((u) => u.id).sort((a, b) => a - b);

  beforeAll(async () => {
    verifiedFree = await verified();
    verifiedCore = await verified("core_supporter");
    verifiedElite = await verified("elite_supporter");
    unverified = await createUser();
    disabled = await verified();
    optedOutAnnouncements = await verified();
    tipsOptIn = await verified();
    all = [
      verifiedFree,
      verifiedCore,
      verifiedElite,
      unverified,
      disabled,
      optedOutAnnouncements,
      tipsOptIn,
    ];

    await pool.query("UPDATE users SET disabled_at = NOW() WHERE id = $1", [
      disabled.id,
    ]);
    await pool.query(
      `INSERT INTO notification_preferences (user_id, email_product_updates)
       VALUES ($1, false)`,
      [optedOutAnnouncements.id],
    );
    await pool.query(
      `INSERT INTO notification_preferences (user_id, email_tips_guides)
       VALUES ($1, true)`,
      [tipsOptIn.id],
    );
  });

  afterAll(async () => {
    if (messageIds.length > 0) {
      await pool.query("DELETE FROM broadcast_messages WHERE id = ANY($1)", [
        messageIds,
      ]);
    }
  });

  it("all: verified, active and not unsubscribed from announcements", async () => {
    const expected = ids(verifiedFree, verifiedCore, verifiedElite, tipsOptIn);
    expect(await reached({ segment: "all" })).toEqual(expected);
    // A draft saved with no filter at all is the same audience.
    expect(await reached(null)).toEqual(expected);
  });

  it("never reaches an unverified or a disabled account in any segment", async () => {
    for (const segment of ["all", "premium", "free", "core_supporter"]) {
      const got = await reached({ segment });
      expect(got, segment).not.toContain(unverified.id);
      expect(got, segment).not.toContain(disabled.id);
    }
  });

  it("premium is every paid plan, free is only free", async () => {
    expect(await reached({ segment: "premium" })).toEqual(
      ids(verifiedCore, verifiedElite),
    );
    expect(await reached({ segment: "free" })).toEqual(
      ids(verifiedFree, tipsOptIn),
    );
  });

  it.each([
    ["core_supporter", () => [verifiedCore]],
    ["elite_supporter", () => [verifiedElite]],
    ["pro_supporter", () => []],
  ])("the %s segment is that plan only", async (segment, expected) => {
    expect(await reached({ segment })).toEqual(ids(...expected()));
  });

  it("a category filter honours that category's own opt-in", async () => {
    // Tips and guides is opt-in: no row means not subscribed.
    expect(
      await reached({ segment: "all", preference_col: "email_tips_guides" }),
    ).toEqual(ids(tipsOptIn));
    // Product updates is opt-out: only the explicit false leaves.
    expect(
      await reached({
        segment: "all",
        preference_col: "email_product_updates",
      }),
    ).not.toContain(optedOutAnnouncements.id);
  });

  it("an email: segment is one address, matched without regard to case", async () => {
    expect(
      await reached({ segment: `email:${verifiedFree.email.toUpperCase()}` }),
    ).toEqual(ids(verifiedFree));
    // Named on purpose, so the announcements opt-out does not stop it ...
    expect(
      await reached({ segment: `email:${optedOutAnnouncements.email}` }),
    ).toEqual(ids(optedOutAnnouncements));
    // ... but an account staff disabled or that never verified is still out.
    expect(await reached({ segment: `email:${disabled.email}` })).toEqual([]);
    expect(await reached({ segment: `email:${unverified.email}` })).toEqual([]);
  });

  it("counts the audience and what a send started now would mail", async () => {
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO broadcast_messages (title, content, message_type, segment_filter, created_by, status)
       VALUES ('Audience count', '<p>hi</p>', 'email', $1, $2, 'draft')
       RETURNING id`,
      [
        JSON.stringify({ segment: `email:${verifiedFree.email}` }),
        verifiedFree.id,
      ],
    );
    const id = rows[0].id;
    messageIds.push(id);
    const segment = { segment: `email:${verifiedFree.email}` };

    expect(await countBroadcastAudience(id, segment)).toMatchObject({
      audience: 1,
      newRecipients: 1,
      failed: 0,
      alreadySent: 0,
      toReach: 1,
    });

    await pool.query(
      `INSERT INTO broadcast_recipients (message_id, user_id, status)
       VALUES ($1, $2, 'sent')`,
      [id, verifiedFree.id],
    );
    expect(await countBroadcastAudience(id, segment)).toMatchObject({
      audience: 1,
      newRecipients: 0,
      alreadySent: 1,
      toReach: 0,
    });

    await pool.query(
      "UPDATE broadcast_recipients SET status = 'failed' WHERE message_id = $1",
      [id],
    );
    expect(await countBroadcastAudience(id, segment)).toMatchObject({
      failed: 1,
      toReach: 1,
    });
  });
});
