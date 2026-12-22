import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Permission to scan a target is the user's responsibility, and so is the
 * liability for scanning one they were not allowed to. Both the Terms and the
 * Acceptable Use Policy say so, and the extension and the CLI link to the AUP
 * section by its id, so the id is part of the contract too.
 */
const ROOT = path.resolve(__dirname, "..", "..", "..");
const read = (rel: string) =>
  readFileSync(path.join(ROOT, rel), "utf8").replace(/\s+/g, " ");

const SURFACES = "the website, the API, the browser extension or the CLI";

describe("scanning responsibility statement", () => {
  const terms = read("app/legal/terms/page.tsx");
  const aup = read("app/legal/acceptable-use/page.tsx");

  it("is in the Terms, with the liability and the indemnity", () => {
    expect(terms).toContain(
      "Permission to scan is your responsibility, not ours.",
    );
    expect(terms).toContain("permission from the owner or operator");
    expect(terms).toContain(SURFACES);
    expect(terms).toContain("you bear the liability for it, not {APP_NAME}");
    expect(terms).toContain(
      'href="/legal/acceptable-use#scanning-responsibility"',
    );
    expect(terms).toMatch(
      /id="indemnification"[\s\S]*government or law enforcement body/,
    );
  });

  it("is the AUP's first section, under a stable id", () => {
    expect(aup).toContain(
      '{ id: "scanning-responsibility", label: "1. Your Responsibility for What You Scan", }',
    );
    expect(aup).toContain('id="scanning-responsibility"');
    expect(aup).toContain(
      "You are solely responsible for having permission to scan every target you submit.",
    );
    expect(aup).toContain(SURFACES);
    expect(aup).toContain("you bear the liability for it, not {APP_NAME}");
    expect(aup).toContain('href="/legal/terms#indemnification"');
  });

  it("uses no em dash", () => {
    expect(terms).not.toContain("—");
    expect(aup).not.toContain("—");
  });
});
