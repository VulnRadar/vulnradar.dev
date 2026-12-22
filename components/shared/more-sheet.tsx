"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  Bell,
  LifeBuoy,
  LogOut,
  Palette,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { clearAuthCache, useAuth } from "@/components/providers/auth-provider";
import { getPlanById } from "@/lib/billing/catalog";
import { chatHiddenOn } from "@/components/ai-chat/chat-visibility";
import { openAiChat } from "@/components/ai-chat/open-chat";
import { LanguageSelect } from "@/components/shared/language-select";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { TourThisPage } from "@/components/shared/tour/tour-this-page";
import {
  ACCOUNT_DESTINATIONS,
  ADMIN_DESTINATION,
  MORE_DESTINATIONS,
  isNavActive,
  type NavDestination,
} from "@/components/shared/app-nav";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { BottomSheet } from "@/components/shared/bottom-sheet";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { visibleSurfaces } from "@/lib/config/feature-surfaces";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { AI_BOT_NAME, API, ROUTES } from "@/lib/config/client-constants";

/**
 * Everything the signed-in shell keeps out of the top bar: the destinations
 * the tab bar has no room for, the language and theme, the product tour, the
 * AI assistant and log out. One body, two containers: the avatar popover on a
 * desktop and the More sheet on a phone, so a destination added to one cannot
 * be missing from the other.
 */

async function logOut() {
  clearAuthCache();
  await fetch(API.AUTH.LOGOUT, { method: "POST" });
  // Full page reload instead of soft navigation: ensures all React state
  // (SWR caches, component memory) is wiped before the next user logs in.
  window.location.href = ROUTES.LOGIN;
}

function initialOf(name: string | null | undefined, email: string | undefined) {
  return (name || email || "?").trim().charAt(0).toUpperCase();
}

function Initial({ className }: { className?: string }) {
  const { me } = useAuth();
  // The account's own picture when it has one; the letter only stands in for
  // a missing picture or one that fails to load.
  const [failed, setFailed] = useState<string | null>(null);
  const avatar = me?.avatarUrl;
  if (avatar && failed !== avatar) {
    return (
      <Image
        src={avatar}
        alt=""
        aria-hidden="true"
        width={44}
        height={44}
        onError={() => setFailed(avatar)}
        className={cn("shrink-0 rounded-full object-cover", className)}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-primary/15 font-semibold text-primary",
        className,
      )}
    >
      {me && initialOf(me.name, me.email)}
    </span>
  );
}

function AccountSummary() {
  const { me } = useAuth();
  if (!me) return null;
  return (
    <div className="flex items-center gap-3 px-2.5 py-2">
      <Initial className="h-11 w-11 text-base" />
      <div className="min-w-0">
        {me.name && (
          <p className="truncate text-sm font-semibold text-foreground">
            {me.name}
          </p>
        )}
        <p className="truncate text-xs text-muted-foreground">{me.email}</p>
        <p className="truncate text-xs text-muted-foreground">
          {getPlanById(me.plan)?.name ?? me.plan}
        </p>
      </div>
    </div>
  );
}

const rowClass = cn(
  "flex min-h-11 w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:min-h-9",
  focus.ring,
);

/**
 * Two destinations that are pages of their own but not tabs: the tickets with
 * the team and the full notification list. Their labels live in `common`,
 * beside the nav namespace's keyed ones.
 */
interface ExtraDestination {
  href: string;
  /** The key of the label in `common`. */
  text: "moreSupport" | "moreNotifications";
  icon: LucideIcon;
}

const SUPPORT_DESTINATIONS: ExtraDestination[] = [
  { href: ROUTES.SUPPORT, text: "moreSupport", icon: LifeBuoy },
  { href: ROUTES.NOTIFICATIONS, text: "moreNotifications", icon: Bell },
];

function Destination({
  dest,
  layout,
  onNavigate,
}: {
  dest: NavDestination | ExtraDestination;
  layout: "grid" | "list";
  onNavigate: () => void;
}) {
  const t = useTranslations("nav");
  const tc = useTranslations("common");
  const pathname = usePathname();
  const active = isNavActive(pathname ?? "", dest.href);
  const Icon = dest.icon;
  return (
    <Link
      href={dest.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        layout === "grid"
          ? cn(
              "flex min-h-[4.5rem] flex-col items-center justify-center gap-1.5 rounded-lg bg-muted/50 px-1 py-3 text-center text-xs font-medium",
              active ? "text-primary" : "text-foreground",
              focus.ring,
            )
          : cn(rowClass, active && "bg-muted text-foreground"),
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn("h-5 w-5 shrink-0", layout === "grid" && "text-primary")}
      />
      {"text" in dest ? tc(dest.text) : t(dest.label)}
    </Link>
  );
}

function AccountBody({
  layout,
  onNavigate,
}: {
  layout: "grid" | "list";
  onNavigate: () => void;
}) {
  const t = useTranslations("nav");
  const tLanguage = useTranslations("language");
  const pathname = usePathname();
  const { isStaff } = useAuth();
  const flags = useClientConfig();

  // A destination whose feature the deployment turned off would open a page
  // that only says so; the tab bar and the top bar already leave those out.
  const destinations = useMemo(
    () =>
      visibleSurfaces(
        layout === "grid" ? MORE_DESTINATIONS : ACCOUNT_DESTINATIONS,
        flags,
      ),
    [layout, flags],
  );
  // Phones only: the floating launcher is there too, but this is where the
  // rest of the app's destinations are, and a desktop would only repeat it.
  const assistant = layout === "grid" && !chatHiddenOn(pathname);

  const askAssistant = assistant ? (
    <button
      type="button"
      onClick={() => {
        onNavigate();
        openAiChat();
      }}
      className={
        layout === "grid"
          ? cn(
              "flex min-h-[4.5rem] flex-col items-center justify-center gap-1.5 rounded-lg bg-muted/50 px-1 py-3 text-center text-xs font-medium text-foreground",
              focus.ring,
            )
          : rowClass
      }
    >
      <Sparkles
        aria-hidden="true"
        className={cn("h-5 w-5 shrink-0", layout === "grid" && "text-primary")}
      />
      {t("askAssistant", { bot: AI_BOT_NAME })}
    </button>
  ) : null;

  return (
    <>
      <AccountSummary />
      <div
        className={cn(
          layout === "grid"
            ? "grid grid-cols-3 gap-2 px-1 pb-3 pt-1"
            : "mt-1 flex flex-col border-t border-border/50 pt-1",
        )}
      >
        {destinations.map((dest) => (
          <Destination
            key={dest.href}
            dest={dest}
            layout={layout}
            onNavigate={onNavigate}
          />
        ))}
        {SUPPORT_DESTINATIONS.map((dest) => (
          <Destination
            key={dest.href}
            dest={dest}
            layout={layout}
            onNavigate={onNavigate}
          />
        ))}
        {isStaff && (
          <Destination
            dest={ADMIN_DESTINATION}
            layout={layout}
            onNavigate={onNavigate}
          />
        )}
        {askAssistant}
      </div>
      <div
        className={cn(
          "flex flex-col gap-1 border-t border-border/50 pt-1",
          layout === "grid" ? "px-1" : "mt-1",
        )}
      >
        <TourThisPage onStarted={onNavigate} />
        <div className="px-2.5 py-1.5">
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">
            {tLanguage("label")}
          </p>
          <LanguageSelect />
        </div>
        <div className="flex min-h-11 items-center justify-between gap-3 px-2.5 text-sm text-muted-foreground sm:min-h-10">
          <span className="flex items-center gap-2.5">
            <Palette aria-hidden="true" className="h-5 w-5 shrink-0" />
            {t("theme")}
          </span>
          <ThemeToggle />
        </div>
      </div>
      <div className="mt-1 border-t border-border/50 pt-1">
        <button
          type="button"
          onClick={logOut}
          className={cn(
            rowClass,
            "hover:bg-destructive/10 hover:text-destructive",
          )}
        >
          <LogOut aria-hidden="true" className="h-5 w-5 shrink-0" />
          {t("logOut")}
        </button>
      </div>
    </>
  );
}

/** The phone's More sheet: the tab bar's fourth item and the top bar's avatar. */
export function MoreSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("nav");
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title={t("more")}>
      <AccountBody layout="grid" onNavigate={() => onOpenChange(false)} />
    </BottomSheet>
  );
}

/** The avatar button on the phone top bar: opens the More sheet. */
export function PhoneAvatarButton({
  open,
  onOpen,
}: {
  open: boolean;
  onOpen: () => void;
}) {
  const t = useTranslations("nav");
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={t("accountMenu")}
      className={cn(
        "inline-flex h-11 w-11 items-center justify-center rounded-full sm:hidden",
        focus.ring,
      )}
    >
      <Initial className="h-8 w-8 text-sm" />
    </button>
  );
}

/** The avatar menu from sm up. A popover: it is a menu of links and settings. */
export function AccountMenu() {
  const t = useTranslations("nav");
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t("accountMenu")}
          className={cn(
            "hidden h-10 w-10 items-center justify-center rounded-full sm:inline-flex",
            focus.ring,
          )}
        >
          <Initial className="h-8 w-8 text-sm" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-72 p-1.5">
        <AccountBody layout="list" onNavigate={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
