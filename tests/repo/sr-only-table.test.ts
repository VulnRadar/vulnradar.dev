import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT, relativePath, stripComments, tsxFiles } from "./_source-files";

/**
 * sr-only on a <table> hides the table box but not its <caption>, which
 * browsers paint outside that box: the dashboard's "Scan activity from ..."
 * caption sat on top of the scan form once there was activity to describe.
 * The wrapper is what gets hidden instead.
 */
describe("screen-reader tables", () => {
  it("never puts sr-only on the table itself", () => {
    const offenders = ["app", "components"]
      .flatMap((dir) => tsxFiles(path.join(ROOT, dir)))
      .filter((file) =>
        /<table\b[^>]*className=["'{][^>]*\bsr-only\b/.test(
          stripComments(readFileSync(file, "utf8")),
        ),
      )
      .map(relativePath);
    expect(offenders).toEqual([]);
  });
});
