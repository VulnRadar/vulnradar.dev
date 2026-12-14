/**
 * The seed creates a staff account whose password is committed in this repo
 * and session rows that skip two-factor, so it only runs against a database
 * that is local and holds nothing but its own accounts. One wrong
 * E2E_DATABASE_URL (the local review build's, a shared sandbox) would
 * otherwise leave a known-password admin behind.
 */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

const REFUSAL =
  "the layout gate only seeds a fresh local database (localhost, 127.0.0.1 or ::1, with no accounts but its own @layout-gate.test ones)";

/** Throws unless the URL names this machine. */
export function assertLocalDatabase(databaseUrl) {
  let host;
  try {
    host = new URL(databaseUrl).hostname.toLowerCase();
  } catch {
    throw new Error(`E2E_DATABASE_URL is not a URL: ${REFUSAL}.`);
  }
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(`E2E_DATABASE_URL points at ${host}: ${REFUSAL}.`);
  }
}

/** Throws if any account exists that the seed did not make. `query` is pg's. */
export async function assertFreshDatabase(query) {
  const { rows } = await query(
    "SELECT count(*)::int AS n FROM users WHERE email NOT LIKE '%@layout-gate.test'",
  );
  if (rows[0].n !== 0) {
    throw new Error(
      `the database already has ${rows[0].n} real account(s): ${REFUSAL}.`,
    );
  }
}
