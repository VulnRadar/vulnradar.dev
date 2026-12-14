"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { SignupForm } from "@/components/auth/signup-form";
import { SignupSuccess } from "@/components/auth/signup-success";
import { AuthSplitLayout } from "@/components/auth/auth-split-layout";
import { AuthHeading, AuthSteps } from "@/components/auth/auth-shell";
import { signupErrorCopy } from "@/components/auth/auth-error-copy";
import { safeRedirect } from "@/lib/auth/safe-redirect";

export function SignupPageContent({
  referral,
}: {
  /** From lib/referrals/attribution.ts signupReferral, on the server. */
  referral: { code: string; discountPercent: number } | null;
}) {
  const searchParams = useSearchParams();
  const t = useTranslations("auth");
  const [successEmail, setSuccessEmail] = useState<string | null>(null);
  const redirectTo = safeRedirect(searchParams.get("redirect"), "");

  return (
    <AuthSplitLayout>
      <AuthSteps current={successEmail ? 2 : 1} total={2} />
      {!successEmail ? (
        <>
          <AuthHeading
            title={t("signupTitle")}
            description={t("signupDescription")}
          />
          <SignupForm
            onSuccess={(email) => setSuccessEmail(email)}
            initialError={signupErrorCopy(
              searchParams.get("error"),
              searchParams.get("provider"),
              t,
            )}
            redirectTo={redirectTo}
            referral={referral}
          />
        </>
      ) : (
        <SignupSuccess email={successEmail} redirectTo={redirectTo} />
      )}
    </AuthSplitLayout>
  );
}
