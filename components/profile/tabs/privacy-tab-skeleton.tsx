import { useTranslations } from "next-intl";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { useAccountShape } from "@/components/profile/account-shape";
import {
  SettingRow,
  SettingsPanel,
  SettingsSection,
} from "@/components/profile/settings-layout";
import { HOST_PAGE } from "@/components/profile/host-page";

/** The intro and the one-row defaults panel, in their real words. */
export function ProfilePrivacyTabSkeleton() {
  const t = useTranslations("profile.privacy");
  const shape = useAccountShape();
  const isPrivate = shape?.scansPrivate ?? false;
  return (
    <SkeletonRegion label={t("loading")}>
      <div className="flex flex-col gap-8">
        <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
          {t.rich("intro", {
            link: (chunks) => <span className="font-medium">{chunks}</span>,
          })}
        </p>
        <SettingsSection
          title={t("defaultsTitle")}
          description={t("defaultsDescription")}
          skeletonName="defaults"
        >
          <SettingsPanel>
            <SettingRow
              title={
                <span className="flex items-center gap-1.5">
                  {t("scansTitle")}
                  <SkeletonBlock width={24} height={24} />
                </span>
              }
              description={t(isPrivate ? "scansPrivateNow" : "scansPublicNow", {
                path: HOST_PAGE,
              })}
            >
              <SkeletonBlock width={44} height={24} className="rounded-full" />
            </SettingRow>
          </SettingsPanel>
        </SettingsSection>
      </div>
    </SkeletonRegion>
  );
}
