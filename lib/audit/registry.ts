/**
 * Every event the audit log can hold: the staff actions of
 * lib/admin/audit-actions.ts (and the legacy names older rows carry) plus the
 * platform events below, which record what the system and outside services
 * changed. The registry is the only source of labels, severity, area, the
 * metadata schema and the sentence; a row stores the event name and the
 * structured facts, never wording it would need to keep in step.
 *
 * Client-safe (no server imports): the admin panel renders from it.
 *
 * Platform events record changes of state and decisions, never ticks: a
 * healthy worker pass writes nothing. Each one starts with `pending` until
 * the work that emits it lands; tests/repo/audit-emitters.test.ts holds the
 * two in step.
 */
import {
  AUDIT_ACTIONS,
  KNOWN_AUDIT_ACTIONS,
  type AuditAction,
  type AuditActionDef,
} from "@/lib/admin/audit-actions";
import type {
  AuditActorKind,
  AuditEventDef,
  AuditFieldSpec,
  AuditSeverity,
} from "./events";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const str = (max: number) => ({ type: "string", max }) as const;
const host = { type: "string", max: 253, as: "host" } as const;
const num = { type: "number" } as const;
const bool = { type: "boolean" } as const;
const strings = (max: number) => ({ type: "list", of: "string", max }) as const;
const counts = { type: "counts" } as const;
const version = str(32);
const stripeEventId = str(64);

const apiKeyFields = { keyPrefix: str(16), name: str(64), reason: str(100) };

export const PLATFORM_AUDIT_EVENTS = {
  "boot.started": {
    subsystem: "boot",
    actors: ["system"],
    severity: "info",
    label: "App Started",
    sentence: "Started version {appVersion}",
    fields: {
      appVersion: version,
      engineVersion: version,
      schemaVersion: version,
      previousVersion: version,
      maintenanceEnv: bool,
      pausedSwitches: strings(20),
    },
    archive: false,
  },
  "boot.version_changed": {
    subsystem: "boot",
    actors: ["system"],
    severity: "info",
    label: "Version Changed",
    sentence: "Upgraded from {from} to {to}",
    fields: { from: version, to: version },
    archive: false,
  },
  "boot.schema_changed": {
    subsystem: "boot",
    actors: ["system"],
    severity: "info",
    label: "Schema Changed",
    sentence: "Applied schema steps: {steps}",
    fields: { steps: strings(20) },
    archive: false,
  },
  "boot.schema_step_failed": {
    subsystem: "boot",
    actors: ["system"],
    severity: "warning",
    label: "Schema Step Failed",
    sentence: "Schema step {step} failed",
    fields: { step: str(100), message: str(200) },
    dedupe: { windowMs: HOUR, by: ["step"] },
    archive: false,
  },
  "boot.backfill_applied": {
    subsystem: "boot",
    actors: ["system"],
    severity: "info",
    label: "Backfill Applied",
    sentence: "Backfill {name} updated {count} rows",
    fields: { name: str(100), count: num },
    dedupe: { windowMs: HOUR, by: ["name"] },
    archive: false,
  },
  "boot.super_admin_bootstrapped": {
    subsystem: "boot",
    actors: ["system"],
    severity: "critical",
    label: "Super Admin Bootstrapped",
    sentence: "Made the first account the super admin",
    archive: false,
  },
  "boot.sequences_repaired": {
    subsystem: "boot",
    actors: ["system"],
    severity: "info",
    label: "Sequences Repaired",
    sentence: "Repaired the id sequences of {tables}",
    fields: { tables: strings(20) },
    archive: false,
  },
  "migrate.applied": {
    subsystem: "boot",
    actors: ["system"],
    severity: "info",
    label: "Migration Applied",
    sentence: "Migrated the database from {from} to {to}",
    fields: { from: version, to: version, durationMs: num },
    archive: false,
  },

  "worker.failing": {
    subsystem: "workers",
    actors: ["system"],
    severity: "warning",
    label: "Worker Failing",
    sentence: "The {worker} worker is failing",
    fields: { worker: str(64), consecutiveFailures: num, lastError: str(200) },
    targetType: "worker",
    archive: false,
  },
  "worker.recovered": {
    subsystem: "workers",
    actors: ["system"],
    severity: "info",
    label: "Worker Recovered",
    sentence: "The {worker} worker recovered after {failedRuns} failed runs",
    fields: { worker: str(64), failedRuns: num },
    targetType: "worker",
    archive: false,
  },
  // Info by default; the alert's own severity raises it.
  "alert.raised": {
    subsystem: "alerts",
    actors: ["system"],
    severity: "info",
    label: "Alert Raised",
    sentence: "Raised the {alertEvent} alert",
    fields: {
      alertEvent: str(64),
      message: str(200),
      delivered: bool,
      reason: str(100),
    },
    targetType: "alert",
    dedupe: { windowMs: 10 * MINUTE, by: ["alertEvent", "targetUserId"] },
    archive: false,
  },
  "schedule.deactivated": {
    subsystem: "scans",
    actors: ["system"],
    severity: "warning",
    label: "Schedule Turned Off",
    sentence: "Turned off scheduled scan {scheduleId}: {reason}",
    fields: { scheduleId: num, reason: str(100) },
    targetType: "schedule",
    dedupe: { windowMs: HOUR, by: ["scheduleId"] },
    subjectVisible: true,
    archive: false,
  },
  "schedule.run_failed": {
    subsystem: "scans",
    actors: ["system"],
    severity: "info",
    label: "Scheduled Run Failed",
    sentence: "Scheduled scan {scheduleId} failed: {failureKind}",
    fields: { scheduleId: num, failureKind: str(64), streak: num },
    targetType: "schedule",
    dedupe: { windowMs: HOUR, by: ["scheduleId"] },
    subjectVisible: true,
    archive: false,
  },
  "retention.pruned": {
    subsystem: "retention",
    actors: ["system"],
    severity: "info",
    label: "Expired Rows Removed",
    sentence: "Removed expired rows",
    fields: { counts, archivedAuditRows: num },
    dedupe: { windowMs: HOUR, by: [] },
    archive: false,
  },
  "browser.session_reclaimed": {
    subsystem: "browser",
    actors: ["system"],
    severity: "info",
    label: "Browser Sessions Reclaimed",
    sentence: "Reclaimed {count} browser sessions",
    fields: { count: num, seconds: num },
    archive: false,
  },

  "domain.reverify_downgraded": {
    subsystem: "domains",
    actors: ["system"],
    severity: "warning",
    label: "Domain Verification Lapsed",
    sentence: "Verification of {domain} lapsed: {reason}",
    fields: { domainId: num, domain: host, reason: str(100) },
    targetType: "domain",
    dedupe: { windowMs: HOUR, by: ["domainId"] },
    subjectVisible: true,
    archive: false,
  },
  "domain.verified": {
    subsystem: "domains",
    actors: ["user"],
    severity: "info",
    label: "Domain Verified",
    sentence: "Verified {domain}",
    fields: { domainId: num, domain: host },
    targetType: "domain",
    subjectVisible: true,
    archive: false,
  },
  "domain.block_created": {
    subsystem: "domains",
    actors: ["user"],
    severity: "info",
    label: "Domain Blocked",
    sentence: "Blocked scans of {domain}",
    fields: { domain: host },
    subjectVisible: true,
    archive: false,
  },
  "domain.block_lifted": {
    subsystem: "domains",
    actors: ["user"],
    severity: "info",
    label: "Domain Block Lifted",
    sentence: "Lifted the scan block on {domain}",
    fields: { domain: host },
    subjectVisible: true,
    archive: false,
  },
  "domain.scans_unpublished": {
    subsystem: "domains",
    actors: ["user"],
    severity: "warning",
    label: "Domain Scans Unpublished",
    sentence: "Unpublished {count} scans of {domain}",
    fields: { domain: host, action: str(32), count: num },
    archive: false,
  },

  "backup.completed": {
    subsystem: "backups",
    actors: ["system"],
    severity: "info",
    label: "Backup Completed",
    sentence: "Backup {jobId} completed",
    fields: {
      jobId: str(64),
      trigger: str(32),
      durationMs: num,
      sizeBytes: num,
    },
    targetType: "job",
    archive: false,
  },
  "backup.failed": {
    subsystem: "backups",
    actors: ["system"],
    severity: "critical",
    label: "Backup Failed",
    sentence: "Backup {jobId} failed",
    fields: { jobId: str(64), trigger: str(32), error: str(200) },
    targetType: "job",
    archive: false,
  },
  "backup.restored": {
    subsystem: "backups",
    actors: ["system"],
    severity: "warning",
    label: "Backup Restored",
    sentence: "Restored the backup {file}",
    fields: { file: str(200), rowsRestored: num },
    archive: false,
  },
  "updater.completed": {
    subsystem: "updates",
    actors: ["system"],
    severity: "info",
    label: "Update Completed",
    sentence: "Updated from {from} to {to}",
    fields: { jobId: str(64), from: version, to: version },
    targetType: "job",
    archive: false,
  },
  "updater.failed": {
    subsystem: "updates",
    actors: ["system"],
    severity: "critical",
    label: "Update Failed",
    sentence: "The update failed at {step}",
    fields: { jobId: str(64), step: str(64), error: str(200) },
    targetType: "job",
    archive: false,
  },
  "updater.signature_skipped": {
    subsystem: "updates",
    actors: ["system"],
    severity: "warning",
    label: "Signature Check Skipped",
    sentence: "Installed {tag} without checking its signature: {reason}",
    fields: { jobId: str(64), tag: str(64), reason: str(100) },
    targetType: "job",
    archive: false,
  },
  "updater.release_available": {
    subsystem: "updates",
    actors: ["system"],
    severity: "info",
    label: "Release Available",
    sentence: "Version {version} is available",
    fields: { version },
    dedupe: { windowMs: HOUR, by: ["version"] },
    archive: false,
  },

  "billing.subscription_started": {
    subsystem: "subscriptions",
    actors: ["integration"],
    severity: "info",
    label: "Subscription Started",
    sentence: "Subscribed to {plan}",
    fields: { plan: str(32), interval: str(16), stripeEventId },
    targetType: "stripe_event",
    dedupe: { windowMs: HOUR, by: ["stripeEventId"] },
    subjectVisible: true,
    archive: false,
  },
  "billing.plan_changed": {
    subsystem: "subscriptions",
    actors: ["integration"],
    severity: "info",
    label: "Plan Changed",
    sentence: "Changed plan from {from} to {to}",
    fields: { from: str(32), to: str(32), stripeEventId },
    targetType: "stripe_event",
    dedupe: { windowMs: HOUR, by: ["stripeEventId"] },
    subjectVisible: true,
    archive: false,
  },
  "billing.subscription_canceled": {
    subsystem: "subscriptions",
    actors: ["integration"],
    severity: "info",
    label: "Subscription Canceled",
    sentence: "Canceled the {previousPlan} subscription",
    fields: { previousPlan: str(32), stripeEventId },
    targetType: "stripe_event",
    dedupe: { windowMs: HOUR, by: ["stripeEventId"] },
    subjectVisible: true,
    archive: false,
  },
  "billing.payment_failed": {
    subsystem: "subscriptions",
    actors: ["integration"],
    severity: "warning",
    label: "Payment Failed",
    sentence: "A payment for {plan} failed",
    fields: {
      plan: str(32),
      amountCents: num,
      currency: str(8),
      pastDue: bool,
      stripeEventId,
    },
    targetType: "stripe_event",
    dedupe: { windowMs: HOUR, by: ["stripeEventId"] },
    subjectVisible: true,
    archive: false,
  },
  "billing.refunded": {
    subsystem: "subscriptions",
    actors: ["integration"],
    severity: "warning",
    label: "Payment Refunded",
    sentence: "Refunded {amountCents} cents in {currency}",
    fields: {
      amountCents: num,
      currency: str(8),
      partial: bool,
      credits: counts,
      stripeEventId,
    },
    targetType: "stripe_event",
    dedupe: { windowMs: HOUR, by: ["stripeEventId"] },
    subjectVisible: true,
    archive: false,
  },
  "billing.dispute_opened": {
    subsystem: "subscriptions",
    actors: ["integration"],
    severity: "critical",
    label: "Dispute Opened",
    sentence: "A payment was disputed: {reason}",
    fields: {
      reason: str(64),
      amountCents: num,
      currency: str(8),
      stripeEventId,
    },
    targetType: "stripe_event",
    dedupe: { windowMs: HOUR, by: ["stripeEventId"] },
    archive: false,
  },
  // The sender's address goes in the ip_address column, passed by the caller.
  "billing.webhook_signature_invalid": {
    subsystem: "subscriptions",
    actors: ["integration"],
    severity: "warning",
    label: "Webhook Signature Invalid",
    sentence: "Refused a Stripe webhook with a bad signature",
    dedupe: { windowMs: 5 * MINUTE, by: [] },
    archive: false,
  },
  "billing.webhook_failed": {
    subsystem: "subscriptions",
    actors: ["integration"],
    severity: "critical",
    label: "Webhook Failed",
    sentence: "Failed to handle the Stripe event {eventType}",
    fields: { eventType: str(64), stripeEventId },
    targetType: "stripe_event",
    dedupe: { windowMs: HOUR, by: ["stripeEventId"] },
    archive: false,
  },

  // The trial ledger (trial_claims). Ids and the plan only: the claim's
  // hashes never leave the table.
  "billing.trial_started": {
    subsystem: "subscriptions",
    actors: ["integration"],
    severity: "info",
    label: "Trial Started",
    sentence: "Started a free trial of {plan}",
    fields: { claimId: num, plan: str(32), stripeEventId },
    targetType: "stripe_event",
    dedupe: { windowMs: HOUR, by: ["stripeEventId"] },
    subjectVisible: true,
    archive: false,
  },
  "billing.trial_reminded": {
    subsystem: "subscriptions",
    actors: ["system"],
    severity: "info",
    label: "Trial Reminder Sent",
    sentence: "Sent the reminder that the {plan} trial is ending",
    fields: { claimId: num, plan: str(32) },
    subjectVisible: true,
    archive: false,
  },
  "billing.trial_converted": {
    subsystem: "subscriptions",
    actors: ["integration"],
    severity: "info",
    label: "Trial Converted",
    sentence: "The {plan} trial became a paid subscription",
    fields: { claimId: num, plan: str(32), stripeEventId },
    targetType: "stripe_event",
    dedupe: { windowMs: HOUR, by: ["stripeEventId"] },
    subjectVisible: true,
    archive: false,
  },
  "billing.trial_canceled": {
    subsystem: "subscriptions",
    actors: ["integration"],
    severity: "info",
    label: "Trial Canceled",
    sentence: "Canceled the {plan} trial before it ends",
    fields: { claimId: num, plan: str(32), stripeEventId },
    targetType: "stripe_event",
    dedupe: { windowMs: HOUR, by: ["stripeEventId"] },
    subjectVisible: true,
    archive: false,
  },
  "billing.trial_ended": {
    subsystem: "subscriptions",
    actors: ["integration"],
    severity: "info",
    label: "Trial Ended",
    sentence: "The {plan} trial ended without a payment",
    fields: { claimId: num, plan: str(32), stripeEventId },
    targetType: "stripe_event",
    dedupe: { windowMs: HOUR, by: ["stripeEventId"] },
    subjectVisible: true,
    archive: false,
  },
  "billing.trial_refused": {
    subsystem: "subscriptions",
    actors: ["user"],
    severity: "info",
    label: "Trial Refused",
    sentence: "Refused a free trial of {plan}: {reason}",
    fields: { reason: str(40), plan: str(32) },
    subjectVisible: true,
    archive: false,
  },

  // The referral ledger (lib/referrals). The target is always the referrer,
  // whose credit moved; the referee is never named, not even by id (RF11).
  "referral.converted": {
    subsystem: "subscriptions",
    actors: ["integration"],
    severity: "info",
    label: "Referral Converted",
    sentence: "Referral {referralId} converted on a {plan} payment",
    fields: {
      referralId: num,
      plan: str(32),
      interval: str(16),
      rewardCents: num,
      onHold: bool,
      stripeEventId,
    },
    archive: false,
  },
  "referral.rejected": {
    subsystem: "subscriptions",
    actors: ["system", "integration"],
    severity: "info",
    label: "Referral Rejected",
    sentence: "Referral {referralId} did not qualify: {reason}",
    fields: { referralId: num, reason: str(40), stripeEventId },
    archive: false,
  },
  "referral.payout_paid": {
    subsystem: "subscriptions",
    actors: ["system"],
    severity: "info",
    label: "Referral Credit Paid",
    sentence:
      "Paid {amountCents} cents of referral credit for referral {referralId}",
    fields: {
      referralId: num,
      amountCents: num,
      balanceTransactionId: str(64),
    },
    subjectVisible: true,
    archive: false,
  },
  "referral.reversed": {
    subsystem: "subscriptions",
    actors: ["integration"],
    severity: "warning",
    label: "Referral Reversed",
    sentence:
      "Reversed referral {referralId} ({reason}) and clawed back {clawbackCents} cents",
    fields: {
      referralId: num,
      reason: str(40),
      clawbackCents: num,
      stripeEventId,
    },
    subjectVisible: true,
    archive: false,
  },
  "referral.credit_expired": {
    subsystem: "subscriptions",
    actors: ["system"],
    severity: "info",
    label: "Referral Credit Expired",
    sentence:
      "Removed {amountCents} cents of unspent referral credit for referral {referralId}",
    fields: { referralId: num, amountCents: num },
    subjectVisible: true,
    archive: false,
  },

  "security.login_locked": {
    subsystem: "security",
    actors: ["system"],
    severity: "warning",
    label: "Sign-In Locked",
    sentence: "Locked sign-in after repeated failures for {window}",
    fields: { window: str(32) },
    dedupe: { windowMs: HOUR, by: ["targetUserId"] },
    subjectVisible: true,
    archive: false,
  },
  "security.two_factor_locked": {
    subsystem: "security",
    actors: ["system"],
    severity: "warning",
    label: "Two-Factor Locked",
    sentence: "Locked {method} two-factor after repeated failures",
    fields: { method: str(32) },
    dedupe: { windowMs: HOUR, by: ["targetUserId"] },
    subjectVisible: true,
    archive: false,
  },
  "security.reauth_failed": {
    subsystem: "security",
    actors: ["staff", "user"],
    severity: "warning",
    label: "Password Check Failed",
    sentence: "Failed the password check for {gate}",
    fields: { gate: str(64) },
    dedupe: { windowMs: 5 * MINUTE, by: ["adminId"] },
    archive: false,
  },
  // The offending address goes in the ip_address column; metadata holds the
  // bucket's class, never its key.
  "security.rate_limit_burst": {
    subsystem: "security",
    actors: ["system"],
    severity: "info",
    label: "Rate Limit Burst",
    sentence: "Blocked {blocked} requests in the {bucket} limit",
    fields: { bucket: str(64), blocked: num, windowSeconds: num },
    dedupe: { windowMs: 10 * MINUTE, by: ["bucket", "ip"] },
    archive: false,
  },
  "security.alert_raised": {
    subsystem: "security",
    actors: ["system"],
    severity: "warning",
    label: "Security Alert Raised",
    sentence: "Raised a {alertType} security alert",
    fields: { alertId: num, alertType: str(64) },
    targetType: "alert",
    subjectVisible: true,
    archive: false,
  },

  // Filed under scans: the "badges" subsystem is the staff profile badges an
  // admin awards, and an embeddable badge publishes a scan's result.
  "badge.options_changed": {
    subsystem: "scans",
    actors: ["user"],
    severity: "info",
    targetType: "badge",
    label: "Badge Options Changed",
    sentence: "Changed the badge for {host} from {before} to {after}",
    fields: {
      host,
      // A preset name, "custom", or "legacy" for no saved options.
      before: str(16),
      after: str(16),
      // The canonical option JSON, never the token.
      beforeOptions: str(200),
      afterOptions: str(200),
    },
    subjectVisible: true,
    archive: false,
  },

  // Instance checks the boot pass turned off (lib/check-research/boot-pass.ts).
  // A superseded copy is a release catching up, so info; a copy set aside for
  // review stopped running without anyone choosing it, so a warning.
  "check_research.superseded": {
    subsystem: "scans",
    actors: ["system"],
    severity: "info",
    label: "Instance Check Superseded",
    sentence: "Turned off {checkId}: version {appVersion} ships {builtInId}",
    fields: {
      checkId: str(120),
      cveIds: strings(10),
      builtInId: str(120),
      appVersion: version,
      reason: str(200),
    },
    archive: false,
  },
  "check_research.needs_review": {
    subsystem: "scans",
    actors: ["system"],
    severity: "warning",
    label: "Instance Check Needs Review",
    sentence: "Turned off {checkId} for review: {reason}",
    fields: {
      checkId: str(120),
      cveIds: strings(10),
      builtInId: str(120),
      appVersion: version,
      reason: str(200),
    },
    archive: false,
  },
  // One research pass ending (lib/check-research/worker.ts). System for a
  // scheduled run, the admin who started it for a manual one. A run that
  // failed outright, or lost a source, is a warning.
  "check_research.run_finished": {
    subsystem: "scans",
    actors: ["system", "staff"],
    severity: "info",
    label: "Check Research Finished",
    sentence:
      "Check research run {runId} finished {status}: {advisoriesSeen} advisories, {draftsCreated} drafts, {proposalsCreated} proposals",
    fields: {
      runId: num,
      trigger: str(16),
      status: str(16),
      advisoriesSeen: num,
      draftsCreated: num,
      proposalsCreated: num,
      // The AI tokens the run spent. Not named for tokens: the redactor
      // drops any key that looks like a credential.
      spent: num,
      failedSources: strings(10),
      error: str(200),
    },
    archive: false,
  },
  "api_key.created": {
    subsystem: "api_keys",
    actors: ["user"],
    severity: "info",
    label: "API Key Created",
    sentence: "Created the API key {keyPrefix}",
    fields: apiKeyFields,
    targetType: "api_key",
    subjectVisible: true,
    archive: false,
  },
  "api_key.revoked": {
    subsystem: "api_keys",
    actors: ["user"],
    severity: "info",
    label: "API Key Revoked",
    sentence: "Revoked the API key {keyPrefix}",
    fields: apiKeyFields,
    targetType: "api_key",
    subjectVisible: true,
    archive: false,
  },
  "api_key.rotated": {
    subsystem: "api_keys",
    actors: ["user"],
    severity: "info",
    label: "API Key Rotated",
    sentence: "Rotated the API key {keyPrefix}",
    fields: apiKeyFields,
    targetType: "api_key",
    subjectVisible: true,
    archive: false,
  },
  "api_key.binding_reset": {
    subsystem: "api_keys",
    actors: ["user"],
    severity: "info",
    label: "API Key Binding Reset",
    sentence: "Reset the binding of the API key {keyPrefix}",
    fields: apiKeyFields,
    targetType: "api_key",
    subjectVisible: true,
    archive: false,
  },
  "api_key.bulk_revoked": {
    subsystem: "api_keys",
    actors: ["system"],
    severity: "warning",
    label: "API Keys Revoked",
    sentence: "Revoked {count} API keys: {reason}",
    fields: { count: num, reason: str(100) },
    subjectVisible: true,
    archive: false,
  },
  "config.incident_switch_changed": {
    subsystem: "system",
    actors: ["staff"],
    severity: "warning",
    label: "Incident Switch Changed",
    sentence: "Changed {switch} from {from} to {to}",
    fields: { switch: str(64), from: str(32), to: str(32) },
    targetType: "setting",
    archive: false,
  },
  "ai.credentials_refused": {
    subsystem: "ai",
    actors: ["integration"],
    severity: "critical",
    label: "AI Credentials Refused",
    sentence: "The AI provider refused the credentials for {feature}",
    fields: { feature: str(32), status: num, host },
    dedupe: { windowMs: 15 * MINUTE, by: ["feature"] },
    archive: false,
  },
  "ai.provider_failed": {
    subsystem: "ai",
    actors: ["integration"],
    severity: "warning",
    label: "AI Provider Failed",
    sentence: "The AI provider failed for {feature}: {kind}",
    fields: { feature: str(32), status: num, kind: str(32), host },
    dedupe: { windowMs: 15 * MINUTE, by: ["feature", "kind"] },
    archive: false,
  },
  "email.relay_failing": {
    subsystem: "email",
    actors: ["system"],
    severity: "warning",
    label: "Email Relay Failing",
    sentence: "Email delivery is failing",
    fields: { template: str(64), smtpCode: num, errorCode: str(32) },
    archive: false,
  },
  "email.relay_recovered": {
    subsystem: "email",
    actors: ["system"],
    severity: "info",
    label: "Email Relay Recovered",
    sentence: "Email delivery recovered after {failedSends} failed sends",
    fields: { failedSends: num },
    archive: false,
  },
  "browser.session_started": {
    subsystem: "browser",
    actors: ["user"],
    severity: "info",
    label: "Browser Session Started",
    sentence: "Started a browser session",
    fields: { seconds: num, reason: str(64) },
    archive: false,
  },
  "browser.session_ended": {
    subsystem: "browser",
    actors: ["user"],
    severity: "info",
    label: "Browser Session Ended",
    sentence: "Ended a browser session after {seconds} seconds",
    fields: { seconds: num, reason: str(64) },
    archive: false,
  },
  // Warning when the account was staff: the call raises it.
  "account.self_deleted": {
    subsystem: "status",
    actors: ["user"],
    severity: "info",
    label: "Account Self-Deleted",
    sentence: "Deleted their own account",
    fields: { wasStaff: bool },
    archive: false,
  },
  // Written by the writer itself (lib/audit/queue.ts) when it had to drop rows.
  "audit.dropped": {
    subsystem: "audit",
    actors: ["system"],
    severity: "warning",
    label: "Audit Events Dropped",
    sentence: "Dropped {count} audit events: {reason}",
    fields: { count: num, reason: str(64) },
    archive: false,
  },
} as const satisfies Record<string, AuditEventDef>;

export type PlatformAuditEventName = keyof typeof PLATFORM_AUDIT_EVENTS;
export type AuditEventName = AuditAction | PlatformAuditEventName;

type FieldsOf<N> = N extends PlatformAuditEventName
  ? (typeof PLATFORM_AUDIT_EVENTS)[N] extends {
      fields: infer F extends Readonly<Record<string, AuditFieldSpec>>;
    }
    ? F
    : Record<never, never>
  : Record<never, never>;

type FieldValue<F> = F extends { type: "string" }
  ? string
  : F extends { type: "number" }
    ? number
    : F extends { type: "boolean" }
      ? boolean
      : F extends { type: "list"; of: "number" }
        ? number[]
        : F extends { type: "list" }
          ? string[]
          : F extends { type: "counts" }
            ? Record<string, number>
            : never;

/** The metadata an event may carry. A key it does not declare is a type error. */
export type AuditMetadata<N extends AuditEventName> = {
  [K in keyof FieldsOf<N>]?: FieldValue<FieldsOf<N>[K]>;
};

/** The actor kinds an event allows. */
export type AuditActorOf<N extends AuditEventName> =
  N extends PlatformAuditEventName
    ? (typeof PLATFORM_AUDIT_EVENTS)[N]["actors"][number]
    : N extends AuditAction
      ? (typeof AUDIT_ACTIONS)[N] extends { actor: "user" }
        ? "user"
        : "staff"
      : never;

/**
 * The two setting names that carry structured facts, so the panel does not
 * have to recover a diff from an English sentence. The flag is `masked`, not
 * `secret`: the redactor drops any key named like a credential.
 */
const SETTING_CHANGE_FIELDS = {
  key: str(64),
  from: str(200),
  to: str(200),
  masked: bool,
} as const;

/** Which instance check a check research action was about. */
const INSTANCE_CHECK_FIELDS = {
  checkId: str(120),
  cveIds: strings(10),
  product: str(100),
} as const;

const STAFF_ERA_FIELDS: Readonly<
  Record<string, Readonly<Record<string, AuditFieldSpec>>>
> = {
  system_setting_changed: SETTING_CHANGE_FIELDS,
  system_setting_reset: SETTING_CHANGE_FIELDS,
  "check_research.draft_requested": {
    ...INSTANCE_CHECK_FIELDS,
    advisoryId: str(120),
  },
  // An update or retire proposal also names the check it changed.
  "check_research.approved": {
    ...INSTANCE_CHECK_FIELDS,
    targetCheckId: str(120),
  },
  // The names of the fields changed; the values are in the row's details.
  "check_research.edited": {
    ...INSTANCE_CHECK_FIELDS,
    fields: strings(10),
  },
  "check_research.enabled": INSTANCE_CHECK_FIELDS,
  "check_research.disabled": INSTANCE_CHECK_FIELDS,
  "check_research.rejected": INSTANCE_CHECK_FIELDS,
  "check_research.deleted": INSTANCE_CHECK_FIELDS,
  "check_research.exported": INSTANCE_CHECK_FIELDS,
};

function staffEraDef(name: string, def: AuditActionDef): AuditEventDef {
  return {
    ...(Object.prototype.hasOwnProperty.call(STAFF_ERA_FIELDS, name)
      ? { fields: STAFF_ERA_FIELDS[name] }
      : {}),
    subsystem: def.category,
    actors: [def.actor ?? "staff"],
    severity:
      def.tone === "destructive" || def.tone === "high" ? "warning" : "info",
    label: def.label,
    sentence: def.verb,
    // A user's own team changes and authenticated scans are not a record of
    // staff power over an account: they retire on the event windows (D4).
    archive: (def.actor ?? "staff") === "staff",
  };
}

/**
 * The definition of any name a row can carry: a staff action, a legacy name
 * or a platform event. Null for a name nothing registered.
 */
export function getAuditEventDef(name: string): AuditEventDef | null {
  if (Object.prototype.hasOwnProperty.call(PLATFORM_AUDIT_EVENTS, name)) {
    return PLATFORM_AUDIT_EVENTS[name as PlatformAuditEventName];
  }
  if (Object.prototype.hasOwnProperty.call(KNOWN_AUDIT_ACTIONS, name)) {
    return staffEraDef(name, KNOWN_AUDIT_ACTIONS[name]);
  }
  return null;
}

export function isPlatformAuditEvent(
  name: string,
): name is PlatformAuditEventName {
  return Object.prototype.hasOwnProperty.call(PLATFORM_AUDIT_EVENTS, name);
}

const SEVERITY_RANK: Record<AuditSeverity, number> = {
  info: 0,
  warning: 1,
  critical: 2,
};

/** The louder of the two: a call may raise an event's severity, never lower it. */
export function raiseSeverity(
  base: AuditSeverity,
  requested: AuditSeverity | undefined,
): AuditSeverity {
  return requested && SEVERITY_RANK[requested] > SEVERITY_RANK[base]
    ? requested
    : base;
}

/** The kind a row is filed under: the caller's when the event allows it. */
export function resolveActorKind(
  def: AuditEventDef,
  requested: AuditActorKind | undefined,
): AuditActorKind {
  return requested && def.actors.includes(requested)
    ? requested
    : def.actors[0];
}
