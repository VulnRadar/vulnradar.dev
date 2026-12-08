import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT, forEachSource, stripComments } from "./_source-files";

/**
 * The chat has no slash commands (owner decision D36, 2026-11-21): the reader
 * asks in plain words and the assistant answers through its own tools, which
 * is the only path to the docs, the check library, release notes, plans and
 * the reader's own scans, plan, keys and domains.
 *
 * lib/ai/commands.ts held the command table and the help text, and
 * lib/ai/chat/slash.ts expanded a typed command into a pasted block of
 * context. Both are deleted. This fails if either file comes back, or if
 * anything under app, components or lib imports a module by either name, which
 * is how a command list creeps back in: a second table that the widget, the
 * tour and the prompt each read their own copy of.
 */

const GONE = ["lib/ai/commands", "lib/ai/chat/slash"];

/** `from "x"`, `import("x")` and `require("x")`, which is every way a module
 *  is named, resolved to a repo-relative path without an extension. */
const SPECIFIER = /(?:from|import\(|require\()\s*["'`]([^"'`]+)["'`]/g;

function resolveSpecifier(spec: string, file: string): string | null {
  if (spec.startsWith("@/")) return spec.slice(2);
  if (!spec.startsWith(".")) return null;
  const abs = path.resolve(ROOT, path.dirname(file), spec);
  return path.relative(ROOT, abs).split(path.sep).join("/");
}

describe("slash commands stay removed", () => {
  it("has no commands or slash module on disk", () => {
    for (const gone of GONE)
      for (const ext of [".ts", ".tsx"])
        expect(
          existsSync(path.join(ROOT, `${gone}${ext}`)),
          `${gone}${ext} is back`,
        ).toBe(false);
  });

  it("is not imported or required by anything in app, components or lib", () => {
    const offenders: string[] = [];
    forEachSource(["app", "components", "lib"], (src, file) => {
      for (const match of stripComments(src).matchAll(SPECIFIER)) {
        const target = resolveSpecifier(match[1], file)?.replace(
          /\.(?:tsx?|mjs|js)$/,
          "",
        );
        if (target && GONE.includes(target))
          offenders.push(`${file} imports ${target}`);
      }
    });
    expect(offenders).toEqual([]);
  });

  it("would notice an import, in either spelling", () => {
    expect(resolveSpecifier("@/lib/ai/commands", "components/x.tsx")).toBe(
      "lib/ai/commands",
    );
    expect(resolveSpecifier("../commands", "lib/ai/chat/x.ts")).toBe(
      "lib/ai/commands",
    );
    expect(resolveSpecifier("./slash", "lib/ai/chat/x.ts")).toBe(
      "lib/ai/chat/slash",
    );
    expect(resolveSpecifier("react", "lib/x.ts")).toBeNull();
  });
});
