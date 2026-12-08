import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * A standalone link is at least 24px tall (WCAG 2.2 SC 2.5.8, CLAUDE.md
 * "Target size"). tests/components/shared/link-target-size.test.ts holds the
 * SEO and docs pages to it; this one holds the chrome every visitor meets: the
 * footer on about 45 routes, the auth screens, the notification centre, the
 * terms modal, the error and maintenance screens. The helpers are a copy of
 * that file's on purpose, so neither suite depends on the other's owner.
 *
 * Source analysis, not a render: the suite runs under node with no layout
 * engine, so what is pinned is the class contract.
 */

const ROOT = path.resolve(__dirname, "../../..");

/**
 * The auth screens take their pill and ring from components/auth/auth-shell.tsx.
 * A name from there is replaced by its real text, so a pill that lost its
 * padding there fails every screen that wears it.
 */
const AUTH_SHELL = fs.readFileSync(
  path.join(ROOT, "components/auth/auth-shell.tsx"),
  "utf8",
);
const AUTH_PILL = AUTH_SHELL.match(
  /export const authPillClass = cn\(([\s\S]*?)\n\);/,
)?.[1];

function expandShared(classText: string): string {
  return classText
    .replace(/\bauthPillClass\b/g, AUTH_PILL ?? "authPillClass")
    .replace(/\bauthFocusRing\b/g, "focus.ring");
}

interface Link {
  tag: string;
  text: string;
  classText: string;
  line: number;
  /** Enclosing JSX elements, nearest first, with their className text. */
  ancestors: { tag: string; classText: string }[];
}

function classTextOf(
  opening: ts.JsxOpeningLikeElement,
  sf: ts.SourceFile,
): string {
  const attr = opening.attributes.properties.find(
    (p): p is ts.JsxAttribute =>
      ts.isJsxAttribute(p) && p.name.getText(sf) === "className",
  );
  const raw = attr?.initializer?.getText(sf) ?? "";
  // className={linkClass}: the contract is in the const, a few lines up.
  const name = raw.match(/^\{(\w+)\}$/)?.[1];
  const declared = name
    ? sf.text.match(
        new RegExp(`const ${name}\\s*=\\s*(?:cn\\(\\s*)?(["'\`][^;]*);`),
      )
    : null;
  return expandShared(declared?.[1] ?? raw);
}

function linksIn(rel: string): Link[] {
  const source = fs.readFileSync(path.join(ROOT, rel), "utf8");
  const sf = ts.createSourceFile(
    rel,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const found: Link[] = [];

  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sf);
      if (tag === "a" || tag === "Link" || tag === "InlineLink") {
        const parent = node.parent;
        const text = ts.isJsxElement(parent)
          ? parent.children
              .map((c) => c.getText(sf))
              .join("")
              .replace(/\s+/g, " ")
              .trim()
          : "";
        // An opening element's own JsxElement is its direct parent; a
        // self-closing one has no element of its own.
        const ancestors: Link["ancestors"] = [];
        let up: ts.Node | undefined = ts.isJsxOpeningElement(node)
          ? node.parent.parent
          : node.parent;
        for (; up; up = up.parent) {
          if (ts.isJsxElement(up)) {
            ancestors.push({
              tag: up.openingElement.tagName.getText(sf),
              classText: classTextOf(up.openingElement, sf),
            });
          }
        }
        found.push({
          tag,
          text,
          classText: classTextOf(node, sf),
          line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
          ancestors,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** Every class token written as a string literal inside the className value. */
function tokens(classText: string): string[] {
  const out: string[] = [];
  for (const m of classText.matchAll(/["'`]([^"'`]*)["'`]/g)) {
    out.push(...m[1].split(/\s+/).filter(Boolean));
  }
  return out;
}

/**
 * 24px or more of height from the link's own box: vertical padding of 1.5 or
 * more (6px a side on a 12px line is the floor; every link here is text-xs or
 * larger), or an explicit minimum height of 6 (24px) or more.
 */
function clearsTargetFloor(classText: string): boolean {
  return tokens(classText).some((t) => {
    const m = t.match(/^(py|p|min-h|h)-(\d+(?:\.\d+)?)$/);
    if (!m) return false;
    const n = Number(m[2]);
    return m[1] === "min-h" || m[1] === "h" ? n >= 6 : n >= 1.5;
  });
}

function hasFocusRing(classText: string): boolean {
  return /focus-visible:ring|focus\.ring/.test(classText);
}

function makesFormattingContext(classText: string): boolean {
  return tokens(classText).some((t) =>
    /^(flex|inline-flex|grid|inline-grid|flow-root)$/.test(t),
  );
}

/**
 * `-my-1.5 block py-1.5` only keeps its row's height when the negative margin
 * stays inside the link's parent. In a plain block parent (an <li> in a
 * space-y list) the margins collapse out through it and into the list's own
 * spacing: measured, three reference links came out 34px apart instead of 28.
 * The parent has to be a flex or grid container or item, or `flow-root`.
 * Links that are not `block` (flex items, inline-block) cannot collapse.
 */
function marginsStayInside(link: Link): boolean {
  const t = tokens(link.classText);
  if (!t.includes("block") || !t.some((x) => x.startsWith("-my-"))) return true;
  const [parent, grandparent] = link.ancestors;
  if (!parent) return false;
  return (
    makesFormattingContext(parent.classText) ||
    (grandparent !== undefined && makesFormattingContext(grandparent.classText))
  );
}

/** Text of links that sit inside a sentence, which 2.5.8 exempts. */
const INLINE_IN_SENTENCE: Record<string, string[]> = {
  "components/scanner/footer.tsx": [],
  "components/auth/login-form.tsx": [],
  "components/auth/signup-form.tsx": [],
  "components/auth/forgot-password-form.tsx": [],
  "components/auth/reset-password-form.tsx": [],
  "components/auth/auth-layout.tsx": [],
  "components/shared/notification-center.tsx": [],
  "components/modals/tos-modal.tsx": [],
  "app/error.tsx": [],
  "components/shared/maintenance-screen.tsx": [],
  "app/domains/[id]/page.tsx": [],
};

/** A floor on how many links each file holds, so a parser miss cannot turn
 *  this into a test that checks nothing. */
const MIN_LINKS: Record<string, number> = {
  "components/scanner/footer.tsx": 22,
  "components/auth/login-form.tsx": 1,
  "components/auth/signup-form.tsx": 1,
  "components/auth/forgot-password-form.tsx": 1,
  "components/auth/reset-password-form.tsx": 1,
  "components/auth/auth-layout.tsx": 1,
  "components/shared/notification-center.tsx": 1,
  "components/modals/tos-modal.tsx": 1,
  "app/error.tsx": 1,
  "components/shared/maintenance-screen.tsx": 1,
  "app/domains/[id]/page.tsx": 1,
};

describe.each(Object.keys(INLINE_IN_SENTENCE))("%s", (rel) => {
  // A link whose direct parent is a Button (asChild) takes its box from the
  // button's size, so it carries no padding of its own.
  const all = linksIn(rel).filter((l) => l.ancestors[0]?.tag !== "Button");
  const inline = new Set(INLINE_IN_SENTENCE[rel]);
  const standalone = all.filter((l) => !inline.has(l.text));

  it("is actually being read", () => {
    expect(all.length).toBeGreaterThanOrEqual(MIN_LINKS[rel]);
  });

  it("every standalone link clears 24px", () => {
    const offenders = standalone
      .filter((l) => !clearsTargetFloor(l.classText))
      .map((l) => `${rel}:${l.line} <${l.tag}> "${l.text}"`);
    expect(offenders).toEqual([]);
  });

  it("a block link pulled back with a negative margin does not sit in a plain block parent", () => {
    const offenders = all
      .filter((l) => !marginsStayInside(l))
      .map((l) => `${rel}:${l.line} <${l.tag}> "${l.text}"`);
    expect(offenders).toEqual([]);
  });

  it("every standalone link draws a focus ring", () => {
    const offenders = standalone
      .filter((l) => !hasFocusRing(l.classText))
      .map((l) => `${rel}:${l.line} <${l.tag}> "${l.text}"`);
    expect(offenders).toEqual([]);
  });
});

describe("app/global-error.tsx", () => {
  // The root error boundary writes its own CSS and cannot lean on utilities.
  const source = fs.readFileSync(
    path.join(ROOT, "app/global-error.tsx"),
    "utf8",
  );

  it("gives its plain links a 24px box", () => {
    const rule = source.match(/\.vr-ge-links a\{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toMatch(/display:block/);
    expect(rule).toMatch(/padding:0\.375rem 0/);
  });
});

describe("the auth shell pill", () => {
  it("is padded to clear 24px and rings on focus", () => {
    const text = expandShared("authPillClass");
    expect(clearsTargetFloor(text)).toBe(true);
    expect(hasFocusRing(text)).toBe(true);
  });
});
