// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, promises as fs, utimesSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Scanner } from "@tailwindcss/oxide";
import { prepareStage, type Stage } from "@/lib/updater/stage";
import { FRONT_ENV, MOVES_FILE } from "@/lib/server/update-front.mjs";

/** Real files: what matters is which ones are copied, linked and moved. */
let dir: string;
const at = (...parts: string[]) => path.join(dir, ...parts);

async function put(file: string, content = file) {
  await fs.mkdir(path.dirname(at(file)), { recursive: true });
  await fs.writeFile(at(file), content);
}

const prepare = () =>
  prepareStage(at("app"), [at("release"), at("previous")]) as Promise<Stage>;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "vr-stage-"));
  vi.stubEnv(FRONT_ENV, "1");
  process.connected = true;
  for (const file of [
    "app/lib/a.ts",
    "app/public/logo.png",
    "app/public/mine.png",
    "app/public/uploads/first.png",
    "app/public/local/favicon.ico",
    "app/package.json",
    "app/.env",
    "app/.env.local",
    "app/backups/db.enc",
    "app/my-database/16GB",
    "app/node_modules/next/index.js",
    "app/.next/BUILD_ID",
    "app/.next/static/chunks/old.js",
    "app/.next/static/chunks/ancient.js",
    "release/lib/a.ts",
    "release/public/new.png",
    "release/package.json",
    "release/added/b.ts",
    "previous/lib/a.ts",
    "previous/public/logo.png",
    "previous/dropped/c.ts",
  ])
    await put(file);
  // A build of 40 days ago, which kept one script from long before it.
  const built = Date.now() / 1000 - 40 * 24 * 60 * 60;
  utimesSync(at("app/.next/BUILD_ID"), built, built);
  utimesSync(at("app/.next/static/chunks/old.js"), built, built);
  utimesSync(at("app/.next/static/chunks/ancient.js"), 0, 0);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("prepareStage", () => {
  it("copies the source and the settings, and nothing that can be huge", async () => {
    const { root } = await prepare();
    for (const file of ["lib/a.ts", "public/logo.png"])
      expect(existsSync(path.join(root, file)), file).toBe(true);
    expect(await fs.readFile(path.join(root, ".env.local"), "utf8")).toBe(
      "app/.env.local",
    );
    for (const file of [
      "my-database",
      "node_modules",
      ".next",
      "backups",
      "public/local",
      "public/mine.png",
    ])
      expect(existsSync(path.join(root, file)), file).toBe(false);
  });

  it("does not share its source files with the running version", async () => {
    const { root } = await prepare();
    await fs.writeFile(path.join(root, "lib/a.ts"), "changed");
    expect(await fs.readFile(at("app/lib/a.ts"), "utf8")).toBe("app/lib/a.ts");
  });

  it("is built with the styles of the app, not of its packages", async () => {
    await put("app/.gitignore", "node_modules/\n/.cache/updater/\n");
    await put("release/.gitignore");
    await put("app/lib/a.ts", "flex");
    const { root, complete } = await prepare();
    await put(path.relative(dir, path.join(root, "node_modules/x.js")), "grid");
    const found = new Scanner({
      sources: [{ base: root, pattern: "**/*", negated: false }],
    }).scan();
    expect(found).toContain("flex");
    expect(found).not.toContain("grid");
    expect(
      () => execFileSync("git", ["ls-files"], { cwd: root, stdio: "pipe" }),
      // Newer versions of git word it as "does not point to a valid repository".
    ).toThrow(/fatal: .*repository/);
    await complete();
    expect(existsSync(path.join(root, ".git"))).toBe(false);
  });

  it("lists everything the release owns, and nothing of the operator's", async () => {
    const { root } = await prepare();
    const moves = await fs.readFile(path.join(root, MOVES_FILE), "utf8");
    expect(moves.split("\n").sort()).toEqual([
      ".next",
      "added",
      "dropped",
      "lib",
      "node_modules",
      "package.json",
      "public/logo.png",
      "public/new.png",
    ]);
  });

  it("gives the built version the app's data and the scripts open pages still ask for", async () => {
    const { root, complete } = await prepare();
    await put(path.relative(dir, path.join(root, ".next/static/chunks/n.js")));
    await complete();
    const inStage = (file: string) =>
      fs.readFile(path.join(root, file), "utf8");
    expect(await inStage(".next/static/chunks/old.js")).toContain("old.js");
    expect(existsSync(path.join(root, ".next/static/chunks/ancient.js"))).toBe(
      false,
    );
    expect(await inStage("public/local/favicon.ico")).toContain("favicon");
    expect(await inStage("my-database/16GB")).toContain("16GB");
    expect(await inStage("public/mine.png")).toContain("mine");
    await fs.writeFile(path.join(root, "public/uploads/second.png"), "new");
    expect(existsSync(at("app/public/uploads/second.png"))).toBe(true);
    await fs.writeFile(path.join(root, "backups/new.enc"), "new");
    await fs.writeFile(path.join(root, "data/new"), "new");
    expect(existsSync(at("app/backups/new.enc"))).toBe(true);
    expect(existsSync(at("app/data/new"))).toBe(true);
  });

  it("leaves an install alone that it cannot swap, and says why", async () => {
    vi.stubEnv(FRONT_ENV, "");
    expect(await prepare()).toMatch(/npm start/);
    vi.stubEnv(FRONT_ENV, "1");
    await fs.rename(at("app/lib"), at("elsewhere"));
    await fs.symlink(at("elsewhere"), at("app/lib"), "junction");
    expect(await prepare()).toBe("lib is a link or a mount");
    await fs.unlink(at("app/lib"));
    const access = vi.spyOn(fs, "access").mockRejectedValueOnce(new Error());
    expect(await prepare()).toBe("the app may not change node_modules");
    access.mockRestore();
    vi.spyOn(fs, "statfs").mockResolvedValueOnce({
      bavail: 1024,
      bsize: 1024,
    } as never);
    expect(await prepare()).toMatch(/needs \d+ MB .* there are 1 MB/);
  });
});
