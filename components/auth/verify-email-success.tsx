"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import {
  AuthOutcome,
  authFocusRing,
  authCtaClass,
} from "@/components/auth/auth-shell";
import { readPostVerifyRedirect } from "@/components/auth/redirect-target";
import { ROUTES } from "@/lib/config/client-constants";

interface VerifyEmailSuccessProps {
  /** Set when the link confirmed a changed address: it is the new one. */
  changedTo?: string;
}

export function VerifyEmailSuccess({ changedTo }: VerifyEmailSuccessProps) {
  const t = useTranslations("auth");
  // Lazy so the cookie is read once. This screen only mounts after the client
  // has finished verifying, so there is no server render to disagree with.
  const [target] = useState(() => readPostVerifyRedirect(ROUTES.DASHBOARD));
  return (
    <AuthOutcome
      tone="positive"
      title={t("verifySuccessTitle")}
      actions={
        <Button asChild size="lg" className={cn(authCtaClass, authFocusRing)}>
          <Link href={target}>
            {target === ROUTES.DASHBOARD
              ? t("verifyDashboard")
              : t("verifyContinue")}
          </Link>
        </Button>
      }
      footnote={t("verifyRedirecting")}
    >
      <p>
        {changedTo
          ? t("verifyChangedBody", { email: changedTo })
          : t("verifySuccessBody")}
      </p>
    </AuthOutcome>
  );
}
