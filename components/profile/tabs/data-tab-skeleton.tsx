import { useTranslations } from "next-intl";
import { Download } from "lucide-react";
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonGhost,
} from "@/components/shared/skeleton";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import type { BlockingTeam } from "@/lib/auth/team-ownership-guard";
import { useAccountShape } from "@/components/profile/account-shape";
import {
  SettingRow,
  SettingsPanel,
  SettingsSection,
} from "@/components/profile/settings-layout";
import { Button } from "@/components/ui/button";

/** "Kettle Labs, which has 3 other members" or "2 teams with other members". */
export function blockedLine(
  teams: BlockingTeam[],
  t: (key: string, values?: Record<string, string | number>) => string,
): string {
  if (teams.length === 1) {
    const [team] = teams;
    return t("blockedOne", {
      team: team.name,
      count: Number(team.memberCount) - 1,
    });
  }
  return t("blockedMany", { count: teams.length });
}

/** The two sections as a new account gets them: a first export, and delete. */
export function ProfileDataTabSkeleton() {
  const t = useTranslations("profile.data");
  const shape = useAccountShape();
  const hasPassword = shape?.hasPassword ?? true;
  const { featureTeams } = useClientConfig();
  const teams = featureTeams ? (shape?.blockingTeams ?? []) : [];
  return (
    <SkeletonRegion label={t("loading")}>
      <div className="flex flex-col gap-8">
        <SettingsSection
          title={t("exportTitle")}
          description={t("exportDescription")}
          hint={<SkeletonBlock width={24} height={24} />}
          skeletonName="export"
        >
          <SettingsPanel>
            <SettingRow
              title={t("firstExportTitle")}
              description={t("firstExportDescription")}
            >
              <SkeletonGhost>
                <Button className="gap-2 max-sm:h-11">
                  <Download className="h-4 w-4" aria-hidden="true" />
                  {t("downloadNow")}
                </Button>
              </SkeletonGhost>
            </SettingRow>
          </SettingsPanel>
        </SettingsSection>
        <SettingsSection
          title={t("deleteTitle")}
          description={t("deleteSectionDescription")}
          skeletonName="delete"
        >
          <SettingsPanel danger>
            <SettingRow
              title={t("deleteRowTitle")}
              description={
                <>
                  {t(
                    hasPassword
                      ? "deleteRowDescriptionPassword"
                      : "deleteRowDescriptionCode",
                  )}
                  {teams.length > 0 && (
                    <span className="mt-1.5 block text-[hsl(var(--warning))]">
                      {blockedLine(teams, t)}
                    </span>
                  )}
                </>
              }
            >
              <SkeletonGhost>
                <Button variant="outline" className="max-sm:h-11">
                  {t("deleteButton")}
                </Button>
              </SkeletonGhost>
            </SettingRow>
          </SettingsPanel>
        </SettingsSection>
      </div>
    </SkeletonRegion>
  );
}
