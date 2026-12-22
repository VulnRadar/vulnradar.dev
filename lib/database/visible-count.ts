import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";

const COUNTS = {
  webhooks: `SELECT COUNT(*)::int AS count FROM webhooks
      WHERE user_id = $1
         OR team_id IN (SELECT team_id FROM team_members WHERE user_id = $1)`,
  scheduled_scans: `SELECT COUNT(*)::int AS count FROM scheduled_scans
      WHERE user_id = $1
         OR team_id IN (SELECT team_id FROM team_members WHERE user_id = $1)`,
};

/** The rows of a list an account sees: its own and its teams'. */
export async function visibleRowCount(table: keyof typeof COUNTS) {
  const session = await getSession();
  if (!session) return null;
  const { rows } = await pool.query<{ count: number }>(COUNTS[table], [
    session.userId,
  ]);
  return rows[0]?.count ?? null;
}
