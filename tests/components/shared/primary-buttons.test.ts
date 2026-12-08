/**
 * A filled primary button is <Button>, not a hand-rolled class string.
 *
 * Three call sites (the landing open-source link, the checks filter and the
 * chat widget) wrote `bg-primary text-primary-foreground` onto a raw <a> or
 * <button>. They did not pick up Button's disabled, focus or radius rules, so
 * they differed from it in exactly the states nobody looks at until a user
 * hits them, and a change to the primitive skipped them. Use <Button> or
 * <Button asChild> around the link.
 *
 * A string literal that holds both tokens and sits on a raw <a>, <Link> or
 * <button> outside components/ui is a hit, as is a padded const holding them.
 * A selected-state class inside cn() on a <button> is a hit too: a segmented
 * control that wants it belongs on Button's variants. `bg-primary/10` and its relatives are tints, not the filled
 * button, and are not counted. BASELINE is the files other owners still have
 * to convert, by count; it only shrinks.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = path.resolve(__dirname, "..", "..", "..");

const BASELINE: Record<string, number> = {
  "app/assets/page.tsx": 1,
  "app/docs/api/page.tsx": 1,
  "components/admin/shared/admin-mobile-toc.tsx": 1,
  "components/admin/shared/filter-chips.tsx": 1,
  "components/ai-chat/chat-widget.tsx": 1,
  "components/brand/lockup-downloads.tsx": 1,
  "components/changelog/changelog-release.tsx": 2,
  "components/landing/landing-api-example.tsx": 1,
  "components/shared/chat-widget-mount.tsx": 1,
};

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...tsxFiles(full));
    else if (entry.name.endsWith(".tsx")) out.push(full);
  }
  return out;
}

const FILLED = /(?:^|\s)bg-primary(?=\s|$)/;
const ON_FILLED = /(?:^|\s)text-primary-foreground(?=\s|$)/;

/** The element whose attribute holds this node, if it is inside one. */
function owningElement(node: ts.Node): ts.JsxOpeningLikeElement | null {
  for (let up: ts.Node | undefined = node; up; up = up.parent) {
    if (ts.isJsxAttribute(up)) {
      const el = up.parent.parent;
      return ts.isJsxOpeningLikeElement(el) ? el : null;
    }
    if (ts.isJsxElement(up) || ts.isVariableDeclaration(up)) return null;
  }
  return null;
}

const RAW_CONTROLS = new Set(["a", "button", "Link"]);

/**
 * Literals holding the filled pair that end up on a raw anchor or button: in
 * its className, or in a const that is spread into one later (the open-source
 * link kept its classes in two). A span is a chip and is not counted.
 */
function filledLiterals(source: string, file = "source.tsx"): number {
  const sf = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  let hits = 0;
  const visit = (node: ts.Node) => {
    const isText =
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddleOrTemplateTail(node);
    if (isText && FILLED.test(node.text) && ON_FILLED.test(node.text)) {
      const el = owningElement(node);
      if (el) {
        if (RAW_CONTROLS.has(el.tagName.getText(sf))) hits += 1;
      } else if (
        ts.isVariableDeclaration(node.parent) &&
        /\bpx-\d/.test(node.text)
      ) {
        hits += 1;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

describe("filled primary buttons", () => {
  const counts: Record<string, number> = {};
  for (const file of ["app", "components"].flatMap((d) =>
    tsxFiles(path.join(ROOT, d)),
  )) {
    const rel = path.relative(ROOT, file).replace(/\\/g, "/");
    if (rel.startsWith("components/ui/")) continue;
    const n = filledLiterals(readFileSync(file, "utf8"), rel);
    if (n > 0) counts[rel] = n;
  }

  it("is <Button> outside components/ui", () => {
    const over = Object.entries(counts)
      .filter(([file, n]) => n > (BASELINE[file] ?? 0))
      .map(([file, n]) => `${file}: ${n} (allowed ${BASELINE[file] ?? 0})`);
    expect(over).toEqual([]);
  });

  it("finds the pair and ignores a tint", () => {
    expect(
      filledLiterals(
        '<a className="inline-flex bg-primary text-primary-foreground px-4">x</a>',
      ),
    ).toBe(1);
    expect(
      filledLiterals('<a className="bg-primary/10 text-primary">x</a>'),
    ).toBe(0);
    expect(
      filledLiterals('<span className="text-primary-foreground">x</span>'),
    ).toBe(0);
  });

  it("counts a padded const that is spread onto a link later", () => {
    expect(
      filledLiterals(
        'const link = "inline-flex px-4 py-2 bg-primary text-primary-foreground";',
      ),
    ).toBe(1);
    expect(
      filledLiterals(
        '<span className="bg-primary text-primary-foreground px-2">New</span>',
      ),
    ).toBe(0);
  });

  it("keeps the two surfaces this was written for on <Button>", () => {
    for (const rel of [
      "components/landing/landing-open-source.tsx",
      "app/checks/checks-filter.tsx",
    ]) {
      expect(filledLiterals(readFileSync(path.join(ROOT, rel), "utf8"))).toBe(
        0,
      );
    }
  });
});
