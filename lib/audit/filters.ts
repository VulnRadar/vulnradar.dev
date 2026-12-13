import { isIP } from "node:net";
import { KNOWN_AUDIT_ACTIONS } from "@/lib/admin/audit-actions";
import { normalizeRequestId } from "@/lib/database/request-context";
import { escapeLikePattern } from "@/lib/utils/escape";
import {
  AUDIT_ACTOR_KINDS,
  AUDIT_SEVERITIES,
  AUDIT_SUBSYSTEMS,
} from "./events";
import { PLATFORM_AUDIT_EVENTS, getAuditEventDef } from "./registry";
import type { AuditScope } from "./query";

/**
 * The audit log's filters: one parser for the list, the single-row read and
 * the export, so a view on screen and the file it exports always select the
 * same rows.
 *
 * Built from a whitelist: a name must be one the registry knows, a kind,
 * severity or area one of the closed lists in ./events, ids positive
 * integers, and free text only ever reaches SQL as a bound, LIKE-escaped
 * parameter. Nothing from the query string is interpolated.
 */

export type AuditFilterResult =
  | {
      ok: true;
      where: string;
      params: unknown[];
      joinsUsers: boolean;
      /** The lower time bound applied, including the window a search adds. */
      appliedFrom: string | null;
      /** The filters that were applied, by parameter name, for the export's audit row. */
      applied: Record<string, string>;
    }
  | { ok: false; error: string };

/** Longest search the box accepts; a pasted log line is not a search term. */
const MAX_SEARCH_CHARS = 200;

/**
 * A search with no time bound reads only this far back. ILIKE over seven
 * columns cannot use an index, so an unbounded one scans the whole retained
 * log, which system events make orders of magnitude larger than staff rows.
 */
export const AUDIT_SEARCH_WINDOW_DAYS = 30;

const HOUR_MS = 3_600_000;
const RANGES: Record<string, number> = {
  "24h": 24 * HOUR_MS,
  "7d": 7 * 24 * HOUR_MS,
  "30d": 30 * 24 * HOUR_MS,
  "90d": 90 * 24 * HOUR_MS,
};

/** Every parameter the parser reads, in the order the export records them. */
export const AUDIT_FILTER_PARAMS = [
  "actor",
  "subsystem",
  "category",
  "event",
  "action",
  "severity",
  "userId",
  "adminId",
  "targetUserId",
  "requestId",
  "ip",
  "q",
  "range",
  "from",
  "to",
] as const;

function positiveInt(raw: string | null): number | null | "invalid" {
  if (raw === null || raw === "") return null;
  // Digits only: Number() also accepts "1e3" and " 7 ", and an id that was
  // typed that way is a mistake worth a 400 rather than a quiet reinterpretation.
  if (!/^\d{1,10}$/.test(raw)) return "invalid";
  const n = Number(raw);
  return n > 0 && n <= 2147483647 ? n : "invalid";
}

function isoDate(raw: string | null): string | null | "invalid" {
  if (raw === null || raw === "") return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "invalid";
}

/** A comma list where every item is one of `allowed`; null when absent. */
function csvOf<T extends string>(
  raw: string | null,
  allowed: readonly T[],
): T[] | null | "invalid" {
  if (raw === null || raw.trim() === "") return null;
  const items = [...new Set(raw.split(",").map((s) => s.trim()))];
  return items.every((item) => (allowed as readonly string[]).includes(item))
    ? (items as T[])
    : "invalid";
}

/**
 * Every name a row in these areas can carry, legacy names included. By name
 * rather than by the subsystem column because rows written before the column
 * existed have it null; the registry knows their area.
 */
function eventNamesIn(subsystems: readonly string[]): string[] {
  return [
    ...Object.keys(KNOWN_AUDIT_ACTIONS),
    ...Object.keys(PLATFORM_AUDIT_EVENTS),
  ].filter((name) => {
    const area = getAuditEventDef(name)?.subsystem;
    return area !== undefined && subsystems.includes(area);
  });
}

/**
 * `al` is admin_audit_log, `au` the acting admin and `tu` the target user: the
 * aliases every audit SELECT uses. `joinsUsers` says whether the WHERE reads
 * au/tu, so a COUNT that has no search can skip both joins. `now` is a
 * parameter so a test can pin the windows. Under the `events` scope the
 * search leaves out the people's addresses and names: that reader has no
 * access to the user directory, and a search by address would be one.
 */
export function parseAuditFilters(
  searchParams: URLSearchParams,
  now: number = Date.now(),
  scope: AuditScope = "all",
): AuditFilterResult {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const bind = (value: unknown): string => {
    params.push(value);
    return `$${params.length}`;
  };
  const applied: Record<string, string> = {};
  const get = (name: (typeof AUDIT_FILTER_PARAMS)[number]) => {
    const value = searchParams.get(name);
    // Capped like the search itself: these go into the export's audit row.
    if (value !== null && value.trim() !== "") {
      applied[name] = value.trim().slice(0, MAX_SEARCH_CHARS);
    }
    return value;
  };
  let joinsUsers = false;

  const actor = csvOf(get("actor"), AUDIT_ACTOR_KINDS);
  if (actor === "invalid") return { ok: false, error: "Unknown actor kind." };
  if (actor) clauses.push(`al.actor_kind = ANY(${bind(actor)}::text[])`);

  // `category` is the staff-era name for the same eleven ids, kept so links
  // into the panel that carry it keep working; `all` meant no filter.
  const category = get("category");
  const subsystemRaw =
    get("subsystem") ?? (category && category !== "all" ? category : null);
  const subsystem = csvOf(subsystemRaw, AUDIT_SUBSYSTEMS);
  if (subsystem === "invalid") {
    return {
      ok: false,
      error: searchParams.has("subsystem")
        ? "Unknown audit subsystem."
        : "Unknown audit category.",
    };
  }

  // `action` is the older name for `event`, and an exact name wins over an area.
  const event = get("event") ?? get("action");
  if (event) {
    if (!getAuditEventDef(event)) {
      return { ok: false, error: "Unknown audit event." };
    }
    clauses.push(`al.action = ${bind(event)}`);
  } else if (subsystem) {
    clauses.push(`al.action = ANY(${bind(eventNamesIn(subsystem))}::text[])`);
  }

  const severity = csvOf(get("severity"), AUDIT_SEVERITIES);
  if (severity === "invalid") return { ok: false, error: "Unknown severity." };
  if (severity) clauses.push(`al.severity = ANY(${bind(severity)}::text[])`);

  const userId = positiveInt(get("userId"));
  if (userId === "invalid") return { ok: false, error: "Invalid userId." };
  if (userId !== null) {
    const p = bind(userId);
    clauses.push(`(al.admin_id = ${p} OR al.target_user_id = ${p})`);
  }

  const adminId = positiveInt(get("adminId"));
  if (adminId === "invalid") return { ok: false, error: "Invalid adminId." };
  if (adminId !== null) clauses.push(`al.admin_id = ${bind(adminId)}`);

  const targetUserId = positiveInt(get("targetUserId"));
  if (targetUserId === "invalid") {
    return { ok: false, error: "Invalid targetUserId." };
  }
  if (targetUserId !== null) {
    clauses.push(`al.target_user_id = ${bind(targetUserId)}`);
  }

  const requestIdRaw = get("requestId");
  if (requestIdRaw) {
    const requestId = normalizeRequestId(requestIdRaw);
    if (!requestId) return { ok: false, error: "Invalid requestId." };
    clauses.push(`al.request_id = ${bind(requestId)}`);
  }

  const ipRaw = get("ip");
  if (ipRaw) {
    const ip = ipRaw.trim();
    if (isIP(ip) === 0) return { ok: false, error: "Invalid ip." };
    clauses.push(`al.ip_address = ${bind(ip)}`);
  }

  const range = get("range");
  let from = isoDate(get("from"));
  if (from === "invalid") return { ok: false, error: "Invalid from date." };
  if (range) {
    if (!Object.prototype.hasOwnProperty.call(RANGES, range)) {
      return { ok: false, error: "Unknown range." };
    }
    if (from !== null) {
      return { ok: false, error: "Use range or from, not both." };
    }
    from = new Date(now - RANGES[range]).toISOString();
  }

  const to = isoDate(get("to"));
  if (to === "invalid") return { ok: false, error: "Invalid to date." };

  const q = (get("q") ?? "").trim().slice(0, MAX_SEARCH_CHARS);
  if (q && from === null) {
    from = new Date(
      now - AUDIT_SEARCH_WINDOW_DAYS * 24 * HOUR_MS,
    ).toISOString();
  }

  if (from !== null)
    clauses.push(`al.created_at >= ${bind(from)}::timestamptz`);
  if (to !== null) clauses.push(`al.created_at <= ${bind(to)}::timestamptz`);

  if (q) {
    const like = bind(`%${escapeLikePattern(q)}%`);
    const columns = ["al.details", "al.action", "al.ip_address"];
    if (scope === "all") {
      joinsUsers = true;
      columns.push("au.email", "au.name", "tu.email", "tu.name");
    }
    clauses.push(
      `(${columns.map((c) => `${c} ILIKE ${like} ESCAPE '\\'`).join(" OR ")})`,
    );
  }

  return {
    ok: true,
    where: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "",
    params,
    joinsUsers,
    appliedFrom: from,
    applied,
  };
}
