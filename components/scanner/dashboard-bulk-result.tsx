import Link from "next/link";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { ROUTES } from "@/lib/config/constants";

interface DashboardBulkResultProps {
  result: {
    /** Every URL the request sent, the refused and the skipped included. */
    submitted: number;
    successful: number;
    failed: number;
    skipped: number;
    /** Set when the whole batch was refused (bulk scanning switched off for
     *  the deployment, a rejected request, a server or network failure). The
     *  counts alone would report that as "0 of 10 queued, 10 were refused",
     *  which is true and says nothing about why. */
    error?: string;
  };
  onDismiss: () => void;
}

export function DashboardBulkResult({
  result,
  onDismiss,
}: DashboardBulkResultProps) {
  const t = useTranslations("dashboard");
  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-card px-4 py-3">
      {/* "Scanned" was a lie. POST /api/v4/scan/bulk queues background jobs
          and returns immediately, so this count is scans accepted, not scans
          finished: it hit its total the instant the request was
          acknowledged, while every scan was still running server-side, and
          any that later failed was counted as a success. Say "queued", which
          is what the number actually is. */}
      <p className="min-w-0 text-sm text-foreground" role="status">
        {result.error ? (
          <span className="text-destructive">{result.error}</span>
        ) : (
          t.rich("bulkQueued", {
            successful: result.successful,
            submitted: result.submitted,
            n: (chunks) => (
              <span className="font-semibold tabular-nums">{chunks}</span>
            ),
          })
        )}
        {!result.error && result.failed > 0 && (
          <>
            {" "}
            {t.rich("bulkRefused", {
              count: result.failed,
              d: (chunks) => (
                <span className="font-semibold tabular-nums text-destructive">
                  {chunks}
                </span>
              ),
              m: (chunks) => (
                <span className="text-muted-foreground">{chunks}</span>
              ),
            })}
          </>
        )}
        {!result.error && result.skipped > 0 && (
          <>
            {" "}
            {t.rich("bulkSkipped", {
              count: result.skipped,
              w: (chunks) => (
                <span className="font-semibold tabular-nums text-[hsl(var(--severity-medium))]">
                  {chunks}
                </span>
              ),
              m: (chunks) => (
                <span className="text-muted-foreground">{chunks}</span>
              ),
            })}
          </>
        )}
      </p>

      <div className="ml-auto flex shrink-0 items-center gap-1">
        {result.successful > 0 && (
          <Link
            href={ROUTES.HISTORY}
            className="rounded-md px-2 py-1 text-sm font-medium text-primary transition-colors hover:bg-primary/10 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t("bulkOpenHistory")}
          </Link>
        )}
        <button
          type="button"
          onClick={onDismiss}
          className="inline-flex h-11 w-11 sm:h-7 sm:w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={t("bulkDismiss")}
        >
          <X aria-hidden className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
