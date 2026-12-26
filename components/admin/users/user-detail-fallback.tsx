import { useTranslations } from "next-intl";
import { ArrowLeft, Ban } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  SkeletonRegion,
  SkeletonGhost,
  SkeletonText,
} from "@/components/shared/skeleton";
import { AccountStatsBones } from "./account-stats-bones";
import { UserAvatar } from "@/components/admin/shared";

/** An account opening, before and while the panel's own code loads: the card's
 *  own header over the strip and security row. A screen tall, as the panel's
 *  wrapper is, so the footer is not in view to be pushed out. */
export function UserDetailFallback() {
  const t = useTranslations("adminPeople");
  return (
    <SkeletonRegion
      label={t("users.card.loadingAccount")}
      className="min-h-dvh"
    >
      <Card className="overflow-hidden">
        <CardContent className="p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
            <div className="flex min-w-0 items-start gap-3 sm:contents">
              <Button
                variant="outline"
                size="icon"
                className="-ml-1 -mt-0.5 h-11 w-11 shrink-0 border-border/60 bg-muted/40 sm:h-8 sm:w-8"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </Button>
              <UserAvatar name="" email="" avatarUrl={null} />
              <div className="min-w-0 flex-1">
                <h2 className="text-lg font-semibold tracking-tight text-foreground">
                  <SkeletonText width={140} />
                </h2>
                <p className="mt-0.5 font-mono text-sm">
                  <SkeletonText width={190} />
                </p>
              </div>
            </div>
            {/* Drawn for everyone: only a role that cannot disable accounts
                lacks it, and the skeleton does not know the role. */}
            <div className="flex shrink-0 flex-row items-center justify-between gap-3 sm:flex-col sm:items-end sm:gap-1.5">
              <SkeletonGhost>
                <Button variant="outline" size="sm" className="h-8 gap-1.5">
                  <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="text-xs">
                    {t("users.card.disableAccount")}
                  </span>
                </Button>
              </SkeletonGhost>
              <span className="text-[11px] text-muted-foreground">
                {t("users.card.dangerZone")}
              </span>
            </div>
          </div>
          <AccountStatsBones />
        </CardContent>
      </Card>
    </SkeletonRegion>
  );
}
