import { useLocale, useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { auditActorName, formatRelativeTime } from "@/components/admin/utils";
import type { AuditEntry } from "@/components/admin/types";

/** "5m ago" as the English panel words it; other languages use the formatter. */
export function useRelativeTime() {
  const locale = useLocale();
  const fmt = useFormatters();
  return (iso: string) =>
    locale === "en"
      ? formatRelativeTime(new Date(iso))
      : (fmt.relativeTime(iso) ?? "");
}

/** auditActorName, with its fallback words in the reader's language. */
export function useActorName() {
  const t = useTranslations("adminActivity.actor");
  return (log: Parameters<typeof auditActorName>[0]) => {
    if (log.actor_kind === "system") return t("system");
    const name = auditActorName(log);
    if (log.admin_name || log.admin_email) return name;
    if (log.actor_kind === "integration") {
      return log.actor_label || t("integration");
    }
    if (name === "Former staff member") return t("formerStaff");
    return log.actor_label ? name : t("unknown");
  };
}

/** The area's name; an id with no message (a newer row) shows as itself. */
export function useAreaLabel() {
  // Full paths: the i18n key checks match a template by its static start.
  const t = useTranslations();
  return (id: NonNullable<AuditEntry["subsystem"]> | string) =>
    t.has(`adminActivity.areas.${id}`) ? t(`adminActivity.areas.${id}`) : id;
}
