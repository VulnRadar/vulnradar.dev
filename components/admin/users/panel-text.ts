/**
 * The words this folder shares for values that are decided elsewhere: role
 * ids, the refusal sentences of lib/auth/permissions-client.ts (which the
 * server also reads), and dates in the reader's language.
 */
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { STAFF_ROLE_LABELS } from "@/lib/config/client-constants";
import { NOTE_REFUSAL, TARGET_REFUSAL } from "@/lib/auth/permissions-client";

/** `STAFF_ROLE_LABELS[role] || role`, translated. */
export function useRoleLabel(): (role: string) => string {
  const t = useTranslations("adminPeople");
  return (role) => (STAFF_ROLE_LABELS[role] ? t(`users.roles.${role}`) : role);
}

export const REFUSAL_KEYS: ReadonlyMap<string, string> = new Map([
  ...Object.entries(TARGET_REFUSAL).map(
    ([id, text]) => [text, id] as [string, string],
  ),
  [NOTE_REFUSAL.self, "noteSelf"],
  [NOTE_REFUSAL.notAuthor, "noteNotAuthor"],
]);

export function useRefusalText(): (refusal: string | null) => string | null {
  const t = useTranslations("adminPeople");
  return (refusal) => {
    const key = refusal === null ? undefined : REFUSAL_KEYS.get(refusal);
    return key ? t(`users.refusal.${key}`) : refusal;
  };
}

/** lib/ui/format-date.ts and relative-time.ts, in the reader's language. */
export function useDates() {
  const t = useTranslations("adminPeople");
  const fmt = useFormatters();
  const unknown = () => t("users.unknownDate");
  const date = (value: string | Date) => fmt.date(value) ?? unknown();
  const monthDay = (value: string | Date) => fmt.monthDay(value) ?? unknown();
  return {
    date,
    monthDay,
    dateTime: (value: string | Date) => fmt.dateTime(value) ?? unknown(),
    /** "5m ago", then a date past a week; "" for an unreadable value. */
    ago(value: string | Date): string {
      const then = new Date(value).getTime();
      if (Number.isNaN(then)) return "";
      const minutes = Math.floor((Date.now() - then) / 60_000);
      if (minutes < 1) return t("users.ago.now");
      if (minutes < 60) return t("users.ago.minutes", { count: minutes });
      const hours = Math.floor(minutes / 60);
      if (hours < 24) return t("users.ago.hours", { count: hours });
      const days = Math.floor(hours / 24);
      if (days < 7) return t("users.ago.days", { count: days });
      return new Date(then).getFullYear() === new Date().getFullYear()
        ? monthDay(value)
        : date(value);
    },
  };
}
