/**
 * The in-process background workers register() arms, and the one cleanup pass
 * it runs eagerly.
 *
 * Every setInterval here only fires in a long-lived deployment (Node, Docker,
 * self-hosted). On a serverless deployment the process does not live long
 * enough for any of them to tick, which is an accepted limitation: staff can
 * force a cleanup run from the admin UI (POST /api/v3/admin/cleanup), and the
 * scheduled-scan, digest, reverify and backup features are documented as
 * needing a long-running host.
 *
 * Each is scheduled inside its own try/catch: one worker failing to arm must
 * not stop the others or the boot.
 */

export async function runInitialCleanup(appName: string): Promise<void> {
  try {
    const { performDatabaseCleanup, formatCleanupStats } =
      await import("@/lib/database/cleanup");
    const stats = await performDatabaseCleanup();
    console.log(
      `[${appName}] Initial cleanup completed: ${formatCleanupStats(stats)}`,
    );
  } catch (cleanupError) {
    console.error(
      `[${appName}] Initial cleanup failed (non-fatal):`,
      cleanupError,
    );
  }
}

// The one worker with no stop function of its own: its schedule call hands the
// timer back instead.
let scheduledScansTimer: NodeJS.Timeout | undefined;

export async function startBackgroundWorkers(appName: string): Promise<void> {
  // Cleanup runs every CONFIG_DB_CLEANUP_INTERVAL_MS, five minutes as shipped.
  // The shortest meaningful user-facing TTL is email_2fa_codes (10 min), so a
  // 5-minute cadence keeps stale entries from lingering more than halfway
  // through their next scheduled run. The admin worker overview judges this
  // pass against the same constant (lib/admin/worker-registry.ts), so the timer
  // and the overview cannot be moved apart.
  try {
    const { schedulePeriodicCleanup } = await import("@/lib/database/cleanup");
    const { DB_CLEANUP_INTERVAL } = await import("@/lib/config/constants");
    schedulePeriodicCleanup(DB_CLEANUP_INTERVAL);
    console.log(
      `[${appName}] Scheduled periodic database cleanup (${DB_CLEANUP_INTERVAL / 60_000}min interval).`,
    );
  } catch (scheduleError) {
    console.error(
      `[${appName}] Failed to schedule periodic cleanup:`,
      scheduleError,
    );
  }

  // Backstop for the in-process scan watchdog. The same sweep runs once from
  // runBootSafetyNets, which only ever covered a scan orphaned by a PREVIOUS
  // process; a row orphaned by this one (a dispatch that threw before the
  // watchdog was armed, a watchdog whose own failure write was rejected) had
  // nothing to release it, and it holds one of the owner's concurrent-scan
  // slots for as long as it sits there. See lib/scanner/stale-scan-sweep.ts.
  try {
    const { schedulePeriodicStaleScanSweep } =
      await import("@/lib/scanner/stale-scan-sweep");
    schedulePeriodicStaleScanSweep();
    console.log(`[${appName}] Scheduled the stale-scan sweep.`);
  } catch (scheduleError) {
    console.error(
      `[${appName}] Failed to schedule the stale-scan sweep:`,
      scheduleError,
    );
  }

  // Polls scheduled_scans for anything due every
  // CONFIG_SCHEDULE_WORKER_POLL_INTERVAL_MS (2 min by default) rather than
  // trying to align exactly with each schedule's own frequency: the same "poll
  // on a short fixed cadence, not per-row timers" approach as the cleanup job.
  // See lib/scanner/scheduled-scans-worker.ts for the claim/concurrency design.
  try {
    const { schedulePeriodicScheduledScans } =
      await import("@/lib/scanner/scheduled-scans-worker");
    scheduledScansTimer = schedulePeriodicScheduledScans();
    console.log(`[${appName}] Scheduled the scheduled-scans worker.`);
  } catch (scheduleError) {
    console.error(
      `[${appName}] Failed to schedule the scheduled-scans worker:`,
      scheduleError,
    );
  }

  // The digest columns themselves (users.digest_email_enabled,
  // users.last_digest_sent_at, notification_preferences.email_posture_digest)
  // are a schema step now, not something this worker's start-up adds: they
  // used to be applied only here, so they existed on a booted database and on
  // no other path. See the posture-digest-columns step in
  // lib/database/schema/03-integrations.mjs.
  try {
    const { schedulePeriodicPostureDigest } =
      await import("@/lib/notifications/posture-digest");
    schedulePeriodicPostureDigest();
    console.log(`[${appName}] Scheduled the posture-digest worker.`);
  } catch (scheduleError) {
    console.error(
      `[${appName}] Failed to schedule the posture-digest worker:`,
      scheduleError,
    );
  }

  // On by default (DOMAIN_REVERIFY_ENABLED, see registry.ts): a safety
  // mechanism, not an opt-in convenience feature, unlike the scheduled-backup
  // worker below. Closes the gap where a verified domain that later changes
  // hands keeps the original account's active-probes permission forever.
  try {
    const { schedulePeriodicDomainReverify } =
      await import("@/lib/domains/reverify-worker");
    schedulePeriodicDomainReverify();
    console.log(`[${appName}] Scheduled the domain reverify worker.`);
  } catch (scheduleError) {
    console.error(
      `[${appName}] Failed to schedule the domain reverify worker:`,
      scheduleError,
    );
  }

  // Hourly: a key with an expiry gets one email a week before it stops
  // working. See lib/api/api-key-expiry.ts.
  try {
    const { schedulePeriodicApiKeyExpiryWarnings } =
      await import("@/lib/api/api-key-expiry");
    schedulePeriodicApiKeyExpiryWarnings();
    console.log(`[${appName}] Scheduled the API key expiry warnings.`);
  } catch (scheduleError) {
    console.error(
      `[${appName}] Failed to schedule the API key expiry warnings:`,
      scheduleError,
    );
  }

  // The watch reminder, the dormant note and the certificate expiry warnings.
  // Each message is claimed once in lifecycle_emails, so the cadence only sets
  // how soon it goes. See lib/notifications/lifecycle-mail.ts and cert-expiry.ts.
  try {
    const { schedulePeriodicLifecycleMail } =
      await import("@/lib/notifications/lifecycle-mail");
    schedulePeriodicLifecycleMail();
    console.log(`[${appName}] Scheduled the lifecycle mail worker.`);
  } catch (scheduleError) {
    console.error(
      `[${appName}] Failed to schedule the lifecycle mail worker:`,
      scheduleError,
    );
  }
  try {
    const { schedulePeriodicCertExpiryWarnings } =
      await import("@/lib/notifications/cert-expiry");
    schedulePeriodicCertExpiryWarnings();
    console.log(`[${appName}] Scheduled the certificate expiry warnings.`);
  } catch (scheduleError) {
    console.error(
      `[${appName}] Failed to schedule the certificate expiry warnings:`,
      scheduleError,
    );
  }
  // The one notice to accounts that only ever signed in with Google, removed
  // in 4.0. Claimed once per account like the lifecycle mail; the timer stops
  // itself once nobody is left. See lib/notifications/google-removed-notice.ts.
  try {
    const { schedulePeriodicGoogleRemovedNotice } =
      await import("@/lib/notifications/google-removed-notice");
    schedulePeriodicGoogleRemovedNotice();
    console.log(`[${appName}] Scheduled the Google sign-in removal notice.`);
  } catch (scheduleError) {
    console.error(
      `[${appName}] Failed to schedule the Google sign-in removal notice:`,
      scheduleError,
    );
  }

  // Mail that failed on our side (relay down, timeout, 4xx), sent again on a
  // backoff from its Email Logs row. See lib/email/retry-worker.ts.
  try {
    const { schedulePeriodicEmailRetries } =
      await import("@/lib/email/retry-worker");
    schedulePeriodicEmailRetries();
    console.log(`[${appName}] Scheduled the email retry worker.`);
  } catch (scheduleError) {
    console.error(
      `[${appName}] Failed to schedule the email retry worker:`,
      scheduleError,
    );
  }

  // Referral payouts, expiry and mail. Always armed, so turning
  // REFERRALS_ENABLED on takes effect on the next tick; each tick does nothing
  // while billing is off. See lib/referrals/worker.ts.
  try {
    const { schedulePeriodicReferralPass } =
      await import("@/lib/referrals/worker");
    schedulePeriodicReferralPass();
  } catch (scheduleError) {
    console.error(
      `[${appName}] Failed to schedule the referral pass:`,
      scheduleError,
    );
  }

  // The reminder before a free trial charges, every 15 minutes. Always armed;
  // each tick does nothing while billing is off. See
  // lib/billing/trial-reminders.ts.
  try {
    const { schedulePeriodicTrialReminders } =
      await import("@/lib/billing/trial-reminders");
    schedulePeriodicTrialReminders();
  } catch (scheduleError) {
    console.error(
      `[${appName}] Failed to schedule the trial reminders:`,
      scheduleError,
    );
  }

  // Badges as Discord roles, for the people who turned that on. Always armed;
  // each tick does nothing without DISCORD_BOT_TOKEN and DISCORD_GUILD_ID. See
  // lib/discord/roles.ts.
  try {
    const { schedulePeriodicDiscordRoles } =
      await import("@/lib/discord/roles");
    schedulePeriodicDiscordRoles();
  } catch (scheduleError) {
    console.error(
      `[${appName}] Failed to schedule the Discord role pass:`,
      scheduleError,
    );
  }

  // Off by default (SCHEDULED_BACKUP_ENABLED, see registry.ts): the timer is
  // always registered so flipping the setting on takes effect on the next tick
  // without a restart, same as posture digests above.
  try {
    const { schedulePeriodicBackup } =
      await import("@/lib/backup/scheduled-backup-worker");
    schedulePeriodicBackup();
    console.log(`[${appName}] Scheduled the periodic backup worker.`);
  } catch (scheduleError) {
    console.error(
      `[${appName}] Failed to schedule the periodic backup worker:`,
      scheduleError,
    );
  }

  // Always armed, hourly: each tick re-reads CHECK_RESEARCH_INTERVAL_HOURS
  // and does nothing while it is 0, so turning the schedule on needs no
  // restart. See lib/check-research/worker.ts.
  try {
    const { schedulePeriodicCheckResearch } =
      await import("@/lib/check-research/worker");
    schedulePeriodicCheckResearch();
  } catch (scheduleError) {
    console.error(
      `[${appName}] Failed to schedule the check research worker:`,
      scheduleError,
    );
  }

  // Not a timer: one pass that holds every stored instance check against
  // this release (an update, a rollback or a restore), turning off a copy a
  // built-in now ships. Not awaited; it never throws. See
  // lib/check-research/boot-pass.ts.
  void import("@/lib/check-research/boot-pass")
    .then(({ runInstanceCheckBootPass }) => runInstanceCheckBootPass())
    .catch((err) => {
      console.error(
        `[${appName}] Failed to start the instance check boot pass:`,
        err,
      );
    });
}

/**
 * Clear every timer startBackgroundWorkers armed, so a pass cannot start while
 * the process is draining. Each stop is on its own for the same reason each
 * schedule is: one failing must not leave the rest running.
 */
export async function stopBackgroundWorkers(appName: string): Promise<void> {
  clearInterval(scheduledScansTimer);
  const stops: Array<() => Promise<void>> = [
    async () => (await import("@/lib/database/cleanup")).stopPeriodicCleanup(),
    async () =>
      (
        await import("@/lib/scanner/stale-scan-sweep")
      ).stopPeriodicStaleScanSweep(),
    async () =>
      (
        await import("@/lib/notifications/posture-digest")
      ).stopPeriodicPostureDigest(),
    async () =>
      (
        await import("@/lib/domains/reverify-worker")
      ).stopPeriodicDomainReverify(),
    async () =>
      (
        await import("@/lib/backup/scheduled-backup-worker")
      ).stopPeriodicBackup(),
    async () =>
      (
        await import("@/lib/api/api-key-expiry")
      ).stopPeriodicApiKeyExpiryWarnings(),
    async () =>
      (
        await import("@/lib/notifications/lifecycle-mail")
      ).stopPeriodicLifecycleMail(),
    async () =>
      (
        await import("@/lib/notifications/cert-expiry")
      ).stopPeriodicCertExpiryWarnings(),
    async () =>
      (
        await import("@/lib/notifications/google-removed-notice")
      ).stopPeriodicGoogleRemovedNotice(),
    async () =>
      (await import("@/lib/email/retry-worker")).stopPeriodicEmailRetries(),
    async () =>
      (await import("@/lib/referrals/worker")).stopPeriodicReferralPass(),
    async () =>
      (
        await import("@/lib/billing/trial-reminders")
      ).stopPeriodicTrialReminders(),
    async () =>
      (await import("@/lib/discord/roles")).stopPeriodicDiscordRoles(),
    async () =>
      (await import("@/lib/check-research/worker")).stopPeriodicCheckResearch(),
  ];
  for (const stop of stops) {
    try {
      await stop();
    } catch (err) {
      console.error(`[${appName}] Failed to stop a background worker:`, err);
    }
  }
}
