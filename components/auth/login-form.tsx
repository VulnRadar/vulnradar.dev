"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ArrowLeft, Loader2 } from "lucide-react";
import { API, ROUTES } from "@/lib/config/client-constants";
import { safeRedirect } from "@/lib/auth/safe-redirect";
import { cn } from "@/lib/ui/utils";
import { transitions } from "@/lib/ui/animations";
import {
  AuthAlert,
  authFieldClass,
  authCtaClass,
  authFocusRing,
  authPillClass,
} from "@/components/auth/auth-shell";
import {
  AccountStateDialog,
  type AccountState,
} from "@/components/auth/account-state-dialog";
import { failureText } from "@/components/auth/auth-api-error";
import { OAuthButtons } from "@/components/auth/oauth-buttons";
import { PasswordToggle } from "@/components/auth/password-toggle";
import { withRedirect } from "@/components/auth/redirect-target";
import { refreshAuthCache } from "@/components/providers/auth-provider";
import { useStaffOidcConfigured } from "@/lib/hooks/use-staff-oidc";

interface LoginFormProps {
  redirectTo: string;
  initialError?: string;
  /** An account-state code from `?error=`: opens the dialog on arrival. */
  initialAccountState?: AccountState | null;
  onRequires2FA: (userId: number, method: string, maskedEmail?: string) => void;
}

export function LoginForm({
  redirectTo,
  initialError,
  initialAccountState = null,
  onRequires2FA,
}: LoginFormProps) {
  const router = useRouter();
  const t = useTranslations("auth");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  // Form-level failures only (a paused instance, no connection). A wrong
  // password or a malformed address belongs to its field, and anything about
  // the account itself opens the dialog.
  const [error, setError] = useState(initialError || "");
  const [emailError, setEmailError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [loading, setLoading] = useState(false);
  const [accountState, setAccountState] = useState<AccountState | null>(
    initialAccountState,
  );
  const [resendingVerification, setResendingVerification] = useState(false);
  const [resendError, setResendError] = useState("");
  // The address the verification link went to, as typed. Kept apart from
  // `email` so editing the field afterwards cannot change what the notice says.
  const [resentTo, setResentTo] = useState("");
  const emailRef = useRef<HTMLInputElement>(null);
  const staffOidcConfigured = useStaffOidcConfigured();

  async function handleResendVerification() {
    if (accountState?.kind !== "unverified") return;
    const target = accountState.email;
    setResendingVerification(true);
    setResendError("");
    try {
      const res = await fetch(API.AUTH.RESEND_VERIFICATION, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: target }),
      });
      // ApiResponse.success (lib/api/api-utils.ts) is a bare NextResponse.json
      // of the payload: there is no `success` field on the body, so this reads
      // res.ok alone. Testing for one made the 200 branch do nothing at all.
      if (res.ok) {
        // A confirmation that needs nothing from the person stays on the page.
        setAccountState(null);
        setResentTo(target);
      } else {
        setResendError(failureText(t, res.status, "resendFailed"));
      }
    } catch {
      setResendError(t("resendOffline"));
    } finally {
      setResendingVerification(false);
    }
  }

  function handleUseDifferentAccount() {
    setAccountState(null);
    setEmail("");
    setPassword("");
    setError("");
    setEmailError("");
    setPasswordError("");
    setResentTo("");
    setResendError("");
    // After the dialog has handed focus back to where it came from.
    requestAnimationFrame(() => emailRef.current?.focus());
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setEmailError("");
    setPasswordError("");
    setResentTo("");
    setLoading(true);

    try {
      const res = await fetch(API.AUTH.LOGIN, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      const data = await res.json();

      if (!res.ok) {
        setLoading(false);
        if (res.status === 403 && data.unverified) {
          setAccountState({ kind: "unverified", email });
        } else if (res.status === 403 && data.disabled) {
          // Not every 403 is about the account: the proxy and CSRF checks in
          // middleware answer 403 too, and telling someone their account is
          // disabled because their reverse proxy is misconfigured is wrong.
          // Those fall through to the form-level alert.
          setAccountState({ kind: "disabled", email });
        } else if (res.status === 429 && data.accountLocked) {
          // Only the address's own bucket: a password reset lifts it, which
          // the dialog promises. The per-IP limit falls through to the
          // form-level alert.
          const wait = Number(res.headers?.get?.("Retry-After"));
          setAccountState({
            kind: "locked",
            email,
            retryAfterSeconds: wait > 0 ? wait : undefined,
          });
        } else if (res.status === 400) {
          // The route only refuses a body for a missing or malformed field,
          // so which one it was is read off what was typed.
          if (!password) setPasswordError(t("errPasswordRequired"));
          else setEmailError(t("errEmailInvalid"));
        } else if (res.status === 401) {
          setPasswordError(t("errMismatch"));
        } else if (data.paused) {
          setError(t("codeLoginsPaused"));
        } else {
          setError(failureText(t, res.status, "errRefused"));
        }
        return;
      }

      if (data.requires2FA) {
        onRequires2FA(
          data.userId,
          data.twoFactorMethod || "app",
          data.maskedEmail,
        );
        setLoading(false);
        return;
      }

      refreshAuthCache();
      // Checked here as well as on the page: this is the line that navigates,
      // straight after a password was accepted.
      router.push(safeRedirect(redirectTo, ROUTES.DASHBOARD));
      router.refresh();
    } catch {
      setError(t("errOffline"));
      setLoading(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      data-skeleton-section="form"
      className="flex flex-col gap-4"
      noValidate
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">{t("emailLabel")}</Label>
        <Input
          id="email"
          name="email"
          type="email"
          inputMode="email"
          // "username", not "email": it marks the field password managers
          // pair with the password, which is what a sign-in identifier is,
          // whether or not it happens to be an email address.
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="name@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          ref={emailRef}
          aria-invalid={emailError ? true : undefined}
          aria-describedby={emailError ? "email-error" : undefined}
          className={authFieldClass}
        />
        {emailError && <FieldError id="email-error">{emailError}</FieldError>}
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <Label htmlFor="password">{t("passwordLabel")}</Label>
          <Link
            href="/forgot-password"
            className={cn(
              // -my-1.5 py-1.5: a standalone utility link, not one inside a
              // sentence, so WCAG 2.2's 24px minimum applies to it. It was
              // 16px, beside a 44px password field, and it is the link people
              // reach for on a phone precisely when they are already annoyed.
              // The negative margin keeps it on the label's baseline.
              "-my-1.5 rounded py-1.5 text-xs text-muted-foreground hover:text-primary",
              transitions.colors,
              authFocusRing,
            )}
          >
            {t("forgotLink")}
          </Link>
        </div>
        <div className="relative">
          <Input
            id="password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            aria-invalid={passwordError ? true : undefined}
            aria-describedby={passwordError ? "password-error" : undefined}
            className={cn(authFieldClass, "pr-11")}
          />
          <PasswordToggle
            shown={showPassword}
            onToggle={() => setShowPassword(!showPassword)}
          />
        </div>
        {passwordError && (
          <FieldError id="password-error">{passwordError}</FieldError>
        )}
      </div>

      {error && <AuthAlert>{error}</AuthAlert>}

      {resentTo && (
        <AuthAlert tone="info">
          {t.rich("resentTo", {
            email: resentTo,
            strong: (chunks) => (
              <span className="font-medium wrap-anywhere">{chunks}</span>
            ),
          })}
        </AuthAlert>
      )}

      <Button
        type="submit"
        size="lg"
        disabled={loading}
        className={cn(authCtaClass, "mt-1", authFocusRing)}
      >
        {loading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t("signingIn")}
          </>
        ) : (
          t("signIn")
        )}
      </Button>

      <OAuthButtons intent="login" redirectTo={redirectTo} />

      {staffOidcConfigured && (
        <p className="text-center">
          <a
            href={API.AUTH.STAFF_OIDC_START}
            className={cn(
              "inline-block py-1.5 text-xs text-muted-foreground rounded hover:text-foreground hover:underline underline-offset-4",
              authFocusRing,
            )}
          >
            {t("staffSso")}
          </a>
        </p>
      )}

      <p className="text-sm text-muted-foreground mt-2">
        {t.rich("noAccount", {
          link: (chunks) => (
            <Link
              href={withRedirect(ROUTES.SIGNUP, redirectTo)}
              className={cn(
                "py-1.5 text-primary font-medium rounded hover:underline underline-offset-4",
                authFocusRing,
              )}
            >
              {chunks}
            </Link>
          ),
        })}
      </p>

      <Link href="/" className={authPillClass}>
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        {t("backToLanding")}
      </Link>

      <AccountStateDialog
        state={accountState}
        onClose={() => setAccountState(null)}
        onUseDifferentAccount={handleUseDifferentAccount}
        onResend={handleResendVerification}
        resending={resendingVerification}
        resendError={resendError}
      />
    </form>
  );
}

function FieldError({
  id,
  children,
}: {
  id: string;
  children: React.ReactNode;
}) {
  return (
    <p id={id} className="text-xs text-destructive leading-relaxed">
      {children}
    </p>
  );
}
