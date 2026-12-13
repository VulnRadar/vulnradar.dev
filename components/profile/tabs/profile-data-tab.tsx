"use client";

import { useEffect, useState } from "react";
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
import { formatDate } from "@/lib/ui/format-date";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmailStepUp, stepUpCanSave } from "@/components/shared/email-step-up";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { InlineAlert } from "@/components/shared/inline-alert";
import { InfoHint } from "@/components/shared/info-hint";
import { networkFailure, serverFailure } from "@/lib/ui/failure-copy";
import { pluralize } from "@/lib/ui/plural";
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
export function blockedLine(teams: BlockingTeam[]): string {
  if (teams.length === 1) {
    const [team] = teams;
    return `Blocked for now: you own ${team.name}, which has ${pluralize(team.memberCount - 1, "other member")}.`;
  }
  return `Blocked for now: you own ${pluralize(teams.length, "team")} with other members.`;
}

/**
 * Deleting an account deleted every team it owned, for everyone in it. The
 * server now refuses while one still has other members (ledger 6k15), and
 * this names each such team with the two ways out, both of which live on the
 * team's own page. No confirm field is drawn while any team is listed.
 */
export function OwnedTeamsNotice({ check }: { check: OwnedTeamsCheck }) {
  if (check.status === "loading") {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        Checking which teams you own...
      </p>
    );
  }
  if (check.status === "failed") {
    return (
      <InlineAlert tone="error">
        Could not check which teams you own, so the account cannot be deleted
        from here yet. Close this and try again.
      </InlineAlert>
    );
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
                  {pluralize(team.memberCount, "member")}, you are the owner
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
                  aria-label={`Transfer ownership of ${team.name}`}
                >
                  Transfer ownership
                </a>
              </Button>
              <Button
                asChild
                variant="outline"
                size="sm"
                data-primary-action
                className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive max-sm:h-11 max-sm:flex-1"
              >
                <a href={href} aria-label={`Delete team ${team.name}`}>
                  Delete team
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
function getTimeRemaining(endDate: string) {
  const diff = new Date(endDate).getTime() - Date.now();
  if (diff <= 0) return "now";
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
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
        setSuccess("Data export downloaded successfully.");
        setDataReqInfo({
          hasData: true,
          lastDownloadAt: data.lastDownloadAt ?? new Date().toISOString(),
          canDownloadNew: data.canDownloadNew ?? false,
          cooldownEndsAt: data.cooldownEndsAt,
        });
      } else {
        setError(data.error || "Failed to request data export.");
      }
    } catch {
      setError("Failed to request data export.");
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
          setSuccess("Data export downloaded successfully.");
        } else {
          setError("No previous export data found.");
        }
      } else {
        setError("Failed to download data export.");
      }
    } catch {
      setError("Failed to download data export.");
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
        setSuccess("Account deletion initiated. Redirecting to login...");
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
        setDeleteError(
          serverFailure("your account was not deleted", data.error),
        );
      }
    } catch {
      setDeleteError(networkFailure("your account was not deleted"));
    }
  }

  if (loading) return <ProfileDataTabSkeleton />;

  const blockingTeams =
    ownedTeamsCheck.status === "ready" ? ownedTeamsCheck.teams : [];
  const oneTeam = blockingTeams.length === 1;

  return (
    <div className="flex flex-col gap-8">
      <SettingsSection
        title="Export your data"
        description="A JSON file with everything tied to your account."
        hint={
          <InfoHint label="What the export holds">
            Your profile, API keys, scan history, and usage logs. API key
            secrets are not included, since we only store a hash.
          </InfoHint>
        }
        skeletonName="export"
      >
        <SettingsPanel>
          {/* Cooldown active, so no fresh export yet */}
          {!dataReqInfo?.canDownloadNew && dataReqInfo?.lastDownloadAt && (
            <SettingRow
              title="A fresh export is on cooldown"
              description={
                <>
                  Next one is ready in{" "}
                  <span className="font-mono font-semibold text-foreground">
                    {dataReqInfo.cooldownEndsAt
                      ? getTimeRemaining(dataReqInfo.cooldownEndsAt) || "soon"
                      : "soon"}
                  </span>
                  . Last downloaded {formatDate(dataReqInfo.lastDownloadAt)}.
                </>
              }
            >
              <Button disabled variant="outline" className="gap-2">
                <Clock className="h-4 w-4" aria-hidden="true" />
                On cooldown
              </Button>
            </SettingRow>
          )}

          {/* Re-download the previous export */}
          {dataReqInfo?.hasData && (
            <SettingRow
              title="Your last export is still available"
              description={
                <>
                  No cooldown on re-downloading it. Generated{" "}
                  {dataReqInfo.lastDownloadAt
                    ? formatDate(dataReqInfo.lastDownloadAt)
                    : "recently"}
                  .
                </>
              }
            >
              <Button
                onClick={handleDownloadPreviousData}
                variant="outline"
                className="gap-2"
                disabled={requestingData}
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Re-download
              </Button>
            </SettingRow>
          )}

          {/* No cooldown, or the cooldown has expired */}
          {dataReqInfo?.canDownloadNew && (
            <SettingRow
              title={
                dataReqInfo.lastDownloadAt
                  ? "Ready for a new one?"
                  : "Your profile, API keys, scan history, and usage logs"
              }
              description={
                dataReqInfo.lastDownloadAt
                  ? "Your cooldown has expired. Get a fresh export now. Downloads immediately as a .json file."
                  : "Downloads immediately as a .json file."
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
                {requestingData ? "Downloading..." : "Download now"}
              </Button>
            </SettingRow>
          )}

          {/* The request that fills dataReqInfo failed or has not landed.
              Without this the panel rendered as an empty bordered box. */}
          {!dataReqInfo && (
            <p className="px-4 py-3.5 text-sm text-muted-foreground sm:px-[18px]">
              We could not load your export history. Reload the page to try
              again.
            </p>
          )}
        </SettingsPanel>
      </SettingsSection>

      <SettingsSection
        title="Delete account"
        description="Removes your account, API keys, scan history, and exports for good."
        skeletonName="delete"
      >
        <SettingsPanel danger>
          <SettingRow
            title="Permanently delete account"
            description={
              <>
                Every API key, scan, and export tied to it is deleted, and any
                active subscription is cancelled immediately.{" "}
                {noPassword
                  ? "You will be asked to confirm with a code we email you."
                  : "You will be asked for your password."}
                {blockingTeams.length > 0 && (
                  <span className="mt-1.5 block text-[hsl(var(--warning))]">
                    {blockedLine(blockingTeams)}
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
              Delete account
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
                  ? "You still own a team"
                  : `You still own ${pluralize(blockingTeams.length, "team")}`
                : "Permanently delete this account?"}
            </DialogTitle>
            <DialogDescription>
              {blockingTeams.length > 0
                ? oneTeam
                  ? `${blockingTeams[0].name} has ${pluralize(blockingTeams[0].memberCount - 1, "other member")}. Hand it to someone or delete it first, so they do not lose it.`
                  : "Each of these has other members. Hand each one to someone or delete it first, so they do not lose it."
                : "Before anything is asked for, we check that no team you own still has other people in it."}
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
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={showDeleteConfirm && deleteUnblocked}
        title="Permanently delete this account?"
        description={
          <>
            Permanently delete{" "}
            {user?.email ? (
              <span className="font-mono break-all">{user.email}</span>
            ) : (
              "this account"
            )}
            ? Every API key, scan, and export tied to it is deleted with it, and
            any active subscription is cancelled immediately. Type{" "}
            <span className="font-mono font-semibold text-destructive">
              DELETE
            </span>{" "}
            below to confirm.
          </>
        }
        confirmLabel="Permanently delete account"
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
              Type DELETE to confirm
            </Label>
            <Input
              id="delete-account-confirm"
              placeholder="Type DELETE to confirm"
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
                Current password
              </Label>
              <Input
                id="delete-account-password"
                type="password"
                placeholder="Re-enter your password"
                value={deleteCurrentPassword}
                onChange={(e) => setDeleteCurrentPassword(e.target.value)}
                className="bg-card"
                autoComplete="current-password"
              />
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Teams only you are in are deleted with the account.
          </p>
        </div>
      </ConfirmDialog>
    </div>
  );
}

/** The two sections as they arrive: three export rows, one delete row. */
export function ProfileDataTabSkeleton() {
  return (
    <SkeletonRegion label="Loading your data settings">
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
