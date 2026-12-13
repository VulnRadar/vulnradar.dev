import { describe, it, expect } from "vitest";
import { readWorkflow } from "./_workflow-steps";

/**
 * No release ships with a high or critical npm advisory, development
 * dependencies included. v3.9.4 shipped with a critical cross-spawn advisory
 * in a build tool because the pull request gate passed --omit=dev and the
 * publish workflow did not audit at all.
 */

const ci = readWorkflow("ci.yml");
const publish = readWorkflow("docker-publish.yml");
const scheduled = readWorkflow("scheduled.yml");

describe("the npm audit gates", () => {
  it("fails a pull request on a high advisory in any dependency", () => {
    expect(ci).toMatch(/^\s+run: npm audit --audit-level=high$/m);
    expect(ci).not.toMatch(/npm audit[^\n]*--omit=dev/);
  });

  it("audits the tagged lockfile before the image is built", () => {
    const gate = publish.indexOf(
      "run: npm audit --package-lock-only --audit-level=high",
    );
    const build = publish.indexOf("- name: Build and push image index");
    expect(gate).toBeGreaterThan(-1);
    expect(build).toBeGreaterThan(gate);
  });

  it("still audits daily", () => {
    expect(scheduled).toMatch(/^ {2}audit:$/m);
    expect(scheduled).toContain("npm audit --json");
  });
});
