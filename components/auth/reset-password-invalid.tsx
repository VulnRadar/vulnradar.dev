"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import {
  AuthOutcome,
  authFocusRing,
  authCtaClass,
} from "@/components/auth/auth-shell";

export function ResetPasswordInvalid() {
  const t = useTranslations("auth");
  return (
    <AuthOutcome
      tone="negative"
      title={t("resetInvalidTitle")}
      actions={
        <>
          <Button asChild size="lg" className={cn(authCtaClass, authFocusRing)}>
            <Link href="/forgot-password">{t("resetInvalidAction")}</Link>
          </Button>
          <Button
            asChild
            variant="ghost"
            size="lg"
            className={cn(authCtaClass, authFocusRing)}
          >
            <Link href="/login">{t("backToSignIn")}</Link>
          </Button>
        </>
      }
      footnote={t("resetInvalidFoot")}
    >
      <p>{t("resetInvalidBody")}</p>
    </AuthOutcome>
  );
}
