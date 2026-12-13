import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * iOS Safari zooms the page when a control with a font size under 16px takes
 * focus. The shared Input and Textarea primitives already set `text-base
 * md:text-sm`, so this ratchet is for the raw <input>, <textarea> and <select>
 * elements that carry their own size. Each one must have `text-base` in its
 * class strings, or be counted in BASELINE for its file.
 *
 * The baseline counts can only shrink: a file with fewer raw controls than its
 * entry says must lower the number, and a file that drops to zero must lose its
 * line, so a fix never hides behind a stale allowance.
 */

const ROOT = path.resolve(__dirname, "../../..");
const SCAN_DIRS = ["app", "components"];
const RAW_TAGS = new Set(["input", "textarea", "select"]);
const NON_TEXT_INPUT_TYPES = new Set([
  "checkbox",
  "radio",
  "hidden",
  "range",
  "file",
  "button",
  "submit",
  "reset",
  "image",
  "color",
]);

const ADMIN =
  "admin is desktop-first: these controls stay at 14px until the admin surface gets a phone pass";

const BASELINE: Record<string, { count: number; reason: string }> = {
  "components/admin/features/engine-feedback-manager.tsx": {
    count: 1,
    reason: ADMIN,
  },
  "components/admin/features/ip-rules-manager.tsx": { count: 2, reason: ADMIN },
  "components/admin/features/mass-email-manager.tsx": {
    count: 2,
    reason: ADMIN,
  },
  "components/admin/notifications/notifications-manager.tsx": {
    count: 3,
    reason: ADMIN,
  },
  "components/admin/users/gift-subscription-modal.tsx": {
    count: 2,
    reason: ADMIN,
  },
  "components/admin/users/user-detail-panel.tsx": { count: 1, reason: ADMIN },
  "components/admin/users/user-edit-dialogs.tsx": { count: 2, reason: ADMIN },
};

interface RawControl {
  line: number;
  tag: string;
}

/** Every string literal reachable from a className expression, following same-file consts. */
function scanSource(fileName: string, text: string): RawControl[] {
  const sf = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const consts = new Map<string, ts.Expression>();
  const collect = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer
    ) {
      consts.set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, collect);
  };
  collect(sf);

  const classText = (node: ts.Node, depth: number): string => {
    if (depth > 20) return "";
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isTemplateExpression(node)) {
      return [
        node.head.text,
        ...node.templateSpans.map(
          (span) => span.literal.text + classText(span.expression, depth + 1),
        ),
      ].join(" ");
    }
    if (ts.isIdentifier(node)) {
      const init = consts.get(node.text);
      return init ? classText(init, depth + 1) : "";
    }
    let out = "";
    ts.forEachChild(node, (child) => {
      out += " " + classText(child, depth + 1);
    });
    return out;
  };

  const hits: RawControl[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tagName = node.tagName;
      if (ts.isIdentifier(tagName) && RAW_TAGS.has(tagName.text)) {
        const attrs = node.attributes.properties.filter(ts.isJsxAttribute);
        const named = (name: string) =>
          attrs.find((a) => ts.isIdentifier(a.name) && a.name.text === name);
        const type = named("type");
        const typeValue =
          type?.initializer && ts.isStringLiteral(type.initializer)
            ? type.initializer.text
            : null;
        const exempt =
          tagName.text === "input" &&
          typeValue !== null &&
          NON_TEXT_INPUT_TYPES.has(typeValue);
        const cls = named("className");
        const sized = cls?.initializer
          ? /(^|\s)text-base(\s|$)/.test(classText(cls.initializer, 0))
          : false;
        if (!exempt && !sized) {
          const line =
            sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          hits.push({ line, tag: tagName.text });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

function tsxFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return tsxFiles(full);
    return entry.name.endsWith(".tsx") ? [full] : [];
  });
}

describe("raw form controls carry text-base (no iOS input zoom)", () => {
  it("flags a raw control with an under-16px size and accepts text-base", () => {
    const snippet = [
      "const SELECT = 'h-9 text-base sm:text-sm';",
      "export const A = () => <>",
      '  <input className="h-9 text-sm" />',
      "  <select className={SELECT} />",
      "  <textarea className={`font-mono ${SELECT}`} />",
      '  <input type="checkbox" />',
      "  <input />",
      "</>;",
    ].join("\n");
    expect(scanSource("snippet.tsx", snippet)).toEqual([
      { line: 3, tag: "input" },
      { line: 7, tag: "input" },
    ]);
  });

  it("keeps every raw control in app/ and components/ at 16px or in the baseline", () => {
    const actual: Record<string, number> = {};
    for (const dir of SCAN_DIRS) {
      for (const file of tsxFiles(path.join(ROOT, dir))) {
        const rel = path.relative(ROOT, file).split(path.sep).join("/");
        const hits = scanSource(rel, fs.readFileSync(file, "utf8"));
        if (hits.length > 0) actual[rel] = hits.length;
      }
    }
    const expected = Object.fromEntries(
      Object.entries(BASELINE).map(([file, entry]) => [file, entry.count]),
    );
    expect(actual).toEqual(expected);
    // Reads every .tsx under app/ and components/; a shared CI runner can take
    // longer than the 5s default, as the other whole-tree checks allow for.
  }, 60_000);
});
