/**
 * Periodic posture digest (AUDIT-010): a weekly/monthly summary across
 * every site a user has scanned, sent only to users who've opted in
 * (users.digest_email_enabled, see lib/notifications/digest-schema.ts).
 * Every other notification in this app is per-scan or per-event
 * (scanCompleteEmail, criticalFindingsEmail, scheduledScanCompleteEmail);
 * this is the first one that looks across a user's whole account.
 *
 * Design, mirroring lib/scanner/scheduled-scans-worker.ts's shape:
 *
 * - `buildDigestForUser` computes one user's digest by diffing the latest
 *   completed scan of each distinct site against what that same site's
 *   latest completed scan looked like as of the previous digest (or
 *   CONFIG_POSTURE_DIGEST_WINDOW_DAYS ago, for a user's first digest).
 *   Reuses diffFindingsByKey (lib/scanner/finding-diff.ts), the same
 *   primitive lib/scanner/regression-alert.ts's per-scan regression check
 *   uses, keyed on Vulnerability.id -- a stable per-check-per-URL id, which
 *   is what makes "is this the same finding as last time" answerable
 *   across two arbitrary scans of the same site. A finding the user has
 *   marked false_positive (scan_finding_feedback) is excluded from both
 *   the "new" list and the open counts, same as the per-scan regression
 *   alert. A row the AI verifier wrote is not the user marking anything
 *   (lib/scanner/feedback-source.ts), so it excludes nothing.
 *
 * - `getDueDigestUsers` / `sendWeeklyDigests` is the batch job: find
 *   opted-in, non-disabled users whose last digest (or opt-in) is at
 *   least CONFIG_POSTURE_DIGEST_WINDOW_DAYS old, build each one's digest,
 *   and send it through the same sendNotificationEmail infra every other
 *   category uses (deployment-wide FEATURE_EMAIL_NOTIFICATIONS kill
 *   switch, per-user email_posture_digest preference, unsubscribe token).
 *   A user with zero completed scans still has last_digest_sent_at
 *   stamped (no email) so they aren't re-queried as "due" on every
 *   polling tick forever.
 *
 * - `schedulePeriodicPostureDigest` is the same in-process setInterval
 *   pattern as lib/database/cleanup.ts's schedulePeriodicCleanup and
 *   scheduled-scans-worker.ts's schedulePeriodicScheduledScans: unref'd,
 *   only fires in a long-lived deployment, safe to call again (cancels
 *   any previous timer first).
 */

import pool from "@/lib/database/db";
import { getSetting } from "@/lib/config/runtime-config";
import {
  CONFIG_POSTURE_DIGEST_POLL_INTERVAL_MS,
  CONFIG_POSTURE_DIGEST_WINDOW_DAYS,
  CONFIG_POSTURE_DIGEST_MAX_FINDINGS_LISTED,
} from "@/lib/config/config-values";
import { APP_NAME } from "@/lib/config/constants";
import { diffFindingsByKey } from "@/lib/scanner/finding-diff";
import { HUMAN_FEEDBACK_SQL } from "@/lib/scanner/feedback-source";
import type { Vulnerability } from "@/lib/scanner/types";
import { sendNotificationEmail } from "./notifications";
import { postureDigestEmail, type PostureDigestData } from "@/lib/email/email";
import { normalizeLocale } from "@/lib/i18n/recipient-locale";
import { createFailureEscalator } from "@/lib/admin/failure-escalation";

function isCriticalOrHigh(f: Vulnerability): boolean {
  return f.severity === "critical" || f.severity === "high";
}

/** Findings this user has marked false_positive on any site -- excluded
 *  from both the "new" list and the open counts, same suppression rule
 *  lib/scanner/regression-alert.ts applies to the per-scan alert. */
async function getSuppressedFindingIds(userId: number): Promise<Set<string>> {
  const result = await pool.query<{ finding_id: string }>(
    `SELECT finding_id FROM scan_finding_feedback
     WHERE user_id = $1 AND verdict = 'false_positive'
       AND ${HUMAN_FEEDBACK_SQL}`,
    [userId],
  );
  return new Set(result.rows.map((r) => r.finding_id));
}

/**
 * Ceiling on the distinct URLs one digest considers.
 *
 * Applied identically to both the current and the baseline read, and to the
 * same `ORDER BY url` ordering, so the two always cover the same slice of the
 * account and the diff between them stays meaningful. Without a cap, an
 * account with thousands of scanned hosts pulled every one of them into
 * memory twice per digest, on a worker that runs for every opted-in user.
 */
const DIGEST_MAX_URLS = 500;

/** Only the three fields the digest actually reads off a finding. Projected
 *  in SQL so the fat findings JSONB (every finding's description,
 *  explanation, fixSteps and codeExamples) stays on disk: the digest needs
 *  an id to diff on, plus a title and severity to print. */
const DIGEST_FINDINGS_PROJECTION = `
  (SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'id', e->>'id',
            'title', e->>'title',
            'severity', e->>'severity')), '[]'::jsonb)
     FROM jsonb_array_elements(COALESCE(findings, '[]'::jsonb)) e) AS findings`;

/** The latest *completed* scan's findings for each distinct URL this user
 *  has scanned, as of `asOf` (or overall, when omitted). Used twice per
 *  digest: once with no cutoff (the current picture) and once with `asOf`
 *  set to the previous digest boundary (the baseline to diff against). A
 *  crawl's start page has a row of its own with the crawl's timestamp and page
 *  checks only, so on a tie the crawl's row wins. */
async function getLatestFindingsPerUrl(
  userId: number,
  asOf?: Date,
): Promise<Map<string, Vulnerability[]>> {
  const result = asOf
    ? await pool.query<{ url: string; findings: unknown }>(
        `SELECT DISTINCT ON (url) url, ${DIGEST_FINDINGS_PROJECTION}
         FROM scan_history
         WHERE user_id = $1 AND status = 'completed' AND scanned_at <= $2
         ORDER BY url, scanned_at DESC, (crawl_parent_id IS NOT NULL)
         LIMIT $3`,
        [userId, asOf.toISOString(), DIGEST_MAX_URLS],
      )
    : await pool.query<{ url: string; findings: unknown }>(
        `SELECT DISTINCT ON (url) url, ${DIGEST_FINDINGS_PROJECTION}
         FROM scan_history
         WHERE user_id = $1 AND status = 'completed'
         ORDER BY url, scanned_at DESC, (crawl_parent_id IS NOT NULL)
         LIMIT $2`,
        [userId, DIGEST_MAX_URLS],
      );

  const map = new Map<string, Vulnerability[]>();
  for (const row of result.rows) {
    const raw = row.findings;
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    map.set(row.url, Array.isArray(parsed) ? (parsed as Vulnerability[]) : []);
  }
  return map;
}

/**
 * Build one user's digest. Returns null when the user has no completed
 * scan of anything yet -- nothing to summarize, so sendWeeklyDigests skips
 * sending (but still stamps last_digest_sent_at).
 */
export async function buildDigestForUser(
  userId: number,
  windowStart: Date,
): Promise<PostureDigestData | null> {
  const [currentMap, baselineMap, suppressed] = await Promise.all([
    getLatestFindingsPerUrl(userId),
    getLatestFindingsPerUrl(userId, windowStart),
    getSuppressedFindingIds(userId),
  ]);

  if (currentMap.size === 0) return null;

  const newFindings: PostureDigestData["newFindings"] = [];
  let currentOpenCount = 0;
  let previousOpenCount = 0;

  for (const [url, current] of currentMap) {
    const baseline = baselineMap.get(url) ?? [];
    const { added } = diffFindingsByKey(baseline, current, (f) => f.id);

    currentOpenCount += current.filter(
      (f) => isCriticalOrHigh(f) && !suppressed.has(f.id),
    ).length;
    previousOpenCount += baseline.filter(
      (f) => isCriticalOrHigh(f) && !suppressed.has(f.id),
    ).length;

    for (const f of added) {
      if (isCriticalOrHigh(f) && !suppressed.has(f.id)) {
        newFindings.push({ title: f.title, severity: f.severity, url });
      }
    }
  }

  // Critical first, then high -- both groups otherwise keep the
  // per-site iteration order above (Map preserves insertion order).
  newFindings.sort((a, b) =>
    a.severity === b.severity ? 0 : a.severity === "critical" ? -1 : 1,
  );

  const newFindingsTotal = newFindings.length;

  return {
    siteCount: currentMap.size,
    newFindings: newFindings.slice(
      0,
      CONFIG_POSTURE_DIGEST_MAX_FINDINGS_LISTED,
    ),
    newFindingsTotal,
    newCriticalCount: newFindings.filter((f) => f.severity === "critical")
      .length,
    newHighCount: newFindings.filter((f) => f.severity === "high").length,
    currentOpenCount,
    previousOpenCount,
    trend:
      currentOpenCount > previousOpenCount
        ? "up"
        : currentOpenCount < previousOpenCount
          ? "down"
          : "flat",
    windowDays: CONFIG_POSTURE_DIGEST_WINDOW_DAYS,
  };
}

export interface DueDigestUser {
  id: number;
  email: string;
  last_digest_sent_at: Date | null;
  /** The account's saved language; the digest is written for its reader. */
  locale: string | null;
}

/** Opted-in, non-disabled users with a confirmed address whose digest is due:
 *  never sent one, or their last one is at least `windowDays` old. The
 *  address test is here as well as in sendNotificationEmail so an account
 *  mid-email-change does not spend its digest: claiming it below would stamp
 *  a week nobody was sent. */
export async function getDueDigestUsers(
  windowDays: number = CONFIG_POSTURE_DIGEST_WINDOW_DAYS,
): Promise<DueDigestUser[]> {
  const result = await pool.query<DueDigestUser>(
    `SELECT id, email, last_digest_sent_at, locale
     FROM users
     WHERE digest_email_enabled = true
       AND disabled_at IS NULL
       AND email_verified_at IS NOT NULL
       AND (last_digest_sent_at IS NULL OR last_digest_sent_at <= NOW() - make_interval(days => $1))
     ORDER BY id`,
    [windowDays],
  );
  return result.rows;
}

export interface SendWeeklyDigestsStats {
  candidates: number;
  sent: number;
  skippedNoSites: number;
  errors: number;
}

/**
 * One full pass: find who's due, build and send each digest, stamp
 * last_digest_sent_at. Exported directly (not just via the periodic
 * timer), same as scheduled-scans-worker.ts's runDueSchedules, so a
 * "force a run now" admin action has something to call.
 */
export async function sendWeeklyDigests(): Promise<SendWeeklyDigestsStats> {
  const stats: SendWeeklyDigestsStats = {
    candidates: 0,
    sent: 0,
    skippedNoSites: 0,
    errors: 0,
  };

  // deployment-wide kill switch, separate from FEATURE_EMAIL_NOTIFICATIONS
  // (which sendNotificationEmail below already checks) -- lets an admin
  // pause just this feature.
  if (!(await getSetting("POSTURE_DIGEST_ENABLED"))) return stats;

  const due = await getDueDigestUsers(CONFIG_POSTURE_DIGEST_WINDOW_DAYS);
  stats.candidates = due.length;
  if (due.length === 0) return stats;

  const now = new Date();

  for (const user of due) {
    try {
      const windowStart =
        user.last_digest_sent_at ??
        new Date(
          now.getTime() -
            CONFIG_POSTURE_DIGEST_WINDOW_DAYS * 24 * 60 * 60 * 1000,
        );
      const digest = await buildDigestForUser(user.id, windowStart);

      // Claim BEFORE sending, and only send if this pass won the claim.
      //
      // The stamp used to be a separate write after the send, so any failure
      // in between left the user still due: pool exhaustion on the update, a
      // connection reset, the process killed mid-loop. The tick runs every
      // six hours, so the same person received the same weekly digest again
      // on the next tick, and again, for as long as the write kept failing.
      // Nothing compensates, because this is the only place that column is
      // written. Two app instances on the same schedule had the same problem
      // for a different reason: both selected the same rows and both sent.
      //
      // The guarded UPDATE is the claim. Its WHERE repeats the due-ness test
      // from the candidate query, so exactly one caller can win it, and a
      // failure after this point costs the user one skipped week rather than
      // an unbounded number of duplicates. For email that is the right
      // direction to fail.
      const claimed = await pool.query(
        `UPDATE users SET last_digest_sent_at = $1
          WHERE id = $2
            AND (last_digest_sent_at IS NULL
                 OR last_digest_sent_at <= NOW() - make_interval(days => $3))
          RETURNING id`,
        [now, user.id, CONFIG_POSTURE_DIGEST_WINDOW_DAYS],
      );
      if (claimed.rowCount === 0) {
        // Another pass, or another instance, already took this one.
        stats.skippedNoSites++;
        continue;
      }

      if (digest) {
        // The recipient's language from the row already in hand, so the
        // digest costs no lookup per user. The builder writes the body in it
        // and returns it with the content, which is where the shell reads it.
        const emailContent = await postureDigestEmail(
          normalizeLocale(user.locale),
          digest,
        );
        await sendNotificationEmail({
          userId: user.id,
          userEmail: user.email,
          type: "posture_digest",
          emailContent,
        });
        stats.sent++;
      } else {
        stats.skippedNoSites++;
      }
    } catch (err) {
      stats.errors++;
      console.error(
        `[${APP_NAME}] Posture digest failed for user #${user.id}:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  return stats;
}

function formatStats(stats: SendWeeklyDigestsStats): string {
  return (
    `${stats.sent} sent, ${stats.skippedNoSites} skipped (no sites), ` +
    `${stats.errors} errored (of ${stats.candidates} due)`
  );
}

let activeDigestTimer: NodeJS.Timeout | null = null;

/**
 * Schedule a repeating pass over due posture digests. Same pattern as
 * lib/scanner/scheduled-scans-worker.ts's schedulePeriodicScheduledScans:
 * an in-process setInterval, unref'd so a pending pass never keeps the
 * process alive on SIGTERM, only fires in a long-lived deployment
 * (Node/Docker/self-hosted -- not serverless). Returns the timer handle so
 * callers can clearInterval on shutdown; a repeat call cancels any
 * previously scheduled timer first (prevents double-scheduling on hot
 * reload).
 */
export function schedulePeriodicPostureDigest(
  intervalMs: number = CONFIG_POSTURE_DIGEST_POLL_INTERVAL_MS,
): NodeJS.Timeout {
  if (activeDigestTimer) {
    clearInterval(activeDigestTimer);
  }
  const safeInterval =
    Number.isFinite(intervalMs) && intervalMs > 0
      ? intervalMs
      : CONFIG_POSTURE_DIGEST_POLL_INTERVAL_MS;

  const escalator = createFailureEscalator("posture_digest_worker_failing");
  activeDigestTimer = setInterval(async () => {
    try {
      const stats = await sendWeeklyDigests();
      if (stats.sent > 0 || stats.errors > 0) {
        console.log(
          `[${APP_NAME}] Posture digest worker: ${formatStats(stats)}`,
        );
      }
      // A pass only counts as a success if it accomplished something.
      //
      // sendWeeklyDigests catches per-user failures and counts them, so a pass
      // in which every single send threw returned normally and landed here,
      // resetting the consecutive-failure streak. The escalator's whole job is
      // to notice a run of failures, and it could never see one: the alert
      // written for "no weekly digest is going out" was unreachable for as
      // long as the outage lasted, because the outage itself produced the
      // successes that cleared it.
      //
      // Same rule the scheduled-scans worker uses: work was due, none of it
      // landed, and something errored. A pass with nothing due is still a
      // success, since there was nothing to fail at.
      if (stats.candidates > 0 && stats.sent === 0 && stats.errors > 0) {
        escalator.recordFailure(
          "Every posture digest is failing -- no weekly digest email has been sent across consecutive worker passes",
          { candidates: stats.candidates, errors: stats.errors },
        );
      } else {
        escalator.recordSuccess();
      }
    } catch (err) {
      console.error(`[${APP_NAME}] Posture digest worker pass failed:`, err);
      escalator.recordFailure(
        "The posture-digest worker is failing on every pass -- weekly digest emails are not being sent",
      );
    }
  }, safeInterval);
  activeDigestTimer.unref?.();
  return activeDigestTimer;
}

export function stopPeriodicPostureDigest(): void {
  if (activeDigestTimer) {
    clearInterval(activeDigestTimer);
    activeDigestTimer = null;
  }
}
