import { describe, it, expect } from "vitest";
import { readWorkflow } from "./_workflow-steps";

/**
 * ci.yml runs once per commit, not once per trigger.
 *
 * A 4.0.0 staging branch (`v4/<topic>`) gets a draft pull request at its first
 * push, so the pull_request run covers it, the Integration job included. A push
 * trigger on v4/** as well ran the whole workflow twice for every staging push,
 * and the volume of runs is what a host's abuse detection looks at.
 */

const ci = readWorkflow("ci.yml");

/** The body of the top-level `on:` block, up to the next top-level key. */
function onBlock(workflow: string): string {
  const start = workflow.search(/^on:$/m);
  expect(start, "ci.yml has an `on:` block").toBeGreaterThan(-1);
  const rest = workflow.slice(start + 3);
  const end = rest.search(/^[a-z-]+:/m);
  return end === -1 ? rest : rest.slice(0, end);
}

/** The `branches:` list under one trigger, with comments and quotes removed. */
function branchesFor(trigger: "push" | "pull_request"): string[] {
  const block = onBlock(ci)
    .split("\n")
    .filter((l) => !l.trim().startsWith("#"))
    .join("\n");
  const section = block.match(
    new RegExp(`^ {2}${trigger}:\\n((?: {4}.*\\n?)+)`, "m"),
  )?.[1];
  const list = section?.match(/branches:\s*\[([^\]]*)\]/)?.[1];
  expect(list, `${trigger} has an inline branches list`).toBeDefined();
  return (list as string)
    .split(",")
    .map((b) => b.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

describe("ci.yml triggers", () => {
  it("runs on pushes to main only, since a staging branch is covered by its pull request", () => {
    expect(branchesFor("push")).toEqual(["main"]);
  });

  it("still opens pull requests against main only", () => {
    expect(branchesFor("pull_request")).toEqual(["main"]);
  });

  it("can be started by hand", () => {
    expect(onBlock(ci)).toMatch(/^ {2}workflow_dispatch:/m);
  });

  it("does not skip any job on a branch other than main", () => {
    // A job-level `if: github.ref == 'refs/heads/main'` would put the
    // Integration job back to never running on a staging branch's pull request.
    expect(ci).not.toMatch(/^\s+if:.*github\.(ref|ref_name)\b/m);
  });
});

describe("ci.yml's weekly run", () => {
  it("runs on a schedule, so a quiet week still proves main", () => {
    const block = onBlock(ci)
      .split("\n")
      .filter((l) => !l.trim().startsWith("#"))
      .join("\n");
    expect(block).toMatch(/^ {2}schedule:\n {4}- cron: "\d+ \d+ \* \* 1"$/m);
  });

  it("is not cancelled by a newer push, since only pull request runs are", () => {
    expect(ci).toContain(
      "cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
    );
  });
});

describe("ci.yml and a merge queue", () => {
  it("runs on merge_group, when the queue asks for the checks", () => {
    const block = onBlock(ci)
      .split("\n")
      .filter((l) => !l.trim().startsWith("#"))
      .join("\n");
    expect(block).toMatch(
      /^ {2}merge_group:\n {4}types: \[checks_requested\]$/m,
    );
  });

  it("skips only Dependency review there, by its own if:", () => {
    // A skipped job reports success, which satisfies a required check.
    const skipped = ci
      .split(/^ {2}(?=[a-z-]+:\n {4}name:)/m)
      .filter((job) =>
        /^ {4}if: github[.]event_name == 'pull_request'$/m.test(job),
      )
      .map((job) => /^ {4}name: (.+)$/m.exec(job)![1]);
    expect(skipped).toEqual(["Dependency review"]);
  });
});
