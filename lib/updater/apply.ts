/**
 * Orchestrates a self-update: resolve the release -> download it and its two
 * signature bundles -> verify sha256sums.txt with cosign, then the tarball ->
 * check the tarball against the now-trusted sums -> extract -> fetch the
 * running release the same way, to tell the operator's files and edits from
 * the ones it shipped -> copy over a copy of the app, merging the operator's
 * config edits -> prune what the release dropped -> npm ci -> npm run build ->
 * back up the database -> npm run db:migrate -> the new version takes over
 * (lib/updater/stage.ts). Until that last step the running version is not
 * touched. Its database is, from db:migrate on, and a failure after that says so.
 *
 * An install that cannot be swapped (prepareStage says why) is updated in
 * place: backup first, then the same steps on the install folder itself,
 * without the build. The admin builds and restarts afterwards, and the last
 * log line says so.
 *
 * Every subprocess is spawned with an explicit argv array (see
 * lib/updater/exec.ts) and a bounded timeout. Verification fails closed: a
 * missing bundle, a bundle cosign rejects, a checksum mismatch and a host
 * without cosign all stop the update before anything is extracted. The one
 * way past cosign is the operator's own VULNRADAR_UPDATER_ALLOW_UNSIGNED, and
 * a job that took it is recorded as unsigned.
 */

import path from "node:path";
import { promises as fs } from "node:fs";
import {
  resolveRelease,
  findAsset,
  downloadReleaseAsset,
  type GithubRelease,
} from "@/lib/updater/github-release";
import { verifyChecksum } from "@/lib/updater/checksum";
import {
  isCosignAvailable,
  unsignedUpdatesAllowed,
  verifyCosignSignature,
} from "@/lib/updater/cosign";
import { commandAvailable, runCommand } from "@/lib/updater/exec";
import {
  copyTreeOverlay,
  pruneExtraneous,
} from "@/lib/updater/copy-with-excludes";
import {
  OPERATOR_EDITED_FILES,
  PROTECTED_NAMES,
  PROTECTED_PREFIXES,
  STRIP_PREFIXES,
} from "@/lib/updater/release-paths";
import { planOperatorEdits } from "@/lib/updater/operator-edits";
import { reapplyStartPort } from "@/lib/updater/preserve-start-port";
import { prepareStage } from "@/lib/updater/stage";
import { STAGE_DIR, UPDATER_DIR } from "@/lib/server/update-front.mjs";
import {
  appendLog,
  setStatus,
  setStep,
  setCosignResult,
  finishJob,
  type UpdaterStepStatus,
} from "@/lib/updater/job-store";
import {
  backUpBeforeUpdate,
  updateBackupSkipped,
} from "@/lib/backup/update-backup";
import { getSettings } from "@/lib/config/runtime-config";
import { APP_VERSION } from "@/lib/config/constants";
import { compareVersions } from "@/lib/updater/version-compare";

const MAX_TARBALL_BYTES = 200 * 1024 * 1024; // generous ceiling for a source-only tarball
const MAX_SMALL_ASSET_BYTES = 2 * 1024 * 1024; // sums file + cosign bundle are tiny

const NPM_MIGRATE_TIMEOUT_MS = 5 * 60 * 1000;
const BUILD_TIMEOUT_MS = 60 * 60 * 1000;
const TAR_EXTRACT_TIMEOUT_MS = 2 * 60 * 1000;

const SUMS_NAME = "sha256sums.txt";

export class UpdaterError extends Error {}

/**
 * Write an audit row. The job store keeps an update's outcome in memory only,
 * for twenty jobs and until the restart the update asks for, and an update
 * replaces code on the host. Imported when a row is written, so loading this
 * module does not load the database pool.
 */
function audit(write: (writer: typeof import("@/lib/audit/record")) => void) {
  void import("@/lib/audit/record").then(write).catch(() => {});
}

interface FetchHooks {
  step(name: string, status: UpdaterStepStatus, detail?: string): void;
  log(line: string): void;
}

/**
 * Downloads, verifies and extracts one release into `dir`, returning the root
 * of its source tree. Every release the updater can reach is signed: it
 * refuses to install one older than the running version, and every release
 * since v3.8.0 publishes both bundles, so a missing one is a stripped release,
 * never an old one.
 */
async function fetchVerifiedRelease(
  release: GithubRelease,
  dir: string,
  signing: { cosign: boolean },
  hooks: FetchHooks,
): Promise<string> {
  const tarballName = `vulnradar-${release.tagName}.tar.gz`;
  const names = [
    SUMS_NAME,
    `${SUMS_NAME}.cert`,
    tarballName,
    `${tarballName}.cert`,
  ];
  hooks.step("download", "running");
  const assets = names.map((name) => findAsset(release, name));
  const missing = names.filter((_, i) => !assets[i]);
  if (missing.length > 0) {
    throw new UpdaterError(
      `Release ${release.tagName} has no ${missing.join(", ")}. Every release is signed, so one without its files or signatures is not installed.`,
    );
  }
  hooks.log(`Downloading ${tarballName} (${assets[2]!.size} bytes)...`);
  const bufs = await Promise.all(
    assets.map((asset) =>
      downloadReleaseAsset(
        asset!,
        asset!.name === tarballName ? MAX_TARBALL_BYTES : MAX_SMALL_ASSET_BYTES,
      ),
    ),
  );
  // cosign and tar both operate on real files.
  await fs.mkdir(dir, { recursive: true });
  // turbopackIgnore: a download directory, not project files to trace.
  const files = names.map((name) =>
    path.join(/*turbopackIgnore: true*/ dir, name),
  );
  await Promise.all(files.map((file, i) => fs.writeFile(file, bufs[i])));
  const [sumsPath, sumsCertPath, tarballPath, tarballCertPath] = files;
  hooks.step("download", "done");

  // The sums file first: until its bundle verifies, every hash in it is just
  // text anyone who could replace a release asset could have written.
  hooks.step("signature", "running");
  if (signing.cosign) {
    for (const [bundlePath, blobPath] of [
      [sumsCertPath, sumsPath],
      [tarballCertPath, tarballPath],
    ]) {
      const result = await verifyCosignSignature({ bundlePath, blobPath });
      if (!result.ok) {
        throw new UpdaterError(
          `cosign signature verification failed for ${path.basename(blobPath)}: ${result.error}`,
        );
      }
    }
    hooks.step("signature", "done");
    hooks.log(`cosign verified ${SUMS_NAME} and ${tarballName}.`);
  } else {
    hooks.step(
      "signature",
      "skipped",
      "Unsigned: cosign is not installed and VULNRADAR_UPDATER_ALLOW_UNSIGNED is set, so nothing proves this release came from the release workflow.",
    );
    hooks.log(
      `WARNING: UNSIGNED. ${release.tagName} was not signature-checked: cosign is not installed and VULNRADAR_UPDATER_ALLOW_UNSIGNED=true. Its checksum comes from the same unverified release.`,
    );
  }

  hooks.step("checksum", "running");
  const checksum = verifyChecksum(
    bufs[2],
    bufs[0].toString("utf8"),
    tarballName,
  );
  if (!checksum.ok) {
    throw new UpdaterError(checksum.error || "Checksum verification failed.");
  }
  hooks.step("checksum", "done", `sha256:${checksum.actual}`);
  hooks.log(`Checksum OK: ${checksum.actual}`);

  hooks.step("extract", "running");
  if (!(await commandAvailable("tar", ["--version"]))) {
    throw new UpdaterError(
      "`tar` was not found on this host. Install it (e.g. `apk add tar` on Alpine, `apt-get install tar` on Debian/Ubuntu) and try again.",
    );
  }
  const extractDir = path.join(dir, "extracted");
  await fs.mkdir(extractDir, { recursive: true });
  const extractResult = await runCommand(
    "tar",
    ["-xzf", tarballPath, "-C", extractDir],
    {
      timeoutMs: TAR_EXTRACT_TIMEOUT_MS,
      onOutput: (chunk) => hooks.log(chunk.trimEnd()),
    },
  );
  if (extractResult.code !== 0) {
    throw new UpdaterError(
      `tar extraction failed (exit code ${extractResult.code}).`,
    );
  }
  const extractedEntries = await fs.readdir(extractDir, {
    withFileTypes: true,
  });
  const rootDirs = extractedEntries.filter((e) => e.isDirectory());
  if (rootDirs.length !== 1) {
    throw new UpdaterError(
      `Expected exactly one top-level directory in the release tarball, found ${rootDirs.length}.`,
    );
  }
  const sourceRoot = path.join(extractDir, rootDirs[0].name);
  hooks.step("extract", "done", rootDirs[0].name);
  return sourceRoot;
}

/**
 * Two releases, each a 15 MB archive and 55 MB unpacked (4.0.2), and the same
 * again for what npm and the build write before they replace the old files.
 */
const MIN_FREE_MB = 300;

/** Free space where `dir` is, or null when the host does not say. */
async function freeMegabytes(dir: string): Promise<number | null> {
  try {
    const { bavail, bsize } = await fs.statfs(dir);
    return Math.floor((bavail * bsize) / 1024 / 1024);
  } catch {
    return null;
  }
}

export async function runUpdateJob(
  jobId: string,
  targetVersion: string,
): Promise<void> {
  const log = (line: string) => appendLog(jobId, line);
  // Everything in it is of no use once the job has failed. After a swap it
  // belongs to the process in front, which clears it when it is done.
  let leftovers: string | null = null;
  // Which step was in flight when/if the catch block below fires. Every
  // "running" transition updates this, so an exception thrown mid-step
  // (network error, disk-full during the file copy, an unexpected
  // exit) always gets attributed to a real step name instead of leaving
  // that step stuck at "running" forever -- which is exactly what made
  // the admin UI's "don't restart, files are half-copied" warning
  // silently never fire on the one failure it exists to catch: a
  // mid-copy error had no explicit setStep(..., "failed", ...) of its
  // own, same as resolve-release/download/extract's non-exit-code
  // failure paths below.
  let currentStepName: string | null = null;
  let databaseNote = "";
  function startStep(name: string) {
    currentStepName = name;
    setStep(jobId, name, "running");
  }

  try {
    setStatus(jobId, "downloading");
    startStep("resolve-release");
    const release = await resolveRelease(targetVersion);
    if (!release) {
      throw new UpdaterError(
        `Could not find a GitHub release for "${targetVersion}".`,
      );
    }
    // Never install an older release over a newer one. The status panel
    // offers "Update now" whenever it is not up to date, and "not up to date"
    // included an install AHEAD of the latest published release (a build from
    // main, or a pre-release). Applying "latest" there overwrote the newer
    // code, ran the older release's npm ci over it, and ran its migrations
    // against a schema they did not write. Checked here, after resolving,
    // because "latest" names no version until GitHub answers.
    const releaseVersion = release.tagName.replace(/^v/, "");
    if (compareVersions(APP_VERSION, releaseVersion).status === "ahead") {
      throw new UpdaterError(
        `Release ${release.tagName} is older than the running v${APP_VERSION}; refusing to downgrade.`,
      );
    }
    setStep(jobId, "resolve-release", "done", release.tagName);
    log(`Resolved release ${release.tagName}`);

    // Before downloading anything: without cosign the release cannot be
    // verified, and only the operator can say to install it anyway.
    const signing = { cosign: await isCosignAvailable() };
    if (!signing.cosign && !unsignedUpdatesAllowed()) {
      startStep("signature");
      throw new UpdaterError(
        "cosign is not installed on this host, so the release's signature cannot be checked. Install cosign (https://docs.sigstore.dev/cosign/system_config/installation/) and try again, or set VULNRADAR_UPDATER_ALLOW_UNSIGNED=true in the environment to install releases unverified.",
      );
    }

    // Beside the install, not in os.tmpdir(): Pterodactyl gives /tmp 100 MB
    // and two unpacked releases need more. What a killed update left goes
    // first; only one update runs at a time.
    const installRoot = process.cwd();
    if (installRoot.endsWith(STAGE_DIR)) {
      throw new UpdaterError(
        "The last update is not finished: the app still runs from the folder it was built in. Restart it and try again.",
      );
    }
    const workRoot = path.join(
      /*turbopackIgnore: true*/ installRoot,
      UPDATER_DIR,
    );
    await fs.rm(workRoot, { recursive: true, force: true });
    await fs.mkdir(workRoot, { recursive: true });
    leftovers = workRoot;
    const freeMb = await freeMegabytes(workRoot);
    if (freeMb !== null && freeMb < MIN_FREE_MB) {
      startStep("download");
      throw new UpdaterError(
        `This server has ${freeMb} MB of free disk space and an update needs ${MIN_FREE_MB} MB. Free some space and try again. Nothing was changed.`,
      );
    }
    const workDir = await fs.mkdtemp(path.join(workRoot, "vulnradar-update-"));
    const sourceRoot = await fetchVerifiedRelease(
      release,
      path.join(workDir, "release"),
      signing,
      {
        log,
        step(name, status, detail) {
          if (status === "running") {
            if (name === "signature") setStatus(jobId, "verifying");
            if (name === "extract") setStatus(jobId, "extracting");
            startStep(name);
          } else {
            setStep(jobId, name, status, detail);
          }
          if (name === "signature" && status !== "running") {
            setCosignResult(jobId, status === "done" ? "verified" : "unsigned");
          }
          if (name === "signature" && status === "skipped") {
            audit((writer) =>
              writer.emitAuditEvent({
                event: "updater.signature_skipped",
                actorLabel: "updater",
                targetRef: jobId,
                metadata: {
                  jobId,
                  tag: release.tagName,
                  reason:
                    "cosign is not installed and VULNRADAR_UPDATER_ALLOW_UNSIGNED is set",
                },
              }),
            );
          }
        },
      },
    );
    log(`Extracted to ${sourceRoot}`);

    // The release running now, verified the same way: the only record of
    // which files in the install it shipped and what they said, so the prune
    // and the config merge below can leave the operator's own alone.
    startStep("previous-release");
    let previousRoot = sourceRoot;
    if (releaseVersion !== APP_VERSION) {
      const previous = await resolveRelease(APP_VERSION);
      if (!previous) {
        throw new UpdaterError(
          `Could not find the GitHub release for v${APP_VERSION}, the version running now. The update compares against it to keep your own files and edits, so it stopped before changing anything.`,
        );
      }
      previousRoot = await fetchVerifiedRelease(
        previous,
        path.join(workDir, "previous"),
        signing,
        { log, step() {} },
      );
    }
    setStep(jobId, "previous-release", "done", `v${APP_VERSION}`);

    setStatus(jobId, "installing");
    startStep("stage");
    const staged = await prepareStage(installRoot, [sourceRoot, previousRoot]);
    const stage = typeof staged === "string" ? null : staged;
    setStep(jobId, "stage", stage ? "done" : "skipped");
    if (typeof staged === "string")
      log(
        `Updating in place, and you build and restart afterwards, because ${staged}.`,
      );
    const appRoot = stage?.root ?? installRoot;

    startStep("local-edits");
    const edits = await planOperatorEdits({
      files: OPERATOR_EDITED_FILES,
      previousRoot,
      sourceRoot,
      appRoot,
      backupDir: path.join(installRoot, "backups", "updater"),
      label: `v${APP_VERSION}-to-${release.tagName}-${Date.now()}`,
    });
    for (const edit of edits) {
      log(
        `Kept your edits to ${edit.relPath}, merged into the release's copy. Your previous copy is at ${path.relative(installRoot, edit.backupPath)}.`,
      );
    }
    setStep(jobId, "local-edits", "done", `${edits.length} merged`);

    // The last moment before anything changes, so a backup that cannot be
    // taken leaves everything as it was.
    const backUp = async () => {
      startStep("backup");
      if (updateBackupSkipped()) {
        setStep(jobId, "backup", "skipped", "SKIP_UPDATE_BACKUP");
        log("SKIP_UPDATE_BACKUP is set: updating without a database backup.");
        return;
      }
      const backup = await backUpBeforeUpdate();
      if (!backup.ok) {
        throw new UpdaterError(
          `The database backup failed, so the update stopped before changing anything: ${backup.error}`,
        );
      }
      setStep(jobId, "backup", "done");
      log("Database backed up.");
    };
    if (!stage) await backUp();

    startStep("copy");

    // Read the CURRENT start script before the overlay copy below replaces
    // package.json wholesale, so a self-hoster's own customized port (most
    // commonly -p on a Pterodactyl-style host that assigns a fixed port)
    // can be reapplied afterward instead of silently reverting to the
    // release's own default. See preserve-start-port.ts's own comment for
    // why the actually-robust fix is a PORT env var, not this -- this is
    // the safety net for anyone who hasn't switched to that yet.
    let oldStartScript: string | undefined;
    try {
      const oldPkgRaw = await fs.readFile(
        path.join(appRoot, "package.json"),
        "utf8",
      );
      oldStartScript = JSON.parse(oldPkgRaw)?.scripts?.start;
    } catch {
      /* first run, or an unreadable/malformed package.json -- nothing to preserve */
    }

    const copyResult = await copyTreeOverlay(sourceRoot, appRoot, {
      excludeNames: PROTECTED_NAMES,
      excludePrefixes: [...PROTECTED_PREFIXES, ...STRIP_PREFIXES],
      overrides: new Map(edits.map((e) => [e.relPath, e.merged])),
    });
    setStep(jobId, "copy", "done", `${copyResult.filesCopied} files`);
    log(
      `Copied ${copyResult.filesCopied} files, created ${copyResult.dirsCreated} directories, skipped ${copyResult.skipped.length} excluded paths.`,
    );

    // Mirror pass: the overlay copy above only ever adds/overwrites, so a file
    // the new release DELETED (a renamed-away module, a dropped script) would
    // linger and break the next build -- exactly the stale-file failure this
    // fixes. pruneExtraneous removes destination files the running release
    // shipped and the new one does not, plus the STRIP paths above, while
    // never touching PROTECTED paths or a file of the operator's own.
    // Refuses to run against an empty source, so a failed extract can't wipe
    // the install.
    startStep("prune");
    const pruneResult = await pruneExtraneous(sourceRoot, appRoot, {
      protectedNames: PROTECTED_NAMES,
      protectedPrefixes: PROTECTED_PREFIXES,
      stripPrefixes: STRIP_PREFIXES,
      previousRoot,
      onDelete: (rel) => log(`Removed stale/unneeded path: ${rel}`),
    });
    setStep(
      jobId,
      "prune",
      "done",
      `${pruneResult.filesDeleted + pruneResult.dirsDeleted} removed`,
    );
    log(
      `Removed ${pruneResult.filesDeleted} stale files and ${pruneResult.dirsDeleted} directories no longer in the release.`,
    );

    // Reapply a customized start-script port the copy above just
    // overwrote, unless the new release's own start script already
    // specifies one (a real new default always wins over restoring the
    // old value). A 3.9.x `next start -p 8080` becomes `node server.mjs
    // -p 8080`, and server.mjs takes -p the way `next start` did.
    try {
      const pkgPath = path.join(appRoot, "package.json");
      const pkgRaw = await fs.readFile(pkgPath, "utf8");
      const pkg = JSON.parse(pkgRaw);
      const { script, preservedPort } = reapplyStartPort(
        oldStartScript,
        pkg.scripts?.start ?? "node server.mjs",
      );
      if (preservedPort) {
        pkg.scripts.start = script;
        await fs.writeFile(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
        log(
          `Reapplied custom start port -p ${preservedPort} (the update would otherwise have reverted it to the release default).`,
        );
      }
    } catch (err) {
      log(
        `Could not check for a custom start-script port to preserve (non-fatal): ${err instanceof Error ? err.message : err}`,
      );
    }

    const { UPDATER_NPM_CI_TIMEOUT_MS: npmCiTimeoutMs } = await getSettings([
      "UPDATER_NPM_CI_TIMEOUT_MS",
    ] as const);

    // --include=dev: this process runs with NODE_ENV=production, under which
    // npm leaves devDependencies out, and the `npm run build` that comes next
    // needs them (TypeScript, Tailwind). db:migrate below keeps the
    // environment as it is.
    startStep("npm-ci");
    log(
      "Installing dependencies, dev dependencies included, because the build needs them.",
    );
    const ciResult = await runCommand("npm", ["ci", "--include=dev"], {
      cwd: appRoot,
      timeoutMs: npmCiTimeoutMs,
      expendable: true,
      onOutput: (chunk) => log(chunk.trimEnd()),
    });
    if (ciResult.code !== 0) {
      setStep(jobId, "npm-ci", "failed", `exit ${ciResult.code}`);
      throw new UpdaterError(
        `npm ci failed (exit code ${ciResult.code}${ciResult.timedOut ? ", timed out" : ""}).`,
      );
    }
    setStep(jobId, "npm-ci", "done");

    if (stage) {
      setStatus(jobId, "building");
      startStep("build");
      const build = await runCommand("npm", ["run", "build"], {
        cwd: appRoot,
        timeoutMs: BUILD_TIMEOUT_MS,
        expendable: true,
        // What the running server set for itself is not for the build.
        env: Object.fromEntries(
          Object.entries(process.env).filter(
            ([name]) => !/^(?:__NEXT|NEXT_RUNTIME|TURBOPACK)/.test(name),
          ),
        ) as NodeJS.ProcessEnv,
        onOutput: (chunk) => log(chunk.trimEnd()),
      });
      if (build.code !== 0) {
        throw new UpdaterError(
          `npm run build failed (exit code ${build.code}${build.timedOut ? ", timed out" : ""}). The version you have keeps running and nothing was changed.`,
        );
      }
      setStep(jobId, "build", "done");
      await stage.complete();
      await backUp();
    }

    setStatus(jobId, "migrating");
    startStep("db-migrate");
    databaseNote = updateBackupSkipped()
      ? " The database may already have the changes of the new version."
      : " The database may already have the changes of the new version. The backup made right before them has the state it was in.";
    // --yes: explicit, not just relying on this spawned child having no
    // TTY (true, but implicit) -- migrate.mjs's interactive prompts
    // (database picker, target version, destructive-step confirmation)
    // would otherwise hang until NPM_MIGRATE_TIMEOUT_MS and always fail
    // this step. See _lib.prompts.mjs's NON_INTERACTIVE for exactly what
    // this does and doesn't auto-answer -- a downgrade still always
    // refuses to run unattended.
    const migrateResult = await runCommand(
      "npm",
      ["run", "db:migrate", "--", "--yes"],
      {
        cwd: appRoot,
        timeoutMs: NPM_MIGRATE_TIMEOUT_MS,
        onOutput: (chunk) => log(chunk.trimEnd()),
      },
    );
    if (migrateResult.code !== 0) {
      setStep(jobId, "db-migrate", "failed", `exit ${migrateResult.code}`);
      throw new UpdaterError(
        `npm run db:migrate failed (exit code ${migrateResult.code}${migrateResult.timedOut ? ", timed out" : ""}).`,
      );
    }
    setStep(jobId, "db-migrate", "done");

    if (stage) {
      setStatus(jobId, "switching");
      startStep("switch");
      await fs.rm(workDir, { recursive: true, force: true });
      await stage.swap();
      leftovers = null;
      setStep(jobId, "switch", "done");
      log(`${release.tagName} is running. There is nothing left to do.`);
    } else {
      log(
        `Update to ${release.tagName} applied: files updated, dependencies installed, database migrated. Run \`npm run build\`, then restart your server process, to finish.`,
      );
    }
    finishJob(jobId, "completed");
    audit((writer) =>
      writer.emitAuditEvent({
        event: "updater.completed",
        actorLabel: "updater",
        targetRef: jobId,
        metadata: { jobId, from: APP_VERSION, to: releaseVersion },
      }),
    );
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    const message = databaseNote
      ? `${why.replace(/\.$/, "")}.${databaseNote}`
      : why;
    if (currentStepName) {
      setStep(jobId, currentStepName, "failed", message);
      if (currentStepName === "signature") setCosignResult(jobId, "failed");
    }
    appendLog(jobId, `ERROR: ${message}`);
    finishJob(jobId, "failed", message);
    const step: string = currentStepName ?? "unknown";
    audit((writer) =>
      writer.emitAuditEvent({
        event: "updater.failed",
        actorLabel: "updater",
        targetRef: jobId,
        metadata: { jobId, step, error: message },
      }),
    );
  } finally {
    if (leftovers)
      await fs.rm(leftovers, { recursive: true, force: true }).catch(() => {});
  }
}
