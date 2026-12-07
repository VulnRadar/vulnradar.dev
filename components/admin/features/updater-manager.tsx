"use client";

import { useState, useEffect, useCallback } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  SkeletonRegion,
  AdminPanelHeader,
  FactPanelSkeleton,
  StatusPill,
  StatusValue,
  type AdminStatusTone,
} from "@/components/admin/shared";
import {
  DownloadCloud,
  RefreshCw,
  ExternalLink,
  CheckCircle2,
  XCircle,
  Loader2,
  AlertTriangle,
  Terminal,
  Info,
} from "lucide-react";
import { cn } from "@/lib/ui/utils";
import { useVisibleInterval } from "@/lib/hooks/use-visible-interval";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { InlineAlert } from "@/components/shared/inline-alert";
import { meHasPassword } from "@/components/admin/shared/admin-reauth-dialog";
import {
  StaffSecondFactorDialog,
  type StaffSecondFactorCredentials,
  type StaffSecondFactorResult,
} from "@/components/admin/shared/staff-second-factor-dialog";
import { useAuth } from "@/components/providers/auth-provider";
import { API } from "@/lib/config/client-constants";

interface UpdaterStatus {
  current: string;
  engine: string;
  latest: string | null;
  status: "up-to-date" | "behind" | "ahead" | "unknown";
  message: string;
  releaseUrl: string;
  releaseNotes: string | null;
  supported: boolean;
  unsupportedReason: string | null;
  cosignAvailable: boolean;
  /** VULNRADAR_UPDATER_ALLOW_UNSIGNED is set: without cosign the update
   *  installs unsigned instead of refusing. */
  allowUnsigned?: boolean;
  tarAvailable: boolean;
  activeJobId: string | null;
}

type StepStatus = "pending" | "running" | "done" | "failed" | "skipped";

interface UpdaterJobStep {
  name: string;
  status: StepStatus;
  detail?: string;
}

interface UpdaterJob {
  id: string;
  targetVersion: string;
  status: string;
  steps: UpdaterJobStep[];
  log: string[];
  error: string | null;
  cosignVerified: "verified" | "unsigned" | "failed" | null;
  startedAt: string;
  finishedAt: string | null;
}

/**
 * The job's raw enum is a wire value ("completed", "failed", "migrating"),
 * and it used to be printed straight into a Badge: lowercase, and every
 * in-progress status falling through to the same grey a plain count badge
 * uses, so a job that was still copying files looked identical to one that
 * had finished. A human label plus a tone, so the state reads at a glance.
 */
const JOB_STATUS_META: Record<
  string,
  { label: string; tone: AdminStatusTone }
> = {
  pending: { label: "Queued", tone: "neutral" },
  downloading: { label: "Downloading", tone: "info" },
  verifying: { label: "Verifying", tone: "info" },
  extracting: { label: "Extracting", tone: "info" },
  installing: { label: "Installing", tone: "info" },
  migrating: { label: "Migrating", tone: "info" },
  completed: { label: "Completed", tone: "ok" },
  failed: { label: "Failed", tone: "crit" },
};

/** The freshly-started job is stored as a bare `{ id }` until the first poll
 *  answers, so `status` is genuinely undefined for a moment: that rendered as
 *  an empty badge before. Anything unrecognised reads as in-progress rather
 *  than as a verdict. */
function jobStatusMeta(status: string | undefined): {
  label: string;
  tone: AdminStatusTone;
} {
  return (
    JOB_STATUS_META[status ?? ""] ?? {
      label: status || "Starting",
      tone: "info",
    }
  );
}

const STEP_LABELS: Record<string, string> = {
  "resolve-release": "Resolve release",
  download: "Download release assets",
  checksum: "Verify checksum",
  signature: "Verify cosign signature",
  extract: "Extract tarball",
  "previous-release": "Fetch the running release to compare against",
  "local-edits": "Merge your config edits",
  copy: "Copy files into app directory",
  prune: "Remove files the new release dropped",
  "npm-ci": "npm ci --include=dev",
  "db-migrate": "npm run db:migrate",
};

function StepIcon({ status }: { status: StepStatus }) {
  if (status === "done")
    return (
      <CheckCircle2
        className="h-4 w-4 text-[hsl(var(--success))]"
        aria-hidden="true"
      />
    );
  if (status === "failed")
    return <XCircle className="h-4 w-4 text-destructive" aria-hidden="true" />;
  if (status === "running")
    return (
      <Loader2
        className="h-4 w-4 text-primary animate-spin"
        aria-hidden="true"
      />
    );
  if (status === "skipped")
    return (
      <AlertTriangle
        className="h-4 w-4 text-muted-foreground"
        aria-hidden="true"
      />
    );
  return (
    <div
      className="h-4 w-4 rounded-full border border-border/60"
      aria-hidden="true"
    />
  );
}

export function UpdaterManager() {
  const [status, setStatus] = useState<UpdaterStatus | null>(null);
  const [loading, setLoading] = useState(true);
  // Separate from `loading`, which only ever covers the initial mount --
  // the Refresh button called fetchStatus() directly with no state of its
  // own, so a manual click had zero visible feedback (no spinner, nothing
  // disabled). The request itself worked fine; there was just no way to
  // tell it had, especially when the status hadn't actually changed.
  const [refreshing, setRefreshing] = useState(false);
  // With status still null the panel asserts "cosign: Not installed" and
  // "tar: Not found", which are claims about the host, not "unknown". Track
  // the failure so the row can say so instead.
  const [loadFailed, setLoadFailed] = useState(false);
  const [job, setJob] = useState<UpdaterJob | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { me } = useAuth();

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch(`${API.ADMIN}/updater/status`);
      if (!res.ok) {
        setLoadFailed(true);
      } else {
        setLoadFailed(false);
        const data = (await res.json()) as UpdaterStatus;
        setStatus(data);
        if (data.activeJobId) {
          // Functional update reads the CURRENT job, not a stale closure over
          // the initial null. The old `!job` was always true (job wasn't a
          // dep), so every poll overwrote a fully-populated job with a bare
          // {id}, which could wedge the UI as "running" with no live poll.
          setJob((prev) => prev ?? ({ id: data.activeJobId } as UpdaterJob));
        }
      }
    } catch {
      setLoadFailed(true);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: fetchStatus' setState calls only fire after its async request resolves, not synchronously in this effect
    fetchStatus();
  }, [fetchStatus]);

  const handleManualRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await fetchStatus();
    } finally {
      setRefreshing(false);
    }
  }, [fetchStatus]);

  const pollJob = useCallback(async (jobId: string) => {
    try {
      const res = await fetch(
        `${API.ADMIN}/updater/apply?jobId=${encodeURIComponent(jobId)}`,
      );
      if (res.ok) {
        const data = (await res.json()) as { job: UpdaterJob };
        setJob(data.job);
      }
    } catch {
      /* ignore, retry on next tick */
    }
  }, []);

  useEffect(() => {
    if (!job?.id) return;
    // oxlint-disable-next-line react/set-state-in-effect -- poll-on-job-change: pollJob's setState calls only fire after its async request resolves, not synchronously in this effect
    pollJob(job.id);
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.id]);

  // Slows down rather than stopping while the tab is hidden: an update job is
  // in flight and this poll is how the panel learns it finished or failed.
  // Polls only while the job is still running. A terminal status drops the
  // delay to null, which is how this hook expresses 'stop', replacing the
  // manual clearInterval that used to live inside pollJob.
  const jobId = job?.id;
  const jobActive =
    Boolean(jobId) && job?.status !== "completed" && job?.status !== "failed";
  useVisibleInterval(() => jobId && pollJob(jobId), jobActive ? 2000 : null, {
    hiddenDelayMs: 10_000,
  });

  const startUpdate = async ({
    password,
    totpCode,
  }: StaffSecondFactorCredentials): Promise<StaffSecondFactorResult> => {
    try {
      const res = await fetch(`${API.ADMIN}/updater/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          applyUpdateBody(password, status?.latest || "latest", totpCode),
        ),
      });
      const data = await res.json();
      if (res.ok) {
        setJob({ id: data.jobId } as UpdaterJob);
        setConfirmOpen(false);
        return { ok: true };
      }
      return {
        ok: false,
        error: data.error || "Failed to start update.",
        secondFactor: data.secondFactor,
        stepUp: data.stepUp === true,
      };
    } catch {
      return { ok: false, error: "Failed to start update." };
    }
  };

  const jobRunning =
    !!job && job.status !== "completed" && job.status !== "failed";

  if (loading) {
    // Same reason as the Backups panel: the old centred spinner in a p-8 box
    // was a fraction of the height of the loaded card, so the tab resized
    // under the cursor when the status landed.
    return (
      <SkeletonRegion label="Loading updater status">
        <FactPanelSkeleton facts={4} />
      </SkeletonRegion>
    );
  }

  const behind = status?.status === "behind";

  return (
    <div className="space-y-6">
      {status && !status.supported && (
        <div className="flex items-start gap-3 p-4 rounded-lg border border-border/50 bg-muted/30">
          <LeadingIcon
            line="sm"
            icon={Info}
            className="text-muted-foreground"
          />
          <p className="text-sm text-muted-foreground">
            {status.unsupportedReason}
          </p>
        </div>
      )}

      {/* Amber, not brand blue. An install sitting behind the published
          release is missing whatever security fixes that release carried, and
          in primary/5 it read as a friendly product announcement, the same
          tone this panel uses for "here is a link to the notes". */}
      {/* live="off": a standing fact about this install, already true when
          the tab opens, not the outcome of anything the admin just did. */}
      {behind && status && (
        <InlineAlert tone="warning" live="off">
          <p className="font-semibold">
            A new version is available:{" "}
            <span className="font-mono tabular-nums">v{status.latest}</span>
          </p>
          <p className="mt-0.5 text-foreground/90">{status.message}</p>
        </InlineAlert>
      )}

      <Card className="border-border/50 bg-card/50 overflow-hidden">
        <AdminPanelHeader
          icon={DownloadCloud}
          tone={behind ? "warn" : "info"}
          title="Updater"
          subtitle="Pull and install the latest release from GitHub. You build and restart the server yourself once it finishes."
          status={
            behind ? (
              <StatusPill tone="warn">Update available</StatusPill>
            ) : status?.status === "up-to-date" ? (
              <StatusPill tone="ok">Up to date</StatusPill>
            ) : null
          }
          actions={
            <Button
              variant="outline"
              size="sm"
              className="h-9 px-3 gap-2 border-border/40 shrink-0"
              onClick={handleManualRefresh}
              disabled={refreshing}
              aria-label="Refresh update status"
            >
              <RefreshCw
                className={cn("h-4 w-4", refreshing && "animate-spin")}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">Refresh</span>
            </Button>
          }
        />

        <CardContent className="p-4 sm:p-5 space-y-5">
          {!status && loadFailed && (
            <InlineAlert tone="error">
              Couldn&apos;t load updater status. Everything below is unknown,
              not absent. Use Refresh to try again.
            </InlineAlert>
          )}
          {/* All four of these used to render in the same plain font-medium,
              so "Not found" (tar missing means the updater cannot run at all)
              sat at exactly the weight of the version string next to it.
              Versions are mono and tabular so the running and latest numbers
              line up digit for digit; the two host tools carry a tone. */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Running
              </p>
              <p className="font-medium font-mono tabular-nums mt-0.5">
                v{status?.current ?? "?"}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Latest
              </p>
              <p
                className={cn(
                  "font-medium mt-0.5",
                  status?.latest
                    ? "font-mono tabular-nums"
                    : "text-muted-foreground",
                )}
              >
                {status?.latest ? `v${status.latest}` : "Unknown"}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                cosign
              </p>
              <StatusValue
                tone={
                  !status ? "neutral" : status.cosignAvailable ? "ok" : "warn"
                }
                className="block mt-0.5"
              >
                {!status
                  ? "Unknown"
                  : status.cosignAvailable
                    ? "Available"
                    : "Not installed"}
              </StatusValue>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                tar
              </p>
              <StatusValue
                tone={!status ? "neutral" : status.tarAvailable ? "ok" : "warn"}
                className="block mt-0.5"
              >
                {!status
                  ? "Unknown"
                  : status.tarAvailable
                    ? "Available"
                    : "Not found"}
              </StatusValue>
            </div>
          </div>

          {status?.releaseUrl && (
            <a
              href={status.releaseUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"
            >
              View release notes
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          )}

          {status && !status.cosignAvailable && (
            <p className="text-xs text-muted-foreground flex items-start gap-1.5">
              {/* inherit, not "xs": this <p> sets no leading of its own, so
                  it takes the base layer's leading-7 and runs 12px text over
                  a 28px line box. An icon told "xs" builds a 16px box against
                  that and sits 6px high. */}
              <LeadingIcon icon={AlertTriangle} line="inherit" size="sm" />
              {status.allowUnsigned ? (
                <span>
                  cosign isn&apos;t installed on this host and
                  VULNRADAR_UPDATER_ALLOW_UNSIGNED is set, so an update installs
                  without a signature check and is marked unsigned.
                </span>
              ) : (
                <span>
                  cosign isn&apos;t installed on this host, so an update is
                  refused before anything is downloaded. Install cosign, or set
                  VULNRADAR_UPDATER_ALLOW_UNSIGNED=true to accept an unsigned
                  update.
                </span>
              )}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {/* Destructive weight, matching the password dialog it opens
                (variant="destructive" below). This was a default primary
                button, visually identical to the Backups panel's "Back up
                now", while what it actually does is overwrite this app's
                files on disk, run npm ci, and migrate the database. */}
            <Button
              variant="destructive"
              size="sm"
              className="h-9 px-3 gap-2"
              disabled={
                !status?.supported ||
                !status?.tarAvailable ||
                (!status?.cosignAvailable && !status?.allowUnsigned) ||
                jobRunning ||
                status?.status === "unknown" ||
                status?.status === "up-to-date" ||
                status?.status === "ahead"
              }
              onClick={() => setConfirmOpen(true)}
            >
              <DownloadCloud className="h-4 w-4" aria-hidden="true" />
              Update now
            </Button>
            {status?.status === "up-to-date" && !jobRunning && (
              <span className="text-xs text-muted-foreground">
                Already on the latest version.
              </span>
            )}
            {/* An install newer than the latest release (a build from main,
                a pre-release) used to leave this button live, and "updating"
                would have installed the older release over it. The job now
                refuses that too; this says why the button is off. */}
            {status?.status === "ahead" && !jobRunning && (
              <span className="text-xs text-muted-foreground">
                This install is newer than the latest published release
                {status.latest ? ` (v${status.latest})` : ""}, so updating would
                downgrade it.
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      {job && (
        <Card className="border-border/50 bg-card/50 overflow-hidden">
          <AdminPanelHeader
            icon={Terminal}
            tone={jobStatusMeta(job.status).tone}
            title={`Update to ${
              job.targetVersion
                ? `v${job.targetVersion.replace(/^v/, "")}`
                : "latest"
            }`}
            subtitle={<span className="font-mono break-all">Job {job.id}</span>}
            status={
              <StatusPill tone={jobStatusMeta(job.status).tone}>
                {jobStatusMeta(job.status).label}
              </StatusPill>
            }
          />
          <CardContent className="p-4 sm:p-5 space-y-4">
            {job.steps?.length > 0 && (
              <ul className="space-y-2">
                {job.steps.map((step) => (
                  <li
                    key={step.name}
                    className="flex items-center gap-2.5 text-sm"
                  >
                    <StepIcon status={step.status} />
                    <span className="flex-1">
                      {STEP_LABELS[step.name] || step.name}
                    </span>
                    {step.detail && (
                      <span className="text-xs text-muted-foreground truncate max-w-[50%]">
                        {step.detail}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {job.cosignVerified === "unsigned" && (
              <InlineAlert
                tone="warning"
                title="This update was installed without a signature check"
              >
                <p className="mt-1 text-foreground/90">
                  cosign was not available and VULNRADAR_UPDATER_ALLOW_UNSIGNED
                  is set, so only the checksum was compared, and that checksum
                  came from the same unverified release. Nothing proves this
                  release came from the project&apos;s release workflow.
                </p>
              </InlineAlert>
            )}
            {job.status === "completed" && (
              <InlineAlert tone="success">
                Update applied. Run{" "}
                <code className="font-mono text-xs px-1.5 py-0.5 rounded-md bg-background border border-border/60 text-foreground">
                  npm run build
                </code>
                , then restart your server process, to run the new version.
              </InlineAlert>
            )}
            {/* The most dangerous message this panel can show, and it used to
                wear the same quiet single-line callout as the success note
                above, in --severity-medium, a token that encodes how bad a
                scan FINDING is and has no meaning for an install state. Amber
                warning tokens, a heavier border, and a heading line, because
                the instruction that matters ("do not restart") has to survive
                being skimmed. */}
            {job.status === "failed" &&
              job.steps?.some(
                (s) => s.name === "copy" && s.status === "done",
              ) && (
                <InlineAlert
                  tone="warning"
                  title="Do not restart the server: this install is half-updated"
                >
                  <p className="mt-1 text-foreground/90">
                    Files were already copied onto this app&apos;s directory
                    before this step failed, so the on-disk source is now a mix
                    of old and new. Run &quot;Update now&quot; again first
                    (copying is safe to repeat) so the install actually
                    finishes, rather than restarting into a half-updated build.
                  </p>
                </InlineAlert>
              )}
            {job.status === "failed" && job.error && (
              <InlineAlert tone="error">
                <p className="wrap-break-word">{job.error}</p>
              </InlineAlert>
            )}

            {job.log?.length > 0 && (
              <ScrollArea className="h-56 rounded-lg border border-border/40 bg-muted/20">
                <pre className="p-3 text-xs font-mono whitespace-pre-wrap break-all text-muted-foreground">
                  {job.log.join("\n")}
                </pre>
              </ScrollArea>
            )}
          </CardContent>
        </Card>
      )}

      <ApplyUpdateDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        latest={status?.latest ?? null}
        hasPassword={meHasPassword(me)}
        onConfirm={startUpdate}
      />
    </div>
  );
}

/**
 * POST /api/v3/admin/updater/apply. An account with no password confirms
 * with a mailed code, which the server reads from its step-up cookie, so no
 * currentAdminPassword key is sent for it. The same goes for a second factor
 * by email; an authenticator code travels as totpCode.
 */
export function applyUpdateBody(
  currentAdminPassword: string | undefined,
  targetVersion: string,
  totpCode?: string,
) {
  return {
    ...(currentAdminPassword === undefined ? {} : { currentAdminPassword }),
    ...(totpCode === undefined ? {} : { totpCode }),
    targetVersion,
  };
}

/**
 * The gate in front of an update: the password or mailed code, then a second
 * factor, which the server asks for whatever ENFORCE_STAFF_2FA says.
 */
export function ApplyUpdateDialog({
  open,
  onOpenChange,
  latest,
  hasPassword,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  latest: string | null;
  hasPassword: boolean;
  onConfirm: (
    credentials: StaffSecondFactorCredentials,
  ) => Promise<StaffSecondFactorResult>;
}) {
  return (
    <StaffSecondFactorDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Apply update"
      description={`This downloads, verifies, and installs v${latest ?? "the latest release"} over this app's files, then runs npm ci and npm run db:migrate (backing up the database first). It does not build or restart the server; you do that yourself once it finishes.`}
      confirmLabel="Apply update"
      variant="destructive"
      hasPassword={hasPassword}
      onConfirm={onConfirm}
    />
  );
}
