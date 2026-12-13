import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * The code highlighter runs on the server and nowhere else. Its grammars and
 * tokenizer are hundreds of kilobytes, and a reader should get the coloured
 * HTML, not the program that made it.
 *
 * "No 'use client' file imports shiki" is not enough on its own: a client file
 * that imports CodeBlock, or the components/docs barrel (which re-exports it),
 * pulls shiki in one hop later. So this follows every import from every client
 * file under app/ and components/ and fails if the chain reaches the highlighter.
 */

const ROOT = path.resolve(__dirname, "../..");
const DIRS = ["app", "components"];
const EXTENSIONS = [".ts", ".tsx", "/index.ts", "/index.tsx"];
const HIGHLIGHTER = "components/docs/docs-code-highlight.ts";

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(path.join(ROOT, dir), {
    withFileTypes: true,
  })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(rel);
  }
  return out;
}

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

function isClient(source: string): boolean {
  return /^\s*(?:\/\*[\s\S]*?\*\/\s*)?["']use client["']/.test(source);
}

/** Every module a file imports or re-exports, as repo-relative paths, plus bare specifiers. */
function importsOf(rel: string): { files: string[]; packages: string[] } {
  const files: string[] = [];
  const packages: string[] = [];
  const pattern =
    /(?:import|export)\s+(?:type\s+)?(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/g;
  for (const [, spec] of read(rel).matchAll(pattern)) {
    const base = spec.startsWith("@/")
      ? spec.slice(2)
      : spec.startsWith(".")
        ? path.posix.join(path.posix.dirname(rel), spec)
        : null;
    if (base === null) {
      packages.push(spec);
      continue;
    }
    const found = ["", ...EXTENSIONS]
      .map((ext) => base + ext)
      .find(
        (candidate) =>
          fs.existsSync(path.join(ROOT, candidate)) &&
          fs.statSync(path.join(ROOT, candidate)).isFile(),
      );
    if (found) files.push(found);
  }
  return { files, packages };
}

const isShiki = (spec: string) => spec === "shiki" || spec.startsWith("shiki/");

/**
 * For every file that reaches a shiki import, the chain of imports that gets
 * there. Built backwards from the files that import shiki, so the whole tree is
 * read once rather than once per client file.
 */
function trailsToShiki(all: string[]): Map<string, string[]> {
  const importedBy = new Map<string, string[]>();
  const trails = new Map<string, string[]>();
  for (const rel of all) {
    const { files, packages } = importsOf(rel);
    if (packages.some(isShiki)) trails.set(rel, [rel]);
    for (const file of files) {
      importedBy.set(file, [...(importedBy.get(file) ?? []), rel]);
    }
  }
  const queue = [...trails.keys()];
  for (let rel = queue.shift(); rel; rel = queue.shift()) {
    for (const parent of importedBy.get(rel) ?? []) {
      if (trails.has(parent)) continue;
      trails.set(parent, [parent, ...trails.get(rel)!]);
      queue.push(parent);
    }
  }
  return trails;
}

describe("the code highlighter stays on the server", () => {
  const all = DIRS.flatMap((dir) => walk(dir));
  const clients = all.filter((rel) => isClient(read(rel)));
  const trails = trailsToShiki(all);

  it("is actually reading the client files", () => {
    expect(clients.length).toBeGreaterThan(10);
    expect(clients).toContain("components/docs/docs-code-frame.tsx");
    expect(clients).toContain("components/docs/docs-code-tabs-shell.tsx");
  });

  it("no 'use client' file imports shiki, directly or through another file", () => {
    const offenders = clients
      .map((rel) => ({ rel, trail: trails.get(rel) }))
      .filter(({ trail }) => trail !== undefined)
      .map(({ rel, trail }) => `${rel}: ${trail!.join(" -> ")}`);
    expect(offenders).toEqual([]);
  });

  it("only the highlighter module imports shiki", () => {
    const importers = all.filter((rel) =>
      importsOf(rel).packages.some(
        (spec) => spec === "shiki" || spec.startsWith("shiki/"),
      ),
    );
    expect(importers).toEqual([HIGHLIGHTER]);
  });

  it("would catch a client file that reaches the highlighter", () => {
    // CodeBlock imports the highlighter, so anything client that imports
    // CodeBlock (or the barrel that re-exports it) is the failure to catch.
    expect(trails.get("components/docs/docs-code-block.tsx")).toEqual([
      "components/docs/docs-code-block.tsx",
      HIGHLIGHTER,
    ]);
    expect(trails.has("components/docs/index.ts")).toBe(true);
    expect(trails.has("components/docs/docs-code-frame.tsx")).toBe(false);
  });
});
