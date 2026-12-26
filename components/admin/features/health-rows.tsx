import { Fragment, useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle, CheckCircle2, HelpCircle } from "lucide-react";
import { InlineAlert } from "@/components/shared/inline-alert";
import { cn } from "@/lib/ui/utils";
import type {
  HealthNotice,
  HealthRow,
  HealthState,
} from "./health-overview-utils";
import type { AdminWords } from "./queue-status-utils";

/** What the health builders need to answer in the reader's language. */
export function useHealthWords(): AdminWords {
  const t = useTranslations("adminSystem") as unknown as AdminWords["t"];
  const locale = useLocale();
  return useMemo(() => ({ t, locale }), [t, locale]);
}

const STATE_STYLES: Record<
  HealthState,
  { dot: string; label: string; icon: typeof CheckCircle2 }
> = {
  crit: {
    dot: "bg-destructive",
    label: "text-destructive",
    icon: AlertTriangle,
  },
  warn: {
    dot: "bg-[hsl(var(--warning))]",
    label: "text-[hsl(var(--warning))]",
    icon: AlertTriangle,
  },
  ok: {
    dot: "bg-[hsl(var(--success))]",
    label: "text-muted-foreground",
    icon: CheckCircle2,
  },
  unknown: {
    dot: "bg-muted-foreground/40",
    label: "text-muted-foreground",
    icon: HelpCircle,
  },
};

/** The Overview's checks, worst first. The panel's loading picture draws the
 *  same list from what the server already read. */
export function HealthRows({
  rows,
  notices,
  onNavigate,
}: {
  rows: HealthRow[];
  notices: HealthNotice[];
  onNavigate: (tab: string) => void;
}) {
  const t = useTranslations("adminSystem.healthRows");
  // Worst first, like the rows: after any critical row, before the rest.
  const firstNonCrit = rows.findIndex((r) => r.state !== "crit");
  const noticesAt = firstNonCrit === -1 ? rows.length : firstNonCrit;
  const noticeRows = notices.map((notice) => (
    <li key={notice.key} className="px-5 py-4">
      <InlineAlert tone="warning" live="off" title={notice.title}>
        <p className="wrap-break-word">{notice.text}</p>
      </InlineAlert>
    </li>
  ));
  return (
    <ul className="divide-y divide-border/50 border-t border-border/50">
      {rows.map((row, i) => {
        const style = STATE_STYLES[row.state];
        return (
          <Fragment key={row.key}>
            {i === noticesAt && noticeRows}
            <li>
              <a
                href={`/admin?tab=${row.tab}`}
                onClick={(e) => {
                  if (!e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    onNavigate(row.tab);
                  }
                }}
                className="flex items-start gap-3 px-5 py-4 transition-colors hover:bg-muted/20 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <span
                  className={cn(
                    "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                    style.dot,
                  )}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-sm font-medium text-foreground">
                      {row.label}
                    </span>
                    <span
                      suppressHydrationWarning
                      className={cn(
                        "font-mono text-xs tabular-nums",
                        style.label,
                      )}
                    >
                      {row.value}
                    </span>
                  </div>
                  {/* The loading picture is in the first HTML, and an age may
                      read a minute later by the time it hydrates. */}
                  <p
                    suppressHydrationWarning
                    className="mt-0.5 text-xs leading-relaxed text-muted-foreground"
                  >
                    {row.detail}
                  </p>
                </div>
                {/* The state word carries the meaning for anyone who cannot
                    use the dot's colour. */}
                <span className="sr-only">{t(`state.${row.state}`)}</span>
              </a>
            </li>
          </Fragment>
        );
      })}
      {noticesAt === rows.length && noticeRows}
      {rows.length === 0 && notices.length === 0 && (
        <li className="px-5 py-10 text-center text-sm text-muted-foreground">
          {t("noChecks")}
        </li>
      )}
    </ul>
  );
}
