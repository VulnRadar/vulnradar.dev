import { describe, expect, it } from "vitest";
import { pageAlternates } from "@/lib/seo/alternates";
import { PUBLIC_ROUTES } from "@/lib/seo/routes";
import { APP_URL } from "@/lib/config/constants";

describe("pageAlternates", () => {
  it("is exactly en and x-default, both the absolute URL, for every public route", () => {
    for (const route of PUBLIC_ROUTES) {
      const url = `${APP_URL}${route.path}`;
      expect(pageAlternates(route.path), route.path).toEqual({
        en: url,
        "x-default": url,
      });
    }
  });
});
