import { describe, it, expect, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

let pathname = "/docs/results";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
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

import {
  DOCS_NAV,
  DOCS_PAGES,
  docsAudienceGroups,
  docsPageContext,
} from "@/components/docs/docs-nav";
import { DocsBreadcrumb, DocsPager } from "@/components/docs/docs-pager";
import { DocsSidebar } from "@/components/docs/docs-sidebar";

const section = (id: string) => DOCS_NAV.find((s) => s.id === id)!;
const hrefs = (id: string) => section(id).items.map((item) => item.href);

describe("the regrouped registry", () => {
  it("has the nine sections in nav order, after the home", () => {
    expect(DOCS_NAV.map((s) => s.id)).toEqual([
      "home",
      "use-path",
      "use-guides",
      "build-path",
      "build-guides",
      "build-reference",
      "run-path",
      "run-reference",
      "run-code",
      "shared",
    ]);
  });

  it("marks exactly the three paths as numbered", () => {
    expect(DOCS_NAV.filter((s) => s.path).map((s) => s.id)).toEqual([
      "use-path",
      "build-path",
      "run-path",
    ]);
  });

  it("puts the four Use pages in reading order", () => {
    expect(hrefs("use-path")).toEqual([
      "/docs/quickstart",
      "/docs/results",
      "/docs/scanning",
      "/docs/triage",
    ]);
  });

  it("keeps the API, versioning and migration pages under Build reference", () => {
    expect(hrefs("build-reference")).toEqual([
      "/docs/api",
      "/docs/api/errors",
      "/docs/api/versioning",
      "/docs/api/migrate-v4",
    ]);
  });

  it("lists every page once", () => {
    const all = DOCS_PAGES.map((page) => page.href);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(38);
  });

  it("names the audience once for the sections that share it", () => {
    const groups = docsAudienceGroups();
    expect(groups.map((g) => g.audience)).toEqual([
      "use",
      "build",
      "run",
      "shared",
    ]);
    expect(groups.map((g) => g.sections.length)).toEqual([2, 3, 3, 1]);
    expect(groups.some((g) => g.sections.some((s) => s.id === "home"))).toBe(
      false,
    );
  });
});

describe("the section-scoped pager", () => {
  it("never crosses a section, except from the end of a path", () => {
    for (const s of DOCS_NAV) {
      const first = docsPageContext(s.items[0].href);
      const last = docsPageContext(s.items[s.items.length - 1].href);
      expect(first.previous, s.id).toBeUndefined();
      expect(last.next, s.id).toBeUndefined();
      expect(Boolean(last.continueWith), s.id).toBe(Boolean(s.path));
    }
  });

  it.each([
    ["use-path", "/docs/scheduled-scans"],
    ["build-path", "/docs/cli"],
    ["run-path", "/docs/config"],
  ])("%s ends by continuing with %s", (id, firstGuide) => {
    const items = section(id).items;
    const last = docsPageContext(items[items.length - 1].href);
    expect(last.continueWith?.href).toBe(firstGuide);
  });

  it("numbers the steps of a path from one", () => {
    expect(
      hrefs("use-path").map((href) => docsPageContext(href).stepIndex),
    ).toEqual([1, 2, 3, 4]);
    expect(docsPageContext("/docs/teams").stepIndex).toBeUndefined();
    expect(docsPageContext("/docs").stepIndex).toBeUndefined();
  });

  it("says the path is finished on its last page", () => {
    pathname = "/docs/triage";
    const html = renderToStaticMarkup(<DocsPager />);
    expect(html).toContain("You finished this path.");
    expect(html).toContain("Continue with Scheduled Scans");
    expect(html).toContain('href="/docs/scheduled-scans"');
    expect(html).toContain('href="/docs/scanning"');
  });

  it("says plain Next in the middle of a path", () => {
    pathname = "/docs/results";
    const html = renderToStaticMarkup(<DocsPager />);
    expect(html).not.toContain("You finished this path.");
    expect(html).toContain("Next");
    expect(html).toContain('href="/docs/scanning"');
  });

  it("stops at the end of a guide group", () => {
    pathname = "/docs/account-security";
    const html = renderToStaticMarkup(<DocsPager />);
    expect(html).toContain("Previous");
    expect(html).not.toContain('rel="next"');
  });

  it("draws nothing on the docs home", () => {
    pathname = "/docs";
    expect(renderToStaticMarkup(<DocsPager />)).toBe("");
  });
});

describe("the three-level breadcrumb", () => {
  it("reads Docs, the audience, then the page, with the middle crumb a link", () => {
    pathname = "/docs/teams";
    const html = renderToStaticMarkup(<DocsBreadcrumb />);
    expect(html.match(/href="\/docs"/g)).toHaveLength(2);
    expect(html).toContain(">Use VulnRadar<");
    expect(html).toContain('aria-current="page"');
    expect(html.indexOf(">Docs<")).toBeLessThan(
      html.indexOf(">Use VulnRadar<"),
    );
    expect(html.indexOf(">Use VulnRadar<")).toBeLessThan(
      html.indexOf(">Teams<"),
    );
  });

  it("is absent on the home", () => {
    pathname = "/docs";
    expect(renderToStaticMarkup(<DocsBreadcrumb />)).toBe("");
  });
});

describe("the sidebar", () => {
  it("numbers the path items and names the step", () => {
    pathname = "/docs/results";
    const html = renderToStaticMarkup(<DocsSidebar />);
    expect(html).toContain("Step 2 of 4");
    expect(html).toContain(">2. </span>");
  });

  it("names the subgroups inside an audience", () => {
    pathname = "/docs/results";
    const html = renderToStaticMarkup(<DocsSidebar />);
    for (const heading of ["Guides", "Reference", "Working on the code"]) {
      expect(html).toContain(`>${heading}</h3>`);
    }
  });

  it("shows no step off a path", () => {
    pathname = "/docs/teams";
    expect(renderToStaticMarkup(<DocsSidebar />)).not.toMatch(/Step \d of/);
  });
});
