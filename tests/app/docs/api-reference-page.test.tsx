import { beforeEach, describe, expect, it, vi } from "vitest";

// The component reads its words from the provider; no provider here, so the
// hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) =>
    createElement("a", { href, ...rest }, children as never),
}));
vi.mock("@/app/docs/docs-toc-spy", () => ({ DocsTocSpy: () => null }));
vi.mock("@/components/seo/structured-data", () => ({
  BreadcrumbStructuredData: () => null,
  TechArticleStructuredData: () => null,
}));

const window = vi.hoisted(() => ({
  announced: false,
  deprecatedOn: undefined as string | undefined,
  sunsetOn: undefined as string | undefined,
  brownouts: [] as unknown[],
}));
vi.mock("@/app/docs/api/versioning/versioning-data", () => ({
  v3Window: () => window,
}));

import APIDocsPage from "@/app/docs/api/page";
import { MOVED_ROWS } from "@/app/docs/api/moved-data";
import { FINDING_FIELDS } from "@/app/docs/api/finding-fields";
import { toc } from "@/components/docs/toc/api";
import { OP_NAMES } from "@/lib/api/v4/types";

const html = () => renderToStaticMarkup(createElement(APIDocsPage));

beforeEach(() => {
  window.announced = false;
  window.sunsetOn = undefined;
});

describe("/docs/api", () => {
  it("renders every section and card the table of contents names", () => {
    const page = html();
    for (const item of toc) {
      expect(page, item.id).toContain(`id="${item.id}"`);
    }
  });

  it("renders a card for each of the 25 documented operations", () => {
    const page = html();
    const cards = toc.filter((item) => item.level === 2);
    expect(cards).toHaveLength(OP_NAMES.length + 2);
    for (const card of cards) {
      expect(page, card.id).toContain(`id="${card.id}"`);
    }
  });

  it("puts a differs-from-v3 note under every card with a row to show", () => {
    const page = html();
    const notes = page.match(/aria-label="How [a-zA-Z.]+ differs from v3"/g);
    // Some operations changed nothing between v3 and v4, and say nothing.
    expect(notes?.length).toBeGreaterThan(10);
    expect(page).toContain("Differs from v3");
    expect(page).toContain("/docs/api/migrate-v4#change-");
  });

  it("states what the page covers, the CORS rule and the retry rule", () => {
    const flat = html()
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ");
    expect(flat).toContain("What this page covers");
    expect(flat).toContain("supported integrator surface");
    expect(flat).toContain("answers no preflight request");
    expect(flat).toContain("CSRF_REJECTED");
    expect(flat).toContain("Do not retry them blind");
    expect(flat).toContain("GET /history");
  });

  it("claims only what it documents in the hero", () => {
    const page = html();
    expect(page).not.toContain("Complete documentation");
    expect(page).toContain("is internal and is not described here");
    expect(page).toContain("v4 API");
  });

  it("keeps the old anchor of each internal route on its own line", () => {
    const page = html();
    for (const row of MOVED_ROWS) {
      expect(page, row.id).toContain(`id="${row.id}"`);
    }
    expect(page).toContain('id="moved-to-internal"');
  });

  it("describes the finding object from the interface's own fields", () => {
    const page = html();
    expect(page).toContain("&lt;checkId&gt;--&lt;hash&gt;");
    expect(page).toContain("split on the last");
    for (const field of FINDING_FIELDS) {
      expect(page, field.name).toContain(field.name);
    }
  });

  it("no longer carries the sections that moved to their own pages", () => {
    const page = html();
    for (const id of [
      "code-examples",
      "ci-cd",
      "rate-limiting",
      "error-handling",
      "best-practices",
    ]) {
      expect(page, id).not.toContain(`id="${id}"`);
    }
  });

  it("shows no sunset banner until the release sets the dates", () => {
    expect(html()).not.toContain("API v3 is being retired");
  });

  it("shows the sunset banner, with the date, once they are set", () => {
    window.announced = true;
    window.sunsetOn = "2027-06-01";
    const page = html();
    expect(page).toContain("API v3 is being retired");
    expect(page).toContain("2027-06-01");
  });

  it("does not show a banner for a schedule that has a start and no end", () => {
    window.announced = true;
    window.sunsetOn = undefined;
    expect(html()).not.toContain("API v3 is being retired");
  });
});
