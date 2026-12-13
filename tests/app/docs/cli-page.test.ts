import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { INCOMPLETE_LABELS } from "@/lib/scanner/incomplete-labels";
import { BOT_CHALLENGE_INCOMPLETE } from "@/lib/scanner/bot-challenge";
import { PAGE_UNREACHABLE_INCOMPLETE } from "@/lib/scanner/target-failure";
import { CLI_FACTS } from "../../fixtures/cli/facts";

/**
 * The CLI lives in VulnRadar/vulnradar-cli. What it prints, the flags it
 * takes and the Node it needs are recorded in tests/fixtures/cli/facts.ts,
 * and this page is held to that record.
 */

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

  const counts = (() => {
    const line = block.find((l) => l.startsWith("Scan complete:")) ?? "";
    const m =
      /critical=(\d+) high=(\d+) medium=(\d+) low=(\d+) total=(\d+)/.exec(line);
    if (!m) throw new Error("the example run has no Scan complete line");
    const [critical, high, medium, low, total] = m.slice(1).map(Number);
    return { critical, high, medium, low, total };
  })();

  it("uses the lines the CLI prints", () => {
    expect(block).toContain(
      CLI_FACTS.startedLine(
        "3f9a1c07b2d84e65a0c1d9e8f7b6a523",
        "https://example.com",
      ),
    );
    expect(block.some((l) => l.startsWith("Scanning: "))).toBe(true);
    expect(block).toContain(CLI_FACTS.completeLine(counts));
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

  it("fails for the reason, and with the code, the gate gives", () => {
    // The run sets --max-high 0 and leaves --max-critical at its default of
    // 0 and --max-medium off, so each nonzero critical or high count is a
    // reason, printed the way the CLI prints it.
    const reasons = [
      ...(counts.critical > 0
        ? [CLI_FACTS.gateReason(counts.critical, "critical", 0)]
        : []),
      ...(counts.high > 0
        ? [CLI_FACTS.gateReason(counts.high, "high", 0)]
        : []),
    ];
    expect(reasons.length).toBeGreaterThan(0);
    for (const reason of reasons) expect(block).toContain(reason);
    expect(block.slice(-2)).toEqual([
      "$ echo $?",
      String(CLI_FACTS.exitCodes.GATE_FAILED),
    ]);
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

describe("the page and the CLI it documents", () => {
  it("lists every flag the CLI takes", () => {
    const missing = CLI_FACTS.flags.filter((flag) => !page.includes(flag));
    expect(missing).toEqual([]);
  });

  it("states the Node floor the CLI's package.json declares", () => {
    const floor = /^>=(\d+)[.](\d+)[.]0$/.exec(CLI_FACTS.enginesNode);
    expect(floor, CLI_FACTS.enginesNode).not.toBeNull();
    expect(page).toContain(`Node ${floor![1]}.${floor![2]} or newer`);
    expect(page).toContain(`engines.node &gt;=${floor![1]}.${floor![2]}.0`);
  });

  it("lists every exit code the CLI has", () => {
    for (const code of Object.values(CLI_FACTS.exitCodes)) {
      expect(page, `exit ${code}`).toContain(`code: "${code}"`);
    }
  });

  it("names the two areas that make the CLI exit 3", () => {
    expect([...CLI_FACTS.blockingIncomplete].sort()).toEqual(
      [BOT_CHALLENGE_INCOMPLETE, PAGE_UNREACHABLE_INCOMPLETE].sort(),
    );
    // The page names them in words, the way the exit code row does.
    const named: Record<string, string> = {
      [BOT_CHALLENGE_INCOMPLETE]: "a bot challenge",
      [PAGE_UNREACHABLE_INCOMPLETE]: "the page could not be fetched",
    };
    const exit3 = page.slice(page.indexOf('code: "3"'));
    const row = exit3.slice(0, exit3.indexOf("}"));
    for (const slug of CLI_FACTS.blockingIncomplete) {
      expect(row, slug).toContain(named[slug]);
    }
  });
});

describe("the areas the app reports and the ones the CLI can name", () => {
  it("are the same list", () => {
    // A failure here means the app reports an area the CLI has no words for,
    // or the CLI names one the app dropped. Change INCOMPLETE_LABELS in
    // lib.mjs of VulnRadar/vulnradar-cli to match, release it, and then
    // update incompleteLabelKeys in tests/fixtures/cli/facts.ts.
    expect(
      Object.keys(INCOMPLETE_LABELS).sort(),
      "update the CLI's INCOMPLETE_LABELS (VulnRadar/vulnradar-cli) and tests/fixtures/cli/facts.ts",
    ).toEqual([...CLI_FACTS.incompleteLabelKeys].sort());
  });
});

describe("the CI section", () => {
  const section = page.slice(page.indexOf('<DocsSection id="ci"'));
  const flat = section.replace(/\s+/g, " ");

  it("is one paragraph and a link to the CI guide", () => {
    expect(section.match(/<p[ >]/g)).toHaveLength(1);
    expect(section).not.toContain("<CodeBlock");
    expect(section).toContain('href="/docs/ci"');
  });

  it("no longer sends the reader to a plain curl script in the API reference", () => {
    expect(flat).not.toMatch(/plain curl script/);
    expect(page).not.toContain('href="/docs/api"');
    expect(page).not.toContain("upload-sarif");
  });
});
