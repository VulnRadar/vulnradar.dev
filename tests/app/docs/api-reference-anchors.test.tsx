import { describe, expect, it, vi } from "vitest";

// The component reads its words from the provider; no provider here, so the
// hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) =>
    createElement("a", { href, ...rest }, children as never),
}));
vi.mock("@/app/docs/docs-toc-spy", () => ({ DocsTocSpy: () => null }));
vi.mock("@/components/seo/structured-data", () => ({
  BreadcrumbStructuredData: () => null,
  TechArticleStructuredData: () => null,
}));

import APIDocsPage from "@/app/docs/api/page";
import { MOVED_ANCHORS, resolveMovedAnchor } from "@/lib/docs/moved-anchors";

/**
 * A /docs/api#something link compiles the same whether or not the section it
 * names exists. The page was rewritten around the v4 operations, so this walks
 * every such link in the source and fails on an id the page does not render.
 */

const ROOT = path.resolve(__dirname, "../../..");
const SCAN_DIRS = ["app", "components", "lib"];
const SOURCE = /\.(?:ts|tsx|mjs)$/;
const LINK = /\/docs\/api#([A-Za-z0-9_.-]+)/g;
// Written by the knowledge build from the pages themselves, and regenerated
// after them.
const GENERATED = /knowledge|\.generated\./;

function walk(dir: string, out: string[]): string[] {
  for (const entry of readdirSync(path.join(ROOT, dir), {
    withFileTypes: true,
  })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") walk(rel, out);
    } else if (SOURCE.test(entry.name) && !GENERATED.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

const html = renderToStaticMarkup(createElement(APIDocsPage));
const RENDERED = new Set(
  [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]),
);

/** A comment may name a link as an example, and only code links anywhere. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

const LINKS = SCAN_DIRS.flatMap((dir) => walk(dir, [])).flatMap((file) =>
  [
    ...withoutComments(readFileSync(path.join(ROOT, file), "utf8")).matchAll(
      LINK,
    ),
  ].map((match) => ({ file, id: match[1] })),
);

describe("every /docs/api# link names a section the page renders", () => {
  it("finds the links, and the page's ids", () => {
    expect(RENDERED.has("post-scan")).toBe(true);
    expect(RENDERED.has("moved-to-internal")).toBe(true);
    // The guides link to the verify, summary, report and scan cards, and the
    // internal-only note links to #moved-to-internal.
    const ids = new Set(LINKS.map((link) => link.id));
    for (const id of [
      "post-scan",
      "post-scan-verify",
      "post-history-summary",
      "get-history-id-report",
      "moved-to-internal",
    ]) {
      expect(ids.has(id), id).toBe(true);
    }
  });

  it("has no link to an id that is not on the page", () => {
    const dead = LINKS.filter((link) => !RENDERED.has(link.id)).map(
      (link) => `${link.file}: /docs/api#${link.id}`,
    );
    expect(dead).toEqual([]);
  });
});

describe("the anchors that left the page", () => {
  const MOVED = MOVED_ANCHORS["/docs/api"];

  it("forward to the page that owns each section", () => {
    expect(MOVED["code-examples"]).toBe("/docs/api/quickstart#steps");
    expect(MOVED["ci-cd"]).toBe("/docs/ci");
    expect(MOVED["rate-limiting"]).toBe("/docs/rate-limits");
    expect(MOVED["error-handling"]).toBe("/docs/api/errors");
    expect(MOVED["best-practices"]).toBe(
      "/docs/api/quickstart#before-you-ship",
    );
    expect(resolveMovedAnchor("/docs/api", "#ci-cd")).toBe("/docs/ci");
  });

  it("never forward an id the page still renders", () => {
    // The shell forwards a listed hash unconditionally, so a listed id that
    // is also a section would send its readers away from it.
    for (const id of Object.keys(MOVED)) {
      expect(RENDERED.has(id), id).toBe(false);
    }
  });
});
