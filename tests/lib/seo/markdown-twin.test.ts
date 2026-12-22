import { describe, expect, it } from "vitest";
import {
  markdownAlternate,
  markdownRewrite,
  prefersMarkdown,
} from "@/lib/seo/markdown-twin";

describe("prefersMarkdown", () => {
  it("never picks Markdown for what browsers send", () => {
    for (const accept of [
      "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      "*/*",
      "",
      null,
    ]) {
      expect(prefersMarkdown(accept), String(accept)).toBe(false);
    }
  });

  it("picks Markdown when it outranks HTML, or ties and comes first", () => {
    expect(prefersMarkdown("text/markdown")).toBe(true);
    expect(prefersMarkdown("text/markdown, text/html;q=0.5")).toBe(true);
    expect(prefersMarkdown("text/markdown, text/html")).toBe(true);
    expect(prefersMarkdown("text/html, text/markdown")).toBe(false);
    expect(prefersMarkdown("text/html;q=0.4, text/markdown;q=0.6")).toBe(true);
    expect(prefersMarkdown("text/markdown;q=0, */*")).toBe(false);
    expect(prefersMarkdown("Text/Markdown")).toBe(true);
  });
});

describe("markdownRewrite", () => {
  it("maps each kind of .md URL to its renderer under /md", () => {
    expect(markdownRewrite("/docs.md", null)).toBe("/md/docs");
    expect(markdownRewrite("/docs/self-hosting/production.md", null)).toBe(
      "/md/docs/self-hosting/production",
    );
    expect(markdownRewrite("/checks/x-frame.md", null)).toBe(
      "/md/checks/x-frame",
    );
    expect(markdownRewrite("/checks/category/tls.md", null)).toBe(
      "/md/checks/category/tls",
    );
    expect(markdownRewrite("/shared/abc123.md", null)).toBe(
      "/md/shared/abc123",
    );
  });

  it("leaves every other page alone, .md or not", () => {
    for (const path of [
      "/pricing.md",
      "/host/example.com.md",
      "/shared/abc/opengraph-image.md",
      "/docs/../admin.md",
      "/md/docs.md",
      "/checks.md",
    ]) {
      expect(markdownRewrite(path, "text/markdown"), path).toBeNull();
    }
    expect(markdownRewrite("/pricing", "text/markdown")).toBeNull();
  });

  it("serves the page URL as Markdown only on Accept", () => {
    expect(markdownRewrite("/docs/teams", "text/markdown")).toBe(
      "/md/docs/teams",
    );
    expect(markdownRewrite("/docs/teams", "text/html")).toBeNull();
  });
});

describe("markdownAlternate", () => {
  it("names the twin of a page that has one", () => {
    expect(markdownAlternate("/docs/api")).toBe("/docs/api.md");
    expect(markdownAlternate("/shared/abc")).toBe("/shared/abc.md");
    expect(markdownAlternate("/shared")).toBeNull();
    expect(markdownAlternate("/")).toBeNull();
  });
});
