"use client";

import { useState, useEffect } from "react";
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
        Your data is encrypted at rest and in transit, and handled under GDPR
        and other applicable data protection law. Export or delete it any time
        on the{" "}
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
          Data
        </a>{" "}
        tab.
      </p>

      {/* What is public by default. Both are the same kind of decision -- what
          a NEW scan or share does before you touch it -- so they share one
          panel. The mechanisms stay distinct: the first controls whether a
          scan feeds /host/[hostname], the second whether a share link appears
          in the /public-scans directory. Saved through the save bar. */}
      <SettingsSection
        title="What is public by default"
        description="Applies to new scans and new share links. Either one can still be flipped individually after the fact."
        skeletonName="defaults"
      >
        <SettingsPanel>
          <SettingRow
            title={
              <span className="flex items-center gap-1.5">
                Scans are public by default
                {scansPrivateByDefault !== null && (
                  <InfoHint label="About public scans by default">
                    {scansPrivateByDefault
                      ? `You can still make a single scan public from that scan's menu, or by checking "public" before you run it.`
                      : "Turn this off to keep new scans private unless you say otherwise per scan."}{" "}
                    Scans from the browser extension and scheduled scans stay
                    private whichever way this is set.
                  </InfoHint>
                )}
              </span>
            }
            description={
              scansPrivateByDefault === null
                ? "We could not load this setting, so it is not shown. Guessing it either way would tell you the opposite of what your account actually does with a new scan. Reload the page to try again."
                : scansPrivateByDefault
                  ? "New scans skip the public page at /host/<hostname>."
                  : "New scans you start publish to the public page at /host/<hostname> as soon as they finish, and anyone can read their findings there without signing in."
            }
          >
            {/* No switch while the real value is unknown: a switch has only
                two positions and both of them are a claim about who can see
                your scans. Nothing to toggle also means nothing to save. */}
            {scansPrivateByDefault === null ? (
              <span className="text-xs font-medium text-muted-foreground">
                Unknown
              </span>
            ) : (
              <Switch
                checked={!scansPrivateByDefault}
                onCheckedChange={(checked) =>
                  handleTogglePrivateByDefault(!checked)
                }
                aria-label="Scans are public by default"
              />
            )}
          </SettingRow>
          <SettingRow
            title={
              <span className="flex items-center gap-1.5">
                List new shares in the Public Scans directory
                {sharePubliclyListedByDefault !== null && (
                  <InfoHint label="About listing new shares">
                    {sharePubliclyListedByDefault
                      ? 'Unlist any single share from the "Shared" page without changing this default.'
                      : "The link itself still works for anyone you send it to."}
                  </InfoHint>
                )}
              </span>
            }
            description={
              sharePubliclyListedByDefault === null
                ? "We could not load this setting, so it is not shown. Guessing it either way would tell you the opposite of what your account actually does with a new share link. Reload the page to try again."
                : sharePubliclyListedByDefault
                  ? "A new share link is listed at /public-scans, which anyone can browse, as soon as you create it."
                  : 'New share links stay off the public directory until you list them one at a time from the "Shared" page.'
            }
          >
            {sharePubliclyListedByDefault === null ? (
              <span className="text-xs font-medium text-muted-foreground">
                Unknown
              </span>
            ) : (
              <Switch
                checked={sharePubliclyListedByDefault}
                onCheckedChange={handleToggleSharePubliclyListedByDefault}
                aria-label="List new shares in the Public Scans directory"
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
  return (
    <SkeletonRegion label="Loading privacy settings">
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
