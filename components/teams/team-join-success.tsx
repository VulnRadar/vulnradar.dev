"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { AuthOutcome, authFocusRing } from "@/components/auth/auth-shell";

export function TeamJoinSuccess() {
  const t = useTranslations("teams");
  return (
    <AuthOutcome
      tone="positive"
      title={t("joinedTitle")}
      actions={
        <Button asChild size="lg" className={cn("h-11 w-full", authFocusRing)}>
          <Link href="/teams">{t("goToTeamsNow")}</Link>
        </Button>
      }
    >
      <p>{t("joinedBody")}</p>
      <p className="flex items-center gap-2 text-xs text-muted-foreground/70">
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
        {t("redirecting")}
      </p>
    </AuthOutcome>
  );
}
