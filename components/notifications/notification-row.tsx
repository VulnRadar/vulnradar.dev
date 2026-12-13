"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ArrowRight, ExternalLink, X } from "lucide-react";
import { MetaLine } from "@/components/shared/meta-line";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { useFormatters } from "@/lib/i18n/hooks";
import type {
  FeedItem,
  FeedTone,
} from "@/components/notifications/notification-model";

/** The unread dot takes the notice's own tone; a plain one is the brand blue. */
const DOT: Record<FeedTone, string> = {
  info: "bg-primary",
  success: "bg-[hsl(var(--success))]",
  warning: "bg-[hsl(var(--warning))]",
  error: "bg-destructive",
};

// A row's text action ("Open ticket", "Accept invite"). The padding sits on
// the control and a matching negative margin takes it back out, so the row's
// rhythm stays and only the target grows: 24px from sm, 44px on a phone.
const ACTION =
  "-my-3 inline-flex min-h-11 items-center gap-1 rounded-sm py-3 text-[13px] font-semibold text-primary transition-colors hover:text-primary/80 disabled:opacity-50 sm:-my-1.5 sm:min-h-0 sm:py-1.5";

/**
 * One notification, in the bell and on the page: an unread dot, the title, the
 * line under it, the actions it offers, and a dismiss control. The dot and the
 * title weight are the whole unread signal, so a read row keeps its words and
 * loses only those.
 *
 * `data-notif-row` and `data-notif-dismiss` are what the panel's focus
 * handling looks for after a row leaves (notification-focus.ts).
 */
export function NotificationRow({
  item,
  busy,
  onFollow,
  onAccept,
  onDecline,
  onDismiss,
  extra,
}: {
  item: FeedItem;
  busy: boolean;
  /** A row's link was followed: it is read. */
  onFollow: () => void;
  onAccept: () => void;
  onDecline: () => void;
  /** Receives the X button, which the panel reads its position from. */
  onDismiss: (button: HTMLElement) => void;
  extra?: ReactNode;
}) {
  const t = useTranslations("notifications");
  const fmt = useFormatters();
  const when = item.createdAt ? (fmt.relativeTime(item.createdAt) ?? "") : "";
  return (
    <div
      data-notif-row={item.key}
      className="grid grid-cols-[10px_minmax(0,1fr)_44px] gap-2.5 py-3.5 pl-4 pr-2 transition-colors hover:bg-muted/30 sm:grid-cols-[10px_minmax(0,1fr)_28px] sm:gap-3 sm:pr-3"
    >
      <span
        aria-hidden="true"
        className={cn(
          "mt-[7px] h-2 w-2 rounded-full",
          item.read ? "bg-transparent" : DOT[item.tone],
        )}
      />
      <div className="min-w-0">
        <p
          className={cn(
            "text-[14.5px] leading-snug",
            item.read
              ? "font-medium text-muted-foreground"
              : "font-semibold text-foreground",
          )}
        >
          {item.read ? null : (
            <span className="sr-only">{t("unreadLabel")} </span>
          )}
          {item.title}
        </p>
        {item.message && (
          <p className="mt-0.5 max-w-[70ch] whitespace-pre-wrap text-[13.5px] leading-relaxed text-muted-foreground">
            {item.message}
          </p>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
          {item.invite && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={onAccept}
                data-notif-accept=""
                className={cn(ACTION, focus.ring)}
                data-primary-action
              >
                {busy ? t("row.joining") : t("row.acceptInvite")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onDecline}
                data-notif-decline=""
                className={cn(ACTION, "text-muted-foreground", focus.ring)}
                data-primary-action
              >
                {t("row.decline")}
              </button>
            </>
          )}
          {item.actions.map((a) => (
            <a
              key={a.href + a.label}
              href={a.href}
              target={a.external ? "_blank" : undefined}
              rel={a.external ? "noopener noreferrer" : undefined}
              onClick={onFollow}
              className={cn(ACTION, focus.ring)}
              data-primary-action
            >
              {a.label}
              {a.external ? (
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              ) : (
                <ArrowRight className="h-3 w-3" aria-hidden="true" />
              )}
            </a>
          ))}
          <MetaLine className="text-xs">
            {item.kind}
            {when || null}
          </MetaLine>
        </div>
        {extra}
      </div>
      {item.dismissible && (
        <button
          type="button"
          disabled={busy}
          data-notif-dismiss=""
          aria-label={t("row.dismiss", { title: item.title })}
          onClick={(e) => onDismiss(e.currentTarget)}
          className={cn(
            "-mt-1 flex h-11 w-11 items-center justify-center self-start justify-self-end rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50 sm:-mr-1 sm:mt-0 sm:h-7 sm:w-7",
            focus.ring,
          )}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
