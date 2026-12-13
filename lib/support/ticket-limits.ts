import pool from "@/lib/database/db";
import {
  CLOSED_TICKET_SLOT_HOURS,
  MAX_OPEN_TICKETS_PER_USER,
  OPEN_TICKET_STATUSES,
} from "./ticket-constants";

export { CLOSED_TICKET_SLOT_HOURS, MAX_OPEN_TICKETS_PER_USER };

/**
 * Tickets that count toward the cap: everything still open, plus anything
 * resolved or closed within the last CLOSED_TICKET_SLOT_HOURS.
 *
 * `updated_at` is when a resolved/closed ticket reached that state, because a
 * closed ticket takes no replies and a reply is what moves a resolved one back
 * to awaiting_staff (where the first condition already counts it). Staff
 * closures count too: support_tickets has no closed_by column to tell the two
 * apart. The cap is 20, so an honest account never feels it.
 */
export async function countTicketsAgainstCap(userId: number): Promise<number> {
  const result = await pool.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM support_tickets
      WHERE user_id = $1
        AND (status = ANY($2::text[])
             OR updated_at > NOW() - make_interval(hours => $3::int))`,
    [userId, [...OPEN_TICKET_STATUSES], CLOSED_TICKET_SLOT_HOURS],
  );
  return result.rows[0]?.n ?? 0;
}
