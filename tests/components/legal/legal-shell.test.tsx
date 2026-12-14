/**
 * The legal shell as mocked (legal.html): the six documents as one tab row,
 * every document reachable from it, and a contents list that is a rail from lg
 * and a picker below it, with the same clauses in both.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ usePathname: () => "/legal/privacy" }));

import { LegalNav } from "@/components/legal/legal-nav";
import { LegalToc } from "@/components/legal/legal-toc";
import { LEGAL_NAV_PAGES } from "@/components/legal/legal-pages";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

const ROOT = path.resolve(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

describe("LegalNav", () => {
  const html = renderToStaticMarkup(<LegalNav />);

  it("renders a link to every document", () => {
    for (const page of LEGAL_NAV_PAGES) {
      expect(html).toContain(`href="${page.href}"`);
    }
    expect(LEGAL_NAV_PAGES).toHaveLength(7);
  });

  it("marks the current document and gives every tab a 44px row", () => {
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toContain("min-h-11");
  });

  it("scrolls on a phone with the edge fade, and carries no icons", () => {
    expect(html).toContain("scroll-x-only");
    expect(html).not.toContain("<svg");
  });
});

describe("LegalToc", () => {
  const items = [
    { id: "a", label: "1. First" },
    { id: "b", label: "2. Second" },
    { id: "c", label: "3. Third" },
  ];
  const html = renderToStaticMarkup(<LegalToc items={items} />);

  it("is marked for the shell's grid and starts the rail beside the clauses", () => {
    expect(html).toContain("data-legal-toc");
    expect(html).toContain("lg:col-start-2");
  });

  it("lists every clause in the rail", () => {
    for (const item of items) {
      expect(html).toContain(`href="#${item.id}"`);
      expect(html).toContain(item.label);
    }
    expect(html).toContain("lg:sticky");
  });

  it("opens a picker below lg that names the current clause", () => {
    expect(html).toContain("data-primary-action");
    expect(html).toMatch(/On this page[\s\S]*1\. First/);
  });

  it("renders nothing for an empty list", () => {
    expect(renderToStaticMarkup(<LegalToc items={[]} />)).toBe("");
  });
});

describe("LegalShell", () => {
  const shell = read("components/legal/legal-shell.tsx");

  it("lays the page's article out as clauses plus a rail from lg", () => {
    expect(shell).toContain("lg:[&>article]:grid");
    expect(shell).toContain("grid-cols-[minmax(0,1fr)_240px]");
    expect(shell).toContain("[data-legal-toc]");
    expect(shell).toContain("max-w-6xl");
  });

  it("is still not a client component", () => {
    expect(shell).not.toMatch(/^"use client"/);
  });
});

describe("the privacy policy's backup paragraph", () => {
  const privacy = read("app/legal/privacy/page.tsx");

  it("says deleted data stays in backups until they are pruned, and names both settings", () => {
    expect(privacy).toContain("BACKUP_RETENTION_DAYS");
    expect(privacy).toContain("MIGRATION_BACKUP_RETENTION_DAYS");
    expect(privacy).toMatch(/restored\s+whole/);
    expect(privacy).toMatch(/never\s+to\s+bring\s+back\s+one\s+account/);
  });

  it("does not promise a ceiling the off-site backup targets can outlast", () => {
    // A target's retention can be unset, years long, or keep-newest-N, and
    // lib/backup/targets/retention.ts never deletes the newest copy.
    const text = privacy.replace(/\s+/g, " ");
    expect(text).not.toContain("at the latest");
    expect(text).toContain(
      "off-site backup storage follows the retention set for that storage under Admin, Backups",
    );
  });
});
