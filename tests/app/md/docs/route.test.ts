/**
 * /docs/<page>.md is the page's section of the compiled docs knowledge file,
 * so a page added to the docs table without reaching that file would publish
 * an empty or missing twin. Every page must have one.
 */
import { describe, expect, it } from "vitest";
import { GET } from "@/app/md/docs/[[...slug]]/route";
import { DOCS_PAGES } from "@/components/docs/docs-nav";

const call = (href: string) =>
  GET(new Request(`http://localhost${href}.md`), {
    params: Promise.resolve({ slug: href.split("/").slice(2) }),
  });

describe("GET /docs/<page>.md", () => {
  it.each(DOCS_PAGES.map((page) => [page.href, page.label]))(
    "%s has a non-empty Markdown twin",
    async (href, label) => {
      const res = await call(href);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe(
        "text/markdown; charset=utf-8",
      );
      const text = await res.text();
      expect(text.startsWith(`# ${label}\n`)).toBe(true);
      expect(text.split("\n").filter((l) => l.trim()).length).toBeGreaterThan(
        3,
      );
      // One page only: the next page's heading is not in it.
      expect(text.match(/^Route: /m)).toBeNull();
    },
  );

  it("404s a path that is not a docs page", async () => {
    const res = await call("/docs/no-such-page");
    expect(res.status).toBe(404);
  });
});
