import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { jobNamed, jobsOf, readWorkflow, stepNamed } from "./_workflow-steps";

/**
 * The scheduled reports reach their issues, and the full-history secret scan
 * skips only findings someone reviewed.
 *
 * actions/download-artifact lays a pattern download out by how many artifacts
 * matched: one match is extracted straight into the target folder, several get
 * a subfolder each. A daily run uploads one report and a weekly run four, so a
 * lookup by artifact subfolder found every weekly report and no daily one, and
 * the Dependency audit issue said every day that the job had written nothing.
 * Each job now names its report after itself and the download merges, so the
 * report job reads the same path whatever ran.
 */

const ROOT = path.resolve(__dirname, "../..");
const workflow = readWorkflow("scheduled.yml");
const jobs = jobsOf(workflow);
const report = jobNamed(jobs, "report");
const REPORTS = "${{ runner.temp }}/reports";

/** A `key: value` line of a step's `with:` block, at the step's indent. */
const withValue = (code: string, key: string) =>
  new RegExp(`^ {10}${key}:\\s*(.+?)\\s*$`, "m").exec(code)?.[1] ?? null;

const uploads = jobs.flatMap((job) =>
  job.steps
    .filter((s) => /uses:\s*actions\/upload-artifact@/.test(s.code))
    .map((step) => ({ job, step })),
);

describe("scheduled.yml report files", () => {
  it("has a report upload for every job but live, which hands its report over as an output", () => {
    expect(uploads.map((u) => u.job.id).sort()).toEqual(
      jobs
        .map((j) => j.id)
        .filter((id) => id !== "report" && id !== "live")
        .sort(),
    );
  });

  it.each(uploads.map((u) => [u.job.id, u] as const))(
    "%s uploads a report file named after the job, as an artifact named after it",
    (id, { job, step }) => {
      expect(withValue(step.code, "name")).toBe(`report-${id}`);
      expect(withValue(step.code, "path")).toBe(
        `\${{ runner.temp }}/report/${id}.md`,
      );
      // The file the job writes is the file it uploads: a step left writing
      // report.md would upload nothing and leave the issue saying so.
      expect(job.code).toContain(`$RUNNER_TEMP/report/${id}.md`);
      expect(job.code).not.toMatch(/report\/report[.]md/);
    },
  );

  it("downloads every report into one folder, however many artifacts the run made", () => {
    const step = stepNamed(report.steps, "Download the reports");
    expect(step.code).toMatch(
      /uses:\s*actions\/download-artifact@[0-9a-f]{40}/,
    );
    expect(withValue(step.code, "pattern")).toBe("report-*");
    expect(withValue(step.code, "merge-multiple")).toBe("true");
    expect(withValue(step.code, "path")).toBe(REPORTS);
  });

  it("reads each report from that folder by its file name, never from a per-artifact subfolder", () => {
    const step = stepNamed(
      report.steps,
      "Edit each report's issue, or create it once",
    );
    expect(step.code).toContain('"$RUNNER_TEMP/reports/${id}.md"');
    // The subfolder exists only when two or more artifacts were downloaded.
    expect(step.code).not.toMatch(/reports\/report-/);
    const ids = /for id in ([a-z -]+); do/.exec(step.code)?.[1].split(" ");
    expect(ids?.slice().sort()).toEqual(
      jobs
        .map((j) => j.id)
        .filter((id) => id !== "report")
        .sort(),
    );
  });

  it("still leaves a job that did not run alone, and still names a job that wrote nothing", () => {
    const step = stepNamed(
      report.steps,
      "Edit each report's issue, or create it once",
    );
    expect(step.code).toContain(
      "skipped in this run, its issue is left as it is.",
    );
    expect(step.code).toContain("before it wrote a report.");
    expect(step.code).toContain("tr -cd '[:print:]\\n'");
  });
});

describe(".gitleaksignore", () => {
  const lines = readFileSync(path.join(ROOT, ".gitleaksignore"), "utf8")
    .replace(/\r\n/g, "\n")
    .split("\n");
  const FINGERPRINT = /^[0-9a-f]{40}:[^:\s]+:[a-z0-9-]+:[1-9][0-9]*$/;
  const isComment = (l: string) => l.startsWith("#");

  it("holds only blank lines, comments and <commit>:<file>:<rule>:<line> fingerprints", () => {
    const bad = lines
      .map((l, i) => ({ l, n: i + 1 }))
      .filter(
        ({ l }) => l.trim() !== "" && !isComment(l) && !FINGERPRINT.test(l),
      )
      .map(({ n }) => `line ${n}`);
    expect(bad).toEqual([]);
  });

  it("lists each fingerprint once", () => {
    const fps = lines.filter((l) => FINGERPRINT.test(l));
    expect(fps.length).toBe(new Set(fps).size);
  });

  it("gives every group of fingerprints its reason on the comment line directly above it", () => {
    // The file's own header is the first comment block and explains the
    // format, so it is not a reason for the group under it.
    const headerEnd = lines.findIndex((l) => !isComment(l));
    const missing: string[] = [];
    lines.forEach((l, i) => {
      if (!FINGERPRINT.test(l)) return;
      if (i > 0 && FINGERPRINT.test(lines[i - 1])) return;
      if (i === 0 || !isComment(lines[i - 1]) || i <= headerEnd) {
        missing.push(`line ${i + 1}`);
      }
    });
    expect(missing).toEqual([]);
  });
});
