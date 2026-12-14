import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { ROOT, countByFile, ratchet } from "./_source-files";

/**
 * Translated surfaces do not grow new hard-coded English.
 *
 * 4.0.0 translates the interface into six languages, so a literal "Save
 * changes" in JSX is a sentence that reads in English inside a Japanese page.
 * This counts, per file, the user-facing English a component writes itself:
 * JSX text with two or more letters, the title, placeholder, aria-label, alt
 * and label attributes, and the title and description of toast(...) calls.
 * Words that arrive through t() or getTranslations() are calls, not literals,
 * so they never count.
 *
 * Every file that is not excluded below must be at zero. The baseline lists
 * only the files that are not yet, each with its count and a one-line reason
 * that says why it is still English. A file above its recorded count fails, a
 * file below it fails too (lower the number, or delete the entry at zero), and
 * a file that is not in the baseline starts at zero, so a new page cannot ship
 * English-only. To rewrite the counts after translating a surface (reasons are
 * kept, a new entry gets an empty one that the test then asks you to fill):
 *
 *   UPDATE_I18N_BASELINE=1 npx vitest run tests/repo/no-hardcoded-ui-english.test.ts
 *
 * Not counted on purpose (see lib/i18n/README.md, "What stays English in 4.0"):
 * the admin and staff pages, /docs, the brand kit, the /checks pages, /alternatives, the
 * changelog entries, the legal texts, the dev pages, the social card renderer
 * (a URL's head and image never change with the reader's language) and the
 * root error boundary (it cannot assume the providers loaded).
 */
const BASELINE_FILE = path.join(
  ROOT,
  "tests/repo/no-hardcoded-ui-english.baseline.json",
);

type Entry = { count: number; reason: string };

/**
 * The legal texts stay English, their chrome does not: the /legal index and
 * layout are page chrome like components/legal, so they are counted and sit
 * in the baseline until they are translated.
 */
const COUNTED_INSIDE_EXCLUDED = new Set([
  "app/legal/page.tsx",
  "app/legal/layout.tsx",
]);

const EXCLUDED = [
  "app/admin/",
  "components/admin/",
  "app/staff-invite/",
  "app/dev/",
  "app/docs/",
  "components/docs/",
  "app/checks/",
  "app/legal/",
  "app/_og/",
  "app/alternatives/",
  "app/changelog/",
  "components/brand/",
  "components/changelog/",
  "app/global-error.tsx",
];

const ATTRIBUTES = new Set([
  "title",
  "placeholder",
  "aria-label",
  "alt",
  "label",
]);
const TOAST_FIELDS = new Set(["title", "description"]);
const TOAST_METHODS = new Set([
  "success",
  "error",
  "info",
  "warning",
  "message",
  "loading",
]);
/** Text inside these is code, not prose. */
const CODE_TAGS = new Set(["code", "pre", "kbd", "samp", "style", "script"]);

/** Names, plans, formats and protocols that read the same in every language. */
const NAMES =
  /\b(?:VulnRadar|GitHub|GitLab|Google|Discord|Stripe|Slack|Jira|Linear|Browserbase|Cloudflare|Chrome|Firefox|Docker|npm|Next\.js|PostgreSQL|OAuth|OWASP|SARIF|JSON|CSV|PDF|HTML|API|CLI|URL|SSL|TLS|DNS|CVE|CWE|HTTP|HTTPS|TOTP|2FA|SSO|Pro|Free|Business|Enterprise)\b/g;

/** A value a reader would have to translate: two letters in a row, once names and placeholders are gone. */
function isProse(value: string): boolean {
  const text = value.replace(NAMES, " ").trim();
  if (!/\p{L}{2}/u.test(text)) return false;
  if (/^(?:https?:\/\/|\/|\.\/|mailto:|#)\S*$/.test(text)) return false;
  // One token with a separator inside is an id, a path or a class list.
  if (!/\s/.test(text) && /[_./:=@-]/.test(text) && /[a-z0-9]/.test(text)) {
    return /^[A-Z][a-z]+(?:[-'][a-z]+)*[.!?]?$/.test(text) && text.length > 3;
  }
  return true;
}

/** String pieces a value can print: through ?:, ||, ??, &&, +, parens and template heads. */
function literals(node: ts.Expression | undefined): string[] {
  if (!node) return [];
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return [node.text];
  }
  if (ts.isTemplateExpression(node)) {
    return [
      node.head.text,
      ...node.templateSpans.map((span) => span.literal.text),
    ];
  }
  if (ts.isParenthesizedExpression(node)) return literals(node.expression);
  if (ts.isAsExpression(node) || ts.isNonNullExpression(node)) {
    return literals(node.expression);
  }
  if (ts.isConditionalExpression(node)) {
    return [...literals(node.whenTrue), ...literals(node.whenFalse)];
  }
  if (ts.isBinaryExpression(node)) {
    return [...literals(node.left), ...literals(node.right)];
  }
  return [];
}

function tagName(node: ts.Node): string | undefined {
  const element = ts.isJsxElement(node) ? node.openingElement : node;
  return ts.isJsxOpeningElement(element) || ts.isJsxSelfClosingElement(element)
    ? element.tagName.getText()
    : undefined;
}

function insideCode(node: ts.Node): boolean {
  for (let up = node.parent; up; up = up.parent) {
    const name = ts.isJsxElement(up) ? tagName(up) : undefined;
    if (name && CODE_TAGS.has(name)) return true;
  }
  return false;
}

function isToastCall(call: ts.CallExpression): boolean {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text === "toast";
  return (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === "toast" &&
    TOAST_METHODS.has(callee.name.text)
  );
}

export function isExcluded(file: string): boolean {
  return (
    !COUNTED_INSIDE_EXCLUDED.has(file) &&
    EXCLUDED.some((prefix) => file.startsWith(prefix))
  );
}

/** How many user-facing English strings a source file writes itself. */
export function countEnglish(source: string, fileName = "x.tsx"): number {
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  let count = 0;
  const add = (values: string[]) => {
    count += values.filter(isProse).length;
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) {
      if (!insideCode(node)) add([node.text.replace(/&\w+;/g, " ")]);
    } else if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent)) {
      if (!insideCode(node)) add(literals(node.expression));
    } else if (ts.isJsxAttribute(node)) {
      if (ATTRIBUTES.has(node.name.getText()) && node.initializer) {
        add(
          ts.isStringLiteral(node.initializer)
            ? [node.initializer.text]
            : ts.isJsxExpression(node.initializer)
              ? literals(node.initializer.expression)
              : [],
        );
      }
    } else if (ts.isCallExpression(node) && isToastCall(node)) {
      const [first, options] = node.arguments;
      if (first && ts.isObjectLiteralExpression(first)) {
        for (const property of first.properties) {
          if (
            ts.isPropertyAssignment(property) &&
            TOAST_FIELDS.has(property.name.getText())
          ) {
            add(literals(property.initializer));
          }
        }
      } else {
        add(literals(first));
        if (options && ts.isObjectLiteralExpression(options)) {
          for (const property of options.properties) {
            if (
              ts.isPropertyAssignment(property) &&
              property.name.getText() === "description"
            ) {
              add(literals(property.initializer));
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return count;
}

describe("countEnglish", () => {
  it("counts JSX text, the four attributes and toast copy", () => {
    expect(countEnglish(`const a = <p>Save changes</p>;`)).toBe(1);
    expect(
      countEnglish(`const a = <input placeholder="Search scans" />;`),
    ).toBe(1);
    expect(
      countEnglish(`const a = <button aria-label="Close" title="Close it" />;`),
    ).toBe(2);
    expect(countEnglish(`const a = <img alt="A chart" />;`)).toBe(1);
    expect(
      countEnglish(`const a = <X label={ok ? "Yes please" : "No thanks"} />;`),
    ).toBe(2);
    expect(countEnglish(`const a = <p>{cond && "Nothing here"}</p>;`)).toBe(1);
    expect(
      countEnglish(`toast({ title: "Saved", description: "All done." });`),
    ).toBe(2);
    expect(countEnglish(`toast.error("Could not save");`)).toBe(1);
    expect(countEnglish("toast.success(`Removed ${name}`);")).toBe(1);
  });

  it("does not count words that come through t()", () => {
    expect(countEnglish(`const a = <p>{t("saveChanges")}</p>;`)).toBe(0);
    expect(countEnglish(`const a = <input placeholder={t("search")} />;`)).toBe(
      0,
    );
    expect(countEnglish(`toast({ title: t("saved") });`)).toBe(0);
  });

  it("does not count code, URLs, ids, names, symbols or other attributes", () => {
    expect(countEnglish(`const a = <code>npm run build</code>;`)).toBe(0);
    expect(countEnglish(`const a = <pre>{"GET /api/v4/scans"}</pre>;`)).toBe(0);
    expect(
      countEnglish(`const a = <a href="/pricing" className="px-2 text-sm" />;`),
    ).toBe(0);
    expect(countEnglish(`const a = <img alt="" />;`)).toBe(0);
    expect(countEnglish(`const a = <img alt="VulnRadar" />;`)).toBe(0);
    expect(countEnglish(`const a = <X title="https://example.com/a" />;`)).toBe(
      0,
    );
    expect(countEnglish(`const a = <span>{count}</span>;`)).toBe(0);
    expect(countEnglish(`const a = <span>&middot;</span>;`)).toBe(0);
    expect(countEnglish(`const a = <span>/</span>;`)).toBe(0);
    expect(countEnglish(`const a = <X data-id="scan_row" />;`)).toBe(0);
    expect(countEnglish(`const a = <GitHub /> ; toast.dismiss("x");`)).toBe(0);
  });
});

describe("what the ratchet leaves alone", () => {
  it("skips the legal texts but counts the /legal index and layout", () => {
    expect(isExcluded("app/legal/terms/page.tsx")).toBe(true);
    expect(isExcluded("app/legal/page.tsx")).toBe(false);
    expect(isExcluded("app/legal/layout.tsx")).toBe(false);
    expect(isExcluded("app/docs/page.tsx")).toBe(true);
  });
});

describe("hard-coded English on translated surfaces", () => {
  const counts = countByFile(["app", "components"], (src, file) =>
    isExcluded(file) ? 0 : countEnglish(src, file),
  );

  const read = () =>
    JSON.parse(readFileSync(BASELINE_FILE, "utf8")) as Record<string, Entry>;

  if (process.env.UPDATE_I18N_BASELINE === "1") {
    const kept = read();
    writeFileSync(
      BASELINE_FILE,
      `${JSON.stringify(
        Object.fromEntries(
          Object.entries(counts)
            .filter(([, count]) => count > 0)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([file, count]) => [
              file,
              { count, reason: kept[file]?.reason ?? "" },
            ]),
        ),
        null,
        2,
      )}\n`,
    );
  }
  const baseline = read();
  const { over, stale } = ratchet(
    counts,
    Object.fromEntries(
      Object.entries(baseline).map(([file, entry]) => [file, entry.count]),
    ),
  );

  it("finds English where there is some", () => {
    // Guards the walk: a moved folder or a broken parser would count nothing
    // and the ratchet below would pass for the wrong reason. It is measured on
    // the admin panel, which stays English on purpose, so the sample does not
    // shrink as the translated surfaces reach zero.
    const admin = countByFile(["components/admin"], (src, file) =>
      countEnglish(src, file),
    );
    expect(Object.keys(admin).length).toBeGreaterThan(50);
  });

  it("holds every file to zero unless the baseline records it", () => {
    expect(
      over,
      "move the words into lib/i18n/messages/<locale>/<namespace>.json and read them with t()",
    ).toEqual([]);
  });

  it("keeps the baseline at what the files hold today", () => {
    expect(
      stale,
      "translated: lower the count, or delete the entry at zero (UPDATE_I18N_BASELINE=1)",
    ).toEqual([]);
  });

  it("gives every remaining file a reason", () => {
    expect(
      Object.entries(baseline)
        .filter(([, entry]) => entry.count < 1 || !entry.reason.trim())
        .map(([file]) => file),
    ).toEqual([]);
  });

  it("keeps excluded surfaces out of the baseline", () => {
    expect(Object.keys(baseline).filter((file) => isExcluded(file))).toEqual(
      [],
    );
  });
});
