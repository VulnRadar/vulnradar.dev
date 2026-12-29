/**
 * The CLI, the GitHub Action and the GitLab template are one gate in three
 * places, and nothing tied them together.
 *
 * Each decides pass or fail from a scan result, and each was written by hand
 * against the same fields. They drifted: the CLI learned to read
 * `result.incomplete` and to leave out findings the owner marked a false
 * positive while the other two kept judging `result.summary`, so the same scan
 * passed in one pipeline and failed in another. These tests hold the Action
 * and the template to each other, to the areas the app's scanner reports
 * (lib/scanner/incomplete-labels.ts and the two blocking slugs beside it), and
 * to the exit codes /docs/cli documents.
 *
 * The jq half runs the filters the two CI files actually contain through a
 * real `jq` and compares the answer with the counting rule written out below.
 * It skips where there is no jq (CI runners have it).
 *
 * The CLI lives in its own repository, VulnRadar/vulnradar-cli, and its own
 * tests hold it to the same rule.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { INCOMPLETE_LABELS as APP_INCOMPLETE_LABELS } from "@/lib/scanner/incomplete-labels";
import { BOT_CHALLENGE_INCOMPLETE } from "@/lib/scanner/bot-challenge";
import { PAGE_UNREACHABLE_INCOMPLETE } from "@/lib/scanner/target-failure";
import { canonicalScanUrl } from "@/lib/scanner/scan-identity";

/**
 * The exit codes every gate shares, as /docs/cli documents them: 1 when a
 * threshold was crossed, 2 when the gate could not produce a result, 3 when
 * the scan ran but never read the target.
 */
const EXIT = { OK: 0, GATE_FAILED: 1, ERROR: 2, INCOMPLETE: 3 } as const;

/** The areas that mean the page was never read, so a gate cannot pass it. */
const BLOCKING_INCOMPLETE = [
  BOT_CHALLENGE_INCOMPLETE,
  PAGE_UNREACHABLE_INCOMPLETE,
] as const;

const read = (relative: string) =>
  readFileSync(path.join(process.cwd(), relative), "utf8");

const ACTION = read(".github/actions/scan-gate/action.yml");
const GITLAB = read("public/gitlab/vulnradar-scan.gitlab-ci.yml");
const CLI_DOCS_PAGE = read("app/docs/cli/page.tsx");

/** The first shell block scalar (`run: |` or `- |`) of a CI file, dedented. */
function shellOf(source: string): string {
  const lines = source.split("\n");
  const opener = lines.findIndex(
    (line) => /^\s+run:\s*\|\s*$/.test(line) || /^\s+- \|\s*$/.test(line),
  );
  expect(opener).toBeGreaterThan(-1);
  const indent = (lines[opener + 1].match(/^ */) as RegExpMatchArray)[0].length;
  const body: string[] = [];
  for (const line of lines.slice(opener + 1)) {
    if (line.trim() === "") {
      body.push("");
      continue;
    }
    if ((line.match(/^ */) as RegExpMatchArray)[0].length < indent) break;
    body.push(line.slice(indent));
  }
  return `${body.join("\n")}\n`;
}

const ACTION_SH = shellOf(ACTION);
const GITLAB_SH = shellOf(GITLAB);

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** The jq program in `gate_counts_jq='...'`. */
function countsProgram(script: string): string {
  const match = /gate_counts_jq='([^']+)'/.exec(script);
  expect(match, "gate_counts_jq is defined").not.toBeNull();
  return (match as RegExpExecArray)[1];
}

/** The program in the first `jq -e '...'` (the summary guard). */
function guardProgram(script: string): string {
  const match = /jq -e '([^']+)'/.exec(script);
  expect(match, "a jq -e summary guard").not.toBeNull();
  return (match as RegExpExecArray)[1];
}

/** The program that lists `result.incomplete`. */
function incompleteProgram(script: string): string {
  const match = /'(\[\(\.result\.incomplete[^']*)'/.exec(script);
  expect(match, "a jq program reading result.incomplete").not.toBeNull();
  return (match as RegExpExecArray)[1];
}

/**
 * The patterns of the `case` arm that sets incomplete_blocking=true, read from
 * the script's code and not its comments, which name the same slugs.
 */
function blockingPatterns(script: string): string[] {
  const arms = script
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => !line.startsWith("#"))
    .filter((line) => /\)\s*incomplete_blocking=true\s*;;$/.test(line));
  expect(arms, "one case arm that sets incomplete_blocking=true").toHaveLength(
    1,
  );
  return arms[0]
    .slice(0, arms[0].indexOf(")"))
    .split("|")
    .map((pattern) => pattern.trim());
}

describe("the areas the gates block on and the app's", () => {
  it("are areas the app reports as not checked", () => {
    for (const slug of BLOCKING_INCOMPLETE) {
      expect(Object.keys(APP_INCOMPLETE_LABELS), slug).toContain(slug);
    }
  });

  it("are the patterns of the case arm that blocks, in both scripts", () => {
    for (const script of [ACTION_SH, GITLAB_SH]) {
      expect(blockingPatterns(script).sort()).toEqual(
        BLOCKING_INCOMPLETE.map((slug) => `*,${slug},*`).sort(),
      );
    }
  });
});

describe.each([
  ["action.yml", ACTION, ACTION_SH],
  ["the GitLab template", GITLAB, GITLAB_SH],
])("%s reads what the API returns", (_name, source, script) => {
  it("judges findings, the summary object, incomplete areas and the failure kind", () => {
    for (const field of [
      "findings",
      "suppressed",
      ".severity",
      "summary",
      "incomplete",
      "pageUnreachable",
      "redirectHost",
      "failureKind",
    ]) {
      expect(script, field).toContain(field);
    }
  });

  it("blocks on the same areas, with the same exit codes", () => {
    for (const slug of BLOCKING_INCOMPLETE) {
      expect(blockingPatterns(script), slug).toContain(`*,${slug},*`);
    }
    expect(script).toContain(`exit ${EXIT.GATE_FAILED}`);
    expect(script).toContain(`exit ${EXIT.ERROR}`);
    expect(script).toContain(`exit ${EXIT.INCOMPLETE}`);
  });

  it("offers the two knobs the CLI has as flags", () => {
    expect(source).toMatch(/fail-on-incomplete|FAIL_ON_INCOMPLETE/);
    expect(source).toMatch(/include-suppressed|INCLUDE_SUPPRESSED/);
  });

  it("is valid shell", () => {
    const probe = spawnSync("bash", ["--version"]);
    if (probe.status !== 0) return;
    const dir = mkdtempSync(path.join(tmpdir(), "scan-gate-"));
    try {
      const file = path.join(dir, "gate.sh").replace(/\\/g, "/");
      writeFileSync(file, script);
      const result = spawnSync("bash", ["-n", file], { encoding: "utf8" });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * Every `run:` script in a file: a block scalar as its indented lines, an
 * inline value as it is. Keys are matched at any indent, so a step list of
 * any depth is covered.
 */
function runScripts(source: string): string[] {
  const lines = source.split("\n");
  const scripts: string[] = [];
  lines.forEach((line, i) => {
    const match = /^(\s*)(- )?run:\s*(.*)$/.exec(line);
    if (!match) return;
    const inline = match[3].trim();
    if (!/^[|>][-+]?\s*$/.test(inline)) {
      scripts.push(inline);
      return;
    }
    // A `- run:` key sits two columns past its dash. The step's next key
    // (often the `env:` this guard asks for) starts at that column and ends
    // the script, so it must not be read as part of it.
    const keyIndent = match[1].length + (match[2] ? 2 : 0);
    const body: string[] = [];
    for (const next of lines.slice(i + 1)) {
      if (next.trim() === "") {
        body.push("");
        continue;
      }
      if ((next.match(/^ */) as RegExpMatchArray)[0].length <= keyIndent) break;
      body.push(next);
    }
    scripts.push(body.join("\n"));
  });
  return scripts;
}

function actionFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return actionFiles(full);
    return /\.ya?ml$/.test(entry.name) ? [full] : [];
  });
}

/**
 * Run a gate script up to the point it would start a scan. curl and jq are
 * shell functions that record the call, so a script that gets past its input
 * checks shows up as a recorded request instead of a network call.
 */
function runGateInputs(
  script: string,
  shell: "bash" | "sh",
  env: Record<string, string>,
) {
  const dir = mkdtempSync(path.join(tmpdir(), "scan-gate-input-"));
  try {
    const calls = path.join(dir, "calls.log").replace(/\\/g, "/");
    const file = path.join(dir, "gate.sh").replace(/\\/g, "/");
    writeFileSync(
      file,
      [
        `curl() { echo "curl $*" >> '${calls}'; case " $* " in *" @- "*) cat > /dev/null ;; esac; return 7; }`,
        // log_safe's jq stage reads its pipe and passes the text through.
        `jq() { echo "jq $*" >> '${calls}'; if [ "$1" = "-Rsj" ]; then cat; return 0; fi; echo '{}'; }`,
        script,
      ].join("\n"),
    );
    const result = spawnSync(shell, [file], {
      encoding: "utf8",
      env: { ...process.env, ...env },
    });
    const called = existsSync(calls) ? readFileSync(calls, "utf8") : "";
    return {
      status: result.status,
      out: `${result.stdout}${result.stderr}`,
      startedScan: called.includes("curl"),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const shellAvailable = spawnSync("bash", ["--version"]).status === 0;
const dashAvailable = spawnSync("dash", ["-c", "exit 0"]).status === 0;

const GATE_DEFAULTS = {
  VR_URL: "https://example.com",
  VR_API_BASE: "http://127.0.0.1:9/api/v3",
  VR_CRAWL: "false",
  VR_MAX_CRITICAL: "0",
  VR_MAX_HIGH: "0",
  VR_MAX_MEDIUM: "-1",
  VR_INCLUDE_SUPPRESSED: "false",
  VR_MIN_CONFIDENCE: "0",
  VR_FAIL_ON_INCOMPLETE: "never",
  VR_TIMEOUT: "",
  VR_POLL_INTERVAL: "5",
  VR_SARIF_FILE: "",
  VR_API_KEY: "vr_test",
  VULNRADAR_TOKEN: "vr_test",
};

describe("the composite actions' scripts", () => {
  const files = actionFiles(path.join(process.cwd(), ".github/actions"));

  it("are found", () => {
    expect(files.length).toBeGreaterThan(0);
    expect(runScripts(ACTION)).toHaveLength(1);
  });

  it("are read up to the step's next key, in either step layout", () => {
    const steps = [
      "    - run: |",
      '        echo "$X"',
      "      env:",
      "        X: ${{ inputs.x }}",
      "    - shell: bash",
      "      run: |",
      '        echo "$Y" ${{ inputs.y }}',
      "      env:",
      "        Y: ${{ inputs.y }}",
    ].join("\n");
    expect(runScripts(steps)).toEqual([
      '        echo "$X"',
      '        echo "$Y" ${{ inputs.y }}',
    ]);
  });

  it.each(files.map((file) => [path.relative(process.cwd(), file), file]))(
    "%s never puts an expression into a run script",
    (_name, file) => {
      // The runner expands `${{ }}` anywhere in a run script before the shell
      // sees it, and a backslash in front does not stop it. A value that
      // reaches the script that way is pasted into its source, so it goes
      // through `env:` instead and is read back as a quoted variable.
      for (const script of runScripts(readFileSync(file, "utf8"))) {
        expect(script).not.toContain("${{");
      }
    },
  );

  it.skipIf(!shellAvailable)(
    "still shows the secret to pass when the key is empty",
    () => {
      const run = runGateInputs(ACTION_SH, "bash", {
        ...GATE_DEFAULTS,
        VR_API_KEY: "",
      });
      expect(run.status).toBe(EXIT.ERROR);
      expect(run.startedScan).toBe(false);
      expect(run.out).toContain(
        "::error::api-key is empty. Pass it from a repo secret, e.g. ${{ secrets.VULNRADAR_TOKEN }}.",
      );
    },
  );
});

describe.skipIf(!shellAvailable).each([
  ["action.yml", ACTION_SH, "bash" as const],
  ["the GitLab template", GITLAB_SH, "sh" as const],
])("%s refuses a threshold it cannot compare", (_name, script, shell) => {
  // `[ 3 -gt "abc" ]` is an error, and an error inside `if` is just false, so
  // a threshold that is not a number used to pass every scan. It is refused
  // with exit 2 before the scan is started and charged.
  it.each([
    ["VR_MAX_CRITICAL", "abc"],
    ["VR_MAX_CRITICAL", ""],
    ["VR_MAX_CRITICAL", "1.5"],
    ["VR_MAX_CRITICAL", "-1"],
    ["VR_MAX_HIGH", "ten"],
    ["VR_MAX_HIGH", ""],
    ["VR_MAX_HIGH", "2 "],
    ["VR_MAX_MEDIUM", "abc"],
    ["VR_MAX_MEDIUM", "-x"],
  ])("%s=%j exits 2 without starting a scan", (name, value) => {
    const run = runGateInputs(script, shell, {
      ...GATE_DEFAULTS,
      [name]: value,
    });
    expect(run.startedScan, run.out).toBe(false);
    expect(run.status, run.out).toBe(EXIT.ERROR);
  });

  it.each([
    ["the defaults", {}],
    ["numbers", { VR_MAX_CRITICAL: "2", VR_MAX_HIGH: "10" }],
    ["an empty medium threshold", { VR_MAX_MEDIUM: "" }],
    ["a negative medium threshold", { VR_MAX_MEDIUM: "-5" }],
  ])("accepts %s and goes on to start the scan", (_label, extra) => {
    const run = runGateInputs(script, shell, { ...GATE_DEFAULTS, ...extra });
    expect(run.startedScan, run.out).toBe(true);
  });
});

/**
 * Run a gate script with a scan start that succeeds and answers `scanId`.
 * Every later request is answered 401, so a script that accepts the id makes
 * exactly one status request and stops there.
 */
function runGateStart(script: string, shell: "bash" | "sh", scanId: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "scan-gate-start-"));
  try {
    const calls = path.join(dir, "calls.log").replace(/\\/g, "/");
    const output = path.join(dir, "output.txt").replace(/\\/g, "/");
    const file = path.join(dir, "gate.sh").replace(/\\/g, "/");
    writeFileSync(
      file,
      [
        "curl() {",
        `  printf '%s\\n' "curl $*" >> '${calls}'`,
        // The key arrives on stdin (-H @-). Drained as curl drains it, so the
        // printf feeding it never writes into a pipe this has closed.
        `  case " $* " in *" @- "*) cat > /dev/null ;; esac`,
        "  code=401; out=''; prev=''",
        '  for arg in "$@"; do',
        '    case "$arg" in POST) code=201 ;; esac',
        '    case "$prev" in -o) out="$arg" ;; esac',
        '    prev="$arg"',
        "  done",
        '  if [ -n "$out" ]; then echo \'{}\' > "$out"; printf \'%s\' "$code";',
        "  else printf '{}\\n%s' \"$code\"; fi",
        "}",
        'jq() { if [ "$1" = "-Rsj" ]; then cat; return 0; fi; cat > /dev/null; printf \'%s\\n\' "$FAKE_SCAN_ID"; }',
        script,
      ].join("\n"),
    );
    const result = spawnSync(shell, [file], {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        ...GATE_DEFAULTS,
        FAKE_SCAN_ID: scanId,
        GITHUB_OUTPUT: output,
      },
    });
    const called = existsSync(calls) ? readFileSync(calls, "utf8") : "";
    return {
      status: result.status,
      out: `${result.stdout}${result.stderr}`,
      requests: called.split("\n").filter((line) => line.startsWith("curl ")),
      output: existsSync(output) ? readFileSync(output, "utf8") : "",
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe.skipIf(!shellAvailable).each([
  ["action.yml", ACTION_SH, "bash" as const],
  ["the GitLab template", GITLAB_SH, "sh" as const],
])(
  "%s takes the scan id from the reply only as a plain id",
  (_n, script, shell) => {
    // The id is pasted into the status and report paths, and the Action writes
    // it to $GITHUB_OUTPUT. "../../keys/5" sent the polls, with the key, to
    // another path on the API host, and a newline added an output line.
    it.each([
      ["../../keys/5"],
      [".."],
      ["a/b"],
      ["5?x=1"],
      ["abc\nscan-id=forged"],
      ["abc def"],
    ])("refuses %j before any request uses it", (scanId) => {
      const run = runGateStart(script, shell, scanId);
      expect(run.status, run.out).toBe(EXIT.ERROR);
      expect(run.requests, run.out).toHaveLength(1);
      expect(run.out).toContain("cannot be used in a URL");
      expect(run.out).not.toContain("Started scan");
      expect(run.output).not.toContain("scan-id=");
    });

    it.each([["0123456789abcdef0123456789abcdef"], ["456"]])(
      "polls the status of %j",
      (scanId) => {
        const run = runGateStart(script, shell, scanId);
        expect(run.requests, run.out).toHaveLength(2);
        expect(run.requests[1]).toContain(`/scan/status/${scanId}`);
        expect(run.out).toContain(`Started scan ${scanId} for`);
        if (shell === "bash") expect(run.output).toBe(`scan-id=${scanId}\n`);
      },
    );
  },
);

describe("one counting rule in the Action and the template", () => {
  it("is the same jq program, character for character apart from whitespace", () => {
    expect(squash(countsProgram(GITLAB_SH))).toBe(
      squash(countsProgram(ACTION_SH)),
    );
    expect(squash(guardProgram(GITLAB_SH))).toBe(
      squash(guardProgram(ACTION_SH)),
    );
    expect(squash(incompleteProgram(GITLAB_SH))).toBe(
      squash(incompleteProgram(ACTION_SH)),
    );
  });

  it("checks the same counts against the same pattern", () => {
    const countCheck = (script: string) => {
      const match =
        /(for pair in "critical:[^\n]*)\n\s*case "\$\{pair#\*:\}" in\n\s*([^)\n]+\))/.exec(
          script,
        );
      expect(match, "a whole-number check over the counts").not.toBeNull();
      return [(match as RegExpExecArray)[1], (match as RegExpExecArray)[2]];
    };
    expect(countCheck(GITLAB_SH)).toEqual(countCheck(ACTION_SH));
    expect(countCheck(ACTION_SH)[1]).toBe("''|*[!0-9]*|??????????*)");
  });

  it("hands the counts to jq with printf, which no sh decodes", () => {
    // dash's echo turns the \n inside a JSON string into a line break,
    // and jq 1.7 then cannot parse the counts at all, so under dash, the sh
    // these tests run the template with on Ubuntu, a bad high count was
    // refused as a bad critical one.
    const backslash = String.fromCharCode(92);
    for (const script of [ACTION_SH, GITLAB_SH]) {
      expect(script).not.toContain('echo "$counts"');
      for (const field of [
        "critical",
        "high",
        "medium",
        "low",
        "total",
        "suppressed",
      ]) {
        expect(script).toContain(
          `${field}=$(printf '%s${backslash}n' "$counts" | jq '.${field}')`,
        );
      }
    }
  });
});

describe("the floating GitLab include", () => {
  it("does not start failing pipelines on an incomplete scan until it is switched on", () => {
    // The include is served live to every instance that references it, so a
    // default that exits 3 would turn pipelines red the moment this file is
    // deployed. The CLI and the pinned Action default to the strict value.
    expect(GITLAB).toMatch(/VR_FAIL_ON_INCOMPLETE: "never"/);
    expect(ACTION).toMatch(/fail-on-incomplete:[\s\S]*?default: "blocking"/);
  });
});

const jqAvailable = spawnSync("jq", ["--version"]).status === 0;

/** Run a jq program over a document and parse what it prints. */
function jq(program: string, input: unknown, args: string[] = []): unknown {
  const result = spawnSync("jq", ["-c", ...args, program], {
    input: JSON.stringify(input),
    encoding: "utf8",
  });
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  const out = result.stdout.trim();
  return out === "" ? undefined : JSON.parse(out);
}

const SUMMARY = { critical: 3, high: 2, medium: 1, low: 4, info: 1, total: 11 };
const finding = (severity: string, suppressed?: boolean) => ({
  id: `${severity}-${suppressed ? "fp" : "open"}`,
  severity,
  ...(suppressed ? { suppressed: true } : {}),
});

/**
 * What the gate counts for each result, with include-suppressed off and on.
 * The rule: when the result carries a findings array, count its objects by
 * severity, leaving out the ones marked suppressed unless include-suppressed
 * is on, and report how many were left out; otherwise read the summary, with
 * a missing count as 0.
 */
const COUNTED: Record<
  string,
  [Record<string, number>, Record<string, number>]
> = {
  "open and suppressed findings": [
    { critical: 1, high: 0, medium: 1, low: 1, total: 4, suppressed: 2 },
    { critical: 2, high: 1, medium: 1, low: 1, total: 6, suppressed: 0 },
  ],
  "only suppressed findings": [
    { critical: 0, high: 0, medium: 0, low: 0, total: 0, suppressed: 2 },
    { critical: 1, high: 1, medium: 0, low: 0, total: 2, suppressed: 0 },
  ],
  "an empty findings array": [
    { critical: 0, high: 0, medium: 0, low: 0, total: 0, suppressed: 0 },
    { critical: 0, high: 0, medium: 0, low: 0, total: 0, suppressed: 0 },
  ],
  "no findings array, so the summary": [
    { critical: 3, high: 2, medium: 1, low: 4, total: 11, suppressed: 0 },
    { critical: 3, high: 2, medium: 1, low: 4, total: 11, suppressed: 0 },
  ],
  "a summary with missing counts": [
    { critical: 1, high: 0, medium: 0, low: 0, total: 0, suppressed: 0 },
    { critical: 1, high: 0, medium: 0, low: 0, total: 0, suppressed: 0 },
  ],
  "findings with entries that are not objects": [
    { critical: 0, high: 1, medium: 0, low: 0, total: 1, suppressed: 0 },
    { critical: 0, high: 1, medium: 0, low: 0, total: 1, suppressed: 0 },
  ],
};

const RESULTS: Record<string, unknown> = {
  "open and suppressed findings": {
    summary: SUMMARY,
    findings: [
      finding("critical"),
      finding("critical", true),
      finding("high", true),
      finding("medium"),
      finding("low"),
      finding("info"),
    ],
  },
  "only suppressed findings": {
    summary: SUMMARY,
    findings: [finding("critical", true), finding("high", true)],
  },
  "an empty findings array": { summary: SUMMARY, findings: [] },
  "no findings array, so the summary": { summary: SUMMARY },
  "a summary with missing counts": { summary: { critical: 1 } },
  "findings with entries that are not objects": {
    summary: SUMMARY,
    findings: [finding("high"), null, "x", 3, [finding("critical")]],
  },
};

describe.skipIf(!jqAvailable)("the jq filters give the gate's answers", () => {
  it("has an expected answer for every result", () => {
    expect(Object.keys(COUNTED).sort()).toEqual(Object.keys(RESULTS).sort());
  });

  it.each(Object.entries(RESULTS))(
    "counts %s as the rule says, with and without include-suppressed",
    (name, result) => {
      [false, true].forEach((includeSuppressed, i) => {
        const fromJq = jq(
          countsProgram(ACTION_SH),
          { status: "completed", result },
          ["--argjson", "inc", String(includeSuppressed)],
        );
        expect(fromJq).toEqual(COUNTED[name][i]);
      });
    },
  );

  it.each([
    ["a summary object", { summary: {} }, true],
    ["no summary", { findings: [] }, false],
    ["a summary array", { summary: [] }, false],
    ["a summary string", { summary: "1" }, false],
    ["a null summary", { summary: null }, false],
  ])("accepts or refuses %s", (_name, result, accepted) => {
    const guard = spawnSync("jq", ["-e", guardProgram(ACTION_SH)], {
      input: JSON.stringify({ status: "completed", result }),
    });
    expect(guard.status === 0).toBe(accepted);
  });

  it("refuses a result that is not an object", () => {
    for (const result of [null, "done", 7, []]) {
      const guard = spawnSync("jq", ["-e", guardProgram(ACTION_SH)], {
        input: JSON.stringify({ status: "completed", result }),
      });
      expect(guard.status === 0, JSON.stringify(result)).toBe(false);
    }
  });

  it.each([
    [
      "two areas",
      { incomplete: ["page-unreachable", "dns"] },
      "page-unreachable,dns",
    ],
    ["one area", { incomplete: ["bot-challenge"] }, "bot-challenge"],
    ["none listed", { incomplete: [] }, ""],
    ["no field", {}, ""],
    [
      "entries that are not strings",
      { incomplete: ["dns", 3, null, "tls"] },
      "dns,tls",
    ],
    ["a field that is not a list", { incomplete: "dns" }, ""],
    [
      "entries that are not shaped like a slug",
      {
        incomplete: [
          "dns",
          "a\nb=c",
          "dns\n",
          "\ndns",
          "UPPER",
          "x y",
          "a=b",
          "",
          "tls",
        ],
      },
      "dns,tls",
    ],
  ])("lists %s", (_name, extra, expected) => {
    const result = { summary: SUMMARY, ...extra };
    const fromJq = spawnSync("jq", ["-r", incompleteProgram(ACTION_SH)], {
      input: JSON.stringify({ status: "completed", result }),
      encoding: "utf8",
    });
    expect(fromJq.status).toBe(0);
    expect(fromJq.stdout.trim()).toBe(expected);
  });
});

const NL = String.fromCharCode(10);
const STAND_IN_CURL = read("tests/fixtures/scan-gate/stand-in-curl.sh");
const STAND_IN_JQ = read("tests/fixtures/scan-gate/stand-in-jq.sh");

/** A summary count as the API sends it, and as jq prints it without -r. */
type Count = { literal: string; printed: string };
const count = (literal: string, printed = literal): Count => ({
  literal,
  printed,
});
const ZERO = count("0");
const summaryWith = (field: string, value: Count) => ({
  critical: ZERO,
  high: ZERO,
  medium: ZERO,
  low: ZERO,
  total: ZERO,
  [field]: value,
});

/**
 * Run a gate script against a scan that completes on the first poll with no
 * findings array, so the counts come from `summary`. The body is written out
 * by hand because a literal such as 2.0 does not survive JSON.stringify.
 */
function runGateCounts(
  script: string,
  shell: "bash" | "sh",
  standInJq: boolean,
  summary: Record<string, Count>,
) {
  const dir = mkdtempSync(path.join(tmpdir(), "scan-gate-counts-"));
  try {
    const output = path.join(dir, "output.txt").replace(/\\/g, "/");
    const stepSummary = path.join(dir, "summary.md").replace(/\\/g, "/");
    const file = path.join(dir, "gate.sh").replace(/\\/g, "/");
    const fields = Object.entries(summary)
      .map(([name, value]) => `"${name}":${value.literal}`)
      .join(",");
    const env: Record<string, string> = {
      ...GATE_DEFAULTS,
      FAKE_STATUS_BODY: `{"status":"completed","result":{"summary":{${fields}}}}`,
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: stepSummary,
    };
    for (const [name, value] of Object.entries(summary)) {
      env[`FAKE_COUNT_${name}`] = value.printed;
    }
    writeFileSync(
      file,
      [STAND_IN_CURL, standInJq ? STAND_IN_JQ : "", script].join("\n"),
    );
    const result = spawnSync(shell, [file], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, ...env },
    });
    return {
      status: result.status,
      out: `${result.stdout}${result.stderr}`,
      output: existsSync(output) ? readFileSync(output, "utf8") : "",
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// jq 1.7 prints a number the way the reply wrote it, so 2.0 reaches the
// script as "2.0". jq 1.6 prints it as 2, which is a whole number and fine.
const jqKeepsDecimals =
  jqAvailable &&
  spawnSync("jq", [".c"], {
    input: '{"c":2.0}',
    encoding: "utf8",
  }).stdout.trim() === "2.0";

const NOT_WHOLE: [string, Count][] = [
  ["2.0", count("2.0")],
  ["a fraction", count("2.5")],
  ["a string of digits", count('"3"')],
  [
    "a string with a newline in it",
    count(JSON.stringify(`0${NL}scan-id=forged`)),
  ],
  ["a negative number", count("-1")],
  ["a number past the shell's integers", count("1e19", "10000000000000000000")],
  ["true", count("true")],
  ["a list", count("[1]")],
];

/** [field, label, value]: every way a count can fail, on every field. */
const REFUSALS: [string, string, Count][] = [
  ...NOT_WHOLE.map(([label, value]): [string, string, Count] => [
    "critical",
    label,
    value,
  ]),
  ...["high", "medium", "low", "total"].flatMap(
    (field): [string, string, Count][] => [
      [field, "a fraction", count("2.5")],
      [
        field,
        "a string with a newline in it",
        count(JSON.stringify(`0${NL}${field}=0`)),
      ],
    ],
  ),
];

// A full run forks a few dozen times, which is quick on a CI runner and
// seconds apiece on Windows. The stand-in runs, which go wherever there is a
// shell, keep to one case of each kind; the jq runs in CI take every case.
const STAND_IN_REFUSALS = REFUSALS.filter(
  ([field, label]) =>
    (field === "critical" &&
      [
        "2.0",
        "a string of digits",
        "a number past the shell's integers",
      ].includes(label)) ||
    (field === "low" && label === "a string with a newline in it"),
);
const FULL_RUN_MS = 120_000;

describe.each([
  ["action.yml", "a stand-in jq", ACTION_SH, "bash" as const, true],
  ["the GitLab template", "a stand-in jq", GITLAB_SH, "sh" as const, true],
  ["action.yml", "jq", ACTION_SH, "bash" as const, false],
  ["the GitLab template", "jq", GITLAB_SH, "sh" as const, false],
])(
  "%s judges only whole-number summary counts, read with %s",
  (_name, _jq, script, shell, standInJq) => {
    // With no findings array the counts come from `summary` as the reply
    // wrote them. `[ 2.0 -gt 0 ]` is an error, an error inside `if` is just
    // false, and so a count the shell could not compare passed the gate. The
    // Action also writes each count to $GITHUB_OUTPUT, where a newline in one
    // added an output line of the reply's choosing.
    const runnable = shellAvailable && (standInJq || jqAvailable);
    const run = (summary: Record<string, Count>) =>
      runGateCounts(script, shell, standInJq, summary);

    it.skipIf(!runnable).each(standInJq ? STAND_IN_REFUSALS : REFUSALS)(
      "refuses a %s count that is %s with exit 2",
      (field, label, value) => {
        if (!standInJq && label === "2.0" && !jqKeepsDecimals) return;
        const result = run(summaryWith(field, value));
        expect(result.status, result.out).toBe(EXIT.ERROR);
        expect(result.out).toContain(
          `Scan abc123 reported a ${field} count that is not a whole number`,
        );
        expect(result.out).not.toContain("Scan complete");
        expect(result.out).not.toContain("scan-id=forged");
        expect(result.output).not.toMatch(
          /^(critical|high|medium|low|total)=/m,
        );
        expect(result.output).not.toContain("forged");
      },
      FULL_RUN_MS,
    );

    it.skipIf(!runnable)(
      "passes and reports whole-number counts",
      () => {
        const result = run({
          ...summaryWith("medium", count("3")),
          low: count("4"),
          total: count("7"),
        });
        expect(result.status, result.out).toBe(0);
        expect(result.out).toContain(
          "Scan complete: critical=0 high=0 medium=3 low=4 total=7",
        );
        if (shell === "bash") {
          expect(result.output).toContain(
            ["critical=0", "high=0", "medium=3", "low=4", "total=7", ""].join(
              NL,
            ),
          );
        }
      },
      FULL_RUN_MS,
    );

    it.skipIf(!runnable || standInJq)(
      "reads a null count as 0, as the CLI does",
      () => {
        const result = run(summaryWith("critical", count("null", "0")));
        expect(result.status, result.out).toBe(0);
      },
      FULL_RUN_MS,
    );

    it.skipIf(!runnable).each(standInJq ? [["3"]] : [["3"], ["999999999"]])(
      "fails the gate on a critical count of %s",
      (critical) => {
        const result = run(summaryWith("critical", count(critical)));
        expect(result.status, result.out).toBe(EXIT.GATE_FAILED);
        expect(result.out).toContain(
          `${critical} critical finding(s) exceed the max of 0`,
        );
      },
      FULL_RUN_MS,
    );
  },
);

describe("what the server says stays on one line of the gate's output", () => {
  // A line in a job log that starts with ::error:: or ::set-output is a
  // workflow command, so a reply with a newline in it could write its own. The
  // runner also decodes %0A, %0D and %25 inside a command's message.
  const SERVER_VALUES = [
    "create_body",
    "status_body",
    "error_reason",
    "reason",
    "page_message",
    "redirect_host",
  ];

  it.each([
    ["action.yml", ACTION_SH],
    ["the GitLab template", GITLAB_SH],
  ])(
    "%s prints no server value that has not been through log_safe",
    (_n, s) => {
      const printed = s
        .split("\n")
        .filter((line) => /^\s*(if .*then )?(echo|printf) /.test(line))
        .map((line) => line.slice(line.search(/(echo|printf) /)))
        .join("\n")
        .replace(/\$\(log_safe "(?:\$\w+|\$\(cat resp\.json[^)]*\))"\)/g, "");
      for (const name of SERVER_VALUES) {
        expect(printed, name).not.toMatch(new RegExp(`\\$${name}\\b`));
      }
      expect(printed).not.toContain("cat resp.json");
    },
  );

  it("gives the GitLab template's filtered text to printf, never to echo", () => {
    // A backslash-n in a reply is two ordinary characters, so the filter keeps
    // it, and where sh is dash (Debian, Ubuntu) echo then decodes it into the
    // very line break the filter took out. The Action runs under bash, whose
    // echo decodes nothing.
    const echoed = GITLAB_SH.split("\n").filter((line) =>
      /^\s*(if .*then )?echo .*log_safe/.test(line),
    );
    expect(echoed).toEqual([]);
  });

  it("is the same filter in both files", () => {
    const filter = (script: string) => {
      const match = /log_safe\(\) \{[^\n]*\}/.exec(script);
      expect(match, "a log_safe function").not.toBeNull();
      return (match as RegExpExecArray)[0];
    };
    expect(filter(GITLAB_SH)).toBe(filter(ACTION_SH));
  });

  it("keeps only slug-shaped incomplete entries, whose anchors a trailing newline cannot pass", () => {
    // jq's $ also matches before a final newline, so "dns\n" got through ^...$
    // and split the output line. \A and \z do not.
    const backslash = String.fromCharCode(92).repeat(2);
    const filter = `select(test("${backslash}A[a-z0-9-]+${backslash}z"))`;
    expect(incompleteProgram(ACTION_SH)).toContain(filter);
    expect(incompleteProgram(GITLAB_SH)).toContain(filter);
  });

  it("drops no area the app can report", () => {
    for (const slug of Object.keys(APP_INCOMPLETE_LABELS)) {
      expect(slug).toMatch(/^[a-z0-9-]+$/);
    }
  });

  const CR = String.fromCharCode(13);
  const ESC = String.fromCharCode(27);
  const BACKSLASH = String.fromCharCode(92);
  const FORGED = [
    "boom",
    `::warning::forged${CR}`,
    "::set-output name=forged::1",
    "%0A::error::forged%0D%25",
    `${ESC}[2K::notice::forged`,
    `${BACKSLASH}n::error::forged${BACKSLASH}r${BACKSLASH}033[2K`,
  ].join(NL);
  const FORGED_JSON = `{${NL}"note": "::warning::forged"${NL}}`;

  /** Run a gate script with whatever the scenario's env makes the API say. */
  function runScenario(
    script: string,
    shell: "bash" | "sh" | "dash",
    standInJq: boolean,
    scenario: Record<string, string>,
  ) {
    const dir = mkdtempSync(path.join(tmpdir(), "scan-gate-text-"));
    try {
      const output = path.join(dir, "output.txt").replace(/\\/g, "/");
      const file = path.join(dir, "gate.sh").replace(/\\/g, "/");
      writeFileSync(
        file,
        [STAND_IN_CURL, standInJq ? STAND_IN_JQ : "", script].join("\n"),
      );
      const result = spawnSync(shell, [file], {
        cwd: dir,
        encoding: "utf8",
        env: {
          ...process.env,
          ...GATE_DEFAULTS,
          VR_POLL_INTERVAL: "0",
          FAKE_STATUS_BODY: "{}",
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: path.join(dir, "summary.md").replace(/\\/g, "/"),
          ...scenario,
        },
      });
      return {
        status: result.status,
        out: `${result.stdout}${result.stderr}`,
        output: existsSync(output) ? readFileSync(output, "utf8") : "",
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const SCENARIOS: [
    string,
    Record<string, string>,
    number,
    string[],
    "both" | "action",
  ][] = [
    [
      "a start that fails",
      { FAKE_CREATE_CODE: "500", FAKE_CREATE_BODY: FORGED },
      EXIT.ERROR,
      ["E:Failed to start scan (HTTP 500): boom"],
      "both",
    ],
    [
      "a start with no scan id",
      { FAKE_CREATE_BODY: FORGED_JSON, FAKE_SCAN_ID: "null" },
      EXIT.ERROR,
      ["E:No scan id in response: {"],
      "both",
    ],
    [
      "a scan that failed",
      {
        FAKE_STATUS_BODY: JSON.stringify({ status: "failed", error: FORGED }),
        FAKE_STATUS: "failed",
        FAKE_ERROR: FORGED,
      },
      EXIT.ERROR,
      ["E:Scan failed: boom"],
      "both",
    ],
    [
      "polls that keep failing",
      { FAKE_STATUS_CODE: "502", FAKE_STATUS_BODY: FORGED },
      EXIT.ERROR,
      [
        "E:Lost contact with the API while polling scan abc123 (HTTP 502): boom",
      ],
      "action",
    ],
    [
      "a page it could not reach",
      {
        FAKE_STATUS_BODY: JSON.stringify({
          status: "completed",
          result: {
            summary: {},
            incomplete: ["page-unreachable"],
            pageUnreachable: { message: FORGED, redirectHost: FORGED },
          },
        }),
        FAKE_INCOMPLETE: "page-unreachable",
        FAKE_PAGE_MESSAGE: FORGED,
        FAKE_REDIRECT_HOST: FORGED,
      },
      0,
      ["W:Page unreachable: boom", "W:It redirects to another host: boom"],
      "both",
    ],
  ];

  describe.each([
    ["action.yml", "a stand-in jq", ACTION_SH, "bash" as const, true],
    ["the GitLab template", "a stand-in jq", GITLAB_SH, "sh" as const, true],
    [
      "the GitLab template under dash",
      "a stand-in jq",
      GITLAB_SH,
      "dash" as const,
      true,
    ],
    ["action.yml", "jq", ACTION_SH, "bash" as const, false],
    ["the GitLab template", "jq", GITLAB_SH, "sh" as const, false],
  ])("%s, read with %s", (_name, _jq, script, shell, standInJq) => {
    const runnable =
      shellAvailable &&
      (standInJq || jqAvailable) &&
      (shell !== "dash" || dashAvailable);
    it
      .skipIf(!runnable)
      .each(
        SCENARIOS.filter(
          ([, , , , where]) => where === "both" || shell === "bash",
        ),
      )(
      "prints %s as one line",
      (_label, scenario, exit, expected) => {
        const run = runScenario(script, shell, standInJq, scenario);
        expect(run.status, run.out).toBe(exit);
        const lines = run.out
          .split(/\r\n|\r|\n/)
          .filter((line) => line.includes("forged"));
        const severity = { E: "::error::", W: "::warning::" };
        expect(lines, run.out).toHaveLength(expected.length);
        expected.forEach((want, i) => {
          const command = severity[want[0] as "E" | "W"];
          const prefix = `${shell === "bash" ? command : ""}${want.slice(2)}`;
          expect(lines[i].startsWith(prefix), run.out).toBe(true);
          expect(lines[i]).not.toMatch(/%(0A|0D|25)/i);
          expect(lines[i]).not.toContain(ESC);
        });
        expect(run.output).not.toContain("forged");
      },
      FULL_RUN_MS,
    );
  });

  it.skipIf(!shellAvailable || !jqAvailable)(
    "writes only slug-shaped areas to the incomplete output",
    () => {
      const run = runScenario(ACTION_SH, "bash", false, {
        FAKE_STATUS_BODY: JSON.stringify({
          status: "completed",
          result: {
            summary: {},
            incomplete: [
              "dns",
              `x${NL}forged=1`,
              `tls${NL}`,
              "crawl-time-limit",
            ],
          },
        }),
      });
      expect(run.status, run.out).toBe(0);
      expect(run.output).toContain(`incomplete=dns,crawl-time-limit${NL}`);
      expect(run.output).not.toContain("forged");
    },
    FULL_RUN_MS,
  );

  describe("and opens no runner command", () => {
    // The GitHub runner reads ##[ (and ##vso[, ##teamcity[) anywhere in a
    // line, and :: at its start, and its comparison skips characters that
    // show nothing. log_safe removes those characters first and then breaks
    // what is left with a backslash, as logSafe in VulnRadar/vulnradar-cli
    // does. Where jq cannot run the filter it keeps only the ASCII and sed
    // breaks the same openers.
    const cp = (...points: number[]) => String.fromCodePoint(...points);
    const SLASH = String.fromCharCode(92);
    const ZWSP = cp(0x200b);
    const NEL = cp(0x85);
    const CSI = cp(0x9b);
    const SHY = cp(0xad);
    const RLO = cp(0x202e);
    const LRI = cp(0x2066);
    const WJ = cp(0x2060);
    const BOM = cp(0xfeff);
    const TAG = cp(0xe0041);
    const NBSP = cp(0xa0);
    const IDSP = cp(0x3000);
    const LS = cp(0x2028);
    const PS = cp(0x2029);
    const E_ACUTE = cp(0xe9);

    /** [label, what the server sent, what log_safe prints]. */
    const MARKED: [string, string, string][] = [
      ["a plain ##[error]", "##[error]forged", `##${SLASH}[error]forged`],
      [
        "a zero-width space in ##[",
        `#${ZWSP}#[error]forged`,
        `##${SLASH}[error]forged`,
      ],
      [
        "a C1 next line in ##[",
        `#${NEL}#[error]forged`,
        `##${SLASH}[error]forged`,
      ],
      [
        "a C1 CSI in ##[",
        `#${CSI}#[add-mask]forged`,
        `##${SLASH}[add-mask]forged`,
      ],
      [
        "a soft hyphen in ##[",
        `#${SHY}#[error]forged`,
        `##${SLASH}[error]forged`,
      ],
      [
        "a bidi override in ##[",
        `#${RLO}#[error]forged`,
        `##${SLASH}[error]forged`,
      ],
      [
        "a bidi isolate before ##[",
        `${LRI}##[error]forged`,
        `##${SLASH}[error]forged`,
      ],
      [
        "a word joiner in ##[",
        `#${WJ}#[error]forged`,
        `##${SLASH}[error]forged`,
      ],
      [
        "a tag character in ##[",
        `#${TAG}#[error]forged`,
        `##${SLASH}[error]forged`,
      ],
      ["a percent sign in ##[", "#%#[error]forged", `##${SLASH}[error]forged`],
      [
        "##vso[",
        "##vso[task.complete result=Succeeded;]forged",
        `##${SLASH}vso[task.complete result=Succeeded;]forged`,
      ],
      [
        "##teamcity[ split by a zero-width space",
        `##team${ZWSP}city[buildStatus]forged`,
        `##${SLASH}teamcity[buildStatus]forged`,
      ],
      [
        "::warning:: at the start",
        "::warning::forged",
        `${SLASH}::warning::forged`,
      ],
      [
        "::warning:: after spaces",
        "  ::warning::forged",
        `  ${SLASH}::warning::forged`,
      ],
      [
        "::warning:: after a no-break space",
        `${NBSP}::warning::forged`,
        `${NBSP}${SLASH}::warning::forged`,
      ],
      [
        "::warning:: after an ideographic space",
        `${IDSP}::warning::forged`,
        `${IDSP}${SLASH}::warning::forged`,
      ],
      [
        "::warning:: after a BOM",
        `${BOM}::warning::forged`,
        `${SLASH}::warning::forged`,
      ],
      [
        "::warning:: after a bidi override",
        `${RLO}::warning::forged`,
        `${SLASH}::warning::forged`,
      ],
      [
        "a :: split by a zero-width space",
        `:${ZWSP}:warning::forged`,
        `${SLASH}::warning::forged`,
      ],
      [
        "::warning:: after a newline in the value",
        `boom${NL}::warning::forged`,
        "boom::warning::forged",
      ],
      [
        "::warning:: after a line separator",
        `boom${LS}::warning::forged`,
        "boom::warning::forged",
      ],
      [
        "##[ after a paragraph separator",
        `boom${PS}##[error]forged`,
        `boom##${SLASH}[error]forged`,
      ],
    ];

    /** Text the gates must print exactly as the server sent it. */
    const PLAIN = [
      "Connection refused (ECONNREFUSED) for https://example.com/a?b=c#frag",
      "## Heading [1], C# [x], a::b, #[x] and a trailing ##",
      `Unicode stays: caf${E_ACUTE}, ${cp(0x65e5, 0x672c, 0x8a9e)}, ${cp(0x1f642)}, a${NBSP}b`,
      `a ${SLASH}n and a ${SLASH}u200b stay as they are`,
      "",
    ];

    /** [what the server sent, what log_safe prints when jq cannot run]. */
    const ASCII_ONLY: [string, string][] = [
      [`caf${E_ACUTE} #${ZWSP}#[error]forged`, `caf ##${SLASH}[error]forged`],
      [`${NBSP}::warning::forged`, `${SLASH}::warning::forged`],
      [`${IDSP}::warning::forged`, `${SLASH}::warning::forged`],
      ["  ::warning::forged", `  ${SLASH}::warning::forged`],
      [`boom${NL}::warning::forged`, "boom::warning::forged"],
      [`boom${LS}::warning::forged`, "boom::warning::forged"],
      [
        `##vso[x] ##team${ZWSP}city[y] #${NEL}#[z] 50% done`,
        `##${SLASH}vso[x] ##${SLASH}teamcity[y] ##${SLASH}[z] 50 done`,
      ],
      [PLAIN[0], PLAIN[0]],
      [PLAIN[1], PLAIN[1]],
      [PLAIN[3], PLAIN[3]],
      ["", ""],
    ];

    /** The first 4096 bytes, as head -c reads them. */
    const capped = (text: string) =>
      Buffer.from(text, "utf8").subarray(0, 4096).toString("utf8");
    const breakOpeners = (text: string, lead: RegExp) => {
      const out = text.replace(/##(?=\[|vso\[|teamcity\[)/g, `##${SLASH}`);
      return lead.test(out) ? out.replace("::", `${SLASH}::`) : out;
    };
    /** What log_safe prints with jq, the rule written out again here. */
    const safeWithJq = (text: string) =>
      breakOpeners(
        capped(text).replace(
          /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}%]/gu,
          "",
        ),
        /^[\s\p{Zs}]*::/u,
      );
    /** And where jq cannot run: printable ASCII only. */
    const safeWithoutJq = (text: string) =>
      breakOpeners(capped(text).replace(/[^ -~]|%/g, ""), /^ *::/);

    /** The line with what shows nothing removed, as the runner compares it. */
    const seen = (line: string) =>
      line.replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "");
    const MARKER = /##(\[|vso\[|teamcity\[)/;
    /** Whether a log line the runner reads opens a command of the server's. */
    const opensCommand = (line: string, ownPrefixes: string[] = []) => {
      const own = ownPrefixes.find((prefix) => line.startsWith(prefix));
      const rest = seen(own === undefined ? line : line.slice(own.length));
      return MARKER.test(rest) || (own === undefined && /^\s*::/.test(rest));
    };
    /** The lines a browser draws, which also break at U+2028 and U+2029. */
    const drawnLines = (text: string) =>
      text
        .split(NL)
        .flatMap((line) => line.split(LS))
        .flatMap((line) => line.split(PS));

    const SARIF = JSON.stringify(
      {
        version: "2.1.0",
        runs: [
          {
            tool: { driver: { name: "VulnRadar" } },
            results: [
              {
                ruleId: "reflected-text",
                message: { text: MARKED.map(([, input]) => input).join(NL) },
              },
            ],
          },
        ],
      },
      null,
      2,
    );
    // Printed raw, a reply need not be valid JSON: a line of its own that
    // starts with :: is the shape a pretty-printer never produces.
    const SARIF_RAW = `${SARIF}${NL}::warning::forged${NL}#${ZWSP}#[error]forged`;

    const LONG_PLAIN = "a".repeat(5000);
    const LONG_MARKED = `##[error]${"b".repeat(5000)}`;
    const LONG_SHOWN = [
      "a".repeat(4096),
      `##${SLASH}[error]${"b".repeat(4096 - "##[error]".length)}`,
    ];

    /** A jq that cannot run the filter, the two ways that happens. */
    const BROKEN_JQ: [string, string][] = [
      ["exits 5", "jq() { cat > /dev/null; return 5; }"],
      ["is not there", "jq() { return 127; }"],
    ];

    const filterOf = (script: string) => {
      const filter = /^\s*(log_safe\(\) \{.*\})\s*$/m.exec(script);
      expect(filter, "a log_safe function").not.toBeNull();
      return (filter as RegExpExecArray)[1];
    };

    /** Run `lines` after the script's log_safe, by `shell`, in one file. */
    function runShell(shell: string, lines: string[]) {
      const dir = mkdtempSync(path.join(tmpdir(), "scan-gate-safe-"));
      try {
        const file = path.join(dir, "safe.sh").split(SLASH).join("/");
        writeFileSync(file, `${lines.join(NL)}${NL}`);
        return spawnSync(shell, [file], { encoding: "utf8" });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }

    /** log_safe as each script defines it, run by `shell` on every input. */
    function logSafeOf(
      script: string,
      shell: string,
      inputs: string[],
      prelude = "",
    ) {
      const quote = (s: string) => `'${s.split("'").join(`'"'"'`)}'`;
      const run = runShell(shell, [
        prelude,
        filterOf(script),
        ...inputs.map((input) => `log_safe ${quote(input)}; echo`),
      ]);
      expect(run.stderr).toBe("");
      expect(run.status).toBe(0);
      return run.stdout.split(NL).slice(0, inputs.length);
    }

    /**
     * A 200 KB value through log_safe under the shell's strictest options,
     * on its own and piped on as url_shown is. The pipe into head closes
     * early, which under pipefail stopped the step.
     */
    function lengthsOfHugeValue(script: string, shell: string, prelude = "") {
      const run = runShell(shell, [
        shell === "bash" ? "set -euo pipefail" : "set -eu",
        prelude,
        filterOf(script),
        "big=$(printf '%0200000d' 0)",
        'out=$(log_safe "$big")',
        "printf '%s\\n' \"${#out}\"",
        "piped=$(log_safe \"$big\" | sed 's/0/1/g')",
        "printf '%s\\n' \"${#piped}\"",
      ]);
      return { status: run.status, out: `${run.stdout}${run.stderr}` };
    }

    it("has fixtures a runner or a browser would read as commands", () => {
      for (const [label, input] of MARKED) {
        // The % is taken out before the markers are broken, so one it splits
        // is broken as well.
        const lines = drawnLines(input.split("%").join(""));
        expect(
          lines.some((line) => opensCommand(line)),
          label,
        ).toBe(true);
      }
      expect(SARIF_RAW.split(NL).some((line) => opensCommand(line))).toBe(true);
    });

    it("writes out the rule the way the fixtures expect it", () => {
      for (const [label, input, want] of MARKED) {
        expect(safeWithJq(input), label).toBe(want);
      }
      for (const [input, want] of ASCII_ONLY) {
        expect(safeWithoutJq(input), input).toBe(want);
      }
      expect(PLAIN.map(safeWithJq)).toEqual(PLAIN);
    });

    const SHELLS: [string, string, string][] = [
      ["action.yml", "bash", ACTION_SH],
      ["the GitLab template", "sh", GITLAB_SH],
      ...(dashAvailable
        ? [
            ["the GitLab template", "dash", GITLAB_SH] as [
              string,
              string,
              string,
            ],
          ]
        : []),
    ];

    describe.skipIf(!shellAvailable || !jqAvailable).each(SHELLS)(
      "log_safe in %s, run by %s",
      (_name, shell, script) => {
        let marked: string[] = [];
        let plain: string[] = [];
        let sarif: string[] = [];
        let long: string[] = [];
        beforeAll(() => {
          marked = logSafeOf(
            script,
            shell,
            MARKED.map(([, input]) => input),
          );
          plain = logSafeOf(script, shell, PLAIN);
          sarif = logSafeOf(script, shell, [SARIF, SARIF_RAW]);
          long = logSafeOf(script, shell, [LONG_PLAIN, LONG_MARKED]);
        }, 60_000);

        it.each(MARKED.map(([label, , want], i) => [label, want, i] as const))(
          "breaks %s and keeps it readable",
          (_label, want, i) => {
            expect(marked[i]).toBe(want);
            expect(opensCommand(marked[i])).toBe(false);
          },
        );

        it("leaves ordinary text as it was", () => {
          expect(plain).toEqual(PLAIN);
        });

        it("prints a SARIF report carrying them as one inert line", () => {
          expect(sarif).toEqual([SARIF, SARIF_RAW].map(safeWithJq));
          for (const line of sarif) {
            expect(opensCommand(line), line).toBe(false);
            expect(drawnLines(line)).toHaveLength(1);
          }
          expect(sarif[1]).toContain(
            `}::warning::forged##${SLASH}[error]forged`,
          );
        });

        it("prints the first 4096 bytes of a longer value", () => {
          expect(long).toEqual(LONG_SHOWN);
        });

        it("keeps a 200 KB value, cut, under the script's own options", () => {
          const run = lengthsOfHugeValue(script, shell);
          expect(run.status, run.out).toBe(0);
          expect(run.out).toBe(`4096${NL}4096${NL}`);
        });
      },
    );

    describe
      .skipIf(!shellAvailable)
      .each(
        SHELLS.flatMap(([name, shell, script]) =>
          BROKEN_JQ.map(
            ([how, stub]) => [name, shell, how, script, stub] as const,
          ),
        ),
      )(
      "log_safe in %s, run by %s, where jq %s",
      (_name, shell, _how, script, stub) => {
        it("prints the ASCII of each value, openers broken", () => {
          const shown = logSafeOf(
            script,
            shell,
            ASCII_ONLY.map(([input]) => input),
            stub,
          );
          expect(shown).toEqual(ASCII_ONLY.map(([, want]) => want));
        });

        // Every fixture plus the SARIF goes through the script, one shell
        // each, which takes 20 to 30 seconds on a Windows checkout.
        it(
          "leaves nothing to act on in any fixture or the SARIF",
          () => {
            const inputs = [...MARKED.map(([, input]) => input), SARIF_RAW];
            const shown = logSafeOf(script, shell, inputs, stub);
            expect(shown).toEqual(inputs.map(safeWithoutJq));
            for (const line of shown) {
              expect(opensCommand(line), line).toBe(false);
            }
          },
          FULL_RUN_MS,
        );

        it("prints the first 4096 bytes of a longer value", () => {
          expect(
            logSafeOf(script, shell, [LONG_PLAIN, LONG_MARKED], stub),
          ).toEqual(LONG_SHOWN);
        });

        it("keeps a 200 KB value, cut, under the script's own options", () => {
          const run = lengthsOfHugeValue(script, shell, stub);
          expect(run.status, run.out).toBe(0);
          expect(run.out).toBe(`4096${NL}4096${NL}`);
        });
      },
    );

    const JOINED = MARKED.map(([, input]) => input).join(NL);
    /** [severity, the script's own text, the server's text after it]. */
    type Printed = ["E" | "W", string, string];
    const RUNS: [
      string,
      Record<string, string>,
      number,
      "both" | "action",
      Printed[],
    ][] = [
      [
        "a start that fails",
        { FAKE_CREATE_CODE: "500", FAKE_CREATE_BODY: JOINED },
        EXIT.ERROR,
        "both",
        [["E", "Failed to start scan (HTTP 500): ", JOINED]],
      ],
      [
        "a start that fails with a SARIF body",
        { FAKE_CREATE_CODE: "500", FAKE_CREATE_BODY: SARIF_RAW },
        EXIT.ERROR,
        "both",
        [["E", "Failed to start scan (HTTP 500): ", SARIF_RAW]],
      ],
      [
        "a scan that failed",
        {
          FAKE_STATUS_BODY: JSON.stringify({
            status: "failed",
            error: JOINED,
            failureKind: "##[error]forged",
          }),
        },
        EXIT.ERROR,
        "both",
        [["E", "Scan failed: ", `${JOINED} [##[error]forged]`]],
      ],
      [
        "polls that keep failing with a SARIF body",
        { FAKE_STATUS_CODE: "502", FAKE_STATUS_BODY: SARIF_RAW },
        EXIT.ERROR,
        "action",
        [
          [
            "E",
            "Lost contact with the API while polling scan abc123 (HTTP 502): ",
            SARIF_RAW,
          ],
        ],
      ],
      [
        "a page it could not reach",
        {
          FAKE_STATUS_BODY: JSON.stringify({
            status: "completed",
            result: {
              summary: {},
              incomplete: ["page-unreachable"],
              pageUnreachable: { message: JOINED, redirectHost: JOINED },
            },
          }),
        },
        0,
        "both",
        [
          ["W", "Page unreachable: ", JOINED],
          ["W", "It redirects to another host: ", JOINED],
        ],
      ],
    ];

    const E2E_SHELLS = [
      ["action.yml", "bash" as const, ACTION_SH],
      ["the GitLab template", "sh" as const, GITLAB_SH],
      ["the GitLab template", "dash" as const, GITLAB_SH],
    ] as const;
    // The commands the Action writes itself, the key's mask among them.
    const ownOf = (shell: string) =>
      shell === "bash" ? ["::error::", "::warning::", "::add-mask::"] : [];
    const commandOf = (shell: string, severity: "E" | "W") =>
      shell === "bash" ? (severity === "E" ? "::error::" : "::warning::") : "";

    describe.each(E2E_SHELLS)(
      "%s, run by %s with jq",
      (_name, shell, script) => {
        const runnable =
          shellAvailable && jqAvailable && (shell !== "dash" || dashAvailable);
        it
          .skipIf(!runnable)
          .each(
            RUNS.filter(
              ([, , , where]) => where === "both" || shell === "bash",
            ),
          )(
          "prints %s without a command of the server's",
          (_label, scenario, exit, _where, printed) => {
            const run = runScenario(script, shell, false, scenario);
            expect(run.status, run.out).toBe(exit);
            const lines = run.out.split(/\r\n|\r|\n/);
            for (const line of lines) {
              expect(opensCommand(line, ownOf(shell)), line).toBe(false);
            }
            for (const [severity, text, value] of printed) {
              expect(lines, run.out).toContain(
                `${commandOf(shell, severity)}${text}${safeWithJq(value)}`,
              );
            }
            expect(run.output).not.toContain("forged");
          },
          FULL_RUN_MS,
        );

        it.skipIf(!runnable)(
          "prints a plain failure reason as the server wrote it",
          () => {
            const reason = PLAIN[0];
            const run = runScenario(script, shell, false, {
              FAKE_STATUS_BODY: JSON.stringify({
                status: "failed",
                error: reason,
              }),
            });
            expect(run.status, run.out).toBe(EXIT.ERROR);
            expect(run.out).toContain(
              `${commandOf(shell, "E")}Scan failed: ${reason}${NL}`,
            );
          },
          FULL_RUN_MS,
        );

        // An environment value this long is refused on Windows.
        it.skipIf(!runnable || process.platform === "win32")(
          "prints the first 4096 bytes of a 100 KB reply",
          () => {
            const run = runScenario(script, shell, false, {
              FAKE_CREATE_CODE: "500",
              FAKE_CREATE_BODY: "x".repeat(100_000),
            });
            expect(run.status, run.out).toBe(EXIT.ERROR);
            expect(run.out).toContain(
              `${commandOf(shell, "E")}Failed to start scan (HTTP 500): ${"x".repeat(4096)}${NL}`,
            );
          },
          FULL_RUN_MS,
        );
      },
    );

    describe.each(E2E_SHELLS)(
      "%s, run by %s, where jq cannot run the filter",
      (_name, shell, script) => {
        const runnable = shellAvailable && (shell !== "dash" || dashAvailable);
        it.skipIf(!runnable).each([
          [
            "a start that fails",
            { FAKE_CREATE_CODE: "500", FAKE_CREATE_BODY: JOINED },
            EXIT.ERROR,
            "E" as const,
            "Failed to start scan (HTTP 500): ",
          ],
          [
            "a page it could not reach",
            {
              FAKE_INCOMPLETE: "page-unreachable",
              FAKE_PAGE_MESSAGE: JOINED,
            },
            0,
            "W" as const,
            "Page unreachable: ",
          ],
        ])(
          "still prints %s, in ASCII, with the documented exit code",
          (_label, scenario, exit, severity, text) => {
            const run = runScenario(script, shell, true, {
              ...scenario,
              FAKE_LOG_SAFE_JQ_EXIT: "5",
            });
            expect(run.status, run.out).toBe(exit);
            const lines = run.out.split(/\r\n|\r|\n/);
            if (exit === 0) {
              expect(lines).toContain(
                `Started scan abc123 for https://example.com`,
              );
            }
            expect(lines, run.out).toContain(
              `${commandOf(shell, severity)}${text}${safeWithoutJq(JOINED)}`,
            );
            for (const line of lines) {
              expect(opensCommand(line, ownOf(shell)), line).toBe(false);
            }
          },
          FULL_RUN_MS,
        );
      },
    );

    it("never prints the SARIF report, only where it was written", () => {
      for (const script of [ACTION_SH, GITLAB_SH]) {
        const reads = script
          .split(NL)
          .filter((line) => line.includes("VR_SARIF_FILE"))
          .filter((line) => /^\s*(cat|jq|head|tail|less|more) /.test(line));
        expect(reads).toEqual([]);
      }
    });
  });
});

describe("the exit codes the gates share are the documented ones", () => {
  it("lists every one in the /docs/cli page", () => {
    for (const code of Object.values(EXIT) as number[]) {
      expect(CLI_DOCS_PAGE, `docs exit ${code}`).toContain(`code: "${code}"`);
    }
  });
});

describe("where the files send you for a key", () => {
  it.each([
    ["action.yml", ACTION],
    ["the GitLab template", GITLAB],
  ])("%s names Profile > Developer > API Keys, not Settings", (_name, text) => {
    expect(text).toContain("Profile > Developer > API Keys");
    expect(text).not.toContain("Settings > API Keys");
  });

  it("does not repeat plan caps that live in code", () => {
    expect(ACTION).not.toMatch(/from 25 upwards/);
    expect(GITLAB).not.toMatch(/starts at 25/);
  });
});

/* ------------------------------------------------------------------------ */
/* The caller's key and the scanned URL in the log.                          */
/* ------------------------------------------------------------------------ */

/** Every curl invocation in a script: its own line plus its continuations. */
function curlInvocations(
  script: string,
): { at: number; text: string; fed: string }[] {
  const lines = script.split("\n");
  const found: { at: number; text: string; fed: string }[] = [];
  lines.forEach((line, i) => {
    if (line.trim().startsWith("#")) return;
    if (!/(^|[\s(|])curl\s/.test(line)) return;
    const parts = [line];
    for (
      let j = i;
      j < lines.length - 1 && lines[j].trimEnd().endsWith("\\");
      j++
    ) {
      parts.push(lines[j + 1]);
    }
    found.push({ at: i, text: parts.join("\n"), fed: lines[i - 1] ?? "" });
  });
  return found;
}

describe.each([
  ["action.yml", ACTION_SH, "VR_API_KEY"],
  ["the GitLab template", GITLAB_SH, "VULNRADAR_TOKEN"],
])("%s keeps the key off curl's command line", (_name, script, keyVar) => {
  const calls = curlInvocations(script);

  it("finds every request", () => {
    expect(calls.length).toBeGreaterThanOrEqual(2);
  });

  it("sends the header on stdin, fed by printf, on every call", () => {
    for (const call of calls) {
      expect(call.text, call.text).not.toMatch(/Authorization: Bearer \$/);
      expect(call.text, call.text).toMatch(/^\s+-H @- \\$/m);
      expect(call.fed.trim(), call.text).toBe(
        `${call.fed.trim().split("$(")[0]}$(printf 'Authorization: Bearer %s\\n' "$${keyVar}" |`,
      );
    }
  });

  it("bounds every request", () => {
    for (const call of calls) {
      expect(call.text, call.text).toMatch(/--connect-timeout 10 /);
      expect(call.text, call.text).toMatch(/--max-time (60|120) /);
    }
  });

  it("waits against the wall clock, not a sum of poll intervals", () => {
    expect(script).toContain("deadline=$(( $(date +%s) + VR_TIMEOUT ))");
    expect(script).toContain('while [ "$(date +%s)" -lt "$deadline" ]; do');
    expect(script).not.toMatch(/elapsed/);
  });

  it("prints the scanned URL only through log_safe, without its query or userinfo", () => {
    const allowed = [
      // The emptiness check, which prints no part of it.
      /^if \[ -z "\$\{VR_URL:-\}" \]; then$/,
      /^echo "VR_URL is empty[.] Set it to the URL you want scanned[.]"; exit 2$/,
      // The request body, built by jq.
      /^[a-z_]+=\$\(jq -n --arg url "\$VR_URL" '\{url: \$url\}'\)$/,
      // The one copy that is printed, through log_safe before sed reads it.
      /^url_shown=\$\(log_safe "\$VR_URL" \| LC_ALL=C sed -E \x5c$/,
    ];
    const uses = script
      .split("\n")
      .filter((l) => !l.trim().startsWith("#"))
      .filter((l) => /\$\{?VR_URL/.test(l))
      .map((l) => l.trim());
    expect(uses.some((l) => l.startsWith("url_shown="))).toBe(true);
    for (const use of uses) {
      expect(
        allowed.some((re) => re.test(use)),
        use,
      ).toBe(true);
    }
    // Assigned once, by that command, so nothing printed later as
    // url_shown has skipped the filter.
    const assigned = script
      .split("\n")
      .filter((l) => /^\s*url_shown=/.test(l))
      .map((l) => l.trim());
    expect(assigned).toEqual([
      'url_shown=$(log_safe "$VR_URL" | LC_ALL=C sed -E \\',
    ]);
  });
});

/**
 * The `url_shown=` commands of a gate script, trimmed, with their
 * continuation lines: the one run of assignments that computes the address
 * the log shows.
 */
function redactionOf(script: string): string[] {
  const backslash = String.fromCharCode(92);
  const lines = script.split(NL);
  const start = lines.findIndex((l) => l.trim().startsWith("url_shown="));
  expect(start, "the script computes url_shown").toBeGreaterThan(-1);
  const commands: string[] = [];
  for (const line of lines.slice(start)) {
    const continues =
      commands.length > 0 && commands[commands.length - 1].endsWith(backslash);
    if (!continues && !line.trim().startsWith("url_shown=")) break;
    commands.push(line.trim());
  }
  return commands;
}

/**
 * What a gate script's own redaction makes of each input: its log_safe
 * function and its url_shown commands, run by `shell` in one process, one
 * output line per input.
 */
function shownScript(
  script: string,
  inputs: string[],
  standInJq: boolean,
): string {
  const filter = /^\s*(log_safe\(\) \{.*\})\s*$/m.exec(script);
  expect(filter, "a log_safe function").not.toBeNull();
  // Single-quoted, so the shell reads each input as it is, a line break
  // included.
  const quote = (s: string) => `'${s.split("'").join(`'"'"'`)}'`;
  return [
    // Without jq, log_safe's jq stage passes the text through. None of these
    // inputs holds anything that stage changes.
    standInJq ? STAND_IN_JQ : "",
    filter![1],
    ...inputs.flatMap((input) => [
      `VR_URL=${quote(input)}`,
      ...redactionOf(script),
      `printf '%s' "$url_shown"; echo`,
    ]),
  ].join(NL);
}

/**
 * The template's job runs on alpine:3.20, whose sed, tr and head are
 * busybox's, and every run above is GNU. The same commands, run by the
 * busybox sh of the node Alpine image the Dockerfile pins (by digest), with
 * the script on stdin. That image has no jq, so log_safe's jq stage is the
 * stand-in, which passes the text through as the real one does for these
 * inputs.
 */
const dockerAvailable =
  spawnSync("docker", ["info"], { timeout: 30_000 }).status === 0;
const ALPINE_IMAGE = /^FROM (node:\S+-alpine[\d.]*@sha256:[0-9a-f]{64})/m.exec(
  read("Dockerfile"),
)?.[1];

function shownInAlpine(script: string, inputs: string[]): string[] {
  expect(ALPINE_IMAGE, "the Dockerfile pins a node Alpine image").toBeDefined();
  const run = spawnSync(
    "docker",
    ["run", "--rm", "-i", ALPINE_IMAGE as string, "sh", "-s"],
    {
      input: `${shownScript(script, inputs, true)}${NL}`,
      encoding: "utf8",
      timeout: 240_000,
    },
  );
  expect(run.status, run.stderr).toBe(0);
  return run.stdout.split(NL).slice(0, inputs.length);
}

function shownBy(script: string, shell: string, inputs: string[]): string[] {
  const body = shownScript(script, inputs, !jqAvailable);
  const dir = mkdtempSync(path.join(tmpdir(), "scan-gate-url-"));
  try {
    const file = path
      .join(dir, "shown.sh")
      .split(String.fromCharCode(92))
      .join("/");
    writeFileSync(file, `${body}${NL}`);
    const run = spawnSync(shell, [file], { encoding: "utf8" });
    expect(run.status, run.stderr).toBe(0);
    return run.stdout.split(NL).slice(0, inputs.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe.skipIf(!shellAvailable)("the address the log shows", () => {
  const BS = String.fromCharCode(92);
  const NBSP = String.fromCharCode(160);

  /**
   * The input, what the log shows of it, and what must not appear. The
   * first five are the review's: a password with an @ in it, one with a #
   * in it, a bare user, an @ in the path, and a port with a query.
   *
   * After them, the shapes the greedy strip alone gets wrong or the API also
   * accepts. A query whose value holds an @, with no path before it: the
   * text after that @ is the tail of the query, and printing it as the host
   * printed the token. A bare host, which the API gives https:// to, and
   * one with space in front, which it trims. A line break, which the URL
   * parser drops, so a password split by one is still a password.
   *
   * Then the second review's, where a parser reads userinfo the text does
   * not show at once. After https: the WHATWG parser skips any run of / and
   * \, so https:///u:p@host/ and https:/\u:p@host/ carry u:p, and the API
   * reads //u:p@host/ the same way once it has given it https://. A
   * no-break space in front, which the API trims and [[:space:]] did not.
   * A backslash after the host, and one between two @, which ends the
   * WHATWG authority but not every parser's.
   */
  const CASES: { input: string; shown: string; hidden: string[] }[] = [
    {
      input: "https://u:p@ss@host/path?q#f",
      shown: "https://host/path",
      hidden: ["u:p", "p@ss", "ss@", "?q", "#f"],
    },
    {
      input: "https://u:p#x@host/",
      shown: "https://",
      hidden: ["u:p", "#x", "x@"],
    },
    { input: "https://u@host", shown: "https://host", hidden: ["u@"] },
    { input: "https://host/p@th", shown: "https://host/p@th", hidden: [] },
    {
      input: "https://host:8443/x?k=v",
      shown: "https://host:8443/x",
      hidden: ["?", "k=v"],
    },
    {
      input: "https://host?email=a@b.test&token=t0ps3cret",
      shown: "https://",
      hidden: ["t0ps3cret", "b.test", "email"],
    },
    { input: "u:p@host/x", shown: "host/x", hidden: ["u:p"] },
    { input: " https://u:p@host/", shown: "https://host/", hidden: ["u:p"] },
    {
      input: `https://u:p${NL}@host/`,
      shown: "https://host/",
      hidden: ["u:p"],
    },
    { input: "https:///u:p@host/", shown: "https://host/", hidden: ["u:p"] },
    {
      input: `https:/${BS}u:p@host/`,
      shown: "https://host/",
      hidden: ["u:p"],
    },
    {
      input: `https:${BS}${BS}u:p@host/`,
      shown: "https://host/",
      hidden: ["u:p"],
    },
    // The API reads http as the username here, and WHATWG as the scheme.
    { input: "http:u:p@host/", shown: "host/", hidden: ["u:p", "http"] },
    { input: "HTTPS://U:P@HOST/", shown: "HTTPS://HOST/", hidden: ["U:P"] },
    {
      input: " https:///u:p@host/",
      shown: "https://host/",
      hidden: ["u:p"],
    },
    {
      input: `${NBSP}https://u:p@host/`,
      shown: "https://host/",
      hidden: ["u:p"],
    },
    { input: "//u:p@host/", shown: "host/", hidden: ["u:p"] },
    {
      input: `https://u:p@host${BS}x`,
      shown: `https://host${BS}x`,
      hidden: ["u:p"],
    },
    {
      input: `https://h${BS}@u:p@host`,
      shown: "https://host",
      hidden: ["u:p", `h${BS}@`],
    },
  ];

  /**
   * Every username and password a parser reads out of `text`, decoded: the
   * WHATWG parser on the text as it is, and on what the API scans
   * (canonicalScanUrl: trimmed, given https:// when it names no scheme, and
   * refused with a control character in it).
   */
  function credentialsIn(text: string): string[] {
    const found: string[] = [];
    for (const href of [text, canonicalScanUrl(text)]) {
      if (href === null) continue;
      let url: URL;
      try {
        url = new URL(href);
      } catch {
        continue;
      }
      for (const part of [url.username, url.password]) {
        if (part !== "") found.push(decodeURIComponent(part));
      }
    }
    return found;
  }

  it("has inputs both parsers read credentials out of", () => {
    const withCredentials = CASES.filter(
      (c) => credentialsIn(c.input).length > 0,
    );
    expect(withCredentials.length).toBeGreaterThanOrEqual(14);
  });

  it("is the same commands in both files", () => {
    expect(redactionOf(GITLAB_SH)).toEqual(redactionOf(ACTION_SH));
  });

  describe.each([
    ["action.yml", "sh", ACTION_SH],
    ["action.yml", "bash", ACTION_SH],
    ["the GitLab template", "sh", GITLAB_SH],
  ])("%s, run by %s", (_name, shell, script) => {
    let shown: string[] = [];
    beforeAll(() => {
      shown = shownBy(
        script,
        shell,
        CASES.map((c) => c.input),
      );
    }, 60_000);

    it.each(CASES.map((c, i) => [JSON.stringify(c.input), c, i] as const))(
      "shows %s without its userinfo, query or fragment",
      (_label, c, i) => {
        expect(shown[i]).toBe(c.shown);
        for (const secret of c.hidden) {
          expect(shown[i], secret).not.toContain(secret);
        }
        // Nothing before the first slash after the scheme ends in an @.
        expect(shown[i]).not.toMatch(
          /^([A-Za-z][A-Za-z0-9+.-]*:[/][/])?[^/]*@/,
        );
        // No username or password either parser reads out of the input,
        // after the scheme the log keeps: a one-letter password such as p
        // is in "https" itself.
        const afterScheme = shown[i].replace(
          /^[A-Za-z][A-Za-z0-9+.-]*:[/][/]/,
          "",
        );
        for (const credential of credentialsIn(c.input)) {
          expect(afterScheme, credential).not.toContain(credential);
        }
        // And what the log shows carries none for either parser to read.
        expect(credentialsIn(shown[i])).toEqual([]);
      },
    );
  });

  // CI has docker. Where it is missing the busybox run is skipped, and the
  // title says why.
  describe.skipIf(!dockerAvailable)(
    "the GitLab template's redaction on the busybox sed of the node Alpine image (needs docker)",
    () => {
      let alpine: string[] = [];
      let gnu: string[] = [];
      beforeAll(() => {
        const inputs = CASES.map((c) => c.input);
        gnu = shownBy(GITLAB_SH, "sh", inputs);
        // The first run pulls the image.
        alpine = shownInAlpine(GITLAB_SH, inputs);
      }, 300_000);

      it.each(CASES.map((c, i) => [JSON.stringify(c.input), c, i] as const))(
        "shows %s as the GNU run does",
        (_label, c, i) => {
          expect(alpine[i]).toBe(gnu[i]);
          expect(alpine[i]).toBe(c.shown);
        },
      );
    },
  );
});

it("action.yml masks the key before anything can print it", () => {
  const lines = ACTION_SH.split("\n");
  const mask = lines.findIndex(
    (l) => l.trim() === 'echo "::add-mask::$VR_API_KEY"',
  );
  expect(mask).toBeGreaterThan(-1);
  expect(lines[mask - 1].trim()).toBe('if [ -n "$VR_API_KEY" ]; then');
  expect(mask).toBeLessThan(curlInvocations(ACTION_SH)[0].at);
  // Only the control-character refusal runs before it, and it prints no
  // part of the key.
  const before = lines
    .slice(0, mask - 1)
    .filter((l) => l.trim() !== "" && !l.trim().startsWith("#"))
    .filter((l) => l.includes("VR_API_KEY"));
  expect(before.map((l) => l.trim())).toEqual(['case "$VR_API_KEY" in']);
});

describe.skipIf(!shellAvailable)("what the runs send and print", () => {
  // Built at run time, so it is in no file.
  const KEY = ["vr", "ci", "argv", "probe", "7f3a"].join("-");

  function runWithKey(
    script: string,
    shell: "bash" | "sh",
    scenario: Record<string, string>,
  ) {
    const dir = mkdtempSync(path.join(tmpdir(), "scan-gate-key-"));
    try {
      const slash = (p: string) => p.replace(/\\/g, "/");
      const argv = slash(path.join(dir, "argv.log"));
      const stdin = slash(path.join(dir, "stdin.log"));
      const file = slash(path.join(dir, "gate.sh"));
      writeFileSync(file, [STAND_IN_CURL, STAND_IN_JQ, script].join("\n"));
      const result = spawnSync(shell, [file], {
        cwd: dir,
        encoding: "utf8",
        env: {
          ...process.env,
          ...GATE_DEFAULTS,
          VR_API_KEY: KEY,
          VULNRADAR_TOKEN: KEY,
          VR_POLL_INTERVAL: "0",
          VR_SARIF_FILE: "report.sarif",
          FAKE_STATUS_BODY:
            '{"status":"completed","result":{"summary":{"critical":0,"high":0,"medium":0,"low":0,"total":0}}}',
          FAKE_CURL_ARGV: argv,
          FAKE_CURL_STDIN: stdin,
          GITHUB_OUTPUT: slash(path.join(dir, "output.txt")),
          GITHUB_STEP_SUMMARY: slash(path.join(dir, "summary.md")),
          ...scenario,
        },
      });
      return {
        status: result.status,
        out: `${result.stdout}${result.stderr}`,
        argv: existsSync(argv) ? readFileSync(argv, "utf8") : "",
        stdin: existsSync(stdin) ? readFileSync(stdin, "utf8") : "",
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  describe.each([
    ["action.yml", ACTION_SH, "bash" as const, 3],
    ["the GitLab template", GITLAB_SH, "sh" as const, 2],
  ])("%s", (_name, script, shell, requests) => {
    it("never puts the key in curl's arguments, only on its stdin", () => {
      const run = runWithKey(script, shell, {});
      expect(run.status, run.out).toBe(0);
      const calls = run.argv.split("\n").filter((l) => l === "--").length;
      expect(calls, run.out).toBe(requests);
      expect(run.argv).not.toContain(KEY);
      expect(run.stdin.split(`Authorization: Bearer ${KEY}\n`)).toHaveLength(
        requests + 1,
      );
      expect(run.argv).toContain("--max-time");
    });

    it("prints the key nowhere but in the mask command", () => {
      const run = runWithKey(script, shell, {});
      const masks = shell === "bash" ? 1 : 0;
      expect(run.out.split(KEY)).toHaveLength(masks + 1);
      if (masks) expect(run.out).toContain(`::add-mask::${KEY}`);
    });

    it("drops the query, the fragment and the userinfo from the URL it prints", () => {
      const run = runWithKey(script, shell, {
        VR_URL:
          "https://someone:hunter2@scan-gate.test/app/page?token=t0ps3cret#frag",
      });
      expect(run.out).toContain(
        "Started scan abc123 for https://scan-gate.test/app/page",
      );
      for (const leak of ["hunter2", "someone", "t0ps3cret", "#frag"]) {
        expect(run.out).not.toContain(leak);
      }
    });

    it.each([
      ["http://scan-gate.test/api/v3", true],
      ["http://10.0.0.5:3000/api/v3", true],
      ["https://scan-gate.test/api/v3", false],
      ["http://127.0.0.1:9/api/v3", false],
      ["http://localhost:3000/api/v3", false],
      ["http://[::1]:3000/api/v3", false],
    ])("warns that %s sends the key unencrypted: %s", (base, warns) => {
      const run = runGateInputs(script, shell, {
        ...GATE_DEFAULTS,
        VR_API_BASE: base,
      });
      expect(run.startedScan, run.out).toBe(true);
      expect(
        /not https and not a loopback address/.test(run.out),
        run.out,
      ).toBe(warns);
    });

    it("refuses a timeout it cannot count down, before any request", () => {
      const run = runWithKey(script, shell, { VR_TIMEOUT: "1.5" });
      expect(run.status, run.out).toBe(EXIT.ERROR);
      expect(run.out).toMatch(/must be a whole number of seconds/);
      expect(run.argv).toBe("");
    });
  });

  it("action.yml refuses a key with a line break, without printing any of it", () => {
    const run = runGateInputs(ACTION_SH, "bash", {
      ...GATE_DEFAULTS,
      VR_API_KEY: `firsthalf${NL}secondhalf`,
    });
    expect(run.status).toBe(EXIT.ERROR);
    expect(run.startedScan).toBe(false);
    expect(run.out).not.toContain("firsthalf");
    expect(run.out).not.toContain("secondhalf");
  });
});

/* ------------------------------------------------------------------------ */
/* API v4 replies, the client header, the deprecation notice, the SARIF      */
/* download and the medium threshold.                                        */
/* ------------------------------------------------------------------------ */

describe("which API the two files call by default", () => {
  it("action.yml defaults to /api/v4", () => {
    expect(ACTION).toMatch(
      /api-base-url:[\s\S]*?default: "https:\/\/vulnradar\.dev\/api\/v4"/,
    );
  });

  it("the GitLab template stays on /api/v3 until the release cut flips it", () => {
    // It is a floating include: each instance serves the template that
    // matches its own version, so a 3.x instance must keep a base it answers.
    expect(GITLAB).toMatch(/VR_API_BASE: "https:\/\/vulnradar\.dev\/api\/v3"/);
  });

  it.each([
    ["action.yml", ACTION_SH],
    ["the GitLab template", GITLAB_SH],
  ])("%s reads both the v4 and the v3 field names", (_name, script) => {
    expect(script).toContain(".id // .scanId");
    expect(script).toContain(".errorMessage // .error");
  });

  it.each([
    ["action.yml", ACTION_SH, /X-VulnRadar-Client: action\//],
    ["the GitLab template", GITLAB_SH, /X-VulnRadar-Client: gitlab-template/],
  ])("%s names itself and watches for Deprecation", (_n, script, client) => {
    expect(script).toMatch(client);
    expect(script).toMatch(/\^\(deprecation\|sunset\):/);
  });
});

const COMPLETED_CLEAN =
  '{"status":"completed","result":{"summary":{"critical":0,"high":0,"medium":0,"low":0,"total":0}}}';

// The stand-in curl never writes the headers file a call asks for with -D.
// This one does, from FAKE_RESPONSE_HEADERS, and hands the rest to it.
const STAND_IN_CURL_RENAMED = STAND_IN_CURL.replace(
  "curl() {",
  "stand_in_curl() {",
);
const HEADER_WRITING_CURL = [
  STAND_IN_CURL_RENAMED,
  "curl() {",
  "  hdr=''; prev=''",
  '  for arg in "$@"; do case "$prev" in -D) hdr="$arg" ;; esac; prev="$arg"; done',
  '  if [ -n "$hdr" ] && [ -n "${FAKE_RESPONSE_HEADERS:-}" ]; then printf \'%b\' "$FAKE_RESPONSE_HEADERS" > "$hdr"; fi',
  '  stand_in_curl "$@"',
  "}",
].join(NL);

/** Run a whole gate against the stand-in curl, with the stand-in jq or the real one. */
function runWholeGate(
  script: string,
  shell: "bash" | "sh",
  standInJq: boolean,
  env: Record<string, string>,
) {
  const dir = mkdtempSync(path.join(tmpdir(), "scan-gate-v4-"));
  try {
    const slash = (p: string) => p.replace(/\\/g, "/");
    const argv = slash(path.join(dir, "argv.log"));
    const file = slash(path.join(dir, "gate.sh"));
    writeFileSync(
      file,
      [HEADER_WRITING_CURL, standInJq ? STAND_IN_JQ : "", script].join(NL),
    );
    const result = spawnSync(shell, [file], {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        ...GATE_DEFAULTS,
        VR_POLL_INTERVAL: "0",
        VR_SARIF_FILE: "report.sarif",
        FAKE_STATUS_BODY: COMPLETED_CLEAN,
        FAKE_CURL_ARGV: argv,
        GITHUB_OUTPUT: slash(path.join(dir, "output.txt")),
        GITHUB_STEP_SUMMARY: slash(path.join(dir, "summary.md")),
        ...env,
      },
    });
    return {
      status: result.status,
      out: `${result.stdout}${result.stderr}`,
      argv: (existsSync(argv) ? readFileSync(argv, "utf8") : "").split(NL),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it("renames the stand-in curl's own function to put its header writer in front", () => {
  expect(STAND_IN_CURL_RENAMED).not.toBe(STAND_IN_CURL);
});

describe.skipIf(!shellAvailable)("the client header", () => {
  const clientLines = (argv: string[]) =>
    argv.filter((line) => line.startsWith("X-VulnRadar-Client:"));

  it(
    "names the pinned tag on every request the Action makes",
    () => {
      const run = runWholeGate(ACTION_SH, "bash", true, {
        VR_ACTION_REF: "v4.0.0",
      });
      expect(run.status, run.out).toBe(EXIT.OK);
      expect(clientLines(run.argv)).toEqual([
        "X-VulnRadar-Client: action/v4.0.0",
        "X-VulnRadar-Client: action/v4.0.0",
        "X-VulnRadar-Client: action/v4.0.0",
      ]);
    },
    FULL_RUN_MS,
  );

  it.each([
    ["no ref at all (a local use of the action)", "", "action/unknown"],
    [
      "a ref with a line break and a forged header in it",
      `v4.0.0${NL}X-Evil: 1`,
      "action/v4.0.0X-Evil1",
    ],
    ["a very long ref", `v${"1".repeat(100)}`, `action/v${"1".repeat(47)}`],
    ["a branch name", "feature/scan-gate", "action/feature/scan-gate"],
  ])(
    "sends %s as a header the server accepts",
    (_label, ref, expected) => {
      const run = runWholeGate(ACTION_SH, "bash", true, {
        VR_ACTION_REF: ref,
      });
      expect(run.status, run.out).toBe(EXIT.OK);
      const lines = clientLines(run.argv);
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) {
        expect(line).toBe(`X-VulnRadar-Client: ${expected}`);
        expect(line.slice("X-VulnRadar-Client: ".length)).toMatch(
          /^[A-Za-z0-9._/-]{1,64}$/,
        );
      }
      expect(run.argv.some((line) => line.startsWith("X-Evil"))).toBe(false);
    },
    FULL_RUN_MS,
  );

  it(
    "names the GitLab template on both of its requests",
    () => {
      const run = runWholeGate(GITLAB_SH, "sh", true, {});
      expect(run.status, run.out).toBe(EXIT.OK);
      expect(clientLines(run.argv)).toEqual([
        "X-VulnRadar-Client: gitlab-template",
        "X-VulnRadar-Client: gitlab-template",
      ]);
    },
    FULL_RUN_MS,
  );
});

describe.skipIf(!shellAvailable)("the deprecation notice", () => {
  const DEPRECATED =
    "HTTP/1.1 201 Created\\r\\nDeprecation: @1790000000\\r\\nSunset: Thu, 01 Jul 2027 00:00:00 GMT\\r\\n\\r\\n";
  const SUNSET_ONLY =
    "HTTP/1.1 201 Created\\r\\nsunset: Thu, 01 Jul 2027 00:00:00 GMT\\r\\n\\r\\n";
  const PLAIN =
    "HTTP/1.1 202 Accepted\\r\\nContent-Type: application/json\\r\\n\\r\\n";

  it.each([
    ["Deprecation and Sunset", DEPRECATED],
    ["Sunset alone, in lower case", SUNSET_ONLY],
  ])(
    "warns once when a reply carries %s, and still passes",
    (_label, headers) => {
      const action = runWholeGate(ACTION_SH, "bash", true, {
        FAKE_RESPONSE_HEADERS: headers,
      });
      expect(action.status, action.out).toBe(EXIT.OK);
      expect(
        action.out.match(
          /^::warning::The API says this version is deprecated/gm,
        ),
      ).toHaveLength(1);
      const gitlab = runWholeGate(GITLAB_SH, "sh", true, {
        FAKE_RESPONSE_HEADERS: headers,
      });
      expect(gitlab.status, gitlab.out).toBe(EXIT.OK);
      expect(gitlab.out.match(/^Deprecated: the API says /gm)).toHaveLength(1);
      // A self-hosted base can carry a user:password@, so neither notice
      // echoes it.
      expect(action.out).not.toContain(GATE_DEFAULTS.VR_API_BASE);
      expect(gitlab.out).not.toContain(GATE_DEFAULTS.VR_API_BASE);
    },
    2 * FULL_RUN_MS,
  );

  it(
    "says nothing when the reply is not deprecated",
    () => {
      for (const [script, shell] of [
        [ACTION_SH, "bash"],
        [GITLAB_SH, "sh"],
      ] as const) {
        const run = runWholeGate(script, shell, true, {
          FAKE_RESPONSE_HEADERS: PLAIN,
        });
        expect(run.status, run.out).toBe(EXIT.OK);
        expect(run.out).not.toMatch(/deprecated|Deprecated/);
      }
    },
    2 * FULL_RUN_MS,
  );
});

describe.skipIf(!shellAvailable)("the SARIF download", () => {
  const sarifRequests = (argv: string[]) =>
    argv.filter((line) => line.includes("/report?format=sarif"));

  it(
    "asks for the suppressed findings when the gate counts them",
    () => {
      const run = runWholeGate(ACTION_SH, "bash", true, {
        VR_INCLUDE_SUPPRESSED: "true",
      });
      expect(run.status, run.out).toBe(EXIT.OK);
      expect(sarifRequests(run.argv)).toEqual([
        `${GATE_DEFAULTS.VR_API_BASE}/history/abc123/report?format=sarif&includeSuppressed=true`,
      ]);
    },
    FULL_RUN_MS,
  );

  it(
    "leaves them out when the gate does",
    () => {
      const run = runWholeGate(ACTION_SH, "bash", true, {
        VR_INCLUDE_SUPPRESSED: "false",
      });
      expect(run.status, run.out).toBe(EXIT.OK);
      expect(sarifRequests(run.argv)).toEqual([
        `${GATE_DEFAULTS.VR_API_BASE}/history/abc123/report?format=sarif`,
      ]);
    },
    FULL_RUN_MS,
  );
});

describe.skipIf(!shellAvailable).each([
  ["action.yml", ACTION_SH, "bash" as const],
  ["the GitLab template", GITLAB_SH, "sh" as const],
])("%s and the medium threshold", (_name, script, shell) => {
  // Unlike the critical and high thresholds, a medium one may be negative: any
  // negative number, and an empty value, switch the check off. Only text that
  // is not a number is refused.
  it("refuses a threshold that is not a number, before the scan starts", () => {
    const run = runGateInputs(script, shell, {
      ...GATE_DEFAULTS,
      VR_MAX_MEDIUM: "abc",
    });
    expect(run.status, run.out).toBe(EXIT.ERROR);
    expect(run.startedScan, run.out).toBe(false);
  });

  it.each([["-1"], [""], ["-7"]])(
    "%j runs the scan and does not compare the mediums",
    (value) => {
      const started = runGateInputs(script, shell, {
        ...GATE_DEFAULTS,
        VR_MAX_MEDIUM: value,
      });
      expect(started.startedScan, started.out).toBe(true);
      const run = runWholeGate(script, shell, true, {
        VR_MAX_MEDIUM: value,
        FAKE_COUNT_medium: "40",
      });
      expect(run.status, run.out).toBe(EXIT.OK);
    },
    FULL_RUN_MS,
  );

  it.each([
    ["0", EXIT.GATE_FAILED],
    ["39", EXIT.GATE_FAILED],
    ["40", EXIT.OK],
  ])(
    "a limit of %s with 40 mediums exits %i",
    (value, exit) => {
      const run = runWholeGate(script, shell, true, {
        VR_MAX_MEDIUM: value,
        FAKE_COUNT_medium: "40",
      });
      expect(run.status, run.out).toBe(exit);
    },
    FULL_RUN_MS,
  );
});

describe.skipIf(!shellAvailable || !jqAvailable).each([
  ["action.yml", ACTION_SH, "bash" as const],
  ["the GitLab template", GITLAB_SH, "sh" as const],
])("%s against v4 and v3 replies, read by jq", (_name, script, shell) => {
  const HEX = "0123456789abcdef0123456789abcdef";

  it.each([
    ["a v4 start, {id}", `{"id":"${HEX}","status":"pending"}`, HEX],
    ["a v3 start, {scanId}", '{"scanId":4821,"status":"pending"}', "4821"],
  ])(
    "starts the scan from %s",
    (_label, createBody, id) => {
      const run = runWholeGate(script, shell, false, {
        FAKE_CREATE_BODY: createBody,
      });
      expect(run.status, run.out).toBe(EXIT.OK);
      expect(run.out).toContain(`Started scan ${id} for https://example.com`);
      expect(run.argv.some((line) => line.endsWith(`/scan/status/${id}`))).toBe(
        true,
      );
    },
    FULL_RUN_MS,
  );

  it(
    "fails closed when the start has neither an id nor a scanId",
    () => {
      const run = runWholeGate(script, shell, false, {
        FAKE_CREATE_BODY: '{"status":"pending"}',
      });
      expect(run.status, run.out).toBe(EXIT.ERROR);
      expect(run.out).toContain("No scan id in response");
    },
    FULL_RUN_MS,
  );

  it.each([
    [
      "v4's errorMessage",
      '{"status":"failed","errorMessage":"Could not reach the target.","failureKind":"target_unreachable"}',
      "Scan failed: Could not reach the target. [target_unreachable]",
    ],
    [
      "v3's error",
      '{"status":"failed","error":"Could not reach the target."}',
      "Scan failed: Could not reach the target.",
    ],
    [
      "errorMessage before error when a reply has both",
      '{"status":"failed","errorMessage":"new","error":"old"}',
      "Scan failed: new",
    ],
    ["neither", '{"status":"failed"}', "Scan failed: unknown error"],
  ])(
    "reports a failed scan from %s",
    (_label, statusBody, line) => {
      const run = runWholeGate(script, shell, false, {
        FAKE_STATUS_BODY: statusBody,
      });
      expect(run.status, run.out).toBe(EXIT.ERROR);
      expect(run.out).toContain(line);
    },
    FULL_RUN_MS,
  );
});

describe.skipIf(!shellAvailable).each([
  ["action.yml", ACTION_SH, "bash" as const],
  ["the GitLab template", GITLAB_SH, "sh" as const],
])("%s and the minimum confidence", (_name, script, shell) => {
  const reportRequests = (argv: string[]) =>
    argv.filter((line) => line.includes("/report?format=json"));

  // The same rule and exit code as the numeric thresholds: a value the gate
  // cannot compare would make the test inside `if` error, and that is a pass.
  it.each([["abc"], ["100"], ["-1"], ["1.5"], [""], ["060"]])(
    "refuses %j before the scan starts",
    (value) => {
      const run = runGateInputs(script, shell, {
        ...GATE_DEFAULTS,
        VR_MIN_CONFIDENCE: value,
      });
      expect(run.status, run.out).toBe(EXIT.ERROR);
      expect(run.startedScan, run.out).toBe(false);
      expect(run.out).toContain("from 0 to 99");
    },
  );

  it.each([["0"], ["7"], ["99"]])("accepts %j", (value) => {
    const run = runGateInputs(script, shell, {
      ...GATE_DEFAULTS,
      VR_MIN_CONFIDENCE: value,
    });
    expect(run.startedScan, run.out).toBe(true);
  });

  it(
    "at 0 counts the status answer and never asks for the report",
    () => {
      const run = runWholeGate(script, shell, true, {});
      expect(run.status, run.out).toBe(EXIT.OK);
      expect(reportRequests(run.argv)).toEqual([]);
    },
    FULL_RUN_MS,
  );

  it(
    "above 0 counts the report filtered on the server, every false positive included for the counting rule",
    () => {
      const run = runWholeGate(script, shell, true, {
        VR_MIN_CONFIDENCE: "60",
        FAKE_COUNT_high: "1",
        FAKE_COUNT_excludedLowConfidence: "3",
      });
      expect(run.status, run.out).toBe(EXIT.GATE_FAILED);
      expect(reportRequests(run.argv)).toEqual([
        `${GATE_DEFAULTS.VR_API_BASE}/history/abc123/report?format=json&includeSuppressed=true&minConfidence=60`,
      ]);
      expect(run.out).toMatch(/3 under (min-confidence|VR_MIN_CONFIDENCE) 60/);
    },
    FULL_RUN_MS,
  );

  it(
    "refuses a count of left-out findings that is not a whole number",
    () => {
      const run = runWholeGate(script, shell, true, {
        VR_MIN_CONFIDENCE: "60",
        FAKE_COUNT_excludedLowConfidence: '"3"',
      });
      expect(run.status, run.out).toBe(EXIT.ERROR);
      expect(run.out).toContain("excluded count that is not a whole number");
    },
    FULL_RUN_MS,
  );
});

describe.skipIf(!shellAvailable)(
  "the SARIF download under a minimum confidence",
  () => {
    it(
      "asks for the same findings the gate judged",
      () => {
        const run = runWholeGate(ACTION_SH, "bash", true, {
          VR_MIN_CONFIDENCE: "75",
        });
        expect(run.status, run.out).toBe(EXIT.OK);
        expect(
          run.argv.filter((line) => line.includes("/report?format=sarif")),
        ).toEqual([
          `${GATE_DEFAULTS.VR_API_BASE}/history/abc123/report?format=sarif&minConfidence=75`,
        ]);
      },
      FULL_RUN_MS,
    );
  },
);

// Read by the real jq. The stand-in curl answers every GET with one body, so
// this one is both: the status poll reads `status` and `result`, the report
// reads the top-level `findings` and `excludedLowConfidence`, as the API
// sends them on the two requests.
describe.skipIf(!shellAvailable || !jqAvailable).each([
  ["action.yml", ACTION_SH, "bash" as const],
  ["the GitLab template", GITLAB_SH, "sh" as const],
])("%s judging a filtered report, read by jq", (_name, script, shell) => {
  const SUMMARY_TWO = {
    critical: 1,
    high: 1,
    medium: 0,
    low: 0,
    info: 0,
    total: 2,
  };
  const BOTH = JSON.stringify({
    status: "completed",
    result: {
      summary: SUMMARY_TWO,
      findings: [
        { id: "proven--1", severity: "critical" },
        { id: "guess--1", severity: "high" },
      ],
    },
    summary: { ...SUMMARY_TWO, high: 0, total: 1 },
    findings: [{ id: "proven--1", severity: "critical" }],
    excludedLowConfidence: 1,
  });
  const LIMITS = { VR_MAX_CRITICAL: "1", VR_MAX_HIGH: "0" };

  it(
    "fails on the guess when every finding counts",
    () => {
      const run = runWholeGate(script, shell, false, {
        ...LIMITS,
        FAKE_STATUS_BODY: BOTH,
      });
      expect(run.status, run.out).toBe(EXIT.GATE_FAILED);
    },
    FULL_RUN_MS,
  );

  it(
    "passes once the guess is under the minimum, and says it left one out",
    () => {
      const run = runWholeGate(script, shell, false, {
        ...LIMITS,
        VR_MIN_CONFIDENCE: "60",
        FAKE_STATUS_BODY: BOTH,
      });
      expect(run.status, run.out).toBe(EXIT.OK);
      expect(run.out).toMatch(/1 under (min-confidence|VR_MIN_CONFIDENCE) 60/);
    },
    FULL_RUN_MS,
  );

  it(
    "fails closed against a server that does not filter",
    () => {
      const run = runWholeGate(script, shell, false, {
        ...LIMITS,
        VR_MIN_CONFIDENCE: "60",
        FAKE_STATUS_BODY: JSON.stringify({
          status: "completed",
          result: { summary: SUMMARY_TWO, findings: [] },
          findings: [],
        }),
      });
      expect(run.status, run.out).toBe(EXIT.ERROR);
      expect(run.out).toContain("the thresholds cannot be judged");
    },
    FULL_RUN_MS,
  );
});
