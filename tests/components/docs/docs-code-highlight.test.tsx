import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { CodeBlock } from "@/components/docs/docs-code-block";
import {
  canHighlight,
  highlightLines,
} from "@/components/docs/docs-code-highlight";

/** What the page reads as text, with the markup and entities taken out. */
function textOf(html: string): string {
  const pre = /<code[^>]*>([\s\S]*?)<\/code>/.exec(html)![1];
  return pre
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

describe("a highlighted CodeBlock", () => {
  const curl =
    'curl -X POST "https://example.com/api/v4/scans" -H "Authorization: Bearer $KEY" # starts a scan';
  const html = renderToStaticMarkup(<CodeBlock code={curl} language="bash" />);

  it("renders token spans in the theme's colours", () => {
    expect(html).toMatch(/<span style="color:var\(--docs-code-token-/);
    expect(html).toContain("var(--docs-code-token-comment)");
    expect(html).toContain("var(--docs-code-token-string");
  });

  it("defines those colours from the app's tokens on the code element", () => {
    expect(html).toContain(
      "--docs-code-token-keyword:hsl(var(--primary-text))",
    );
    expect(html).toContain(
      "--docs-code-token-string:hsl(var(--severity-medium))",
    );
    expect(html).toContain("--docs-code-foreground:hsl(var(--foreground))");
  });

  it("is the same text as the source, so a copy and a search find what was written", () => {
    expect(textOf(html)).toBe(curl);
  });

  it.each([
    ["json", '{\n  "scanId": 12345,\n  "status": "running",\n  "ok": true\n}'],
    ["yaml", "services:\n  app:\n    image: vulnradar\n\n    ports: [3000]"],
    ["http", "POST /api/v4/scans HTTP/1.1\nHost: example.com\n\n{}"],
    [
      "python",
      "import requests\nr = requests.get(url, timeout=10)\nprint(r.json())",
    ],
    ["env", "DATABASE_URL=postgres://u:p@db/vulnradar\n# comment\nPORT=3000"],
  ])("keeps %s exactly as written", (language, code) => {
    const out = renderToStaticMarkup(
      <CodeBlock code={code} language={language} />,
    );
    expect(textOf(out)).toBe(code);
    expect(out).toContain("--docs-code-");
  });

  it("still copies the raw source, not the markup", () => {
    expect(html).toContain('aria-label="Copy bash snippet"');
  });

  it("shows a language it does not know as plain text", () => {
    const out = renderToStaticMarkup(
      <CodeBlock
        code={"example.com {\n  reverse_proxy app:3000\n}"}
        language="caddyfile"
      />,
    );
    expect(out).not.toMatch(/<span style="color:/);
    expect(textOf(out)).toBe("example.com {\n  reverse_proxy app:3000\n}");
  });

  it("escapes what the code contains instead of treating it as markup", () => {
    const out = renderToStaticMarkup(
      <CodeBlock code={'<img src=x onerror="alert(1)">'} language="html" />,
    );
    expect(out).not.toContain("<img");
    expect(textOf(out)).toBe('<img src=x onerror="alert(1)">');
  });
});

describe("highlightLines", () => {
  it("returns lines of tokens for a known language", () => {
    const lines = highlightLines("a\nb", "bash")!;
    expect(lines).toHaveLength(2);
    expect(lines[0].map((token) => token.content).join("")).toBe("a");
  });

  it("returns null for a language it has no grammar for", () => {
    expect(highlightLines("x", "caddyfile")).toBeNull();
    expect(highlightLines("x", "text")).toBeNull();
  });

  it("knows the languages the docs write", () => {
    for (const language of ["bash", "json", "yaml", "http", "python", "env"]) {
      expect(canHighlight(language), language).toBe(true);
    }
    expect(canHighlight("text")).toBe(false);
  });
});
