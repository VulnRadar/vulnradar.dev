import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(p, "utf8");

/**
 * /api/version answers signed-in staff in full and everyone else with
 * status "unknown". Three texts still described the old open answer.
 */
describe("what anonymous callers get from /api/version", () => {
  it("/docs/self-hosting/upgrades does not call the check unauthenticated", () => {
    const source = read("app/docs/self-hosting/upgrades/page.tsx");
    const card = source.slice(source.indexOf('id="version"'));
    expect(card.slice(0, card.indexOf("The status values"))).not.toMatch(
      /Unauthenticated/,
    );
    expect(card).toMatch(/Signed-in staff get this answer/);
  });

  it("the /docs footer link does not send visitors to a staff-only answer", () => {
    const source = read("app/docs/page.tsx");
    expect(source).not.toContain("/api/version");
    expect(source).toContain("href={RELEASES_URL}");
  });

  it("Vera is not told the version check needs no auth", () => {
    // The prompt used to list the endpoint with a note. It carries no endpoint
    // list now: the API reference is searched, and says who gets what.
    expect(read("lib/ai/system-prompt.ts")).not.toContain("/api/version");
  });

  it("the changelog does not claim the release number is hidden", () => {
    const source = read("lib/changelog/data.ts");
    const entry = source.slice(
      source.indexOf(`label: "Server Version No Longer Public"`),
    );
    expect(entry.slice(0, 900)).toMatch(/page footers and the health probe/);
  });
});

describe("what the data export holds of payments", () => {
  it("/docs/account-security names both keys the export has", () => {
    const docs = read("app/docs/account-security/page.tsx");
    const route = read("app/api/internal/data-request/route.ts");
    for (const key of ["billingHistory", "billingLedger"]) {
      expect(route, `export has ${key}`).toContain(`${key}:`);
      expect(docs, `docs name ${key}`).toContain(key);
    }
  });
});
