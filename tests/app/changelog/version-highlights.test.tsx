import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ReleasePage from "@/app/changelog/[version]/page";
import ChangelogPage from "@/app/changelog/page";
import { CHANGELOG } from "@/lib/changelog/data";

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
  it("points at the summary while 4.0.0 is the latest release", async () => {
    const html = renderToStaticMarkup(await ChangelogPage());
    expect(html).toContain('href="/changelog/4.0.0"');
  });
});
