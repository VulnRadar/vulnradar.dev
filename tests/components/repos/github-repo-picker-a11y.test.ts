import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * The repo picker loads the account's whole repo list behind an unlabelled
 * spinner with nothing announced, so a screen-reader user heard nothing between
 * opening it and the list (or the failure) arriving. Its search box was also a
 * verbatim copy of ListSearchInput, so a change to the shared field skipped it.
 *
 * Source-text assertions: the suite runs under `node` with no DOM.
 */

const ROOT = path.resolve(__dirname, "../../..");
const src = fs.readFileSync(
  path.join(ROOT, "components/repos/github-repo-picker-modal.tsx"),
  "utf8",
);

describe("repo picker accessibility", () => {
  it("uses the shared search field instead of a copy of it", () => {
    expect(src).toContain("<ListSearchInput");
    expect(src).not.toContain("<Input");
  });

  // The list is not the live region: as one, it read every repository out
  // when it arrived and again for each row a cleared search put back.
  it("announces the loaded list as one sentence, not row by row", () => {
    expect(src).not.toContain("aria-live");
    expect(src).toMatch(/aria-busy=\{loading\}/);
    expect(src).toMatch(
      /<p role="status" className="sr-only">[\s\S]{0,400}repositories"\)\} loaded\./,
    );
  });

  it("names the spinner and gives the load failure an alert role", () => {
    expect(src).toMatch(
      /role="status"[\s\S]{0,200}<Loader2[\s\S]{0,120}sr-only">Loading your repositories/,
    );
    expect(src).toMatch(/role="alert"[^>]*>\s*\{loadError\}/);
  });
});
