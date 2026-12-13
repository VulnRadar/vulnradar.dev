/**
 * Links inside a sentence are underlined at rest (ux-a11y-1, WCAG 1.4.1).
 *
 * A prose link told apart from its neighbours by colour alone is invisible to
 * anyone who cannot see the colour difference, and the accessibility
 * statement's own links were exactly that. Source analysis: the legal pages
 * are parsed and every link that sits in a <p> or <li> beside text must be an
 * InlineLink, take inlineLinkClass, or spell out its own underline. Links in a
 * nav row or a definition list carry no sentence and are not held to it.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { renderToStaticMarkup } from "react-dom/server";
import { InlineLink, inlineLinkClass } from "@/components/shared/inline-link";

const ROOT = path.resolve(__dirname, "../../..");

const LINK_TAGS = new Set(["a", "Link", "EmailLink", "InlineLink"]);

function legalPages(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), {
      withFileTypes: true,
    })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (e.name === "page.tsx") out.push(rel);
    }
  };
  walk("app/legal");
  return out;
}

interface ProseLink {
  tag: string;
  line: number;
  classText: string;
}

function proseLinks(rel: string): ProseLink[] {
  const source = fs.readFileSync(path.join(ROOT, rel), "utf8");
  const sf = ts.createSourceFile(
    rel,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const found: ProseLink[] = [];

  const hasSiblingText = (el: ts.JsxElement) =>
    el.children.some((c) => ts.isJsxText(c) && c.text.trim() !== "");

  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sf);
      if (LINK_TAGS.has(tag)) {
        // Nearest <p> or <li> with text of its own, or a fragment that sits
        // in one (LegalList items are fragments), counts as a sentence.
        let up: ts.Node | undefined = ts.isJsxOpeningElement(node)
          ? node.parent.parent
          : node.parent;
        let inSentence = false;
        for (; up; up = up.parent) {
          if (ts.isJsxElement(up)) {
            const name = up.openingElement.tagName.getText(sf);
            if ((name === "p" || name === "li") && hasSiblingText(up)) {
              inSentence = true;
              break;
            }
          }
          if (ts.isJsxFragment(up)) {
            if (
              up.children.some((c) => ts.isJsxText(c) && c.text.trim() !== "")
            ) {
              inSentence = true;
              break;
            }
          }
        }
        if (inSentence) {
          const attr = node.attributes.properties.find(
            (p): p is ts.JsxAttribute =>
              ts.isJsxAttribute(p) && p.name.getText(sf) === "className",
          );
          found.push({
            tag,
            line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
            classText: attr?.initializer?.getText(sf) ?? "",
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

function isUnderlined(l: ProseLink): boolean {
  if (l.tag === "InlineLink") return true;
  if (l.classText.includes("inlineLinkClass")) return true;
  // A bare `underline` token, not the hover-only variant.
  return /(^|[\s"'`])underline(?=[\s"'`])/.test(l.classText);
}

describe("legal pages: links inside a sentence", () => {
  const pages = legalPages();

  it("reads every legal page", () => {
    expect(pages.length).toBeGreaterThanOrEqual(7);
  });

  it("finds the in-sentence links, so the test is not checking nothing", () => {
    const total = pages.reduce((n, rel) => n + proseLinks(rel).length, 0);
    expect(total).toBeGreaterThanOrEqual(20);
  });

  it.each(pages)("%s underlines every one", (rel) => {
    const offenders = proseLinks(rel)
      .filter((l) => !isUnderlined(l))
      .map((l) => `${rel}:${l.line} <${l.tag}>`);
    expect(offenders).toEqual([]);
  });

  it("no legal page still writes the colour-only link", () => {
    for (const rel of pages) {
      expect(fs.readFileSync(path.join(ROOT, rel), "utf8"), rel).not.toContain(
        "text-primary hover:underline",
      );
    }
  });

  it("legal code chips sit on the radius ladder", () => {
    for (const rel of pages) {
      expect(fs.readFileSync(path.join(ROOT, rel), "utf8"), rel).not.toMatch(
        /(?:^|[\s"'`])rounded(?=[\s"'`])/m,
      );
    }
  });
});

describe("callout links", () => {
  it("the aside underlines links at rest through its own descendant rule", () => {
    const src = fs.readFileSync(
      path.join(ROOT, "components/shared/callout.tsx"),
      "utf8",
    );
    expect(src).toContain("[&_a]:underline ");
    expect(src).not.toContain("[&_a]:hover:underline");
  });
});

describe("InlineLink", () => {
  it("underlines at rest, with a standing decoration and a 24px box", () => {
    for (const token of [
      "underline",
      "underline-offset-2",
      "decoration-primary/40",
      "hover:decoration-primary",
      "py-1.5",
    ]) {
      expect(inlineLinkClass.split(/\s+/)).toContain(token);
    }
  });

  it("draws an internal path as an anchor to it and keeps external attributes", () => {
    const internal = renderToStaticMarkup(
      InlineLink({ href: "/docs", children: "the docs" }),
    );
    expect(internal).toContain('href="/docs"');
    const external = renderToStaticMarkup(
      InlineLink({
        href: "https://example.com",
        target: "_blank",
        rel: "noopener noreferrer",
        children: "elsewhere",
      }),
    );
    expect(external).toContain('target="_blank"');
    expect(external).toContain('rel="noopener noreferrer"');
  });
});
