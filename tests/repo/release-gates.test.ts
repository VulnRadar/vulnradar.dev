import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import {
  CONFIG_API_V3_BROWNOUTS,
  CONFIG_API_V3_DEPRECATED_AT,
  CONFIG_API_V3_SUNSET,
} from "@/lib/config/config-values";
import { addCalendarMonths } from "@/lib/api/deprecation";
import { jobNamed, jobsOf, readWorkflow, stepNamed } from "./_workflow-steps";

/**
 * What the 4.0.0 release depends on staying true, checked on every commit
 * rather than on the day (scripts/release/README.md is the runbook):
 *
 * - a self-hosted instance never starts refusing API v3 on its own: the
 *   enforcement switch is off in every file an operator copies;
 * - the three v3 retirement constants agree with each other: empty together
 *   until the release cut, then a Sunset exactly six calendar months after
 *   the deprecation, with the brownouts inside the last 45 days before it;
 * - nothing here publishes to npm (the CLI ships from its own repository),
 *   and no job that holds an OIDC token runs package code;
 * - the registry and middleware, which decide what needs a credential, need
 *   a code-owner review;
 * - CI keeps running the release's own checks, and the runbook keeps naming
 *   them.
 */

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) =>
  readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

const DAY = 24 * 60 * 60 * 1000;

describe("the v3 enforcement switch stays off for self-hosters", () => {
  it("is only a comment in .env.example", () => {
    const env = read(".env.example");
    expect(env).toMatch(/^# API_V3_SUNSET_ENFORCE=true$/m);
    expect(env).not.toMatch(/^\s*API_V3_SUNSET_ENFORCE\s*=/m);
  });

  it("is not set by any shipped compose file", () => {
    const files = readdirSync(ROOT).filter((f) =>
      /^docker-compose.*\.ya?ml$/.test(f),
    );
    expect(files.length).toBeGreaterThanOrEqual(3);
    for (const file of files) {
      expect(read(file), file).not.toContain("API_V3_SUNSET_ENFORCE");
    }
  });
});

describe("the v3 retirement dates", () => {
  const dates = [CONFIG_API_V3_DEPRECATED_AT, CONFIG_API_V3_SUNSET];

  it("are all empty or all set", () => {
    if (CONFIG_API_V3_DEPRECATED_AT === "") {
      expect(CONFIG_API_V3_SUNSET).toBe("");
      expect(CONFIG_API_V3_BROWNOUTS).toEqual([]);
      return;
    }
    for (const d of dates) expect(Number.isNaN(Date.parse(d)), d).toBe(false);
  });

  it("put the Sunset six calendar months after the deprecation, computed", () => {
    if (CONFIG_API_V3_DEPRECATED_AT === "") return;
    expect(Date.parse(CONFIG_API_V3_SUNSET)).toBe(
      addCalendarMonths(CONFIG_API_V3_DEPRECATED_AT, 6).getTime(),
    );
  });

  it("keep each brownout inside the last 45 days before the Sunset", () => {
    if (CONFIG_API_V3_DEPRECATED_AT === "") return;
    const sunset = Date.parse(CONFIG_API_V3_SUNSET);
    for (const { from, to } of CONFIG_API_V3_BROWNOUTS) {
      const start = Date.parse(from);
      const end = Date.parse(to);
      expect(start, from).toBeLessThan(end);
      expect(start, from).toBeGreaterThanOrEqual(sunset - 45 * DAY);
      expect(end, to).toBeLessThanOrEqual(sunset);
    }
  });
});

describe("publishing", () => {
  const dir = path.join(ROOT, ".github", "workflows");
  const workflows = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
  const RUNS_PACKAGE_CODE =
    /\bnpm\s+(ci|run|install|i|exec|rebuild|pack|publish)\b|\bnpx\b/;

  it("never publishes to npm from this repository", () => {
    for (const file of workflows) {
      expect(readWorkflow(file), file).not.toMatch(/\bnpm\s+publish\b/);
    }
  });

  it("runs no package code in a job that holds an OIDC token", () => {
    const signing = workflows.flatMap((file) =>
      jobsOf(readWorkflow(file))
        .filter((j) => j.permissions["id-token"] === "write")
        .map((j) => ({ file, job: j })),
    );
    expect(signing.length).toBeGreaterThanOrEqual(3);
    for (const { file, job } of signing) {
      expect(job.code, `${file} ${job.id}`).not.toMatch(RUNS_PACKAGE_CODE);
    }
  });
});

describe("CODEOWNERS", () => {
  const owners = read(".github/CODEOWNERS");

  it.each(["/lib/api/route-registry.ts", "/middleware.ts"])(
    "asks a code owner to review %s",
    (file) => {
      expect(owners).toMatch(
        new RegExp(`^${file.replace(/[.]/g, "[.]")}\\s+@\\S+`, "m"),
      );
    },
  );
});

describe("CI runs the release's checks", () => {
  const ci = readWorkflow("ci.yml");
  const selfhost = jobNamed(jobsOf(ci), "selfhost").steps;
  const at = (name: string) => stepNamed(selfhost, name);

  it("smokes the aliases against the booted image, after its health checks", () => {
    const smoke = at(
      "Check the v3 aliases, the permalinks and v4 through the running image",
    );
    expect(smoke.code).toContain(
      "node scripts/ci/smoke-api-aliases.mjs http://localhost:3000",
    );
    expect(smoke.index).toBeGreaterThan(
      at("Assert the image's own HEALTHCHECK passes").index,
    );
    expect(smoke.index).toBeLessThan(
      at("Stop the smoke container and assert a clean shutdown").index,
    );
  });

  it("lets the runtime probes read the container's disk", () => {
    expect(
      at(
        "Probe the running image for script nonces, escaped API writes and route types",
      ).code,
    ).toContain(
      "node scripts/ci/next16-runtime-probes.mjs http://localhost:3000 --container vr-smoke",
    );
  });

  it("prints the image size and refuses a glibc-only native package in it", () => {
    const build = at("Build the production image").index;
    expect(at("Print the image size").index).toBe(build + 1);
    const glibc = at("Assert the image carries no glibc-only native package");
    expect(glibc.index).toBe(build + 2);
    expect(glibc.code).toContain("scripts/ci/prune-glibc-natives.mjs --check");
    expect(read("Dockerfile")).toMatch(
      /^RUN npm prune --omit=dev --ignore-scripts\n(?:#.*\n|\n)*RUN node scripts\/ci\/prune-glibc-natives\.mjs$/m,
    );
  });

  it("runs the golden replay on a manual dispatch only, with read access only", () => {
    const job = jobNamed(jobsOf(ci), "golden-replay");
    expect(job.condition).toBe("github.event_name == 'workflow_dispatch'");
    expect(job.permissions).toEqual({ contents: "read" });
    // 3.9.1 from its own protected tag, after this commit's image, so the
    // checkout never lands in this commit's build context.
    const steps = job.steps;
    const tag = stepNamed(steps, "Checkout v3.9.1");
    expect(tag.code).toMatch(/^\s+ref: v3\.9\.1$/m);
    expect(tag.index).toBeGreaterThan(
      stepNamed(steps, "Build this commit's image").index,
    );
    expect(stepNamed(steps, "Build the 3.9.1 image").code).toContain(
      "docker build -t vulnradar:v3.9.1 v3.9.1",
    );
    expect(job.code).toContain("node scripts/ci/golden-replay.mjs seed");
    expect(job.code).toContain("node scripts/ci/golden-replay.mjs replay");
    expect(job.code).toContain(
      "CREATE DATABASE vulnradar_new TEMPLATE vulnradar",
    );
  });
});

describe("scripts/release/README.md", () => {
  const readme = read("scripts/release/README.md");

  it("names every script in scripts/release", () => {
    const scripts = readdirSync(path.join(ROOT, "scripts", "release")).filter(
      (f) => f.endsWith(".mjs") && !f.startsWith("_"),
    );
    expect(scripts.length).toBe(4);
    for (const s of scripts) expect(readme, s).toContain(s);
  });

  it("gives the arm64 dispatch a 3.x security release needs", () => {
    expect(readme).toContain(
      "gh workflow run docker-publish-arm64.yml --ref release/3.9.2 -f tag=v3.9.2",
    );
  });

  it("says to dismiss the spike's CodeQL alerts, never to fix them", () => {
    expect(readme).toContain("tests/spike/");
    expect(readme).toContain("scripts/spike/");
    expect(readme).toMatch(/Never change the\s+fixture/);
  });
});
