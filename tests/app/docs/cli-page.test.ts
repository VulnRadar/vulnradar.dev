import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const page = read("app/docs/cli/page.tsx");

describe("the CLI page", () => {
  it("titles itself the way the docs spec words it", () => {
    expect(page).toContain('title="Command-line interface (CLI)"');
  });

  it("shows the token in the first thing a reader copies", () => {
    const install = page.slice(page.indexOf('id="install"'));
    const first = install.match(/code=\{`([^`]*)`\}/)?.[1];
    expect(first).toMatch(
      /^VULNRADAR_TOKEN=vr_live_\.\.\. npx vulnradar scan /,
    );
  });

  it("keeps the section ids the nav and other pages link to", () => {
    for (const id of [
      "overview",
      "install",
      "usage",
      "options",
      "exit-codes",
      "incomplete",
      "json",
      "limits",
      "ci",
    ]) {
      expect(page, id).toContain(`id="${id}"`);
    }
  });
});

describe("the example run", () => {
  const start = page.indexOf('id="example-run"');
  const block = page
    .slice(start)
    .match(/code=\{`([^`]*)`\}/)![1]
    .split("\n");

  it("uses the lines the CLI prints", () => {
    expect(block).toContain("Started scan 4821 for https://example.com");
    expect(block.some((l) => l.startsWith("Scanning: "))).toBe(true);
    expect(
      block.some((l) =>
        /^Scan complete: critical=\d+ high=\d+ medium=\d+ low=\d+ total=\d+$/.test(
          l,
        ),
      ),
    ).toBe(true);
  });

  it("says which stream each line uses, as the CLI does without --json", () => {
    const intro = page
      .slice(start, page.indexOf("<CodeBlock", start))
      .replace(/\s+/g, " ");
    // Progress stays on stdout when stdout carries no result or report, which
    // is this run. The gate's reasons always go to stderr.
    expect(intro).not.toMatch(/Progress goes to stderr/);
    expect(intro).toContain("The reason it failed goes to stderr");
  });

  it("fails with the gate's code on counts over the limit it sets", () => {
    const summary = block
      .find((l) => l.startsWith("Scan complete:"))!
      .match(/critical=(\d+) high=(\d+) medium=(\d+)/)!;
    const [, critical, high] = summary.map(Number);
    // The run sets --max-high 0 and leaves --max-critical at its default of 0.
    expect(critical + high).toBeGreaterThan(0);
    expect(block.slice(-2)).toEqual(["$ echo $?", "1"]);
  });
});

describe("the --json section", () => {
  const start = page.indexOf('id="json"');
  const section = page.slice(start, page.indexOf("</DocsSection>", start));

  it("has a jq example that keeps the exit code", () => {
    expect(section).toMatch(/--json > result\.json\nstatus=\$\?\njq -r /);
    expect(section).toContain("exit $status");
  });

  it("reads only fields a finding has", () => {
    const types = read("lib/scanner/types.ts");
    const from = types.indexOf("export interface Vulnerability");
    const shape = types.slice(from, types.indexOf("\n}", from));
    for (const field of ["id", "title", "severity"]) {
      expect(shape).toMatch(new RegExp(`\\b${field}: `));
    }
  });
});
