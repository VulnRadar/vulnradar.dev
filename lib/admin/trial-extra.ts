import pool from "@/lib/database/db";
import { grantExtraTrial as writeGrant } from "@/lib/billing/trial-claims";

export type ExtraTrialOutcome =
  { ok: true } | { ok: false; status: 404 | 409; error: string };

/**
 * Admin > Users > Billing > "Allow one more trial" (TR11).
 *
 * The grant itself is trial-core's 'granted' row, held to one per person by
 * its UNIQUE indexes WHERE extra, so two staff granting at once leave one.
 * This only adds the rule the card shows the action under: the person has
 * already had their ordinary trial.
 */
export async function grantExtraTrial(input: {
  userId: number;
  staffId: number;
  reason: string;
}): Promise<ExtraTrialOutcome> {
  const used = await pool.query(
    "SELECT 1 FROM trial_claims WHERE user_id = $1 AND NOT extra LIMIT 1",
    [input.userId],
  );
  if ((used.rowCount ?? 0) === 0) {
    return {
      ok: false,
      status: 409,
      error:
        "They have not used a free trial, so there is nothing to allow again.",
    };
  }
  const outcome = await writeGrant({
    userId: input.userId,
    grantedBy: input.staffId,
    reason: input.reason,
  });
  if (outcome.ok) return { ok: true };
  return outcome.reason === "extra_used"
    ? {
        ok: false,
        status: 409,
        error:
          "This person was already allowed one more trial. It can be granted once.",
      }
    : { ok: false, status: 404, error: "That account no longer exists." };
}
