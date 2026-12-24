"use client";

import { useTranslations } from "next-intl";
import { LanguageSelect } from "@/components/shared/language-select";
import { InfoHint } from "@/components/shared/info-hint";
import {
  SettingsPanel,
  SettingsSection,
} from "@/components/profile/settings-layout";
import { APP_REPO, ROUTES } from "@/lib/config/client-constants";

/** General's language block, drawn as is by its skeleton too: nothing in it
 *  waits for the account. */
export function LanguageSection() {
  const t = useTranslations("language");
  const tCommon = useTranslations("common");
  return (
    <SettingsSection
      title={t("label")}
      description={t("description")}
      hint={
        <InfoHint label={tCommon("aboutLabel", { topic: t("hintTopic") })}>
          {t("appliesEverywhere")}
        </InfoHint>
      }
      skeletonName="language"
    >
      <SettingsPanel className="px-4 py-4 sm:px-[18px]">
        <div className="max-w-[280px]">
          <LanguageSelect className="shrink-0" />
        </div>
        {/* Translation is a thing readers are better at than we are, and
              the files are in the open repo, so the ask belongs where
              somebody has just noticed the problem. */}
        <p className="mt-3.5 border-t border-border/50 pt-3 text-xs leading-relaxed text-muted-foreground">
          {t.rich("help", {
            repo: (chunks) => (
              <a
                href={`https://github.com/${APP_REPO}/tree/main/lib/i18n/messages`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline underline-offset-2 hover:text-primary/80"
              >
                {chunks}
              </a>
            ),
            code: (chunks) => <code className="font-mono">{chunks}</code>,
            contact: (chunks) => (
              <a
                href={ROUTES.CONTACT}
                className="text-primary underline underline-offset-2 hover:text-primary/80"
              >
                {chunks}
              </a>
            ),
          })}
        </p>
      </SettingsPanel>
    </SettingsSection>
  );
}
