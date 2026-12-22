"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { Bell, SlidersHorizontal, WifiOff } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { BottomSheet } from "@/components/shared/bottom-sheet";
import {
  PHONE_QUERY,
  useMediaQuery,
} from "@/components/shared/use-media-query";
import { NotificationRow } from "@/components/notifications/notification-row";
import { BellPanelSkeleton } from "@/components/notifications/notification-skeletons";
import { useNotificationFeed } from "@/components/notifications/use-notification-feed";
import { useRemovalFocus } from "@/components/notifications/use-removal-focus";
import { useConfirm } from "@/components/shared/use-confirm";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";
import { ROUTES } from "@/lib/config/client-constants";
import { useOnline } from "@/lib/hooks/use-online";

const PREFERENCES_HREF = `${ROUTES.PROFILE}?tab=notifications`;

/** The panel's quiet text controls: 24px from sm, a thumb target on a phone. */
const PANEL_LINK = cn(
  "-my-3 inline-flex min-h-11 items-center rounded-sm py-3 text-[13px] font-semibold text-primary hover:underline underline-offset-4 sm:-my-1.5 sm:min-h-0 sm:py-1.5",
  focus.ring,
);

/** One message in the middle of the panel: the empty and the failed states. */
function PanelMessage({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof Bell;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-9 text-center">
      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-muted">
        <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
      </span>
      <p className="text-sm font-medium text-foreground">{title}</p>
      {children}
    </div>
  );
}

/**
 * The bell: a count while anything is unread, and a panel with the same rows
 * and actions as /notifications. A popover from sm up and a bottom sheet on a
 * phone. Opening it does not mark anything read; following a row's link or
 * Mark all read does.
 */
export function NotificationBell() {
  const t = useTranslations("notifications");
  const pathname = usePathname();
  const online = useOnline();
  const phone = useMediaQuery(PHONE_QUERY);
  const { confirm, confirmDialog } = useConfirm();
  const [open, setOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const feed = useNotificationFeed({ poll: true, pathname: pathname ?? "" });
  const rowKeys = feed.items.map((i) => i.key).join(",");
  const { panelRef, headingRef, remember, forget } = useRemovalFocus(
    rowKeys,
    open,
  );
  const count = feed.unreadCount;

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the canonical client-hydration-detection pattern: whether hydration has occurred isn't knowable during render itself
    setHydrated(true);
  }, []);

  const trigger = (
    <button
      type="button"
      // The name has to contain the badge's number outside parentheses:
      // label-in-name matching (WCAG 2.5.3, and axe's rule for it) drops a
      // parenthetical, so "Notifications (2 unread)" did not contain "2".
      aria-label={
        hydrated && count > 0
          ? t("bell.labelUnread", { count: count > 9 ? "9+" : count })
          : t("bell.label")
      }
      // The header's icon buttons are one shape: a circle, which is what the
      // radius ladder gives an icon button, at the 44px touch target below sm.
      className={cn(
        "relative inline-flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:h-9 sm:w-9",
        "data-[state=open]:bg-muted data-[state=open]:text-foreground",
        focus.ring,
      )}
    >
      <Bell className="h-4 w-4" aria-hidden="true" />
      {hydrated && count > 0 && (
        <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold tabular-nums text-primary-foreground">
          {count > 9 ? "9+" : count}
        </span>
      )}
    </button>
  );

  const failed = feed.loadError && feed.items.length === 0;

  const panel = (
    <div ref={panelRef} className="overflow-hidden">
      <div
        className={cn(
          "flex items-center gap-3 border-b border-border/70 px-4 py-2.5",
          phone ? "justify-end" : "justify-between bg-muted/30",
        )}
      >
        {/* tabIndex -1 so it can take focus when the last row is dismissed and
            there is no row left to hand it to. On a phone the sheet's own
            title says the same thing. */}
        {!phone && (
          <h2
            ref={headingRef}
            tabIndex={-1}
            className={cn(
              "rounded-sm text-base font-semibold tracking-tight text-foreground",
              focus.ring,
            )}
          >
            {t("bell.label")}
          </h2>
        )}
        {count > 0 && !feed.loading && (
          <button
            type="button"
            onClick={() => void feed.markAllRead()}
            className={PANEL_LINK}
            data-primary-action
          >
            {t("bell.markAllRead")}
          </button>
        )}
      </div>

      {feed.loading ? (
        <BellPanelSkeleton />
      ) : failed ? (
        // A dropped connection and a server rejection are different facts;
        // useOnline() is the one signal that can tell them apart, so the panel
        // says which one happened rather than guessing.
        <PanelMessage
          icon={online ? Bell : WifiOff}
          title={online ? t("bell.loadFailed") : t("offline")}
        >
          <button
            type="button"
            onClick={feed.reload}
            className={PANEL_LINK}
            data-primary-action
          >
            {t("tryAgain")}
          </button>
        </PanelMessage>
      ) : feed.items.length === 0 ? (
        <PanelMessage icon={Bell} title={t("bell.emptyTitle")}>
          <p className="max-w-[16rem] text-xs leading-relaxed text-muted-foreground">
            {t("bell.emptyBody")}
          </p>
        </PanelMessage>
      ) : (
        <div
          data-skeleton-section="rows"
          className="max-h-96 divide-y divide-border/70 overflow-y-auto"
        >
          {feed.items.map((item) => (
            <NotificationRow
              key={item.key}
              item={item}
              busy={feed.actingKey === item.key}
              onFollow={() => {
                void feed.markRead(item.key);
                setOpen(false);
              }}
              onAccept={() => void feed.acceptInvite(item.key)}
              onDecline={() =>
                confirm({
                  title: t("decline.title"),
                  description: t("decline.description", { title: item.title }),
                  confirmLabel: t("decline.confirm"),
                  danger: true,
                  onConfirm: () => feed.declineInvite(item.key),
                })
              }
              onDismiss={(button) => {
                remember(button);
                void feed.dismiss(item.key).then((ok) => {
                  if (!ok) forget();
                });
              }}
            />
          ))}
        </div>
      )}

      {/* A toolbar row: the link and its icon share a line by design, so the
          layout gate does not ask it to stack like a dialog footer. */}
      <div
        className="flex items-center justify-between gap-3 border-t border-border/70 px-4 py-2"
        data-shared-row
      >
        <Link
          href={ROUTES.NOTIFICATIONS}
          onClick={() => setOpen(false)}
          className={PANEL_LINK}
          data-primary-action
        >
          {t("bell.seeAll")}
        </Link>
        <Link
          href={PREFERENCES_HREF}
          onClick={() => setOpen(false)}
          aria-label={t("bell.preferences")}
          className={cn(
            "-my-1.5 -mr-2 flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:h-8 sm:w-8",
            focus.ring,
          )}
          data-primary-action
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );

  // Escape, outside clicks, focus return and closing on scroll all come from
  // the shared Popover (and Sheet) rather than from listeners installed here,
  // which also means two panels can never be open at once: a Radix layer
  // dismisses on an interaction outside it.
  return (
    <>
      {phone ? (
        <BottomSheet
          open={open}
          onOpenChange={setOpen}
          title={t("bell.label")}
          trigger={trigger}
        >
          {panel}
        </BottomSheet>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
          <PopoverContent
            align="end"
            sideOffset={8}
            // The panel is a list, not prose: it brings its own padding, and
            // the width is the one the rows were built for.
            className="w-[min(24rem,calc(100vw-1.5rem))] overflow-hidden p-0"
          >
            {panel}
          </PopoverContent>
        </Popover>
      )}
      {confirmDialog}
    </>
  );
}
