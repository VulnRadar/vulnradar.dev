import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

/**
 * The published image runs node and nothing that installs packages.
 *
 * The Node base image ships npm, npx, corepack and yarn, and the weekly image
 * scan failed on the npm copy's own bundled dependencies (tar, cross-spawn)
 * although the server never runs it. The runner stage deletes them. That makes
 * every `docker compose exec app npm run ...` in the docs a command that
 * fails with "npm: not found", so the second half holds the docs to the node
 * command each `db:*` script stands for.
 */

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) =>
  readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

const PACKAGE_MANAGERS = ["npm", "npx", "corepack", "yarn"];

const instructions = read("Dockerfile")
  .replace(/\\\n\s*/g, " ")
  .split("\n")
  .map((l) => l.trim())
  .filter((l) => l !== "" && !l.startsWith("#"));
const runner = instructions.slice(
  instructions.findIndex((l) => l.endsWith(" AS runner")),
);

describe("the runner stage", () => {
  const removal = runner.find(
    (l) => l.startsWith("RUN rm -rf") && l.includes("/npm"),
  );

  it("deletes npm, npx, corepack and yarn from the Node install", () => {
    expect(removal, "a RUN rm -rf of the package managers").toBeDefined();
    for (const p of [
      "/usr/local/lib/node_modules/npm",
      "/usr/local/lib/node_modules/corepack",
      "/usr/local/bin/npm",
      "/usr/local/bin/npx",
      "/usr/local/bin/corepack",
      "/usr/local/bin/yarn",
      "/usr/local/bin/yarnpkg",
      "/opt/yarn-v*",
    ]) {
      expect(removal).toContain(p);
    }
  });

  it("deletes them after everything is copied in, and never calls one", () => {
    const at = runner.indexOf(removal!);
    expect(runner.slice(at).some((l) => l.startsWith("COPY "))).toBe(false);
    for (const line of runner) {
      if (line === removal || !/^(RUN|CMD|ENTRYPOINT|HEALTHCHECK) /.test(line))
        continue;
      for (const pm of PACKAGE_MANAGERS) {
        expect(line, line).not.toMatch(new RegExp(`\\b${pm}\\b`));
      }
    }
  });
});

function walk(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(
    (e) => {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) return walk(rel);
      return /\.(tsx?|mjs|md|ya?ml)$/.test(e.name) ? [rel] : [];
    },
  );
}

/** `docker compose exec app npm ...`, `docker run ... yarn ...` and the like. */
const IN_CONTAINER =
  /\bdocker(?:\s+compose)?\s[^\n`"]*?\b(?:exec|run)\b[^\n`"]*?\b(npm|npx|corepack|yarn)\b/;

describe("commands an operator runs inside the container", () => {
  const files = [
    ...walk("app/docs"),
    ...walk("components/admin"),
    ...walk("scripts").filter((f) => !f.startsWith("scripts/ci/")),
    "lib/ai/docs-knowledge.md",
    "README.md",
    ".env.example",
    "docker-compose.yml",
    "docker-compose.managed-db.yml",
    "docker-compose.dev.yml",
  ];

  it("never use a package manager the image does not have", () => {
    const hits = files.flatMap((f) =>
      read(f)
        // Shell continuations, written as `\` or as `\\` inside a template.
        .replace(/\\{1,2}\n\s*/g, " ")
        .split("\n")
        .filter((l) => IN_CONTAINER.test(l))
        .map((l) => `${f}: ${l.trim()}`),
    );
    expect(hits).toEqual([]);
  });

  it("would catch the command the docs used to give", () => {
    expect(
      IN_CONTAINER.test("docker compose run --rm app npm run db:migrate"),
    ).toBe(true);
    expect(
      IN_CONTAINER.test("docker compose exec -T app npm run db:backup"),
    ).toBe(true);
    expect(
      IN_CONTAINER.test(
        "docker compose run --rm app node scripts/migrate/migrate.mjs",
      ),
    ).toBe(false);
  });

  it("points the migration at the script package.json runs for db:migrate", () => {
    const scripts = (
      JSON.parse(read("package.json")) as { scripts: Record<string, string> }
    ).scripts;
    expect(scripts["db:migrate"]).toBe("node scripts/migrate/migrate.mjs");
    expect(read("app/docs/self-hosting/upgrades/page.tsx")).toContain(
      `docker compose run --rm app ${scripts["db:migrate"]}\n`,
    );
  });
});
