// @vitest-environment jsdom
/**
 * The docs section picker on phones as mocked (docs-picker.html): a bar with a
 * 44px picker that says where you are and a search button, and a bottom sheet
 * with search, the tabs, every group and the current page marked. The docs home
 * intro (docs.html) is a tag, the title, the lede and a calm stat line.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

let pathname = "/docs/teams";
const openSearch = vi.fn();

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
vi.mock("@/components/docs/docs-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useDocsContext: () => ({
    activeSection: "",
    setActiveSection: () => {},
    tocItems: [],
    openSearch,
  }),
}));

import {
  DocsMobileBar,
  DocsMobileNav,
} from "@/components/docs/docs-mobile-nav";
import { DocsHero } from "@/components/docs/docs-hero";
import {
  docsAudienceGroups,
  docsPageContext,
} from "@/components/docs/docs-nav";

afterEach(() => {
  cleanup();
  openSearch.mockReset();
});

const toc = [
  { id: "roles", label: "Roles" },
  { id: "invites", label: "Invitations" },
];

describe("the bar", () => {
  it("names the group and the page, and opens the sheet", () => {
    pathname = "/docs/teams";
    const onOpen = vi.fn();
    render(
      <DocsMobileBar
        tocItems={[]}
        activeSection=""
        isOpen={false}
        onOpen={onOpen}
      />,
    );
    const { section, current } = docsPageContext(pathname);
    const picker = screen.getByRole("button", {
      name: new RegExp(current!.label),
    });
    expect(picker.textContent).toContain(section!.title);
    expect(picker.getAttribute("data-primary-action")).not.toBeNull();
    fireEvent.click(picker);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("has a search button beside the picker", () => {
    render(
      <DocsMobileBar
        tocItems={toc}
        activeSection="roles"
        isOpen={false}
        onOpen={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Search the docs" }));
    expect(openSearch).toHaveBeenCalledTimes(1);
  });
});

describe("the sheet", () => {
  function open() {
    return render(
      <DocsMobileNav
        tocItems={toc}
        activeSection="roles"
        openTab="all"
        onClose={() => {}}
      />,
    );
  }

  it("lists every group of the docs", () => {
    pathname = "/docs/teams";
    open();
    for (const group of docsAudienceGroups()) {
      expect(screen.getByRole("heading", { name: group.title })).toBeTruthy();
    }
  });

  it("marks the current page and nothing else", () => {
    pathname = "/docs/teams";
    open();
    const marked = document.querySelectorAll('[aria-current="page"]');
    expect(marked).toHaveLength(1);
    expect(marked[0].getAttribute("href")).toBe("/docs/teams");
  });

  it("closes itself and opens the search dialog from its search row", () => {
    pathname = "/docs/teams";
    const onClose = vi.fn();
    render(
      <DocsMobileNav
        tocItems={toc}
        activeSection=""
        openTab="all"
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Search docs/ }));
    expect(onClose).toHaveBeenCalled();
    expect(openSearch).toHaveBeenCalledTimes(1);
  });

  it("gives every page row a 44px target", () => {
    pathname = "/docs/teams";
    open();
    for (const link of document.querySelectorAll(
      "nav[aria-label=Documentation] a",
    )) {
      expect(link.className).toContain("min-h-11");
    }
  });
});

describe("DocsHero", () => {
  it("is a tag, the title, the lede and a calm stat line", () => {
    pathname = "/docs/teams";
    const { container } = render(
      <DocsHero
        title="Teams"
        description="Share scans."
        stats={[{ value: "855+", label: "checks" }]}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Teams" }),
    ).toBeTruthy();
    expect(container.querySelector("p span")?.className).toContain(
      "rounded-md",
    );
    expect(container.textContent).not.toMatch(/[A-Z]{4,}/);
    const dd = container.querySelector("dd")!;
    expect(dd.className).toContain("text-foreground");
    expect(dd.className).not.toMatch(/text-(primary|destructive|\[hsl)/);
  });
});
