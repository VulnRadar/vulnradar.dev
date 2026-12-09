import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseThreatModel,
  threatModelSection,
  threatProblems,
} from "./_threat-model";

/**
 * SECURITY.md's threat model names, for every threat, the code that stops it
 * and the tests that fail when that code breaks. A rename or a deleted test
 * would leave the section pointing at nothing while still reading as true, so
 * this holds every named path to the tree. Whether the named test actually
 * exercises the mitigation is a review question; this makes sure there is
 * something there to review.
 */

const ROOT = path.resolve(__dirname, "../..");
const md = readFileSync(path.join(ROOT, "SECURITY.md"), "utf8");
const threats = parseThreatModel(md);

/** The number of threats the section shipped with. It may grow, not shrink. */
const SHIPPED_WITH = 22;

describe("SECURITY.md threat model", () => {
  it("has the section, ending at the next top-level heading", () => {
    const section = threatModelSection(md);
    expect(section, "no ## Threat model heading").not.toBeNull();
    expect(section).toContain("### Threats");
    expect(section).not.toMatch(/^## /m);
  });

  it(`lists at least the ${SHIPPED_WITH} threats it shipped with, each id once`, () => {
    expect(threats.length).toBeGreaterThanOrEqual(SHIPPED_WITH);
    const ids = threats.map((t) => t.id);
    expect(new Set(ids).size, ids.join(", ")).toBe(ids.length);
  });

  it("names code and a test for every threat, and every named file exists", () => {
    const problems = threats.flatMap((t) => threatProblems(ROOT, t));
    expect(problems).toEqual([]);
  });

  it("T21 covers the report download name, the header it injects into", () => {
    const t21 = threats.find((t) => t.id === "T21");
    expect(t21?.mitigation).toContain(
      "app/api/v4/history/[id]/report/route.ts",
    );
    expect(t21?.tests).toContain(
      "tests/app/api/v4/history/[id]/report/route.test.ts",
    );
  });

  it("says in words what is open, when something is", () => {
    for (const t of threats) {
      if (t.open !== null) expect(t.open.length, t.id).toBeGreaterThan(20);
    }
  });
});

describe("the guard itself", () => {
  const fixture = (tests: string) =>
    [
      "# Security Policy",
      "## Threat model",
      "### Threats",
      "#### T7. A fixture threat",
      "Who: nobody.",
      "Mitigation: `lib/auth/safe-redirect.ts` (`safeRedirect`).",
      `Tests: ${tests}`,
      "",
      "## Hall of Fame",
      "#### T8. Outside the section",
      "Mitigation: `lib/nope.ts`",
      "Tests: `tests/nope.test.ts`",
    ].join("\n");

  it("reports a Tests: line that names a missing file, by threat and path", () => {
    const [t, ...rest] = parseThreatModel(
      fixture(
        "`tests/lib/auth/safe-redirect.test.ts`,\n`tests/does/not/exist.test.ts`.",
      ),
    );
    expect(rest).toEqual([]);
    expect(t.tests).toEqual([
      "tests/lib/auth/safe-redirect.test.ts",
      "tests/does/not/exist.test.ts",
    ]);
    expect(threatProblems(ROOT, t)).toEqual([
      "T7 names tests/does/not/exist.test.ts, which does not exist",
    ]);
  });

  it("reports a Tests: line with no test file, and one outside tests/", () => {
    const [t] = parseThreatModel(fixture("`lib/auth/safe-redirect.ts`."));
    expect(threatProblems(ROOT, t)).toEqual([
      "T7 names no test file on its Tests: line",
      "T7 names lib/auth/safe-redirect.ts on its Tests: line, outside tests/",
    ]);
  });

  it("reads a route path with [id] in it literally", () => {
    const [t] = parseThreatModel(
      fixture("`tests/app/api/v4/history/[id]/route.test.ts`."),
    );
    expect(threatProblems(ROOT, t)).toEqual([]);
  });

  it("finds nothing when the section is missing", () => {
    expect(parseThreatModel("# Security Policy\n## Hall of Fame\n")).toEqual(
      [],
    );
  });
});
