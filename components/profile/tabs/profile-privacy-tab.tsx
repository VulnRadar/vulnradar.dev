"use client";

import { useState, useEffect } from "react";
import { useTranslations } from "next-intl";
import { Switch } from "@/components/ui/switch";
import { InfoHint } from "@/components/shared/info-hint";
import { ROUTES } from "@/lib/config/client-constants";
import { focus } from "@/lib/ui/animations";
import type { ProfileTabProps } from "@/components/profile/types";
import {
  SettingRow,
  SettingsPanel,
  SettingsSection,
} from "@/components/profile/settings-layout";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";

// The public page a scan lands on, written out as the sentence names it.
const HOST_PAGE = "/host/<hostname>";

/**
 * Privacy: what a new scan or share does before you touch it. Export and
 * account deletion moved to the Data section, which this page points to.
 */
export function ProfilePrivacyTab({
  loading,
  setPendingChanges,
  discardKey,
  saveKey,
  onTabChange,
  preloadedScansPrivateByDefault,
  preloadedSharePubliclyListedByDefault,
}: ProfileTabProps) {
  const t = useTranslations("profile.privacy");
  // "Scans are private by default" -- the account-level counterpart to the
  // per-scan "Keep this scan private" toggle on the scan form (see
  // lib/scanner/scan-privacy.ts's resolveScanIsPublic). Local state plus
  // pendingChanges, same discard/save flow ProfileNotificationsTab uses.
  //
  // null is a third state, not a missing boolean: the parent leaves it null
  // when GET /account/privacy failed, and `?? false` turned that into the
  // sentence "New scans publish to the public page at /host/<hostname> as
  // soon as they finish" for an account that may be set to the opposite.
  // The parent's banner says the load failed but clears after 8 seconds,
  // while a wrong switch sits there for good.
  const [scansPrivateByDefault, setScansPrivateByDefault] = useState<
    boolean | null
  >(preloadedScansPrivateByDefault ?? null);
  const [originalScansPrivateByDefault, setOriginalScansPrivateByDefault] =
    useState<boolean | null>(preloadedScansPrivateByDefault ?? null);

  // "List new shares in Public Scans by default" -- the account-level
  // counterpart to the per-share "List publicly" / "Unlist" toggle on the
  // Shared page (see lib/scanner/share-privacy.ts's
  // resolveSharePubliclyListed). Independent of the scan-visibility setting
  // above: same discard/save flow, same null tri-state, different setting
  // entirely.
  const [sharePubliclyListedByDefault, setSharePubliclyListedByDefault] =
    useState<boolean | null>(preloadedSharePubliclyListedByDefault ?? null);
  const [
    originalSharePubliclyListedByDefault,
    setOriginalSharePubliclyListedByDefault,
  ] = useState<boolean | null>(preloadedSharePubliclyListedByDefault ?? null);

  // Both effects used to test `!== undefined`, which null passes, so a
  // failed request was actively coerced to a concrete boolean here. Only a
  // real boolean is a real setting.
  useEffect(() => {
    if (typeof preloadedScansPrivateByDefault !== "boolean") return;
    // oxlint-disable-next-line react/set-state-in-effect -- syncs local state from a changed prop, gated so it only fires when the preloaded value actually arrives
    setScansPrivateByDefault(preloadedScansPrivateByDefault);
    setOriginalScansPrivateByDefault(preloadedScansPrivateByDefault);
  }, [preloadedScansPrivateByDefault]);

  useEffect(() => {
    if (typeof preloadedSharePubliclyListedByDefault !== "boolean") return;
    // oxlint-disable-next-line react/set-state-in-effect -- syncs local state from a changed prop, gated so it only fires when the preloaded value actually arrives
    setSharePubliclyListedByDefault(preloadedSharePubliclyListedByDefault);
    setOriginalSharePubliclyListedByDefault(
      preloadedSharePubliclyListedByDefault,
    );
  }, [preloadedSharePubliclyListedByDefault]);

  // Reset to original when discard is clicked (mirrors ProfileGeneralTab).
  useEffect(() => {
    if (discardKey && discardKey > 0) {
      // oxlint-disable-next-line react/set-state-in-effect -- resets to the already-known original value, gated to only fire when the parent bumps discardKey
      setScansPrivateByDefault(originalScansPrivateByDefault);
      setSharePubliclyListedByDefault(originalSharePubliclyListedByDefault);
    }
  }, [
    discardKey,
    originalScansPrivateByDefault,
    originalSharePubliclyListedByDefault,
  ]);

  // Re-baseline the original value once a save actually goes through
  // (mirrors ProfileNotificationsTab's saveKey handling).
  useEffect(() => {
    if (saveKey && saveKey > 0) {
      // oxlint-disable-next-line react/set-state-in-effect -- re-baselines the "original" value after a save, gated to only fire when the parent bumps saveKey
      setOriginalScansPrivateByDefault(scansPrivateByDefault);
      setOriginalSharePubliclyListedByDefault(sharePubliclyListedByDefault);
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [saveKey]);

  function handleTogglePrivateByDefault(checked: boolean) {
    setScansPrivateByDefault(checked);
    if (checked !== originalScansPrivateByDefault) {
      setPendingChanges((prev) => ({
        ...prev,
        scansPrivateByDefault: checked,
      }));
    } else {
      setPendingChanges((prev) => {
        const { scansPrivateByDefault: _drop, ...rest } = prev;
        return rest;
      });
    }
  }

  function handleToggleSharePubliclyListedByDefault(checked: boolean) {
    setSharePubliclyListedByDefault(checked);
    if (checked !== originalSharePubliclyListedByDefault) {
      setPendingChanges((prev) => ({
        ...prev,
        sharePubliclyListedByDefault: checked,
      }));
    } else {
      setPendingChanges((prev) => {
        const { sharePubliclyListedByDefault: _drop, ...rest } = prev;
        return rest;
      });
    }
  }

  if (loading) return <ProfilePrivacyTabSkeleton />;

  return (
    <div className="flex flex-col gap-8">
      {/* Privacy, stated as prose rather than another pair of icon cards. */}
      <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
        {t.rich("intro", {
          link: (chunks) => (
            <a
              href={`${ROUTES.PROFILE}?tab=data`}
              onClick={(e) => {
                if (!e.ctrlKey && !e.metaKey) {
                  e.preventDefault();
                  onTabChange("data");
                }
              }}
              className={`font-medium text-primary underline underline-offset-2 ${focus.ring} rounded-sm`}
            >
              {chunks}
            </a>
          ),
        })}
      </p>

      {/* What is public by default. Both are the same kind of decision -- what
          a NEW scan or share does before you touch it -- so they share one
          panel. The mechanisms stay distinct: the first controls whether a
          scan feeds /host/[hostname], the second whether a share link appears
          in the /public-scans directory. Saved through the save bar. */}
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
                {scansPrivateByDefault !== null && (
                  <InfoHint label={t("scansHintLabel")}>
                    {scansPrivateByDefault
                      ? t("scansHintPrivate")
                      : t("scansHintPublic")}
                  </InfoHint>
                )}
              </span>
            }
            description={
              scansPrivateByDefault === null
                ? t("scansUnknown")
                : scansPrivateByDefault
                  ? t("scansPrivateNow", { path: HOST_PAGE })
                  : t("scansPublicNow", { path: HOST_PAGE })
            }
          >
            {/* No switch while the real value is unknown: a switch has only
                two positions and both of them are a claim about who can see
                your scans. Nothing to toggle also means nothing to save. */}
            {scansPrivateByDefault === null ? (
              <span className="text-xs font-medium text-muted-foreground">
                {t("unknown")}
              </span>
            ) : (
              <Switch
                checked={!scansPrivateByDefault}
                onCheckedChange={(checked) =>
                  handleTogglePrivateByDefault(!checked)
                }
                aria-label={t("scansTitle")}
              />
            )}
          </SettingRow>
          <SettingRow
            title={
              <span className="flex items-center gap-1.5">
                {t("listTitle")}
                {sharePubliclyListedByDefault !== null && (
                  <InfoHint label={t("listHintLabel")}>
                    {sharePubliclyListedByDefault
                      ? t("listHintOn")
                      : t("listHintOff")}
                  </InfoHint>
                )}
              </span>
            }
            description={
              sharePubliclyListedByDefault === null
                ? t("listUnknown")
                : sharePubliclyListedByDefault
                  ? t("listedNow")
                  : t("unlistedNow")
            }
          >
            {sharePubliclyListedByDefault === null ? (
              <span className="text-xs font-medium text-muted-foreground">
                {t("unknown")}
              </span>
            ) : (
              <Switch
                checked={sharePubliclyListedByDefault}
                onCheckedChange={handleToggleSharePubliclyListedByDefault}
                aria-label={t("listTitle")}
              />
            )}
          </SettingRow>
        </SettingsPanel>
      </SettingsSection>
    </div>
  );
}

/** The prose line and the two-row defaults panel, as they arrive. */
export function ProfilePrivacyTabSkeleton() {
  const t = useTranslations("profile.privacy");
  return (
    <SkeletonRegion label={t("loading")}>
      <div className="flex flex-col gap-8">
        <div className="flex flex-col gap-1">
          <SkeletonBlock width="90%" height={20} />
          <SkeletonBlock width="55%" height={20} />
        </div>
        <div data-skeleton-section="defaults" className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <SkeletonBlock width={190} height={20} />
            <SkeletonBlock width="75%" height={20} />
          </div>
          <div className="rounded-xl border border-border bg-card divide-y divide-border/70">
            {[0, 1].map((r) => (
              <div
                key={r}
                className="flex items-center justify-between gap-4 px-4 py-3.5 sm:px-[18px]"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <SkeletonBlock width="50%" height={20} />
                  <SkeletonBlock width="70%" height={18} />
                </div>
                <SkeletonBlock
                  width={44}
                  height={24}
                  className="rounded-full"
                />
              </div>
            ))}
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}
