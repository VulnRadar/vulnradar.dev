"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  API,
  EMAIL_VERIFICATION_TOKEN_LIFETIME,
} from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import { failureText } from "@/components/auth/auth-api-error";
import {
  AuthAlert,
  AuthOutcome,
  AuthOutcomeHeader,
  authFieldClass,
  authCtaClass,
  authFocusRing,
} from "@/components/auth/auth-shell";

const VERIFY_HOURS = Math.round(EMAIL_VERIFICATION_TOKEN_LIFETIME / 3600);

export function VerifyEmailExpired() {
  const t = useTranslations("auth");
  const [resendEmail, setResendEmail] = useState("");
  const [resending, setResending] = useState(false);
  const [resendSuccess, setResendSuccess] = useState(false);
  const [error, setError] = useState("");

  async function handleResend(e: React.FormEvent) {
    e.preventDefault();
    if (!resendEmail) return;
    setResending(true);
    setResendSuccess(false);
    setError("");

    try {
      const res = await fetch(API.AUTH.RESEND_VERIFICATION, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: resendEmail }),
      });

      if (res.ok) {
        setResendSuccess(true);
      } else {
        setError(failureText(t, res.status, "verifyExpiredFail"));
      }
    } catch {
      setError(t("errOffline"));
    } finally {
      setResending(false);
    }
  }

  if (resendSuccess) {
    return (
      <AuthOutcome
        tone="positive"
        title={t("verifyResentTitle")}
        actions={
          <Button
            asChild
            variant="outline"
            size="lg"
            className={cn(authCtaClass, "border-border/60", authFocusRing)}
          >
            <Link href="/login">{t("backToSignIn")}</Link>
          </Button>
        }
        footnote={t("verifyResentFoot")}
      >
        <p>
          {t.rich("verifyResentBody", {
            email: resendEmail,
            hours: VERIFY_HOURS,
            strong: (chunks) => (
              <span className="font-medium text-foreground wrap-anywhere">
                {chunks}
              </span>
            ),
          })}
        </p>
      </AuthOutcome>
    );
  }

  return (
    <div>
      {/* Was a hand-rolled copy of the outcome keyline with an off-tier
          `text-2xl` h1. Reuses the shell's header now, with no heading ref so
          focus stays on the autofocused email field below. */}
      <AuthOutcomeHeader
        tone="negative"
        title={t("verifyExpiredTitle")}
        className="mb-7"
      >
        <p>{t("verifyExpiredBody")}</p>
      </AuthOutcomeHeader>

      <form onSubmit={handleResend} className="flex flex-col gap-4" noValidate>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="resend-email">{t("verifyExpiredLabel")}</Label>
          <Input
            id="resend-email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            value={resendEmail}
            onChange={(e) => setResendEmail(e.target.value)}
            placeholder="name@example.com"
            required
            autoFocus
            className={authFieldClass}
          />
        </div>

        {error && <AuthAlert>{error}</AuthAlert>}

        <Button
          type="submit"
          size="lg"
          disabled={resending || !resendEmail}
          className={cn(authCtaClass, authFocusRing)}
        >
          {resending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              {t("sending")}
            </>
          ) : (
            t("verifyExpiredSubmit")
          )}
        </Button>

        <Button
          asChild
          variant="ghost"
          size="lg"
          className={cn(authCtaClass, authFocusRing)}
        >
          <Link href="/login">{t("backToSignIn")}</Link>
        </Button>
      </form>
    </div>
  );
}
