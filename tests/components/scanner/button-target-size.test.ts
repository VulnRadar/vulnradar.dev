import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * The button counterpart to tests/components/shared/link-target-size.test.ts.
 *
 * A control's tappable area is at least 24x24 CSS pixels (WCAG 2.2 SC 2.5.8).
 * Five small buttons on the core scan flow were about 20px tall (`py-0.5` on a
 * 16px line), two of them side by side: Enable all in the families popover,
 * Import spec and Clear on the bulk tab, Select all in the crawl picker and
 * Copy on the error card. The floor has to come from the button's own box, so
 * this reads the real JSX of every plain <button> under components/scanner/
 * and requires a minimum height of 6 (24px) or more, or vertical padding of
 * 1.5 or more.
 *
 * Source analysis rather than a render, for the same reason as the link test:
 * the suite runs under `node` with no layout engine.
 *
 * Files that still hold short buttons from before this test are in
 * SHORT_BUTTONS with the count they had, so the list can only shrink: a new
 * button has to meet the floor, and lowering a count is what fixing one looks
 * like. Those files belong to other work, which is why they are counted and not
 * changed here.
 */

const ROOT = path.resolve(__dirname, "../../..");
const DIR = "components/scanner";

interface Button {
  text: string;
  classText: string;
  line: number;
}

function classTextOf(
  opening: ts.JsxOpeningLikeElement,
  sf: ts.SourceFile,
): string {
  const attr = opening.attributes.properties.find(
    (p): p is ts.JsxAttribute =>
      ts.isJsxAttribute(p) && p.name.getText(sf) === "className",
  );
  return attr?.initializer?.getText(sf) ?? "";
}

function buttonsIn(rel: string): Button[] {
  const source = fs.readFileSync(path.join(ROOT, rel), "utf8");
  const sf = ts.createSourceFile(
    rel,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const found: Button[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(sf) === "button") {
      const parent = node.parent;
      const text = ts.isJsxElement(parent)
        ? parent.children
            .map((c) => c.getText(sf))
            .join("")
            .replace(/\s+/g, " ")
            .trim()
        : "";
      found.push({
        text,
        classText: classTextOf(node, sf),
        line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

function tokens(classText: string): string[] {
  const out: string[] = [];
  for (const m of classText.matchAll(/["'`]([^"'`]*)["'`]/g)) {
    out.push(...m[1].split(/\s+/).filter(Boolean));
  }
  return out;
}

/**
 * 24px or more from the button's own box, before any breakpoint prefix:
 * a height of 6 or more, vertical padding of 1.5 or more, or padding of 1 on a
 * text-sm line (20px of line and 8px of padding is 28).
 */
function clearsTargetFloor(classText: string): boolean {
  const all = tokens(classText);
  const roomyLine = all.some((x) => /^text-(sm|base|lg|xl)$/.test(x));
  return all.some((x) => {
    const m = x.match(/^(py|p|min-h|h)-(\d+(?:\.\d+)?)$/);
    if (!m) return false;
    const n = Number(m[2]);
    if (m[1] === "min-h" || m[1] === "h") return n >= 6;
    return n >= 1.5 || (n >= 1 && roomyLine);
  });
}

/** The phone-primary pair: tall on a phone, 24px from the sm breakpoint. */
function tallOnPhone(classText: string): boolean {
  const t = tokens(classText);
  return t.includes("min-h-11") && t.includes("sm:min-h-6");
}

const FILES = fs
  .readdirSync(path.join(ROOT, DIR))
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => `${DIR}/${f}`)
  .sort();

/** Short buttons that predate this test, by file, counted. Only shrinks. */
const SHORT_BUTTONS: Record<string, number> = {
  "components/scanner/inline-auth-form.tsx": 3,
  "components/scanner/issue-detail.tsx": 4,
  "components/scanner/scan-summary.tsx": 2,
  "components/scanner/screenshot-panel.tsx": 1,
  "components/scanner/subdomain-discovery.tsx": 1,
};

describe("button target size under components/scanner", () => {
  it("reads buttons, so a parser miss cannot turn this into a test of nothing", () => {
    const total = FILES.reduce((n, f) => n + buttonsIn(f).length, 0);
    expect(total).toBeGreaterThan(20);
  });

  it.each(FILES)("%s has no new button under the 24px floor", (file) => {
    const short = buttonsIn(file)
      .filter((b) => !clearsTargetFloor(b.classText))
      .map((b) => `line ${b.line}: ${b.text.slice(0, 50)}`);
    expect(short.length, short.join(", ")).toBeLessThanOrEqual(
      SHORT_BUTTONS[file] ?? 0,
    );
  });

  it("holds the five buttons this was written for to the floor", () => {
    const named = (file: string, label: RegExp) =>
      buttonsIn(file).filter((b) => label.test(b.text));

    const enableAll = named(
      "components/scanner/scan-options-panel.tsx",
      /enableAll/,
    );
    const spec = named("components/scanner/scan-form.tsx", /importSpec/);
    const clear = named("components/scanner/scan-form.tsx", /tf\("clear"\)/);
    const selectAll = named(
      "components/scanner/crawl-url-selector.tsx",
      /crawlSelectAll/,
    );
    const copy = named(
      "components/scanner/dashboard-error-state.tsx",
      /errCopy|errCopied|copied/,
    );
    for (const group of [enableAll, spec, clear, selectAll, copy]) {
      expect(group.length).toBeGreaterThan(0);
      for (const b of group) expect(clearsTargetFloor(b.classText)).toBe(true);
    }
    // Two of them sit side by side on the bulk tab, which people use on a
    // phone, so they get the full 44px there.
    for (const b of [...spec, ...clear])
      expect(tallOnPhone(b.classText)).toBe(true);
  });
});
