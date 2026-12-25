import { it, expect } from "vitest";
import pool from "@/lib/database/db";
import { joinWithNewCode } from "@/lib/referrals/code";
import { describeIntegration, createUser } from "./_db";

/**
 * Joining the referral program, against real Postgres: the insert names the
 * code once for a varchar column and twice in comparisons, and a faked pool
 * cannot say that Postgres refuses to give one parameter two types.
 */
describeIntegration("joining the referral program", () => {
  it("issues a code once, and says so after the member left", async () => {
    const user = await createUser();
    const first = await joinWithNewCode(user.id, "1");
    expect(first).toMatchObject({ joined: true, created: true });
    expect(await joinWithNewCode(user.id, "1")).toEqual({
      ...first,
      created: false,
    });

    await pool.query(
      "UPDATE referral_codes SET left_at = now() WHERE user_id = $1",
      [user.id],
    );
    expect(await joinWithNewCode(user.id, "1")).toMatchObject({
      joined: false,
    });
  });
});
