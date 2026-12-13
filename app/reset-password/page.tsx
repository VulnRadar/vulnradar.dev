"use client";

import { useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  ResetPasswordForm,
  ResetPasswordSuccess,
  ResetPasswordInvalid,
} from "@/components/auth";
import { AuthSplitLayout } from "@/components/auth/auth-split-layout";
import { AuthHeading, AuthSteps } from "@/components/auth/auth-shell";
import { ResetFormSkeleton } from "@/components/auth/auth-form-skeleton";

function ResetContent() {
  const searchParams = useSearchParams();
  const t = useTranslations("auth");
  const token = searchParams.get("token");
  const [success, setSuccess] = useState(false);

  if (!token) return <ResetPasswordInvalid />;

  return (
    <>
      <AuthSteps current={success ? 2 : 1} total={2} />
      {success ? (
        <ResetPasswordSuccess />
      ) : (
        <>
          <AuthHeading
            title={t("resetTitle")}
            description={t("resetDescription")}
          />
          <ResetPasswordForm token={token} onSuccess={() => setSuccess(true)} />
        </>
      )}
    </>
  );
}

export default function ResetPasswordPage() {
  return (
    <AuthSplitLayout>
      {/* fallback={null} was prerendered into the static HTML, and the pitch
          column beside it is hidden below lg, so first paint on a phone was
          wordmark, empty band, footer. Give the band something with the shape
          of the form that replaces it. */}
      <Suspense fallback={<ResetFormSkeleton />}>
        <ResetContent />
      </Suspense>
    </AuthSplitLayout>
  );
}
