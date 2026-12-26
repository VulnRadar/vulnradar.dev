import { useTranslations } from "next-intl";
import {
  SEVERITY_ORDER,
  SEVERITY_TONE,
} from "@/components/scanner/severity-badge";
import { useSeverityLabel } from "@/lib/i18n/severity-hooks";
import type { Severity } from "@/lib/scanner/types";
import { cn } from "@/lib/ui/utils";

/**
 * Horizontal distribution of findings by severity. Reads as one bar rather
 * than five cards, and the segment widths carry the information.
 */
export function SeverityDistribution({
  counts,
  className,
}: {
  counts: Record<Severity, number>;
  className?: string;
}) {
  const t = useTranslations("result");
  const tSeverity = useTranslations("severity");
  const severityLabel = useSeverityLabel();
  const total = SEVERITY_ORDER.reduce((sum, s) => sum + (counts[s] || 0), 0);

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div
        className="flex h-2 w-full overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={
          total === 0
            ? t("findings", { count: 0 })
            : SEVERITY_ORDER.filter((s) => counts[s] > 0)
                .map((s) =>
                  tSeverity("severityCount", {
                    count: counts[s],
                    severity: severityLabel(s),
                  }),
                )
                .join(", ")
        }
      >
        {total > 0 &&
          SEVERITY_ORDER.map((s) => {
            const count = counts[s] || 0;
            if (count === 0) return null;
            return (
              <span
                key={s}
                className={cn("h-full", SEVERITY_TONE[s].solid)}
                style={{ width: `${(count / total) * 100}%` }}
              />
            );
          })}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {SEVERITY_ORDER.map((s) => {
          const count = counts[s] || 0;
          const tone = SEVERITY_TONE[s];
          return (
            <span
              key={s}
              className={cn(
                "inline-flex items-center gap-1.5 text-xs",
                count > 0 ? "text-foreground" : "text-muted-foreground",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "h-2 w-2 rounded-full shrink-0",
                  count > 0 ? tone.solid : "bg-muted-foreground/30",
                )}
              />
              <span className="font-semibold tabular-nums">{count}</span>
              <span className="text-muted-foreground">{severityLabel(s)}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}
