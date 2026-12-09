/**
 * What the lifecycle mail jobs (lifecycle-mail.ts, cert-expiry.ts) share:
 * their cadence, the per-run ceiling, the host expression and the claim.
 *
 * In a module of their own, with no imports, because the admin worker
 * overview (lib/admin/worker-registry.ts) judges each job's staleness against
 * its interval, and the jobs themselves import failure-escalation.ts, which
 * imports the registry. Reading the intervals from the job modules would close
 * that loop.
 *
 * The claim in lifecycle_emails makes every message send once however often a
 * job runs, so these poll several times a day rather than daily: a deploy more
 * often than once a day would otherwise reset a daily timer before it ever
 * fired.
 */
export const LIFECYCLE_MAIL_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const CERT_EXPIRY_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** At most this many messages a run, so a deploy never bursts the mail provider. */
export const LIFECYCLE_MAIL_MAX_PER_RUN = 200;

/**
 * The lower-cased host of a URL column, in SQL. Scheme and userinfo optional,
 * since a schedule may hold what the user typed and scan_history holds the
 * normalised form, and both have to land on the same host.
 */
export function hostOfSql(column: string): string {
  return `lower(substring(${column} from '^(?:[a-zA-Z][a-zA-Z0-9+.-]*://)?(?:[^@/]*@)?([^/:?#]+)'))`;
}

/**
 * Claims one message in the send-once ledger. A row back means this caller
 * owns the send; none means another pass or instance already took it.
 */
export const CLAIM_SQL = `INSERT INTO lifecycle_emails (user_id, kind, subject_key)
  VALUES ($1, $2, $3)
  ON CONFLICT DO NOTHING
  RETURNING user_id`;
