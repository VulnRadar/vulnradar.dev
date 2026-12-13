import { describe, it, expect } from "vitest";
import type { IncomingMessage } from "node:http";
import {
  LOCALE_COOKIE as SCRIPT_COOKIE,
  SITE_LOCALES,
} from "../../../../scripts/ci/site-checks/check-site.mjs";
import { DEFAULT_LOCALE, LOCALE_COOKIE, LOCALES } from "@/lib/i18n/config";
import {
  good,
  has,
  organization,
  page,
  run,
  type PageOptions,
} from "./fixtures/site";

/**
 * The head in every shipped language: one URL publishes one set of metadata,
 * because a crawler only ever reads the English one.
 */

describe("the languages the script checks", () => {
  it("are the ones lib/i18n/config.ts ships, so a seventh cannot go unchecked", () => {
    expect([...SITE_LOCALES]).toEqual([...LOCALES]);
    expect(SCRIPT_COOKIE).toBe(LOCALE_COOKIE);
    expect(SITE_LOCALES[0]).toBe(DEFAULT_LOCALE);
  });
});

/** The language a request asks for, as the app reads it: the cookie, then Accept-Language, then English. */
function asked(req: IncomingMessage): string {
  const cookie = /vr_locale=([\w-]+)/.exec(
    String(req.headers.cookie ?? ""),
  )?.[1];
  if (cookie) return cookie;
  const header = String(req.headers["accept-language"] ?? "");
  const first = header.split(",")[0].trim();
  return first && first !== "*" ? first : "en";
}

/** A page that renders `variant(locale)` on top of the English page. */
function localized(
  path: string,
  variant: (locale: string) => PageOptions,
  headers: (locale: string) => { vary?: string } = () => ({}),
) {
  return (req: IncomingMessage) => {
    const locale = asked(req);
    return {
      headers: headers(locale),
      body: page(path, locale === "en" ? {} : variant(locale)),
    };
  };
}

const BOTH = "Cookie, Accept-Language";

const siteWith = (route: ReturnType<typeof localized>) => ({
  ...good(),
  "/x": route,
});

describe("locale-head", () => {
  it("is clean when the head is the same in every language, even if the page language follows with a Vary", async () => {
    const { result } = await run(
      siteWith(
        localized(
          "/x",
          (l) => ({ lang: l }),
          (l) => (l === "en" ? {} : { vary: BOTH }),
        ),
      ),
    );
    expect(result.findings.filter((f) => f.page === "/x")).toEqual([]);
  });

  it.each<[string, (l: string) => PageOptions]>([
    ["title", (l) => ({ title: `Titulo ${l}` })],
    [
      "description",
      () => ({
        description:
          "Una descripcion que es lo bastante larga para un resultado de busqueda.",
      }),
    ],
    ["canonical", (l) => ({ canonical: `https://site.example.test/${l}/x` })],
    ["robots", () => ({ robots: "noindex" })],
    [
      "hreflang set",
      (l) => ({ hreflang: [{ code: l, href: "https://site.example.test/x" }] }),
    ],
    ["og tag", () => ({ tags: { "og:image:alt": "otro" } })],
    ["twitter tag", () => ({ tags: { "twitter:image:alt": "otro" } })],
    [
      "JSON-LD",
      () => ({
        blocks: (d: unknown[]) => [
          { ...organization(), name: "VulnRadar es" },
          ...d.slice(1),
        ],
      }),
    ],
  ])("reports a %s that follows the language", async (_name, variant) => {
    const { result } = await run(siteWith(localized("/x", variant)));
    expect(has(result.findings, "/x", "locale-head")).toBe(true);
  });

  it("reports a title that follows the cookie but not Accept-Language", async () => {
    const route = (req: IncomingMessage) => ({
      body: page(
        "/x",
        /vr_locale=es/.test(String(req.headers.cookie ?? ""))
          ? { title: "Titulo" }
          : {},
      ),
    });
    const { result } = await run({ ...good(), "/x": route });
    expect(has(result.findings, "/x", "locale-head")).toBe(true);
  });

  it("is asked with the cookie for each language and with Accept-Language for three", async () => {
    const { site } = await run(good());
    const cookies = new Set(
      site.hits
        .filter((h) => h.url === "/good")
        .map((h) => h.cookie)
        .filter(Boolean),
    );
    expect([...cookies].sort()).toEqual(
      ["es", "fr", "de", "pt-BR", "ja"].map((l) => `vr_locale=${l}`).sort(),
    );
    const langs = new Set(
      site.hits
        .filter((h) => h.url === "/good" && h.cookie === "")
        .map((h) => h.lang),
    );
    for (const l of ["es", "pt-BR", "ja"]) expect(langs.has(l)).toBe(true);
  });

  it("asks of the pages outside /checks/ and of one category page and one check page", async () => {
    const pages = {
      ...good(),
      "/checks": page("/checks"),
      "/checks/category/a": page("/checks/category/a"),
      "/checks/category/b": page("/checks/category/b"),
      "/checks/one": page("/checks/one"),
      "/checks/two": page("/checks/two"),
    };
    const { site } = await run(pages);
    const asks = (url: string) =>
      site.hits.filter(
        (h) => h.url === url && h.cookie.startsWith("vr_locale="),
      ).length;
    expect(asks("/checks")).toBeGreaterThan(0);
    expect(asks("/checks/category/a")).toBeGreaterThan(0);
    expect(asks("/checks/one")).toBeGreaterThan(0);
    expect(asks("/checks/category/b")).toBe(0);
    expect(asks("/checks/two")).toBe(0);
  });
});

describe("html-lang", () => {
  it("reports a page that does not render lang=en for a request with neither", async () => {
    const { result } = await run({
      ...good(),
      "/x": page("/x", { lang: "es" }),
    });
    expect(has(result.findings, "/x", "html-lang")).toBe(true);
  });

  it("reports a page with no lang at all", async () => {
    const { result } = await run({
      ...good(),
      "/x": page("/x", { lang: null }),
    });
    expect(has(result.findings, "/x", "html-lang")).toBe(true);
  });
});

describe("vary-locale", () => {
  it("reports a lang that follows the cookie with no Vary", async () => {
    const { result } = await run(
      siteWith(localized("/x", (l) => ({ lang: l }))),
    );
    expect(has(result.findings, "/x", "vary-locale")).toBe(true);
    expect(has(result.findings, "/x", "locale-head")).toBe(false);
  });

  it("reports a Vary that names only one of the two", async () => {
    const { result } = await run(
      siteWith(
        localized(
          "/x",
          (l) => ({ lang: l }),
          (l) => (l === "en" ? {} : { vary: "Cookie" }),
        ),
      ),
    );
    expect(has(result.findings, "/x", "vary-locale")).toBe(true);
  });

  it("accepts Vary: *", async () => {
    const { result } = await run(
      siteWith(
        localized(
          "/x",
          (l) => ({ lang: l }),
          (l) => (l === "en" ? {} : { vary: "*" }),
        ),
      ),
    );
    expect(has(result.findings, "/x", "vary-locale")).toBe(false);
  });
});
