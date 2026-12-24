import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONFIG_PRIVACY_UPDATED_AT,
  CONFIG_TERMS_UPDATED_AT,
} from "@/lib/config/config-values";

/**
 * The privacy page has its own "last updated" date. The terms date is the one
 * that decides who must re-accept, and a stale acceptance date makes the API
 * answer 403 TERMS_ACCEPTANCE_REQUIRED, which signs out installed browser
 * extensions. A privacy-only edit must therefore never move it.
 */
const ROOT = path.resolve(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

describe("privacy page last-updated date", () => {
  const privacy = read("app/legal/privacy/page.tsx");

  it("shows CONFIG_PRIVACY_UPDATED_AT", () => {
    expect(CONFIG_PRIVACY_UPDATED_AT).toBe("2026-12-23");
    expect(privacy).toMatch(/lastUpdated=\{CONFIG_PRIVACY_UPDATED_AT\}/);
  });

  it("does not read the terms date", () => {
    expect(privacy).not.toContain("TERMS_UPDATED_AT");
  });

  it("leaves the terms date untouched", () => {
    expect(CONFIG_TERMS_UPDATED_AT).toBe("2026-08-14");
  });

  it("keeps terms acceptance reading the terms date", () => {
    expect(read("lib/api/api-keys.ts")).toContain(
      'getSettings(["TERMS_UPDATED_AT"] as const)',
    );
    const registry = read("lib/config/registry.ts");
    expect(registry).toMatch(
      /TERMS_UPDATED_AT: \{[^}]*default: CONFIG_TERMS_UPDATED_AT/,
    );
    expect(registry).not.toContain("CONFIG_PRIVACY_UPDATED_AT");
  });
});

describe("terms and acceptable-use last-updated date", () => {
  it("shows the later of the re-accept date and the revision date", () => {
    for (const page of [
      "app/legal/terms/page.tsx",
      "app/legal/acceptable-use/page.tsx",
    ]) {
      const src = read(page);
      expect(src).toMatch(
        /lastUpdated=\{termsShownDate\(termsUpdatedAt, termsRevisedAt\)\}/,
      );
      expect(src).toContain('"TERMS_REVISED_AT"');
    }
  });

  it("defaults the revision date in the registry", () => {
    expect(read("lib/config/registry.ts")).toMatch(
      /TERMS_REVISED_AT: \{[^}]*default: CONFIG_TERMS_REVISED_AT/,
    );
  });
});

describe("privacy policy ModMail section", () => {
  const text = read("app/legal/privacy/page.tsx").replace(/\s+/g, " ");

  it("is listed in the contents and numbered in order", () => {
    expect(text).toContain(
      'id: "modmail", label: "12. Support Messages (ModMail)"',
    );
    expect(text).toContain('title="14. Changes to This Policy"');
    expect(text).toContain('title="15. Contact"');
    expect(text).toContain('id="after-deletion"');
  });

  it("states what is kept and what is not", () => {
    for (const phrase of [
      "Staff notes are not saved",
      "closed-ticket transcripts are kept until you ask for them to be deleted",
      "They do not expire automatically",
      "modmail.vulnradar.dev",
      "any blacklist entry remain",
      "direct messages with the bot remain in your Discord history",
    ]) {
      expect(text).toContain(phrase);
    }
  });

  it("uses no em dash", () => {
    expect(text).not.toContain("—");
  });
});
