import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { SeverityName } from "@/lib/config/client-constants";
import { severityCounter, severityLabeller } from "./severity";

/**
 * The word for a severity in the reader's language, from the `severity` messages.
 *
 *   const severityLabel = useSeverityLabel();
 *   <Badge>{severityLabel(finding.severity)}</Badge>
 *
 * SEVERITY_TONE's `label` is the English one and stays what a surface that is
 * not translated yet prints; a translated surface uses this instead.
 */
export function useSeverityLabel(): (severity: SeverityName) => string {
  const t = useTranslations("severity");
  return useMemo(() => severityLabeller(t), [t]);
}

/**
 * The severity word that goes after a count and agrees with it.
 *
 *   {count} {severityWord("medium", count)}
 */
export function useSeverityWord(): (
  severity: SeverityName,
  count: number,
) => string {
  const t = useTranslations("severity");
  return useMemo(() => severityCounter(t), [t]);
}
