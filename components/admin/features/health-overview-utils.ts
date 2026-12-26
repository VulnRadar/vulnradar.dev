// ADMIN HEALTH OVERVIEW: PURE VERDICT LOGIC
//
// AUDIT-014 qols-02: the panel's landing view was two StatBar rows of
// headcount aggregates (total users, total scans, 2FA enabled, ...). Every
// one of them is a plain COUNT that cannot indicate a fault, so there was no
// screen anywhere that answered "is anything wrong right now". The signals
// that CAN go red existed, but each was one nav click away and none was
// summarised: a backup that stopped running three weeks ago showed as a date
// the operator had to reason about, a queue that was backed up was only
// visible while the Scanner Queue tab was mounted.
//
// GET /api/v3/admin/health returns raw numbers only, exactly the way
// /api/v3/admin/queue-status does. The thresholds and the worst-first
// ordering live here, in a plain .ts file with no DOM and no React, for the
// same reason queue-status-utils.ts does: this project's Vitest runs in a
// bare node environment and esbuild cannot strip JSX out of a .tsx under
// this repo's "jsx": "preserve" tsconfig, so decision logic in a .tsx is
// logic that never gets a test.

import { fromEnglish } from "@/lib/i18n/from-english";
import adminSystem from "@/lib/i18n/messages/en/adminSystem.json";
import {
  ENGLISH_WORDS,
  STALE_PENDING_MS,
  STALE_RUNNING_MS,
  formatAgeMs,
  relativeWords,
  type AdminWords,
} from "./queue-status-utils";

export type HealthState = "ok" | "warn" | "crit" | "unknown";

/** One background worker as GET /api/v3/admin/health reports it. */
export interface WorkerHealth {
  event: string;
  label: string;
  /** How often it ticks, so "silent for N intervals" can be judged. */
  intervalMs: number;
  consecutiveFailures: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  /** When it last recorded anything, success or failure. Null: never. */
  updatedAt: string | null;
}

/**
 * A run of scans where a quarter of them failed inside the engine is a broken
 * scanner. Below MIN_SCAN_VOLUME_FOR_RATE the ratio is noise (one failure
 * out of three scans is 33% and means nothing), so the rate only escalates
 * to red once there is enough volume for it to mean something.
 *
 * "Failed" here means ENGINE failures only (lib/scanner/failure-kinds.ts's
 * ENGINE_FAILURE_KINDS, plus a legacy row with no kind). A user pressing
 * Cancel, a quota refusing a bulk batch and a target that was simply down all
 * end `failed` too, and counting them made a busy day look like an outage.
 * They are reported on the row, separately, and never feed the rate.
 */
export const FAILED_SCAN_RATE_CRIT = 0.25;
export const MIN_SCAN_VOLUME_FOR_RATE = 20;

/**
 * A worker that has failed this many ticks in a row is down, not unlucky. It
 * is the same threshold lib/admin/failure-escalation.ts pages on, so the
 * panel goes red at the moment the webhook would have fired.
 */
export const WORKER_FAILURE_CRIT = 3;

/**
 * A worker that has not recorded anything for this many of its own intervals
 * has stopped ticking. Three rather than two so a restart, a slow tick or a
 * single skipped pass does not flash amber.
 */
export const WORKER_STALE_INTERVALS = 3;

/**
 * Overdue schedules are already 30 minutes late by the time they are counted
 * (the route's cutoff). One this far behind is not a slow queue: the
 * scheduled-scans worker has not been running schedules for hours.
 */
export const OVERDUE_SCHEDULE_CRIT_MS = 6 * 60 * 60 * 1000;

/** Same shape of judgement for outbound mail: any failure is worth a look,
 *  a quarter of the last day's sends failing is a broken transport. */
export const FAILED_EMAIL_RATE_CRIT = 0.25;
export const MIN_EMAIL_VOLUME_FOR_RATE = 20;

/**
 * console.error is captured into system_error_logs (see
 * lib/database/error-log-capture.ts). A steady trickle is normal on a live
 * service; a burst is not. Amber on anything in the last hour so it is
 * visible, red once the hour's volume can no longer be read by hand.
 */
export const ERROR_LOG_HOURLY_CRIT = 25;

/**
 * Backups: red once the newest file is older than two scheduled intervals,
 * which is the first point at which "the timer is dead" is a better
 * explanation than "we are between runs". This is the row that would have
 * surfaced AUDIT-012#obs-02, a scheduled backup failing on every run while
 * still reporting success.
 */
export const BACKUP_STALE_INTERVALS_WARN = 1;
export const BACKUP_STALE_INTERVALS_CRIT = 2;

export interface HealthMetrics {
  /**
   * Each key is absent when the caller's role does not hold the permission
   * that owns it (so an ops account never sees support-ticket counts), and
   * null when the underlying query failed. Absent renders no row at all;
   * null renders an "unknown" row, because a health check that cannot answer
   * is not the same as one that answered "fine".
   */
  scanQueue?: {
    pending: number;
    running: number;
    oldestPendingAgeMs: number | null;
    oldestRunningAgeMs: number | null;
    completedLast24h: number;
    /** ENGINE failures only. The three counts below are the rest. */
    failedLast24h: number;
    /** Cancelled by the owner or by staff. */
    cancelledLast24h: number;
    /** Refused by a limit, or part of a batch that stopped before it ran. */
    refusedLast24h: number;
    /** The target was unreachable, timed out, failed TLS, redirected away or was blocked. */
    targetFailedLast24h: number;
  } | null;
  workers?: {
    /** False on a serverless host, where no worker ever ticks. */
    workersRun: boolean;
    rows: WorkerHealth[];
  } | null;
  overdueSchedules?: {
    workersRun: boolean;
    /** False when the FEATURE_SCHEDULED_SCANS switch is off. Absent means on. */
    scheduledScansEnabled?: boolean;
    count: number;
    oldestOverdueMs: number | null;
  } | null;
  backup?: {
    lastBackupAt: string | null;
    scheduledEnabled: boolean;
    intervalMs: number;
  } | null;
  errorLogs?: { lastHour: number } | null;
  email?: { failedLast24h: number; totalLast24h: number } | null;
  securityAlerts?: { unresolved: number; unresolvedSevere: number } | null;
  supportTickets?: { awaitingStaff: number; open: number } | null;
  staffInvites?: { pending: number; expired: number } | null;
  /** PaymentsHealth from lib/admin/revenue/read-model.ts. */
  payments?: {
    pastDue: number;
    /** Still past due after the attempt that should have cancelled it. */
    pastLimit: number;
    openDisputes: number;
    /** Open disputes whose response deadline is within three days. */
    disputesDueSoon: number;
    /** Payments in the last 30 days whose Stripe customer no account holds. */
    unmatched30d: number;
  } | null;
  /**
   * The v3 addresses an outside system reached in the last 30 days, most
   * recent first (lib/api/old-addresses.ts). Each moved in 4.0 and stops
   * answering when v3 retires.
   */
  oldAddresses?:
    | {
        who: string;
        where: string;
        from: string;
        to: string;
        lastUsedAt: string;
      }[]
    | null;
  generatedAt: string;
}

/** Everything GET /admin/health answers. */
export interface HealthReport extends HealthMetrics {
  /** From lib/database/pg-ssl.mjs. */
  databaseTls?: {
    encrypted: boolean;
    remote: boolean;
    warning: string | null;
  } | null;
  /** From lib/server/http-front.mjs. */
  proxyTrust?: { warning: string | null } | null;
}

/**
 * A fault in how the instance is configured. It has no tab to send anyone to,
 * so it is not a HealthRow, but it still counts: a header saying nothing needs
 * attention above a warning would contradict it.
 */
export interface HealthNotice {
  key: string;
  title: string;
  text: string;
}

export function buildHealthNotices(
  report: HealthReport | null,
  { t }: AdminWords = ENGLISH_WORDS,
): HealthNotice[] {
  const notices: HealthNotice[] = [];
  if (report?.databaseTls?.warning) {
    notices.push({
      key: "database-tls",
      title: t("health.notice.databaseTls"),
      text: report.databaseTls.warning,
    });
  }
  if (report?.proxyTrust?.warning) {
    notices.push({
      key: "proxy-trust",
      title: t("health.notice.proxyTrust"),
      text: report.proxyTrust.warning,
    });
  }
  return notices;
}

export interface HealthRow {
  key: string;
  label: string;
  /** The number itself, or a short duration. Rendered on its own. */
  value: string;
  /** One line saying what the number means and what to do about it. */
  detail: string;
  state: HealthState;
  /** Admin tab this row drills into, so a red row is one click from its owner. */
  tab: string;
}

const STATE_RANK: Record<HealthState, number> = {
  crit: 0,
  warn: 1,
  unknown: 2,
  ok: 3,
};

export function worseState(a: HealthState, b: HealthState): HealthState {
  return STATE_RANK[a] <= STATE_RANK[b] ? a : b;
}

/** Worst state across the list, for the coloured dot on the nav item. */
export function worstHealthState(rows: HealthRow[]): HealthState {
  return rows.reduce<HealthState>(
    (worst, row) => worseState(worst, row.state),
    "ok",
  );
}

function ageOf(iso: string | null): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.max(0, Date.now() - t);
}

function scanQueueRow(
  m: NonNullable<HealthMetrics["scanQueue"]>,
  { t, locale }: AdminWords,
): HealthRow {
  // Same verdict computeBackedUp makes on the Scanner Queue tab, split into
  // two levels: a stuck 'running' row is a scan that will never finish, a
  // slow 'pending' row is a backlog that may still drain on its own.
  const runningStuck =
    m.running > 0 && (m.oldestRunningAgeMs ?? 0) > STALE_RUNNING_MS;
  const pendingStale =
    m.pending > 0 && (m.oldestPendingAgeMs ?? 0) > STALE_PENDING_MS;
  const state: HealthState = runningStuck
    ? "crit"
    : pendingStale
      ? "warn"
      : "ok";
  const age =
    formatAgeMs(
      runningStuck ? m.oldestRunningAgeMs : m.oldestPendingAgeMs,
      locale,
    ) ?? "";
  return {
    key: "scan-queue",
    label: t("health.label.scanQueue"),
    value: t("health.value.queue", {
      pending: m.pending,
      running: m.running,
    }),
    detail: runningStuck
      ? t("health.detail.runningStuck", { age })
      : pendingStale
        ? t("health.detail.pendingStale", { age })
        : t("health.detail.queueFine"),
    state,
    tab: "queue-status",
  };
}

/**
 * The failed scans that are not the engine's doing, as a trailing sentence on
 * the failed-scans row. Said out loud rather than dropped: an operator who
 * sees "0 failed" beside a queue full of red rows needs to know where those
 * went.
 */
function notCountedSentence(
  m: NonNullable<HealthMetrics["scanQueue"]>,
  { t }: AdminWords,
): string {
  const parts: string[] = [];
  if (m.cancelledLast24h > 0) {
    parts.push(t("health.detail.cancelled", { count: m.cancelledLast24h }));
  }
  if (m.refusedLast24h > 0) {
    parts.push(t("health.detail.refused", { count: m.refusedLast24h }));
  }
  if (m.targetFailedLast24h > 0) {
    parts.push(t("health.detail.atTarget", { count: m.targetFailedLast24h }));
  }
  if (parts.length === 0) return "";
  const list = parts.join(t("queue.listSeparator"));
  return ` ${t("health.detail.notCounted", { list })}`;
}

function failedScansRow(
  m: NonNullable<HealthMetrics["scanQueue"]>,
  words: AdminWords,
): HealthRow {
  const { t } = words;
  // The denominator is what the engine either finished or broke on. A cancel,
  // a refusal and a down target are in neither, so they cannot dilute the
  // rate any more than they can inflate it.
  const total = m.completedLast24h + m.failedLast24h;
  const rate = total > 0 ? m.failedLast24h / total : 0;
  const state: HealthState =
    m.failedLast24h === 0
      ? "ok"
      : total >= MIN_SCAN_VOLUME_FOR_RATE && rate >= FAILED_SCAN_RATE_CRIT
        ? "crit"
        : "warn";
  const headline =
    m.failedLast24h === 0
      ? total === 0
        ? t("health.detail.noScans")
        : t("health.detail.allFinished", { count: m.completedLast24h })
      : t("health.detail.engineFailed", {
          failed: m.failedLast24h,
          total,
          percent: Math.round(rate * 100),
        });
  return {
    key: "failed-scans",
    label: t("health.label.failedScans"),
    value: String(m.failedLast24h),
    detail: `${headline}${notCountedSentence(m, words)}`,
    state,
    tab: "queue-status",
  };
}

export interface WorkerVerdict {
  state: HealthState;
  /** One sentence naming the problem, or null for a worker with nothing wrong. */
  problem: string | null;
}

function endWithPeriod(text: string): string {
  const t = text.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

/**
 * One worker's verdict. Red at WORKER_FAILURE_CRIT failures in a row, amber
 * once it has been silent for WORKER_STALE_INTERVALS of its own intervals.
 *
 * A worker with no row at all has never recorded a tick on this database. That
 * is the normal state of a fresh install and of a serverless host, so it is
 * not judged: a stalled timer is a worker that DID tick and then stopped. A
 * worker that cannot arm at all is logged at boot, which the error-log row
 * already catches.
 */
export function workerVerdict(
  w: WorkerHealth,
  { t, locale }: AdminWords = ENGLISH_WORDS,
): WorkerVerdict {
  if (w.consecutiveFailures >= WORKER_FAILURE_CRIT) {
    const values = { label: w.label, count: w.consecutiveFailures };
    return {
      state: "crit",
      problem: w.lastError
        ? t("health.detail.workerFailedWith", {
            ...values,
            error: endWithPeriod(w.lastError),
          })
        : t("health.detail.workerFailed", values),
    };
  }
  const silentFor = ageOf(w.updatedAt);
  if (
    silentFor !== null &&
    w.intervalMs > 0 &&
    silentFor > w.intervalMs * WORKER_STALE_INTERVALS
  ) {
    return {
      state: "warn",
      problem: t("health.detail.workerSilent", {
        label: w.label,
        age: formatAgeMs(silentFor, locale) ?? "",
        interval: formatAgeMs(w.intervalMs, locale) ?? "",
      }),
    };
  }
  return { state: "ok", problem: null };
}

function workersRow(
  m: NonNullable<HealthMetrics["workers"]>,
  words: AdminWords,
): HealthRow {
  const { t } = words;
  const base = {
    key: "workers",
    label: t("health.label.workers"),
    tab: "error-logs",
  };
  if (!m.workersRun) {
    return {
      ...base,
      value: t("health.value.notApplicable"),
      detail: t("health.detail.serverlessWorkers"),
      state: "ok",
    };
  }
  const name = fromEnglish(adminSystem.health.workerNames, (key) =>
    t(`health.workerNames.${key as string}`),
  );
  const rows = m.rows.map((w) => ({ ...w, label: name(w.label) }));
  const verdicts = rows.map((w) => ({ w, v: workerVerdict(w, words) }));
  const crit = verdicts.filter((x) => x.v.state === "crit");
  const warn = verdicts.filter((x) => x.v.state === "warn");
  const reporting = m.rows.filter((w) => w.updatedAt !== null).length;
  const state: HealthState =
    crit.length > 0 ? "crit" : warn.length > 0 ? "warn" : "ok";
  if (state !== "ok") {
    const problems = [...crit, ...warn].map((x) => x.v.problem);
    return {
      ...base,
      value: t("health.value.workersAttention", {
        count: problems.length,
        total: m.rows.length,
      }),
      detail: problems.join(" "),
      state,
    };
  }
  const silent = rows.filter((w) => w.updatedAt === null);
  return {
    ...base,
    value: t("health.value.workersReporting", {
      count: reporting,
      total: m.rows.length,
    }),
    detail:
      silent.length === 0
        ? t("health.detail.workersAllTicked")
        : t("health.detail.workersNotYet", {
            names: silent.map((w) => w.label).join(t("queue.listSeparator")),
            count: silent.length,
          }),
    state,
  };
}

function overdueSchedulesRow(
  m: NonNullable<HealthMetrics["overdueSchedules"]>,
  { t, locale }: AdminWords,
): HealthRow {
  const base = {
    key: "overdue-schedules",
    label: t("health.label.overdueSchedules"),
    tab: "queue-status",
  };
  if (!m.workersRun) {
    return {
      ...base,
      value: t("health.value.notApplicable"),
      detail: t("health.detail.serverlessSchedules"),
      state: "ok",
    };
  }
  if (m.scheduledScansEnabled === false) {
    return {
      ...base,
      value: t("health.value.switchedOff"),
      detail: t("health.detail.schedulesOff"),
      state: "ok",
    };
  }
  const state: HealthState =
    m.count === 0
      ? "ok"
      : (m.oldestOverdueMs ?? 0) >= OVERDUE_SCHEDULE_CRIT_MS
        ? "crit"
        : "warn";
  return {
    ...base,
    value: String(m.count),
    detail:
      m.count === 0
        ? t("health.detail.schedulesOnTime")
        : m.oldestOverdueMs !== null
          ? t("health.detail.overdueOldest", {
              count: m.count,
              age: formatAgeMs(m.oldestOverdueMs, locale) ?? "",
            })
          : t("health.detail.overdue", { count: m.count }),
    state,
  };
}

function backupRow(
  m: NonNullable<HealthMetrics["backup"]>,
  { t, locale }: AdminWords,
): HealthRow {
  const base = {
    key: "backup",
    label: t("health.label.backup"),
    tab: "backup",
  };
  const ageMs = ageOf(m.lastBackupAt);
  if (ageMs === null) {
    return {
      ...base,
      value: t("health.value.never"),
      detail: m.scheduledEnabled
        ? t("health.detail.backupNoneScheduled")
        : t("health.detail.backupNone"),
      state: m.scheduledEnabled ? "crit" : "warn",
    };
  }
  const age = formatAgeMs(ageMs, locale) ?? t("health.value.unknown");
  if (!m.scheduledEnabled) {
    // Nothing is promising a cadence, so an old file is a fact rather than a
    // fault. Printed as an age instead of a raw date so the operator is not
    // doing the staleness arithmetic themselves, which is the specific thing
    // the Backups tab made them do.
    return {
      ...base,
      value: age,
      detail: t("health.detail.backupManual"),
      state: "ok",
    };
  }
  const intervals = m.intervalMs > 0 ? ageMs / m.intervalMs : 0;
  const state: HealthState =
    intervals >= BACKUP_STALE_INTERVALS_CRIT
      ? "crit"
      : intervals >= BACKUP_STALE_INTERVALS_WARN
        ? "warn"
        : "ok";
  return {
    ...base,
    value: age,
    detail:
      state === "ok"
        ? t("health.detail.backupWithin")
        : t("health.detail.backupOld", { count: Math.floor(intervals) }),
    state,
  };
}

function errorLogsRow(
  m: NonNullable<HealthMetrics["errorLogs"]>,
  { t }: AdminWords,
): HealthRow {
  const state: HealthState =
    m.lastHour === 0
      ? "ok"
      : m.lastHour >= ERROR_LOG_HOURLY_CRIT
        ? "crit"
        : "warn";
  return {
    key: "error-logs",
    label: t("health.label.errorLogs"),
    value: String(m.lastHour),
    detail:
      m.lastHour === 0
        ? t("health.detail.noErrors")
        : t("health.detail.errorsCaptured", { count: m.lastHour }),
    state,
    tab: "error-logs",
  };
}

function emailRow(
  m: NonNullable<HealthMetrics["email"]>,
  { t }: AdminWords,
): HealthRow {
  const rate = m.totalLast24h > 0 ? m.failedLast24h / m.totalLast24h : 0;
  const state: HealthState =
    m.failedLast24h === 0
      ? "ok"
      : m.totalLast24h >= MIN_EMAIL_VOLUME_FOR_RATE &&
          rate >= FAILED_EMAIL_RATE_CRIT
        ? "crit"
        : "warn";
  return {
    key: "email",
    label: t("health.label.email"),
    value: String(m.failedLast24h),
    detail:
      m.failedLast24h === 0
        ? t("health.detail.emailAllSent", { count: m.totalLast24h })
        : t("health.detail.emailFailed", {
            failed: m.failedLast24h,
            total: m.totalLast24h,
          }),
    state,
    tab: "email-logs",
  };
}

function securityAlertsRow(
  m: NonNullable<HealthMetrics["securityAlerts"]>,
  { t }: AdminWords,
): HealthRow {
  const state: HealthState =
    m.unresolved === 0 ? "ok" : m.unresolvedSevere > 0 ? "crit" : "warn";
  return {
    key: "security-alerts",
    label: t("health.label.securityAlerts"),
    value: String(m.unresolved),
    detail:
      m.unresolved === 0
        ? t("health.detail.alertsAllResolved")
        : m.unresolvedSevere > 0
          ? m.unresolvedSevere === m.unresolved
            ? m.unresolved === 1
              ? t("health.detail.alertsSevereOne")
              : t("health.detail.alertsSevereAll")
            : t("health.detail.alertsSevereSome", {
                count: m.unresolvedSevere,
              })
          : t("health.detail.alertsLow"),
    state,
    tab: "security-alerts",
  };
}

function supportTicketsRow(
  m: NonNullable<HealthMetrics["supportTickets"]>,
  { t }: AdminWords,
): HealthRow {
  return {
    key: "support-tickets",
    label: t("health.label.supportTickets"),
    value: String(m.awaitingStaff),
    detail:
      m.awaitingStaff === 0
        ? t("health.detail.ticketsNone", { open: m.open })
        : t("health.detail.ticketsWaiting", {
            waiting: m.awaitingStaff,
            open: m.open,
          }),
    state: m.awaitingStaff === 0 ? "ok" : "warn",
    tab: "support-tickets",
  };
}

function staffInvitesRow(
  m: NonNullable<HealthMetrics["staffInvites"]>,
  { t }: AdminWords,
): HealthRow {
  const state: HealthState = m.expired > 0 ? "warn" : "ok";
  return {
    key: "staff-invites",
    label: t("health.label.staffInvites"),
    value: t("health.value.invitesPending", { count: m.pending }),
    detail:
      m.expired > 0
        ? t("health.detail.invitesExpired", { count: m.expired })
        : m.pending === 0
          ? t("health.detail.invitesNone")
          : t("health.detail.invitesWaiting"),
    state,
    tab: "admins",
  };
}

/**
 * Crit for what has a deadline or means money went astray: an account the
 * two-strike rule should already have cancelled, a dispute due within three
 * days, a payment that matched no account. Warn for ordinary dunning and an
 * open dispute with time left.
 */
function paymentsRow(
  m: NonNullable<HealthMetrics["payments"]>,
  { t }: AdminWords,
): HealthRow {
  const base = {
    key: "payments",
    label: t("health.label.payments"),
    value: t("health.value.pastDue", { count: m.pastDue }),
    tab: "billing-overview",
  };
  const say = (state: HealthState, key: string, count: number): HealthRow => ({
    ...base,
    state,
    detail: t(`health.detail.${key}`, { count: Number(count) }),
  });
  if (m.pastLimit > 0) return say("crit", "paymentsPastLimit", m.pastLimit);
  if (m.disputesDueSoon > 0) {
    return say("crit", "paymentsDueSoon", m.disputesDueSoon);
  }
  if (m.unmatched30d > 0) {
    return say("crit", "paymentsUnmatched", m.unmatched30d);
  }
  if (m.pastDue > 0) return say("warn", "paymentsPastDue", m.pastDue);
  if (m.openDisputes > 0) {
    return say("warn", "paymentsDisputes", m.openDisputes);
  }
  return { ...base, state: "ok", detail: t("health.detail.paymentsFine") };
}

/**
 * Amber, never red: the old address still works until v3 retires, and the fix
 * is in somebody else's console, but it has a deadline.
 */
function oldAddressesRow(
  m: NonNullable<HealthMetrics["oldAddresses"]>,
  { t, locale }: AdminWords,
): HealthRow {
  const base = {
    key: "old-addresses",
    label: t("health.label.oldAddresses"),
    value: t("health.value.inUse", { count: m.length }),
    tab: "api-key-versions",
  };
  if (m.length === 0) {
    return { ...base, state: "ok", detail: t("health.detail.oldNone") };
  }
  const [latest] = m;
  const others = m.length - 1;
  const used = t("health.detail.oldUsed", {
    who: latest.who,
    from: latest.from,
    when: relativeWords(new Date(latest.lastUsedAt), locale),
    where: latest.where,
    to: latest.to,
  });
  return {
    ...base,
    state: "warn",
    detail:
      others > 0
        ? `${used} ${t("health.detail.oldOthers", { count: others })}`
        : used,
  };
}

function unknownRow(
  key: string,
  labelKey: string,
  tab: string,
  { t }: AdminWords,
): HealthRow {
  return {
    key,
    label: t(`health.label.${labelKey}`),
    value: t("health.value.unavailable"),
    detail: t("health.detail.unreadable"),
    state: "unknown",
    tab,
  };
}

/**
 * Turns the raw metric payload into the rendered status list, worst first.
 * `updateAvailable` comes from the updater status the panel already fetches
 * on load for the nav dot, so it costs no extra request.
 */
export function buildHealthRows(
  metrics: HealthMetrics | null,
  extra?: { updateAvailable?: boolean; words?: AdminWords },
): HealthRow[] {
  const words = extra?.words ?? ENGLISH_WORDS;
  const rows: HealthRow[] = [];
  if (metrics) {
    if (metrics.scanQueue !== undefined) {
      if (metrics.scanQueue === null) {
        rows.push(unknownRow("scan-queue", "scanQueue", "queue-status", words));
        rows.push(
          unknownRow("failed-scans", "failedScans", "queue-status", words),
        );
      } else {
        rows.push(scanQueueRow(metrics.scanQueue, words));
        rows.push(failedScansRow(metrics.scanQueue, words));
      }
    }
    if (metrics.workers !== undefined) {
      rows.push(
        metrics.workers === null
          ? unknownRow("workers", "workers", "error-logs", words)
          : workersRow(metrics.workers, words),
      );
    }
    if (metrics.overdueSchedules !== undefined) {
      rows.push(
        metrics.overdueSchedules === null
          ? unknownRow(
              "overdue-schedules",
              "overdueSchedules",
              "queue-status",
              words,
            )
          : overdueSchedulesRow(metrics.overdueSchedules, words),
      );
    }
    if (metrics.backup !== undefined) {
      rows.push(
        metrics.backup === null
          ? unknownRow("backup", "backup", "backup", words)
          : backupRow(metrics.backup, words),
      );
    }
    if (metrics.errorLogs !== undefined) {
      rows.push(
        metrics.errorLogs === null
          ? unknownRow("error-logs", "errorLogs", "error-logs", words)
          : errorLogsRow(metrics.errorLogs, words),
      );
    }
    if (metrics.email !== undefined) {
      rows.push(
        metrics.email === null
          ? unknownRow("email", "email", "email-logs", words)
          : emailRow(metrics.email, words),
      );
    }
    if (metrics.securityAlerts !== undefined) {
      rows.push(
        metrics.securityAlerts === null
          ? unknownRow(
              "security-alerts",
              "securityAlerts",
              "security-alerts",
              words,
            )
          : securityAlertsRow(metrics.securityAlerts, words),
      );
    }
    if (metrics.supportTickets !== undefined) {
      rows.push(
        metrics.supportTickets === null
          ? unknownRow(
              "support-tickets",
              "supportTickets",
              "support-tickets",
              words,
            )
          : supportTicketsRow(metrics.supportTickets, words),
      );
    }
    if (metrics.staffInvites !== undefined) {
      rows.push(
        metrics.staffInvites === null
          ? unknownRow("staff-invites", "staffInvites", "admins", words)
          : staffInvitesRow(metrics.staffInvites, words),
      );
    }
    if (metrics.payments !== undefined) {
      rows.push(
        metrics.payments === null
          ? unknownRow("payments", "payments", "billing-overview", words)
          : paymentsRow(metrics.payments, words),
      );
    }
    if (metrics.oldAddresses !== undefined) {
      rows.push(
        metrics.oldAddresses === null
          ? unknownRow(
              "old-addresses",
              "oldAddresses",
              "api-key-versions",
              words,
            )
          : oldAddressesRow(metrics.oldAddresses, words),
      );
    }
  }
  if (extra?.updateAvailable) {
    rows.push({
      key: "updater",
      label: words.t("health.label.updater"),
      value: words.t("health.value.updateAvailable"),
      detail: words.t("health.detail.updater"),
      state: "warn",
      tab: "updater",
    });
  }
  // Worst first, then stable by insertion order within a state so the list
  // does not reshuffle between polls when nothing has changed.
  return rows
    .map((row, index) => ({ row, index }))
    .sort(
      (a, b) =>
        STATE_RANK[a.row.state] - STATE_RANK[b.row.state] || a.index - b.index,
    )
    .map((entry) => entry.row);
}

/**
 * Every optional metric key buildHealthRows reads. The permission filter on
 * the route decides which of them a given role actually receives, so this is
 * the ceiling rather than the count any one operator sees.
 */
export const HEALTH_CHECK_KEYS = [
  "scanQueue",
  "workers",
  "overdueSchedules",
  "backup",
  "errorLogs",
  "email",
  "securityAlerts",
  "supportTickets",
  "staffInvites",
  "payments",
  "oldAddresses",
] as const;

/**
 * How many rows the health list reserves while it is waiting.
 *
 * Run through buildHealthRows rather than typed next to it: the skeleton in
 * components/admin/shared/skeleton.tsx said eight in a comment while the card's
 * own pre-fetch state passed six, so the route drew eight rows, the card
 * redrew six, and the real list then arrived at eight again. scanQueue emits
 * two rows on its own, which is exactly the sort of detail a hand-typed count
 * gets wrong. `updateAvailable` is left off: a ninth row only exists on a
 * deployment with a pending release, so reserving it would be wrong far more
 * often than right.
 */
const ALL_CHECKS_UNKNOWN: HealthMetrics = { generatedAt: "" };
for (const key of HEALTH_CHECK_KEYS) ALL_CHECKS_UNKNOWN[key] = null;

export const HEALTH_ROW_COUNT = buildHealthRows(ALL_CHECKS_UNKNOWN).length;

/** "2 minutes ago" for the "as of" line under the list. */
export function formatGeneratedAt(iso: string | null, locale = "en"): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return relativeWords(d, locale);
}
