import { it, expect } from "vitest";
import pool from "@/lib/database/db";
import { writeAdminPlan } from "@/lib/admin/plan-edit";
import { LIVE_SUBSCRIPTION_STATUSES } from "@/lib/billing/subscription-status";
import { describeIntegration, createUser } from "./_db";

/**
 * The admin "Edit plan" write against real rows (owner decision T10).
 *
 * The refusal is a predicate on the UPDATE, so which subscription statuses it
 * lets through is Postgres's answer: a NULL status compared with <> ALL is
 * NULL, not true, and only the IS NULL branch keeps a free account editable.
 */
async function planAfter(
  status: string | null,
  role = "user",
): Promise<{ written: boolean; plan: string }> {
  const user = await createUser({ plan: "core_supporter", role });
  await pool.query("UPDATE users SET subscription_status = $1 WHERE id = $2", [
    status,
    user.id,
  ]);
  const written = await writeAdminPlan(user.id, "elite_supporter");
  const { rows } = await pool.query<{ plan: string }>(
    "SELECT plan FROM users WHERE id = $1",
    [user.id],
  );
  return { written, plan: rows[0].plan };
}

describeIntegration("the admin plan edit", () => {
  it.each([...LIVE_SUBSCRIPTION_STATUSES])(
    "refuses an account whose subscription is %s and leaves the plan alone",
    async (status) => {
      expect(await planAfter(status)).toEqual({
        written: false,
        plan: "core_supporter",
      });
    },
  );

  it.each([null, "canceled", "incomplete_expired", "unpaid"])(
    "writes the plan for an account whose subscription status is %s",
    async (status) => {
      expect(await planAfter(status)).toEqual({
        written: true,
        plan: "elite_supporter",
      });
    },
  );

  it("still writes a staff account's plan when nothing bills it", async () => {
    expect(await planAfter(null, "support")).toEqual({
      written: true,
      plan: "elite_supporter",
    });
  });

  it("reports nothing written for an account that does not exist", async () => {
    expect(await writeAdminPlan(2_147_000_000, "free")).toBe(false);
  });
});
