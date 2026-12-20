// The checks declared in the check packs (lib/scanner/packs/<pack>.ts), read
// from their source for compile-checks-knowledge.mjs, which cannot load
// TypeScript. Kept apart from it because that script builds on import, so a
// test could not load it. Everything here is pure.
//
// A pack check is an object literal with an `id` property whose value is a
// string literal. tests/lib/scanner/packs/packs.test.ts fails when what this
// reads and the ids a pack exports differ, so a check whose id is built some
// other way cannot slip out of the count.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/**
 * Every pack file in `packsDir`, sorted: everything but index.ts, types.ts and
 * the shared helpers, whose names start with "_".
 */
export function packFiles(packsDir) {
  if (!existsSync(packsDir)) return [];
  return readdirSync(packsDir, { withFileTypes: true })
    .filter(
      (d) =>
        d.isFile() &&
        d.name.endsWith(".ts") &&
        !d.name.startsWith("_") &&
        d.name !== "index.ts" &&
        d.name !== "types.ts",
    )
    .map((d) => d.name)
    .sort();
}

/**
 * @param {string} fileName
 * @param {string} source
 * @returns {{ id: string, source: string }[]} each check's id and the source
 *   text of the object literal that declares it.
 */
export function checksInSource(fileName, source) {
  const file = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const checks = [];
  const visit = (node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const id = node.properties.find(
        (p) =>
          ts.isPropertyAssignment(p) &&
          ts.isIdentifier(p.name) &&
          p.name.text === "id" &&
          ts.isStringLiteralLike(p.initializer),
      );
      if (id) {
        checks.push({ id: id.initializer.text, source: node.getText(file) });
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return checks;
}

/** Every pack check in `packsDir`, with the file it is declared in. */
export function packCheckSources(packsDir) {
  return packFiles(packsDir).flatMap((name) =>
    checksInSource(name, readFileSync(join(packsDir, name), "utf8")).map(
      (check) => ({ ...check, file: name }),
    ),
  );
}
