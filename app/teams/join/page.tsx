"use client";

import { useState, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { AuthLayout } from "@/components/auth/auth-layout";
import {
  AuthHeading,
  AuthOutcome,
  authFocusRing,
} from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/providers/auth-provider";
import { TeamJoinForm } from "@/components/teams/team-join-form";
// Shared with app/teams/join/loading.tsx so the route fallback and the page's
// own waiting state are the same element rather than two copies of it.
import { TeamJoinLoading } from "@/components/teams/team-join-loading";
import { TeamJoinSuccess } from "@/components/teams/team-join-success";
import { TeamJoinInvalid } from "@/components/teams/team-join-invalid";
import { APP_NAME } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";

function JoinContent() {
  const t = useTranslations("teams");
  const searchParams = useSearchParams();
  const token = searchParams.get("token");
  const { me, isLoading } = useAuth();
  const [success, setSuccess] = useState(false);

  if (!token) return <TeamJoinInvalid />;
  if (success) return <TeamJoinSuccess />;

  if (isLoading) return <TeamJoinLoading label={t("joinChecking")} />;

  // Accepting an invite needs a session. Sending an anonymous visitor into
  // the accept button just produced a 401 they could do nothing about.
  if (!me?.userId) {
    const back = `/teams/join?token=${encodeURIComponent(token)}`;
    return (
      <AuthOutcome
        tone="positive"
        title={t("joinSignInTitle")}
        actions={
          <>
            <Button
              asChild
              size="lg"
              className={cn("h-11 w-full", authFocusRing)}
            >
              <Link href={`/login?redirect=${encodeURIComponent(back)}`}>
                {t("joinSignIn")}
              </Link>
            </Button>
            <Button
              asChild
              variant="outline"
              size="lg"
              className={cn("h-11 w-full border-border/60", authFocusRing)}
            >
              <Link href={`/signup?redirect=${encodeURIComponent(back)}`}>
                {t("joinCreateAccount")}
              </Link>
            </Button>
          </>
        }
        footnote={t("joinFootnote")}
      >
        <p>{t("joinSignInBody")}</p>
      </AuthOutcome>
    );
  }

  return (
    <>
      <AuthHeading
        title={t("joinInviteTitle")}
        description={t("joinInviteDescription", { app: APP_NAME })}
      />
      <TeamJoinForm token={token} onSuccess={() => setSuccess(true)} />
    </>
  );
}

export default function JoinTeamPage() {
  return (
    <AuthLayout>
      <Suspense fallback={<TeamJoinLoading />}>
        <JoinContent />
      </Suspense>
    </AuthLayout>
  );
}
