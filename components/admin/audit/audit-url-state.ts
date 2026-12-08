/**
 * The audit log's filters as a query string, and back.
 *
 * `?tab=audit&who=system&area=subscriptions&sev=warning,critical&range=7d`
 * is a link someone can send. Never `user=`: the admin page reads that as
 * "open this account's detail panel". A preset stores `range`, not an absolute
 * `from`, so a bookmark does not rot; only a custom range carries dates.
 * `targetUserId` (rows on an account) is still read and written, because older
 * links from the account page used it before `userId` (actor or target).
 */
import {
  AUDIT_SEVERITIES,
  AUDIT_SUBSYSTEMS,
  type AuditSeverity,
} from "@/lib/audit/events";
import { getAuditEventDef } from "@/lib/audit/registry";
import {
  AUDIT_WHO_LABELS,
  EMPTY_AUDIT_FILTERS,
  isAuditDay,
  type AuditFilters,
  type AuditPerson,
  type AuditRange,
  type AuditWho,
} from "@/components/admin/audit/audit-filters";

export const AUDIT_URL_KEYS = [
  "who",
  "area",
  "sev",
  "event",
  "range",
  "from",
  "to",
  "q",
  "userId",
  "adminId",
  "targetUserId",
  "requestId",
  "ip",
] as const;

const PRESET_RANGES: readonly AuditRange[] = ["24h", "7d", "30d", "90d"];
const MAX_TEXT = 200;
// The server's own rule for a request id, without its Node-only module.
const REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;
const IP_LIKE = /^[0-9A-Fa-f:.]{2,45}$/;

type Source = Record<string, string | undefined>;

function read(source: Source, key: string): string {
  return Object.prototype.hasOwnProperty.call(source, key)
    ? (source[key]?.trim() ?? "")
    : "";
}

function person(raw: string): AuditPerson | null {
  if (!/^\d{1,10}$/.test(raw)) return null;
  const id = Number(raw);
  return id > 0 && id <= 2147483647 ? { id, label: `user #${id}` } : null;
}

/**
 * The filters a query string describes. A value that is not one of the known
 * ones is dropped rather than sent to the server to be refused, so a mangled
 * link opens the log unfiltered instead of on an error.
 */
export function auditFiltersFromQuery(source: Source): AuditFilters {
  const who = read(source, "who");
  const area = read(source, "area");
  const event = read(source, "event");
  const range = read(source, "range");
  const from = read(source, "from");
  const to = read(source, "to");
  const requestId = read(source, "requestId");
  const ip = read(source, "ip");

  const severity = [
    ...new Set(
      read(source, "sev")
        .split(",")
        .map((s) => s.trim())
        .filter((s): s is AuditSeverity =>
          (AUDIT_SEVERITIES as readonly string[]).includes(s),
        ),
    ),
  ];

  const validFrom = isAuditDay(from) ? from : "";
  const validTo = isAuditDay(to) ? to : "";
  let nextRange: AuditRange = "all";
  if (validFrom || validTo || range === "custom") nextRange = "custom";
  else if ((PRESET_RANGES as readonly string[]).includes(range)) {
    nextRange = range as AuditRange;
  }

  return {
    ...EMPTY_AUDIT_FILTERS,
    who: Object.prototype.hasOwnProperty.call(AUDIT_WHO_LABELS, who)
      ? (who as AuditWho)
      : "all",
    category: (AUDIT_SUBSYSTEMS as readonly string[]).includes(area)
      ? area
      : "all",
    severity,
    event: event && getAuditEventDef(event) ? event : "",
    q: read(source, "q").slice(0, MAX_TEXT),
    range: nextRange,
    from: nextRange === "custom" ? validFrom : "",
    to: nextRange === "custom" ? validTo : "",
    person: person(read(source, "userId")),
    admin: person(read(source, "adminId")),
    target: person(read(source, "targetUserId")),
    requestId: REQUEST_ID.test(requestId) ? requestId : "",
    ip: IP_LIKE.test(ip) && /[.:]/.test(ip) ? ip : "",
  };
}

/**
 * Every audit key with its value, or null for the ones at their default, so
 * the result can go straight to setQueryParams and a cleared filter leaves
 * the address bar.
 */
export function auditFiltersToQuery(
  filters: AuditFilters,
): Record<(typeof AUDIT_URL_KEYS)[number], string | null> {
  const custom = filters.range === "custom";
  const hasDates = !!(filters.from || filters.to);
  const text = (value: string) => value.trim() || null;
  return {
    who: filters.who === "all" ? null : filters.who,
    area: filters.category === "all" ? null : filters.category,
    sev: filters.severity.length > 0 ? filters.severity.join(",") : null,
    event: filters.event || null,
    range:
      filters.range === "all" || (custom && hasDates) ? null : filters.range,
    from: custom ? text(filters.from) : null,
    to: custom ? text(filters.to) : null,
    q: text(filters.q),
    userId: filters.person ? String(filters.person.id) : null,
    adminId: filters.admin ? String(filters.admin.id) : null,
    targetUserId: filters.target ? String(filters.target.id) : null,
    requestId: text(filters.requestId),
    ip: text(filters.ip),
  };
}

/** Every audit key cleared, for leaving the tab so a link from another tab carries none. */
export const AUDIT_URL_CLEARED: Record<(typeof AUDIT_URL_KEYS)[number], null> =
  Object.fromEntries(AUDIT_URL_KEYS.map((key) => [key, null])) as Record<
    (typeof AUDIT_URL_KEYS)[number],
    null
  >;

/**
 * Whether two filter sets select the same rows. Compared through the query
 * form so a person's display name (which the URL does not carry) is not a
 * difference.
 */
export function auditFiltersEqual(a: AuditFilters, b: AuditFilters): boolean {
  return (
    JSON.stringify(auditFiltersToQuery(a)) ===
    JSON.stringify(auditFiltersToQuery(b))
  );
}
