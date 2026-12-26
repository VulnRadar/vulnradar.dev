import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ReleasePage from "@/app/changelog/[version]/page";
import ChangelogPage from "@/app/changelog/page";
import { CHANGELOG } from "@/lib/changelog/data";
import { ChangelogIndex } from "@/components/changelog/changelog-index";
import { CHANGELOG_PAGES } from "@/components/changelog/pagination";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);
vi.mock("next-intl/server", async () =>
  (await import("../../_helpers/intl-hooks")).intlServer(),
);

vi.mock("next/headers", () => ({
  headers: async () => new Map([["x-nonce", "test-nonce"]]),
}));

vi.mock("@/components/shared/public-page-shell", () => ({
  PublicPageShell: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));

const render = async (version: string) =>
  renderToStaticMarkup(
    await ReleasePage({ params: Promise.resolve({ version }) }),
  );

describe("/changelog/4.0.0", () => {
  it("renders the summary sections in order, above the full list", async () => {
    const html = await render("4.0.0");
    const order = [
      "What&#x27;s new",
      "Breaking changes",
      "Upgrading from API v3",
      "/docs/api/migrate-v4",
      `id="v4-0-0"`,
    ].map((needle) => html.indexOf(needle));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

describe("a release without highlights", () => {
  it("renders as before, with no summary", async () => {
    const other = CHANGELOG.find((r) => r.version !== "4.0.0");
    const html = await render(other?.version ?? "");
    expect(html).not.toContain("Upgrading from API v3");
    expect(html).not.toContain("whats-new-heading");
  });
});

describe("/changelog", () => {
  it("links the newest release, and 4.0.0 from the page it has moved to", async () => {
    expect(renderToStaticMarkup(await ChangelogPage())).toContain(
      `href="/changelog/${CHANGELOG[0].version}"`,
    );
    const page = CHANGELOG_PAGES.findIndex((releases) =>
      releases.some((r) => r.version === "4.0.0"),
    );
    expect(renderToStaticMarkup(<ChangelogIndex page={page + 1} />)).toContain(
      'href="/changelog/4.0.0"',
    );
  });
});
