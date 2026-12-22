"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  API,
  EMAIL_VERIFICATION_TOKEN_LIFETIME,
  ROUTES,
} from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import { failureText } from "@/components/auth/auth-api-error";
import {
  AuthAlert,
  AuthOutcome,
  authCtaClass,
  authFocusRing,
} from "@/components/auth/auth-shell";
import { withRedirect } from "@/components/auth/redirect-target";

const VERIFY_HOURS = Math.round(EMAIL_VERIFICATION_TOKEN_LIFETIME / 3600);

interface SignupSuccessProps {
  email: string;
  redirectTo?: string;
}

export function SignupSuccess({ email, redirectTo }: SignupSuccessProps) {
  const t = useTranslations("auth");
  const [resending, setResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resendMessage, setResendMessage] = useState("");
  const [resendOk, setResendOk] = useState(false);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setTimeout(() => setResendCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  async function handleResend() {
    if (resending || resendCooldown > 0) return;
    setResending(true);
    setResendMessage("");
    try {
      const res = await fetch(API.AUTH.RESEND_VERIFICATION, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (res.ok) {
        setResendOk(true);
        setResendMessage(t("signupResent"));
        setResendCooldown(60);
      } else {
        setResendOk(false);
        setResendMessage(failureText(t, res.status, "signupResendFailed"));
      }
    } catch {
      setResendOk(false);
      setResendMessage(t("errOffline"));
    } finally {
      setResending(false);
    }
  }

  return (
    <AuthOutcome
      tone="positive"
      title={t("signupSentTitle")}
      actions={
        <>
          {resendMessage && (
            <AuthAlert tone={resendOk ? "info" : "error"}>
              {resendMessage}
            </AuthAlert>
          )}
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={handleResend}
            disabled={resending || resendCooldown > 0}
            className={cn(authCtaClass, "border-border/60", authFocusRing)}
          >
            {resending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {t("sending")}
              </>
            ) : resendCooldown > 0 ? (
              t("signupResendIn", { seconds: resendCooldown })
            ) : (
              t("signupResend")
            )}
          </Button>
          <Button
            asChild
            variant="ghost"
            size="lg"
            className={cn(authCtaClass, authFocusRing)}
          >
            <Link href={withRedirect(ROUTES.LOGIN, redirectTo)}>
              {t("backToSignIn")}
            </Link>
          </Button>
        </>
      }
      footnote={t("signupSentFoot", { email })}
    >
      {/* Deliberately non-committal about what is in the email, and it must
          stay that way. POST /api/v3/auth/signup returns a byte-identical 200
          whether or not the address already has an account: a registered one
          gets a "someone tried to sign up as you, here is how to sign in"
          notice instead of a verification link, and the disambiguation happens
          in the inbox, which only the address owner can read. This screen used
          to say "we sent a verification link" and "the account is ready",
          which is false for that second case, and any copy here that hints at
          which of the two happened rebuilds in the UI the account-enumeration
          oracle the 409 response was removed to close. */}
      <p>
        {t.rich("signupSentBody", {
          email,
          strong: (chunks) => (
            <span className="font-medium text-foreground wrap-anywhere">
              {chunks}
            </span>
          ),
        })}
      </p>
      <p>{t("verificationExpiry", { hours: VERIFY_HOURS })}</p>
    </AuthOutcome>
  );
}
