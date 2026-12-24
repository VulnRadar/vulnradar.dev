import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  jobNamed,
  jobsOf,
  readWorkflow,
  stepNamed,
  workflowSteps,
} from "./_workflow-steps";

/**
 * The 4.0.0 release failed twice on the way out: its generated notes were twice
 * the length GitHub takes, and the SBOM action tried to attach its file to the
 * release with a token that may only read.
 */

const shellAvailable = spawnSync("bash", ["--version"]).status === 0;

describe("release.yml's generated notes", () => {
  const step = stepNamed(
    jobNamed(jobsOf(readWorkflow("release.yml")), "release").steps,
    "Find or create GitHub release",
  );
  const cap =
    /^ {14}if \[ "\$\(wc -c[\s\S]*?^ {14}fi$/m.exec(step.code)?.[0] ?? "";

  function capped(notes: string): string {
    const dir = mkdtempSync(path.join(tmpdir(), "release-notes-"));
    try {
      writeFileSync(path.join(dir, "notes"), notes);
      writeFileSync(path.join(dir, "cap.sh"), `set -euo pipefail\n${cap}\n`);
      const run = spawnSync("bash", ["cap.sh"], {
        cwd: dir,
        encoding: "utf8",
        env: {
          ...process.env,
          NOTES: "notes",
          TAG: "v4.0.0",
          PREV_TAG: "v3.9.1",
          GITHUB_REPOSITORY: "VulnRadar/vulnradar.dev",
        },
      });
      expect(run.stderr).toBe("");
      expect(run.status).toBe(0);
      return readFileSync(path.join(dir, "notes"), "utf8");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("has the cap this test runs", () => {
    expect(cap).toContain("head -c");
  });

  it.runIf(shellAvailable)("leaves a list that fits as it is", () => {
    const notes = "- fix: one\n- fix: two";
    expect(capped(notes)).toBe(notes);
  });

  it.runIf(shellAvailable)(
    "cuts a long one at a whole line and links to the rest",
    () => {
      const line = "- fix(scanner): an accented é and some words";
      const notes = capped(Array(6000).fill(line).join("\n"));
      expect(notes.length).toBeLessThan(125_000);
      const [list, rest] = notes.split("\n\n");
      expect(new Set(list.split("\n"))).toEqual(new Set([line]));
      expect(rest).toBe(
        "This list stops here. Every commit: https://github.com/VulnRadar/vulnradar.dev/compare/v3.9.1...v4.0.0\n",
      );
    },
  );
});

describe("docker-publish.yml's SBOM", () => {
  it("stays a workflow artifact: release.yml attaches it, with the token for it", () => {
    const sbom = workflowSteps(readWorkflow("docker-publish.yml")).filter((s) =>
      /uses: anchore\/sbom-action@/.test(s.code),
    );
    expect(sbom).toHaveLength(1);
    expect(sbom[0].code).toMatch(/^\s+upload-release-assets: false$/m);
  });
});
