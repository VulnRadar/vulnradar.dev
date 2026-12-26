import { NextResponse } from "next/server";
import { ApiResponse, withErrorHandling } from "@/lib/api/api-utils";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { getStripe } from "@/lib/billing/stripe";
import { isStaffRole } from "@/lib/auth/permissions-client";

// POST /api/v3/billing/subscription/reactivate - Reactivate user's subscription
export const POST = withErrorHandling(async () => {
  const session = await getSession();
  if (!session) {
    return ApiResponse.unauthorized();
  }

  const stripe = getStripe();
  if (!stripe) {
    return NextResponse.json(
      { error: "Stripe is not configured" },
      { status: 503 },
    );
  }

  try {
    // Get user's subscription
    const userResult = await pool.query(
      `SELECT plan, role, stripe_subscription_id FROM users WHERE id = $1`,
      [session.userId],
    );
    const user = userResult.rows[0];

    if (!user?.stripe_subscription_id) {
      // Same correction as POST /api/v3/billing/subscription/cancel: no
      // subscription ID means there is nothing in Stripe to reactivate, so
      // if `plan` is still stuck on a paid value, fix it here too rather
      // than 404ing and leaving the account wrong. Skipped for a staff
      // account, same reasoning as the cancel route: a real, non-Stripe
      // granted plan with no subscription ID (see lib/billing/staff-plan.ts)
      // is an intentional, valid state.
      if (user?.plan && user.plan !== "free" && !isStaffRole(user.role)) {
        await pool.query(
          `UPDATE users SET plan = 'free', subscription_status = NULL WHERE id = $1`,
          [session.userId],
        );
      }
      return NextResponse.json(
        { error: "No subscription found" },
        { status: 404 },
      );
    }

    // Reactivate the subscription by removing the cancel_at_period_end flag
    await stripe.subscriptions.update(user.stripe_subscription_id, {
      cancel_at_period_end: false,
    });

    // Update database - set subscription status back to active
    await pool.query(
      `UPDATE users SET subscription_status = 'active' WHERE id = $1`,
      [session.userId],
    );

    return NextResponse.json({
      success: true,
      message: "Subscription reactivated successfully",
    });
  } catch (error) {
    console.error("[Billing] Error reactivating subscription:", error);
    return NextResponse.json(
      { error: "Failed to reactivate subscription" },
      { status: 500 },
    );
  }
});
