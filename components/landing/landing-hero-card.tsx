import { useLocale, useTranslations } from "next-intl";
import { useSeverityLabel } from "@/lib/i18n/hooks";
import { SEVERITY_TONE } from "@/components/scanner/severity-badge";
import { cn } from "@/lib/ui/utils";
import { SAMPLE_FINDING } from "./sample-finding";

/**
 * The hero's visual: a result card in the shape of the real report (grade,
 * host, severity counts, one finding row, the fix), built from the same
 * sample finding "This is a finding, in full" shows further down. The product
 * is the picture, so there is no illustration.
 *
 * Counts that are parts of a whole read as dot, number and label (the strip
 * language of the result page), never as big coloured numbers.
 */
export function LandingHeroCard() {
  const t = useTranslations("landing");
  const locale = useLocale();
  const severityLabel = useSeverityLabel();
  const f = SAMPLE_FINDING;
  const tone = SEVERITY_TONE[f.severity];

  return (
    <figure
      aria-label={t("heroCard.aria", { host: f.host })}
      className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="flex items-center gap-3 border-b border-border px-4 py-3.5">
        <span
          aria-hidden="true"
          className={cn(
            "grid h-10 w-10 shrink-0 place-items-center rounded-md text-xl font-bold",
            tone.surface,
            tone.text,
          )}
        >
          {f.grade}
        </span>
        <span className="min-w-0 truncate font-mono text-sm text-foreground">
          {f.host}
        </span>
        <ul className="ml-auto flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
          {f.counts.map(({ severity, count }, i) => (
            <li
              key={severity}
              // Two counts on a phone: the third is the quietest and the row
              // has to fit beside the host.
              className={cn(
                "flex items-center gap-1.5",
                i > 1 && "max-sm:hidden",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "h-2 w-2 rounded-full",
                  SEVERITY_TONE[severity].solid,
                )}
              />
              <span className="tabular-nums text-foreground">{count}</span>
              {severityLabel(severity).toLocaleLowerCase(locale)}
            </li>
          ))}
        </ul>
      </div>

      <div className="flex items-start gap-3 px-4 py-3.5">
        <span
          aria-hidden="true"
          className={cn("mt-1 h-10 w-1 shrink-0 rounded-full", tone.solid)}
        />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-snug text-foreground">
            {t("sample.title")}
          </p>
          <p className="mt-1 text-sm leading-snug text-muted-foreground">
            {t("sample.summary")}
          </p>
        </div>
        <span className="shrink-0 rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs text-muted-foreground">
          {t("sample.category")}
        </span>
      </div>

      <p className="px-4 pb-2 text-xs text-muted-foreground">
        {t("heroCard.fixFor")}
      </p>
      <pre
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scroll container has to take focus to be scrolled from the keyboard
        tabIndex={0}
        className="mx-4 mb-4 overflow-x-auto rounded-md border border-border bg-background p-3 font-mono text-xs leading-6 text-muted-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <code>
          <span className="text-[hsl(var(--success))]">
            add_header Strict-Transport-Security
          </span>
          {"\n  "}
          &quot;max-age=63072000; includeSubDomains&quot; always;
        </code>
      </pre>
    </figure>
  );
}
