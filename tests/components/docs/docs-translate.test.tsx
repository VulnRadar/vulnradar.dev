import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { ReactElement, ReactNode } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { DocsBody } from "@/components/docs/docs-body";
import {
  fitsEnglish,
  translateDocsTree,
} from "@/components/docs/docs-translate";
import { InlineCode } from "@/components/docs/docs-inline-code";
import { DocsSubSection } from "@/components/docs/docs-section";
import { DocsStep, DocsSteps } from "@/components/docs/docs-steps";
import * as nav from "@/components/docs/docs-nav";
import {
  buildDocsSearchRecords,
  searchDocs,
  translateRecords,
} from "@/components/docs/docs-search-records";
import { TRANSLATIONS } from "@/lib/docs/translations/catalog";
import { FRAME, loadDocsWords } from "@/lib/docs/translations/load";
import {
  isDocsProse,
  lookupDocsText,
  translateDocsText,
} from "@/lib/docs/translations/lookup";
import { UI_PATHS } from "@/lib/docs/ui-paths";
import { DEFAULT_LOCALE, LOCALES } from "@/lib/i18n/config";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import {
  frameMessages,
  renderCatalog,
} from "../../../scripts/docs/extract-translations.mjs";
import { setIntlLocale } from "../../_helpers/intl-hooks";

vi.hoisted(() => {
  // One page's figures sit beside code that wants an address.
  process.env.DATABASE_URL = "postgres://127.0.0.1:1/none";
});
vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);
vi.mock("next/navigation", () => ({
  usePathname: () => "/docs/quickstart",
  useRouter: () => ({ push: () => {} }),
}));

const ROOT = path.resolve(__dirname, "../../..");
const LANGUAGES = LOCALES.filter((locale) => locale !== DEFAULT_LOCALE);

const sources = (dir: string) =>
  readdirSync(path.join(ROOT, dir), { recursive: true, encoding: "utf8" })
    .map((file) => `${dir}/${file.replaceAll("\\", "/")}`)
    .filter((file) => file.endsWith(".tsx"));
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
const load = (file: string) =>
  import(/* @vite-ignore */ path.join(ROOT, file)) as Promise<
    Record<string, unknown>
  >;

// Next's server marks what comes out of a "use client" file; here nobody does,
// and without the mark the walk would call it. The mark does not stop the
// renderer.
beforeAll(async () => {
  const files = ["components/docs", "app/docs", "components/shared"]
    .flatMap(sources)
    .filter((file) => /^"use client"/m.test(read(file)));
  const modules = await Promise.all(files.map(load));
  modules.push({ Link: (await import("next/link")).default });
  for (const component of modules.flatMap((module) => Object.values(module))) {
    if (typeof component !== "function" || "$$typeof" in component) continue;
    Object.defineProperty(component, "$$typeof", {
      value: Symbol.for("react.client.reference"),
    });
  }
}, 120_000);

beforeEach(() => setIntlLocale("en"));

/** A `<span>` with nothing on it is left out of a page put together again. */
const withoutBareSpans = (markup: string) => markup.replace(/<\/?span>/g, "");
const html = (node: ReactNode) => renderToStaticMarkup(<>{node}</>);
const translated = (node: ReactNode, words: Record<string, string>) =>
  html(translateDocsTree(node, (text) => lookupDocsText(words, text)));

/** A page waits for its words, which only the streaming renderer allows. */
async function streamed(node: ReactNode): Promise<string> {
  const stream = await renderToReadableStream(<>{node}</>);
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!-- -->/g, "");
}

describe("a sentence", () => {
  it("is one message, and its elements come back where the translation has them", () => {
    const seen: string[] = [];
    const tree = (
      <p>
        Open <a href="/alerts">the Alerts page</a> and set{" "}
        <InlineCode>retries</InlineCode> first.
      </p>
    );
    translateDocsTree(tree, (text) => void seen.push(text));
    expect(seen).toEqual(["Open <1>the Alerts page</1> and set <2/> first."]);

    expect(
      translated(tree, {
        [seen[0]]: "Setze zuerst <2/> und öffne <1>die Seite Warnungen</1>.",
      }),
    ).toBe(
      html(
        <p>
          Setze zuerst <InlineCode>retries</InlineCode> und öffne{" "}
          <a href="/alerts">die Seite Warnungen</a>.
        </p>,
      ),
    );
  });

  it("never reads code", () => {
    const seen: string[] = [];
    translateDocsTree(
      <div>
        <pre>npm run start here</pre>
        <InlineCode>Scanning the host</InlineCode>
        <code>one two three</code>
      </div>,
      (text) => void seen.push(text),
    );
    expect(seen).toEqual([]);
  });

  it("keeps its translation when a number in it moves", () => {
    const Count = ({ n }: { n: number }) => (
      <p>
        VulnRadar runs {n} checks in <b>{n * 2} seconds</b>.
      </p>
    );
    const words = {
      "VulnRadar runs 5 checks in <1>10 seconds</1>.":
        "In <1>10 Sekunden</1> führt VulnRadar 5 Prüfungen aus.",
    };
    expect(translated(<Count n={5} />, words)).toBe(
      "<p>In <b>10 Sekunden</b> führt VulnRadar 5 Prüfungen aus.</p>",
    );
    expect(translated(<Count n={750} />, words)).toBe(
      "<p>In <b>1500 Sekunden</b> führt VulnRadar 750 Prüfungen aus.</p>",
    );
  });

  it("is English when the new number has no certain place", () => {
    // 5 was both numbers, so which one became 9 is a guess.
    const words = { "5 of 5 scans": "5 von 5 Scans", "One of 3": "Eins" };
    expect(lookupDocsText(words, "5 of 9 scans")).toBeUndefined();
    expect(lookupDocsText(words, "9 of 9 scans")).toBe("9 von 9 Scans");
    expect(lookupDocsText(words, "One of 4")).toBeUndefined();
  });

  it("is English when nobody translated it, around parts somebody did", () => {
    expect(
      translated(
        <div>
          Not translated:
          <ul>
            <li>First thing</li>
            <li>Second thing</li>
          </ul>
        </div>,
        { "First thing": "Erstens" },
      ),
    ).toBe(
      "<div>Not translated:<ul><li>Erstens</li><li>Second thing</li></ul></div>",
    );
  });

  it("is English when the translation's tags are not the ones of the sentence", () => {
    const english = "Read <1>the guide</1> now";
    expect(fitsEnglish(english, "Lies <1>die Anleitung</1> jetzt")).toBe(true);
    for (const wrong of [
      "Lies die Anleitung jetzt",
      "Lies </1>die Anleitung<1> jetzt",
      "Lies <1>die</1> <2>Anleitung</2> jetzt",
    ]) {
      expect(fitsEnglish(english, wrong)).toBe(false);
    }
    expect(
      translated(
        <p>
          Read <a href="/docs">the guide</a> now
        </p>,
        { [english]: "Lies die Anleitung jetzt" },
      ),
    ).toBe('<p>Read <a href="/docs">the guide</a> now</p>');
  });

  it("is text whatever it contains", () => {
    expect(
      translated(<p>Plain words</p>, {
        "Plain words": '<img src=x onerror="alert(1)"> <a href="//x">hi</a>',
      }),
    ).toBe(
      "<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &lt;a href=&quot;//x&quot;&gt;hi&lt;/a&gt;</p>",
    );
  });
});

describe("components", () => {
  it("reads one written in the page, and keeps the keys of a list", () => {
    const Item = ({ name }: { name: string }) => <li>Scan of {name}</li>;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      translated(
        <ul>
          {["one", "two"].map((name) => (
            <Item key={name} name={name} />
          ))}
        </ul>,
        { "Scan of one": "Scan von eins", "Scan of two": "Scan von zwei" },
      ),
    ).toBe("<ul><li>Scan von eins</li><li>Scan von zwei</li></ul>");
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("translates a client component's props without calling it", () => {
    const Client = Object.assign(
      () => {
        throw new Error("a server cannot call a client component");
      },
      { $$typeof: Symbol.for("react.client.reference") },
    ) as unknown as (props: Record<string, unknown>) => ReactElement;
    const result = translateDocsTree(
      <Client
        title="Risk score"
        href="/docs/results"
        rows={[{ key: "severity", cells: ["Risk score", "severity"] }]}
      />,
      (text) => (text === "Risk score" ? "Risikowert" : undefined),
    ) as ReactElement;
    expect(result.type).toBe(Client);
    expect(result.props).toEqual({
      title: "Risikowert",
      href: "/docs/results",
      rows: [{ key: "severity", cells: ["Risikowert", "severity"] }],
    });
  });

  it("keeps the anchors made from an English title", () => {
    const page = (
      <DocsSubSection title="Create a key">
        <DocsSteps>
          <DocsStep title="Open the scanner">Go there.</DocsStep>
        </DocsSteps>
      </DocsSubSection>
    );
    const ids = (markup: string) =>
      [...markup.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
    const german = translated(page, {
      "Create a key": "Einen Schlüssel erstellen",
      "Open the scanner": "Den Scanner öffnen",
    });
    expect(german).toContain("Einen Schlüssel erstellen");
    expect(german).toContain("Den Scanner öffnen");
    expect(ids(html(page))).toContain("create-a-key");
    expect(ids(german)).toEqual(ids(html(page)));
  });
});

const PAGES = sources("app/docs").filter((file) =>
  read(file).includes("<DocsBody"),
);

/** What a page puts in its DocsBody. */
async function bodyOf(file: string): Promise<ReactElement<DocsBodyProps>> {
  const Page = (await load(file)).default as () => ReactElement;
  const output = Page() as ReactElement<{ children: ReactElement[] }>;
  return [output, output.props.children]
    .flat()
    .find((node) => node.type === DocsBody) as ReactElement<DocsBodyProps>;
}
type DocsBodyProps = Parameters<typeof DocsBody>[0];

describe("every docs page", () => {
  it.each(PAGES)("%s is left as it was written", async (file) => {
    const body = await bodyOf(file);
    const { page, children } = body.props;
    const className = body.props.className ?? "space-y-12 sm:space-y-16";
    const asWritten = html(<div className={className}>{children}</div>);
    // English: nothing is done to it.
    expect(html(body)).toBe(asWritten);
    // Taken apart and put together again with no translation: still nothing.
    const rebuilt = html(
      <div className={className}>
        {translateDocsTree(children, () => undefined)}
      </div>,
    );
    expect(withoutBareSpans(rebuilt)).toBe(withoutBareSpans(asWritten));
    expect(page).toMatch(/^[a-z0-9-]+$/);
  });

  it("has a name of its own", async () => {
    const names = await Promise.all(
      PAGES.map(async (file) => (await bodyOf(file)).props.page),
    );
    expect(new Set(names).size).toBe(PAGES.length);
    expect(PAGES.length).toBeGreaterThan(30);
  });
});

describe.each(LANGUAGES)("%s", (locale) => {
  it("has every word of the frame", async () => {
    const words = await loadDocsWords(locale, FRAME);
    const frame = frameMessages(nav, UI_PATHS);
    expect(frame.filter((text) => !Object.hasOwn(words, text))).toEqual([]);
  });

  it.each(["quickstart", "scheduled-scans"])("has all of %s", async (page) => {
    const words = await loadDocsWords(locale, page);
    const body = await bodyOf(`app/docs/${page}/page.tsx`);
    const missing: string[] = [];
    translateDocsTree(body.props.children, (text) => {
      const translation = lookupDocsText(words, text);
      if (translation === undefined && isDocsProse(text)) missing.push(text);
      return translation;
    });
    expect(missing).toEqual([]);

    setIntlLocale(locale);
    const shown = await streamed(body);
    const ids = (markup: string) => markup.match(/ id="[^"]+"/g);
    setIntlLocale("en");
    const english = await streamed(body);
    expect(shown).not.toBe(english);
    expect(ids(shown)).toEqual(ids(english));
    expect(shown.match(/href="[^"]*"/g)?.sort()).toEqual(
      english.match(/href="[^"]*"/g)?.sort(),
    );
  });

  it("has translations that fit their English", async () => {
    for (const [file, load] of Object.entries(TRANSLATIONS)) {
      if (!file.startsWith(`${locale}/`) || !load) continue;
      for (const [english, text] of Object.entries((await load()).default)) {
        expect(fitsEnglish(english, text), `${file}: ${english}`).toBe(true);
        expect(text.match(/\{\w+\}/g)?.sort(), `${file}: ${english}`).toEqual(
          english.match(/\{\w+\}/g)?.sort(),
        );
        // "7. Data Retention": people quote a legal clause by its number.
        const clause = /^\d+\. (?=\S)/;
        expect(clause.exec(text)?.[0], `${file}: ${english}`).toBe(
          clause.exec(english)?.[0],
        );
        expect(text.trim(), `${file}: ${english}`).toBe(text);
        expect(text, `${file}: ${english}`).toMatch(/^[^\u2014]+$/);
      }
    }
  });

  it("names the app's menus the way the app does", async () => {
    const words = await loadDocsWords(locale, FRAME);
    const plain = (text: string) => text.replaceAll("\u2019", "'");
    const { nav: menu, profile, profileDeveloper } = CATALOG[locale];
    const sections = Object.entries(profile.sections) as [
      string,
      { label: string },
    ][];
    const english = CATALOG.en.profile.sections as Record<
      string,
      { label: string }
    >;
    const app = new Map<string, string>([
      ...Object.entries(CATALOG.en.nav).map(
        ([key, text]) =>
          [text as string, menu[key as keyof typeof menu] as string] as const,
      ),
      ...sections.map(([id, { label }]) => [english[id].label, label] as const),
      [CATALOG.en.profileDeveloper.keys.heading, profileDeveloper.keys.heading],
      [
        CATALOG.en.common.paletteEntryAttackSurface,
        CATALOG[locale].common.paletteEntryAttackSurface,
      ],
    ]);
    for (const [key, { segments }] of Object.entries(UI_PATHS)) {
      // The admin panel's own tabs are still English in the app.
      if (key === "admin.settings") continue;
      for (const segment of segments) {
        // A brand is not in the catalog, and reads the same everywhere.
        expect(plain(words[segment]), segment).toBe(
          plain(app.get(segment) ?? segment),
        );
      }
    }
  });

  it("finds a page by its own name for it and by the English one", async () => {
    const words = await loadDocsWords(locale, FRAME);
    const records = translateRecords(
      buildDocsSearchRecords(),
      (text) => lookupDocsText(words, text) ?? text,
    );
    for (const query of [words["Scheduled Scans"], "Scheduled Scans"]) {
      expect(searchDocs(records, query)[0]).toMatchObject({
        href: "/docs/scheduled-scans",
        page: words["Scheduled Scans"],
      });
    }
  });
});

it("groups the digits of a number the way the language does", () => {
  const words = { "Up to 1,000 tokens": "Bis zu 1,000 Tokens" };
  expect(translateDocsText(words, "de", "Up to 20,000 tokens")).toBe(
    "Bis zu 20.000 Tokens",
  );
  expect(translateDocsText(words, "de", "1,115+")).toBe("1.115+");
  expect(translateDocsText(words, "de", "Not in 20,000 years")).toBeUndefined();
});

it("tells code from words", () => {
  for (const code of ["scan_id", "GET /scan", "DISABLE_CSP", "42", "--json"]) {
    expect(isDocsProse(code), code).toBe(false);
  }
  for (const text of ["Name", "Run it", "GET /scan starts one", "Status"]) {
    expect(isDocsProse(text), text).toBe(true);
  }
});

it("has a current list of its files", () => {
  expect(
    read("lib/docs/translations/catalog.ts"),
    "run: node scripts/docs/extract-translations.mjs",
  ).toBe(renderCatalog());
});
