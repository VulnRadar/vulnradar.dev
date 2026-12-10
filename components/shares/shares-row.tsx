"use client";

import {
  ExternalLink,
  Trash2,
  Loader2,
  Share2,
  Clock,
  Copy,
  Check,
  MoreHorizontal,
  Globe,
  EyeOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { pluralize } from "@/lib/ui/plural";
import { formatDateTime } from "@/lib/ui/format-date";
import { getSiteGrade } from "@/lib/scanner/site-grade";
import { ActionMenu } from "@/components/shared/action-menu";
import { InfoHint } from "@/components/shared/info-hint";
import {
  CopiedAnnouncement,
  useCopyFeedback,
} from "@/components/shared/copy-feedback";
import type { Share } from "./shares-types";
import { getSeverityInfo, formatExpiry, getShareUrl } from "./shares-types";

interface SharesRowProps {
  share: Share;
  revoking: boolean;
  togglingPubliclyListed: boolean;
  onRevoke: (id: number) => void;
  onOpenShareModal: (share: Share) => void;
  onTogglePubliclyListed: (share: Share) => void;
}

export function SharesRow({
  share,
  revoking,
  togglingPubliclyListed,
  onRevoke,
  onOpenShareModal,
  onTogglePubliclyListed,
}: SharesRowProps) {
  const { copied, copy } = useCopyFeedback();
  const severity = getSeverityInfo(share);
  const expiry = formatExpiry(share.expiresAt);
  const grade = getSiteGrade(share.findings);

  return (
    <div
      data-share-row
      className={cn(
        "group relative grid max-sm:[grid-template-columns:36px_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1.5 py-3 pl-4 pr-3 transition-colors hover:bg-muted/30",
        "sm:grid-cols-[36px_minmax(0,1fr)_130px_76px] sm:gap-3 sm:gap-y-0.5 sm:py-3.5 sm:pr-4",
        "lg:grid-cols-[36px_minmax(0,1fr)_190px_110px_150px_76px]",
      )}
    >
      <span
        aria-hidden
        className={cn("absolute inset-y-0 left-0 w-[3px]", severity.rail)}
      />

      {/* The grade, worked out from the findings the row already holds, as the
          scan result's own tile does. */}
      <span
        aria-hidden
        className={cn(
          "grid size-9 place-items-center sm:col-start-1 sm:row-span-2 sm:row-start-1 lg:row-span-1 rounded-md text-[15px] font-bold leading-none ring-1 ring-inset ring-current/30",
          severity.bg,
          severity.color,
        )}
      >
        {grade}
      </span>

      {/* Report */}
      <div className="min-w-0">
        <p className="truncate font-mono text-sm font-medium text-foreground">
          {share.url}
        </p>
        {/* A div, not a p with truncate: the hint is a button, and a clipped
            box would cut its focus ring. Nothing in it is long. */}
        <div className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
          <span>{share.token.slice(0, 14)}...</span>
          {share.publiclyListed && (
            <>
              <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-1.5 py-0.5 font-sans text-[11px] normal-case text-primary">
                <Globe aria-hidden className="h-2.5 w-2.5" />
                Public
              </span>
              <InfoHint
                label="About public listing"
                size="sm"
                className="-my-1"
              >
                Listed in the public scans directory, so anyone can find this
                report without the link. Unlist it from the row menu to take it
                out.
              </InfoHint>
            </>
          )}
        </div>
      </div>

      {/* Actions. Always visible: a control that appears on hover is not there
          for a keyboard or a phone. 44px targets below sm. */}
      <div className="flex items-center justify-end gap-0.5 max-sm:col-start-3 max-sm:row-start-1 max-sm:self-start sm:col-start-4 sm:row-span-2 sm:row-start-1 lg:col-start-6 lg:row-span-1">
        <Button
          variant="ghost"
          size="icon"
          className="h-11 w-11 sm:h-8 sm:w-8"
          onClick={() => copy(getShareUrl(share.token))}
          title="Copy link"
          aria-label="Copy share link"
        >
          {copied ? (
            <Check className="h-4 w-4 text-[hsl(var(--success))]" />
          ) : (
            <Copy className="h-4 w-4" />
          )}
        </Button>
        <CopiedAnnouncement copied={copied} noun="share link" />
        <ActionMenu
          label="Share actions"
          trigger={
            <Button
              variant="ghost"
              size="icon"
              className="h-11 w-11 sm:h-8 sm:w-8"
              aria-label="Open share actions menu"
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          }
          items={[
            {
              key: "share",
              label: "Share",
              icon: Share2,
              onSelect: () => onOpenShareModal(share),
            },
            {
              key: "view",
              label: "View report",
              icon: ExternalLink,
              onSelect: () =>
                window.open(
                  `/shared/${share.token}`,
                  "_blank",
                  "noopener,noreferrer",
                ),
            },
            {
              key: "list",
              label: share.publiclyListed ? "Unlist" : "List publicly",
              icon: togglingPubliclyListed
                ? Loader2
                : share.publiclyListed
                  ? EyeOff
                  : Globe,
              disabled: togglingPubliclyListed,
              onSelect: () => onTogglePubliclyListed(share),
            },
            { separator: true },
            {
              key: "revoke",
              label: "Revoke link",
              icon: revoking ? Loader2 : Trash2,
              danger: true,
              disabled: revoking,
              onSelect: () => onRevoke(share.id),
            },
          ]}
        />
      </div>

      {/* Verdict */}
      <div className="flex min-w-0 items-baseline gap-2 whitespace-nowrap max-sm:col-start-2 sm:col-start-2 sm:row-start-2 lg:col-start-3 lg:row-start-1">
        <b className={cn("text-[13.5px] font-semibold", severity.color)}>
          {severity.label}
        </b>
        <span className="text-xs tabular-nums text-muted-foreground">
          {pluralize(share.findingsCount, "finding")}
        </span>
      </div>

      {/* Scanned and Expires share a line on a phone. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted-foreground max-sm:col-start-2 sm:contents">
        <span className="whitespace-nowrap sm:hidden lg:block lg:col-start-4 lg:row-start-1 lg:text-sm">
          {formatDateTime(share.scannedAt)}
        </span>
        {/* The one fact people come here to change is the control that opens
            the share dialog, where the expiry choices live. */}
        <button
          type="button"
          onClick={() => onOpenShareModal(share)}
          aria-label={`${expiry.spoken}. Change when it expires.`}
          title="Change when this link expires"
          className={cn(
            "inline-flex w-fit items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-left text-[12.5px] transition-colors hover:text-foreground max-sm:min-h-11 sm:h-7 sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:self-center lg:col-start-5 lg:row-span-1",
            focus.ring,
            expiry.soon
              ? "border-[hsl(var(--warning))]/40 text-[hsl(var(--warning))]"
              : "border-border text-muted-foreground",
          )}
        >
          <Clock aria-hidden className="h-3.5 w-3.5 shrink-0" />
          {expiry.label}
        </button>
      </div>
    </div>
  );
}
