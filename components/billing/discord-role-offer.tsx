"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  refreshAuthCache,
  useAuth,
} from "@/components/providers/auth-provider";
import { API, ROUTES } from "@/lib/config/client-constants";

/** Kept with the account's other seen-once hints. */
export const DISCORD_ROLE_OFFER = "discord-roles";

/**
 * Asked under the receipt after a purchase or a donation: show the badge as a
 * role in the Discord server? Nothing until the server says there is a role to
 * give and this account is not syncing yet, so the receipt never waits for it.
 */
export function DiscordRoleOffer() {
  const t = useTranslations("billing.discordRoles");
  const { me } = useAuth();
  const [offered, setOffered] = useState(false);
  const [closed, setClosed] = useState(false);

  const ask =
    !!me?.userId && !me.uiState?.tourHints?.[DISCORD_ROLE_OFFER] && !closed;

  useEffect(() => {
    if (!ask) return;
    let cancelled = false;
    fetch(API.ACCOUNT_DISCORD)
      .then((res) => (res.ok ? res.json() : null))
      .then((d) => {
        if (!cancelled) setOffered(!!d?.roleSync && !d.roleSync.on);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [ask]);

  if (!ask || !offered) return null;

  async function never() {
    setClosed(true);
    // A failed save only means the question comes back after the next purchase.
    await fetch(API.ACCOUNT_UI_STATE, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tourHint: DISCORD_ROLE_OFFER }),
    }).catch(() => {});
    refreshAuthCache();
  }

  return (
    <div className="mt-8 border-t border-border/50 pt-5 text-sm text-muted-foreground">
      <p>{t("question")}</p>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
        <Button variant="outline" size="sm" className="h-11 sm:h-8" asChild>
          <Link href={`${ROUTES.PROFILE}?tab=social`}>{t("setUp")}</Link>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-11 sm:h-8"
          onClick={never}
        >
          {t("never")}
        </Button>
      </div>
    </div>
  );
}
