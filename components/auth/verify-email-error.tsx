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

/** Why the link did not verify, as far as this page can tell. */
export type VerifyEmailErrorReason =
  "no-token" | "unrecognised" | "address-taken" | "unreachable";

const REASON_KEYS: Record<VerifyEmailErrorReason, string> = {
  "no-token": "verifyErrNoToken",
  unrecognised: "verifyErrUnrecognised",
  "address-taken": "verifyErrTaken",
  unreachable: "verifyErrUnreachable",
};

interface VerifyEmailErrorProps {
  reason: VerifyEmailErrorReason;
}

export function VerifyEmailError({ reason }: VerifyEmailErrorProps) {
  const t = useTranslations("auth");
  return (
    <AuthOutcome
      tone="negative"
      title={t("verifyErrorTitle")}
      actions={
        <>
          <Button asChild size="lg" className={cn(authCtaClass, authFocusRing)}>
            <Link href="/login">{t("verifyErrorAction")}</Link>
          </Button>
          <Button
            asChild
            variant="ghost"
            size="lg"
            className={cn(authCtaClass, authFocusRing)}
          >
            <Link href="/signup">{t("verifyErrorAlt")}</Link>
          </Button>
        </>
      }
      footnote={t("verifyErrorFoot")}
    >
      <p>{t(REASON_KEYS[reason])}</p>
    </AuthOutcome>
  );
}
