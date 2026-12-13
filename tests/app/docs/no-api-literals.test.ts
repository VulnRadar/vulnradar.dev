import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * The docs pages do not spell a request path out. A sample or a sentence that
 * says /api/v3/scan is a copy of a fact that lives in apiPath(),
 * internalPath() and FROZEN, and the copy is what goes stale when the version
 * moves: nothing fails, the page just tells a reader to call a URL that
 * answers with a deprecation header or a 404.
 *
 * tests/repo/no-api-version-literals.test.ts already covers string and
 * template literals across the whole tree. This one adds what that one leaves
 * out on purpose: JSX text, which is where most of a docs page lives, so a
 * path typed into an <InlineCode> counts here.
 *
 * Skipped, because other clusters own them and rewrite them against v4: the
 * API reference (app/docs/api, which also holds the migration page), the CLI
 * guide and the extension guide. A file path such as app/api/v4/ is not a
 * request path and is not matched: a request path starts a word, it does not
 * continue one.
 */

const ROOT = path.resolve(__dirname, "../../..");
const DOCS = path.join(ROOT, "app", "docs");
const SKIP = ["api", "cli", "extension"];
const REQUEST_PATH = /(?<![\w.-])\/api\/(?:v[34]|internal)\b/;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const rel = path.relative(DOCS, full).split(path.sep);
      if (!SKIP.includes(rel[0])) out.push(...sourceFiles(full));
    } else if (/\.(?:ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** Every string, template part and JSX text in `source` that spells a request path. */
function requestPathsIn(source: string, fileName: string): string[] {
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      if (REQUEST_PATH.test(node.text)) found.push(node.text);
    } else if (ts.isJsxText(node) && REQUEST_PATH.test(node.text)) {
      found.push(node.text.trim());
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

describe("requestPathsIn", () => {
  it("finds a path in JSX text, a string and a template part", () => {
    expect(
      requestPathsIn("const a = <code>GET /api/v3/health</code>;", "a.tsx"),
    ).toHaveLength(1);
    expect(requestPathsIn('const a = "/api/internal/x";', "a.ts")).toHaveLength(
      1,
    );
    expect(
      requestPathsIn("const a = `${origin}/api/v4/scan`;", "a.ts"),
    ).toHaveLength(1);
  });

  it("leaves file paths, comments and computed paths alone", () => {
    expect(
      requestPathsIn("const a = <code>app/api/v4/scan</code>;", "a.tsx"),
    ).toEqual([]);
    expect(
      requestPathsIn("// GET /api/v3/health\nconst a = 1;", "a.ts"),
    ).toEqual([]);
    expect(requestPathsIn("const a = `${apiPath('/scan')}`;", "a.ts")).toEqual(
      [],
    );
    expect(
      requestPathsIn("const a = <code>/api/version</code>;", "a.tsx"),
    ).toEqual([]);
  });
});

describe("docs pages spell no API path", () => {
  const files = sourceFiles(DOCS);

  it("finds the pages to check", () => {
    expect(files.length).toBeGreaterThan(20);
    expect(
      files.some((f) => f.endsWith(path.join("architecture", "page.tsx"))),
    ).toBe(true);
  });

  it("outside app/docs/api, app/docs/cli and app/docs/extension", () => {
    const offenders = files.flatMap((file) =>
      requestPathsIn(fs.readFileSync(file, "utf8"), file).map(
        (text) => `${path.relative(ROOT, file)}: ${text.slice(0, 80)}`,
      ),
    );
    expect(
      offenders,
      "build the path with apiPath() (a public operation), internalPath() (a route only the app calls) or FROZEN (a URL that never moves)",
    ).toEqual([]);
  });
});
