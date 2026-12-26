import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";

// The finding types route counts its callers; here there is nothing to count in.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/docs/sdk",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: unknown }) =>
    createElement("a", { href }, children as never),
}));

import { plainCode } from "@/tests/components/docs/_plain-code";
import { DOCS_PAGES } from "@/components/docs/docs-nav";
import { ERROR_CODES } from "@/lib/api/error-codes";
import { extractCheckId } from "@/lib/scanner/check-id";
import { allCheckDefs, getCategoryCounts } from "@/lib/scanner/registry";
import { ASYNC_CHECKS } from "@/lib/scanner/async-check-catalog";
import SdkDocsPage from "@/app/docs/sdk/page";
import * as findingTypesRoute from "@/app/api/v4/finding-types/route";

const source = readFileSync("app/docs/sdk/page.tsx", "utf8");
const flat = source.replace(/\s+/g, " ");
const html = renderToStaticMarkup(createElement(SdkDocsPage));
const text = plainCode(html)
  .replace(/<[^>]+>/g, " ")
  .replace(/&quot;/g, '"')
  .replace(/&#x27;/g, "'")
  .replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">")
  .replace(/&amp;/g, "&")
  .replace(/\s+/g, " ");

describe("/docs/sdk", () => {
  const entry = DOCS_PAGES.find((page) => page.href === "/docs/sdk");

  it("is a registered guide whose sections are all on the page", () => {
    expect(entry?.template).toBe("guide");
    expect(entry?.label).toBe("Building an SDK");
    expect(flat).toContain('title="Building an SDK"');
    for (const item of entry!.toc) {
      expect(html, item.id).toContain(`id="${item.id}"`);
    }
  });

  it("renders the finding types example from the registry, not a typed map", () => {
    expect(source).toContain("getCategoryCounts()");
    expect(source).toContain("allCheckDefs.slice(0, 2)");
    expect(source).not.toMatch(/"headers":\s*\d/);

    const first = allCheckDefs[0];
    expect(text).toContain(`"id": "${first.id}"`);
    expect(text).toContain(`"title": "${first.title}"`);
    const total = allCheckDefs.length + Object.keys(ASYNC_CHECKS).length;
    expect(text).toContain(`"count": ${total}`);
    // The route counts a live probe in its category too, so the example does.
    const asyncHeaders = Object.values(ASYNC_CHECKS).filter(
      (check) => check.category === "headers",
    ).length;
    expect(text).toContain(
      `"headers": ${getCategoryCounts().headers + asyncHeaders}`,
    );
  });

  it("shows what the finding types route answers, count and first rows", async () => {
    const res = await findingTypesRoute.GET(
      new NextRequest("http://localhost/api/v4/finding-types"),
    );
    const body = await res.json();
    expect(text).toContain(`"count": ${body.count}`);
    for (const [category, total] of Object.entries(body.categories)) {
      expect(text).toContain(`"${category}": ${total}`);
    }
    for (const row of body.data.slice(0, 2)) {
      expect(text).toContain(`"id": "${row.id}"`);
      expect(text).toContain(`"type": "${row.type}"`);
    }
  });

  it("states the finding id rule, and the rule matches extractCheckId", () => {
    expect(text).toContain("<checkId>--<hash>");
    expect(text).toContain("join on the part before the last --");
    expect(extractCheckId("hsts-missing--9f2c1a")).toBe("hsts-missing");
  });

  it("lists the statuses the error registry really uses", () => {
    const statuses = [
      ...new Set(Object.values(ERROR_CODES).flatMap((spec) => spec.statuses)),
    ].sort((a, b) => a - b);
    expect(text).toContain(`statuses in use are ${statuses.join(", ")}`);
  });

  it("shows how to install the Python package and which servers it needs", () => {
    expect(text).toContain("pip install vulnradar");
    expect(text).toContain("from vulnradar import VulnRadar");
    expect(text).toContain("a server on VulnRadar 4.0 or later");
    expect(text).not.toContain("not a working client");
  });

  it("keeps the webhook signature item on the checklist", () => {
    expect(text).toContain("Verifies the X-VulnRadar-Signature header");
  });

  it("points at the quickstart and the errors page that exist", () => {
    for (const href of ["/docs/api/quickstart", "/docs/api/errors"]) {
      expect(html).toContain(`href="${href}"`);
      expect(DOCS_PAGES.some((page) => page.href === href)).toBe(true);
    }
  });
});
