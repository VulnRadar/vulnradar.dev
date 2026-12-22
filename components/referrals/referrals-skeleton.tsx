import { useTranslations } from "next-intl";
import {
  SkeletonRegion,
  SkeletonGhost,
  SkeletonText,
} from "@/components/shared/skeleton";
import { Button } from "@/components/ui/button";
import { useAccountShape } from "@/components/profile/account-shape";
import {
  SettingRow,
  SettingsPanel,
  SettingsSection,
} from "@/components/profile/settings-layout";

/** The section as a member who has not joined gets it: how it works, and the
 *  Join button. */
export function ReferralsSkeleton() {
  const t = useTranslations("referrals");
  const program = useAccountShape()?.referral;
  return (
    <SkeletonRegion label={t("loading")}>
      <SettingsSection title={t("title")} description={t("intro")}>
        <SettingsPanel>
          <SettingRow
            title={t("join.rowTitle")}
            description={
              <div className="flex flex-col gap-1.5 text-sm text-muted-foreground">
                <p>{t("howItWorks.share")}</p>
                {program ? (
                  <p>{t("howItWorks.amounts", { ...program })}</p>
                ) : (
                  <p>
                    <SkeletonText width="90%" />
                  </p>
                )}
              </div>
            }
          >
            {/* The real button, hidden: its width decides whether it sits
                beside the text or under it. */}
            <SkeletonGhost>
              <Button className="max-sm:h-11">{t("join.button")}</Button>
            </SkeletonGhost>
          </SettingRow>
        </SettingsPanel>
      </SettingsSection>
    </SkeletonRegion>
  );
}
