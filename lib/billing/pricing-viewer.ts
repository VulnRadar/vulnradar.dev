import { getSession } from "@/lib/auth";
import { higherPlan } from "@/lib/auth/me";
import pool from "@/lib/database/db";
import type { MeResponse } from "@/components/providers/auth-provider";

/** Who /pricing is drawn for, as GET /auth/me will say it. */
export interface PricingViewer {
  /** Null for a signed-out visitor. */
  me: Pick<
    MeResponse,
    "userId" | "role" | "plan" | "giftedSubscription"
  > | null;
  /** What the subscription is billed on; null without one. */
  interval: "monthly" | "yearly" | null;
}

/** Throws when the database does not answer, so a member is never taken for a
 *  signed-out visitor. */
export async function loadPricingViewer(): Promise<PricingViewer> {
  const session = await getSession();
  if (!session) return { me: null, interval: null };
  const { rows } = await pool.query<{
    plan: string | null;
    role: string | null;
    billing_interval: string | null;
    gifted_plan: string | null;
    gift_expires_at: Date | null;
  }>(
    `SELECT u.plan, u.role, u.billing_interval,
            g.plan AS gifted_plan, g.expires_at AS gift_expires_at
       FROM users u
       LEFT JOIN gifted_subscriptions g
         ON g.user_id = u.id AND g.revoked_at IS NULL AND g.expires_at > NOW()
      WHERE u.id = $1
      LIMIT 1`,
    [session.userId],
  );
  const row = rows[0];
  if (!row) throw new Error("the session's account could not be read");
  const interval = row.billing_interval?.[0];
  return {
    me: {
      userId: session.userId,
      role: row.role ?? "user",
      plan: higherPlan(row.gifted_plan, row.plan),
      giftedSubscription:
        row.gifted_plan && row.gift_expires_at
          ? {
              plan: row.gifted_plan,
              expiresAt: new Date(row.gift_expires_at).toISOString(),
            }
          : null,
    },
    interval: interval === "y" ? "yearly" : interval === "m" ? "monthly" : null,
  };
}
