"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Clock, Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { API, APP_SLUG, ROUTES } from "@/lib/config/client-constants";
import { downloadBlob } from "@/lib/ui/download";
import { useFormatters } from "@/lib/i18n/hooks";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmailStepUp, stepUpCanSave } from "@/components/shared/email-step-up";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { InlineAlert } from "@/components/shared/inline-alert";
import { InfoHint } from "@/components/shared/info-hint";
import { ForfeitedCreditNotice } from "@/components/referrals/forfeited-credit-notice";
import type {
  DataRequestInfo,
  ProfileTabProps,
} from "@/components/profile/types";
import type { BlockingTeam } from "@/lib/auth/team-ownership-guard";
import {
  SettingRow,
  SettingsPanel,
  SettingsSection,
} from "@/components/profile/settings-layout";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";

/**
 * What the delete flow knows about the owned teams that hold the deletion
 * back: the server's list (GET API.ACCOUNT_DELETE_BLOCKERS), the same one a
 * refused delete answers with, so the two can never disagree.
 */
export type OwnedTeamsCheck =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; teams: BlockingTeam[] };

/** Ready, and nothing in the way. Anything else keeps the fields away. */
export function deletionUnblocked(check: OwnedTeamsCheck): boolean {
  return check.status === "ready" && check.teams.length === 0;
}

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

/**
 * Deleting an account deleted every team it owned, for everyone in it. The
 * server now refuses while one still has other members (ledger 6k15), and
 * this names each such team with the two ways out, both of which live on the
 * team's own page. No confirm field is drawn while any team is listed.
 */
export function OwnedTeamsNotice({ check }: { check: OwnedTeamsCheck }) {
  const t = useTranslations("profile.data");
  if (check.status === "loading") {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        {t("checkingTeams")}
      </p>
    );
  }
  if (check.status === "failed") {
    return <InlineAlert tone="error">{t("checkTeamsFailed")}</InlineAlert>;
  }
  if (check.teams.length === 0) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {check.teams.map((team) => {
        const href = `${ROUTES.TEAMS}?team=${team.id}`;
        return (
          <li
            key={team.id}
            className="flex flex-col gap-3 rounded-xl border border-border/50 bg-card/50 p-4"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                aria-hidden="true"
                className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-sm font-semibold text-primary"
              >
                {team.name.charAt(0).toUpperCase() || "?"}
              </span>
              <span className="min-w-0">
                <span className="block break-words text-sm font-semibold text-foreground">
                  {team.name}
                </span>
                <span className="block text-[13px] text-muted-foreground">
                  {t("teamMeta", { count: Number(team.memberCount) })}
                </span>
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                asChild
                variant="outline"
                size="sm"
                data-primary-action
                className="max-sm:h-11 max-sm:flex-1"
              >
                <a
                  href={href}
                  aria-label={t("transferOwnershipOf", { team: team.name })}
                >
                  {t("transferOwnership")}
                </a>
              </Button>
              <Button
                asChild
                variant="outline"
                size="sm"
                data-primary-action
                className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive max-sm:h-11 max-sm:flex-1"
              >
                <a
                  href={href}
                  aria-label={t("deleteTeamNamed", { team: team.name })}
                >
                  {t("deleteTeam")}
                </a>
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// lib/ui/relative-time.ts's formatRefreshAvailability covers this same
// "time until available" shape, but its longest unit is hours ("Available
// to refresh in 30h") -- fine for the refresh-capped panels it was written
// for, which cap out around a day. The data-export cooldown
// (CONFIG_DATA_EXPORT_COOLDOWN_DAYS in lib/config/config-values.ts) is 30
// days, so reusing it here would print three-digit hour counts instead of
// "29d 4h". Kept local rather than stretched to cover a scale it wasn't
// built for.
function getTimeRemaining(
  endDate: string,
  t: (key: string, values?: Record<string, string | number>) => string,
) {
  const diff = new Date(endDate).getTime() - Date.now();
  if (diff <= 0) return null;
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
  if (days > 0) return t("timeDaysHours", { days, hours });
  if (hours > 0) return t("timeHoursMinutes", { hours, minutes });
  return t("timeMinutes", { minutes });
}

/**
 * Data: export everything tied to the account, or delete it. Both used to sit
 * at the bottom of Privacy, under the public-by-default switches, where
 * someone looking for "delete my account" had to read past two unrelated
 * settings to find it. The handlers moved here unchanged.
 */
export function ProfileDataTab({
  user,
  loading,
  setError,
  setSuccess,
  preloadedDataReqInfo,
}: ProfileTabProps) {
  const t = useTranslations("profile.data");
  const fmt = useFormatters();
  const [dataReqInfo, setDataReqInfo] = useState<DataRequestInfo | null>(
    preloadedDataReqInfo ?? null,
  );
  const [requestingData, setRequestingData] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleteCurrentPassword, setDeleteCurrentPassword] = useState("");
  // Routed through ConfirmDialog's own `error` prop rather than the page-wide
  // banner: that banner auto-clears after 8 seconds while the dialog can
  // still be open, which used to make a rejected deletion look identical to
  // a slow one once the banner timed out.
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // An account with no password confirms the deletion with a code mailed to
  // it (EmailStepUp), as it does every other security change; its session
  // alone is not enough. stepUpAttempt remounts the step-up when the server
  // says the confirmation has run out, so a new code can be asked for.
  const noPassword = user?.hasPassword === false;
  const { emailConfigured, featureTeams } = useClientConfig();
  const [ownedTeamsCheck, setOwnedTeamsCheck] = useState<OwnedTeamsCheck>({
    status: "loading",
  });
  const deleteUnblocked = deletionUnblocked(ownedTeamsCheck);
  const [stepUpDone, setStepUpDone] = useState(false);
  const [stepUpAttempt, setStepUpAttempt] = useState(0);

  async function checkOwnedTeams() {
    if (!featureTeams) {
      setOwnedTeamsCheck({ status: "ready", teams: [] });
      return;
    }
    setOwnedTeamsCheck({ status: "loading" });
    try {
      const res = await fetch(API.ACCOUNT_DELETE_BLOCKERS);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { teams?: BlockingTeam[] };
      setOwnedTeamsCheck({ status: "ready", teams: data.teams ?? [] });
    } catch {
      setOwnedTeamsCheck({ status: "failed" });
    }
  }

  // Read once with the tab, so the row can say up front that the delete is
  // blocked, and again when the dialog opens, so a transfer made in another
  // tab a minute ago is what the dialog reports.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: the state only changes after the request answers
    void checkOwnedTeams();
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [featureTeams]);

  function openDeleteDialog() {
    setShowDeleteConfirm(true);
    void checkOwnedTeams();
  }

  function closeDeleteDialog() {
    setShowDeleteConfirm(false);
    setDeleteConfirmText("");
    setDeleteCurrentPassword("");
    setDeleteError(null);
    setStepUpDone(false);
    setStepUpAttempt((n) => n + 1);
  }

  useEffect(() => {
    if (preloadedDataReqInfo) {
      // oxlint-disable-next-line react/set-state-in-effect -- syncs local state from a changed prop, gated so it only fires when preloadedDataReqInfo actually arrives
      setDataReqInfo(preloadedDataReqInfo);
    }
  }, [preloadedDataReqInfo]);

  async function handleRequestData() {
    setRequestingData(true);
    setError(null);
    try {
      const res = await fetch(API.DATA_REQUEST, { method: "POST" });
      const data = await res.json();
      if (res.ok && data.data) {
        // Immediately download the data as JSON
        const jsonString = JSON.stringify(data.data, null, 2);
        const blob = new Blob([jsonString], { type: "application/json" });
        downloadBlob(
          blob,
          `${APP_SLUG}-data-export-${new Date().toISOString().split("T")[0]}.json`,
        );
        setSuccess(t("exportDownloaded"));
        setDataReqInfo({
          hasData: true,
          lastDownloadAt: data.lastDownloadAt ?? new Date().toISOString(),
          canDownloadNew: data.canDownloadNew ?? false,
          cooldownEndsAt: data.cooldownEndsAt,
        });
      } else {
        setError(data.error || t("exportFailed"));
      }
    } catch {
      setError(t("exportFailed"));
    } finally {
      setRequestingData(false);
    }
  }

  async function handleDownloadPreviousData() {
    setRequestingData(true);
    setError(null);
    try {
      const res = await fetch(API.DATA_REQUEST, { method: "GET" });
      if (res.ok) {
        const data = await res.json();
        if (data.data) {
          // The route returns the stored file itself, already serialised.
          // Stringifying it again saved one quoted string literal instead.
          const jsonString =
            typeof data.data === "string"
              ? data.data
              : JSON.stringify(data.data, null, 2);
          const blob = new Blob([jsonString], { type: "application/json" });
          downloadBlob(
            blob,
            `${APP_SLUG}-data-export-${new Date().toISOString().split("T")[0]}.json`,
          );
          setSuccess(t("exportDownloaded"));
        } else {
          setError(t("noPreviousExport"));
        }
      } else {
        const data = await res.json().catch(() => ({}));
        setError(data.error || t("downloadFailed"));
      }
    } catch {
      setError(t("downloadFailed"));
    } finally {
      setRequestingData(false);
    }
  }

  async function handleDeleteAccount() {
    setDeleteError(null);
    try {
      const res = await fetch(API.ACCOUNT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          noPassword ? {} : { currentPassword: deleteCurrentPassword },
        ),
      });
      // A proxy's HTML error page is still an answer from a server, not a
      // dropped connection, so it must not fall through to the catch below.
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setSuccess(t("deleteStarted"));
        // A full document load on purpose, not router.push: the account is
        // gone, so every client cache that still belongs to it has to go too.
        setTimeout(() => {
          window.location.href = ROUTES.LOGIN;
        }, 1500);
      } else if (
        res.status === 409 &&
        data.error === "team_ownership" &&
        Array.isArray(data.teams)
      ) {
        // Someone joined one of the teams after the dialog opened. The list
        // says what to do, so it replaces the confirm fields.
        setOwnedTeamsCheck({ status: "ready", teams: data.teams });
      } else {
        if (data.stepUp === true) {
          setStepUpDone(false);
          setStepUpAttempt((n) => n + 1);
        }
        const detail = typeof data.error === "string" ? data.error.trim() : "";
        setDeleteError(
          detail ? t("deleteRefused", { detail }) : t("deleteRefusedGeneric"),
        );
      }
    } catch {
      setDeleteError(t("deleteNetwork"));
    }
  }

  if (loading) return <ProfileDataTabSkeleton />;

  const blockingTeams =
    ownedTeamsCheck.status === "ready" ? ownedTeamsCheck.teams : [];
  const oneTeam = blockingTeams.length === 1;
  const cooldownRemaining = dataReqInfo?.cooldownEndsAt
    ? getTimeRemaining(dataReqInfo.cooldownEndsAt, t)
    : null;

  return (
    <div className="flex flex-col gap-8">
      <SettingsSection
        title={t("exportTitle")}
        description={t("exportDescription")}
        hint={
          <InfoHint label={t("exportHintLabel")}>{t("exportHint")}</InfoHint>
        }
        skeletonName="export"
      >
        <SettingsPanel>
          {/* Cooldown active, so no fresh export yet */}
          {!dataReqInfo?.canDownloadNew && dataReqInfo?.lastDownloadAt && (
            <SettingRow
              title={t("cooldownTitle")}
              description={
                cooldownRemaining
                  ? t.rich("cooldownDescription", {
                      remaining: cooldownRemaining,
                      mono: (chunks) => (
                        <span className="font-mono font-semibold text-foreground">
                          {chunks}
                        </span>
                      ),
                      date: fmt.date(dataReqInfo.lastDownloadAt) ?? "",
                    })
                  : t("cooldownSoon", {
                      date: fmt.date(dataReqInfo.lastDownloadAt) ?? "",
                    })
              }
            >
              <Button disabled variant="outline" className="gap-2">
                <Clock className="h-4 w-4" aria-hidden="true" />
                {t("onCooldown")}
              </Button>
            </SettingRow>
          )}

          {/* Re-download the previous export */}
          {dataReqInfo?.hasData && (
            <SettingRow
              title={t("lastExportTitle")}
              description={
                dataReqInfo.lastDownloadAt
                  ? t("lastExportDescription", {
                      date: fmt.date(dataReqInfo.lastDownloadAt) ?? "",
                    })
                  : t("lastExportRecently")
              }
            >
              <Button
                onClick={handleDownloadPreviousData}
                variant="outline"
                className="gap-2"
                disabled={requestingData}
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                {t("redownload")}
              </Button>
            </SettingRow>
          )}

          {/* No cooldown, or the cooldown has expired */}
          {dataReqInfo?.canDownloadNew && (
            <SettingRow
              title={
                dataReqInfo.lastDownloadAt
                  ? t("readyTitle")
                  : t("firstExportTitle")
              }
              description={
                dataReqInfo.lastDownloadAt
                  ? t("readyDescription")
                  : t("firstExportDescription")
              }
            >
              <Button
                onClick={handleRequestData}
                disabled={requestingData}
                data-primary-action
                className="gap-2 max-sm:h-11"
              >
                {requestingData ? (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Download className="h-4 w-4" aria-hidden="true" />
                )}
                {requestingData ? t("downloading") : t("downloadNow")}
              </Button>
            </SettingRow>
          )}

          {/* The request that fills dataReqInfo failed or has not landed.
              Without this the panel rendered as an empty bordered box. */}
          {!dataReqInfo && (
            <p className="px-4 py-3.5 text-sm text-muted-foreground sm:px-[18px]">
              {t("historyUnavailable")}
            </p>
          )}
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
                {noPassword
                  ? t("deleteRowDescriptionCode")
                  : t("deleteRowDescriptionPassword")}
                {blockingTeams.length > 0 && (
                  <span className="mt-1.5 block text-[hsl(var(--warning))]">
                    {blockedLine(blockingTeams, t)}
                  </span>
                )}
              </>
            }
          >
            <Button
              variant="outline"
              data-primary-action
              data-qa="delete-account"
              className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive max-sm:h-11"
              onClick={openDeleteDialog}
            >
              {t("deleteButton")}
            </Button>
          </SettingRow>
        </SettingsPanel>
      </SettingsSection>

      {/* Blocked, still checking, or the check failed: no confirm fields, just
          what stands in the way and how to clear it (profile-data-delete.html). */}
      <Dialog
        open={showDeleteConfirm && !deleteUnblocked}
        onOpenChange={(open) => {
          if (!open) closeDeleteDialog();
        }}
      >
        <DialogContent variant="shell" size="sm">
          <DialogHeader>
            <DialogTitle>
              {blockingTeams.length > 0
                ? oneTeam
                  ? t("stillOwnOne")
                  : t("stillOwnMany", { count: blockingTeams.length })
                : t("deleteDialogTitle")}
            </DialogTitle>
            <DialogDescription>
              {blockingTeams.length > 0
                ? oneTeam
                  ? t("stillOwnDescriptionOne", {
                      team: blockingTeams[0].name,
                      count: Number(blockingTeams[0].memberCount) - 1,
                    })
                  : t("stillOwnDescriptionMany")
                : t("deleteDialogCheck")}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <OwnedTeamsNotice check={ownedTeamsCheck} />
          </DialogBody>
          <DialogFooter>
            <Button
              variant="outline"
              data-primary-action
              onClick={closeDeleteDialog}
            >
              {t("close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={showDeleteConfirm && deleteUnblocked}
        title={t("deleteDialogTitle")}
        description={t.rich(
          user?.email ? "confirmDescriptionEmail" : "confirmDescriptionPlain",
          {
            email: (chunks) => (
              <span className="font-mono wrap-anywhere">{chunks}</span>
            ),
            token: (chunks) => (
              <span className="font-mono font-semibold text-destructive">
                {chunks}
              </span>
            ),
            address: user?.email ?? "",
          },
        )}
        confirmLabel={t("confirmLabel")}
        danger
        error={deleteError}
        confirmDisabled={
          !deleteUnblocked ||
          deleteConfirmText !== "DELETE" ||
          (noPassword
            ? !stepUpCanSave(emailConfigured, stepUpDone)
            : !deleteCurrentPassword)
        }
        onConfirm={handleDeleteAccount}
        onCancel={closeDeleteDialog}
      >
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label
              htmlFor="delete-account-confirm"
              className="text-xs font-medium text-muted-foreground"
            >
              {t("typeDelete")}
            </Label>
            <Input
              id="delete-account-confirm"
              placeholder={t("typeDelete")}
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              className="bg-card font-mono"
              autoComplete="off"
            />
          </div>
          {noPassword ? (
            <EmailStepUp
              key={stepUpAttempt}
              idPrefix="delete-account-step-up"
              emailConfigured={emailConfigured}
              onReady={() => setStepUpDone(true)}
            />
          ) : (
            <div className="flex flex-col gap-1.5">
              <Label
                htmlFor="delete-account-password"
                className="text-xs font-medium text-muted-foreground"
              >
                {t("currentPassword")}
              </Label>
              <Input
                id="delete-account-password"
                type="password"
                placeholder={t("reenterPassword")}
                value={deleteCurrentPassword}
                onChange={(e) => setDeleteCurrentPassword(e.target.value)}
                className="bg-card"
                autoComplete="current-password"
              />
            </div>
          )}
          <ForfeitedCreditNotice />
          <p className="text-xs text-muted-foreground">{t("teamsNote")}</p>
        </div>
      </ConfirmDialog>
    </div>
  );
}

/** The two sections as they arrive: three export rows, one delete row. */
export function ProfileDataTabSkeleton() {
  const t = useTranslations("profile.data");
  return (
    <SkeletonRegion label={t("loading")}>
      <div className="flex flex-col gap-8">
        {[3, 1].map((rows, i) => (
          <div
            key={i}
            data-skeleton-section={i === 0 ? "export" : "delete"}
            className="flex flex-col gap-3"
          >
            <div className="flex flex-col gap-1">
              <SkeletonBlock width={150} height={20} />
              <SkeletonBlock width="60%" height={20} />
            </div>
            <div className="rounded-xl border border-border bg-card divide-y divide-border/70">
              {Array.from({ length: rows }).map((_, r) => (
                <div
                  key={r}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-4 py-3.5 sm:px-[18px]"
                >
                  <div className="flex min-w-0 flex-1 basis-[60%] flex-col gap-1">
                    <SkeletonBlock width="45%" height={20} />
                    <SkeletonBlock width="80%" height={18} />
                  </div>
                  <SkeletonBlock width={130} height={40} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </SkeletonRegion>
  );
}
