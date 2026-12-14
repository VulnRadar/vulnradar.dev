"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowLeft, Loader2, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  API,
  PASSWORD_MIN_LENGTH,
  ROUTES,
  TURNSTILE_ENABLED,
} from "@/lib/config/client-constants";
import {
  analyzePassword,
  checkPasswordRequirements,
  passwordRequirementsMet,
} from "@/lib/auth/password-strength";
import { cn } from "@/lib/ui/utils";
import { failureText } from "@/components/auth/auth-api-error";
import { passwordHint } from "@/components/auth/password-copy";
import {
  AuthAlert,
  authFieldClass,
  authCtaClass,
  authFocusRing,
  authPillClass,
  PasswordStrengthMeter,
} from "@/components/auth/auth-shell";
import { OAuthButtons } from "@/components/auth/oauth-buttons";
import { PasswordToggle } from "@/components/auth/password-toggle";
import {
  rememberPostVerifyRedirect,
  withRedirect,
} from "@/components/auth/redirect-target";
import { TurnstileWidget } from "@/components/shared/turnstile-widget";

interface SignupFormProps {
  onSuccess: (email: string) => void;
  initialError?: string;
  /** A checked path from ?redirect=, for after the email is verified. */
  redirectTo?: string;
  /** The referral code this sign-up will use, decided by app/signup/page.tsx.
   *  Null when the program is off or there is no code. */
  referral?: { code: string; discountPercent: number } | null;
}

export function SignupForm({
  onSuccess,
  initialError,
  redirectTo,
  referral = null,
}: SignupFormProps) {
  const t = useTranslations("auth");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(initialError || "");
  const [loading, setLoading] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [referralRemoved, setReferralRemoved] = useState(false);
  const referralStatusRef = useRef<HTMLParagraphElement>(null);

  const passwordContext = { email, name };
  const analysis = analyzePassword(password);
  const strength = analysis.strength;
  // The endpoint rejects anything scoring under 3 even when it is long
  // enough, so say so here rather than after a round trip.
  const weakHint =
    password && analysis.score < 3
      ? passwordHint(
          analysis.feedback.warnings[0] || analysis.feedback.suggestions[0],
          t,
        )
      : undefined;
  const requirements = checkPasswordRequirements(password, passwordContext);
  const requirementsMet = passwordRequirementsMet(requirements);
  const confirmMatches =
    confirmPassword.length > 0 && confirmPassword === password;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (!name.trim()) {
      setError(t("signupNameRequired"));
      return;
    }
    if (password !== confirmPassword) {
      setError(t("passwordsDiffer"));
      return;
    }
    if (!requirementsMet) {
      setError(t("requirementsUnmet"));
      return;
    }
    if (TURNSTILE_ENABLED && !turnstileToken) {
      setError(t("signupCaptcha"));
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(API.AUTH.SIGNUP, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          name: name.trim(),
          turnstileToken: TURNSTILE_ENABLED ? turnstileToken : null,
          // Sent only when the line was shown: "" is the visitor removing it,
          // which also spends the cookie the link set. Absent, the server
          // falls back to that cookie as it would for a form with no line.
          ...(referral ? { ref: referralRemoved ? "" : referral.code } : {}),
        }),
      });

      if (!res.ok) {
        setError(failureText(t, res.status, "signupRejected"));
        setLoading(false);
        return;
      }

      rememberPostVerifyRedirect(redirectTo);
      onSuccess(email);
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
        <Label htmlFor="name">{t("nameLabel")}</Label>
        <Input
          id="name"
          name="name"
          type="text"
          autoComplete="name"
          placeholder={t("namePlaceholder")}
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          aria-describedby="name-hint"
          className={authFieldClass}
        />
        <p id="name-hint" className="text-xs text-muted-foreground">
          {t("nameHint")}
        </p>
      </div>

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
          aria-describedby="email-hint"
          className={authFieldClass}
        />
        <p id="email-hint" className="text-xs text-muted-foreground">
          {t("emailHint")}
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="password">{t("passwordLabel")}</Label>
        <div className="relative">
          <Input
            id="password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            placeholder={t("reqLength", { count: PASSWORD_MIN_LENGTH })}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={PASSWORD_MIN_LENGTH}
            aria-describedby={password ? "password-strength" : undefined}
            className={cn(authFieldClass, "pr-11")}
          />
          <PasswordToggle
            shown={showPassword}
            onToggle={() => setShowPassword(!showPassword)}
          />
        </div>
        {password && (
          <PasswordStrengthMeter
            id="password-strength"
            password={password}
            level={strength.level}
            hint={weakHint}
            context={passwordContext}
          />
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="confirmPassword">{t("retypeLabel")}</Label>
        <Input
          id="confirmPassword"
          name="confirmPassword"
          type={showPassword ? "text" : "password"}
          autoComplete="new-password"
          placeholder={t("retypePlaceholder")}
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          required
          aria-describedby="confirm-status"
          className={authFieldClass}
        />
        <p
          id="confirm-status"
          aria-live="polite"
          className={cn(
            "text-xs flex items-center gap-1.5 min-h-4",
            confirmMatches ? "text-primary" : "text-muted-foreground",
          )}
        >
          {confirmPassword.length === 0 ? null : confirmMatches ? (
            <>
              <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
              {t("confirmMatch")}
            </>
          ) : (
            <>
              <X className="h-3 w-3 shrink-0" aria-hidden="true" />
              {t("confirmMismatch")}
            </>
          )}
        </p>
      </div>

      {referral &&
        (referralRemoved ? (
          <p
            ref={referralStatusRef}
            tabIndex={-1}
            role="status"
            className="text-sm text-muted-foreground rounded-sm outline-none"
          >
            {t("referralRemoved")}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("referralLine", {
              code: referral.code,
              percent: referral.discountPercent,
            })}{" "}
            <button
              type="button"
              onClick={() => {
                setReferralRemoved(true);
                // The button is gone after this, so focus goes to the
                // sentence that replaced it rather than to the page body.
                requestAnimationFrame(() => referralStatusRef.current?.focus());
              }}
              className={cn(
                "-my-1.5 inline-block py-1.5 font-medium text-primary rounded-sm hover:underline underline-offset-4",
                authFocusRing,
              )}
            >
              {t("referralRemove")}
            </button>
          </p>
        ))}

      {error && <AuthAlert>{error}</AuthAlert>}

      <TurnstileWidget onVerify={setTurnstileToken} />

      <Button
        type="submit"
        size="lg"
        disabled={
          loading ||
          !name.trim() ||
          !email.trim() ||
          !requirementsMet ||
          !confirmMatches ||
          (TURNSTILE_ENABLED && !turnstileToken)
        }
        className={cn(authCtaClass, authFocusRing)}
      >
        {loading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t("signupCreating")}
          </>
        ) : (
          t("signupSubmit")
        )}
      </Button>

      <OAuthButtons
        intent="signup"
        redirectTo={redirectTo}
        withoutReferral={referralRemoved}
        referralCode={referral?.code}
      />

      <p className="text-sm text-muted-foreground">
        {t.rich("haveAccount", {
          link: (chunks) => (
            <Link
              href={withRedirect(ROUTES.LOGIN, redirectTo)}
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
    </form>
  );
}
