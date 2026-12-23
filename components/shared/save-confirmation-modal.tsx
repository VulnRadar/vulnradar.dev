"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import {
  readableSaveMessage,
  saveFailureMessage,
  saveThrownMessage,
} from "@/components/shared/save-confirmation-outcome";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Loader2,
  Check,
  AlertTriangle,
  ArrowRight,
  Mail,
  Clock,
  User,
} from "lucide-react";
import { cn } from "@/lib/ui/utils";
import { transitions } from "@/lib/ui/animations";
import { useFormatters } from "@/lib/i18n/hooks";

export interface ChangeItem {
  field: string;
  label: string;
  oldValue: string | number | boolean | null | undefined;
  newValue: string | number | boolean | null | undefined;
}

export interface AffectedUser {
  id: number | string;
  email: string;
  name?: string;
}

export interface SaveConfirmationModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Return `{ ok: false, error }` (or throw) to signal failure -- the modal
   * keeps showing the form instead of the success state, with `error` (or the
   * thrown message) in an alert above the buttons. A `void`/undefined return
   * is treated as success, for callers that already throw on failure. */
  onConfirm: (
    notifyUser?: boolean,
  ) => Promise<{ ok: boolean; error?: string } | void>;
  title: string;
  description?: string;
  changes: ChangeItem[];
  loading?: boolean;
  isAdminAction?: boolean;
  affectedUser?: AffectedUser;
  confirmText?: string;
  /** Alias for `confirmText` */
  confirmLabel?: string;
  cancelText?: string;
  variant?: "default" | "destructive";
  /** Force email notification on with no toggle (for support actions) */
  forceNotify?: boolean;
  /** False when the action emails nobody: no notify row, no "notified" line. */
  sendsEmail?: boolean;
}

type Value = string | number | boolean | null | undefined;

export function SaveConfirmationModal({
  isOpen,
  onClose,
  onConfirm,
  title,
  description,
  changes,
  loading = false,
  isAdminAction = false,
  affectedUser,
  confirmText,
  cancelText,
  variant = "default",
  forceNotify = false,
  sendsEmail = true,
}: SaveConfirmationModalProps) {
  const t = useTranslations("common");
  const fmt = useFormatters();
  const isDestructive = variant === "destructive";
  const formatValue = (value: Value): string => {
    if (value === null || value === undefined || value === "") {
      return t("saveConfirmEmpty");
    }
    if (typeof value === "boolean") {
      return value ? t("saveConfirmYes") : t("saveConfirmNo");
    }
    return String(value);
  };
  const [notifyUser, setNotifyUser] = React.useState(true);
  const [success, setSuccess] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  // When the dialog was opened, stamped in the effect below. Reading the clock
  // in render gave a different value on every re-render and made the shown
  // time drift while the dialog sat open.
  const [openedAt, setOpenedAt] = React.useState<Date | null>(null);

  // Detect if account-related fields are being changed
  const emailChange = changes.find(
    (c) =>
      c.field === "Email Address" ||
      c.field === "email" ||
      c.label?.toLowerCase().includes("email"),
  );
  const isEmailChanging =
    emailChange &&
    formatValue(emailChange.oldValue) !== formatValue(emailChange.newValue);

  const nameChange = changes.find(
    (c) =>
      c.field === "Display Name" ||
      c.field === "name" ||
      c.label?.toLowerCase().includes("name"),
  );
  const isNameChanging =
    nameChange &&
    formatValue(nameChange.oldValue) !== formatValue(nameChange.newValue);

  const planChange = changes.find(
    (c) =>
      c.field === "Subscription Plan" ||
      c.field === "plan" ||
      c.label?.toLowerCase().includes("plan") ||
      c.label?.toLowerCase().includes("subscription"),
  );
  const isPlanChanging =
    planChange &&
    formatValue(planChange.oldValue) !== formatValue(planChange.newValue);

  // All account changes (email, name, plan) require notification when admin action
  const requireNotification =
    isAdminAction && (isEmailChanging || isNameChanging || isPlanChanging);

  // Reset success state when the modal transitions to open -- deliberately
  // NOT dependent on requireNotification, only isOpen. handleConfirm below
  // sets success(true) once its onConfirm resolves, then waits 1.5s before
  // closing -- but the parent's onConfirm (saveAllChanges) clears its
  // pendingChanges as part of that same successful save, which recomputes
  // this modal's `changes` prop to empty and, with it, requireNotification
  // from true to false while the modal is still open showing "Changes
  // Saved". That alone used to re-run this effect (requireNotification was
  // in the dependency array) and call setSuccess(false), snapping the
  // modal straight back to the input form -- now showing "0 changes" --
  // instead of letting the success checkmark actually display for its
  // full 1.5s. Only isOpen itself (true -> false -> true, an actual
  // re-open) should ever trigger this reset.
  React.useEffect(() => {
    if (isOpen) {
      // oxlint-disable-next-line react/set-state-in-effect -- resets the modal's success state when it re-opens; gated to isOpen so it doesn't fire on every render
      setSuccess(false);
      setErrorMessage(null);
      setOpenedAt(new Date());
      // Auto-enable notification for account changes
      if (requireNotification) {
        setNotifyUser(true);
      }
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const handleConfirm = async () => {
    setErrorMessage(null);
    try {
      // Email changes require notification
      if (requireNotification && !notifyUser) {
        return; // Don't allow save without notification for email changes
      }
      // forceNotify always sends true, otherwise use toggle state
      const shouldNotify =
        forceNotify || requireNotification
          ? true
          : isAdminAction
            ? notifyUser
            : undefined;
      const result = await onConfirm(shouldNotify);
      // A caller that resolves with `{ ok: false }` instead of throwing
      // (e.g. a fetch wrapper that returns the server's error rather than
      // rejecting) must not fall through to the success state -- otherwise
      // this shows "Changes Saved" for an action the server just rejected,
      // right on top of whatever error toast the caller already fired.
      const failure = saveFailureMessage(result);
      if (failure) {
        setErrorMessage(readableSaveMessage(failure, t("saveFailed")));
        return;
      }
      setSuccess(true);
      setTimeout(() => {
        setSuccess(false);
        onClose();
      }, 1500);
    } catch (err) {
      // The parent reports it too, but where it can: /profile puts it in a
      // banner that sits under this dialog's scrim, so the reason has to be
      // readable here, next to the button that was just pressed.
      setErrorMessage(
        readableSaveMessage(saveThrownMessage(err), t("saveFailed")),
      );
    }
  };

  const handleClose = () => {
    if (!loading) {
      setSuccess(false);
      setErrorMessage(null);
      onClose();
    }
  };

  // Filter out changes where old and new are the same
  const actualChanges = changes.filter(
    (c) => formatValue(c.oldValue) !== formatValue(c.newValue),
  );

  return (
    <AlertDialog open={isOpen} onOpenChange={handleClose}>
      {/* Bare: `sm:max-w-md` is the AlertDialog's default size rung, the panel
          edge is the grammar's own bare `border`, and backdrops.card
          (`bg-card/95 backdrop-blur-xs`) was fighting the panel's opaque
          bg-card. A 95% card over a scrim that is already blurred read as a
          rendering artefact, not as depth. */}
      <AlertDialogContent>
        {/* Success State */}
        {success ? (
          <div className="flex flex-col items-center justify-center py-8 animate-fade-in">
            <div className="h-16 w-16 rounded-full bg-primary/10 flex items-center justify-center mb-4">
              <Check className="h-8 w-8 text-primary" aria-hidden="true" />
            </div>
            {/* The dialog's name while it shows this state: the form's title
                unmounts with the form, and a dialog with nothing for
                aria-labelledby to point at has no accessible name. */}
            <AlertDialogTitle className="text-lg font-medium">
              {t("saveConfirmSaved")}
            </AlertDialogTitle>
            {isAdminAction && sendsEmail && notifyUser && affectedUser && (
              <div className="text-sm text-muted-foreground mt-2 text-center space-y-1">
                {isEmailChanging ? (
                  <>
                    <p>{t("saveConfirmNotifiedBoth")}</p>
                    <p>
                      <span className="text-destructive">
                        {emailChange?.oldValue}
                      </span>{" "}
                      {t("saveConfirmOld")}
                    </p>
                    <p>
                      <span className="text-primary">
                        {emailChange?.newValue}
                      </span>{" "}
                      {t("saveConfirmNew")}
                    </p>
                  </>
                ) : (
                  <p>
                    {t("saveConfirmNotifiedOne", { email: affectedUser.email })}
                  </p>
                )}
              </div>
            )}
          </div>
        ) : (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle className="flex items-center gap-2">
                {isDestructive && (
                  <AlertTriangle
                    className="h-5 w-5 text-destructive"
                    aria-hidden="true"
                  />
                )}
                {title}
              </AlertDialogTitle>
              {description && (
                <AlertDialogDescription>{description}</AlertDialogDescription>
              )}
            </AlertDialogHeader>

            {/* Affected User Info (Admin Actions) */}
            {isAdminAction && affectedUser && (
              <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/50 border border-border/50">
                <div className="h-9 w-9 rounded-full bg-primary/10 flex items-center justify-center">
                  <User className="h-4 w-4 text-primary" aria-hidden="true" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">
                    {affectedUser.name || t("saveConfirmUser")}
                  </p>
                  <p className="text-xs text-muted-foreground truncate">
                    {affectedUser.email}
                  </p>
                </div>
              </div>
            )}

            {/* Changes List */}
            {actualChanges.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  {t("saveConfirmChanges")}
                </p>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {actualChanges.map((change, i) => (
                    <div
                      key={i}
                      className={cn(
                        "flex items-center gap-3 p-3 rounded-lg border border-border/50 bg-background",
                        transitions.default,
                      )}
                    >
                      <div className="flex-1 min-w-0">
                        <p className="text-xs text-muted-foreground mb-1">
                          {change.label}
                        </p>
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge
                            variant="outline"
                            className="bg-destructive/10 text-destructive border-destructive/20 font-normal text-xs"
                          >
                            {formatValue(change.oldValue)}
                          </Badge>
                          <ArrowRight
                            className="h-3 w-3 text-muted-foreground shrink-0"
                            aria-hidden="true"
                          />
                          <Badge
                            variant="outline"
                            className="bg-primary/10 text-primary border-primary/20 font-normal text-xs"
                          >
                            {formatValue(change.newValue)}
                          </Badge>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Timestamp */}
            {openedAt && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Clock className="h-3 w-3" aria-hidden="true" />
                <span>{fmt.dateTime(openedAt)}</span>
              </div>
            )}

            {/* Notify User Toggle (Admin Actions) */}
            {isAdminAction && sendsEmail && affectedUser && (
              <div className="space-y-2">
                <div className="flex items-center justify-between p-3 rounded-lg bg-primary/5 border border-primary/20">
                  <div className="flex items-center gap-2">
                    <Mail className="h-4 w-4 text-primary" aria-hidden="true" />
                    <Label
                      htmlFor="notify-user"
                      className="text-sm cursor-pointer"
                    >
                      {t("saveConfirmNotify")}
                    </Label>
                  </div>
                  {forceNotify || requireNotification ? (
                    <Badge
                      variant="outline"
                      className="bg-primary/10 text-primary border-primary/20 text-xs"
                    >
                      {t("saveConfirmRequired")}
                    </Badge>
                  ) : (
                    <Switch
                      id="notify-user"
                      checked={notifyUser}
                      onCheckedChange={setNotifyUser}
                    />
                  )}
                </div>

                {/* Account change notification info - only for email changes */}
                {requireNotification && isEmailChanging && (
                  <div className="text-xs text-muted-foreground p-3 rounded-lg bg-muted/50 border border-border/40">
                    <p className="font-medium text-foreground mb-1">
                      {t("saveConfirmWillNotify")}
                    </p>
                    <ul className="space-y-1 ml-4">
                      <li>
                        -{" "}
                        <span className="text-destructive">
                          {emailChange?.oldValue}
                        </span>{" "}
                        {t("saveConfirmOldEmail")}
                      </li>
                      <li>
                        -{" "}
                        <span className="text-primary">
                          {emailChange?.newValue}
                        </span>{" "}
                        {t("saveConfirmNewEmail")}
                      </li>
                    </ul>
                    <p className="mt-2 text-[11px] italic">
                      {t("saveConfirmBoth")}
                    </p>
                  </div>
                )}
              </div>
            )}

            {errorMessage && (
              <InlineAlert tone="error">{errorMessage}</InlineAlert>
            )}

            <AlertDialogFooter>
              <Button
                variant="outline"
                onClick={handleClose}
                disabled={loading}
                className={transitions.fast}
              >
                {cancelText ?? t("cancel")}
              </Button>
              <Button
                variant={isDestructive ? "destructive" : "default"}
                onClick={handleConfirm}
                disabled={
                  loading ||
                  actualChanges.length === 0 ||
                  (requireNotification && !notifyUser)
                }
                className={cn("min-w-[120px]", transitions.fast)}
              >
                {loading ? (
                  <>
                    <Loader2
                      className="h-4 w-4 mr-2 animate-spin"
                      aria-hidden="true"
                    />
                    {t("saving")}
                  </>
                ) : (
                  (confirmText ?? t("saveChanges"))
                )}
              </Button>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
