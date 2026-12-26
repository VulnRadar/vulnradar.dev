// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from "vitest";
import type { ReactNode } from "react";
import { cleanup, render } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);
vi.mock("next/navigation", () => ({
  usePathname: () => "/docs/teams",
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

import { DocsSidebar } from "@/components/docs/docs-sidebar";
import {
  DocsToc,
  DOCS_RAIL_FADE_PX,
  DOCS_RAIL_SCROLL,
  scrollRailToItem,
} from "@/components/docs/docs-toc";

afterEach(cleanup);

const ROOT = path.resolve(__dirname, "../../..");
const shell = fs.readFileSync(
  path.join(ROOT, "components/docs/docs-shell.tsx"),
  "utf8",
);

/** Both rails, as rendered: the sticky element that owns the scroll. */
function rails() {
  const sidebar = render(<DocsSidebar />).container.querySelector(
    'nav[aria-label="Documentation"]',
  )!;
  const toc = render(
    <DocsToc items={[{ id: "a", label: "A", level: 1 }]} activeSection="a" />,
  ).container.querySelector("aside > div")!;
  return { sidebar, toc };
}

describe("docs side rails", () => {
  it.each(["sidebar", "toc"] as const)(
    "%s is sticky, bounded by the viewport and scrolls on its own",
    (name) => {
      const cls = rails()[name].className;
      expect(cls).toContain("sticky");
      expect(cls).toContain("max-h-[calc(100vh-4rem-");
      expect(cls).not.toMatch(/(^|\s)h-\[calc/);
      expect(cls).toContain("overflow-y-auto");
      expect(cls).toContain("overscroll-contain");
    },
  );

  it.each(["sidebar", "toc"] as const)(
    "%s fades out over its last 40px and pads so the last entry clears it",
    (name) => {
      const cls = rails()[name].className;
      expect(cls).toContain("mask-image:linear-gradient(to_bottom");
      expect(cls).toContain("calc(100%-40px)");
      expect(cls).toContain("pb-10");
      expect(DOCS_RAIL_FADE_PX).toBe(40);
      expect(DOCS_RAIL_SCROLL).toContain("pb-10");
    },
  );

  it("leaves room above the footer", () => {
    expect(shell).toMatch(/className="flex pb-14"/);
  });

  it("treats an entry under the fade as out of view when it scrolls the rail", () => {
    const rail = { scrollTop: 0, clientHeight: 100 } as HTMLElement;
    const item = { offsetTop: 70, offsetHeight: 20 } as HTMLElement;
    scrollRailToItem(rail, item);
    expect(rail.scrollTop).toBe(0);
    scrollRailToItem(rail, item, DOCS_RAIL_FADE_PX);
    expect(rail.scrollTop).toBe(30);
  });
});
