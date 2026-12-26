import Link from "next/link";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { ROUTES } from "@/lib/config/client-constants";
import { InlineAlert } from "@/components/shared/inline-alert";
import { ProgressStateIcon } from "@/components/scanner/progress-state-icon";
import { letterGradeValueClass } from "@/components/scanner/scan-summary";
import { SeverityBadge } from "@/components/scanner/severity-badge";
import { useApiErrorMessage } from "@/components/scanner/use-api-error-message";
import {
  isBulkItemOver,
  type BulkItem,
} from "@/app/dashboard/use-bulk-progress";
import { cn } from "@/lib/ui/utils";
import { useCheckText } from "@/components/scanner/use-check-text";

const OPEN_LINK =
  "inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-[hsl(var(--primary-text))] hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:min-h-6";

const resultHref = (id: string) => `${ROUTES.HISTORY}?scan=${id}`;

interface DashboardBulkResultProps {
  /** Why the whole batch was refused, when it was. */
  error: string | null;
  /** The batch, URL by URL, or null when there is none. */
  items: BulkItem[] | null;
  onDismiss: () => void;
}

/**
 * A bulk scan as it runs. The first finished URL's result stands on its own,
 * then every URL has a row: waiting its turn, being scanned, done with a link
 * to its result, or why there is none.
 */
export function DashboardBulkResult({
  error,
  items,
  onDismiss,
}: DashboardBulkResultProps) {
  const t = useTranslations("dashboard");
  const checkText = useCheckText();
  if (!items) {
    return error ? (
      <InlineAlert tone="error" className="mt-4" onDismiss={onDismiss}>
        {error}
      </InlineAlert>
    ) : null;
  }

  const run = items.filter((item) => item.state !== "refused");
  const over = run.filter(isBulkItemOver).length;
  const first = items.find((item) => item.state === "done");
  const status =
    run.length === 0
      ? t("bulkNoneRan")
      : over === run.length
        ? t("bulkAllDone", { count: run.length })
        : t("bulkProgress", { done: over, total: run.length });

  return (
    <section
      aria-label={t("bulkTitle")}
      className="mt-4 overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="flex items-start justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            {t("bulkTitle")}
          </h2>
          <p role="status" className="mt-1 text-sm text-foreground">
            {status}
          </p>
          {over < run.length && (
            <p className="mt-0.5 text-sm text-muted-foreground">
              {t("bulkLeaveNote")}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="-mr-2 -mt-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:h-7 sm:w-7"
          aria-label={t("bulkDismiss")}
        >
          <X aria-hidden className="h-4 w-4" />
        </button>
      </div>

      {first?.id && run.length > 1 && (
        <div className="px-4 pb-4">
          <div className="rounded-xl border border-border/50 bg-card/50 px-4 py-3">
            <p className="text-xs text-muted-foreground">{t("bulkFirst")}</p>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="min-w-0 wrap-anywhere font-mono text-sm font-medium text-foreground">
                {first.url}
              </span>
              <Outcome item={first} />
            </div>
            {!!first.top?.length && (
              <ul className="mt-2.5 space-y-1.5">
                {first.top.map((finding, i) => (
                  <li key={i} className="flex items-start gap-2.5 text-sm">
                    <SeverityBadge severity={finding.severity} />
                    <span className="min-w-0 text-foreground">
                      {checkText(finding.title)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Link href={resultHref(first.id)} className={cn(OPEN_LINK, "mt-2")}>
              {t("bulkOpenResult")}
            </Link>
          </div>
        </div>
      )}

      <ul
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scroll container has to take focus to be scrolled from the keyboard
        tabIndex={0}
        aria-label={t("bulkTitle")}
        className="max-h-96 divide-y divide-border overflow-y-auto border-t border-border focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {items.map((item, i) => (
          // A batch may name one URL twice, so the position is the key.
          <li key={i}>
            <BulkRow item={item} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function BulkRow({ item }: { item: BulkItem }) {
  const t = useTranslations("dashboard");
  const apiErrorText = useApiErrorMessage();
  const row =
    "flex min-h-11 flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2";
  const url = (
    <span className="min-w-0 grow basis-40 wrap-anywhere font-mono text-xs text-foreground">
      {item.url}
    </span>
  );

  const { state } = item;
  if (state === "done") {
    return (
      <Link
        href={resultHref(item.id ?? "")}
        className={cn(
          row,
          "transition-colors hover:bg-muted/40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        )}
      >
        <ProgressStateIcon state={item.partial ? "problem" : "done"} />
        {url}
        <Outcome item={item} />
      </Link>
    );
  }

  const why =
    state === "lost"
      ? t("bulkLostBody")
      : state === "failed" || state === "refused"
        ? apiErrorText(item.error, t("bulkRefusedFallback"))
        : null;
  return (
    <div className={row}>
      <ProgressStateIcon
        state={state === "waiting" || state === "scanning" ? state : "problem"}
      />
      {url}
      <span
        className={cn(
          "shrink-0 text-xs",
          state === "scanning"
            ? "font-medium text-foreground"
            : "text-muted-foreground",
        )}
      >
        {t(STATE_KEY[state])}
      </span>
      {why && (
        <span className="basis-full pl-7 text-xs text-muted-foreground">
          {why}
        </span>
      )}
    </div>
  );
}

const STATE_KEY = {
  waiting: "bulkWaiting",
  scanning: "bulkScanning",
  failed: "bulkFailed",
  refused: "bulkNotScanned",
  lost: "bulkLost",
} as const satisfies Record<Exclude<BulkItem["state"], "done">, string>;

/** The grade and the findings count of a finished URL. */
function Outcome({ item }: { item: BulkItem }) {
  const t = useTranslations("dashboard");
  return (
    <span className="ml-auto flex shrink-0 flex-wrap items-baseline gap-x-2.5 text-xs tabular-nums text-muted-foreground">
      {item.grade && (
        <span
          className={cn(
            "text-sm font-semibold",
            letterGradeValueClass(item.grade),
          )}
        >
          <span className="sr-only">{t("bulkGrade")} </span>
          {item.grade}
        </span>
      )}
      {item.partial && (
        <span className="font-medium text-[hsl(var(--warning))]">
          {t("bulkPartial")}
        </span>
      )}
      {t("bulkFindings", { count: item.summary?.total ?? 0 })}
    </span>
  );
}
