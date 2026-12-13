import pool from "@/lib/database/db";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import { parsePagination } from "@/lib/api/pagination";
import { UNARCHIVED_AUDIT_EVENTS } from "@/lib/database/audit-log-archive";
import { parseAuditFilters, type AuditFilterResult } from "./filters";
import { maskEmail } from "./redact";

/**
 * The audit log's reads: a page, one row, and the stat tiles. Here rather
 * than in a route so the SQL can be run against real rows
 * (tests/integration/audit-read.test.ts): whether a filter selects the right
 * rows is Postgres's answer, not a mock's.
 */

/**
 * How deep a page may read. Past it the answer is "narrow the filters, or
 * export": an OFFSET re-reads every row before it, and the count stops here
 * for the same reason.
 */
export const AUDIT_MAX_DEPTH = 10_000;

export const AUDIT_DEPTH_ERROR =
  "Narrow the filters to read further back, or export.";

/**
 * What a caller may read. `all` is the whole log (VIEW_AUDIT_LOG). `events` is
 * everything but staff actions on accounts (VIEW_SYSTEM_EVENTS alone, the ops
 * role, owner decision D4): the names the registry does not archive, which
 * are the system, user and integration events. Defined by the same flag
 * retention uses, so a name unknown to the registry counts as a staff action
 * and stays out of the narrower view. Its rows name people by masked address
 * only, and its search does not match addresses or names: that reader has no
 * access to the user directory.
 */
export type AuditScope = "all" | "events";

const maskedOrNull = (email: unknown) =>
  typeof email === "string" ? maskEmail(email) : null;

/** A row as the `events` scope may see it: addresses masked, no name or picture. */
function scoped(
  row: Record<string, unknown>,
  scope: AuditScope,
): Record<string, unknown> {
  if (scope === "all") return row;
  return {
    ...row,
    admin_email: maskedOrNull(row.admin_email),
    admin_name: null,
    admin_avatar_url: null,
    target_email: maskedOrNull(row.target_email),
    target_name: null,
    target_avatar_url: null,
  };
}

/** The filters, narrowed to `scope`: one more bound clause, never interpolation. */
function inScope(
  filter: Extract<AuditFilterResult, { ok: true }>,
  scope: AuditScope,
): Extract<AuditFilterResult, { ok: true }> {
  if (scope === "all") return filter;
  const clause = `al.action = ANY($${filter.params.length + 1}::text[])`;
  return {
    ...filter,
    where: filter.where ? `${filter.where} AND ${clause}` : `WHERE ${clause}`,
    params: [...filter.params, UNARCHIVED_AUDIT_EVENTS],
  };
}

/** The columns a row carries in the list and the single-row read. */
export const AUDIT_ROW_SELECT = `al.id, al.action, al.details, al.created_at, al.ip_address,
        al.admin_id, al.target_user_id,
        au.email as admin_email, au.name as admin_name, au.avatar_url as admin_avatar_url,
        tu.email as target_email, tu.name as target_name, tu.avatar_url as target_avatar_url,
        al.actor_kind, al.subsystem, al.severity, al.actor_label, al.target_type,
        al.target_ref, al.request_id, al.metadata`;

const USER_JOINS = `LEFT JOIN users au ON al.admin_id = au.id
      LEFT JOIN users tu ON al.target_user_id = tu.id`;

/**
 * The tiles, over the last week. Partitioned by kind: once system and
 * integration rows exist, a tile that counted every row would mix a staff
 * member's actions with a worker's. `last7d`, `activeAdmins7d` and
 * `userActions7d` are the tiles the panel draws today: the last two count
 * staff rows only, while `last7d` counts every kind, like the 24-hour tile,
 * because clicking it filters by time alone. The other three replace them.
 */
export const AUDIT_STATS_SQL = `SELECT
    COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours')::int AS last_24h,
    COUNT(*) FILTER (WHERE severity <> 'info')::int AS needs_attention_7d,
    COUNT(*) FILTER (WHERE actor_kind = 'staff')::int AS staff_actions_7d,
    COUNT(*) FILTER (WHERE actor_kind IN ('system', 'integration'))::int AS system_events_7d,
    COUNT(*)::int AS last_7d,
    COUNT(DISTINCT admin_id) FILTER (WHERE actor_kind = 'staff')::int AS active_admins_7d,
    COUNT(*) FILTER (WHERE actor_kind = 'staff' AND target_user_id IS NOT NULL)::int AS user_actions_7d
  FROM admin_audit_log
  WHERE created_at >= NOW() - INTERVAL '7 days'`;

export interface AuditStats {
  last24h: number;
  needsAttention7d: number;
  staffActions7d: number;
  systemEvents7d: number;
  last7d: number;
  activeAdmins7d: number;
  userActions7d: number;
}

export function shapeAuditStats(
  row: Record<string, unknown> | undefined,
): AuditStats {
  const n = (key: string) => Number(row?.[key] ?? 0);
  return {
    last24h: n("last_24h"),
    needsAttention7d: n("needs_attention_7d"),
    staffActions7d: n("staff_actions_7d"),
    systemEvents7d: n("system_events_7d"),
    last7d: n("last_7d"),
    activeAdmins7d: n("active_admins_7d"),
    userActions7d: n("user_actions_7d"),
  };
}

/** The tiles straight from the table, over the rows `scope` may read. */
export async function readAuditStats(
  scope: AuditScope = "all",
): Promise<AuditStats> {
  const { rows } =
    scope === "all"
      ? await pool.query(AUDIT_STATS_SQL)
      : await pool.query(`${AUDIT_STATS_SQL} AND action = ANY($1::text[])`, [
          UNARCHIVED_AUDIT_EVENTS,
        ]);
  return shapeAuditStats(rows[0]);
}

/**
 * The tiles are global, not filtered, so every page load and every filter
 * change used to recount the same week. Thirty seconds per process.
 */
const STATS_TTL_MS = 30_000;
type StatsEntry = { until: number; value: Promise<AuditStats> } | null;
const statsCache = globalSingleton<{
  entry: StatsEntry;
  events: StatsEntry;
}>("vulnradar.audit.statsCache", () => ({ entry: null, events: null }));

export function getAuditStats(
  now: number = Date.now(),
  scope: AuditScope = "all",
): Promise<AuditStats> {
  const slot = scope === "all" ? "entry" : "events";
  const cached = statsCache[slot];
  if (cached && cached.until > now) return cached.value;
  const value = readAuditStats(scope);
  statsCache[slot] = { until: now + STATS_TTL_MS, value };
  // A failed count is not cached: the next request tries again.
  value.catch(() => {
    if (statsCache[slot]?.value === value) statsCache[slot] = null;
  });
  return value;
}

export function _resetAuditStatsCacheForTests(): void {
  statsCache.entry = null;
  statsCache.events = null;
}

export interface AuditPage {
  rows: Record<string, unknown>[];
  /** Rows the filters leave, exact up to AUDIT_MAX_DEPTH. */
  total: number;
  /** True when more than AUDIT_MAX_DEPTH rows match and `total` stopped counting. */
  totalCapped: boolean;
  stats: AuditStats;
}

/**
 * One page of the log, the bounded count the filters leave, and the stat
 * tiles, as concurrent queries.
 */
export async function fetchAuditPage(
  unscoped: Extract<AuditFilterResult, { ok: true }>,
  limit: number,
  offset: number,
  scope: AuditScope = "all",
): Promise<AuditPage> {
  const filter = inScope(unscoped, scope);
  const n = filter.params.length;
  // The COUNT only joins users when the search reads their columns.
  const countJoins = filter.joinsUsers ? USER_JOINS : "";
  const [pageRes, totalRes, stats] = await Promise.all([
    pool.query(
      `SELECT ${AUDIT_ROW_SELECT}
      FROM admin_audit_log al
      ${USER_JOINS}
      ${filter.where}
      ORDER BY al.created_at DESC, al.id DESC
      LIMIT $${n + 1} OFFSET $${n + 2}`,
      [...filter.params, limit, offset],
    ),
    // Stops at one past the cap, so a filter that leaves the whole log costs
    // ten thousand rows rather than all of them.
    pool.query(
      `SELECT COUNT(*)::int AS count FROM (
        SELECT 1 FROM admin_audit_log al ${countJoins} ${filter.where}
        LIMIT $${n + 1}
      ) capped`,
      [...filter.params, AUDIT_MAX_DEPTH + 1],
    ),
    getAuditStats(Date.now(), scope),
  ]);
  const total = Number(totalRes.rows[0]?.count ?? 0);
  return {
    rows: pageRes.rows.map((row) => scoped(row, scope)),
    total,
    totalCapped: total > AUDIT_MAX_DEPTH,
    stats,
  };
}

export type AuditListResult =
  | { ok: false; error: string }
  | {
      ok: true;
      body: {
        logs: Record<string, unknown>[];
        total: number;
        totalCapped: boolean;
        page: number;
        totalPages: number;
        stats: AuditStats;
        appliedFrom: string | null;
      };
    };

/**
 * The list endpoint's whole answer, shared by GET .../admin/audit-log and the
 * older section=audit on the admin route so the two cannot drift.
 */
export async function listAuditLog(
  searchParams: URLSearchParams,
  scope: AuditScope = "all",
): Promise<AuditListResult> {
  const { page, limit, offset } = parsePagination(searchParams, {
    defaultLimit: 10,
    maxLimit: 100,
  });
  if (page * limit > AUDIT_MAX_DEPTH) {
    return { ok: false, error: AUDIT_DEPTH_ERROR };
  }
  const filter = parseAuditFilters(searchParams, Date.now(), scope);
  if (!filter.ok) return filter;
  const result = await fetchAuditPage(filter, limit, offset, scope);
  return {
    ok: true,
    body: {
      logs: result.rows,
      total: result.total,
      totalCapped: result.totalCapped,
      page,
      // Only pages the depth check lets through: with a limit that does not
      // divide the cap, rounding the capped total up offered a last page
      // that then answered 400.
      totalPages: Math.min(
        Math.ceil(result.total / limit),
        Math.floor(AUDIT_MAX_DEPTH / limit),
      ),
      stats: result.stats,
      appliedFrom: filter.appliedFrom,
    },
  };
}

/**
 * One row by id, for a link to an entry outside the loaded page, with how
 * many rows share its request id (the other things the same request did).
 * A row outside `scope` is the same answer as a missing one, and so are the
 * rows it would count.
 */
export async function fetchAuditEntry(
  id: number,
  scope: AuditScope = "all",
): Promise<(Record<string, unknown> & { sameRequestCount: number }) | null> {
  const narrowed = scope === "events";
  const { rows } = await pool.query(
    `SELECT ${AUDIT_ROW_SELECT},
        CASE WHEN al.request_id IS NULL THEN 0 ELSE (
          SELECT COUNT(*) FROM admin_audit_log r WHERE r.request_id = al.request_id${
            narrowed ? " AND r.action = ANY($2::text[])" : ""
          }
        ) END::int AS same_request_count
      FROM admin_audit_log al
      ${USER_JOINS}
      WHERE al.id = $1${narrowed ? " AND al.action = ANY($2::text[])" : ""}`,
    narrowed ? [id, UNARCHIVED_AUDIT_EVENTS] : [id],
  );
  const row = rows[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  const { same_request_count, ...entry } = row;
  return {
    ...scoped(entry, scope),
    sameRequestCount: Number(same_request_count ?? 0),
  };
}
