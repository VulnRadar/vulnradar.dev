import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { VERSION_MARKER_USES, routeFileOf } from "@/lib/api/v4/operations";
import { OP_NAMES, type OpName } from "@/lib/api/v4/types";

import { REPO_ROOT } from "../_helpers/api-routes";

/** The source of a file's top-level function or variable declaration, by name. */
function declarationText(text: string, name: string): string | null {
  const file = ts.createSourceFile("x.ts", text, ts.ScriptTarget.Latest, true);
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) {
      return statement.getText(file);
    }
    if (
      ts.isVariableStatement(statement) &&
      statement.declarationList.declarations.some(
        (d) => ts.isIdentifier(d.name) && d.name.text === name,
      )
    ) {
      return statement.getText(file);
    }
  }
  return null;
}

/**
 * The allow-list of places outside lib/api/v4 that may call apiVersionOf
 * (lib/api/v4/operations.ts). The S4 test in api-registry-invariants fails on
 * any call it does not list; this one keeps the list itself honest, so it
 * cannot hold an entry for a file that is gone, for a route that is not v4,
 * or for a call that is no longer there.
 */
describe("VERSION_MARKER_USES", () => {
  const entries = Object.entries(VERSION_MARKER_USES).map(
    ([op, use]) => [op as OpName, use!] as const,
  );

  it("is not empty, so the checks below check something", () => {
    expect(entries.length).toBeGreaterThan(0);
  });

  it.each(entries)("%s names a v4 operation whose route file exists", (op) => {
    expect(OP_NAMES).toContain(op);
    const file = routeFileOf(op);
    expect(file).toMatch(/^app\/api\/v4\/.+\/route\.ts$/);
    expect(existsSync(join(REPO_ROOT, file))).toBe(true);
  });

  it.each(entries)(
    "%s still calls apiVersionOf in each listed handler",
    (op, use) => {
      const text = readFileSync(join(REPO_ROOT, routeFileOf(op)), "utf8");
      expect(use.handlers.length).toBeGreaterThan(0);
      for (const handler of use.handlers) {
        expect(declarationText(text, handler), handler).toMatch(
          /\bapiVersionOf\(/,
        );
      }
    },
  );

  it.each(entries)("%s says why", (_file, use) => {
    expect(use.why.trim().length).toBeGreaterThan(20);
  });
});
