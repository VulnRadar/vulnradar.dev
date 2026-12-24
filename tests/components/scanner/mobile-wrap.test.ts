import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

/**
 * A scanned URL, a crawled path and a subdomain are what the page is about,
 * and `truncate` alone cuts them to about 25 characters on a phone with only
 * a hover `title` to read the rest, which touch never shows. Below sm they
 * wrap (wrap-anywhere), from sm they truncate again.
 */
const classNames = (rel: string) =>
  [...readFileSync(rel, "utf8").matchAll(/className="([^"]*)"/g)].map(
    (m) => m[1],
  );

describe("identifiers wrap on a phone", () => {
  it.each([
    ["components/scanner/crawl-pages-info.tsx", 2],
    ["components/scanner/subdomain-discovery.tsx", 2],
    ["components/shared/copyable-heading.tsx", 1],
  ])("%s", (rel, count) => {
    const classes = classNames(rel);
    const wrapped = classes.filter(
      (c) => /\bwrap-anywhere\b/.test(c) && /\bsm:truncate\b/.test(c),
    );
    expect(wrapped).toHaveLength(count);
    expect(classes.filter((c) => /max-w-\[1[46]0px\]/.test(c))).toEqual([]);
  });
});
