import { describe, it, expect, afterEach } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  findGlibcPackages,
  glibcOnly,
} from "../../../scripts/ci/prune-glibc-natives.mjs";

/**
 * What the Dockerfile removes from the Alpine image's node_modules
 * (scripts/ci/prune-glibc-natives.mjs): every package whose own package.json
 * says it needs glibc, at any depth, and nothing else.
 */

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tree(packages: Record<string, object>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "glibc-prune-"));
  dirs.push(root);
  for (const [rel, manifest] of Object.entries(packages)) {
    const dir = path.join(root, rel);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "package.json"), JSON.stringify(manifest));
  }
  return root;
}

describe("glibcOnly", () => {
  it("is true only for a package that names glibc and nothing else", () => {
    expect(glibcOnly({ libc: ["glibc"] })).toBe(true);
    expect(glibcOnly({ libc: ["musl"] })).toBe(false);
    expect(glibcOnly({ libc: ["glibc", "musl"] })).toBe(false);
    expect(glibcOnly({ libc: [] })).toBe(false);
    expect(glibcOnly({ os: ["linux"] })).toBe(false);
    expect(glibcOnly(null)).toBe(false);
  });
});

describe("findGlibcPackages", () => {
  it("finds scoped, unscoped and nested glibc builds and leaves the musl ones", () => {
    const root = tree({
      "@next/swc-linux-x64-gnu": { libc: ["glibc"] },
      "@next/swc-linux-x64-musl": { libc: ["musl"] },
      "@img/sharp-libvips-linux-x64": { libc: ["glibc"] },
      "@img/sharp-linuxmusl-x64": { libc: ["musl"] },
      sharp: { name: "sharp" },
      "next-intl": { name: "next-intl" },
      "next-intl/node_modules/@swc/core-linux-x64-gnu": { libc: ["glibc"] },
      "next-intl/node_modules/@swc/core-linux-x64-musl": { libc: ["musl"] },
    });
    const found = findGlibcPackages(root)
      .map((p: string) => path.relative(root, p).split(path.sep).join("/"))
      .sort();
    expect(found).toEqual([
      "@img/sharp-libvips-linux-x64",
      "@next/swc-linux-x64-gnu",
      "next-intl/node_modules/@swc/core-linux-x64-gnu",
    ]);
  });

  it("finds nothing in a tree with no glibc build, or no tree at all", () => {
    expect(findGlibcPackages(tree({ a: { name: "a" } }))).toEqual([]);
    expect(findGlibcPackages(path.join(os.tmpdir(), "no-such-dir-x"))).toEqual(
      [],
    );
  });
});
