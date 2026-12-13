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

export function VerifyEmailAlready() {
  const t = useTranslations("auth");
  return (
    <AuthOutcome
      tone="positive"
      title={t("verifyAlreadyTitle")}
      actions={
        <Button asChild size="lg" className={cn(authCtaClass, authFocusRing)}>
          <Link href="/login">{t("signIn")}</Link>
        </Button>
      }
      footnote={t("verifyAlreadyFoot")}
    >
      <p>{t("verifyAlreadyBody")}</p>
    </AuthOutcome>
  );
}
