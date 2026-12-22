import { useTranslations } from "next-intl";
import { Pencil, RotateCcw } from "lucide-react";
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonGhost,
  SkeletonText,
} from "@/components/shared/skeleton";
import { useAccountShape } from "@/components/profile/account-shape";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { APP_NAME } from "@/lib/config/client-constants";

/**
 * Mirrors ProfileAiSettingsTab: the on/off card, the two provider choices with
 * their real words, then the card under them (the built-in line, or the saved
 * provider's summary).
 */
export function AiSettingsTabSkeleton() {
  const t = useTranslations("profile.ai");
  const tl = useTranslations("profile.loading");
  const shape = useAccountShape();
  const ownAi = shape?.ownAi ?? false;
  return (
    <SkeletonRegion label={tl("ai")}>
      <div className="flex flex-col gap-8">
        <section data-skeleton-section="toggle">
          <Card className="border-border/50 bg-card/50">
            <CardContent className="flex items-center justify-between gap-4 py-5">
              <div className="flex min-w-0 items-center gap-3">
                <SkeletonBlock width={32} height={32} className="rounded-lg" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground">
                    {t("featuresTitle")}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {t(shape?.aiDisabled ? "featuresOff" : "featuresOn")}
                  </p>
                </div>
              </div>
              <SkeletonBlock width={44} height={24} className="rounded-full" />
            </CardContent>
          </Card>
        </section>

        <section data-skeleton-section="provider">
          <div className="mb-4">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              {t("providerTitle")}
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {t("providerDescription")}
            </p>
          </div>
          <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[
              [
                t("builtInName", { app: APP_NAME }),
                t("builtInBlurb", { app: APP_NAME }),
              ],
              [t("ownName"), t("ownBlurb")],
            ].map(([name, blurb]) => (
              <div key={name} className="rounded-xl border border-border p-4">
                <p className="text-sm font-semibold text-foreground">{name}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {blurb}
                </p>
              </div>
            ))}
          </div>
          <Card className="border-border/50 bg-card/50">
            {ownAi ? (
              <CardContent className="flex flex-col gap-4 pb-5 pt-5">
                <div className="flex items-start justify-between gap-3">
                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                    {(["provider", "model", "apiKey"] as const).map((k) => (
                      <div key={k} className="contents">
                        <dt className="text-muted-foreground">{t(k)}</dt>
                        <dd>
                          <SkeletonText width={88} />
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <SkeletonGhost className="shrink-0">
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-2 max-sm:h-11"
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                      {t("editProvider")}
                    </Button>
                  </SkeletonGhost>
                </div>
                <div>
                  <SkeletonGhost>
                    <Button variant="ghost" size="sm" className="h-7 gap-1.5">
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      {t("resetTo", { app: APP_NAME })}
                    </Button>
                  </SkeletonGhost>
                </div>
              </CardContent>
            ) : (
              <CardContent className="pb-5 pt-5">
                <p className="text-sm text-muted-foreground">
                  {t("builtInActive", { app: APP_NAME })}
                </p>
              </CardContent>
            )}
          </Card>
        </section>
      </div>
    </SkeletonRegion>
  );
}
