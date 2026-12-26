import { describe, it, expect, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getAllChecks, getCategoryLabel } from "@/lib/seo/checks-content";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);
vi.mock("next-intl/server", async () =>
  (await import("../../_helpers/intl-hooks")).intlServer(),
);

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Map([["x-nonce", "n"]])),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
}));
vi.mock("@/components/landing/landing-nav", () => ({ LandingNav: () => null }));
vi.mock("@/components/scanner/footer", () => ({ Footer: () => null }));
vi.mock("@/components/seo/scan-cta-form", () => ({ ScanCtaForm: () => null }));
vi.mock("@/components/docs/docs-code-block", () => ({
  CodeBlock: ({ code }: { code: string }) => <pre>{code}</pre>,
  InlineCode: ({ children }: { children: ReactNode }) => (
    <code>{children}</code>
  ),
}));

const check = getAllChecks().find((c) => c.owasp && c.cwe)!;

async function render(): Promise<string> {
  const { default: CheckPage } = await import("@/app/checks/[id]/page");
  return renderToStaticMarkup(
    await CheckPage({ params: Promise.resolve({ id: check.id }) }),
  );
}

/** The breadcrumb nav and the chip row between it and the H1. */
function header(html: string) {
  const nav = html.match(/<nav aria-label="Breadcrumb"[\s\S]*?<\/nav>/)![0];
  const after = html.slice(html.indexOf(nav) + nav.length);
  return { nav, chips: after.slice(0, after.indexOf("<h1")) };
}

describe("check detail header", () => {
  it("shows a breadcrumb that stops at the parent category", async () => {
    const { nav } = header(await render());
    const links = [...nav.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]);
    expect(links).toEqual([
      "/",
      "/checks",
      `/checks/category/${check.category}`,
    ]);
    expect(nav).not.toContain(check.title);
  });

  it("hides everything but the parent on phones, as a back link", async () => {
    const { nav } = header(await render());
    const items = nav.split("<li").slice(1);
    expect(items).toHaveLength(3);
    expect(items[0]).toContain("hidden sm:flex");
    expect(items[1]).toContain("hidden sm:flex");
    expect(items[2]).not.toContain("hidden sm:flex");
    expect(items[2]).toContain("‹");
    expect(items[2]).toContain(getCategoryLabel(check.category));
  });

  it("uses one chip recipe: rounded-md and text-xs, no pills, no mono", async () => {
    const { chips } = header(await render());
    const classes = [...chips.matchAll(/class="([^"]*rounded-md[^"]*)"/g)];
    expect(classes.length).toBeGreaterThanOrEqual(4);
    expect(chips).not.toContain("rounded-full border");
    expect(chips).not.toContain("font-mono");
    for (const [, cls] of classes) expect(cls).toContain("text-xs");
  });

  it("draws severity as a dot and the word", async () => {
    const { chips } = header(await render());
    expect(chips).toContain(`--severity-${check.severity}`);
    expect(chips).toMatch(/size-2 rounded-full/);
  });

  it("links the OWASP and CWE chips to their primary pages", async () => {
    const { chips } = header(await render());
    const anchors = [
      ...chips.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([^<]*)</g),
    ];
    const byText = (t: RegExp) => anchors.find((a) => t.test(a[2]!))!;
    expect(byText(/^OWASP A\d\d:2021$/)[1]).toMatch(
      /^https:\/\/owasp\.org\/Top10\/A\d\d_2021-/,
    );
    expect(byText(/^CWE-\d+$/)[1]).toMatch(
      /^https:\/\/cwe\.mitre\.org\/data\/definitions\/\d+\.html$/,
    );
  });

  it("keeps the full trail, ending at the check, in the JSON-LD", async () => {
    const html = await render();
    const ld = [
      ...html.matchAll(
        /<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/g,
      ),
    ]
      .map((m) => JSON.parse(m[1]!) as Record<string, unknown>)
      .find((b) => b["@type"] === "BreadcrumbList") as {
      itemListElement: { name: string }[];
    };
    expect(ld.itemListElement.map((i) => i.name)).toEqual([
      "Home",
      "Checks",
      getCategoryLabel(check.category),
      check.title,
    ]);
  });
});
