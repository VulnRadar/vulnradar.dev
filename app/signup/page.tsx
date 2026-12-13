"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { SignupForm } from "@/components/auth/signup-form";
import { SignupSuccess } from "@/components/auth/signup-success";
import { AuthSplitLayout } from "@/components/auth/auth-split-layout";
import { AuthHeading, AuthSteps } from "@/components/auth/auth-shell";
import { signupErrorCopy } from "@/components/auth/auth-error-copy";
import { safeRedirect } from "@/lib/auth/safe-redirect";
import { SignupFormSkeleton } from "@/components/auth/auth-form-skeleton";

export default function SignupPage() {
  return (
    <Suspense
      fallback={
        <AuthSplitLayout>
          <SignupFormSkeleton />
        </AuthSplitLayout>
      }
    >
      <SignupPageContent />
    </Suspense>
  );
}

// The fallback is prerendered into the static HTML, so it is the first paint
// on a phone and the whole of what a crawler sees for /signup.

function SignupPageContent() {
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
          />
        </>
      ) : (
        <SignupSuccess email={successEmail} redirectTo={redirectTo} />
      )}
    </AuthSplitLayout>
  );
}
