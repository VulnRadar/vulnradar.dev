import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * What a failed or finished language save says, and in which language.
 *
 * A failed save printed the API's own message, which is English whatever the
 * page is, so a reader who had just switched to Japanese was told in English
 * that it had not worked. The hook now returns a code and each caller
 * translates it from the `language` namespace; a save that worked is announced
 * once, after the refreshed route is in, so the words are in the new language.
 *
 * Source-text assertions, like the rest of tests/components: tsconfig keeps
 * `jsx: preserve`, so a .tsx component cannot be imported into a test. The
 * rendered half (a German error in the profile) is in
 * tests/components/profile/tabs/profile-general-tab-language.test.tsx.
 */

const ROOT = path.resolve(__dirname, "../../..");

function code(rel: string): string {
  return fs
    .readFileSync(path.join(ROOT, rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

describe("a failed or finished language save", () => {
  const hook = code("components/shared/use-set-language.ts");
  const menu = code("components/shared/language-menu-impl.tsx");
  const select = code("components/shared/language-select.tsx");

  it("is reported as a code the caller translates, never the API's English", () => {
    expect(hook).toContain('export type SetLanguageError = "saveFailed"');
    expect(hook).toContain('setError("saveFailed")');
    expect(hook).not.toMatch(/body\??\.error/);
    expect(hook).not.toContain("could not be saved");
    expect(menu).toContain("description: t(error)");
    expect(menu).toContain('title: t("saveFailedTitle")');
    expect(select).toContain("{t(error)}");
  });

  it("toasts the success in the language that was just chosen", () => {
    // After the refreshed route is in, so the translator is the new one.
    expect(hook).toContain(
      'toast({ variant: "success", title: t("changed") })',
    );
    expect(hook).toMatch(/if \(!announce\.current \|\| saving \|\| pending\)/);
  });

  it("has an error string in every language", async () => {
    const { CATALOG } = await import("@/lib/i18n/messages/catalog");
    for (const locale of Object.keys(CATALOG) as (keyof typeof CATALOG)[]) {
      const language = CATALOG[locale].language as Record<string, string>;
      expect(language.saveFailed, locale).toBeTruthy();
      expect(language.saveFailedTitle, locale).toBeTruthy();
      expect(language.changed, locale).toBeTruthy();
    }
  });
});
