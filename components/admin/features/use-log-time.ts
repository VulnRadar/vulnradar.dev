import { useLocale } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { formatDateTime } from "@/lib/ui/format-date";
import { formatRelativeTime } from "@/lib/ui/relative-time";

/** Timestamps for the backup and log panels, in the reader's language. */
export function useLogTime() {
  const locale = useLocale();
  const fmt = useFormatters();
  return {
    // English keeps the admin's compact "5m ago"; Intl would say "5 min. ago".
    ago: (iso: string) =>
      locale === "en" ? formatRelativeTime(iso) : (fmt.relativeTime(iso) ?? ""),
    at: (iso: string, seconds = false) =>
      fmt.dateTime(iso, { seconds }) ?? formatDateTime(iso, seconds),
  };
}
