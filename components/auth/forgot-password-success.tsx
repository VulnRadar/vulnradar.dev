"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { PASSWORD_RESET_TOKEN_LIFETIME } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import {
  AuthOutcome,
  authFocusRing,
  authCtaClass,
} from "@/components/auth/auth-shell";

const RESET_MINUTES = Math.round(PASSWORD_RESET_TOKEN_LIFETIME / 60);

export function ForgotPasswordSuccess({ email }: { email?: string }) {
  const t = useTranslations("auth");
  return (
    <AuthOutcome
      tone="positive"
      title={t("forgotSentTitle")}
      actions={
        <>
          <Button
            asChild
            variant="outline"
            size="lg"
            className={cn(authCtaClass, "border-border/60", authFocusRing)}
          >
            <Link href="/login">{t("backToSignIn")}</Link>
          </Button>
          <Button
            asChild
            variant="ghost"
            size="lg"
            className={cn(authCtaClass, authFocusRing)}
          >
            <Link href="/forgot-password">{t("tryDifferentEmail")}</Link>
          </Button>
        </>
      }
      footnote={t("forgotSentFoot")}
    >
      <p>
        {email
          ? t.rich("forgotSentBodyEmail", {
              email,
              strong: (chunks) => (
                <span className="font-medium text-foreground wrap-anywhere">
                  {chunks}
                </span>
              ),
            })
          : t("forgotSentBodyNoEmail")}
      </p>
      <p>
        {RESET_MINUTES >= 60
          ? t("forgotSentExpiryHours", {
              count: Math.round(RESET_MINUTES / 60),
            })
          : t("forgotSentExpiryMinutes", { count: RESET_MINUTES })}
      </p>
    </AuthOutcome>
  );
}
