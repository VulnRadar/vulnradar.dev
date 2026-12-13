/**
 * TechArticle.dateModified for a docs page is the date of the commit that last
 * changed it, from the generated map, and is left out when there is none: a
 * build date shown as an edit date tells search engines the page is fresher
 * than it is.
 */
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/lib/docs/last-modified.generated", () => ({
  DOCS_LAST_MODIFIED: {
    "app/docs/billing/page.tsx": "2026-12-01T09:30:00+01:00",
  },
}));

import { TechArticleStructuredData } from "@/components/seo/structured-data";

function modified(path: string, dateModified?: string) {
  const html = renderToStaticMarkup(
    <TechArticleStructuredData
      title="t"
      description="d"
      path={path}
      dateModified={dateModified}
    />,
  );
  const json = /<script[^>]*>([\s\S]*?)<\/script>/.exec(html)![1];
  return JSON.parse(json).dateModified;
}

describe("TechArticleStructuredData dateModified", () => {
  it("takes the page's last edit date from the generated map", () => {
    expect(modified("/docs/billing")).toBe("2026-12-01T09:30:00+01:00");
  });

  it("leaves it out for a page with no entry", () => {
    expect(modified("/docs/quickstart")).toBeUndefined();
  });

  it("leaves it out for a path that is not a docs page", () => {
    expect(modified("/pricing")).toBeUndefined();
  });

  it("keeps a date the caller passes", () => {
    expect(modified("/docs/billing", "2026-01-02")).toBe("2026-01-02");
  });
});
