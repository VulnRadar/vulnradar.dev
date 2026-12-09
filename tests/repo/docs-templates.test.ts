import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

import { DOCS_PAGES } from "@/components/docs/docs-nav";
import type { DocsTemplate } from "@/components/docs/docs-types";

/**
 * A page's template says what it may contain, and a page that does not fit it
 * fails the build. The entries below are the pages still owed to their next
 * owner: they are named, so a new page cannot join them, and the second test
 * fails when one is fixed without its line being deleted.
 */
const OWED: Record<string, string[]> = {
  // A tool page and a command reference still written as guides, with no
  // Related rows and no next steps.
  "/docs/api/playground": [
    "guide is missing DocsNextSteps",
    "guide is missing DocsRelated",
  ],
  "/docs/cli": [
    "guide is missing DocsNextSteps",
    "guide is missing DocsRelated",
  ],
};

const ROOT = path.resolve(__dirname, "../..");

/** Component names the page's JSX uses, not just imports. */
function renders(source: string, component: string): boolean {
  return new RegExp(`<${component}\\b`).test(source);
}

export function templateProblems(
  template: DocsTemplate,
  source: string,
): string[] {
  const problems: string[] = [];
  if (template === "guide") {
    for (const banned of ["EndpointCard", "ParamTable"]) {
      if (renders(source, banned)) problems.push(`guide renders ${banned}`);
    }
  }
  if (template === "concept" && renders(source, "DocsSteps")) {
    problems.push("concept renders DocsSteps");
  }
  if (template === "quickstart" || template === "guide") {
    for (const required of ["DocsNextSteps", "DocsRelated"]) {
      if (!renders(source, required)) {
        problems.push(`${template} is missing ${required}`);
      }
    }
  }
  return problems;
}

describe("docs page templates", () => {
  const found = new Map<string, string[]>();
  for (const page of DOCS_PAGES) {
    const problems = templateProblems(
      page.template,
      readFileSync(path.join(ROOT, page.source), "utf8"),
    );
    if (problems.length > 0) found.set(page.href, problems);
  }

  it("every page fits its template, apart from the ones named as owed", () => {
    const unexpected = [...found].flatMap(([href, problems]) =>
      problems
        .filter((problem) => !OWED[href]?.includes(problem))
        .map((problem) => `${href}: ${problem}`),
    );
    expect(unexpected).toEqual([]);
  });

  it("an owed page that now fits has its line deleted", () => {
    const fixed = Object.entries(OWED).flatMap(([href, problems]) =>
      problems
        .filter((problem) => !found.get(href)?.includes(problem))
        .map((problem) => `${href}: ${problem}`),
    );
    expect(fixed).toEqual([]);
  });

  it("flags what a guide must not render and what it must", () => {
    expect(templateProblems("guide", "<EndpointCard {...e} />")).toContain(
      "guide renders EndpointCard",
    );
    expect(templateProblems("guide", "<ParamTable params={p} />")).toContain(
      "guide renders ParamTable",
    );
    expect(templateProblems("guide", "<DocsSection />")).toEqual([
      "guide is missing DocsNextSteps",
      "guide is missing DocsRelated",
    ]);
  });

  it("flags steps on a concept page and passes a clean reference", () => {
    expect(templateProblems("concept", "<DocsSteps />")).toEqual([
      "concept renders DocsSteps",
    ]);
    expect(templateProblems("reference", "<EndpointCard />")).toEqual([]);
  });

  it("accepts a guide that has both closers", () => {
    expect(
      templateProblems("guide", "<DocsRelated /><DocsNextSteps steps={s} />"),
    ).toEqual([]);
  });
});
