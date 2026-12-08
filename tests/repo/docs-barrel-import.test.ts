import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * The components/docs barrel stays inside the docs.
 *
 * `@/components/docs` re-exports every docs module, the search index and the
 * sidebar included. A check page that only wanted the code block pulled the
 * lot into the first load of every one of the ~800 check pages, about 40 kB.
 * Code outside app/docs imports the module it uses, for example
 * `@/components/docs/docs-code-block`.
 */

const ROOT = path.resolve(__dirname, "../..");
const SCAN_DIRS = ["app", "components", "lib"];
const SKIP_DIRS = new Set(["node_modules", ".next", ".git"]);
const SOURCE = /\.(?:ts|tsx|mts|js|jsx|mjs)$/;
const BARREL =
  /from\s+["'](?:@\/components\/docs|@\/components\/docs\/index)["']/;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (SOURCE.test(entry.name)) out.push(full);
  }
  return out;
}

function allowed(rel: string): boolean {
  return rel.startsWith("app/docs/") || rel.startsWith("components/docs/");
}

describe("components/docs barrel", () => {
  it("is imported only under app/docs", () => {
    const offenders = SCAN_DIRS.flatMap((d) => walk(path.join(ROOT, d)))
      .map((f) => path.relative(ROOT, f).split(path.sep).join("/"))
      .filter((rel) => !allowed(rel))
      .filter((rel) =>
        BARREL.test(fs.readFileSync(path.join(ROOT, rel), "utf8")),
      );
    expect(offenders).toEqual([]);
  });

  it("would catch the check page's old import", () => {
    expect(BARREL.test(`import { CodeBlock } from "@/components/docs";`)).toBe(
      true,
    );
    expect(
      BARREL.test(
        `import { CodeBlock } from "@/components/docs/docs-code-block";`,
      ),
    ).toBe(false);
  });
});
