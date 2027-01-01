import { describe, expect, it } from "vitest";
import { LOCALES } from "@/lib/i18n/config";
import { getMessages } from "@/lib/i18n/messages";
import { ROUTES } from "@/lib/config/client-constants";
import { PUBLIC_PATHS } from "@/lib/config/public-paths";
import { GRADE_RULES } from "@/lib/scanner/grade-rules";
import { checkPageHref } from "@/lib/seo/check-page-href";

describe("the grade rules page", () => {
  it("opens for a signed-out visitor", () => {
    expect(PUBLIC_PATHS).toContain(ROUTES.BASELINE);
  });

  it("has every rule's title and text in every language", async () => {
    for (const locale of LOCALES) {
      const { result } = (await getMessages(locale)) as unknown as {
        result: Record<string, string>;
      };
      const texts =
        locale === "en"
          ? null
          : (await import(`@/lib/docs/translations/${locale}/results.json`))
              .default;
      for (const rule of GRADE_RULES) {
        expect(result[`gradeRule${rule.id}`], rule.id).toBeTruthy();
        if (locale === "en")
          expect(result[`gradeRule${rule.id}`]).toBe(rule.title);
        if (texts)
          expect(texts[rule.text], `${locale} ${rule.id}`).toBeTruthy();
      }
    }
  });

  it("links every check a rule names to a fix guide", () => {
    const missing = GRADE_RULES.flatMap((rule) =>
      rule.checks.filter((id) => !checkPageHref(id)),
    );
    expect(missing).toEqual([]);
  });
});
