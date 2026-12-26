"use client";

import * as React from "react";
import { AlertTriangle, KeyRound, Loader2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import { EmailStepUp } from "@/components/shared/email-step-up";
import { cn } from "@/lib/ui/utils";
import {
  AdminPasswordConfirmDialog,
  type AdminPasswordConfirmResult,
} from "./admin-password-confirm-dialog";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import type { MeResponse } from "@/components/providers/auth-provider";
import { useTranslations } from "next-intl";

/**
 * Whether the signed-in account has a password, from /auth/me. Anything but
 * an explicit false (no session yet, a cached response from before the field)
 * is treated as "has one", which only means the password field is shown and
 * the server still decides.
 */
export function meHasPassword(
  me: Partial<Pick<MeResponse, "hasPassword">> | null | undefined,
): boolean {
  return me?.hasPassword !== false;
}

/**
 * What the gated action answered. `stepUp` is the 403's own flag that the
 * mailed step-up is missing or has run out (lib/auth/reauth.ts): the dialog
 * goes back to asking for a code rather than leaving "Confirmed" over it.
 */
export type AdminReauthResult = AdminPasswordConfirmResult & {
  stepUp?: boolean;
};

export interface AdminReauthDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** What the action does. The dialog adds how to confirm it. */
  description: string;
  confirmLabel?: string;
  variant?: "default" | "destructive";
  /** From meHasPassword(me). */
  hasPassword: boolean;
  /**
   * Runs the gated action. `password` is undefined for an account with no
   * password: it confirms with a code mailed to its address instead, and the
   * server reads the step-up that left behind, so nothing is sent for it.
   * Returning `ok: false` keeps the dialog open with `error` shown.
   */
  onConfirm: (password: string | undefined) => Promise<AdminReauthResult>;
}

/**
 * The re-authentication gate for admin actions, for both kinds of account.
 *
 * An admin created through GitHub or Discord has no password, and
 * the server now refuses such an account's staff invite or update until it
 * has entered a code from its email (lib/auth/reauth.ts). The password dialog
 * offered it a field it had nothing to type into, so every one of those
 * actions ended in a refusal. Such an account gets EmailStepUp where the
 * field would be, and Confirm waits for it.
 */
export function AdminReauthDialog({
  hasPassword,
  description,
  onConfirm,
  ...rest
}: AdminReauthDialogProps) {
  const t = useTranslations("adminShell");
  if (hasPassword) {
    return (
      <AdminPasswordConfirmDialog
        {...rest}
        description={t("confirm.withPassword", { description })}
        onConfirm={(password) => onConfirm(password)}
      />
    );
  }
  return (
    <StepUpConfirmDialog
      {...rest}
      description={description}
      onConfirm={() => onConfirm(undefined)}
    />
  );
}

function StepUpConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  variant = "default",
  onConfirm,
}: Omit<AdminReauthDialogProps, "hasPassword" | "onConfirm"> & {
  onConfirm: () => Promise<AdminReauthResult>;
}) {
  const t = useTranslations("adminShell");
  const idPrefix = React.useId();
  // Without it a server that cannot send mail first offered "Email me a code"
  // and only switched to signing in again once the send was refused.
  const { emailConfigured } = useClientConfig();
  const [ready, setReady] = React.useState(false);
  // Remounts EmailStepUp, back at "Email me a code".
  const [stepUpRound, setStepUpRound] = React.useState(0);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      // oxlint-disable-next-line react/set-state-in-effect -- resets the step when the dialog's open prop transitions to true, gated by that dependency so it doesn't run on every render
      setReady(false);
      setError(null);
    }
  }, [open]);

  const handleCancel = () => {
    if (submitting) return;
    setError(null);
    onOpenChange(false);
  };

  const handleConfirm = async () => {
    if (!ready || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await onConfirm();
      if (!result.ok) {
        // The ten minutes ran out, or the code never landed: Confirm would
        // only send the same request into the same refusal.
        if (result.stepUp === true) {
          setReady(false);
          setStepUpRound((round) => round + 1);
        }
        setError(result.error || t("confirm.failed"));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && handleCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <div className="flex items-start gap-3">
            <div
              className={cn(
                "h-10 w-10 rounded-lg flex items-center justify-center shrink-0",
                variant === "destructive"
                  ? "bg-destructive/10"
                  : "bg-primary/10",
              )}
            >
              {variant === "destructive" ? (
                <AlertTriangle
                  className="h-5 w-5 text-destructive"
                  aria-hidden="true"
                />
              ) : (
                <KeyRound className="h-5 w-5 text-primary" aria-hidden="true" />
              )}
            </div>
            <div>
              <AlertDialogTitle>{title}</AlertDialogTitle>
              <AlertDialogDescription>{description}</AlertDialogDescription>
            </div>
          </div>
        </AlertDialogHeader>

        <AlertDialogBody className="space-y-3">
          <EmailStepUp
            key={stepUpRound}
            idPrefix={`${idPrefix}-step-up`}
            emailConfigured={emailConfigured}
            onReady={() => setReady(true)}
          />
          {error && <InlineAlert tone="error">{error}</InlineAlert>}
        </AlertDialogBody>

        <AlertDialogFooter>
          <Button
            variant="outline"
            disabled={submitting}
            onClick={handleCancel}
          >
            {t("common.cancel")}
          </Button>
          <Button
            variant={variant === "destructive" ? "destructive" : "default"}
            disabled={submitting || !ready}
            onClick={handleConfirm}
          >
            {submitting && (
              <Loader2
                className="h-4 w-4 mr-2 animate-spin"
                aria-hidden="true"
              />
            )}
            {confirmLabel ?? t("confirm.confirm")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
