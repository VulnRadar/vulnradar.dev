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
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { useNow } from "@/lib/ui/clock";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { getSiteGrade } from "@/lib/scanner/site-grade";
import { ActionMenu } from "@/components/shared/action-menu";
import { InfoHint } from "@/components/shared/info-hint";
import { useCopyFeedback } from "@/components/shared/copy-feedback";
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
  const t = useTranslations("shares");
  const fmt = useFormatters();
  const now = useNow();
  const { copied, copy } = useCopyFeedback();
  const severity = getSeverityInfo(share);
  const expiry = formatExpiry(share.expiresAt, t, now);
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
        <p
          title={share.url}
          className="truncate font-mono text-sm font-medium text-foreground"
        >
          {share.url}
        </p>
        {/* A div, not a p with truncate: the hint is a button, and a clipped
            box would cut its focus ring. Nothing in it is long. */}
        <div className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
          <span>{share.token.slice(0, 14)}...</span>
          {share.publiclyListed && (
            <>
              {/* -my-0.5 keeps the line, and the row, as tall as an unlisted one's. */}
              <span className="-my-0.5 inline-flex items-center gap-1 rounded-md bg-primary/10 px-1.5 py-0.5 font-sans text-[11px] normal-case text-primary">
                <Globe aria-hidden className="h-2.5 w-2.5" />
                {t("rowPublic")}
              </span>
              <InfoHint
                label={t("rowPublicHintLabel")}
                size="sm"
                className="-my-1"
              >
                {t("rowPublicHint")}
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
          title={t("rowCopyTitle")}
          aria-label={t("rowCopyLabel")}
        >
          {copied ? (
            <Check className="h-4 w-4 text-[hsl(var(--success))]" />
          ) : (
            <Copy className="h-4 w-4" />
          )}
        </Button>
        {/* Not CopiedAnnouncement: that one appends the English word "copied" to a
            noun, which cannot be translated. */}
        <span role="status" aria-live="polite" className="sr-only">
          {copied ? t("rowCopied") : ""}
        </span>
        <ActionMenu
          label={t("rowMenuLabel")}
          trigger={
            <Button
              variant="ghost"
              size="icon"
              className="h-11 w-11 sm:h-8 sm:w-8"
              aria-label={t("rowMenuTrigger")}
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          }
          items={[
            {
              key: "share",
              label: t("rowShare"),
              icon: Share2,
              onSelect: () => onOpenShareModal(share),
            },
            {
              key: "view",
              label: t("rowView"),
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
              label: share.publiclyListed ? t("rowUnlist") : t("rowList"),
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
              label: t("rowRevoke"),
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
          {t(severity.labelKey)}
        </b>
        <span className="text-xs tabular-nums text-muted-foreground">
          {t("rowFindings", { count: share.findingsCount })}
        </span>
      </div>

      {/* Scanned and Expires share a line on a phone. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted-foreground max-sm:col-start-2 sm:contents">
        <span className="whitespace-nowrap sm:hidden lg:block lg:col-start-4 lg:row-start-1 lg:text-sm">
          {fmt.dateTime(share.scannedAt) ?? share.scannedAt}
        </span>
        {/* The one fact people come here to change is the control that opens
            the share dialog, where the expiry choices live. */}
        <button
          type="button"
          onClick={() => onOpenShareModal(share)}
          aria-label={t("expiryChangeLabel", { spoken: expiry.spoken })}
          title={t("expiryChangeTitle")}
          className={cn(
            "inline-flex w-fit items-center gap-1.5 rounded-md border px-2 py-0.5 text-left text-[12.5px] transition-colors hover:text-foreground max-sm:min-h-11 sm:min-h-7 sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:self-center lg:col-start-5 lg:row-span-1",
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
