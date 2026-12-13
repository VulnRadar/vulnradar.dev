import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { ROOT, relativePath, sourceFiles } from "./_source-files";

/**
 * Admin copy carries no em dash, en dash or middle dot.
 *
 * CLAUDE.md bans them in user-facing text. The admin side had 34 middle dots
 * used as separators (a count, a dot, a date) and nothing to stop the next one: a
 * separator is a gap or a comma, and a dash is a colon or a rewrite.
 *
 * Parsed with the TypeScript compiler so a comment is not a hit, a template
 * literal is read piece by piece, and an escape such as \u00b7 is read as the
 * character it becomes. JSX text and attribute strings are checked raw, which
 * is where the &mdash; style entities live.
 */
const BANNED = /[\u2014\u2013\u00b7]|&mdash;|&ndash;|&middot;/;

function bannedCopy(source: string, fileName = "x.tsx"): string[] {
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const hits: string[] = [];
  const visit = (node: ts.Node) => {
    const text =
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      ts.isJsxText(node)
        ? node.text
        : null;
    if (text !== null && BANNED.test(text)) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      hits.push(
        `line ${line + 1}: ${JSON.stringify(text.trim().slice(0, 60))}`,
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

describe("admin copy", () => {
  const files = ["components/admin", "app/admin"].flatMap((d) =>
    sourceFiles(path.join(ROOT, d)),
  );

  it("has admin files to check", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("has no em dash, en dash or middle dot in a string or JSX text", () => {
    const found: string[] = [];
    for (const file of files) {
      for (const hit of bannedCopy(readFileSync(file, "utf8"), file)) {
        found.push(`${relativePath(file)} ${hit}`);
      }
    }
    expect(found).toEqual([]);
  });

  it("sees each banned character in each place copy can live", () => {
    const sample = [
      'const a = "one \u00b7 two";',
      "const b = `x \u2014 ${y}`;",
      "const c = <p>3 scans &middot; 4 users</p>;",
      'const d = <Foo label="a \u2013 b" />;',
      'const e = "tidy \\u00b7 escape";',
    ].join("\n");
    expect(bannedCopy(sample)).toHaveLength(5);
  });

  it("ignores a comment and clean copy", () => {
    const sample = [
      "// a \u2014 dash in a comment",
      "/* and a \u00b7 dot */",
      'const a = "3 scans, 4 users";',
      "const b = <p>Mar 4, 12:00</p>;",
    ].join("\n");
    expect(bannedCopy(sample)).toEqual([]);
  });
});
