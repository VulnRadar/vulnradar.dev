"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { AuthOutcome, authFocusRing } from "@/components/auth/auth-shell";

export function TeamJoinInvalid() {
  const t = useTranslations("teams");
  return (
    <AuthOutcome
      tone="negative"
      title={t("invalidTitle")}
      actions={
        <Button asChild size="lg" className={cn("h-11 w-full", authFocusRing)}>
          <Link href="/teams">{t("goToTeams")}</Link>
        </Button>
      }
      footnote={t("invalidFootnote")}
    >
      <p>{t("invalidBody")}</p>
    </AuthOutcome>
  );
}
