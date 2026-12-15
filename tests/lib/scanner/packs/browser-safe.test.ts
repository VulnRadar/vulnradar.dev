import { readFileSync, readdirSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

// finding-tier.ts imports packs/index.ts and runs in the browser (the scan
// summary's fix-first list), so a Node import in any pack breaks the client build.
const PACKS_DIR = path.resolve(__dirname, "../../../../lib/scanner/packs");
const NODE = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));

function valueImports(source: string): string[] {
  const out: string[] = [];
  const re =
    /^\s*(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']|\b(?:require|import)\(\s*["']([^"']+)["']\s*\)/gm;
  for (const m of source.matchAll(re)) out.push(m[1] ?? m[2]);
  return out;
}

describe("check pack files", () => {
  const files = readdirSync(PACKS_DIR).filter((f) => f.endsWith(".ts"));

  it("finds the pack files", () => {
    expect(files).toContain("index.ts");
  });

  it.each(files)("%s imports no Node module", (file) => {
    const source = readFileSync(path.join(PACKS_DIR, file), "utf8");
    const nodeImports = valueImports(source).filter(
      (s) => NODE.has(s) || NODE.has(s.split("/")[0]),
    );
    expect(nodeImports).toEqual([]);
  });

  it("would catch one", () => {
    const sample = `import { X509Certificate } from "node:crypto";\nimport dns from "dns";\nimport type { Foo } from "node:tls";`;
    const found = valueImports(sample).filter((s) => NODE.has(s));
    expect(found).toEqual(["node:crypto", "dns"]);
  });
});
