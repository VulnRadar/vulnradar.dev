/**
 * The vocabulary of the audit log: who can act, how much a row matters, which
 * area of the product it belongs to, and the shape of an event definition.
 *
 * Client-safe on purpose (no imports), like lib/admin/audit-actions.ts: the
 * admin panel renders from these. The event definitions themselves are in
 * lib/audit/registry.ts.
 */

/**
 * Who acted. `staff` is a staff member through the admin panel, `user` is an
 * account acting on its own things (a team, an API key), `system` is the app's
 * own workers and boot, `integration` is an outside service (Stripe, an AI
 * provider) whose report the app acted on.
 */
export const AUDIT_ACTOR_KINDS = [
  "staff",
  "user",
  "system",
  "integration",
] as const;
export type AuditActorKind = (typeof AUDIT_ACTOR_KINDS)[number];

export const AUDIT_SEVERITIES = ["info", "warning", "critical"] as const;
export type AuditSeverity = (typeof AUDIT_SEVERITIES)[number];

/**
 * The area a row belongs to, in filter order. The first eleven are the staff
 * categories of AUDIT_CATEGORIES with the same ids, so the existing category
 * filter keeps matching; the rest are where the platform events live.
 */
export const AUDIT_SUBSYSTEMS = [
  "roles",
  "security",
  "staff",
  "status",
  "badges",
  "subscriptions",
  "notifications",
  "broadcasts",
  "system",
  "data",
  "logs_data",
  "boot",
  "workers",
  "scans",
  "retention",
  "domains",
  "backups",
  "updates",
  "api_keys",
  "ai",
  "email",
  "browser",
  "alerts",
  "audit",
] as const;
export type AuditSubsystem = (typeof AUDIT_SUBSYSTEMS)[number];

/** What target_type and target_ref name when the target is not a user. */
export const AUDIT_TARGET_TYPES = [
  "schedule",
  "domain",
  "worker",
  "job",
  "api_key",
  "setting",
  "stripe_event",
  "alert",
] as const;
export type AuditTargetType = (typeof AUDIT_TARGET_TYPES)[number];

/**
 * One metadata field. Metadata is a closed schema: a key an event does not
 * declare never reaches the table (lib/audit/redact.ts). `as: "host"` keeps
 * only the host of a URL, which every string field does to a URL anyway; it
 * marks the fields that are expected to hold one.
 */
export type AuditFieldSpec =
  | { readonly type: "string"; readonly max: number; readonly as?: "host" }
  | { readonly type: "number" }
  | { readonly type: "boolean" }
  | {
      readonly type: "list";
      readonly of: "string" | "number";
      readonly max: number;
    }
  /** A flat map of names to counts: rows removed per table, credits per kind. */
  | { readonly type: "counts" };

export interface AuditEventDef {
  subsystem: AuditSubsystem;
  /** Which kinds may emit it. The first is the default. */
  actors: readonly AuditActorKind[];
  /** The default. A call may raise it, never lower it. */
  severity: AuditSeverity;
  /** Badge text: Title Case, 32 characters or fewer. */
  label: string;
  /**
   * The row's sentence when the caller writes no details. `{name}` is replaced
   * by the metadata field of that name, and only declared fields may appear.
   */
  sentence: string;
  fields?: Readonly<Record<string, AuditFieldSpec>>;
  targetType?: AuditTargetType;
  /**
   * Within `windowMs`, only the first event with the same values of `by`
   * (metadata fields, or targetUserId, adminId and ip) is written; the next
   * one after the window carries how many were held back as
   * `metadata.suppressed`. Per process and best effort: two processes each
   * write their first.
   */
  dedupe?: { readonly windowMs: number; readonly by: readonly string[] };
  /** Listed, by name and time only, in the target user's data export. */
  subjectVisible?: boolean;
  /** Kept in the compliance archive when retention removes it. */
  archive: boolean;
  /**
   * Why nothing emits this yet, naming the work that will. Only on a platform
   * event; tests/repo/audit-emitters.test.ts fails when an event has neither
   * an emitter nor this, or has both.
   */
  pending?: string;
}
