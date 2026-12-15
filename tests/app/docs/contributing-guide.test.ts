import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { DOCS_PAGES } from "@/components/docs/docs-nav";

/**
 * /docs/contributing is the setup guide's local path and the developer page's
 * contributor half as one sequence. A contributor following it used to reach
 * `npm run dev` with no database and no idea what to put in DATABASE_URL, and
 * the pre-push step named two of the checks that fail a PR while CI ran more.
 * Every command and number on it is held against the file that decides it.
 */

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const page = read("app/docs/contributing/page.tsx");
const ci = read(".github/workflows/ci.yml");
const pkg = JSON.parse(read("package.json")) as {
  engines: { node: string };
  scripts: Record<string, string>;
};
const flat = (text: string) => text.replace(/\s+/g, " ");

/** The text of the section with this id, up to the next DocsSection. */
function section(id: string): string {
  const start = page.indexOf(`id="${id}"`);
  expect(start, `section ${id}`).toBeGreaterThan(-1);
  const end = page.indexOf("<DocsSection", start);
  return page.slice(start, end === -1 ? undefined : end);
}

describe("the run-from-source steps", () => {
  const steps = section("run-from-source");

  it("is the six steps in order, each with the id the old setup anchors map to", () => {
    const order = ["clone", "install", "database", "env", "run", "verify"].map(
      (id) => steps.indexOf(`id="${id}"`),
    );
    expect(order.every((at) => at > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("starts a database the DATABASE_URL it sets can reach", () => {
    const url = steps.match(
      /DATABASE_URL=postgresql:\/\/(\w+):(\w+)@localhost:5432\/(\w+)/,
    );
    expect(url, "the DATABASE_URL line").toBeTruthy();
    const [, user, password, db] = url!;
    const run = steps.match(/docker run [^\n]*postgres:16-alpine/)?.[0] ?? "";
    expect(run).toContain(`POSTGRES_USER=${user}`);
    expect(run).toContain(`POSTGRES_PASSWORD=${password}`);
    expect(run).toContain(`POSTGRES_DB=${db}`);
    expect(run).toContain("5432:5432");
  });

  it("uses one user name for the container, the SQL and the URL", () => {
    expect(steps).toContain("CREATE USER vulnradar WITH PASSWORD");
    expect(steps).toContain("CREATE DATABASE vulnradar OWNER vulnradar;");
    expect(page).not.toContain("vulnradar_user");
  });

  it("uses the Postgres major the dev compose file runs", () => {
    const composeMajor = read("docker-compose.dev.yml").match(
      /image: postgres:(\d+)\./,
    )?.[1];
    expect(steps).toContain(`postgres:${composeMajor}-alpine`);
  });

  it("sets the four values, with a key the shell actually generates", () => {
    expect(steps).toContain("DATABASE_SSL=false");
    expect(steps).toContain("NEXT_PUBLIC_APP_URL=http://localhost:3000");
    // A .env file does not run $(...), so this line only works inside the
    // unquoted heredoc that the shell expands.
    const heredoc = steps.match(/cat >> \.env <<EOF\n([\s\S]*?)\nEOF/)?.[1];
    expect(heredoc).toContain("API_KEY_ENCRYPTION_KEY=$(openssl rand -hex 32)");
    expect(page).not.toContain("randomBytes");
  });

  it("names the dev compose file, which exists", () => {
    expect(steps).toContain(
      "docker compose -f docker-compose.dev.yml up -d --build",
    );
    expect(existsSync(path.join(ROOT, "docker-compose.dev.yml"))).toBe(true);
  });

  it("keeps the switch the middleware reads, with the warning that goes with it", () => {
    expect(read("middleware.ts")).toContain("process.env.ALLOW_INSECURE_HTTP");
    expect(steps).toContain("ALLOW_INSECURE_HTTP=1");
    expect(flat(steps)).toContain("Trusted networks only");
  });

  it("verifies against the instance being run, with the labels the key screen has", () => {
    const verify = steps.slice(steps.indexOf('id="verify"'));
    expect(verify).toContain('http://localhost:3000${apiPath("/scan")}');
    expect(verify).toContain("or your NEXT_PUBLIC_APP_URL");
    expect(verify).not.toContain("${APP_URL}");
    expect(flat(verify)).toContain(
      '<DocsUiPath to="profile.developer.apiKeys" />',
    );
    expect(flat(verify)).toContain("click Create key. The key is shown once.");
    expect(read("lib/i18n/messages/en/profileDeveloper.json")).toContain(
      '"createKey": "Create key"',
    );
  });

  it("names the scopes a new key starts with", () => {
    const defaults = read("lib/config/client-constants.ts");
    const block = defaults.slice(
      defaults.indexOf("DEFAULT_NEW_KEY_SCOPES"),
      defaults.indexOf("];", defaults.indexOf("DEFAULT_NEW_KEY_SCOPES")),
    );
    expect(block).toContain("API_KEY_SCOPES.SCAN_WRITE");
    expect(block).toContain("API_KEY_SCOPES.SCAN_READ");
    expect(block).not.toContain("SCAN_DELETE");
    expect(flat(steps)).toContain("keep the scan scopes ticked");
  });

  it("polls the route that exists and states the finished status", () => {
    expect(existsSync("app/api/v4/scan/status/[id]/route.ts")).toBe(true);
    expect(steps).toContain(
      'curl "http://localhost:3000${apiPath("/scan/status/SCAN_ID")}"',
    );
    expect(steps).toContain("status: completed");
  });
});

describe("promoting an account", () => {
  const promote = section("promote");

  it("is for a later account, with a placeholder address", () => {
    expect(promote).toMatch(/later/i);
    expect(promote).toContain("WHERE email = '<your-email>'");
    expect(promote).not.toContain("example.com");
  });

  it("runs in the container step 3 started", () => {
    expect(page).toContain("--name vulnradar-dev-db");
    expect(promote).toContain("docker exec vulnradar-dev-db psql");
  });
});

describe("the toolchain it quotes", () => {
  it("quotes package.json's engines range in full", () => {
    expect(page).toContain(`"node": "${pkg.engines.node}"`);
  });

  it("quotes the exact patch .nvmrc and the Dockerfile pin", () => {
    const nvmrc = read(".nvmrc").trim();
    expect(page).toContain(nvmrc);
    const pins = new Set(
      [
        ...read("Dockerfile").matchAll(/^FROM node:(\d+\.\d+\.\d+)-alpine\b/gm),
      ].map((m) => m[1]),
    );
    expect([...pins], "every stage agrees").toHaveLength(1);
    for (const pin of pins) expect(page).toContain(`node:${pin}-alpine`);
    const named = [...page.matchAll(/node:(\d+\.\d+\.\d+)-alpine/g)].map(
      (m) => m[1],
    );
    expect(named.filter((version) => !pins.has(version))).toEqual([]);
    expect(page).not.toMatch(/\.nvmrc \(which says \d+\)/);
  });

  it("names the test runner's real major and engines range", () => {
    const vitestPkg = JSON.parse(read("node_modules/vitest/package.json"));
    const major = String(vitestPkg.version).split(".")[0];
    const named = [...page.matchAll(/vitest@(\d+)/g)].map((m) => m[1]);
    expect(new Set(named)).toEqual(new Set([major]));
    expect(page).toContain(
      String(vitestPkg.engines.node).replace(/>/g, "&gt;"),
    );
  });
});

describe("the scripts table", () => {
  const row = (name: string) => `cmd: "npm run ${name}"`;
  const NOT_LISTED = /^(predev|prebuild)$/;
  // The table says the audit:* family works the same record as audit:new.
  const AUDIT = /^audit:/;

  it("lists every script package.json has, bar the ones it says it leaves out", () => {
    const missing = Object.keys(pkg.scripts)
      .filter((name) => !NOT_LISTED.test(name) && !AUDIT.test(name))
      .filter(
        (name) =>
          !page.includes(row(name)) && name !== "start" && name !== "test",
      );
    expect(missing).toEqual([]);
  });

  it("lists only scripts that exist", () => {
    const listed = [...page.matchAll(/cmd: "npm (?:run )?([a-z0-9:-]+)"/g)].map(
      (m) => m[1],
    );
    expect(listed.length).toBeGreaterThan(25);
    for (const name of listed) {
      expect(pkg.scripts[name], name).toBeDefined();
    }
  });

  it("says the missing five now have rows", () => {
    for (const name of [
      "db:rotate-key",
      "features:compile",
      "knowledge:index",
      "i18n:catalog",
      "eval:verify",
    ]) {
      expect(page, name).toContain(row(name));
    }
  });

  it("drops the avatar migration the boot backfill replaced", () => {
    expect(page).not.toContain("db:migrate-avatars");
  });

  it("gives its level-two entries in the table of contents", () => {
    const toc = DOCS_PAGES.find((p) => p.href === "/docs/contributing")!.toc;
    for (const id of ["scripts", "linting", "typecheck"]) {
      expect(toc.find((entry) => entry.id === id)?.level, id).toBe(2);
    }
  });
});

describe("Tests", () => {
  it("quotes the two integration commands from tests/README.md", () => {
    const readme = read("tests/README.md");
    const block = readme.match(/own database:\n\n```bash\n([\s\S]*?)```/)?.[1];
    expect(block, "the integration block in tests/README.md").toBeTruthy();
    // tests/README.md wraps each command with a trailing backslash.
    const commands = block!
      .replace(/\\\n\s*/g, "")
      .split("\n\n")
      .map((c) => flat(c).trim());
    expect(commands).toHaveLength(2);
    const compact = flat(page);
    for (const command of commands) expect(compact).toContain(command);
  });

  it("states the unit tier needs no database and links the guide", () => {
    expect(page).toContain('<DocsSubSection id="tests" title="Tests">');
    expect(flat(page)).toMatch(/needs no database/);
    expect(page).toContain("/blob/main/tests/README.md");
  });
});

describe("Before you push, and what CI runs", () => {
  const ciSection = section("ci");

  it("lists the pre-push checks as one chain of real scripts", () => {
    const chain = ciSection
      .match(/npm run format:check[\s\S]*?check-stats\.generated\.ts/)?.[0]
      .replace(/\s*&&\s*/g, " && ");
    expect(chain).toContain(
      "npm run format:check && npm run lint && npm run typecheck && npm run test:coverage && npm run build:knowledge && git diff",
    );
    for (const script of [
      "format:check",
      "lint",
      "typecheck",
      "test:coverage",
      "build:knowledge",
    ]) {
      expect(pkg.scripts[script], script).toBeDefined();
    }
  });

  it("uses the diff CI uses, not a stricter one that always fails", () => {
    const fromCi = ci.match(/git diff --exit-code [^\n]+/)?.[0];
    expect(fromCi, "the diff line in ci.yml").toBeTruthy();
    expect(ciSection).toContain(fromCi);
  });

  it("names exactly the jobs ci.yml runs, in order", () => {
    // Job ids at two spaces, each followed by its display name.
    const allJobs = [
      ...ci.matchAll(/^ {2}([a-z][a-z0-9_-]*):\n {4}name: (.+)$/gm),
    ].map((m) => ({ id: m[1], name: m[2].trim() }));
    // A matrix job's name carries an expression, one check per leg. The page
    // names the aggregate job that needs it, the one stable name.
    const isMatrix = (name: string) => name.includes("${{");
    const jobs = allJobs.filter((j) => !isMatrix(j.name)).map((j) => j.name);
    expect(jobs).toContain("Integration");
    expect(jobs.length).toBeGreaterThan(4);

    for (const job of allJobs.filter((j) => isMatrix(j.name))) {
      expect(ci, `a listed job needs ${job.id}`).toMatch(
        new RegExp(`^ {4}needs: \\[${job.id}\\]$`, "m"),
      );
    }

    const table = page.slice(
      page.indexOf("const CI_JOBS = ["),
      page.indexOf("const SCRIPT_ROWS"),
    );
    const named = [...table.matchAll(/job: "([^"]+)"/g)].map((m) => m[1]);
    expect(named).toEqual(jobs);
  });

  it("says Dependabot auto-merges what the workflow gates it to", () => {
    const wf = read(".github/workflows/dependabot-auto-merge.yml");
    const merges = new Set(
      [...wf.matchAll(/version-update:semver-(patch|minor|major)/g)].map(
        (m) => m[1],
      ),
    );
    const claimed = flat(ciSection).match(/auto-merge ([a-z+ ]+?) only/)?.[1];
    expect(claimed, "the Dependabot sentence").toBeTruthy();
    expect(new Set(claimed!.split("+").map((p) => p.trim()))).toEqual(merges);
  });

  it("is what the architecture page links to instead of repeating", () => {
    const architecture = read("app/docs/architecture/page.tsx");
    expect(architecture).toContain('href="/docs/contributing#ci"');
    expect(architecture).not.toContain("On push to main / PR");
  });
});

describe("Adding a docs page", () => {
  const adding = section("adding-a-docs-page");

  it("names the registry, the toc folder and the redirect table, which exist", () => {
    expect(adding).toContain("components/docs/docs-nav.ts");
    expect(adding).toContain("components/docs/toc/");
    expect(adding).toContain("lib/docs/redirects.mjs");
    expect(adding).toContain("lib/docs/moved-anchors.ts");
    expect(adding).toContain("npm run build:knowledge");
    expect(existsSync(path.join(ROOT, "lib/docs/redirects.mjs"))).toBe(true);
    expect(read("components/docs/docs-nav.ts")).toMatch(
      /export const DOCS_NAV\b/,
    );
  });
});

describe("Adding a check", () => {
  const adding = flat(section("adding-a-check"));
  const guide = read("CONTRIBUTING.md");
  const command =
    "npx vitest run tests/lib/scanner/corpus tests/repo/check-fixture-coverage.test.ts";

  it("names the evidence classes the type declares, and no other", async () => {
    const { CLASS_BASE } = await import("@/lib/scanner/evidence-class");
    for (const cls of Object.keys(CLASS_BASE)) {
      expect(adding).toContain(cls);
    }
    expect(Object.keys(CLASS_BASE).sort()).toEqual([
      "heuristic",
      "inferred",
      "observed",
      "proof",
    ]);
    expect(existsSync(path.join(ROOT, "lib/scanner/evidence-class.ts"))).toBe(
      true,
    );
  });

  it("names the pack folder, its two shared files and the five lists a pack exports", () => {
    expect(adding).toContain("lib/scanner/packs/");
    expect(adding).toContain("lib/scanner/packs/types.ts");
    expect(adding).toContain("lib/scanner/packs/index.ts");
    for (const file of ["types.ts", "index.ts"]) {
      expect(existsSync(path.join(ROOT, "lib/scanner/packs", file)), file).toBe(
        true,
      );
    }
    const types = readFileSync(
      path.join(ROOT, "lib/scanner/packs/types.ts"),
      "utf8",
    );
    for (const list of [
      "pageChecks",
      "tlsChecks",
      "dnsChecks",
      "pathProbes",
      "referenced",
    ]) {
      expect(adding, list).toContain(list);
      expect(types, list).toMatch(new RegExp(`\\b${list}\\??:`));
    }
  });

  it("names the fixture folder and files that exist", () => {
    expect(adding).toContain("tests/fixtures/scanner-corpus/<group>/<case>/");
    for (const file of [
      "tests/fixtures/scanner-corpus/README.md",
      "tests/lib/scanner/corpus/known-fp.json",
      "tests/lib/scanner/corpus/legacy-uncovered.json",
      "tests/repo/check-fixture-coverage.test.ts",
    ]) {
      expect(existsSync(path.join(ROOT, file)), file).toBe(true);
    }
    expect(adding).toContain("tests/fixtures/scanner-corpus/README.md");
    expect(adding).toContain("legacy-uncovered.json");
    expect(adding).toContain("known-fp.json");
    for (const field of [
      "mustFire",
      "mustNotFire",
      "probes.json",
      "dns.json",
    ]) {
      expect(adding, field).toContain(field);
    }
  });

  it("asks for both kinds of case and forbids fetching someone else's site", () => {
    expect(adding).toContain("true-positive");
    expect(adding).toContain("look-alike");
    expect(adding).toContain("Never fetch one from somebody else&apos;s site");
    expect(flat(read("tests/fixtures/scanner-corpus/README.md"))).toContain(
      "Nothing is fetched from anyone else's site",
    );
  });

  it("gives a command whose test files exist, in the page and in CONTRIBUTING.md", () => {
    expect(adding).toContain(command);
    expect(guide).toContain(command);
    expect(existsSync(path.join(ROOT, "tests/lib/scanner/corpus"))).toBe(true);
    expect(
      existsSync(path.join(ROOT, "tests/repo/check-fixture-coverage.test.ts")),
    ).toBe(true);
  });

  it("prints the line the coverage rule prints when a case is missing", () => {
    const rule = read("tests/repo/check-fixture-coverage.test.ts");
    expect(rule).toContain("a true-positive case naming it in mustFire");
    expect(rule).toContain(
      'a look-alike case naming it (or "*") in mustNotFire',
    );
    expect(rule).toContain(
      "add a case under tests/fixtures/scanner-corpus/<group>/<case>/ (see its README.md)",
    );
    expect(adding).toContain(
      'needs a true-positive case naming it in mustFire and a look-alike case naming it (or "*") in mustNotFire: add a case under tests/fixtures/scanner-corpus/<group>/<case>/ (see its README.md)',
    );
  });

  it("says an active probe is opt-in and lives where the active probes do", () => {
    expect(adding).toContain("opt-in");
    expect(adding).toContain("lib/scanner/active-probes/");
    expect(adding).toContain("lib/scanner/active-probe-catalog.ts");
    expect(adding).toContain("A pack check can never use that category.");
    expect(
      existsSync(path.join(ROOT, "lib/scanner/active-probes/shared.ts")),
    ).toBe(true);
    expect(
      existsSync(path.join(ROOT, "lib/scanner/active-probe-catalog.ts")),
    ).toBe(true);
  });

  it("is in the table of contents and linked from CONTRIBUTING.md, in three lines", () => {
    expect(read("components/docs/toc/contributing.ts")).toContain(
      'id: "adding-a-check"',
    );
    expect(guide).toContain("/docs/contributing#adding-a-check");
    const body = guide
      .slice(
        guide.indexOf("## Adding a check"),
        guide.indexOf("## Before you open a PR"),
      )
      .split("\n")
      .filter((l) => l.trim() && !l.startsWith("#"));
    expect(body).toHaveLength(3);
  });
});

describe("Debugging", () => {
  it("has the local-run troubleshooting rows, with the user names right", () => {
    const rows = section("debugging");
    expect(rows).toContain(
      'password authentication failed for user "vulnradar"',
    );
    expect(rows).toContain("ECONNREFUSED 127.0.0.1:5432");
    expect(rows).toContain("npm run db:migrate:dry-run");
  });
});

describe("the section ids other pages link to", () => {
  it("keeps every one the developer page had, or maps it", async () => {
    const { MOVED_ANCHORS } = await import("@/lib/docs/moved-anchors");
    const old = [
      "overview",
      "development",
      "prerequisites",
      "node-version-policy",
      "quick-start",
      "scripts",
      "tests",
      "linting",
      "typecheck",
      "commits",
      "pull-requests",
      "structure",
      "adding-an-api-route",
      "pitfalls",
      "debugging",
      "contributing",
    ];
    const here = (id: string) =>
      page.includes(`id="${id}"`) ||
      (id === "overview" && /<DocsHero\b(?![^>]*\bid=)/.test(page));
    const mapped = MOVED_ANCHORS["/docs/contributing"] ?? {};
    for (const id of old) {
      expect(here(id) || id in mapped, `#${id}`).toBe(true);
    }
  });
});
