// Admin panel utility functions

import {
  Activity,
  Shield,
  Key,
  Award,
  Users,
  Bell,
  Settings,
  Mail,
  Gift,
  ShieldAlert,
  UserCog,
  Database,
  type LucideIcon,
} from "lucide-react";
import { ACTION_META } from "./config";
import type { AuditEntry } from "./types";
import { formatDate, formatDateTime } from "@/lib/ui/format-date";
import {
  AUDIT_CATEGORIES,
  auditActionsIn,
  type AuditCategoryId,
} from "@/lib/admin/audit-actions";

export interface AuditFilterCategory {
  id: "all" | AuditCategoryId;
  label: string;
  icon: LucideIcon;
  /** Absent only on "All", which matches every row. */
  actions?: readonly string[];
}

const CATEGORY_ICONS: Record<AuditCategoryId, LucideIcon> = {
  roles: Shield,
  security: Key,
  staff: UserCog,
  status: Users,
  badges: Award,
  subscriptions: Gift,
  notifications: Bell,
  broadcasts: Mail,
  system: Settings,
  data: ShieldAlert,
  logs_data: Database,
};

/**
 * The audit log's filter chips. Each category's action list is read off the
 * registry in lib/admin/audit-actions.ts, so an action cannot be logged
 * without landing in exactly one of them. This was a hand-kept list that had
 * fallen 31 actions behind, and choosing any chip hid every one of those.
 */
export const AUDIT_FILTER_CATEGORIES: readonly AuditFilterCategory[] = [
  { id: "all", label: "All", icon: Activity },
  ...AUDIT_CATEGORIES.map((category) => ({
    id: category.id,
    label: category.label,
    icon: CATEGORY_ICONS[category.id],
    actions: auditActionsIn(category.id),
  })),
];

/**
 * Format a date as relative time (e.g., "2h ago", "3d ago")
 */
// Canonical relative-time formatter (see lib/ui/relative-time.ts).
export { formatRelativeTime } from "@/lib/ui/relative-time";

export interface ChangeDiff {
  field: string;
  from: string;
  to: string;
}

const CHANGED_FROM_TO =
  /^(.*?)\s+from\s+"([^"]*)"\s+to\s+"([^"]*)"(?:\s+for\s+.+)?$/i;
const RESET_TO_DEFAULT =
  /^Reset\s+"([^"]+)"\s+to its default\s+\(was\s+"([^"]*)"\)$/i;

/**
 * Best-effort parse of an audit log's free-text `details` string into a
 * structured before/after diff, for the handful of admin actions that log a
 * plain-English "Changed X from Y to Z" or "Reset X (was Y)" sentence
 * (system_setting_changed, system_setting_reset, update_name, update_email,
 * update_plan). Returns null for every other action's details, which keep
 * rendering as the plain sentence they already are.
 */
export function parseChangeDiff(details: string | null): ChangeDiff | null {
  if (!details) return null;

  const reset = RESET_TO_DEFAULT.exec(details);
  if (reset) {
    return { field: reset[1], from: reset[2], to: "default" };
  }

  const changed = CHANGED_FROM_TO.exec(details);
  if (changed) {
    let field = changed[1].trim();
    field = field.replace(/^changed\s+/i, "").trim();
    field = field.replace(/^"(.*)"$/, "$1");
    return { field, from: changed[2], to: changed[3] };
  }

  return null;
}

/**
 * Who an audit row says acted, in words, for any row the table can hold.
 *
 * A row has no staff member when the system wrote it, when an outside service
 * did, or when the staff account was deleted afterwards (the row keeps a
 * masked snapshot of the email in actor_label). Reading admin_email straight
 * off a row threw in render for all three and took the whole panel to the
 * error boundary, so every place that names the actor goes through here.
 */
export function auditActorName(
  log: Pick<
    AuditEntry,
    "admin_name" | "admin_email" | "actor_kind" | "actor_label"
  >,
): string {
  if (log.actor_kind === "system") return "System";
  if (log.admin_name) return log.admin_name;
  if (log.admin_email) return log.admin_email.split("@")[0];
  if (log.actor_kind === "integration") return log.actor_label || "Integration";
  if (log.actor_label) return `Deleted account ${log.actor_label}`;
  return "Unknown";
}

/**
 * Generate a human-readable sentence for an audit log entry
 */
export function getActionSentence(log: AuditEntry): string {
  const meta = ACTION_META[log.action];
  const adminName = auditActorName(log);
  const targetName =
    log.target_name ||
    (log.target_email ? log.target_email.split("@")[0] : null);

  if (meta?.verb) {
    if (targetName) {
      return `${adminName} ${meta.verb} ${targetName}`;
    }
    return `${adminName} ${meta.verb.replace(/ (for|to|from|of)$/, "")}`;
  }

  // Fallback
  const actionLabel = log.action.split("_").join(" ");
  return targetName
    ? `${adminName} performed "${actionLabel}" on ${targetName}`
    : `${adminName} performed "${actionLabel}"`;
}

/**
 * Get the fallback label for an action (converts snake_case to Title Case)
 */
export function getActionFallbackLabel(action: string): string {
  return action
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * Generate consistent avatar colors based on email
 */
export function getAvatarColorIndex(email: string): number {
  return email.split("").reduce((a, c) => a + c.charCodeAt(0), 0) % 5;
}

/**
 * Avatar colour rotation, indexed by getAvatarColorIndex above.
 *
 * This is decoration: the hue means nothing except "a different person".
 * Three of the five entries used to come from the --severity-* scale, which
 * encodes how bad a scan finding is, so an admin table showed avatars in
 * critical orange and medium yellow next to real severity chips using the
 * same colours for a real verdict. The fourth was raw emerald-500, the only
 * untokenised colour left in this file. --chart-2 through --chart-5 are the
 * categorical ramp, which is what a "tell these apart" palette is for.
 */
export const AVATAR_COLORS = [
  "bg-primary/15 text-primary",
  "bg-[hsl(var(--chart-2))]/15 text-[hsl(var(--chart-2))]",
  "bg-[hsl(var(--chart-3))]/15 text-[hsl(var(--chart-3))]",
  "bg-[hsl(var(--chart-4))]/15 text-[hsl(var(--chart-4))]",
  "bg-[hsl(var(--chart-5))]/15 text-[hsl(var(--chart-5))]",
];

export { formatBytes } from "@/lib/ui/format-bytes";

/**
 * Absolute timestamp formatter for admin tables.
 *
 * Four private copies of this lived in components/admin/features (backup and
 * billing-overview without seconds, email-logs and error-logs with), so the
 * same panel showed two different precisions depending on which tab you were
 * on. One function with an explicit flag instead: log views pass
 * `withSeconds` because ordering within a minute is the point there.
 */
export function formatTimestamp(iso: string, withSeconds = false): string {
  return formatDateTime(iso, withSeconds);
}

/** The date half of formatTimestamp. Both are lib/ui/format-date.ts under admin's names. */
export function formatDay(iso: string): string {
  return formatDate(iso);
}

/**
 * Truncate text with ellipsis
 */
export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return text.slice(0, maxLength - 3) + "...";
}
