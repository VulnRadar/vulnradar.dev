/**
 * The audit log's filter state and how it becomes a request.
 *
 * Kept apart from the component so the page that owns the fetch, the log that
 * draws the controls and the per-account history card all build the same query
 * string, and so a unit test can pin it without rendering anything.
 */
import {
  AUDIT_CATEGORIES,
  KNOWN_AUDIT_ACTIONS,
} from "@/lib/admin/audit-actions";
import {
  AUDIT_SEVERITIES,
  AUDIT_SUBSYSTEMS,
  type AuditActorKind,
  type AuditSeverity,
} from "@/lib/audit/events";
import { PLATFORM_AUDIT_EVENTS, getAuditEventDef } from "@/lib/audit/registry";
import { AUDIT_SUBSYSTEM_LABELS } from "@/components/admin/config";

/** "custom" reads `from` and `to`; every other value but "all" is a window back from now. */
export type AuditRange = "all" | "24h" | "7d" | "30d" | "90d" | "custom";

export type AuditWho = "all" | AuditActorKind;

/** A person the log is narrowed to, with the name the chip shows. */
export interface AuditPerson {
  id: number;
  label: string;
}

export interface AuditFilters {
  /** "all" or an AuditSubsystem: the area a row belongs to. */
  category: string;
  /** Who acted: everyone, or one kind of actor. */
  who: AuditWho;
  /** Empty means every severity. */
  severity: AuditSeverity[];
  /** One registry event name, or "" for any. */
  event: string;
  q: string;
  range: AuditRange;
  /** Custom range, as UTC days (YYYY-MM-DD). Read only when range is "custom". */
  from: string;
  to: string;
  /** Only actions taken BY this staff member. */
  admin: AuditPerson | null;
  /** Only actions taken ON this account. */
  target: AuditPerson | null;
  /** Rows where this account is the actor or the target. */
  person: AuditPerson | null;
  requestId: string;
  ip: string;
}

export const EMPTY_AUDIT_FILTERS: AuditFilters = {
  category: "all",
  who: "all",
  severity: [],
  event: "",
  q: "",
  range: "all",
  from: "",
  to: "",
  admin: null,
  target: null,
  person: null,
  requestId: "",
  ip: "",
};

const RANGE_MS: Record<Exclude<AuditRange, "all" | "custom">, number> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
  "90d": 90 * 24 * 60 * 60 * 1000,
};

export const AUDIT_RANGE_LABELS: Record<AuditRange, string> = {
  all: "All time",
  "24h": "Last 24 hours",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  "90d": "Last 90 days",
  custom: "Custom range",
};

export const AUDIT_WHO_LABELS: Record<AuditWho, string> = {
  all: "All",
  staff: "Staff",
  user: "Users",
  system: "System",
  integration: "Integrations",
};

export const AUDIT_SEVERITY_LABELS: Record<AuditSeverity, string> = {
  info: "Info",
  warning: "Warning",
  critical: "Critical",
};

const STAFF_AREAS: ReadonlySet<string> = new Set(
  AUDIT_CATEGORIES.map((c) => c.id),
);

/** The area picker's two groups, in the order the server lists them. */
export const AUDIT_AREA_GROUPS = [
  {
    id: "staff",
    label: "Staff areas",
    areas: AUDIT_SUBSYSTEMS.filter((id) => STAFF_AREAS.has(id)),
  },
  {
    id: "platform",
    label: "Platform areas",
    areas: AUDIT_SUBSYSTEMS.filter((id) => !STAFF_AREAS.has(id)),
  },
] as const;

export interface AuditEventOption {
  name: string;
  label: string;
  subsystem: string;
}

/**
 * The events a row can carry, for the event picker, narrowed to one area when
 * `area` is not "all". An event whose emitter has not landed yet is left out:
 * no row can carry it, so choosing it could only ever show an empty log.
 */
export function auditEventOptions(area: string): AuditEventOption[] {
  const names = [
    ...Object.keys(KNOWN_AUDIT_ACTIONS),
    ...Object.entries(PLATFORM_AUDIT_EVENTS)
      .filter(([, def]) => !("pending" in def))
      .map(([name]) => name),
  ];
  const out: AuditEventOption[] = [];
  for (const name of new Set(names)) {
    const def = getAuditEventDef(name);
    if (!def) continue;
    if (area !== "all" && def.subsystem !== area) continue;
    out.push({ name, label: def.label, subsystem: def.subsystem });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

/** True for a custom range that has at least one end, so it narrows something. */
function rangeNarrows(filters: AuditFilters): boolean {
  if (filters.range === "all") return false;
  if (filters.range === "custom") return !!(filters.from || filters.to);
  return true;
}

/** The query is built from these, never from a typed string, so no date reaches the server unchecked. */
export function isAuditDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(value);
}

/**
 * The query string the audit-log route takes. `now` is a parameter so the cutoff is
 * the caller's clock reading, not a hidden one.
 */
export function auditFilterParams(
  filters: AuditFilters,
  now: number = Date.now(),
): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.who !== "all") params.set("actor", filters.who);
  if (filters.category !== "all") params.set("subsystem", filters.category);
  if (filters.severity.length > 0) {
    params.set("severity", filters.severity.join(","));
  }
  if (filters.event) params.set("event", filters.event);
  const q = filters.q.trim();
  if (q) params.set("q", q);
  if (filters.range === "custom") {
    if (isAuditDay(filters.from)) {
      params.set("from", `${filters.from}T00:00:00.000Z`);
    }
    if (isAuditDay(filters.to)) params.set("to", `${filters.to}T23:59:59.999Z`);
  } else if (filters.range !== "all") {
    params.set("from", new Date(now - RANGE_MS[filters.range]).toISOString());
  }
  if (filters.admin) params.set("adminId", String(filters.admin.id));
  if (filters.target) params.set("targetUserId", String(filters.target.id));
  if (filters.person) params.set("userId", String(filters.person.id));
  const requestId = filters.requestId.trim();
  if (requestId) params.set("requestId", requestId);
  const ip = filters.ip.trim();
  if (ip) params.set("ip", ip);
  return params;
}

/**
 * The export route's query: the filters on screen, so the file holds the rows
 * the reader is looking at. Only an unfiltered view asks for everything, by
 * name, because the route refuses an unfiltered export that does not.
 */
export function auditExportParams(
  filters: AuditFilters,
  format: "csv" | "json",
  now: number = Date.now(),
): URLSearchParams {
  const params = auditFilterParams(filters, now);
  params.set("format", format);
  if (!hasActiveAuditFilters(filters)) params.set("scope", "all");
  return params;
}

/** The same export, for the whole retained log whatever is on screen. */
export function auditExportAllParams(format: "csv" | "json"): URLSearchParams {
  return new URLSearchParams({ format, scope: "all" });
}

export function hasActiveAuditFilters(filters: AuditFilters): boolean {
  return (
    filters.category !== "all" ||
    filters.who !== "all" ||
    filters.severity.length > 0 ||
    filters.event !== "" ||
    filters.q.trim() !== "" ||
    rangeNarrows(filters) ||
    filters.admin !== null ||
    filters.target !== null ||
    filters.person !== null ||
    filters.requestId.trim() !== "" ||
    filters.ip.trim() !== ""
  );
}

export interface AuditFilterChip {
  key: string;
  label: string;
  /** What to merge into the filters to take this one off. */
  clear: Partial<AuditFilters>;
}

function rangeChipLabel(filters: AuditFilters): string {
  if (filters.range !== "custom") return AUDIT_RANGE_LABELS[filters.range];
  if (filters.from && filters.to) return `${filters.from} to ${filters.to}`;
  return filters.from ? `From ${filters.from}` : `Until ${filters.to}`;
}

/**
 * One removable chip per narrowing control except the search box, which is
 * already on screen as text. Also what the phone's "Filters (n)" counts.
 */
export function auditFilterChips(filters: AuditFilters): AuditFilterChip[] {
  const chips: AuditFilterChip[] = [];
  if (filters.who !== "all") {
    chips.push({
      key: "who",
      label: `Who: ${AUDIT_WHO_LABELS[filters.who]}`,
      clear: { who: "all" },
    });
  }
  if (filters.category !== "all") {
    const area =
      AUDIT_SUBSYSTEM_LABELS[
        filters.category as keyof typeof AUDIT_SUBSYSTEM_LABELS
      ] ?? filters.category;
    chips.push({
      key: "area",
      label: `Area: ${area}`,
      clear: { category: "all" },
    });
  }
  if (filters.severity.length > 0) {
    chips.push({
      key: "severity",
      label: `Severity: ${filters.severity
        .map((s) => AUDIT_SEVERITY_LABELS[s])
        .join(", ")}`,
      clear: { severity: [] },
    });
  }
  if (filters.event) {
    chips.push({
      key: "event",
      label: `Event: ${getAuditEventDef(filters.event)?.label ?? filters.event}`,
      clear: { event: "" },
    });
  }
  if (rangeNarrows(filters)) {
    chips.push({
      key: "range",
      label: rangeChipLabel(filters),
      clear: { range: "all", from: "", to: "" },
    });
  }
  if (filters.person) {
    chips.push({
      key: "person",
      label: `Involving ${filters.person.label}`,
      clear: { person: null },
    });
  }
  if (filters.admin) {
    chips.push({
      key: "admin",
      label: `By ${filters.admin.label}`,
      clear: { admin: null },
    });
  }
  if (filters.target) {
    chips.push({
      key: "target",
      label: `On ${filters.target.label}`,
      clear: { target: null },
    });
  }
  if (filters.requestId.trim()) {
    chips.push({
      key: "requestId",
      label: `Request ${filters.requestId.trim()}`,
      clear: { requestId: "" },
    });
  }
  if (filters.ip.trim()) {
    chips.push({
      key: "ip",
      label: `IP ${filters.ip.trim()}`,
      clear: { ip: "" },
    });
  }
  return chips;
}

/**
 * The severities a click on "Needs attention" selects: everything above info.
 * Kept here so the shortcut and the server's meaning of the phrase cannot drift.
 */
export const NEEDS_ATTENTION_SEVERITIES: AuditSeverity[] =
  AUDIT_SEVERITIES.filter((s) => s !== "info");
