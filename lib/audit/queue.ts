/**
 * The bounded buffer system and integration rows wait in before
 * lib/audit/record.ts writes them as one multi-row INSERT.
 *
 * Their volume is set by the app rather than by a person clicking, so a
 * failing dependency could produce one per request. The buffer keeps that
 * from becoming one INSERT per request or an unbounded array: at most
 * QUEUE_MAX rows, at most RATE_PER_MINUTE `info` rows admitted a minute, and
 * when it is full the oldest `info` row goes first and a `critical` one never
 * does. Every row it turns away is counted, and the writer records the count
 * as one `audit.dropped` row, so a gap in the log says it is one.
 *
 * State lives on globalThis (lib/runtime/global-singleton.ts): Next bundles
 * this module once per layer, and two queues would each flush half.
 */
import type { AuditActorKind, AuditSeverity, AuditSubsystem } from "./events";
import { globalSingleton } from "@/lib/runtime/global-singleton";

/** One admin_audit_log row, in the column order of the INSERT. */
export interface AuditRow {
  admin_id: number | null;
  target_user_id: number | null;
  action: string;
  details: string | null;
  ip_address: string | null;
  actor_kind: AuditActorKind;
  subsystem: AuditSubsystem;
  severity: AuditSeverity;
  actor_label: string | null;
  target_type: string | null;
  target_ref: string | null;
  request_id: string | null;
  metadata: Record<string, unknown> | null;
}

export const FLUSH_MS = 1000;
export const FLUSH_AT = 50;
/** Rows per statement: 13 parameters each, far under Postgres's 65,535. */
export const BATCH_MAX = 100;
export const QUEUE_MAX = 1000;
export const RATE_PER_MINUTE = 200;

interface QueueState {
  rows: AuditRow[];
  dropped: number;
  droppedReason: string | null;
  droppedTotal: number;
  rateStart: number;
  rateCount: number;
}

const freshState = (): QueueState => ({
  rows: [],
  dropped: 0,
  droppedReason: null,
  droppedTotal: 0,
  rateStart: 0,
  rateCount: 0,
});

const state = globalSingleton("vulnradar.audit.queue", freshState);

function drop(reason: string): void {
  state.dropped += 1;
  state.droppedTotal += 1;
  state.droppedReason = reason;
}

function admitInfo(now: number): boolean {
  if (now - state.rateStart >= 60_000) {
    state.rateStart = now;
    state.rateCount = 0;
  }
  state.rateCount += 1;
  return state.rateCount <= RATE_PER_MINUTE;
}

/** Queue a row. False when it was turned away (and counted). */
export function pushAuditRow(row: AuditRow, now = Date.now()): boolean {
  if (row.severity === "info" && !admitInfo(now)) {
    drop("rate_limited");
    return false;
  }
  if (state.rows.length >= QUEUE_MAX) {
    let victim = state.rows.findIndex((r) => r.severity === "info");
    if (victim < 0 && row.severity !== "info") {
      victim = state.rows.findIndex((r) => r.severity === "warning");
    }
    if (victim >= 0) {
      state.rows.splice(victim, 1);
      drop("queue_full");
    } else if (row.severity !== "critical") {
      drop("queue_full");
      return false;
    }
    // A critical row with only critical rows ahead of it is kept anyway:
    // losing one is worse than a queue a few rows over its size.
  }
  state.rows.push(row);
  return true;
}

export function takeAuditBatch(max = BATCH_MAX): AuditRow[] {
  return state.rows.splice(0, max);
}

export function queuedAuditRows(): number {
  return state.rows.length;
}

/** The rows turned away since the last call, for the `audit.dropped` row. */
export function takeDroppedAuditRows(): {
  count: number;
  reason: string;
} | null {
  if (state.dropped === 0) return null;
  const taken = { count: state.dropped, reason: state.droppedReason ?? "" };
  state.dropped = 0;
  state.droppedReason = null;
  return taken;
}

export function droppedAuditRowsTotal(): number {
  return state.droppedTotal;
}

export function _resetAuditQueueForTests(): void {
  Object.assign(state, freshState());
}
