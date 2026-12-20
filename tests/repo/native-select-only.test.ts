import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ROOT, relativePath, sourceFiles } from "./_source-files";

/**
 * Dropdowns are the browser's own <select>, so iOS, Android and desktop each
 * show the picker they do best. The Radix listbox that used to live in
 * components/ui/select.tsx is gone; this keeps it from coming back.
 */
describe("native selects only", () => {
  it("nothing imports the custom select", () => {
    const offenders = ["app", "components"]
      .flatMap((d) => sourceFiles(path.join(ROOT, d)))
      .filter((f) =>
        /from\s+["']@\/components\/ui\/select["']/.test(
          readFileSync(f, "utf8"),
        ),
      )
      .map(relativePath);
    expect(offenders).toEqual([]);
  });
});
