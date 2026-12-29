"use client";

import type { ComponentType, ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useFormatters } from "@/lib/i18n/hooks";
import { Lock, LogOut, Mail, Pencil, RefreshCw, Upload } from "lucide-react";
import {
  SkeletonBlock,
  SkeletonGhost,
  SkeletonText,
} from "@/components/shared/skeleton";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Callout } from "@/components/shared/callout";
import { InlineAlert } from "@/components/shared/inline-alert";
import { useAuth } from "@/components/providers/auth-provider";
import { usePlanLimits } from "@/lib/hooks/use-plan-limits";
import { PlanChangeNotice } from "@/components/billing/plan-change-notice";
import { ProfileTours } from "@/components/shared/tour/profile-tours";
import { GettingStartedSwitch } from "@/components/dashboard/getting-started";
import { useAccountShape } from "@/components/profile/account-shape";
import {
  CommunityCard,
  DiscordIcon,
  DiscordRoleRow,
} from "@/components/profile/community-card";
import { LanguageSection } from "@/components/profile/language-section";
import { getFreePlan, getPaidPlans, getPlanById } from "@/lib/billing/catalog";
import { MAX_AVATAR_UPLOAD_BYTES } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import {
  SettingRow,
  SettingsPanel,
  SettingsSection,
} from "@/components/profile/settings-layout";
import { NOTIFICATION_GROUPS } from "@/components/profile/notification-groups";
import { AiSettingsTabSkeleton } from "@/components/profile/tabs/ai-settings-tab-skeleton";
import { ProfileDataTabSkeleton } from "@/components/profile/tabs/data-tab-skeleton";
import { DeveloperTabSkeleton } from "@/components/profile/tabs/developer/developer-tab-skeleton";
import { ProfilePrivacyTabSkeleton } from "@/components/profile/tabs/privacy-tab-skeleton";
import { ReferralsSkeleton } from "@/components/referrals/referrals-skeleton";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import {
  ALWAYS_ON_COLUMNS,
  isSecurityColumn,
} from "@/lib/notifications/columns";
import type { ProfileTab } from "./types";

/**
 * One picture per section of /profile, each in that section's own shape. The
 * headings are the section's real words (nothing about them waits for data);
 * bars stand in only for what does. PROFILE_TAB_SKELETONS is typed against
 * ProfileTab, so a new section cannot be added without one.
 */

/** A real button that cannot be pressed yet, at its real size. */
const carriesDigest = (groupId: string) => groupId === "scans";

function ButtonBone({
  children,
  className,
  size = "sm",
}: {
  children: ReactNode;
  className?: string;
  size?: "sm" | "default";
}) {
  return (
    <SkeletonGhost>
      <Button type="button" variant="outline" size={size} className={className}>
        {children}
      </Button>
    </SkeletonGhost>
  );
}

const HINT_BONE = <SkeletonBlock width={24} height={24} />;
/** The row buttons' size on the settings sections. */
const ROW_BUTTON = "h-8 gap-1.5 max-sm:h-11";

function GeneralSkeleton() {
  const t = useTranslations("profile.general");
  const maxMb = Math.floor(MAX_AVATAR_UPLOAD_BYTES / (1024 * 1024));
  return (
    <div className="flex flex-col gap-8">
      <SettingsSection
        title={t("personalTitle")}
        description={t("personalDescription")}
        skeletonName="personal"
      >
        <SettingsPanel>
          <div className="flex items-start gap-4 px-4 py-4 sm:px-[18px]">
            <SkeletonBlock width={56} height={56} className="rounded-full" />
            <div className="min-w-0 flex-1">
              <Label className="text-sm font-semibold text-foreground">
                {t("pictureLabel")}
              </Label>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                {t("pictureHint", { max: maxMb })}
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <ButtonBone className="gap-1.5 max-sm:h-11">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("upload")}
                </ButtonBone>
              </div>
            </div>
          </div>
          <SettingRow
            title={
              <span className="text-[13px] font-normal text-muted-foreground">
                {t("displayName")}
              </span>
            }
            description={
              <span className="block text-sm">
                <SkeletonText width={140} />
              </span>
            }
          />
          <SettingRow
            title={
              <span className="text-[13px] font-normal text-muted-foreground">
                {t("emailAddress")}
              </span>
            }
            description={
              <span className="block font-mono text-[13.5px] font-semibold">
                <SkeletonText width={200} />
              </span>
            }
          >
            <ButtonBone className="gap-1.5 max-sm:h-11">
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              {t("editNameEmail")}
            </ButtonBone>
          </SettingRow>
        </SettingsPanel>
      </SettingsSection>
      <LanguageSection />
      <SettingsSection
        title={t("toursTitle")}
        description={t("toursDescription")}
        hint={HINT_BONE}
        skeletonName="tours"
      >
        <ProfileTours />
      </SettingsSection>
      <SettingsSection title={t("checklistTitle")} skeletonName="checklist">
        <GettingStartedSwitch />
      </SettingsSection>
    </div>
  );
}

function SecuritySkeleton() {
  const t = useTranslations("profile.security");
  const shape = useAccountShape();
  const hasPassword = shape?.hasPassword ?? true;
  const app = shape?.twoFactor === "app";
  const fmt = useFormatters();
  const email = shape?.twoFactor === "email";
  const on = app || email;
  const codes = shape?.backupCodes ?? 0;
  const config = useClientConfig();
  const emailConfigured = shape?.emailConfigured ?? config.emailConfigured;
  const { me } = useAuth();
  const method = app ? "App" : email ? "Email" : "Only";
  const danger = cn(ROW_BUTTON, "border-destructive/40");
  return (
    <div className="flex flex-col gap-8">
      <p className="text-sm leading-relaxed text-muted-foreground">
        {t(`summary${hasPassword ? "" : "No"}Password${method}`)}
      </p>
      <SettingsSection
        title={t("passwordTitle")}
        description={t(
          hasPassword ? "passwordDescriptionSet" : "passwordDescriptionUnset",
        )}
        skeletonName="password"
      >
        <SettingsPanel>
          <SettingRow
            title={t(hasPassword ? "rowSet" : "rowUnset")}
            description={t(
              hasPassword ? "rowDescriptionSet" : "rowDescriptionUnset",
            )}
          >
            <ButtonBone className={ROW_BUTTON}>
              {t(hasPassword ? "changePasswordButton" : "setPasswordButton")}
            </ButtonBone>
          </SettingRow>
        </SettingsPanel>
      </SettingsSection>
      <SettingsSection
        title={t("twoFactorTitle")}
        description={t(on ? "twoFactorOn" : "twoFactorOff")}
        hint={HINT_BONE}
        skeletonName="two-factor"
      >
        {!on && <Callout title={t("nudgeTitle")}>{t("nudgeBody")}</Callout>}
        {app && codes <= 2 && (
          <InlineAlert
            tone="warning"
            live="off"
            title={t("lowCodesTitle", { count: codes })}
          >
            {t(codes === 0 ? "lowCodesNone" : "lowCodesSome")}
          </InlineAlert>
        )}
        <SettingsPanel>
          <SettingRow
            title={
              <span className="flex flex-wrap items-center gap-2">
                <Lock
                  className="h-4 w-4 text-muted-foreground"
                  aria-hidden="true"
                />
                {t("authenticatorApp")}
                {app && <ActiveBone label={t("active")} />}
              </span>
            }
            description={
              app
                ? t("codesRemaining", { remaining: codes, total: 8 })
                : t("authenticatorBlurb")
            }
          >
            {app ? (
              <>
                <ButtonBone className={ROW_BUTTON}>
                  {t("generateNewCodes")}
                </ButtonBone>
                <ButtonBone className={danger}>{t("turnOff")}</ButtonBone>
              </>
            ) : (
              <ButtonBone className={ROW_BUTTON}>
                {t(email ? "turnOffEmailFirst" : "setUpAuthenticator")}
              </ButtonBone>
            )}
          </SettingRow>
          {(emailConfigured || email) && (
            <SettingRow
              title={
                <span className="flex flex-wrap items-center gap-2">
                  <Mail
                    className="h-4 w-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                  {t("emailCodes")}
                  {email && <ActiveBone label={t("active")} />}
                </span>
              }
              description={t("emailCodesBlurb", {
                email: me?.email ?? t("yourInbox"),
              })}
            >
              <ButtonBone className={email ? danger : ROW_BUTTON}>
                {t(
                  email
                    ? "turnOff"
                    : app
                      ? "turnOffAppFirst"
                      : "turnOnEmailCodes",
                )}
              </ButtonBone>
            </SettingRow>
          )}
        </SettingsPanel>
      </SettingsSection>
      <SettingsSection
        title={t("sessionsTitle")}
        description={t("sessionsDescription")}
        actions={
          <ButtonBone className="h-9 gap-1.5 max-sm:h-11">
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            {t("signOutEverywhere")}
          </ButtonBone>
        }
        skeletonName="sessions"
      >
        <SettingsPanel>
          {/* This session, then one other with its Sign out button. */}
          {[false, true].map((other) => (
            <div
              key={String(other)}
              className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-[18px]"
            >
              <SkeletonBlock width={16} height={16} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">
                  <SkeletonText width={140} />
                </p>
                {/* The real sentence, hidden, so it wraps where the row's does
                    (the address and date decide that, not the device name). */}
                <p className="mt-0.5 text-[13px]">
                  <SkeletonText>
                    {t("signedInFrom", {
                      ip: "198.51.100.25",
                      date: fmt.dateTime("2000-12-28T12:00:00Z") ?? "",
                    })}
                  </SkeletonText>
                </p>
              </div>
              {other && (
                <ButtonBone className={ROW_BUTTON}>{t("signOut")}</ButtonBone>
              )}
            </div>
          ))}
        </SettingsPanel>
      </SettingsSection>
    </div>
  );
}

function ActiveBone({ label }: { label: string }) {
  return (
    <span className="rounded-md border px-1.5 py-0.5 text-xs font-medium">
      {label}
    </span>
  );
}

/** The sign-in providers an instance has configured vary; Discord and the
 *  community link are drawn by every one. */
function SocialSkeleton() {
  const t = useTranslations("profile.social");
  const shape = useAccountShape();
  const connected = shape?.discordConnected ?? false;
  return (
    <div className="flex flex-col gap-8">
      <section data-skeleton-section="discord">
        <Card className="overflow-hidden border-border/50 bg-card/50">
          <div className="border-b border-border/60 px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <SkeletonBlock width={36} height={36} className="rounded-lg" />
                <div className="min-w-0">
                  <h2 className="text-base font-semibold tracking-tight text-foreground">
                    Discord
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {connected ? (
                      <SkeletonText width={96} />
                    ) : (
                      t("discordSubtitle")
                    )}
                  </p>
                </div>
              </div>
            </div>
          </div>
          <CardContent className="space-y-4 p-6">
            {connected ? (
              <>
                <div className="flex items-center gap-4 rounded-lg border border-border/60 bg-muted/30 p-4">
                  <SkeletonBlock
                    width={52}
                    height={52}
                    className="rounded-full"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      <SkeletonText width={120} />
                    </p>
                    <p className="mt-0.5 text-xs">
                      <SkeletonText width={140} />
                    </p>
                    <p className="mt-0.5 text-xs">
                      <SkeletonText width={110} />
                    </p>
                  </div>
                  <SkeletonBlock width={40} height={40} />
                </div>
                {shape?.discordBot && (
                  <DiscordRoleRow hint={<SkeletonText width={180} />}>
                    <SkeletonBlock
                      width={44}
                      height={24}
                      className="rounded-full"
                    />
                  </DiscordRoleRow>
                )}
                <SkeletonGhost className="flex">
                  <Button type="button" variant="outline" className="w-full">
                    <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
                    {t("reconnect")}
                  </Button>
                </SkeletonGhost>
              </>
            ) : (
              <div className="space-y-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-foreground">
                      {t("discordLinkTitle")}
                    </h3>
                    {HINT_BONE}
                  </div>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                    {t("discordSignInBlurb")}
                  </p>
                </div>
                <ButtonBone size="default">
                  <DiscordIcon />
                  <span className="ml-2">
                    {t("continueWith", { label: "Discord" })}
                  </span>
                </ButtonBone>
              </div>
            )}
          </CardContent>
        </Card>
      </section>
      <CommunityCard />
    </div>
  );
}

/** A billing block: heading, one line under it, then its card. */
function UsageBlock({
  section,
  title,
  line,
  ruled = false,
  children,
  after,
}: {
  section: string;
  title: string;
  line: string;
  ruled?: boolean;
  children: ReactNode;
  after?: ReactNode;
}) {
  return (
    <section
      data-skeleton-section={section}
      className={ruled ? "border-t border-border/50 pt-8" : undefined}
    >
      <div className="mb-4">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {title}
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">{line}</p>
      </div>
      <Card className="rounded-xl border border-border bg-card">
        <CardContent className="flex flex-col gap-4 pt-6">
          {children}
        </CardContent>
      </Card>
      {after}
    </section>
  );
}

/** A meter: used of limit, what remains, the bar and when it resets. */
function Meter({ used, left }: { used: string; left: string }) {
  return (
    <>
      <div className="flex items-center justify-between">
        <div>
          <p className="text-2xl font-bold">
            <SkeletonText width={96} />
          </p>
          <p className="text-sm text-muted-foreground">{used}</p>
        </div>
        <div className="text-right">
          <p className="text-lg font-semibold">
            <SkeletonText width={56} />
          </p>
          <p className="text-sm text-muted-foreground">{left}</p>
        </div>
      </div>
      <SkeletonBlock width="100%" height={8} className="rounded-full" />
      <div className="flex items-center gap-2 text-xs">
        <SkeletonBlock width={14} height={14} />
        <span>
          <SkeletonText width={150} />
        </span>
      </div>
    </>
  );
}

/** The line that sells a top-up under a meter. */
function NeedMore({
  title,
  body,
  button,
}: {
  title: string;
  body: string;
  button: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
      <div>
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{body}</p>
      </div>
      <SkeletonGhost className="shrink-0">
        <Button size="sm" variant="outline" className="h-8 shrink-0">
          {button}
        </Button>
      </SkeletonGhost>
    </div>
  );
}

/** A meter the plan does not include. */
function NotIncluded({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/30 p-4">
      <SkeletonBlock width={20} height={20} />
      <div>
        <p className="font-medium text-foreground">{title}</p>
        <p className="text-sm text-muted-foreground">{body}</p>
      </div>
    </div>
  );
}

function BillingSkeleton() {
  const t = useTranslations("profile.billing");
  const tp = useTranslations("pricing");
  const tr = useTranslations("referrals");
  const shape = useAccountShape();
  const planLimits = usePlanLimits();
  const plan = getPlanById(shape?.plan ?? "free") ?? getFreePlan();
  const limits = planLimits[plan.id];
  const free = plan.id === "free";
  return (
    <div className="flex flex-col gap-8">
      <PlanChangeNotice />
      <UsageBlock
        section="plan"
        title={t("planTitle")}
        line={t("planDescription")}
        after={
          shape?.referral && (
            <p className="mt-3">
              <span className="-my-1.5 block py-1.5 text-sm">
                <SkeletonGhost className="inline">
                  {tr("entry.billing", {
                    percent: shape.referral.discountPercent,
                  })}
                </SkeletonGhost>
              </span>
            </p>
          )
        }
      >
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-secondary/50 p-4">
          <div className="flex min-w-0 items-center gap-3">
            <SkeletonBlock width={40} height={40} className="rounded-lg" />
            <div className="min-w-0">
              <p className="font-semibold text-foreground">{plan.name}</p>
              <p className="text-sm">
                <SkeletonText width={88} />
              </p>
            </div>
          </div>
        </div>
        {free && (
          <div className="flex flex-col gap-3 border-t border-border pt-4">
            <p className="text-sm font-medium text-muted-foreground">
              {t("availablePlans")}
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {getPaidPlans().map((paid) => (
                <div
                  key={paid.id}
                  className="rounded-lg border border-border p-3"
                >
                  <p className="text-sm font-medium text-foreground">
                    {paid.name}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {tp("monitoredSitesUnit", {
                      count: planLimits[paid.id].scheduledScans,
                    })}
                  </p>
                  <p className="mt-1 text-sm font-semibold">
                    <SkeletonText width={64} />
                  </p>
                </div>
              ))}
            </div>
            <SkeletonBlock width="100%" height={40} className="mt-2" />
          </div>
        )}
      </UsageBlock>
      <UsageBlock
        section="daily"
        title={t("dailyTitle")}
        line={t("dailyDescription")}
        ruled
      >
        <Meter used={t("scansUsedToday")} left={t("remaining")} />
      </UsageBlock>
      <UsageBlock
        section="ai-usage"
        title={t("aiTitle")}
        line={t("aiDescription")}
      >
        <Meter used={t("aiTokensUsed")} left={t("remaining")} />
        {!shape?.ownKey && (
          <NeedMore
            title={t("aiNeedMore")}
            body={t("aiNeedMoreBody")}
            button={t("buyMoreCredits")}
          />
        )}
      </UsageBlock>
      <UsageBlock
        section="github-usage"
        title={t("githubTitle")}
        line={t("githubDescription")}
      >
        {limits.githubReviewTokensPerWindow === 0 ? (
          <NotIncluded title={t("notIncluded")} body={t("githubTaste")} />
        ) : (
          <>
            <Meter used={t("reviewTokensUsed")} left={t("remaining")} />
            {!shape?.ownKey && (
              <NeedMore
                title={t("githubNeedMore")}
                body={t("aiNeedMoreBody")}
                button={t("buyMoreCredits")}
              />
            )}
          </>
        )}
      </UsageBlock>
      <UsageBlock
        section="browser-usage"
        title={t("browserTitle")}
        line={t("browserDescription")}
      >
        {limits.browserbaseMinutesPerMonth === 0 ? (
          <NotIncluded title={t("notIncluded")} body={t("browserUpgrade")} />
        ) : (
          <>
            <Meter used={t("usedThisMonth")} left={t("minRemaining")} />
            <NeedMore
              title={t("browserNeedMore")}
              body={t("browserNeedMoreBody")}
              button={t("buyMoreMinutes")}
            />
          </>
        )}
      </UsageBlock>
    </div>
  );
}

function NotificationsSkeleton() {
  const t = useTranslations("profile.notifications");
  const { featureEmailNotifications } = useClientConfig();
  const referrals = Boolean(useAccountShape()?.referral);
  return (
    <div className="flex flex-col gap-8">
      <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
        {t(featureEmailNotifications ? "intro" : "introSecurityOnly")}
      </p>
      {NOTIFICATION_GROUPS.filter(
        (g) => featureEmailNotifications || !g.emailOnly,
      ).map((group) => (
        <SettingsSection
          key={group.id}
          title={t(`groups.${group.id}.title`)}
          description={t(
            !featureEmailNotifications && group.hasSecurityOnlyDescription
              ? `groups.${group.id}.securityOnlyDescription`
              : `groups.${group.id}.description`,
          )}
          skeletonName={group.id}
        >
          <SettingsPanel>
            {group.columns
              .filter(
                (key) => featureEmailNotifications || isSecurityColumn(key),
              )
              .filter((key) => key !== "email_referrals" || referrals)
              .map((key) => (
                <SettingRow
                  key={key}
                  title={
                    <span className="flex flex-wrap items-center gap-2">
                      {t(`columns.${key}.label`)}
                      {ALWAYS_ON_COLUMNS.has(key) && (
                        <ActiveBone label={t("alwaysOn")} />
                      )}
                    </span>
                  }
                  description={t(`columns.${key}.description`)}
                >
                  <SkeletonBlock
                    width={44}
                    height={24}
                    className="rounded-full"
                  />
                </SettingRow>
              ))}
            {/* The posture digest's row, under the scan alerts. */}
            {carriesDigest(group.id) && (
              <SettingRow
                title={
                  <span className="flex items-center gap-1.5">
                    {t("columns.email_posture_digest.label")}
                    {HINT_BONE}
                  </span>
                }
                description={t("digestOff")}
              >
                <SkeletonBlock
                  width={44}
                  height={24}
                  className="rounded-full"
                />
              </SettingRow>
            )}
          </SettingsPanel>
        </SettingsSection>
      ))}
      <p className="text-sm text-muted-foreground">
        {t.rich("replayTour", { link: (chunks) => <span>{chunks}</span> })}
      </p>
    </div>
  );
}

export const PROFILE_TAB_SKELETONS: Record<ProfileTab, ComponentType> = {
  general: GeneralSkeleton,
  security: SecuritySkeleton,
  social: SocialSkeleton,
  billing: BillingSkeleton,
  referrals: ReferralsSkeleton,
  developer: DeveloperTabSkeleton,
  ai: AiSettingsTabSkeleton,
  notifications: NotificationsSkeleton,
  privacy: ProfilePrivacyTabSkeleton,
  data: ProfileDataTabSkeleton,
};
