import { describe, expect, it } from "vitest";
import { GET as getCheck } from "@/app/md/checks/[id]/route";
import { GET as getCategory } from "@/app/md/checks/category/[category]/route";
import { APP_URL } from "@/lib/config/constants";
import { mdText } from "@/lib/reports/md-escape";
import {
  SEO_CATEGORIES,
  getAllChecks,
  getChecksInCategory,
} from "@/lib/seo/checks-content";

const check = getAllChecks().find(
  (c) => c.fixSteps.length > 0 && c.references.length > 0,
)!;

describe("GET /checks/<id>.md", () => {
  it("renders the check page's sections from the same loader", async () => {
    const res = await getCheck(new Request("http://localhost"), {
      params: Promise.resolve({ id: check.id }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe(
      "text/markdown; charset=utf-8",
    );
    const text = await res.text();
    expect(text.startsWith(`# How to fix: ${check.title}\n`)).toBe(true);
    expect(text).toContain(mdText(check.description));
    expect(text).toContain(mdText(check.riskImpact));
    expect(text).toContain(`1. ${mdText(check.fixSteps[0])}`);
    expect(text).toContain(`- ${check.references[0]}`);
  });

  it("names the HTML page as canonical, so search folds the twin into it", async () => {
    const res = await getCheck(new Request("http://localhost"), {
      params: Promise.resolve({ id: check.id }),
    });
    expect(res.headers.get("link")).toBe(
      `<${APP_URL}/checks/${check.id}>; rel="canonical"`,
    );
  });

  it("404s an id that has no page", async () => {
    const res = await getCheck(new Request("http://localhost"), {
      params: Promise.resolve({ id: "no-such-check" }),
    });
    expect(res.status).toBe(404);
  });
});

describe("GET /checks/category/<category>.md", () => {
  it("lists every check in the category with a link to its twin", async () => {
    const cat = SEO_CATEGORIES[0];
    const res = await getCategory(new Request("http://localhost"), {
      params: Promise.resolve({ category: cat }),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    for (const c of getChecksInCategory(cat)) {
      expect(text).toContain(`(${APP_URL}/checks/${c.id}.md)`);
    }
  });

  it("404s a category that does not exist", async () => {
    const res = await getCategory(new Request("http://localhost"), {
      params: Promise.resolve({ category: "constructor" }),
    });
    expect(res.status).toBe(404);
  });
});

// A tag written raw in Markdown prose is HTML: a viewer drops it, and the
// sentence that names it loses its subject.
describe("a tag named in a sentence", () => {
  const prose = (markdown: string) =>
    markdown.replace(/^```[\s\S]*?^```$/gm, "");
  const RAW_TAG = /<[a-z!/][^\n]*/i;

  it("is escaped on every check page's twin", async () => {
    const raw: string[] = [];
    for (const { id } of getAllChecks()) {
      const res = await getCheck(new Request("http://localhost"), {
        params: Promise.resolve({ id }),
      });
      const hit = prose(await res.text()).match(RAW_TAG);
      if (hit) raw.push(`${id}: ${hit[0].slice(0, 60)}`);
    }
    expect(raw).toEqual([]);
  });

  it("is escaped on every category's twin", async () => {
    for (const category of SEO_CATEGORIES) {
      const res = await getCategory(new Request("http://localhost"), {
        params: Promise.resolve({ category }),
      });
      expect(await res.text()).not.toMatch(RAW_TAG);
    }
  });

  it("still reads as the tag: HSTS in a meta element", async () => {
    const res = await getCheck(new Request("http://localhost"), {
      params: Promise.resolve({ id: "ssl-hsts-meta-tag-ineffective" }),
    });
    expect(await res.text()).toContain(
      '&lt;meta http-equiv="Strict-Transport-Security"&gt;',
    );
  });
});
