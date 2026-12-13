#!/usr/bin/env node
// Removes the glibc builds of native packages from an Alpine image's
// node_modules. Run by the Dockerfile's builder stage after the production
// prune, and with --check by the Self-host smoke test against the built image.
//
// The lockfile npm 10.9 writes records each native package's os and cpu but
// not its libc, and npm decides what to install from the lockfile, so
// `npm ci` on Alpine installs the glibc and the musl builds of @next/swc,
// sharp and libvips, @swc/core and @parcel/watcher side by side, and
// `--libc=musl` has nothing to filter on. Alpine runs only the musl ones. The
// packages' own package.json does say which libc each needs, so that is what
// this reads, rather than a list of names that a new dependency would outgrow.
//
// Run: `node scripts/ci/prune-glibc-natives.mjs [--check] [node_modules dir]`

import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** Whether a package.json says the package runs on glibc only. */
export function glibcOnly(pkg) {
  return (
    Array.isArray(pkg?.libc) &&
    pkg.libc.length > 0 &&
    pkg.libc.every((libc) => libc === "glibc")
  );
}

/** Every glibc-only package directory under `nodeModules`, nested ones too. */
export function findGlibcPackages(nodeModules) {
  const found = [];
  if (!existsSync(nodeModules)) return found;
  for (const entry of readdirSync(nodeModules, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const dir = path.join(nodeModules, entry.name);
    const packages = entry.name.startsWith("@")
      ? readdirSync(dir, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => path.join(dir, e.name))
      : [dir];
    for (const pkgDir of packages) {
      const manifest = path.join(pkgDir, "package.json");
      if (
        existsSync(manifest) &&
        glibcOnly(JSON.parse(readFileSync(manifest, "utf8")))
      ) {
        found.push(pkgDir);
        continue;
      }
      found.push(...findGlibcPackages(path.join(pkgDir, "node_modules")));
    }
  }
  return found;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const root = args.find((a) => a !== "--check") ?? "node_modules";
  const found = findGlibcPackages(root);
  if (check) {
    if (found.length > 0) {
      console.error(
        `${found.length} glibc-only package(s) in an Alpine image:\n${found.join("\n")}`,
      );
      process.exit(1);
    }
    console.log(`no glibc-only package under ${root}`);
  } else {
    for (const dir of found) {
      rmSync(dir, { recursive: true, force: true });
      console.log(`removed ${dir}`);
    }
    console.log(`removed ${found.length} glibc-only package(s)`);
  }
}
