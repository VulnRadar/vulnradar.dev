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
  Timer,
  Bug,
  Globe,
  EyeOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/ui/utils";
import { InfoHint } from "@/components/shared/info-hint";
import {
  CopiedAnnouncement,
  useCopyFeedback,
} from "@/components/shared/copy-feedback";
import type { Share } from "./shares-types";
import {
  getSeverityInfo,
  formatRelativeTime,
  formatExpiry,
  getShareUrl,
} from "./shares-types";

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

  return (
    <div className="group relative flex flex-col gap-2 border-l-2 border-transparent py-3 pl-4 pr-4 transition-colors hover:bg-muted/30 sm:grid sm:grid-cols-[minmax(0,1fr)_100px_120px_80px] lg:grid-cols-[1fr_110px_100px_110px_120px_80px] sm:items-center sm:gap-4 sm:py-3.5">
      <span
        aria-hidden
        className={cn("absolute inset-y-0 left-0 w-[3px]", severity.rail)}
      />
      {/* URL */}
      <div className="flex min-w-0 items-center gap-3">
        <div className="min-w-0">
          <p className="truncate font-mono text-sm font-medium text-foreground">
            {share.url}
          </p>
          {/* A div, not a p with truncate: the hint is a button, and a
              clipped box would cut its focus ring. Nothing in it is long. */}
          <div className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
            <span className="sm:hidden">{share.token.slice(0, 14)}...</span>
            {share.publiclyListed && (
              <>
                <span className="inline-flex items-center gap-1 font-sans normal-case text-[10px] text-primary">
                  <Globe aria-hidden className="h-2.5 w-2.5" />
                  Public
                </span>
                <InfoHint
                  label="About public listing"
                  size="sm"
                  className="-my-1"
                >
                  Listed in the public scans directory, so anyone can find this
                  report without the link. Unlist it from the row menu to take
                  it out.
                </InfoHint>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Status */}
      <div className="flex items-center gap-1.5 sm:hidden lg:flex">
        <span className={cn("text-sm font-medium", severity.color)}>
          {severity.label}
        </span>
      </div>

      {/* Findings */}
      <div className="flex items-center gap-1.5 text-muted-foreground">
        <Bug aria-hidden className="h-3.5 w-3.5" />
        <span className="text-sm tabular-nums text-muted-foreground">
          {share.findingsCount}{" "}
          {share.findingsCount === 1 ? "finding" : "findings"}
        </span>
      </div>

      {/* Shared */}
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground sm:hidden lg:flex">
        <Clock aria-hidden className="hidden h-3.5 w-3.5 sm:block" />
        {formatRelativeTime(new Date(share.scannedAt))}
      </div>

      {/* Expires.
          This was a second line of inert text under the shared date, in a
          column headed "Shared", so the one fact people come here to change
          looked like a caption on a different fact. It gets its own column
          and is the control that opens the share dialog, which is where the
          expiry presets live: previously the only route there was hovering
          the row to reveal the kebab and picking an item labelled "Share",
          which says nothing about expiry. */}
      <div className="flex items-center">
        <button
          type="button"
          onClick={() => onOpenShareModal(share)}
          aria-label={`${expiry.spoken}. Change when it expires.`}
          title="Change when this link expires"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-1.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0 sm:py-1"
        >
          <Timer aria-hidden className="h-3.5 w-3.5 shrink-0" />
          <span className="underline decoration-dotted underline-offset-2">
            {expiry.label}
          </span>
        </button>
      </div>

      {/* Actions */}
      {/* 32px buttons 4px apart are under the touch minimum and too close to
          hit reliably, and the overflow menu is the only route to Revoke
          Access. Both get a 44px target and more separation below sm. */}
      <div className="flex items-center justify-end gap-2 sm:gap-1 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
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
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-11 w-11 sm:h-8 sm:w-8"
              aria-label="Open share actions menu"
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onClick={() => onOpenShareModal(share)}>
              <Share2 className="h-4 w-4 mr-2" />
              Share
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <a
                href={`/shared/${share.token}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink className="h-4 w-4 mr-2" />
                View report
              </a>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => onTogglePubliclyListed(share)}
              disabled={togglingPubliclyListed}
            >
              {togglingPubliclyListed ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : share.publiclyListed ? (
                <EyeOff className="h-4 w-4 mr-2" />
              ) : (
                <Globe className="h-4 w-4 mr-2" />
              )}
              {share.publiclyListed ? "Unlist" : "List publicly"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onClick={() => onRevoke(share.id)}
              disabled={revoking}
            >
              {revoking ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4 mr-2" />
              )}
              Revoke access
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
