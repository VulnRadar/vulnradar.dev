import { describe, it, expect } from "vitest";
import { filterScannableFiles } from "@/lib/github/repo-filter";
import type { GithubTreeEntry } from "@/lib/github/github-api";

function blob(path: string, size: number): GithubTreeEntry {
  return { path, type: "blob", sha: `sha-${path}`, size };
}

const DEFAULT_CAPS = {
  maxFiles: 300,
  maxTotalBytes: 5_000_000,
  maxFileBytes: 300_000,
};

describe("filterScannableFiles", () => {
  it("keeps ordinary source files", () => {
    const entries = [blob("src/index.ts", 100), blob("README.md", 200)];
    const result = filterScannableFiles(entries, DEFAULT_CAPS);
    expect(result.selected.map((e) => e.path)).toEqual([
      "src/index.ts",
      "README.md",
    ]);
    expect(result.filesSkippedByCaps).toBe(0);
    expect(result.filesSkippedByRules).toBe(0);
  });

  it("skips files inside vendor/build directories", () => {
    const entries = [
      blob("node_modules/lodash/index.js", 100),
      blob("dist/bundle.js", 100),
      blob(".git/HEAD", 10),
      blob("src/app.ts", 100),
    ];
    const result = filterScannableFiles(entries, DEFAULT_CAPS);
    expect(result.selected.map((e) => e.path)).toEqual(["src/app.ts"]);
  });

  it("skips binary-looking extensions", () => {
    const entries = [blob("logo.png", 100), blob("app.py", 100)];
    const result = filterScannableFiles(entries, DEFAULT_CAPS);
    expect(result.selected.map((e) => e.path)).toEqual(["app.py"]);
  });

  it("ignores tree entries (directories), only ever considers blobs", () => {
    const entries: GithubTreeEntry[] = [
      { path: "src", type: "tree", sha: "t1" },
      blob("src/app.ts", 100),
    ];
    const result = filterScannableFiles(entries, DEFAULT_CAPS);
    expect(result.selected.map((e) => e.path)).toEqual(["src/app.ts"]);
    expect(result.totalBlobCount).toBe(1);
  });

  it("skips a single file over the per-file byte cap", () => {
    const entries = [blob("huge.ts", 500_000), blob("small.ts", 100)];
    const result = filterScannableFiles(entries, {
      ...DEFAULT_CAPS,
      maxFileBytes: 300_000,
    });
    expect(result.selected.map((e) => e.path)).toEqual(["small.ts"]);
    expect(result.filesSkippedByCaps).toBe(1);
    expect(result.filesSkippedByRules).toBe(0);
  });

  it("stops once the max file count is reached and reports truncation", () => {
    const entries = Array.from({ length: 5 }, (_, i) => blob(`f${i}.ts`, 10));
    const result = filterScannableFiles(entries, {
      ...DEFAULT_CAPS,
      maxFiles: 3,
    });
    expect(result.selected).toHaveLength(3);
    // A count, not a flag: the result modal prints the number.
    expect(result.filesSkippedByCaps).toBe(2);
  });

  it("respects the total byte budget, skipping files that would exceed it but keeping later smaller ones", () => {
    const entries = [blob("a.ts", 4000), blob("b.ts", 4000), blob("c.ts", 100)];
    const result = filterScannableFiles(entries, {
      ...DEFAULT_CAPS,
      maxTotalBytes: 4100,
    });
    // a.ts fits (4000), b.ts would push to 8000 (over budget) so it's skipped,
    // c.ts (100) still fits under the remaining budget.
    expect(result.selected.map((e) => e.path)).toEqual(["a.ts", "c.ts"]);
    expect(result.filesSkippedByCaps).toBe(1);
  });

  // A JS monorepo keeps its source under packages/. Skipping that directory
  // left a paid AI review reading only the root config and reporting a pass.
  it("reviews a monorepo's packages/ source and skips lockfiles by name", () => {
    const entries = [
      blob("packages/api/src/auth.ts", 100),
      blob("package-lock.json", 100),
      blob("src/index.ts", 100),
    ];
    const result = filterScannableFiles(entries, DEFAULT_CAPS);
    expect(result.selected.map((e) => e.path)).toEqual([
      "packages/api/src/auth.ts",
      "src/index.ts",
    ]);
    expect(result.filesSkippedByRules).toBe(1);
  });

  it.each([
    "package-lock.json",
    "web/pnpm-lock.yaml",
    "npm-shrinkwrap.json",
    "php/composer.lock",
    "yarn.lock",
  ])("skips the lockfile %s wherever it sits", (path) => {
    const result = filterScannableFiles([blob(path, 100)], DEFAULT_CAPS);
    expect(result.selected).toEqual([]);
    expect(result.filesSkippedByRules).toBe(1);
  });

  // A restored NuGet package is more than its .nupkg and DLLs: XML docs,
  // install scripts and vendored JS sit beside them, none of them binary.
  it("still skips a NuGet packages folder, text files included", () => {
    const entries = [
      blob("packages/Newtonsoft.Json.13.0.1/Newtonsoft.Json.13.0.1.nupkg", 100),
      blob(
        "packages/Newtonsoft.Json.13.0.1/lib/net45/Newtonsoft.Json.dll",
        100,
      ),
      blob(
        "packages/Newtonsoft.Json.13.0.1/lib/net45/Newtonsoft.Json.xml",
        100,
      ),
      blob("packages/jQuery.3.6.0/jQuery.3.6.0.nupkg", 100),
      blob("packages/jQuery.3.6.0/Content/Scripts/jquery-3.6.0.js", 100),
      blob("packages/jQuery.3.6.0/Tools/install.ps1", 100),
      blob("packages/api/src/index.ts", 100),
    ];
    const result = filterScannableFiles(entries, DEFAULT_CAPS);
    expect(result.selected.map((e) => e.path)).toEqual([
      "packages/api/src/index.ts",
    ]);
    expect(result.filesSkippedByRules).toBe(6);
  });

  it("counts rule skips and cap skips apart", () => {
    const entries = [
      blob("node_modules/x/index.js", 10),
      blob("logo.png", 10),
      ...Array.from({ length: 5 }, (_, i) => blob(`src/f${i}.ts`, 10)),
    ];
    const result = filterScannableFiles(entries, {
      ...DEFAULT_CAPS,
      maxFiles: 3,
    });
    expect(result.filesSkippedByRules).toBe(2);
    expect(result.filesSkippedByCaps).toBe(2);
  });
});
