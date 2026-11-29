import { describe, it, expect } from "vitest";
import {
  readWorkflow,
  workflowSteps,
  stepNamed,
  jobsOf,
  type WorkflowJob as Job,
} from "./_workflow-steps";

/**
 * Third-party code and release credentials must never share a job.
 *
 * `npm ci` runs the install scripts of every package in a tree, and
 * Dependabot auto-merges patch bumps. Run in a job holding contents: write and
 * an OIDC token, one poisoned patch release could rewrite the source tarball
 * before cosign signed it, and the in-app updater installs that tarball. The
 * extension and the CLI, the two things this workflow used to build, moved to
 * their own repositories, so nothing here installs a package at all, and these
 * tests keep it that way.
 */

const release = readWorkflow("release.yml");

const jobs = jobsOf(release);
const job = (name: string): Job => {
  const found = jobs.find((j) => j.id === name);
  if (!found) throw new Error(`no job named ${name}`);
  return found;
};

/** A command that runs code out of a package tree. */
const RUNS_PACKAGE_CODE =
  /\bnpm\s+(ci|run|install|i|exec|rebuild|pack|publish)\b|\bnpx\b/;

describe("release.yml keeps package code away from its credentials", () => {
  it("has the two jobs the split is written against", () => {
    expect(jobs.map((j) => j.id)).toEqual(["gate", "release"]);
  });

  it("waits for CI in a job that reads Actions and runs no package code", () => {
    // Its own job, so the token that reads Actions never shares a runner
    // with the one that writes the release.
    const gate = job("gate");
    expect(gate.permissions).toEqual({ contents: "read", actions: "read" });
    expect(gate.code).not.toMatch(RUNS_PACKAGE_CODE);
    expect(gate.code).not.toMatch(/actions\/setup-node@/);
    expect(gate.code).toContain(
      'gh api "repos/${GITHUB_REPOSITORY}/actions/workflows/ci.yml/runs?head_sha=${sha}',
    );
  });

  it("signs and uploads only after the gate passed", () => {
    expect(job("release").needs).toBe("gate");
  });

  it("reads and writes no Actions cache in any job", () => {
    for (const j of jobs) expect(j.cacheMode, j.id).toBe("none");
    expect(release).not.toMatch(/uses: actions\/cache/);
  });

  it("states every job's permissions instead of inheriting the default", () => {
    for (const j of jobs) {
      expect(Object.keys(j.permissions).length, j.id).toBeGreaterThan(0);
    }
  });

  it("installs nothing and sets up no Node in any job", () => {
    for (const j of jobs) {
      expect(j.code, j.id).not.toMatch(RUNS_PACKAGE_CODE);
      expect(j.code, j.id).not.toMatch(/actions\/setup-node@/);
    }
  });

  it("gives the signing job exactly the write scopes it uses", () => {
    expect(job("release").permissions).toEqual({
      contents: "write",
      "id-token": "write",
    });
  });

  it("signs in the job with the token, and builds the tarball there too", () => {
    const signing = job("release");
    expect(signing.code).toMatch(/cosign sign-blob/);
    expect(signing.code).toMatch(/git archive --format=tar\.gz/);
    expect(signing.code).toMatch(/gh release (create|upload)/);
  });

  it("takes no artifact but the image SBOM docker-publish uploaded", () => {
    // Every file the release signs is made in the signing job from git, or
    // is the SBOM of the image run that triggered it.
    const downloads = workflowSteps(release).filter((s) =>
      /actions\/download-artifact@/.test(s.code),
    );
    expect(downloads).toHaveLength(1);
    expect(downloads[0].code).toMatch(
      /run-id: \$\{\{ github\.event\.workflow_run\.id \}\}/,
    );
    expect(downloads[0].code).toMatch(
      /name: vulnradar-\$\{\{ steps\.vars\.outputs\.tag \}\}\.sbom\.cdx\.json/,
    );
  });

  it("attaches a fixed list of files, with no extension or CLI package", () => {
    const list = stepNamed(job("release").steps, "Build artifact list");
    expect(list.code).not.toMatch(/EXT_VERSION|CLI_VERSION|\.zip|\.tgz/);
    expect(list.code).toContain('"vulnradar-${TAG}.tar.gz"');
    expect(list.code).toContain('"sha256sums.txt.cert"');
  });

  it("sets persist-credentials: false on every checkout", () => {
    const checkouts = workflowSteps(release).filter((s) =>
      /uses: actions\/checkout@/.test(s.code),
    );
    expect(checkouts.length).toBe(jobs.length);
    for (const step of checkouts) {
      expect(step.code).toMatch(/^\s+persist-credentials:\s*false\s*$/m);
    }
  });
});

describe("release.yml marks only the highest stable tag as Latest", () => {
  // app/api/version/route.ts polls the repository's Latest release. GitHub
  // picks it by date unless told, so a 3.9.x patch published after 4.0.1
  // would become Latest and 4.0.x instances would stop hearing about updates.
  const attach = stepNamed(
    job("release").steps,
    "Find or create GitHub release",
  );
  const highest = (code: string) =>
    code
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.startsWith("HIGHEST=$("));

  it("decides it with docker-publish's own pipeline, byte for byte", () => {
    const docker = highest(readWorkflow("docker-publish.yml"));
    expect(docker).toHaveLength(1);
    expect(highest(attach.code)).toEqual(docker);
  });

  it("passes the decision on both the create and the edit path", () => {
    expect(attach.code).toMatch(
      /gh release create "\$\{TAG\}"[^]*?--latest="\$\{LATEST\}"/,
    );
    expect(attach.code).toContain(
      'gh release edit "${TAG}" --latest="${LATEST}"',
    );
    expect(attach.code).toMatch(/^\s+LATEST=false\s*$/m);
    expect(attach.code).toContain('if [ "${TAG}" = "${HIGHEST}" ]; then');
  });

  it("decides before it uploads or creates anything", () => {
    const decided = attach.code.indexOf("HIGHEST=$(");
    expect(decided).toBeGreaterThan(-1);
    expect(decided).toBeLessThan(attach.code.indexOf("gh release upload"));
    expect(decided).toBeLessThan(attach.code.indexOf("gh release create"));
  });
});
