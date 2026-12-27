"use client";

import { ArrowLeft, Globe, Lock } from "lucide-react";
import { useTranslations } from "next-intl";
import { ScanActionsMenu } from "@/components/scanner/scan-actions-menu";
import { shortUrl } from "@/lib/ui/parse-url";
import { AuthenticatedBadge } from "@/components/scanner/authenticated-badge";
import { ResultProgressLines } from "@/components/scanner/result-next-steps";
import type { ScanResult, Vulnerability } from "@/lib/scanner/types";
import { CopyableHeading } from "@/components/shared/copyable-heading";

interface HistoryDetailHeaderProps {
  scanDetail: ScanResult;
  scanId: string;
  isOwner: boolean;
  isPublic: boolean;
  onBack: () => void;
  onDeleted: () => void;
  onVerified: (findings: Vulnerability[]) => void;
  onSummaryGenerated?: (summary: string) => void;
  onPrivacyChanged: (isPublic: boolean) => void;
}

export function HistoryDetailHeader({
  scanDetail,
  scanId,
  isOwner,
  isPublic,
  onBack,
  onDeleted,
  onVerified,
  onSummaryGenerated,
  onPrivacyChanged,
}: HistoryDetailHeaderProps) {
  const th = useTranslations("history");
  return (
    <div data-skeleton-section="header" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            aria-label={th("backToHistory")}
            // 44px below sm: this is the only way back out of a scan detail
            // on a phone and at 28px it was under the touch minimum, sitting
            // right beside the URL button it is easy to hit by mistake.
            className="inline-flex h-11 w-11 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-md border border-border/60 bg-muted/40 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft aria-hidden className="h-4 w-4" />
          </button>
          {/* The scanned URL is what this view is about, so it is the page
              heading. Opening a scan from /history swaps out the list branch
              and the list's "History" h1 goes with it, so the detail view had
              no h1 at all: the document lost its title landmark and a reader
              moving by heading found nothing to land on.

              The h1 wraps the button rather than sitting inside it. A button's
              content model is phrasing content and a heading is not, so the
              other way round would be invalid markup. */}
          <CopyableHeading
            value={scanDetail.url}
            display={shortUrl(scanDetail.url)}
            noun="URL"
          />
          {scanDetail.authenticated && (
            <AuthenticatedBadge className="shrink-0" />
          )}
        </div>

        {/* One row, one line height: the visibility, the full URL and the
            icons all sit on the same 20px line, so the mono URL no longer
            rides higher than the words beside it. The URL repeats the heading
            minus the scheme, so a phone drops it. */}
        {/* Indented to the title, past the back button (44px, 28px from sm)
            and its 10px gap, so the line reads as the title's subtitle. */}
        <p
          data-result-meta
          className="order-last flex w-full min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 pl-[54px] text-[13px] leading-5 text-muted-foreground sm:pl-[38px]"
        >
          <span className="inline-flex items-center gap-1.5 text-foreground">
            {isPublic ? (
              <Globe
                aria-hidden
                className="h-3.5 w-3.5 text-muted-foreground"
              />
            ) : (
              <Lock aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
            )}
            {isPublic ? th("visibilityPublic") : th("visibilityPrivate")}
          </span>
          <span className="hidden min-w-0 wrap-anywhere font-mono text-[12.5px] leading-5 sm:inline">
            {scanDetail.url}
          </span>
        </p>

        {/* The row container sets the line the "..." trigger shares with its
            neighbours: every control in it is 32px and centred on the same
            axis, so the round trigger is no longer lower than the buttons. */}
        <div
          data-result-actions
          className="flex h-8 shrink-0 flex-wrap items-center gap-2"
        >
          <ScanActionsMenu
            result={scanDetail}
            scanId={scanId}
            isOwner={isOwner}
            onDeleted={onDeleted}
            onVerified={onVerified}
            onSummaryGenerated={onSummaryGenerated}
            isPublic={isPublic}
            onPrivacyChanged={onPrivacyChanged}
          />
        </div>
      </div>

      <ResultProgressLines result={scanDetail} scanId={scanId} />
    </div>
  );
}
