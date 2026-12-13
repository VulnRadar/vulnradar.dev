"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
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
  const [successEmail, setSuccessEmail] = useState<string | null>(null);
  const redirectTo = safeRedirect(searchParams.get("redirect"), "");

  return (
    <AuthSplitLayout>
      <AuthSteps current={successEmail ? 2 : 1} total={2} />
      {!successEmail ? (
        <>
          <AuthHeading
            title="Create your account"
            description="Free, no card. You get a verification email, then the scanner, the API, and your history."
          />
          <SignupForm
            onSuccess={(email) => setSuccessEmail(email)}
            initialError={signupErrorCopy(
              searchParams.get("error"),
              searchParams.get("provider"),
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
