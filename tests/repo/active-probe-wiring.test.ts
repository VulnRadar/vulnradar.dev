import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ROOT, relativePath, stripComments } from "./_source-files";
import {
  ACTIVE_PROBE_OPTIONS,
  API_QUALITY_PROBE_OPTIONS,
} from "@/lib/scanner/active-probe-catalog";

/**
 * tests/lib/domains/proven-target-pin.test.ts proves that every probe in the
 * catalog sends nothing without a server proof. That only covers a probe the
 * catalog knows about: 8m wired two API probes into a new caller, outside the
 * catalog and outside the proof, and nothing failed. This holds the wiring to
 * the catalog, so a new probe has to be added there (and so lands in the
 * proof loop) before it can run at all.
 *
 * The two tests split the work. The "runs" check here is textual: it only
 * looks for an onProvenTarget call somewhere in the caller's file, so it
 * cannot tell whether every probe call sits inside one. The behavioural loop
 * in proven-target-pin.test.ts is what proves that, by running each catalog
 * probe without a proof and asserting nothing is sent. Keep both.
 */

const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

const PROBE_DIR = "lib/scanner/active-probes";

/** The only files outside the probe folder allowed to import from it. A
 *  "runs" caller sends probes and does so inside onProvenTarget; a "data"
 *  caller imports only types and UPPER_CASE constants. A new caller goes here
 *  only after it does one or the other. */
const PROBE_CALLERS: Record<string, "runs" | "data"> = {
  "lib/scanner/async-checks.ts": "runs",
  "lib/scanner/api-quality/index.ts": "runs",
  "lib/scanner/api-quality/items.ts": "data",
  "app/docs/results/api-quality-data.ts": "data",
};

// Any module specifier naming the probe folder: a static import, an
// import(), a require or a re-export.
const IMPORTS_PROBES =
  /["'](?:@\/lib\/scanner\/|(?:\.\.?\/)+(?:[\w-]+\/)*)active-probes(?:\/[\w-]+)?["']/g;

// Every top-level folder is source unless it is listed here, so a folder
// added later is scanned without anyone remembering to add it.
const NOT_SOURCE = new Set(["node_modules", "tests", "public", "audits"]);
const SOURCE_EXT = /\.(?:tsx?|mjs|cjs|js)$/;

function sourceTree(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (dir === ROOT && NOT_SOURCE.has(entry.name)) continue;
      if (entry.name === "node_modules") continue;
      out.push(...sourceTree(full));
    } else if (SOURCE_EXT.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("active probe wiring", () => {
  it("the active-probes branch dispatches exactly the catalog's probes", () => {
    const src = stripComments(read("lib/scanner/async-checks.ts"));
    const dispatched = [...src.matchAll(/selectedProbes\.has\("([\w-]+)"\)/g)]
      .map((m) => m[1])
      .sort();
    expect(dispatched).toEqual(ACTIVE_PROBE_OPTIONS.map((o) => o.id).sort());
  });

  it("every probe module is exported through the folder's index", () => {
    const index = read(`${PROBE_DIR}/index.ts`);
    const modules = readdirSync(path.join(ROOT, PROBE_DIR))
      .filter((f) => f.endsWith(".ts") && f !== "index.ts" && f !== "shared.ts")
      .map((f) => f.replace(/\.ts$/, ""));
    for (const mod of modules) {
      expect(index, `${mod} is not exported from index.ts`).toContain(
        `from "./${mod}"`,
      );
    }
  });

  it("only known callers import a probe, and each runs it inside the proof", () => {
    const callers = new Map<string, string>();
    for (const full of sourceTree(ROOT)) {
      const file = relativePath(full);
      if (file.startsWith(`${PROBE_DIR}/`)) continue;
      const code = stripComments(readFileSync(full, "utf8"));
      if ([...code.matchAll(IMPORTS_PROBES)].length > 0)
        callers.set(file, code);
    }

    expect([...callers.keys()].sort()).toEqual(
      Object.keys(PROBE_CALLERS).sort(),
    );
    for (const [file, kind] of Object.entries(PROBE_CALLERS)) {
      const code = callers.get(file) ?? "";
      if (kind === "runs") {
        expect(
          code,
          `${file} must run its probes inside onProvenTarget`,
        ).toMatch(/onProvenTarget\(/);
      } else {
        for (const m of code.matchAll(
          /import\s+(type\s+)?\{([^}]*)\}\s*from\s+["'][^"']*active-probes[^"']*["']/g,
        )) {
          if (m[1]) continue;
          for (const name of m[2].split(",").map((s) => s.trim())) {
            if (name === "" || name.startsWith("type ")) continue;
            expect(name, `${file} may only import types and constants`).toMatch(
              /^[A-Z][A-Z0-9_]*$/,
            );
          }
        }
      }
    }
  });

  it("the API quality pass runs one probe per catalog entry", () => {
    const code = stripComments(read("lib/scanner/api-quality/index.ts"));
    const probeFns = new Set(
      [
        ...code.matchAll(
          /import\s*\{([^}]*)\}\s*from\s*["'][^"']*active-probes[^"']*["']/g,
        ),
      ]
        .flatMap((m) => m[1].split(","))
        .map((s) => s.trim())
        .filter((s) => /^probe[A-Z]/.test(s)),
    );
    expect(probeFns.size).toBe(API_QUALITY_PROBE_OPTIONS.length);
  });
});
