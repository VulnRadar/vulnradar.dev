import { useLocale } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { formatRelativeTime } from "@/lib/ui/relative-time";

/** "5m ago" as it has always read in English, the reader's words elsewhere. */
export function useRelativeAge(): (iso: string) => string {
  const locale = useLocale();
  const fmt = useFormatters();
  return (iso) =>
    locale === "en" ? formatRelativeTime(iso) : (fmt.relativeTime(iso) ?? "");
}
