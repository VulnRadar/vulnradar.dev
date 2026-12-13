import { describe, expect, it } from "vitest";
import { validateTable } from "@/lib/scanner/inventory/engine";
import {
  DATA_TABLES,
  checkFixture,
  listFixtures,
  loadFixture,
} from "../_fixture-harness";
import { regexesOf } from "./_headers";

/**
 * The six data tables as the engine will read them, one list. compileTable
 * keeps only the first entry for a name, so a product defined in two tables
 * lost whichever came second (the Next.js to React implication, once), and the
 * answer depended on the order the tables were joined in.
 */
const MERGED = DATA_TABLES.flat();

describe("the fingerprint tables merged", () => {
  it("define each product once", () => {
    expect(validateTable(MERGED)).toEqual([]);
  });

  it("hand the linear gate every pattern, cookie and attribute names included", () => {
    const sources = new Set(regexesOf(MERGED).map((re) => re.source));
    expect(sources).toContain("^ARRAffinity(?:SameSite)?$");
    expect(sources).toContain("^_ng(?:host|content)-");
  });

  for (const slug of listFixtures()) {
    it(`pass the ${slug} fixture`, () => {
      expect(checkFixture(loadFixture(slug), MERGED)).toEqual([]);
    });
  }
});
