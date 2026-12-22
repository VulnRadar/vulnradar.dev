"use client";

import { useState, useEffect, useRef } from "react";
import { useAccountShape } from "@/components/profile/account-shape";
import { QRCodeSVG } from "qrcode.react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Copy,
  Download,
  KeyRound,
  Check,
  Loader2,
  LogOut,
  Lock,
  Mail,
  Monitor,
  Smartphone,
  ChevronRight,
} from "lucide-react";
import { cn } from "@/lib/ui/utils";
import {
  API,
  ROUTES,
  APP_NAME,
  APP_SLUG,
  PASSWORD_MIN_LENGTH,
} from "@/lib/config/client-constants";
import { downloadBlob } from "@/lib/ui/download";
import { useFormatters } from "@/lib/i18n/hooks";
import { useTranslations } from "next-intl";
import type { Say } from "@/components/profile/say";
import {
  refreshAuthCache,
  clearAuthCache,
} from "@/components/providers/auth-provider";
import type { ProfileTabProps } from "@/components/profile/types";
import {
  EditDialog,
  KEEP_OPEN,
  useEditDialogError,
} from "@/components/shared/edit-dialog";
import { EmailStepUp, stepUpCanSave } from "@/components/shared/email-step-up";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { useConfirm } from "@/components/shared/use-confirm";
import { useCopyFeedback } from "@/components/shared/copy-feedback";
import { Callout } from "@/components/shared/callout";
import { InlineAlert } from "@/components/shared/inline-alert";
import { InfoHint } from "@/components/shared/info-hint";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import {
  SettingRow,
  SettingsPanel,
  SettingsSection,
} from "@/components/profile/settings-layout";

// The API issues this many backup codes per set. Kept as one named value so
// the copy and the progress readout cannot drift apart.
const BACKUP_CODE_SET_SIZE = 8;

type EnrolStep = "scan" | "verify";

// Shapes returned by GET /api/v3/auth/sessions and GET
// /api/v3/auth/trusted-devices. Neither ever includes the real session id
// or device fingerprint -- see the routes for why -- so there is nothing
// here a leaked response could be replayed as.
interface SessionItem {
  id: string;
  ipAddress: string | null;
  // IPv4 captured out-of-band when the session's own connection was IPv6.
  ipv4Address: string | null;
  device: string;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

interface TrustedDeviceItem {
  id: number;
  deviceName: string | null;
  ipAddress: string | null;
  device: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

/**
 * Why to turn two-factor on, for an account that has not. One sentence above
 * the set-up buttons the section already has: no modal, no banner elsewhere.
 */
export function TwoFactorNudge({ enabled }: { enabled: boolean }) {
  const t = useTranslations("profile.security");
  if (enabled) return null;
  return <Callout title={t("nudgeTitle")}>{t("nudgeBody")}</Callout>;
}

/** "Active" beside a two-step method that is on. */
function ActiveTag() {
  const t = useTranslations("profile.security");
  return (
    <span className="rounded-md border border-[hsl(var(--success))]/30 bg-[hsl(var(--success))]/10 px-1.5 py-0.5 text-xs font-medium text-[hsl(var(--success))]">
      {t("active")}
    </span>
  );
}

/** A phone or a computer, from the device line the session routes return. */
function DeviceIcon({ device }: { device: string }) {
  const Icon = /iphone|android|ipad|mobile/i.test(device)
    ? Smartphone
    : Monitor;
  return (
    <Icon
      className="h-4 w-4 shrink-0 text-muted-foreground"
      aria-hidden="true"
    />
  );
}

/** Rows standing in for sessions or devices while they load. */
function DeviceRowsSkeleton({ label, rows }: { label: string; rows: number }) {
  return (
    <SkeletonRegion label={label}>
      <div className="rounded-xl border border-border bg-card divide-y divide-border/70">
        {Array.from({ length: rows }).map((_, i) => (
          <div
            key={i}
            className="flex items-center gap-3 px-4 py-3.5 sm:px-[18px]"
          >
            <SkeletonBlock width={16} height={16} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <SkeletonBlock width="45%" height={20} />
              <SkeletonBlock width="60%" height={18} />
            </div>
            <SkeletonBlock width={84} height={32} />
          </div>
        ))}
      </div>
    </SkeletonRegion>
  );
}

type SendResult =
  | { ok: true; data: { backupCodes?: string[]; maskedEmail?: string } }
  | { ok: false; error: string };

// Every password below goes into the body exactly as it was typed. The server
// compares it with the stored hash as is, so a trimmed copy of a password
// that starts or ends with a space can never pass the re-auth check, and
// every refused attempt still counts against the rate limit. An account with
// no password sends none (undefined drops out of the JSON): it has passed the
// mailed step-up instead, which the server reads from its own cookie.
async function sendJson(
  url: string,
  method: "POST" | "PATCH" | "DELETE",
  body: unknown,
  fallbackKey: string,
  say: Say,
): Promise<SendResult> {
  try {
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (res.ok) return { ok: true, data };
    return { ok: false, error: data.error || say(fallbackKey) };
  } catch {
    return { ok: false, error: say("networkError") };
  }
}

export interface PasswordDraft {
  current: string;
  next: string;
  confirm: string;
}

export const EMPTY_PASSWORD_DRAFT: PasswordDraft = {
  current: "",
  next: "",
  confirm: "",
};

/** The sentence that keeps the password dialog open, or null when it can save. */

/**
 * What Sign out everywhere says once it worked. API keys are not sessions and
 * keep working, which is worth saying to someone signing out everywhere
 * because they suspect a leak, so the count DELETE /auth/sessions reports is
 * named.
 */
export function signedOutEverywhereMessage(
  activeApiKeys: number,
  say: Say,
): string {
  if (!(activeApiKeys > 0)) return say("signedOutPlain");
  return say("signedOutApiKeys", { count: activeApiKeys });
}

export function passwordDraftProblem(
  draft: PasswordDraft,
  hasPassword: boolean,
  say: Say,
): string | null {
  if (hasPassword && !draft.current) {
    return say("problemCurrent");
  }
  if (!draft.next || !draft.confirm) {
    return hasPassword ? say("problemFillThree") : say("problemFillTwo");
  }
  if (draft.next !== draft.confirm) {
    return say("problemMismatch");
  }
  // The constant, not an 8 typed here. The server resolves
  // PASSWORD_MIN_LENGTH, which is 12, so a 9-character password passed this
  // gate and was then rejected by the API: the user was told the rule, met
  // it, and was refused anyway. config-values.ts records that this same
  // 8-versus-12 split was already found and fixed once; this was the third
  // site it survived in, and the three sibling forms (signup, reset,
  // staff-invite) all read the constant correctly.
  if (draft.next.length < PASSWORD_MIN_LENGTH) {
    return say("problemTooShort", { min: PASSWORD_MIN_LENGTH });
  }
  return null;
}

export function passwordUpdateBody(draft: PasswordDraft, hasPassword: boolean) {
  return {
    currentPassword: hasPassword ? draft.current : undefined,
    newPassword: draft.next,
  };
}

export function isPasswordDraftDirty(draft: PasswordDraft): boolean {
  return draft.current !== "" || draft.next !== "" || draft.confirm !== "";
}

/** Resolves to the message that keeps the dialog open, or null once saved. */
export async function savePassword(
  draft: PasswordDraft,
  hasPassword: boolean,
  say: Say,
): Promise<string | null> {
  const problem = passwordDraftProblem(draft, hasPassword, say);
  if (problem) return problem;
  const result = await sendJson(
    API.AUTH.UPDATE,
    "PATCH",
    passwordUpdateBody(draft, hasPassword),
    "passwordSaveFailed",
    say,
  );
  return result.ok ? null : result.error;
}

export async function regenerateBackupCodes(
  password: string | undefined,
  say: Say,
): Promise<{ ok: true; codes: string[] } | { ok: false; error: string }> {
  const result = await sendJson(
    API.AUTH.TWO_FA.BACKUP_CODES,
    "POST",
    { password },
    "regenerateFailed",
    say,
  );
  if (!result.ok) return result;
  return { ok: true, codes: result.data.backupCodes ?? [] };
}

export async function verifyAuthenticator(
  code: string,
  password: string | undefined,
  say: Say,
): Promise<{ ok: true; codes: string[] } | { ok: false; error: string }> {
  const result = await sendJson(
    API.AUTH.TWO_FA.SETUP,
    "POST",
    { code, currentPassword: password },
    "verifyFailed",
    say,
  );
  if (!result.ok) return result;
  return { ok: true, codes: result.data.backupCodes ?? [] };
}

/**
 * The first half of turning email codes on: re-authenticate and have the
 * server mail a confirmation code. Nothing changes on the account yet; an
 * address that never gets our mail must not become the only way back in.
 */
export async function sendEmailCodesConfirmation(
  password: string | undefined,
  say: Say,
): Promise<
  { ok: true; maskedEmail: string | null } | { ok: false; error: string }
> {
  const result = await sendJson(
    API.AUTH.TWO_FA.EMAIL_SETUP,
    "POST",
    { password },
    "passwordRejected",
    say,
  );
  if (!result.ok) return result;
  return { ok: true, maskedEmail: result.data.maskedEmail ?? null };
}

/** The second half: the mailed code comes back, and email codes turn on. */
export async function enableEmailCodes(
  password: string | undefined,
  code: string,
  say: Say,
): Promise<string | null> {
  const result = await sendJson(
    API.AUTH.TWO_FA.EMAIL_SETUP,
    "POST",
    { password, code },
    "emailCodeFailed",
    say,
  );
  return result.ok ? null : result.error;
}

export type TwoFactorMethod = "app" | "email";

export function turnOffTwoFactorRequest(method: TwoFactorMethod): {
  url: string;
  method: "POST" | "DELETE";
} {
  return method === "app"
    ? { url: API.AUTH.TWO_FA.DISABLE, method: "POST" }
    : { url: API.AUTH.TWO_FA.EMAIL_SETUP, method: "DELETE" };
}

export async function turnOffTwoFactor(
  method: TwoFactorMethod,
  password: string | undefined,
  say: Say,
): Promise<string | null> {
  const request = turnOffTwoFactorRequest(method);
  const result = await sendJson(
    request.url,
    request.method,
    { password },
    "passwordRejected",
    say,
  );
  return result.ok ? null : result.error;
}

function closeOnly(onClose: () => void) {
  return (open: boolean) => {
    if (!open) onClose();
  };
}

/**
 * An input inside one of these dialogs. When a save fails, the dialog shows
 * why in its own alert, and every field points at that alert with
 * aria-invalid and aria-describedby, as the fields did before they moved into
 * EditDialog. Without it a screen reader user heard the alert once and then
 * found nothing on the field to say it was the one that was wrong.
 */
function DialogInput(props: React.ComponentProps<typeof Input>) {
  const { error, errorId } = useEditDialogError();
  const describedBy =
    [props["aria-describedby"], error ? errorId : undefined]
      .filter(Boolean)
      .join(" ") || undefined;
  return (
    <Input
      {...props}
      aria-invalid={error ? true : undefined}
      aria-describedby={describedBy}
    />
  );
}

/** Props every confirm-it-is-you dialog below takes from the tab. */
interface ReauthProps {
  /** False for an account created through a provider: it steps up by email. */
  hasPassword?: boolean;
  /** False when the server cannot send mail (see EmailStepUp). */
  emailConfigured?: boolean;
}

export function PasswordDialog({
  hasPassword,
  emailConfigured = true,
  onClose,
  onSaved,
}: {
  hasPassword: boolean;
  emailConfigured?: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("profile.security");
  const [draft, setDraft] = useState<PasswordDraft>(EMPTY_PASSWORD_DRAFT);
  const [stepUpDone, setStepUpDone] = useState(false);
  const set =
    (key: keyof PasswordDraft) => (e: { target: { value: string } }) =>
      setDraft((d) => ({ ...d, [key]: e.target.value }));
  return (
    <EditDialog
      open
      onOpenChange={closeOnly(onClose)}
      size="sm"
      title={hasPassword ? t("changePasswordTitle") : t("setPasswordTitle")}
      description={t("passwordDialogDescription")}
      saveLabel={hasPassword ? t("updatePassword") : t("setPasswordSave")}
      savingLabel={hasPassword ? t("updating") : t("saving")}
      dirty={isPasswordDraftDirty(draft)}
      canSave={hasPassword || stepUpCanSave(emailConfigured, stepUpDone)}
      onSave={async () => {
        const error = await savePassword(draft, hasPassword, t);
        if (error) return error;
        onSaved();
      }}
    >
      <div className="flex flex-col gap-4">
        {hasPassword ? (
          <div className="flex flex-col gap-2">
            <Label htmlFor="sec-current-pw">{t("currentPassword")}</Label>
            <DialogInput
              id="sec-current-pw"
              type="password"
              autoComplete="current-password"
              autoFocus
              value={draft.current}
              onChange={set("current")}
              className="h-10"
            />
          </div>
        ) : (
          // An account with no password could set one on its session
          // alone, which handed a stolen session a password of its own.
          <EmailStepUp
            idPrefix="set-password-step-up"
            emailConfigured={emailConfigured}
            onReady={() => setStepUpDone(true)}
          />
        )}
        <div className="flex flex-col gap-2">
          <Label htmlFor="sec-new-pw">{t("newPassword")}</Label>
          <DialogInput
            id="sec-new-pw"
            type="password"
            autoComplete="new-password"
            value={draft.next}
            onChange={set("next")}
            className="h-10"
            aria-describedby="sec-new-pw-hint"
          />
          <p id="sec-new-pw-hint" className="text-xs text-muted-foreground">
            {t("minLength", { min: PASSWORD_MIN_LENGTH })}
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="sec-confirm-new-pw">{t("confirmNewPassword")}</Label>
          <DialogInput
            id="sec-confirm-new-pw"
            type="password"
            autoComplete="new-password"
            value={draft.confirm}
            onChange={set("confirm")}
            className="h-10"
          />
        </div>
      </div>
    </EditDialog>
  );
}

/** One password field, the shape every confirm-with-password dialog shares. */
function PasswordField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <DialogInput
        id={id}
        type="password"
        autoComplete="current-password"
        autoFocus
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10"
      />
    </div>
  );
}

/**
 * The password field for an account that has one, the mailed step-up where
 * it would be for an account that does not.
 */
function ReauthField({
  id,
  hasPassword,
  emailConfigured,
  password,
  onPasswordChange,
  onStepUpDone,
}: {
  id: string;
  hasPassword: boolean;
  emailConfigured: boolean;
  password: string;
  onPasswordChange: (value: string) => void;
  onStepUpDone: () => void;
}) {
  const t = useTranslations("profile.security");
  return hasPassword ? (
    <PasswordField
      id={id}
      label={t("confirmYourPassword")}
      value={password}
      onChange={onPasswordChange}
    />
  ) : (
    <EmailStepUp
      idPrefix={`${id}-step-up`}
      emailConfigured={emailConfigured}
      onReady={onStepUpDone}
    />
  );
}

/** What a confirm-it-is-you dialog's Save waits on, and what it sends. */
function useReauth({
  hasPassword = true,
  emailConfigured = true,
}: ReauthProps) {
  const [password, setPassword] = useState("");
  const [stepUpDone, setStepUpDone] = useState(false);
  return {
    hasPassword,
    emailConfigured,
    password,
    setPassword,
    onStepUpDone: () => setStepUpDone(true),
    ready: hasPassword
      ? password !== ""
      : stepUpCanSave(emailConfigured, stepUpDone),
    dirty: password !== "",
    /** Undefined for an account with no password: the step-up stands in. */
    sent: hasPassword ? password : undefined,
  };
}

export function RegenerateBackupCodesDialog({
  onClose,
  onIssued,
  returnFocusRef,
  ...reauthProps
}: ReauthProps & {
  onClose: () => void;
  /** Hands the new set to the tab, whose takeover panel is the one place it shows. */
  onIssued: (codes: string[]) => void;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}) {
  const t = useTranslations("profile.security");
  const reauth = useReauth(reauthProps);
  return (
    <EditDialog
      open
      onOpenChange={closeOnly(onClose)}
      tier="compact"
      size="sm"
      destructive
      title={t("regenerateTitle")}
      description={t("regenerateDescription", { count: BACKUP_CODE_SET_SIZE })}
      saveLabel={t("regenerateSave")}
      savingLabel={t("regenerating")}
      dirty={reauth.dirty}
      canSave={reauth.ready}
      returnFocusRef={returnFocusRef}
      onSave={async () => {
        const result = await regenerateBackupCodes(reauth.sent, t);
        if (!result.ok) return result.error;
        onIssued(result.codes);
      }}
    >
      <ReauthField
        id="regen-backup-password"
        hasPassword={reauth.hasPassword}
        emailConfigured={reauth.emailConfigured}
        password={reauth.password}
        onPasswordChange={reauth.setPassword}
        onStepUpDone={reauth.onStepUpDone}
      />
    </EditDialog>
  );
}

export interface AuthenticatorSetup {
  uri: string;
  secret: string;
}

export function AuthenticatorSetupDialog({
  setup,
  onClose,
  onEnabled,
  returnFocusRef,
  ...reauthProps
}: ReauthProps & {
  setup: AuthenticatorSetup;
  /** resetEnrolment: any way out drops the half-finished secret. */
  onClose: () => void;
  onEnabled: (codes: string[]) => void;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}) {
  const t = useTranslations("profile.security");
  const [enrolStep, setEnrolStep] = useState<EnrolStep>("scan");
  const [code, setCode] = useState("");
  const reauth = useReauth(reauthProps);
  const codeInputRef = useRef<HTMLInputElement>(null);

  // Move focus to the code field when the verify step appears, so the flow
  // reads in order and Enter there verifies. The step flips while the save
  // that flipped it is still settling, and EditDialog holds every field in a
  // disabled fieldset until it has, so a focus() straight away lands on a
  // disabled input and is dropped. Wait a few frames for it to enable.
  useEffect(() => {
    if (enrolStep !== "verify") return;
    let frame = 0;
    let tries = 0;
    const focusWhenEnabled = () => {
      const input = codeInputRef.current;
      if (input && !input.matches(":disabled")) {
        input.focus();
        return;
      }
      if (++tries < 30) frame = requestAnimationFrame(focusWhenEnabled);
    };
    focusWhenEnabled();
    return () => cancelAnimationFrame(frame);
  }, [enrolStep]);

  const verifying = enrolStep === "verify";
  return (
    <EditDialog
      open
      onOpenChange={closeOnly(onClose)}
      size="md"
      title={t("setupTitle")}
      description={t("setupDescription")}
      saveLabel={verifying ? t("verifyAndTurnOn") : t("haveAdded")}
      savingLabel={t("verifying")}
      dirty={code !== "" || reauth.dirty}
      canSave={!verifying || (code.length === 6 && reauth.ready)}
      returnFocusRef={returnFocusRef}
      onSave={async () => {
        if (!verifying) {
          setEnrolStep("verify");
          return KEEP_OPEN;
        }
        const result = await verifyAuthenticator(code, reauth.sent, t);
        if (!result.ok) return result.error;
        onEnabled(result.codes);
      }}
    >
      <div className="flex flex-col gap-4">
        <ol className="flex items-center gap-2 text-xs">
          {(
            [
              ["scan", t("stepScan")],
              ["verify", t("stepVerify")],
            ] as const
          ).map(([id, label], i) => {
            const done = verifying && id === "scan";
            const current = enrolStep === id;
            return (
              <li key={id} className="flex items-center gap-2">
                {i > 0 && (
                  <ChevronRight
                    className="h-3.5 w-3.5 text-muted-foreground/50"
                    aria-hidden="true"
                  />
                )}
                <span
                  aria-current={current ? "step" : undefined}
                  className={cn(
                    "font-medium",
                    current
                      ? "text-primary"
                      : done
                        ? "text-foreground"
                        : "text-muted-foreground",
                  )}
                >
                  {t("stepLabel", { number: i + 1, label })}
                </span>
              </li>
            );
          })}
        </ol>

        {!verifying ? (
          <div className="flex flex-col sm:flex-row gap-5">
            {/* The QR quiet zone must stay white in both themes for scanners
                to read it reliably. */}
            <div className="mx-auto sm:mx-0 shrink-0 rounded-lg border border-border bg-white p-3">
              <QRCodeSVG
                value={setup.uri}
                size={160}
                level="M"
                includeMargin={false}
              />
            </div>
            <div className="flex flex-col gap-3 min-w-0">
              <div>
                <p className="text-sm font-semibold text-foreground">
                  {t("scanTitle")}
                </p>
                <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                  {t("scanBody", { app: APP_NAME })}
                </p>
              </div>
              <div className="flex flex-col gap-1.5 min-w-0">
                <span className="text-xs text-muted-foreground">
                  {t("cannotScan")}
                </span>
                <SecretKey secret={setup.secret} />
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted-foreground">
              {reauth.hasPassword
                ? t("verifyIntroPassword")
                : t("verifyIntroEmail")}
            </p>
            <div className="flex flex-col sm:flex-row gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor="setup-2fa-code">{t("codeLabel")}</Label>
                <DialogInput
                  id="setup-2fa-code"
                  ref={codeInputRef}
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  placeholder="000000"
                  value={code}
                  onChange={(e) =>
                    setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  className="h-10 w-[180px] text-center text-lg tracking-[0.3em] font-mono"
                />
              </div>
              {reauth.hasPassword && (
                <div className="flex flex-col gap-2 flex-1 min-w-0">
                  <Label htmlFor="setup-2fa-password">
                    {t("yourPassword")}
                  </Label>
                  <DialogInput
                    id="setup-2fa-password"
                    type="password"
                    autoComplete="current-password"
                    value={reauth.password}
                    onChange={(e) => reauth.setPassword(e.target.value)}
                    className="h-10"
                  />
                </div>
              )}
            </div>
            {!reauth.hasPassword && (
              <EmailStepUp
                idPrefix="setup-2fa-step-up"
                emailConfigured={reauth.emailConfigured}
                onReady={reauth.onStepUpDone}
              />
            )}
            <Button
              type="button"
              variant="ghost"
              className="self-start"
              onClick={() => setEnrolStep("scan")}
            >
              {t("backToQr")}
            </Button>
          </div>
        )}
      </div>
    </EditDialog>
  );
}

/** The manual-entry key with its own copy button, for an app that cannot scan. */
function SecretKey({ secret }: { secret: string }) {
  const t = useTranslations("profile.security");
  const { copied, copy } = useCopyFeedback();
  return (
    <div className="flex items-start gap-2 min-w-0">
      <code className="min-w-0 flex-1 rounded-md border border-border bg-muted/50 px-3 py-2 font-mono text-xs text-primary wrap-anywhere select-all">
        {secret}
      </code>
      <Button
        type="button"
        variant="outline"
        size="icon"
        className="h-9 w-9 shrink-0"
        onClick={() => void copy(secret)}
        aria-label={t("copyKeyAria")}
      >
        {copied ? (
          <Check className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Copy className="h-4 w-4" aria-hidden="true" />
        )}
      </Button>
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? t("keyCopied") : ""}
      </span>
    </div>
  );
}

/**
 * Two steps, because the server takes two: confirm it is you and have a code
 * mailed, then enter that code to turn email codes on. Until the code comes
 * back nothing on the account changes, so an address that does not get our
 * mail can never become the only way in.
 */
export function EnableEmailCodesDialog({
  email,
  onClose,
  onEnabled,
  ...reauthProps
}: ReauthProps & {
  email?: string;
  onClose: () => void;
  onEnabled: () => void;
}) {
  const t = useTranslations("profile.security");
  const reauth = useReauth(reauthProps);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const confirming = sentTo !== null;
  return (
    <EditDialog
      open
      onOpenChange={closeOnly(onClose)}
      tier="compact"
      size="sm"
      title={t("enableEmailTitle")}
      description={
        confirming
          ? t("enableEmailConfirming", { sentTo: sentTo ?? "" })
          : t(
              reauth.hasPassword
                ? "enableEmailAfterPassword"
                : "enableEmailAfterSignIn",
              { email: email || t("yourInbox") },
            )
      }
      saveLabel={confirming ? t("turnOnEmailCodes") : t("sendConfirmation")}
      savingLabel={confirming ? t("turningOn") : t("sending")}
      dirty={reauth.dirty || code !== ""}
      canSave={confirming ? code.length === 6 : reauth.ready}
      onSave={async () => {
        if (!confirming) {
          const sent = await sendEmailCodesConfirmation(reauth.sent, t);
          if (!sent.ok) return sent.error;
          setSentTo(sent.maskedEmail ?? email ?? t("yourInbox"));
          return KEEP_OPEN;
        }
        const error = await enableEmailCodes(reauth.sent, code, t);
        if (error) return error;
        onEnabled();
      }}
    >
      {confirming ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor="enable-email-2fa-code">{t("codeLabel")}</Label>
          <DialogInput
            id="enable-email-2fa-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            placeholder="000000"
            autoFocus
            value={code}
            onChange={(e) =>
              setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
            }
            className="h-10 w-[180px] text-center text-lg tracking-[0.3em] font-mono"
          />
        </div>
      ) : (
        <ReauthField
          id="enable-email-2fa-password"
          hasPassword={reauth.hasPassword}
          emailConfigured={reauth.emailConfigured}
          password={reauth.password}
          onPasswordChange={reauth.setPassword}
          onStepUpDone={reauth.onStepUpDone}
        />
      )}
    </EditDialog>
  );
}

export function TurnOffTwoFactorDialog({
  method,
  onClose,
  onTurnedOff,
  ...reauthProps
}: ReauthProps & {
  method: TwoFactorMethod;
  onClose: () => void;
  onTurnedOff: () => void;
}) {
  const t = useTranslations("profile.security");
  const reauth = useReauth(reauthProps);
  return (
    <EditDialog
      open
      onOpenChange={closeOnly(onClose)}
      tier="compact"
      size="sm"
      destructive
      title={t("turnOffTitle")}
      description={
        method === "app"
          ? t("turnOffAppCopy", { count: BACKUP_CODE_SET_SIZE })
          : t("turnOffEmailCopy")
      }
      saveLabel={t("turnOff")}
      savingLabel={t("turningOff")}
      cancelLabel={t("keepOn")}
      dirty={reauth.dirty}
      canSave={reauth.ready}
      onSave={async () => {
        const error = await turnOffTwoFactor(method, reauth.sent, t);
        if (error) return error;
        onTurnedOff();
      }}
    >
      <ReauthField
        id={`disable-${method}-2fa-password`}
        hasPassword={reauth.hasPassword}
        emailConfigured={reauth.emailConfigured}
        password={reauth.password}
        onPasswordChange={reauth.setPassword}
        onStepUpDone={reauth.onStepUpDone}
      />
    </EditDialog>
  );
}

interface ProfileSecurityTabProps extends ProfileTabProps {
  /**
   * Fires whenever this tab is showing freshly issued backup codes that have
   * not been copied or downloaded yet. Backup codes are shown exactly once,
   * and this tab remounts (dropping its local `backupCodes` state) on every
   * profile-tab switch, so the parent uses this flag to confirm before
   * letting a switch away happen while a set is still unsaved.
   */
  onUnsavedBackupCodesChange?: (hasUnsaved: boolean) => void;
}

export function ProfileSecurityTab(props: ProfileSecurityTabProps) {
  const t = useTranslations("profile.security");
  const fmt = useFormatters();
  const { confirm, confirmDialog } = useConfirm();
  const {
    user,
    setError,
    setSuccess,
    onTabChange,
    onUnsavedBackupCodesChange,
  } = props;

  // Which dialog is open. Each one owns its own fields, busy state and error,
  // and is mounted only while open, so a password typed into one is gone the
  // moment it closes.
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const [regenerateOpen, setRegenerateOpen] = useState(false);
  const [totpSetup, setTotpSetup] = useState<AuthenticatorSetup | null>(null);
  const [enableEmailOpen, setEnableEmailOpen] = useState(false);
  const [turnOffMethod, setTurnOffMethod] = useState<TwoFactorMethod | null>(
    null,
  );

  // 2FA state
  const [totpEnabled, setTotpEnabled] = useState(user?.totpEnabled || false);
  const [twoFactorMethod, setTwoFactorMethod] = useState<string | null>(
    user?.twoFactorMethod || null,
  );
  // Keep the parent's `user` in sync with the live 2FA state. This tab remounts
  // on every profile-tab switch and re-seeds the two states above from the
  // `user` prop, so without pushing changes up the parent's stale `user` would
  // make a just-toggled 2FA status silently revert on the next tab switch (a
  // false security all-clear). onUserPatch is a stable ref, so this only fires
  // when the 2FA state actually changes.
  const { onUserPatch } = props;
  useEffect(() => {
    onUserPatch?.({ totpEnabled, twoFactorMethod });
  }, [totpEnabled, twoFactorMethod, onUserPatch]);
  const [startingSetup, setStartingSetup] = useState(false);
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  // null = not confirmed yet (either still loading or the check failed).
  // Defaulting this to 0 would read as "no codes left" before the real
  // count arrives, which falsely tells people to regenerate.
  const shape = useAccountShape();
  // The server's count, so the low-codes warning is in place from the first
  // paint; the request below confirms it.
  const [backupCodesRemaining, setBackupCodesRemaining] = useState<
    number | null
  >(shape?.twoFactor === "app" ? shape.backupCodes : null);
  const [backupCodesCheckFailed, setBackupCodesCheckFailed] = useState(false);
  // Whether the codes have EVER been copied, for as long as this set is on
  // screen -- distinct from `copied` below, which is the transient
  // "Copied to clipboard" state every copy button shows for
  // COPIED_FEEDBACK_MS and then clears. codesSaved (below) has to stay true
  // once a copy happens, not blink back to false a couple of seconds later.
  const [codesCopiedEver, setCodesCopiedEver] = useState(false);
  const { copied: codeCopyFeedback, copy: copyBackupCodes } = useCopyFeedback();
  const [codesDownloaded, setCodesDownloaded] = useState(false);

  // Session state
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  // Routed through ConfirmDialog's own `error` prop so a rejected
  // sign-out-everywhere shows inside the still-open dialog instead of only
  // the page-wide banner, which auto-clears after 8 seconds.
  const [logoutError, setLogoutError] = useState<string | null>(null);

  // Active sessions + trusted devices
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [revokingSessionId, setRevokingSessionId] = useState<string | null>(
    null,
  );
  const [trustedDevices, setTrustedDevices] = useState<TrustedDeviceItem[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(true);
  const [revokingDeviceId, setRevokingDeviceId] = useState<number | null>(null);

  const backupPanelRef = useRef<HTMLDivElement>(null);

  // Fetch backup codes remaining count on mount when 2FA is enabled
  useEffect(() => {
    if (totpEnabled && twoFactorMethod === "app") {
      // oxlint-disable-next-line react/set-state-in-effect -- clears any stale failure flag before the fresh fetch-on-mount below runs
      setBackupCodesCheckFailed(false);
      fetch(API.AUTH.TWO_FA.BACKUP_CODES)
        .then((res) => res.json())
        .then((data) => {
          if (typeof data.remaining === "number") {
            setBackupCodesRemaining(data.remaining);
          } else {
            setBackupCodesCheckFailed(true);
          }
        })
        .catch(() => {
          // Say the check failed instead of leaving a number on screen that
          // was never confirmed - a stale "0 left" would be worse than none.
          setBackupCodesCheckFailed(true);
        });
    }
  }, [totpEnabled, twoFactorMethod]);

  // Load the caller's own active sessions on mount.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(API.AUTH.SESSIONS);
        const data = await res.json();
        if (cancelled) return;
        if (res.ok && Array.isArray(data.sessions)) {
          setSessions(data.sessions);
        } else {
          setSessionsError(t("sessionsLoadFailed"));
        }
      } catch {
        if (!cancelled) setSessionsError(t("sessionsLoadFailed"));
      } finally {
        if (!cancelled) setSessionsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load trusted devices on mount. Best-effort: an account that has never
  // used 2FA has none, and a failed fetch just leaves the section hidden
  // rather than surfacing an error for a feature the user may not use.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(API.AUTH.TRUSTED_DEVICES);
        const data = await res.json();
        if (!cancelled && res.ok && Array.isArray(data.devices)) {
          setTrustedDevices(data.devices);
        }
      } catch {
        // Section stays hidden below (devicesLoading + empty list).
      } finally {
        if (!cancelled) setDevicesLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleRevokeSession(id: string) {
    setRevokingSessionId(id);
    try {
      const res = await fetch(API.AUTH.SESSION_REVOKE(id), {
        method: "DELETE",
      });
      if (res.ok) {
        setSessions((prev) => prev.filter((s) => s.id !== id));
        setSuccess(t("sessionSignedOut"));
      } else {
        const data = await res.json().catch(() => ({}) as { error?: string });
        setError(data.error || t("sessionRevokeFailed"));
      }
    } catch {
      setError(t("networkError"));
    } finally {
      setRevokingSessionId(null);
    }
  }

  async function handleRevokeDevice(id: number) {
    setRevokingDeviceId(id);
    try {
      const res = await fetch(API.AUTH.TRUSTED_DEVICE_REVOKE(id), {
        method: "DELETE",
      });
      if (res.ok) {
        setTrustedDevices((prev) => prev.filter((d) => d.id !== id));
        setSuccess(t("deviceRemoved"));
      } else {
        const data = await res.json().catch(() => ({}) as { error?: string });
        setError(data.error || t("deviceRemoveFailed"));
      }
    } catch {
      setError(t("networkError"));
    } finally {
      setRevokingDeviceId(null);
    }
  }

  // Move focus to the backup codes when they are issued, so the flow reads in
  // order. The dialog that issued them also hands focus here as it closes.
  useEffect(() => {
    if (backupCodes.length > 0) backupPanelRef.current?.focus();
  }, [backupCodes.length]);

  // False only for an OAuth-only account (GitHub/Discord sign-up, or Google
  // before 4.0)
  // that has never set a password. It has no "current password" to enter,
  // so every dialog below shows the mailed step-up where that field would be
  // (components/shared/email-step-up.tsx, lib/auth/reauth.ts).
  const hasPassword = user?.hasPassword ?? true;
  const { emailConfigured } = useClientConfig();
  const reauthProps = { hasPassword, emailConfigured };

  async function handleForceLogout() {
    setLogoutError(null);
    try {
      const res = await fetch(API.AUTH.SESSIONS, { method: "DELETE" });
      if (res.ok) {
        // Tear down the cached logged-in state (localStorage vr_auth_cache,
        // the injected auth-only CSS, SWR's in-memory me) right away, the
        // same way the header logout does. Without this the redirect below
        // lands on a page whose pre-React blocking script still reads the
        // stale cache and flashes a signed-in shell for an account whose
        // sessions were just revoked.
        clearAuthCache();
        const data = (await res.json().catch(() => null)) as {
          activeApiKeys?: unknown;
        } | null;
        const keys = Number(data?.activeApiKeys ?? 0);
        setSuccess(signedOutEverywhereMessage(keys, t));
        setShowLogoutModal(false);
        // A full document load on purpose, not router.push: this tab's
        // in-memory state belonged to a session that was just revoked.
        setTimeout(() => (window.location.href = ROUTES.LOGIN), 2000);
      } else {
        // An impersonation session is refused with a sentence that says why.
        const data = (await res.json().catch(() => null)) as {
          error?: unknown;
        } | null;
        setLogoutError(
          typeof data?.error === "string" ? data.error : t("logoutFailed"),
        );
      }
    } catch {
      setLogoutError(t("networkError"));
    }
  }

  // Every way out of the setup dialog lands here, so a half-finished secret
  // never outlives the dialog that showed it.
  function resetEnrolment() {
    setTotpSetup(null);
  }

  async function startAuthenticatorSetup() {
    setStartingSetup(true);
    try {
      // A POST, so the CSRF origin check covers the write of a new secret.
      const res = await fetch(API.AUTH.TWO_FA.SETUP, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start" }),
      });
      const data = await res.json();
      if (res.ok) {
        setTotpSetup({ uri: data.uri, secret: data.secret });
      } else {
        setError(data.error || t("startSetupFailed"));
      }
    } catch {
      setError(t("networkError"));
    } finally {
      setStartingSetup(false);
    }
  }

  // A fresh set from either dialog goes to the takeover below, the one place
  // backup codes are ever shown, and resets the "saved them" flags with it.
  function showIssuedCodes(codes: string[]) {
    setCodesCopiedEver(false);
    setCodesDownloaded(false);
    setBackupCodes(codes);
    setBackupCodesRemaining(codes.length);
  }

  function closeBackupCodes() {
    setBackupCodes([]);
    setCodesCopiedEver(false);
    setCodesDownloaded(false);
  }

  function downloadBackupCodes() {
    const blob = new Blob(
      [
        `${t("backupFileTitle", { app: APP_NAME })}\n${"=".repeat(30)}\n\n${backupCodes.join("\n")}\n\n${t("backupFileFooter")}`,
      ],
      { type: "text/plain" },
    );
    downloadBlob(blob, `${APP_SLUG}-backup-codes.txt`);
    setCodesDownloaded(true);
  }

  const appActive = totpEnabled && twoFactorMethod === "app";
  const emailActive = totpEnabled && twoFactorMethod === "email";
  const codesSaved = codesCopiedEver || codesDownloaded;

  // Tell the parent whenever there is a freshly issued, not-yet-saved set of
  // backup codes on screen. Placed ahead of the early return below so it runs
  // on every render (Rules of Hooks), and cleaned up on unmount so a
  // confirmed tab switch does not leave the parent thinking a set is still
  // unsaved once this component is gone.
  useEffect(() => {
    onUnsavedBackupCodesChange?.(backupCodes.length > 0 && !codesSaved);
    return () => onUnsavedBackupCodesChange?.(false);
  }, [backupCodes.length, codesSaved, onUnsavedBackupCodesChange]);

  const lowOnCodes =
    appActive && backupCodesRemaining !== null && backupCodesRemaining <= 2;
  const rowButton = "h-8 gap-1.5 max-sm:h-11";
  const summaryKey = hasPassword
    ? appActive
      ? "summaryPasswordApp"
      : emailActive
        ? "summaryPasswordEmail"
        : "summaryPasswordOnly"
    : appActive
      ? "summaryNoPasswordApp"
      : emailActive
        ? "summaryNoPasswordEmail"
        : "summaryNoPasswordOnly";

  return (
    <div className="flex flex-col gap-8">
      {/* Sign-in summary: one line of prose, not a row of stat cards. */}
      <p className="text-sm leading-relaxed text-muted-foreground">
        {t(summaryKey)}
      </p>

      {/* ─────────── Password ─────────── */}
      <SettingsSection
        title={t("passwordTitle")}
        description={
          hasPassword
            ? t("passwordDescriptionSet")
            : t("passwordDescriptionUnset")
        }
        skeletonName="password"
      >
        <SettingsPanel>
          <SettingRow
            title={hasPassword ? t("rowSet") : t("rowUnset")}
            description={
              hasPassword ? t("rowDescriptionSet") : t("rowDescriptionUnset")
            }
          >
            <Button
              variant="outline"
              size="sm"
              className={rowButton}
              data-qa="change-password"
              data-primary-action
              onClick={() => setPasswordDialogOpen(true)}
            >
              {hasPassword ? t("changePasswordButton") : t("setPasswordButton")}
            </Button>
          </SettingRow>
        </SettingsPanel>
      </SettingsSection>

      {/* ─────────── Two-step verification ─────────── */}
      <SettingsSection
        title={t("twoFactorTitle")}
        description={totpEnabled ? t("twoFactorOn") : t("twoFactorOff")}
        hint={
          <InfoHint label={t("twoFactorHintLabel")}>
            {t("twoFactorHint")}
          </InfoHint>
        }
        skeletonName="two-factor"
      >
        <TwoFactorNudge enabled={totpEnabled} />
        {lowOnCodes && (
          <InlineAlert
            tone="warning"
            live="off"
            title={t("lowCodesTitle", { count: backupCodesRemaining ?? 0 })}
          >
            {backupCodesRemaining === 0 ? t("lowCodesNone") : t("lowCodesSome")}
          </InlineAlert>
        )}
        <SettingsPanel>
          {/* ── Authenticator app ── */}
          <SettingRow
            title={
              <span className="flex flex-wrap items-center gap-2">
                <Lock
                  className="h-4 w-4 text-muted-foreground"
                  aria-hidden="true"
                />
                {t("authenticatorApp")}
                {appActive && <ActiveTag />}
              </span>
            }
            description={
              appActive
                ? backupCodesRemaining === null
                  ? backupCodesCheckFailed
                    ? t("codesCheckFailed")
                    : t("codesChecking")
                  : t("codesRemaining", {
                      remaining: backupCodesRemaining,
                      total: BACKUP_CODE_SET_SIZE,
                    })
                : t("authenticatorBlurb")
            }
          >
            {appActive ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  className={rowButton}
                  data-qa="regenerate-codes"
                  onClick={() => setRegenerateOpen(true)}
                >
                  {t("generateNewCodes")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className={cn(
                    rowButton,
                    "border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive",
                  )}
                  onClick={() => setTurnOffMethod("app")}
                  aria-label={t("turnOffAppAria")}
                >
                  {t("turnOff")}
                </Button>
              </>
            ) : (
              (!totpEnabled || emailActive) && (
                <Button
                  size="sm"
                  className={rowButton}
                  data-qa="setup-totp"
                  disabled={emailActive || startingSetup}
                  onClick={startAuthenticatorSetup}
                >
                  {startingSetup && (
                    <Loader2
                      className="h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                  )}
                  {emailActive
                    ? t("turnOffEmailFirst")
                    : t("setUpAuthenticator")}
                </Button>
              )
            )}
          </SettingRow>

          {/* ── Email codes ── Not offered on a server that cannot send mail:
              the first sign-in after turning it on would need a code that
              never arrives. Still shown while it is on, so it can be turned
              off. */}
          {(emailConfigured || emailActive) && (
            <SettingRow
              title={
                <span className="flex flex-wrap items-center gap-2">
                  <Mail
                    className="h-4 w-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                  {t("emailCodes")}
                  {emailActive && <ActiveTag />}
                </span>
              }
              description={t("emailCodesBlurb", {
                email: user?.email || t("yourInbox"),
              })}
            >
              {emailActive ? (
                <Button
                  variant="outline"
                  size="sm"
                  className={cn(
                    rowButton,
                    "border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive",
                  )}
                  onClick={() => setTurnOffMethod("email")}
                  aria-label={t("turnOffEmailAria")}
                >
                  {t("turnOff")}
                </Button>
              ) : (
                (!totpEnabled || appActive) && (
                  <Button
                    size="sm"
                    variant="outline"
                    className={rowButton}
                    disabled={appActive}
                    onClick={() => {
                      if (appActive) return;
                      setEnableEmailOpen(true);
                    }}
                  >
                    {appActive ? t("turnOffAppFirst") : t("turnOnEmailCodes")}
                  </Button>
                )
              )}
            </SettingRow>
          )}
        </SettingsPanel>
      </SettingsSection>

      {/* ─────────── Active sessions ─────────── */}
      {/* "Sign out everywhere" is a session action, so it sits on the section
          that lists sessions: someone who has just spotted a device they do
          not recognize is looking here. The destructive outline plus the
          confirmation dialog still mark it as the drastic option. */}
      <SettingsSection
        title={t("sessionsTitle")}
        description={t("sessionsDescription")}
        skeletonName="sessions"
        actions={
          <Button
            variant="outline"
            size="sm"
            className="h-9 gap-1.5 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive max-sm:h-11"
            data-qa="sign-out-everywhere"
            onClick={() => setShowLogoutModal(true)}
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            {t("signOutEverywhere")}
          </Button>
        }
      >
        {sessionsLoading ? (
          <DeviceRowsSkeleton label={t("loadingSessions")} rows={2} />
        ) : sessionsError ? (
          <p className="text-sm text-muted-foreground">{sessionsError}</p>
        ) : sessions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noSessions")}</p>
        ) : (
          <SettingsPanel>
            {sessions.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-[18px]"
              >
                <DeviceIcon device={s.device} />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
                    {s.device}
                    {s.isCurrent && (
                      <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">
                        {t("thisDevice")}
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 text-[13px] text-muted-foreground">
                    {/* Prefer the captured IPv4 (more actionable); fall back to
                        the connection IP so a failed or absent capture never
                        leaves this blank. */}
                    {s.ipv4Address || s.ipAddress
                      ? t("signedInFrom", {
                          ip: (s.ipv4Address || s.ipAddress) ?? "",
                          date: fmt.dateTime(s.createdAt) ?? "",
                        })
                      : t("signedInAt", {
                          date: fmt.dateTime(s.createdAt) ?? "",
                        })}
                  </p>
                </div>
                {!s.isCurrent && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      confirm({
                        title: t("signOutSessionTitle"),
                        description: t("signOutSessionDescription", {
                          device: s.device,
                        }),
                        confirmLabel: t("signOut"),
                        danger: true,
                        onConfirm: () => handleRevokeSession(s.id),
                      })
                    }
                    disabled={revokingSessionId === s.id}
                    className={rowButton}
                    aria-label={t("signOutSessionAria", { device: s.device })}
                  >
                    {revokingSessionId === s.id && (
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    )}
                    {t("signOut")}
                  </Button>
                )}
              </div>
            ))}
          </SettingsPanel>
        )}
      </SettingsSection>

      {/* ─────────── Trusted devices ─────────── */}
      {(devicesLoading || trustedDevices.length > 0) && (
        <SettingsSection
          title={t("trustedTitle")}
          description={t("trustedDescription")}
          skeletonName="trusted-devices"
        >
          {devicesLoading ? (
            <DeviceRowsSkeleton label={t("loadingDevices")} rows={2} />
          ) : (
            <SettingsPanel>
              {trustedDevices.map((d) => (
                <div
                  key={d.id}
                  className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-[18px]"
                >
                  <DeviceIcon device={d.device} />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
                      {d.deviceName || d.device}
                      {d.isCurrent && (
                        <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">
                          {t("thisDevice")}
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 text-[13px] text-muted-foreground">
                      {d.ipAddress
                        ? t("lastUsedFrom", {
                            ip: d.ipAddress,
                            date: fmt.dateTime(d.lastUsedAt) ?? "",
                          })
                        : t("lastUsed", {
                            date: fmt.dateTime(d.lastUsedAt) ?? "",
                          })}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      confirm({
                        title: t("removeDeviceTitle"),
                        description: t("removeDeviceDescription", {
                          device: d.deviceName || d.device,
                        }),
                        confirmLabel: t("removeDevice"),
                        danger: true,
                        onConfirm: () => handleRevokeDevice(d.id),
                      })
                    }
                    disabled={revokingDeviceId === d.id}
                    className={rowButton}
                    aria-label={t("removeDeviceAria", {
                      device: d.deviceName || d.device,
                    })}
                  >
                    {revokingDeviceId === d.id && (
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    )}
                    {t("removeDevice")}
                  </Button>
                </div>
              ))}
            </SettingsPanel>
          )}
        </SettingsSection>
      )}

      {/* ─────────── Sign-in alerts ───────────
          A pointer to another tab, not a setting. One line of prose with an
          inline link says it without the weight of another panel. */}
      <p className="text-sm leading-relaxed text-muted-foreground">
        {t.rich("alertsPointer", {
          link: (chunks) => (
            <a
              href={`${ROUTES.PROFILE}?tab=notifications`}
              onClick={(e) => {
                if (!e.ctrlKey && !e.metaKey) {
                  e.preventDefault();
                  onTabChange("notifications");
                }
              }}
              className="rounded-sm font-medium text-primary underline underline-offset-2 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              {chunks}
              <ChevronRight
                className="ml-0.5 inline h-3.5 w-3.5 align-text-bottom"
                aria-hidden="true"
              />
            </a>
          ),
        })}
      </p>

      {/* The freshly issued backup codes, shown once (profile-security-codes
          .html). Escape and the backdrop do nothing until they are copied or
          downloaded: closing is the last time anyone can see them, so it is
          one of the two footer buttons, on purpose. */}
      <Dialog
        open={backupCodes.length > 0}
        onOpenChange={(open) => {
          if (!open && codesSaved) closeBackupCodes();
        }}
      >
        <DialogContent
          variant="shell"
          size="sm"
          onEscapeKeyDown={(e) => {
            if (!codesSaved) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (!codesSaved) e.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
              {t("saveCodesTitle")}
            </DialogTitle>
            <DialogDescription>{t("saveCodesDescription")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-3">
            <div ref={backupPanelRef} tabIndex={-1} className="outline-hidden">
              <ul className="m-0 grid list-none grid-cols-2 gap-x-6 gap-y-1.5 rounded-lg border border-border bg-background p-4 font-mono text-sm">
                {backupCodes.map((code, i) => (
                  <li
                    key={i}
                    className="flex min-w-0 items-center gap-2 text-foreground select-all"
                  >
                    <span
                      className="w-4 shrink-0 text-xs tabular-nums text-muted-foreground"
                      aria-hidden="true"
                    >
                      {i + 1}
                    </span>
                    {/* wrap-anywhere, not truncate. This is the one screen where a
                        backup code is ever shown, and a clipped code is a code
                        the reader cannot write down. Breaking is the safe
                        failure, and it keeps a long code from widening the
                        dialog (ledger 6k14). */}
                    <span className="min-w-0 wrap-anywhere">{code}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                variant="outline"
                data-primary-action
                className="h-11 w-full gap-2 sm:h-9 sm:flex-1"
                onClick={async () => {
                  if (await copyBackupCodes(backupCodes.join("\n"))) {
                    setCodesCopiedEver(true);
                  }
                }}
              >
                {codeCopyFeedback ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Copy className="h-4 w-4" aria-hidden="true" />
                )}
                {codeCopyFeedback ? t("copied") : t("copyAll")}
              </Button>
              <span role="status" aria-live="polite" className="sr-only">
                {codeCopyFeedback ? t("codesCopied") : ""}
              </span>
              <Button
                variant="outline"
                data-primary-action
                className="h-11 w-full gap-2 sm:h-9 sm:flex-1"
                onClick={downloadBackupCodes}
              >
                {codesDownloaded ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Download className="h-4 w-4" aria-hidden="true" />
                )}
                {codesDownloaded ? t("downloaded") : t("downloadTxt")}
              </Button>
            </div>
            <p
              className="text-sm text-muted-foreground"
              role="status"
              aria-live="polite"
            >
              {codesSaved ? t("codesSavedStatus") : t("codesUnsavedStatus")}
            </p>
          </DialogBody>
          <DialogFooter>
            {codesSaved ? null : (
              <Button
                variant="ghost"
                data-primary-action
                onClick={closeBackupCodes}
              >
                {t("skip")}
              </Button>
            )}
            <Button
              data-primary-action
              disabled={!codesSaved}
              onClick={closeBackupCodes}
            >
              {t("done")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {passwordDialogOpen && (
        <PasswordDialog
          hasPassword={hasPassword}
          emailConfigured={emailConfigured}
          onClose={() => setPasswordDialogOpen(false)}
          onSaved={() => {
            // A first password turns an OAuth-only account into one with a
            // hash. Without this the tab keeps saying no password is on file,
            // and the next change leaves out the current-password field the
            // server now asks for.
            if (!hasPassword) onUserPatch?.({ hasPassword: true });
            setSuccess(hasPassword ? t("passwordUpdated") : t("passwordSet"));
          }}
        />
      )}
      {regenerateOpen && (
        <RegenerateBackupCodesDialog
          {...reauthProps}
          onClose={() => setRegenerateOpen(false)}
          returnFocusRef={backupPanelRef}
          onIssued={(codes) => {
            setRegenerateOpen(false);
            showIssuedCodes(codes);
            setSuccess(t("newCodesGenerated"));
          }}
        />
      )}
      {totpSetup && (
        <AuthenticatorSetupDialog
          {...reauthProps}
          setup={totpSetup}
          onClose={resetEnrolment}
          returnFocusRef={backupPanelRef}
          onEnabled={(codes) => {
            resetEnrolment();
            setTotpEnabled(true);
            setTwoFactorMethod("app");
            showIssuedCodes(codes);
            // totpEnabled/twoFactorMethod are part of MeResponse, so the
            // app-wide useAuth() cache has to hear about the change too.
            refreshAuthCache();
            setSuccess(t("authenticatorOn"));
          }}
        />
      )}
      {enableEmailOpen && (
        <EnableEmailCodesDialog
          {...reauthProps}
          email={user?.email}
          onClose={() => setEnableEmailOpen(false)}
          onEnabled={() => {
            setEnableEmailOpen(false);
            setTotpEnabled(true);
            setTwoFactorMethod("email");
            refreshAuthCache();
            setSuccess(t("emailCodesOn"));
          }}
        />
      )}
      {turnOffMethod && (
        <TurnOffTwoFactorDialog
          {...reauthProps}
          method={turnOffMethod}
          onClose={() => setTurnOffMethod(null)}
          onTurnedOff={() => {
            const method = turnOffMethod;
            setTurnOffMethod(null);
            setTotpEnabled(false);
            setTwoFactorMethod(null);
            refreshAuthCache();
            setSuccess(
              method === "app" ? t("authenticatorOff") : t("emailCodesOff"),
            );
          }}
        />
      )}

      {/* Sign out everywhere confirmation */}
      <ConfirmDialog
        open={showLogoutModal}
        title={t("logoutTitle")}
        description={t("logoutDescription", {
          email: user?.email || t("yourAccount"),
        })}
        confirmLabel={t("signOutEverywhere")}
        danger
        error={logoutError}
        onConfirm={handleForceLogout}
        onCancel={() => {
          setShowLogoutModal(false);
          setLogoutError(null);
        }}
      />
      {confirmDialog}
    </div>
  );
}
