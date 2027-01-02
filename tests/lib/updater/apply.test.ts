/**
 * Tests for lib/updater/apply.ts, the self-update orchestrator.
 *
 * This is the most destructive privileged path in the product: it runs release
 * code on the host, DELETES files from the live install directory
 * (pruneExtraneous), and runs `npm ci` plus a migration against the production
 * database. The primitives around it are well covered (checksum, cosign,
 * copy-with-excludes, version-compare) but nothing covered the ORCHESTRATION:
 * that a bad checksum or a bad signature aborts BEFORE anything is copied, and
 * that the protect/strip lists pruneExtraneous is driven with are actually the
 * ones intended. Dropping "backups" or "uploads" from PROTECTED_PREFIXES in a
 * refactor would permanently delete a self-hoster's database backups or
 * uploaded avatars on their next update, and broke no test.
 *
 * The signature cases are the fail-open ones: a release with its .cert asset
 * deleted installed as "skipped", the checksum came from a sums file nothing
 * had verified, and a host without cosign installed whatever it downloaded.
 *
 * Everything with a side effect is mocked at the module boundary: GitHub, the
 * filesystem, subprocess execution, and the copy/prune primitives. The real
 * job-store runs, so step/status transitions are asserted against real state.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { APP_VERSION } from "@/lib/config/constants";

const mockResolveRelease = vi.fn();
const mockDownloadReleaseAsset = vi.fn();
vi.mock("@/lib/updater/github-release", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/updater/github-release")>()),
  resolveRelease: (...a: unknown[]) => mockResolveRelease(...a),
  downloadReleaseAsset: (...a: unknown[]) => mockDownloadReleaseAsset(...a),
}));

const mockVerifyChecksum = vi.fn();
vi.mock("@/lib/updater/checksum", () => ({
  verifyChecksum: (...a: unknown[]) => mockVerifyChecksum(...a),
}));

const mockVerifyCosign = vi.fn();
const mockCosignAvailable = vi.fn();
vi.mock("@/lib/updater/cosign", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/updater/cosign")>()),
  verifyCosignSignature: (...a: unknown[]) => mockVerifyCosign(...a),
  isCosignAvailable: () => mockCosignAvailable(),
}));

const mockRunCommand = vi.fn();
const mockCommandAvailable = vi.fn();
vi.mock("@/lib/updater/exec", () => ({
  runCommand: (...a: unknown[]) => mockRunCommand(...a),
  commandAvailable: (...a: unknown[]) => mockCommandAvailable(...a),
}));

const mockCopyTreeOverlay = vi.fn();
const mockPruneExtraneous = vi.fn();
vi.mock("@/lib/updater/copy-with-excludes", () => ({
  copyTreeOverlay: (...a: unknown[]) => mockCopyTreeOverlay(...a),
  pruneExtraneous: (...a: unknown[]) => mockPruneExtraneous(...a),
}));

vi.mock("@/lib/config/runtime-config", () => ({
  getSettings: async () => ({ UPDATER_NPM_CI_TIMEOUT_MS: 60_000 }),
}));

const audit = vi.hoisted(() => ({ emitAuditEvent: vi.fn() }));
vi.mock("@/lib/audit/record", () => audit);

const backups = vi.hoisted(() => ({
  backUpBeforeUpdate: vi.fn(),
  updateBackupSkipped: vi.fn(),
}));
vi.mock("@/lib/backup/update-backup", () => backups);

const mockPrepareStage = vi.fn();
vi.mock("@/lib/updater/stage", () => ({
  prepareStage: (...a: unknown[]) => mockPrepareStage(...a),
}));

const mockReadFile = vi.fn();
const mockWriteFile = vi.fn();
const mockStatfs = vi.fn();
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    promises: {
      mkdtemp: vi.fn(async () => "/tmp/vulnradar-update-test"),
      writeFile: (...a: unknown[]) => mockWriteFile(...a),
      mkdir: vi.fn(async () => undefined),
      readdir: vi.fn(async () => [
        { name: "vulnradar-v9.9.9", isDirectory: () => true },
      ]),
      readFile: (...a: unknown[]) => mockReadFile(...a),
      rm: vi.fn(async () => undefined),
      statfs: (...a: unknown[]) => mockStatfs(...a),
    },
  };
});

const { runUpdateJob } = await import("@/lib/updater/apply");
const { createJob, getJob, __resetForTests } =
  await import("@/lib/updater/job-store");

const ALL_ASSETS = (tag: string) => [
  `vulnradar-${tag}.tar.gz`,
  `vulnradar-${tag}.tar.gz.cert`,
  "sha256sums.txt",
  "sha256sums.txt.cert",
];

function release(tag = "v9.9.9", names = ALL_ASSETS(tag)) {
  return {
    tagName: tag,
    assets: names.map((name) => ({ name, size: 64 })),
  };
}

/** Which tree a path read by the job belongs to. */
function treeOf(file: string): "release" | "previous" | "install" {
  const posix = file.split("\\").join("/");
  if (posix.includes("/vulnradar-update-test/release/")) return "release";
  if (posix.includes("/vulnradar-update-test/previous/")) return "previous";
  return "install";
}

/** The happy path, with every gate passing. Individual tests override one. */
function installHappyPath() {
  // The target, and then the running version, fetched to compare against.
  mockResolveRelease.mockImplementation(async (v: string) =>
    v === APP_VERSION ? release(`v${APP_VERSION}`) : release(),
  );
  mockDownloadReleaseAsset.mockResolvedValue(Buffer.from("payload"));
  mockVerifyChecksum.mockReturnValue({ ok: true, actual: "abc123" });
  mockCosignAvailable.mockResolvedValue(true);
  mockVerifyCosign.mockResolvedValue({ ok: true });
  mockCommandAvailable.mockResolvedValue(true);
  mockRunCommand.mockResolvedValue({ code: 0, timedOut: false });
  mockReadFile.mockResolvedValue(
    JSON.stringify({ scripts: { start: "node server.mjs" } }),
  );
  mockWriteFile.mockResolvedValue(undefined);
  mockPrepareStage.mockResolvedValue("this test updates in place");
  mockStatfs.mockResolvedValue({ bavail: 1_000_000, bsize: 4096 });
  mockCopyTreeOverlay.mockResolvedValue({
    filesCopied: 10,
    dirsCreated: 2,
    skipped: [],
  });
  mockPruneExtraneous.mockResolvedValue({ filesDeleted: 1, dirsDeleted: 0 });
  backups.backUpBeforeUpdate.mockResolvedValue({ ok: true });
  backups.updateBackupSkipped.mockReturnValue(false);
}

beforeEach(() => {
  vi.stubEnv("VULNRADAR_UPDATER_ALLOW_UNSIGNED", "");
  __resetForTests();
  vi.clearAllMocks();
  installHappyPath();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

/** Nothing was extracted, copied, pruned, installed or migrated. */
function expectNothingInstalled() {
  expect(mockRunCommand).not.toHaveBeenCalled();
  expect(mockCopyTreeOverlay).not.toHaveBeenCalled();
  expect(mockPruneExtraneous).not.toHaveBeenCalled();
}

describe("runUpdateJob: signatures fail closed", () => {
  it("fails before extract when the tarball's .cert is missing", async () => {
    mockResolveRelease.mockResolvedValue(
      release("v9.9.9", ["vulnradar-v9.9.9.tar.gz", "sha256sums.txt"]),
    );
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    const finished = getJob(job.id)!;
    expect(finished.status).toBe("failed");
    expect(finished.error).toContain("vulnradar-v9.9.9.tar.gz.cert");
    expect(finished.steps.some((s) => s.name === "extract")).toBe(false);
    expect(mockDownloadReleaseAsset).not.toHaveBeenCalled();
    expectNothingInstalled();
  });

  it("fails when sha256sums.txt.cert is missing, even with the tarball's .cert there", async () => {
    mockResolveRelease.mockResolvedValue(
      release(
        "v9.9.9",
        ALL_ASSETS("v9.9.9").filter((n) => n !== "sha256sums.txt.cert"),
      ),
    );
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    const finished = getJob(job.id)!;
    expect(finished.status).toBe("failed");
    expect(finished.error).toContain("sha256sums.txt.cert");
    expectNothingInstalled();
  });

  it("verifies the sums bundle first, and a bad one fails before any hash is trusted", async () => {
    mockVerifyCosign.mockImplementation(
      async ({ bundlePath }: { bundlePath: string }) =>
        bundlePath.endsWith("sha256sums.txt.cert")
          ? { ok: false, error: "none of the expected identities matched" }
          : { ok: true },
    );
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    expect(mockVerifyCosign).toHaveBeenCalledTimes(1);
    const first = mockVerifyCosign.mock.calls[0][0] as {
      bundlePath: string;
      blobPath: string;
    };
    expect(first.bundlePath).toMatch(/sha256sums\.txt\.cert$/);
    expect(first.blobPath).toMatch(/sha256sums\.txt$/);
    expect(mockVerifyChecksum).not.toHaveBeenCalled();
    const finished = getJob(job.id)!;
    expect(finished.status).toBe("failed");
    expect(finished.cosignVerified).toBe("failed");
    expect(finished.steps.find((s) => s.name === "signature")?.status).toBe(
      "failed",
    );
    expectNothingInstalled();
  });

  it("aborts on a bad tarball signature without copying or pruning", async () => {
    mockVerifyCosign.mockImplementation(
      async ({ bundlePath }: { bundlePath: string }) =>
        bundlePath.endsWith(".tar.gz.cert")
          ? { ok: false, error: "signature does not match" }
          : { ok: true },
    );
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    const finished = getJob(job.id)!;
    expect(finished.status).toBe("failed");
    expect(finished.error).toContain("signature");
    expect(mockVerifyChecksum).not.toHaveBeenCalled();
    expectNothingInstalled();
  });

  it("refuses to install anything when cosign is missing and unsigned updates are not allowed", async () => {
    mockCosignAvailable.mockResolvedValue(false);
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    const finished = getJob(job.id)!;
    expect(finished.status).toBe("failed");
    expect(finished.error).toContain("VULNRADAR_UPDATER_ALLOW_UNSIGNED");
    expect(mockDownloadReleaseAsset).not.toHaveBeenCalled();
    expect(mockVerifyCosign).not.toHaveBeenCalled();
    expectNothingInstalled();
  });

  it("proceeds without cosign only on the explicit setting, and records the update as unsigned", async () => {
    mockCosignAvailable.mockResolvedValue(false);
    vi.stubEnv("VULNRADAR_UPDATER_ALLOW_UNSIGNED", "true");
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    const finished = getJob(job.id)!;
    expect(finished.status).toBe("completed");
    expect(finished.cosignVerified).toBe("unsigned");
    const signature = finished.steps.find((s) => s.name === "signature")!;
    expect(signature.status).toBe("skipped");
    expect(signature.detail).toMatch(/^Unsigned/);
    expect(finished.log.some((l) => l.startsWith("WARNING: UNSIGNED"))).toBe(
      true,
    );
    expect(mockVerifyCosign).not.toHaveBeenCalled();
  });

  it("records a signed update as verified, both bundles of both releases checked", async () => {
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    const finished = getJob(job.id)!;
    expect(finished.status).toBe("completed");
    expect(finished.cosignVerified).toBe("verified");
    // The target, then the running release: sums bundle, then tarball bundle.
    const bundles = mockVerifyCosign.mock.calls.map((c) =>
      (c[0] as { bundlePath: string }).bundlePath.split(/[\\/]/).pop(),
    );
    expect(bundles).toEqual([
      "sha256sums.txt.cert",
      "vulnradar-v9.9.9.tar.gz.cert",
      "sha256sums.txt.cert",
      `vulnradar-v${APP_VERSION}.tar.gz.cert`,
    ]);
  });
});

describe("runUpdateJob: verification gates run before anything is written", () => {
  it("aborts on a checksum mismatch without copying or pruning a single file", async () => {
    mockVerifyChecksum.mockReturnValue({
      ok: false,
      error: "sha256 mismatch for vulnradar-v9.9.9.tar.gz",
    });
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    expectNothingInstalled();
    const finished = getJob(job.id)!;
    expect(finished.status).toBe("failed");
    expect(finished.error).toContain("sha256 mismatch");
  });

  it("aborts when the release has no tarball asset", async () => {
    mockResolveRelease.mockResolvedValue({
      tagName: "v9.9.9",
      assets: [{ name: "sha256sums.txt", size: 64 }],
    });
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    expect(mockDownloadReleaseAsset).not.toHaveBeenCalled();
    expect(getJob(job.id)!.status).toBe("failed");
  });

  it("refuses to install a release older than the running version", async () => {
    mockResolveRelease.mockResolvedValue(release("v0.0.1"));
    const job = createJob("latest", 1)!;

    await runUpdateJob(job.id, "latest");

    expect(getJob(job.id)!.status).toBe("failed");
    expect(getJob(job.id)!.error).toContain("refusing to downgrade");
    expect(mockDownloadReleaseAsset).not.toHaveBeenCalled();
    expect(mockCopyTreeOverlay).not.toHaveBeenCalled();
  });

  it("stops before downloading when the disk is nearly full", async () => {
    mockStatfs.mockResolvedValue({ bavail: 25_600, bsize: 4096 });
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    expect(getJob(job.id)!.status).toBe("failed");
    expect(getJob(job.id)!.error).toContain("100 MB of free disk space");
    expect(mockDownloadReleaseAsset).not.toHaveBeenCalled();
    expectNothingInstalled();
  });

  it("goes ahead when the host cannot say how much space is free", async () => {
    mockStatfs.mockRejectedValue(new Error("ENOSYS"));
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    expect(getJob(job.id)!.status).toBe("completed");
  });

  it("aborts when no release matches the requested version", async () => {
    mockResolveRelease.mockResolvedValue(null);
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    expect(getJob(job.id)!.status).toBe("failed");
    expect(getJob(job.id)!.error).toContain("v9.9.9");
  });

  it("stops before copying when the running version's release cannot be found", async () => {
    // Without it nothing says which files are the operator's own.
    mockResolveRelease.mockImplementation(async (v: string) =>
      v === APP_VERSION ? null : release(),
    );
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    const finished = getJob(job.id)!;
    expect(finished.status).toBe("failed");
    expect(finished.error).toContain(`v${APP_VERSION}`);
    expect(mockCopyTreeOverlay).not.toHaveBeenCalled();
    expect(mockPruneExtraneous).not.toHaveBeenCalled();
  });
});

describe("runUpdateJob: the destructive prune is driven with the intended lists", () => {
  // These assertions pin the lists on purpose. pruneExtraneous DELETES from the
  // live install directory, so removing an entry here is a data-loss bug that
  // otherwise breaks nothing visible.
  const PROTECTED_NAMES = ["node_modules", ".git"];
  const PROTECTED_PREFIXES = [
    ".next",
    "data",
    "backups",
    ".npm",
    ".cache",
    "logs",
    "uploads",
    "public/local",
  ];
  const STRIP_PREFIXES = [
    "tests",
    "vitest.config.ts",
    "extension",
    "cli",
    ".github",
    ".claude",
    "audits",
    ".gitleaks.toml",
    ".gitleaksignore",
    ".grype.yaml",
    ".hadolint.yaml",
    "eslint.config.mjs",
    ".oxlintrc.json",
    ".prettierignore",
    "components.json",
    "Dockerfile",
    ".dockerignore",
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "CONTRIBUTING.md",
    "CODE_OF_CONDUCT.md",
    "SECURITY-POSTURE.md",
    "STYLE.md",
  ];

  it("passes exactly the protected and strip lists to pruneExtraneous, and the previous release", async () => {
    const job = createJob("v9.9.9", 1)!;
    await runUpdateJob(job.id, "v9.9.9");

    expect(mockPruneExtraneous).toHaveBeenCalledTimes(1);
    const opts = mockPruneExtraneous.mock.calls[0][2] as {
      protectedNames: string[];
      protectedPrefixes: string[];
      stripPrefixes: string[];
      previousRoot: string;
    };
    expect(opts.protectedNames).toEqual(PROTECTED_NAMES);
    expect(opts.protectedPrefixes).toEqual(PROTECTED_PREFIXES);
    expect(opts.stripPrefixes).toEqual(STRIP_PREFIXES);
    expect(treeOf(`${opts.previousRoot}/x`)).toBe("previous");
    expect(treeOf(`${mockPruneExtraneous.mock.calls[0][0]}/x`)).toBe("release");
  });

  it("excludes every protected AND strip path from the overlay copy too", async () => {
    const job = createJob("v9.9.9", 1)!;
    await runUpdateJob(job.id, "v9.9.9");

    const opts = mockCopyTreeOverlay.mock.calls[0][2] as {
      excludeNames: string[];
      excludePrefixes: string[];
    };
    expect(opts.excludeNames).toEqual(PROTECTED_NAMES);
    for (const p of [...PROTECTED_PREFIXES, ...STRIP_PREFIXES]) {
      expect(opts.excludePrefixes).toContain(p);
    }
  });

  it("copies before it prunes, never the other way round", async () => {
    const order: string[] = [];
    mockCopyTreeOverlay.mockImplementation(async () => {
      order.push("copy");
      return { filesCopied: 1, dirsCreated: 0, skipped: [] };
    });
    mockPruneExtraneous.mockImplementation(async () => {
      order.push("prune");
      return { filesDeleted: 0, dirsDeleted: 0 };
    });
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    expect(order).toEqual(["copy", "prune"]);
  });
});

describe("runUpdateJob: the operator's config-values.ts", () => {
  const CONFIG = "lib/config/config-values.ts";
  const lines = (...l: string[]) => l.join("\n") + "\n";

  function configFiles(files: Record<string, string>) {
    mockReadFile.mockImplementation(async (file: string) => {
      const posix = file.split("\\").join("/");
      if (posix.endsWith(CONFIG)) return files[treeOf(posix)];
      return JSON.stringify({ scripts: { start: "node server.mjs" } });
    });
  }

  it("carries the operator's edit into the release's copy and backs the old one up", async () => {
    configFiles({
      previous: lines('NAME = "VulnRadar"', "x", "y", 'VERSION = "4.0.0"'),
      install: lines('NAME = "Acme Scan"', "x", "y", 'VERSION = "4.0.0"'),
      release: lines('NAME = "VulnRadar"', "x", "y", 'VERSION = "9.9.9"'),
    });
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    expect(getJob(job.id)!.status).toBe("completed");
    const overrides = (
      mockCopyTreeOverlay.mock.calls[0][2] as {
        overrides: Map<string, string>;
      }
    ).overrides;
    expect(overrides.get(CONFIG)).toBe(
      lines('NAME = "Acme Scan"', "x", "y", 'VERSION = "9.9.9"'),
    );
    const backup = mockWriteFile.mock.calls.find(([p]) =>
      String(p).split("\\").join("/").includes("/backups/updater/"),
    );
    expect(backup?.[1]).toBe(
      lines('NAME = "Acme Scan"', "x", "y", 'VERSION = "4.0.0"'),
    );
    expect(String(backup?.[0])).toMatch(/\.bak$/);
  });

  it("stops before copying when the edit and the release change the same line", async () => {
    configFiles({
      previous: lines('VERSION = "4.0.0"'),
      install: lines('VERSION = "4.0.0-acme"'),
      release: lines('VERSION = "9.9.9"'),
    });
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    const finished = getJob(job.id)!;
    expect(finished.status).toBe("failed");
    expect(finished.error).toContain(CONFIG);
    expect(finished.error).toContain("backups/updater/");
    expect(mockCopyTreeOverlay).not.toHaveBeenCalled();
    expect(mockPruneExtraneous).not.toHaveBeenCalled();
    // Not "copy": the UI warns about half-copied files when copy fails.
    expect(finished.steps.find((s) => s.name === "copy")).toBeUndefined();
  });

  it("installs the release's copy untouched when the operator never edited it", async () => {
    configFiles({
      previous: lines('VERSION = "4.0.0"'),
      install: lines('VERSION = "4.0.0"'),
      release: lines('VERSION = "9.9.9"'),
    });
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    const overrides = (
      mockCopyTreeOverlay.mock.calls[0][2] as {
        overrides: Map<string, string>;
      }
    ).overrides;
    expect(overrides.size).toBe(0);
  });
});

describe("runUpdateJob: the database backup", () => {
  it("backs up before the first file is copied, whatever the release changes", async () => {
    const job = createJob("v9.9.9", 1)!;
    await runUpdateJob(job.id, "v9.9.9");

    expect(backups.backUpBeforeUpdate).toHaveBeenCalledTimes(1);
    expect(backups.backUpBeforeUpdate.mock.invocationCallOrder[0]).toBeLessThan(
      mockCopyTreeOverlay.mock.invocationCallOrder[0],
    );
    expect(getJob(job.id)!.status).toBe("completed");
  });

  it("changes nothing when the backup fails, and says why", async () => {
    backups.backUpBeforeUpdate.mockResolvedValue({
      ok: false,
      error: "No space left on device",
    });
    const job = createJob("v9.9.9", 1)!;
    await runUpdateJob(job.id, "v9.9.9");

    const finished = getJob(job.id)!;
    expect(finished.status).toBe("failed");
    expect(finished.error).toContain("No space left on device");
    expect(finished.steps.find((s) => s.name === "backup")?.status).toBe(
      "failed",
    );
    expect(mockCopyTreeOverlay).not.toHaveBeenCalled();
    expect(mockPruneExtraneous).not.toHaveBeenCalled();
  });

  it("goes on without one only when told to, and shows the step as skipped", async () => {
    backups.updateBackupSkipped.mockReturnValue(true);
    const job = createJob("v9.9.9", 1)!;
    await runUpdateJob(job.id, "v9.9.9");

    const finished = getJob(job.id)!;
    expect(backups.backUpBeforeUpdate).not.toHaveBeenCalled();
    expect(finished.status).toBe("completed");
    expect(finished.steps.find((s) => s.name === "backup")?.status).toBe(
      "skipped",
    );
  });
});

describe("runUpdateJob: install and migrate", () => {
  it("runs npm ci then the migration, and completes", async () => {
    const job = createJob("v9.9.9", 1)!;
    await runUpdateJob(job.id, "v9.9.9");

    const commands = mockRunCommand.mock.calls
      .map(([cmd, args]) => `${cmd} ${(args as string[]).join(" ")}`)
      .filter((c) => c.startsWith("npm"));
    expect(commands).toEqual([
      "npm ci --include=dev",
      "npm run db:migrate -- --yes",
    ]);
    // Deliberately no build: the module comment explains the admin builds and
    // restarts themselves afterward.
    expect(getJob(job.id)!.status).toBe("completed");
  });

  it("installs devDependencies under NODE_ENV=production, because the build needs them, and migrates as production", async () => {
    // npm omits devDependencies when NODE_ENV is production, which is what a
    // running server has, and then `npm run build` has no TypeScript.
    vi.stubEnv("NODE_ENV", "production");
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    const ci = mockRunCommand.mock.calls.find(
      ([cmd, args]) => cmd === "npm" && (args as string[])[0] === "ci",
    )!;
    expect(ci[1]).toContain("--include=dev");
    const migrate = mockRunCommand.mock.calls.find(([, args]) =>
      (args as string[]).includes("db:migrate"),
    )!;
    const migrateEnv = (migrate[2] as { env?: NodeJS.ProcessEnv }).env;
    expect(migrateEnv?.NODE_ENV ?? process.env.NODE_ENV).toBe("production");
    expect(
      getJob(job.id)!.log.some((l) =>
        /dev dependencies .*build needs them/i.test(l),
      ),
    ).toBe(true);
  });

  it("fails the job when npm ci exits non-zero, before the migration runs", async () => {
    mockRunCommand.mockImplementation(async (cmd: string, args: string[]) => {
      if (cmd === "npm" && args[0] === "ci")
        return { code: 1, timedOut: false };
      return { code: 0, timedOut: false };
    });
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    const ran = mockRunCommand.mock.calls.map(
      ([cmd, args]) => `${cmd} ${(args as string[]).join(" ")}`,
    );
    expect(ran).not.toContain("npm run db:migrate -- --yes");
    expect(getJob(job.id)!.status).toBe("failed");
  });

  it("fails the job when the database migration exits non-zero", async () => {
    mockRunCommand.mockImplementation(async (cmd: string, args: string[]) => {
      if (args.includes("db:migrate")) return { code: 3, timedOut: false };
      return { code: 0, timedOut: false };
    });
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    const finished = getJob(job.id)!;
    expect(finished.status).toBe("failed");
    expect(finished.error).toContain("db:migrate");
    expect(finished.steps.find((s) => s.name === "db-migrate")?.status).toBe(
      "failed",
    );
  });

  it("aborts before touching the install directory when tar is missing", async () => {
    mockCommandAvailable.mockResolvedValue(false);
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    expect(mockCopyTreeOverlay).not.toHaveBeenCalled();
    expect(getJob(job.id)!.error).toContain("tar");
  });

  it("attributes a mid-step throw to the step that was in flight", async () => {
    // Without this the admin UI's "don't restart, files are half-copied"
    // warning never fires: the step stays stuck at "running".
    mockCopyTreeOverlay.mockRejectedValue(new Error("ENOSPC: disk full"));
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    const finished = getJob(job.id)!;
    expect(finished.status).toBe("failed");
    const copyStep = finished.steps.find((s) => s.name === "copy");
    expect(copyStep?.status).toBe("failed");
    expect(copyStep?.detail).toContain("ENOSPC");
  });
});

describe("runUpdateJob: an install that can swap itself", () => {
  const order: string[] = [];
  const stage = {
    root: "/app/.cache/updater/stage",
    complete: async () => void order.push("complete"),
    swap: vi.fn(),
  };
  const failAt = (step: string) =>
    mockRunCommand.mockImplementation(async (cmd: string, args: string[]) => {
      if (cmd === "npm") order.push(args.join(" "));
      return { code: args.includes(step) ? 1 : 0, timedOut: false };
    });

  beforeEach(() => {
    order.length = 0;
    mockPrepareStage.mockResolvedValue(stage);
    stage.swap.mockImplementation(async () => void order.push("swap"));
    backups.backUpBeforeUpdate.mockImplementation(async () => {
      order.push("backup");
      return { ok: true };
    });
    failAt("nothing");
  });

  it("builds in the copy, and only then touches the database and swaps", async () => {
    const job = createJob("v9.9.9", 1)!;
    await runUpdateJob(job.id, "v9.9.9");

    expect(order).toEqual([
      "ci --include=dev",
      "run build",
      "complete",
      "backup",
      "run db:migrate -- --yes",
      "swap",
    ]);
    expect(mockCopyTreeOverlay.mock.calls[0]![1]).toBe(stage.root);
    expect(mockPruneExtraneous.mock.calls[0]![1]).toBe(stage.root);
    for (const [cmd, , options] of mockRunCommand.mock.calls)
      if (cmd === "npm") expect(options.cwd).toBe(stage.root);
    expect(getJob(job.id)!.status).toBe("completed");
  });

  it("does not hand the running server's own variables to the build", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("__NEXT_PRIVATE_ORIGIN", "http://localhost:3000");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://example.test");
    const job = createJob("v9.9.9", 1)!;
    await runUpdateJob(job.id, "v9.9.9");

    const build = mockRunCommand.mock.calls.find(([, args]) =>
      (args as string[]).includes("build"),
    )!;
    expect(build[2].env).not.toHaveProperty("NEXT_RUNTIME");
    expect(build[2].env).not.toHaveProperty("__NEXT_PRIVATE_ORIGIN");
    expect(build[2].env.NEXT_PUBLIC_APP_URL).toBe("https://example.test");
  });

  it("leaves the database and the running version alone when the build fails", async () => {
    failAt("build");
    const job = createJob("v9.9.9", 1)!;
    await runUpdateJob(job.id, "v9.9.9");

    expect(order).toEqual(["ci --include=dev", "run build"]);
    expect(getJob(job.id)!.error).toMatch(/keeps running and nothing was/);
  });

  it("fails, and says why, when the new version does not start", async () => {
    stage.swap.mockRejectedValue(new Error("it stopped (1)"));
    const job = createJob("v9.9.9", 1)!;
    await runUpdateJob(job.id, "v9.9.9");

    const done = getJob(job.id)!;
    expect(done.status).toBe("failed");
    expect(done.steps.find((s) => s.name === "switch")).toMatchObject({
      status: "failed",
      detail: expect.stringMatching(/^it stopped \(1\)\. The database may/),
    });
  });
});

describe("runUpdateJob: the 3.9.x start script under a release that runs server.mjs", () => {
  function startScripts(old: string, next: string) {
    let copied = false;
    mockCopyTreeOverlay.mockImplementation(async () => {
      copied = true;
      return { filesCopied: 1, dirsCreated: 0, skipped: [] };
    });
    mockReadFile.mockImplementation(async (file: string) => {
      if (!String(file).endsWith("package.json")) return "same\n";
      return JSON.stringify({ scripts: { start: copied ? next : old } });
    });
  }

  function writtenStart(): string | undefined {
    const call = mockWriteFile.mock.calls.find(([p]) =>
      String(p).endsWith("package.json"),
    );
    return call ? JSON.parse(String(call[1])).scripts.start : undefined;
  }

  it("turns `next start -p 8080` into `node server.mjs -p 8080`", async () => {
    startScripts("next start -p 8080", "node server.mjs");
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    expect(writtenStart()).toBe("node server.mjs -p 8080");
  });

  it("leaves a plain `next start` as a plain `node server.mjs`", async () => {
    startScripts("next start", "node server.mjs");
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    expect(writtenStart()).toBeUndefined();
    expect(getJob(job.id)!.status).toBe("completed");
  });
});

/**
 * An update's outcome as an audit row (F4). The job store keeps it in memory
 * for twenty jobs and until the restart the update itself asks for, and an
 * update replaces code on the host.
 */
describe("runUpdateJob: the audit log", () => {
  beforeEach(async () => {
    // A row an earlier test's update queued is not one of these.
    await vi.dynamicImportSettled();
    audit.emitAuditEvent.mockClear();
  });

  const emitted = async () => {
    await vi.dynamicImportSettled();
    return audit.emitAuditEvent.mock.calls.map(
      (call) => (call as unknown as [{ event: string; metadata: object }])[0],
    );
  };

  it("records a completed update with both versions", async () => {
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    expect(await emitted()).toEqual([
      expect.objectContaining({
        event: "updater.completed",
        targetRef: job.id,
        metadata: { jobId: job.id, from: APP_VERSION, to: "9.9.9" },
      }),
    ]);
  });

  it("records a failed update with the step it stopped at", async () => {
    mockVerifyChecksum.mockReturnValue({ ok: false, error: "mismatch" });
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    expect(await emitted()).toEqual([
      expect.objectContaining({
        event: "updater.failed",
        metadata: { jobId: job.id, step: "checksum", error: "mismatch" },
      }),
    ]);
  });

  it("records an unsigned install as a skipped signature, once, and still completes", async () => {
    mockCosignAvailable.mockResolvedValue(false);
    vi.stubEnv("VULNRADAR_UPDATER_ALLOW_UNSIGNED", "true");
    const job = createJob("v9.9.9", 1)!;

    await runUpdateJob(job.id, "v9.9.9");

    const rows = await emitted();
    expect(rows.map((row) => row.event)).toEqual([
      "updater.signature_skipped",
      "updater.completed",
    ]);
    expect(rows[0]).toMatchObject({
      targetRef: job.id,
      metadata: { jobId: job.id, tag: "v9.9.9" },
    });
  });
});
