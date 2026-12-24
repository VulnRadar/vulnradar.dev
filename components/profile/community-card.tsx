"use client";

import { useTranslations } from "next-intl";
import { ExternalLink } from "lucide-react";
import { SiDiscord } from "react-icons/si";
import { Card, CardContent } from "@/components/ui/card";
import { DISCORD_INVITE_URL } from "@/lib/config/client-constants";

export const DiscordIcon = () => (
  <SiDiscord className="h-5 w-5 text-white" aria-hidden="true" />
);

/** Social's community link. Static, so the skeleton draws it as it is. */
export function CommunityCard() {
  const t = useTranslations("profile.social");
  return (
    <section data-skeleton-section="community">
      <Card className="border-border/60 bg-card/50">
        <CardContent className="p-0">
          <a
            href={DISCORD_INVITE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-4 p-5 hover:bg-muted/30 transition-colors"
          >
            <div className="flex items-center justify-center h-11 w-11 rounded-xl bg-[#5865F2] shrink-0">
              <DiscordIcon />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-medium text-foreground text-sm">
                {t("communityTitle")}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {t("communityBlurb")}
              </p>
            </div>
            <ExternalLink
              className="h-4 w-4 text-muted-foreground shrink-0"
              aria-hidden="true"
            />
          </a>
        </CardContent>
      </Card>
    </section>
  );
}
