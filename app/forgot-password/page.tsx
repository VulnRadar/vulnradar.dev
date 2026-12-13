"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ForgotPasswordForm, ForgotPasswordSuccess } from "@/components/auth";
import { AuthSplitLayout } from "@/components/auth/auth-split-layout";
import { AuthHeading, AuthSteps } from "@/components/auth/auth-shell";

export default function ForgotPasswordPage() {
  const t = useTranslations("auth");
  const [sentTo, setSentTo] = useState<string | null>(null);

  return (
    <AuthSplitLayout>
      <AuthSteps current={sentTo ? 2 : 1} total={2} />
      {sentTo ? (
        <ForgotPasswordSuccess email={sentTo} />
      ) : (
        <>
          <AuthHeading
            title={t("forgotTitle")}
            description={t("forgotDescription")}
          />
          <ForgotPasswordForm onSuccess={(email) => setSentTo(email)} />
        </>
      )}
    </AuthSplitLayout>
  );
}
