import { useLocale, useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import {
  auditActorName,
  auditEventLabel,
  formatRelativeTime,
  getActionSentence,
} from "@/components/admin/utils";
import { renderAuditSentence } from "@/lib/audit/redact";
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

/** The event's name; one no message covers (a retired event) keeps its own. */
export function useEventLabel() {
  const t = useTranslations();
  return (action: string) =>
    t.has(`adminEvents.labels.${action}`)
      ? t(`adminEvents.labels.${action}`)
      : auditEventLabel(action);
}

/**
 * getActionSentence in the reader's language. A platform event has a sentence
 * per language. A staff action is composed from an English verb, so other
 * languages name the actor, the event and the account instead.
 */
export function useActionSentence() {
  const locale = useLocale();
  const t = useTranslations();
  const eventLabel = useEventLabel();
  const actorName = useActorName();
  return (log: AuditEntry): string => {
    if (locale === "en") return getActionSentence(log);
    const key = `adminEvents.sentences.${log.action}` as const;
    // Raw: the row's own facts fill {name}, and a missing one reads "unknown".
    if (t.has(key))
      return renderAuditSentence(t.raw(key), log.metadata ?? null, {
        none: t("adminEvents.none"),
        unknown: t("adminEvents.unknown"),
      });
    const values = { actor: actorName(log), event: eventLabel(log.action) };
    const target = log.target_name || log.target_email?.split("@")[0];
    return target
      ? t("adminEvents.staffOn", { ...values, target })
      : t("adminEvents.staff", values);
  };
}
