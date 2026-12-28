import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);
vi.mock("next/navigation", () => ({
  usePathname: () => "/docs",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: ReactNode;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import DocsPage from "@/app/docs/page";
import { DOCS_NAV, DOCS_PAGES } from "@/components/docs/docs-nav";
import nav from "@/lib/i18n/messages/en/nav.json";
import { ROUTES } from "@/lib/config/constants";

const read = (file: string) => readFileSync(file, "utf8");
const source = read("app/docs/page.tsx");
const html = renderToStaticMarkup(<DocsPage />);

const hrefs = [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]);
const docsHrefs = hrefs.filter((href) => href.startsWith("/docs"));

describe("the docs home is a router", () => {
  it("has one h1 and the two visible h2s plus the hidden one", () => {
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    expect(html).toContain("VulnRadar documentation");
    expect(html).toContain(">Documentation</span></p>");
    expect(html).toContain('<h2 class="sr-only">Choose a path</h2>');
    expect(html).toContain("Reference for everyone</h2>");
    expect(html).toContain("Find a page by where you are in the app</h2>");
  });

  it("has the three blocks in order: Use, Build, Run", () => {
    const use = html.indexOf("Use VulnRadar</p>");
    const build = html.indexOf("Build on it</p>");
    const run = html.indexOf("Run your own</p>");
    expect(use).toBeGreaterThan(-1);
    expect(build).toBeGreaterThan(use);
    expect(run).toBeGreaterThan(build);
  });

  it("opens a search, a pill call to action and the demo link", () => {
    expect(html).toContain("Search the docs");
    expect(html).toContain('href="/docs/quickstart"');
    expect(source).toContain('shape="pill"');
    expect(html).toContain(`href="${ROUTES.DEMO}"`);
    expect(html).toContain("or skip the reading:");
  });

  it("says who sees a new account's scans, under the Use panel", () => {
    expect(html).toContain("A new account keeps its scans private");
    expect(html.indexOf("A new account keeps its scans private")).toBeLessThan(
      html.indexOf("Build on it</p>"),
    );
  });

  it("renders no map of the navigation, no stat strip, no curl block", () => {
    expect(source).not.toContain("DOCS_NAV");
    expect(html).not.toContain("curl ");
    expect(html).not.toContain('id="documentation"');
    expect(html).not.toContain("ports swept");
  });

  it("has no dash, en dash or middle dot in what a reader sees", () => {
    const text = html.replace(/<[^>]+>/g, " ");
    expect(text).not.toMatch(/[–—·]/);
  });
});

describe("every link on the home goes somewhere real", () => {
  const pages = new Set(DOCS_PAGES.map((page) => page.href));

  it("finds the links", () => {
    expect(docsHrefs.length).toBeGreaterThan(30);
  });

  it.each([...new Set(docsHrefs)])("%s", (href) => {
    const [route, hash] = href.split("#");
    expect(pages.has(route), `${route} is not in the registry`).toBe(true);
    if (hash) {
      const page = DOCS_PAGES.find((entry) => entry.href === route)!;
      expect(
        page.toc.some((entry) => entry.id === hash),
        `${route} has no #${hash} in its contents`,
      ).toBe(true);
    }
  });

  it("names every page from the registry, not from a typed label", () => {
    for (const href of [
      "/docs/scanning",
      "/docs/triage",
      "/docs/api/quickstart",
      "/docs/self-hosting",
    ]) {
      const label = DOCS_PAGES.find((page) => page.href === href)!.label;
      expect(html).toContain(`>${label}</a>`);
    }
  });

  it("links the app version check to the releases page, not the staff-only endpoint", () => {
    expect(html).not.toContain("/api/version");
    expect(html).toContain("Check for a newer release");
  });
});

describe("the reference shelf is the sidebar's section of the same name", () => {
  const shared = DOCS_NAV.find((section) => section.id === "shared")!;
  const shelf = html.slice(
    html.indexOf('id="shelf-heading"'),
    html.indexOf("<footer"),
  );
  const shelfHrefs = [...shelf.matchAll(/<a [^>]*href="([^"]+)"/g)].map(
    (m) => m[1],
  );

  it("is headed with the title the sidebar uses", () => {
    expect(shared.title).toBe("Reference for everyone");
    expect(shelf).toContain(`>${shared.title}</h2>`);
  });

  it("lists exactly the pages of that section, in its order", () => {
    expect(shelfHrefs).toEqual(shared.items.map((item) => item.href));
  });

  it("does not list a page that belongs to a path", () => {
    expect(shelfHrefs).not.toContain("/docs/results");
  });
});

describe("the way from the home to the API v3 migration guide", () => {
  it("links it from the Build block", () => {
    const build = html.slice(
      html.indexOf("Build on it</p>"),
      html.indexOf("Run your own</p>"),
    );
    expect(build).toContain('href="/docs/api/migrate-v4"');
    expect(build).toContain("moving from API v3");
  });
});

describe("the where-you-are list reads the app nav's own words", () => {
  // The top bar and the account menu both draw from one list since the phone
  // tab bar landed (components/shared/app-nav.ts).
  const appNav = read("components/shared/app-nav.ts");
  const block = appNav.slice(
    appNav.indexOf("export const DESKTOP_NAV"),
    appNav.indexOf("export const MORE_DESTINATIONS"),
  );
  const navKeys = new Set(
    [...block.matchAll(/\blabel: "([a-z]+)"/g)].map((m) => m[1]),
  );
  const where = html.slice(
    html.indexOf('id="where-heading"'),
    html.indexOf("</dl>", html.indexOf('id="where-heading"')),
  );
  const dts = [...where.matchAll(/<dt[^>]*>([^<]+)<\/dt>/g)].map((m) => m[1]);

  it("covers every top-bar destination", () => {
    for (const key of ["scanner", "history", "compare", "repos", "teams"]) {
      expect(navKeys.has(key), key).toBe(true);
      expect(dts).toContain(nav[key as keyof typeof nav]);
    }
  });

  it("uses only terms the app nav draws", () => {
    expect(dts.length).toBeGreaterThan(0);
    for (const dt of dts) {
      const key = Object.keys(nav).find(
        (k) => nav[k as keyof typeof nav] === dt && navKeys.has(k),
      );
      expect(key, dt).toBeDefined();
    }
  });
});

describe("the sections that left the home", () => {
  it("is linked from nowhere by its old anchors", () => {
    const hits: string[] = [];
    for (const file of [
      "components/docs/docs-nav.ts",
      "app/docs/contributing/page.tsx",
      "app/docs/glossary/page.tsx",
      "lib/seo/routes.ts",
    ]) {
      if (/\/docs#(documentation|quick-start|coverage)/.test(read(file))) {
        hits.push(file);
      }
    }
    expect(hits).toEqual([]);
  });

  it("has an empty contents list, so no rail is reserved", () => {
    const home = DOCS_PAGES.find((page) => page.href === "/docs")!;
    expect(home.toc).toEqual([]);
  });
});
