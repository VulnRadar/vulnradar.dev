import pool from "@/lib/database/db";
import { logError } from "@/lib/logging/log";

/**
 * Runs `work` while this process holds the named lock, or returns null when
 * something else, here or in another process, already holds it.
 *
 * A session lock on a dedicated connection rather than a transaction one, so
 * what `work` writes through the pool is committed before the lock is let go.
 */
export async function withAdvisoryLock<T>(
  key: string,
  work: () => Promise<T>,
): Promise<T | null> {
  const client = await pool.connect();
  let unlocked = true;
  try {
    const { rows } = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext($1)) AS locked",
      [key],
    );
    if (!rows[0]?.locked) return null;
    unlocked = false;
    try {
      return await work();
    } finally {
      await client
        .query("SELECT pg_advisory_unlock(hashtext($1))", [key])
        .then(() => {
          unlocked = true;
        })
        .catch((err) =>
          logError("db", "could not release an advisory lock", err, { key }),
        );
    }
  } finally {
    // A connection that still holds the lock is destroyed, which drops it,
    // rather than handed back to the pool holding it.
    client.release(!unlocked);
  }
}
