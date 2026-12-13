"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ArrowLeft, KeyRound, Loader2, Mail } from "lucide-react";
import {
  API,
  DEVICE_TRUST_DURATION,
  ROUTES,
  TOTP_CODE_VALIDITY,
} from "@/lib/config/client-constants";
import { safeRedirect } from "@/lib/auth/safe-redirect";
import { cn } from "@/lib/ui/utils";
import {
  AuthAlert,
  authFieldClass,
  authCtaClass,
  authFocusRing,
  authPillClass,
} from "@/components/auth/auth-shell";
import { failureText } from "@/components/auth/auth-api-error";
import { refreshAuthCache } from "@/components/providers/auth-provider";

// The shape of a backup code, which reads the same in every language.
const BACKUP_CODE_SHAPE = "XXXXX-XXXXX-XXXXX-XXXXX";
const TRUST_DAYS = Math.round(DEVICE_TRUST_DURATION / 86400);

interface Login2FAFormProps {
  redirectTo: string;
  userId: number | null;
  method: string;
  _maskedEmail?: string;
  // True whenever the pending login came from a full-page redirect (the
  // existing Discord account-linking login, or a GitHub/Discord
  // OAuth sign-in) rather than the password login form's fetch response.
  // Both cases carry the real userId in a server-set cookie instead of
  // client state, so the submit below sends a 0 sentinel and lets the
  // server resolve it from that cookie (see
  // app/api/v3/auth/2fa/verify/route.ts).
  isDiscordAuth?: boolean;
  onCancel?: () => void;
  /**
   * The id on the step's heading. The code input autofocuses, so a screen
   * reader lands on it and would otherwise never hear what this step is.
   */
  headingId?: string;
}

export function Login2FAForm({
  redirectTo,
  userId,
  method,
  _maskedEmail,
  isDiscordAuth,
  onCancel,
  headingId,
}: Login2FAFormProps) {
  const router = useRouter();
  const t = useTranslations("auth");
  const [totpCode, setTotpCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState("");
  const [useBackupCode, setUseBackupCode] = useState(false);
  const [backupCodeInput, setBackupCodeInput] = useState("");
  const [rememberDevice, setRememberDevice] = useState(false);
  const [resendingCode, setResendingCode] = useState(false);
  const [resent, setResent] = useState(false);

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setVerifying(true);

    try {
      const effectiveUserId = isDiscordAuth ? 0 : userId;
      const body = useBackupCode
        ? {
            userId: effectiveUserId,
            backupCode: backupCodeInput,
            rememberDevice,
          }
        : { userId: effectiveUserId, code: totpCode, rememberDevice };

      const res = await fetch(API.AUTH.TWO_FA.VERIFY, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const refused = useBackupCode
          ? t("errBackupCode")
          : t("errTotp", { seconds: TOTP_CODE_VALIDITY });
        // 401 is the pending sign-in itself having run out, not the code.
        setError(
          res.status === 401
            ? t("errSession")
            : res.status === 429 || res.status >= 500
              ? failureText(t, res.status, "errTotp")
              : refused,
        );
        setVerifying(false);
        return;
      }

      refreshAuthCache();
      // Checked here as well as on the page: this is the line that navigates,
      // straight after the second factor was accepted.
      router.push(safeRedirect(redirectTo, ROUTES.DASHBOARD));
      router.refresh();
    } catch {
      setError(t("errOffline"));
      setVerifying(false);
    }
  }

  async function handleResendEmailCode() {
    setResendingCode(true);
    setError("");
    setResent(false);
    try {
      const res = await fetch(API.AUTH.TWO_FA.EMAIL_SEND, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      if (!res.ok) {
        setError(
          res.status === 401
            ? t("errSession")
            : failureText(t, res.status, "errCodeSend"),
        );
      } else {
        setTotpCode("");
        setResent(true);
      }
    } catch {
      setError(t("errCodeSendOffline"));
    } finally {
      setResendingCode(false);
    }
  }

  const canSubmit = useBackupCode
    ? backupCodeInput.length === 23
    : totpCode.length === 6;

  return (
    <form onSubmit={handleVerify} className="flex flex-col gap-4" noValidate>
      {useBackupCode ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="backup-code">{t("backupLabel")}</Label>
          <Input
            id="backup-code"
            name="backup-code"
            type="text"
            placeholder={BACKUP_CODE_SHAPE}
            maxLength={23}
            value={backupCodeInput}
            onChange={(e) => setBackupCodeInput(e.target.value.toUpperCase())}
            required
            autoFocus
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-describedby="backup-code-hint"
            className={cn(
              authFieldClass,
              "text-center text-base tracking-widest font-mono",
            )}
          />
          <p id="backup-code-hint" className="text-xs text-muted-foreground">
            {t("backupHint")}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="totp-code">{t("totpLabel")}</Label>
          <Input
            id="totp-code"
            name="totp-code"
            type="text"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            placeholder="000000"
            value={totpCode}
            onChange={(e) =>
              setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))
            }
            required
            autoFocus
            autoComplete="one-time-code"
            aria-describedby={headingId}
            className={cn(
              authFieldClass,
              "text-center text-lg tracking-[0.3em] font-mono",
            )}
          />
        </div>
      )}

      {error && <AuthAlert>{error}</AuthAlert>}

      {resent && !error && (
        <AuthAlert tone="info">{t("newCodeSent")}</AuthAlert>
      )}

      <label
        htmlFor="remember-device"
        className="flex items-start gap-2.5 cursor-pointer group"
      >
        <input
          type="checkbox"
          id="remember-device"
          checked={rememberDevice}
          onChange={(e) => setRememberDevice(e.target.checked)}
          className={cn(
            "h-4 w-4 mt-0.5 shrink-0 rounded border-border bg-background cursor-pointer accent-primary",
            authFocusRing,
          )}
        />
        <span className="text-sm text-muted-foreground group-hover:text-foreground transition-colors">
          {t("trustDevice", { days: TRUST_DAYS })}
        </span>
      </label>

      <Button
        type="submit"
        size="lg"
        disabled={verifying || !canSubmit}
        className={cn(authCtaClass, "mt-1", authFocusRing)}
      >
        {verifying ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t("signingIn")}
          </>
        ) : (
          t("signIn")
        )}
      </Button>

      {/* Same bordered-pill grammar as the back actions on the login, signup
          and forgot-password screens. These were the only secondary actions
          in the flow rendered as naked left-aligned text. */}
      <div className="flex flex-col items-start gap-2.5 mt-1">
        {method === "email" ? (
          <button
            type="button"
            disabled={resendingCode}
            onClick={handleResendEmailCode}
            className={authPillClass}
          >
            <Mail className="h-3.5 w-3.5" aria-hidden="true" />
            {resendingCode ? t("sendingNewCode") : t("sendNewCode")}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setUseBackupCode(!useBackupCode);
              setBackupCodeInput("");
              setTotpCode("");
              setRememberDevice(false);
              setError("");
            }}
            className={authPillClass}
          >
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            {useBackupCode ? t("useApp") : t("useBackup")}
          </button>
        )}

        {onCancel && (
          <button type="button" onClick={onCancel} className={authPillClass}>
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            {t("startOver")}
          </button>
        )}
      </div>
    </form>
  );
}
