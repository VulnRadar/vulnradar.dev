/**
 * The audit writer: the one place that INSERTs into admin_audit_log.
 *
 *   recordAuditEvent  awaitable. A row with an acting account (staff or user)
 *                     is one direct INSERT, so a route that awaits it and then
 *                     reads the table sees it. System and integration rows go
 *                     to the queue.
 *   emitAuditEvent    synchronous, a push onto the queue. For workers and hot
 *                     paths.
 *   flushAuditEvents  writes what is queued; the shutdown sequence awaits it.
 *
 * Neither ever throws into its caller. The writer used to: a failed INSERT
 * after the work had committed answered 500 for a staff invite that had been
 * accepted, sent the staff SSO callback to its failure page with the session
 * already made, and in the updater and backup routes would have left the
 * job's single-flight slot taken until a restart. A failure now is counted,
 * logged at most once a minute, and shown by getAuditWriterStats(). The one
 * exception is a caller's bug: in development and tests a metadata key the
 * event does not declare throws, so it is found before it ships.
 *
 * Which columns exist is read from information_schema (once a minute), not
 * assumed: during a rolling deploy, or against a database an older image
 * created, the event columns may be missing, and then a row with an account
 * is written in the five-column form every version understands and a row
 * without one is skipped. A row without an acting account is also skipped
 * while admin_id is still NOT NULL, which is only the case on a database the
 * fk-admin-audit-log-admin-id boot step has not reached yet.
 */
import type { PoolClient } from "pg";
import pool from "@/lib/database/db";
import { hostRunsWorkers } from "@/lib/admin/worker-registry";
import { currentRequestId } from "@/lib/database/request-context";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import type { AuditActorKind, AuditSeverity } from "./events";
import {
  getAuditEventDef,
  isPlatformAuditEvent,
  raiseSeverity,
  resolveActorKind,
  type AuditActorOf,
  type AuditEventName,
  type AuditMetadata,
} from "./registry";
import {
  redactEmailsInDetails,
  renderAuditSentence,
  sanitiseAuditMetadata,
  scrubAuditText,
} from "./redact";
import {
  BATCH_MAX,
  FLUSH_AT,
  FLUSH_MS,
  droppedAuditRowsTotal,
  pushAuditRow,
  queuedAuditRows,
  takeAuditBatch,
  takeDroppedAuditRows,
  type AuditRow,
} from "./queue";

export interface AuditEventInput<N extends AuditEventName = AuditEventName> {
  event: N;
  /** Defaults to the event's first allowed kind. */
  actor?: AuditActorOf<N>;
  /** The acting account. Null for system and integration rows. */
  adminId?: number | null;
  /** Who acted when no account did (worker.cleanup, stripe). */
  actorLabel?: string | null;
  targetUserId?: number | null;
  /** The non-user target; its kind is the event's targetType. */
  targetRef?: string | number | null;
  /** The sentence. Without one a platform event's sentence is generated. */
  details?: string | null;
  ip?: string | null;
  /** Raises the event's severity, never lowers it. */
  severity?: AuditSeverity;
  metadata?: AuditMetadata<N>;
  /** The user whose session a staff member acted through. */
  impersonating?: number;
}

/** One cap per column, the widths in lib/database/schema/01-core.mjs. */
const ACTOR_LABEL_MAX = 120;
const TARGET_REF_MAX = 120;
const REQUEST_ID_MAX = 64;
const IP_MAX = 45;

/** How long a read of which columns exist is trusted. */
const CAPABILITY_TTL_MS = 60_000;
const LOG_EVERY_MS = 60_000;
const DEDUPE_MAX_KEYS = 500;

const COLUMNS = [
  "admin_id",
  "target_user_id",
  "action",
  "details",
  "ip_address",
  "actor_kind",
  "subsystem",
  "severity",
  "actor_label",
  "target_type",
  "target_ref",
  "request_id",
  "metadata",
] as const satisfies readonly (keyof AuditRow)[];

/** What a database that predates the event columns can take. */
const LEGACY_COLUMNS = COLUMNS.slice(0, 5);

interface Capabilities {
  until: number;
  eventColumns: boolean;
  adminIdNullable: boolean;
}

interface WriterState {
  capabilities: Capabilities | null;
  timer: ReturnType<typeof setTimeout> | null;
  flushSoon: boolean;
  flushing: Promise<void> | null;
  inline: Set<Promise<unknown>>;
  failed: number;
  skipped: number;
  skipNoted: boolean;
  lastError: string | null;
  lastLoggedAt: number;
  dedupe: Map<string, { until: number; suppressed: number }>;
}

const freshState = (): WriterState => ({
  capabilities: null,
  timer: null,
  flushSoon: false,
  flushing: null,
  inline: new Set(),
  failed: 0,
  skipped: 0,
  skipNoted: false,
  lastError: null,
  lastLoggedAt: 0,
  dedupe: new Map(),
});

const state = globalSingleton("vulnradar.audit.writer", freshState);

const strict = () => process.env.NODE_ENV !== "production";

function clip(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined || value === "") return null;
  return value.slice(0, max);
}

/**
 * The row an input becomes, or null for a name nothing registered. The
 * request id is read here, at call time: by the time a queued row is flushed
 * the request is over.
 */
export function buildAuditRow(input: AuditEventInput): AuditRow | null {
  const def = getAuditEventDef(input.event);
  if (!def) return null;
  const metadata = sanitiseAuditMetadata(def.fields, input.metadata, {
    strict: strict(),
  });
  const withExtras =
    input.impersonating === undefined
      ? metadata
      : { ...metadata, impersonating: input.impersonating };

  const targetRef = input.targetRef ?? null;
  const details =
    input.details ??
    (isPlatformAuditEvent(input.event)
      ? renderAuditSentence(def.sentence, withExtras)
      : null);

  return {
    admin_id: input.adminId ?? null,
    target_user_id: input.targetUserId ?? null,
    action: input.event,
    details: redactEmailsInDetails(details),
    ip_address: clip(input.ip, IP_MAX),
    actor_kind: resolveActorKind(
      def,
      input.actor as AuditActorKind | undefined,
    ),
    subsystem: def.subsystem,
    severity: raiseSeverity(def.severity, input.severity),
    actor_label: clip(
      input.actorLabel ? scrubAuditText(input.actorLabel) : null,
      ACTOR_LABEL_MAX,
    ),
    target_type: targetRef !== null ? (def.targetType ?? null) : null,
    target_ref: clip(
      targetRef !== null ? scrubAuditText(String(targetRef)) : null,
      TARGET_REF_MAX,
    ),
    request_id: clip(currentRequestId(), REQUEST_ID_MAX),
    metadata: withExtras,
  };
}

/**
 * Whether the registry's dedupe window holds this row back. The first one in
 * a window passes; the first one after it carries how many were held back.
 */
function dedupe(row: AuditRow, input: AuditEventInput): boolean {
  const rule = getAuditEventDef(row.action)?.dedupe;
  if (!rule) return true;
  const now = Date.now();
  const special: Record<string, unknown> = {
    targetUserId: row.target_user_id,
    adminId: row.admin_id,
    ip: row.ip_address,
  };
  const key = [
    row.action,
    ...rule.by.map((field) =>
      JSON.stringify(
        field in special
          ? special[field]
          : (input.metadata as Record<string, unknown> | undefined)?.[field],
      ),
    ),
  ].join("|");
  const entry = state.dedupe.get(key);
  if (entry && now < entry.until) {
    entry.suppressed += 1;
    return false;
  }
  if (entry?.suppressed) {
    row.metadata = { ...row.metadata, suppressed: entry.suppressed };
  }
  state.dedupe.delete(key);
  if (state.dedupe.size >= DEDUPE_MAX_KEYS) {
    for (const [k, v] of state.dedupe) {
      if (v.until <= now) state.dedupe.delete(k);
    }
    // Still full: forget the oldest window rather than grow.
    if (state.dedupe.size >= DEDUPE_MAX_KEYS) {
      state.dedupe.delete(state.dedupe.keys().next().value as string);
    }
  }
  state.dedupe.set(key, { until: now + rule.windowMs, suppressed: 0 });
  return true;
}

async function capabilities(): Promise<Capabilities> {
  const now = Date.now();
  if (state.capabilities && state.capabilities.until > now) {
    return state.capabilities;
  }
  let found: Capabilities;
  try {
    const { rows } = await pool.query<{
      column_name: string;
      is_nullable: string;
    }>(
      // The table name is a parameter so this read is never mistaken for a
      // write by anything matching statements on the name.
      `SELECT column_name, is_nullable FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = $1
          AND column_name IN ('admin_id', 'actor_kind', 'metadata')`,
      ["admin_audit_log"],
    );
    const column = (name: string) =>
      (rows ?? []).find((r) => r?.column_name === name);
    found = {
      until: now + CAPABILITY_TTL_MS,
      eventColumns: Boolean(column("actor_kind") && column("metadata")),
      adminIdNullable: column("admin_id")?.is_nullable === "YES",
    };
  } catch {
    // Nothing to learn from a database that cannot answer: the five-column
    // form is the one every version takes. Asked again on the next write.
    return { until: 0, eventColumns: false, adminIdNullable: false };
  }
  state.capabilities = found;
  return found;
}

function noteFailure(err: unknown, rows: AuditRow[] | number): void {
  const count = typeof rows === "number" ? rows : rows.length;
  // Which events, so the log says what is missing from the audit trail.
  const names =
    typeof rows === "number"
      ? ""
      : ` (${[...new Set(rows.map((row) => row.action))].slice(0, 5).join(", ")})`;
  state.failed += count;
  const message = err instanceof Error ? err.message : String(err);
  state.lastError = scrubAuditText(message).slice(0, 200);
  const now = Date.now();
  if (now - state.lastLoggedAt >= LOG_EVERY_MS) {
    state.lastLoggedAt = now;
    // The message only: a pg error's detail repeats the failing row.
    console.error(
      `[audit] Failed to write ${count} audit row(s)${names}: ${state.lastError}`,
    );
  }
}

function insertStatement(
  columns: readonly (keyof AuditRow)[],
  rows: AuditRow[],
): { sql: string; params: unknown[] } {
  const params: unknown[] = [];
  const tuples = rows.map((row) => {
    const slots = columns.map((column) => {
      const value = row[column];
      params.push(
        column === "metadata" && value !== null ? JSON.stringify(value) : value,
      );
      return `$${params.length}`;
    });
    return `(${slots.join(", ")})`;
  });
  return {
    sql: `INSERT INTO admin_audit_log (${columns.join(", ")}) VALUES ${tuples.join(", ")}`,
    params,
  };
}

/**
 * Inside a caller's transaction the INSERT runs under a savepoint, so a
 * failed audit row rolls back alone instead of aborting the caller's work.
 */
async function run(
  statement: { sql: string; params: unknown[] },
  client: PoolClient | undefined,
): Promise<void> {
  if (!client) {
    await pool.query(statement.sql, statement.params);
    return;
  }
  await client.query("SAVEPOINT audit_event");
  try {
    await client.query(statement.sql, statement.params);
  } catch (err) {
    await client.query("ROLLBACK TO SAVEPOINT audit_event").catch(() => {});
    throw err;
  }
  await client.query("RELEASE SAVEPOINT audit_event");
}

function pgError(err: unknown): {
  code?: string;
  constraint?: string;
  detail?: string;
} {
  return (err ?? {}) as { code?: string; constraint?: string; detail?: string };
}

/**
 * Write up to BATCH_MAX rows. True when they were written (or there was
 * nothing this database can hold), false when the INSERT failed.
 */
async function writeRows(
  rows: AuditRow[],
  client?: PoolClient,
): Promise<boolean> {
  const caps = await capabilities();
  const writable =
    caps.eventColumns && caps.adminIdNullable
      ? rows
      : rows.filter((row) => row.admin_id !== null);
  if (writable.length < rows.length) {
    state.skipped += rows.length - writable.length;
    if (!state.skipNoted) {
      state.skipNoted = true;
      console.warn(
        "[audit] admin_audit_log cannot hold a row without an acting account yet, so system and integration events are not recorded until the schema upgrade finishes.",
      );
    }
  }
  if (writable.length === 0) return true;
  const columns = caps.eventColumns ? COLUMNS : LEGACY_COLUMNS;
  try {
    await run(insertStatement(columns, writable), client);
    return true;
  } catch (err) {
    const { code, constraint, detail } = pgError(err);
    // The target account was deleted between the action and the row. Keep
    // the row and the id, as a reference rather than a foreign key.
    if (
      code === "23503" &&
      /target_user/.test(`${constraint ?? ""} ${detail ?? ""}`) &&
      writable.some((row) => row.target_user_id !== null)
    ) {
      const detached = writable.map((row) =>
        row.target_user_id === null
          ? row
          : {
              ...row,
              target_user_id: null,
              target_type: row.target_type ?? "user",
              target_ref: row.target_ref ?? `user:${row.target_user_id}`,
            },
      );
      try {
        await run(insertStatement(columns, detached), client);
        return true;
      } catch (retryErr) {
        noteFailure(retryErr, writable);
        return false;
      }
    }
    // A column vanished or appeared under us: read the schema again next time.
    if (code === "42703") state.capabilities = null;
    noteFailure(err, writable);
    return false;
  }
}

function track(work: Promise<unknown>): void {
  state.inline.add(work);
  void work.finally(() => state.inline.delete(work));
}

function scheduleFlush(): void {
  if (queuedAuditRows() >= FLUSH_AT) {
    // On the next microtask rather than now, so a burst inside one tick
    // leaves as full batches instead of one statement per FLUSH_AT rows.
    if (!state.flushSoon) {
      state.flushSoon = true;
      queueMicrotask(() => {
        state.flushSoon = false;
        void flushAuditEvents();
      });
    }
    return;
  }
  if (!state.timer) {
    state.timer = setTimeout(() => {
      state.timer = null;
      void flushAuditEvents();
    }, FLUSH_MS);
    state.timer.unref?.();
  }
}

function enqueue(row: AuditRow): void {
  // A serverless function can be frozen the moment it answers, so a timer
  // there is not worth trusting: the row is written now.
  if (!hostRunsWorkers()) {
    track(writeRows([row]));
    return;
  }
  if (pushAuditRow(row)) scheduleFlush();
}

function prepare(input: AuditEventInput): AuditRow | null {
  const row = buildAuditRow(input);
  if (!row) {
    noteFailure(new Error(`unregistered audit event "${input.event}"`), 1);
    return null;
  }
  return dedupe(row, input) ? row : null;
}

const hasAccount = (row: AuditRow) =>
  row.actor_kind === "staff" || row.actor_kind === "user";

/**
 * Record an event. Resolves once a row with an acting account is written (or
 * failed, which it reports rather than throws); a system or integration row
 * is queued and it resolves at once. `client` joins the caller's transaction,
 * under a savepoint.
 */
export async function recordAuditEvent<N extends AuditEventName>(
  input: AuditEventInput<N>,
  opts: { client?: PoolClient } = {},
): Promise<void> {
  const row = prepare(input as AuditEventInput);
  if (!row) return;
  if (!hasAccount(row) && !opts.client) {
    enqueue(row);
    return;
  }
  await writeRows([row], opts.client);
}

/** Queue an event: a push onto an array, nothing awaited. */
export function emitAuditEvent<N extends AuditEventName>(
  input: AuditEventInput<N>,
): void {
  const row = prepare(input as AuditEventInput);
  if (row) enqueue(row);
}

async function drain(): Promise<void> {
  while (queuedAuditRows() > 0) {
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    const written = await writeRows(takeAuditBatch(BATCH_MAX));
    const dropped = written ? takeDroppedAuditRows() : null;
    if (dropped) {
      emitAuditEvent({
        event: "audit.dropped",
        metadata: { count: dropped.count, reason: dropped.reason },
      });
    }
  }
  await Promise.all(state.inline);
}

/**
 * Write everything queued. With `timeoutMs`, resolves at the deadline even if
 * the database has not answered: the shutdown sequence calls it with the pool
 * about to close and cannot wait forever.
 */
export async function flushAuditEvents(timeoutMs?: number): Promise<void> {
  if (!state.flushing) {
    state.flushing = drain().finally(() => {
      state.flushing = null;
    });
  }
  if (!timeoutMs) return state.flushing;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    state.flushing,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
      timer.unref?.();
    }),
  ]);
  clearTimeout(timer);
}

export interface AuditWriterStats {
  queued: number;
  dropped: number;
  failed: number;
  skipped: number;
  lastError: string | null;
}

/** For the Health tab, so a broken audit writer is visible. */
export function getAuditWriterStats(): AuditWriterStats {
  return {
    queued: queuedAuditRows(),
    dropped: droppedAuditRowsTotal(),
    failed: state.failed,
    skipped: state.skipped,
    lastError: state.lastError,
  };
}

export function _resetAuditWriterForTests(): void {
  if (state.timer) clearTimeout(state.timer);
  Object.assign(state, freshState());
}
