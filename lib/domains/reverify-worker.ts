/**
 * Periodic re-verification of already-verified domains.
 *
 * A domain's "verified" status, once earned, previously never expired or
 * got re-checked: lib/domains/scope.ts's findVerifiedDomainForHost only
 * ever filters on `status = 'verified'`, with no freshness window. If a
 * domain changed hands (sold, expired, DNS repointed) after being
 * verified, the ORIGINAL account kept standing active-probes permission
 * for it indefinitely -- there was no mechanism that would ever notice.
 *
 * This worker re-checks the DNS TXT record for every verified domain
 * whose last check is older than DOMAIN_REVERIFY_INTERVAL_DAYS, and
 * downgrades status to 'reverify_failed' the moment the token no longer
 * resolves. That downgrade alone is what revokes the account's
 * active-probes scope for it -- scope.ts's query only ever matches
 * status = 'verified', so a 'reverify_failed' row simply stops matching.
 * The domains UI (components/profile/tabs/developer/domains-section.tsx)
 * already renders 'reverify_failed' with its own "Needs re-verification"
 * badge and lets the owner re-verify manually via the existing POST
 * /api/v3/domains/[id]/verify route -- this worker only needed to be the
 * thing that actually calls checkDnsVerification on a schedule.
 */

import pool from "@/lib/database/db";
import { getSetting } from "@/lib/config/runtime-config";
import { checkDnsVerification } from "./verification";
import { createFailureEscalator } from "@/lib/admin/failure-escalation";
import { emitAuditEvent } from "@/lib/audit/record";
import { CONFIG_DOMAIN_REVERIFY_TICK_INTERVAL_MS } from "@/lib/config/config-values";
import { APP_NAME, APP_URL, ROUTES } from "@/lib/config/constants";
import { logError } from "@/lib/logging/log";
import { createUserNotification } from "@/lib/notifications/user-notifications";

export interface ReverifyPassStats {
  checked: number;
  stillVerified: number;
  downgraded: number;
  /**
   * Domains whose DNS lookup got no answer (a timeout, SERVFAIL, a refused
   * connection), so the pass reached no verdict about them and left them
   * exactly as they were. Counted rather than only logged because without a
   * number here a pass in which every single lookup failed returned the same
   * all-zero-ish stats a pass with nothing due returns, and the timer below
   * reported both as healthy.
   */
  failed: number;
}

interface DueDomainRow {
  id: number;
  user_id: number;
  domain: string;
  verification_token: string;
  /** No answer has confirmed the record for twice the re-check interval. */
  stale: boolean;
}

/** What one re-check of a verified domain concluded. */
export type DomainRecheckOutcome = "verified" | "downgraded" | "no_answer";

/**
 * One tick: finds every verified domain due for a recheck (capped at
 * DOMAIN_REVERIFY_BATCH_SIZE), re-runs checkDnsVerification for each, and
 * updates last_checked_at (still verified) or downgrades status to
 * 'reverify_failed' with the reason recorded in last_check_error.
 *
 * Only an ANSWER that the record is gone downgrades a domain. A lookup that
 * got no answer (see DnsVerificationResult) leaves status and last_checked_at
 * as they were, so the domain stays due and is asked again. A resolver outage
 * used to downgrade the whole batch.
 *
 * Every attempt, answered or not, moves last_attempt_at, and the batch is
 * ordered by it. last_checked_at cannot do that job: it only moves on an
 * answer, so a domain whose nameserver never replies kept the oldest value
 * forever and, with enough of them, filled every batch and starved the
 * domains behind them. Those are exactly the domains that may have changed
 * hands. A domain that never answers still comes round again, just after
 * everything that has not been tried more recently.
 *
 * Exported directly (not just via the periodic timer) so a test or an
 * admin "force a run now" caller has something to call without waiting
 * for the interval.
 */
export async function runDomainReverifyPass(): Promise<ReverifyPassStats> {
  const stats: ReverifyPassStats = {
    checked: 0,
    stillVerified: 0,
    downgraded: 0,
    failed: 0,
  };

  // Its own switch only, not FEATURE_DOMAIN_VERIFICATION. Stopping with the
  // feature froze every verified row as it was, so a domain that changed hands
  // while the feature was off came back as a grant the day it was turned on
  // again. Scope already fails closed while the feature is off
  // (isUrlOwnedByUser); this keeps the rows true for when it is back on
  // (gap-domain-verification-active-gating-4).
  const reverifyEnabled = await getSetting("DOMAIN_REVERIFY_ENABLED");
  if (!reverifyEnabled) return stats;

  const intervalDays = await getSetting("DOMAIN_REVERIFY_INTERVAL_DAYS");
  const batchSize = await getSetting("DOMAIN_REVERIFY_BATCH_SIZE");

  const due = await pool.query<DueDomainRow>(
    `SELECT id, user_id, domain, verification_token,
            ${STALE_SQL} AS stale
       FROM domains
     WHERE status = 'verified'
       AND (last_checked_at IS NULL OR last_checked_at < NOW() - ($1 * INTERVAL '1 day'))
     ORDER BY last_attempt_at ASC NULLS FIRST, last_checked_at ASC NULLS FIRST
     LIMIT $2`,
    [intervalDays, batchSize],
  );

  for (const row of due.rows) {
    stats.checked++;
    const outcome = await recheckVerifiedDomain(row);
    if (outcome === "verified") stats.stillVerified++;
    else if (outcome === "downgraded") stats.downgraded++;
    else stats.failed++;
  }

  return stats;
}

/**
 * Whether no answer has confirmed the record for twice the re-check interval,
 * as SQL over a domains row with the interval in days as $1. verified_at
 * stands in for a row that has never been re-checked.
 */
const STALE_SQL = `(COALESCE(last_checked_at, verified_at, created_at)
                    < NOW() - ($1 * 2 * INTERVAL '1 day'))`;

/**
 * Re-run the DNS check for one verified domain and record what it found.
 *
 * An answer that the record is gone downgrades the domain. No answer leaves it
 * as it is, since silence is not a verdict, but only until the domain is
 * `stale`: a zone whose nameservers have stopped answering (a sold domain
 * moved to servers that SERVFAIL, say) would otherwise stay verified for as
 * long as they kept failing.
 */
export async function recheckVerifiedDomain(
  row: DueDomainRow,
): Promise<DomainRecheckOutcome> {
  const result = await checkDnsVerification(row.domain, row.verification_token);

  if (result.outcome === "verified") {
    await pool.query(
      `UPDATE domains
       SET last_checked_at = NOW(), last_attempt_at = NOW(), last_check_error = NULL
       WHERE id = $1`,
      [row.id],
    );
    return "verified";
  }
  if (result.outcome === "lookup_error" && !row.stale) {
    logError(
      "domain-reverify",
      "DNS lookup got no answer, domain left unchanged this tick",
      result.cause,
      { domainId: row.id, userId: row.user_id, domain: row.domain },
    );
    await pool.query(
      `UPDATE domains SET last_attempt_at = NOW() WHERE id = $1`,
      [row.id],
    );
    return "no_answer";
  }
  const reason =
    result.outcome === "lookup_error"
      ? `${result.error} The record has not been confirmed for too long, so the domain needs verifying again.`
      : result.error;
  await pool.query(
    `UPDATE domains
     SET status = 'reverify_failed'::varchar,
         last_checked_at = NOW(),
         last_attempt_at = NOW(),
         last_check_error = $2
     WHERE id = $1`,
    [row.id, reason],
  );
  await recordDowngrade(row, reason);
  return "downgraded";
}

/**
 * The owner's verified domain `domainId`, re-checked first when its last
 * confirmation is older than `maxAgeHours`. For the owner tools (block,
 * unpublish), which act on other people's scans: a domain sold yesterday must
 * not keep them for the rest of the re-check interval. Null when the domain is
 * not the caller's verified one, or the re-check did not confirm it, including
 * when DNS gave no answer: nothing is granted on silence.
 */
export async function freshVerifiedDomain(
  domainId: number,
  userId: number,
  maxAgeHours = 24,
): Promise<{ id: number; domain: string } | null> {
  const intervalDays = await getSetting("DOMAIN_REVERIFY_INTERVAL_DAYS");
  const result = await pool.query<DueDomainRow & { fresh: boolean }>(
    `SELECT id, user_id, domain, verification_token,
            ${STALE_SQL} AS stale,
            (last_checked_at > NOW() - ($4 * INTERVAL '1 hour')) AS fresh
       FROM domains
      WHERE id = $2 AND user_id = $3 AND status = 'verified'`,
    [intervalDays, domainId, userId, maxAgeHours],
  );
  const row = result.rows[0];
  if (!row) return null;
  if (row.fresh) return { id: row.id, domain: row.domain };
  return (await recheckVerifiedDomain(row)) === "verified"
    ? { id: row.id, domain: row.domain }
    : null;
}

/**
 * A downgrade takes a permission away from an account with nobody having
 * asked it to, and this worker is the only actor in it: there is no admin to
 * file a row under and no request to carry an error. So it is recorded as a
 * system event and also logged at error level, and the owner is told, because
 * the only other sign is a badge on a page they may not open for weeks. The
 * notification is best-effort: the downgrade itself already happened and the
 * pass must go on to the next domain.
 */
async function recordDowngrade(
  row: DueDomainRow,
  reason: string,
): Promise<void> {
  logError(
    "domain-reverify",
    "verified domain no longer resolves its verification record, downgraded to reverify_failed",
    undefined,
    {
      domainId: row.id,
      userId: row.user_id,
      domain: row.domain,
      reason,
    },
  );
  emitAuditEvent({
    event: "domain.reverify_downgraded",
    targetUserId: row.user_id,
    targetRef: row.id,
    metadata: { domainId: row.id, domain: row.domain, reason },
  });
  try {
    await createUserNotification({
      userId: row.user_id,
      type: "domain_reverify_failed",
      title: "A verified domain needs re-verification",
      message: `${row.domain} no longer has its ${APP_NAME} verification record, so active scans against it are switched off. Publish the record again and verify the domain to turn them back on.`,
      key: "domainReverifyFailed",
      params: { domain: row.domain },
      actionLabel: "Re-verify",
      actionUrl: `${APP_URL}${ROUTES.ATTACK_SURFACE}`,
      relatedType: "domain",
      relatedId: row.id,
    });
  } catch (err) {
    logError(
      "domain-reverify",
      "could not notify the owner of the downgrade",
      err,
      { domainId: row.id, userId: row.user_id },
    );
  }
}

let activeReverifyTimer: NodeJS.Timeout | null = null;

export function schedulePeriodicDomainReverify(
  intervalMs: number = CONFIG_DOMAIN_REVERIFY_TICK_INTERVAL_MS,
): NodeJS.Timeout {
  if (activeReverifyTimer) {
    clearInterval(activeReverifyTimer);
  }
  const safeInterval =
    Number.isFinite(intervalMs) && intervalMs > 0
      ? intervalMs
      : CONFIG_DOMAIN_REVERIFY_TICK_INTERVAL_MS;

  const escalator = createFailureEscalator("domain_reverify_worker_failing");
  activeReverifyTimer = setInterval(async () => {
    try {
      const stats = await runDomainReverifyPass();
      if (stats.downgraded > 0 || stats.failed > 0) {
        console.log(
          `[${APP_NAME}] Domain reverify worker: ${stats.downgraded} domain(s) downgraded to reverify_failed, ${stats.failed} lookup(s) got no DNS answer (${stats.checked} checked).`,
        );
      }
      // runDomainReverifyPass counts a lookup that got no answer as `failed`
      // and moves on rather than rethrowing, so a pass in which 100% of the
      // lookups failed still returns normally. Recording that as a healthy
      // pass would reset the escalator's streak on every tick, so the "worker
      // is failing" alert could never fire no matter how long the resolver
      // had been unreachable, and the whole point of this worker is that a
      // domain which changed hands loses its active-probes permission. A pass
      // that checked domains and reached a verdict on none of them is a
      // failed pass, the same rule the scheduled-scans worker uses.
      if (stats.checked > 0 && stats.failed === stats.checked) {
        escalator.recordFailure(
          "Every domain re-verification check is failing -- domains that changed hands will keep the original account's active-probes permission indefinitely",
        );
      } else {
        escalator.recordSuccess();
      }
    } catch (err) {
      console.error(`[${APP_NAME}] Domain reverify worker pass failed:`, err);
      escalator.recordFailure(
        "The domain re-verification worker is failing on every pass -- domains that changed hands will keep the original account's active-probes permission indefinitely",
      );
    }
  }, safeInterval);
  activeReverifyTimer.unref?.();
  return activeReverifyTimer;
}

export function stopPeriodicDomainReverify(): void {
  if (activeReverifyTimer) {
    clearInterval(activeReverifyTimer);
    activeReverifyTimer = null;
  }
}
