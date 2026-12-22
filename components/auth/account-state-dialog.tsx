"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Clock, KeyRound, Loader2, Lock, Mail } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { AccountState } from "@/components/auth/auth-error-copy";
import { InlineAlert } from "@/components/shared/inline-alert";
import { ROUTES } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";

export type { AccountState };

type Action =
  | { type: "resend" }
  | { type: "link"; href: string; label: string; icon?: LucideIcon };

interface StateCopy {
  title: string;
  description: React.ReactNode;
  note: string;
  icon: LucideIcon;
  tone: "warning" | "error" | "info";
  primary: Action;
}

const ICON_TONE = {
  warning: "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))]",
  error: "bg-destructive/10 text-destructive",
  info: "bg-primary/10 text-primary",
} as const;

/**
 * The address is echoed exactly as typed. It reveals nothing new to the person
 * who just typed it and catches a typo, which is also why this never takes an
 * address from the server.
 */
function emailTag(chunks: React.ReactNode) {
  return (
    <strong className="font-medium text-foreground wrap-anywhere">
      {chunks}
    </strong>
  );
}

/** The wait in whole minutes, with 0 standing for "under a minute". */
function waitMinutes(seconds: number): number {
  return seconds < 60 ? 0 : Math.ceil(seconds / 60);
}

/** The translator for the `auth` messages, as useTranslations hands it back. */
type Rich = ReturnType<typeof useTranslations>;

export function accountStateCopy(state: AccountState, t: Rich): StateCopy {
  switch (state.kind) {
    case "unverified":
      return {
        title: t("stateUnverifiedTitle"),
        description: t.rich("stateUnverifiedBody", {
          email: state.email,
          strong: emailTag,
        }),
        note: t("stateUnverifiedNote"),
        icon: Mail,
        tone: "warning",
        primary: { type: "resend" },
      };
    case "disabled":
      return {
        title: t("stateDisabledTitle"),
        description: state.email
          ? t.rich("stateDisabledBodyEmail", {
              email: state.email,
              strong: emailTag,
            })
          : t("stateDisabledBody"),
        note: t("stateDisabledNote"),
        icon: Lock,
        tone: "error",
        primary: {
          type: "link",
          href: ROUTES.CONTACT,
          label: t("stateDisabledAction"),
        },
      };
    case "locked":
      return {
        title: t("stateLockedTitle"),
        description: state.retryAfterSeconds
          ? t.rich("stateLockedBodyWait", {
              email: state.email,
              minutes: waitMinutes(state.retryAfterSeconds),
              strong: emailTag,
            })
          : t.rich("stateLockedBody", {
              email: state.email,
              strong: emailTag,
            }),
        note: t("stateLockedNote"),
        icon: Clock,
        tone: "warning",
        primary: {
          type: "link",
          href: "/forgot-password",
          label: t("stateLockedAction"),
          icon: Mail,
        },
      };
    case "two-factor-required":
      return {
        title: t("stateTwoFactorTitle"),
        description: t("stateTwoFactorBody"),
        note: t("stateTwoFactorNote"),
        icon: KeyRound,
        tone: "info",
        primary: {
          type: "link",
          href: `${ROUTES.PROFILE}?tab=security`,
          label: t("stateTwoFactorAction"),
          icon: KeyRound,
        },
      };
  }
}

// Phones get a bottom sheet instead of a centred box: the panel is pulled out
// of the centring layer and pinned to the bottom edge, above the cookie bar.
const SHEET_ON_PHONES = cn(
  "max-sm:fixed max-sm:inset-x-0 max-sm:bottom-[var(--vr-cookie-h,0px)] max-sm:w-auto max-sm:max-w-none",
  "max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0",
  "max-sm:pb-[calc(1.5rem+env(safe-area-inset-bottom))]",
);

// 44px and full width on a phone, the smaller 36px control from sm up. It
// grows by a line on a phone rather than overflowing a longer translation.
const FOOTER_BUTTON =
  "h-auto min-h-11 w-full gap-2 whitespace-normal py-2 sm:h-9 sm:min-h-0 sm:w-auto sm:whitespace-nowrap sm:py-0";

interface AccountStateDialogProps {
  state: AccountState | null;
  /** Escape, or a click outside: dismiss without changing the form. */
  onClose: () => void;
  /** "Use a different account": the form is emptied and the dialog closes. */
  onUseDifferentAccount: () => void;
  onResend?: () => void | Promise<void>;
  resending?: boolean;
  resendError?: string;
}

export function AccountStateDialog({
  state,
  onClose,
  onUseDifferentAccount,
  onResend,
  resending = false,
  resendError,
}: AccountStateDialogProps) {
  const t = useTranslations("auth");
  const copy = state ? accountStateCopy(state, t) : null;
  const Icon = copy?.icon;

  return (
    <AlertDialog
      open={!!state}
      onOpenChange={(next) => {
        if (!next && !resending) onClose();
      }}
    >
      {copy && Icon && (
        <AlertDialogContent className={SHEET_ON_PHONES}>
          <AlertDialogHeader>
            <div className="flex items-start gap-3">
              <div
                className={cn(
                  "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
                  ICON_TONE[copy.tone],
                )}
              >
                <Icon aria-hidden="true" className="h-[18px] w-[18px]" />
              </div>
              <div className="min-w-0 space-y-1.5">
                <AlertDialogTitle>{copy.title}</AlertDialogTitle>
                <AlertDialogDescription>
                  {copy.description}
                </AlertDialogDescription>
              </div>
            </div>
          </AlertDialogHeader>

          <p className="text-sm text-muted-foreground leading-relaxed">
            {copy.note}
          </p>

          {resendError && <InlineAlert tone="error">{resendError}</InlineAlert>}

          <AlertDialogFooter>
            <AlertDialogCancel
              className={FOOTER_BUTTON}
              disabled={resending}
              onClick={onUseDifferentAccount}
            >
              {t("useDifferentAccount")}
            </AlertDialogCancel>
            {copy.primary.type === "resend" ? (
              <AlertDialogAction
                className={FOOTER_BUTTON}
                disabled={resending}
                onClick={(e) => {
                  // Radix closes on an action click. It stays open while the
                  // link is sent so a failure has somewhere to be shown.
                  e.preventDefault();
                  void onResend?.();
                }}
              >
                {resending ? (
                  <Loader2
                    aria-hidden="true"
                    className="h-4 w-4 animate-spin"
                  />
                ) : (
                  <Mail aria-hidden="true" className="h-4 w-4" />
                )}
                {resending ? t("sending") : t("resendLink")}
              </AlertDialogAction>
            ) : (
              <AlertDialogAction asChild className={FOOTER_BUTTON}>
                <Link href={copy.primary.href}>
                  {copy.primary.icon && (
                    <copy.primary.icon aria-hidden="true" className="h-4 w-4" />
                  )}
                  {copy.primary.label}
                </Link>
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}
