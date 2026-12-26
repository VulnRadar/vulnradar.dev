import { describe, it, expect, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DOCS_PAGES } from "@/components/docs/docs-nav";
import { CREDIT_KINDS } from "@/components/billing/credit-kinds";
import { GLOSSARY } from "@/app/docs/glossary/glossary-data";
import { CONFIDENCE_MAX, CONFIDENCE_MIN } from "@/lib/scanner/confidence";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);
vi.mock("next/navigation", () => ({
  usePathname: () => "/docs/glossary",
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));

function hasAnchor(file: string, id: string): boolean {
  const source = readFileSync(file, "utf8");
  return (
    source.includes(`id="${id}"`) ||
    source.includes(`id: "${id}"`) ||
    source.includes(`id={"${id}"}`)
  );
}

describe("/docs/glossary", () => {
  it("defines every term the docs index promised", () => {
    const terms = GLOSSARY.map((entry) => entry.term.toLowerCase());
    for (const required of [
      "check",
      "finding",
      "category",
      "severity",
      "verdict",
      "danger score",
      "grade",
      "confidence",
      "crawl",
      "quick scan",
      "deep scan",
      "bulk scan",
      "active probes",
      "verified domain",
      "share link",
      "host report",
      "badge",
      "allowance",
      "window",
    ]) {
      expect(terms, required).toContain(required);
    }
  });

  it("has one entry per credit kind, named by CREDIT_KINDS", () => {
    for (const kind of Object.values(CREDIT_KINDS)) {
      expect(
        GLOSSARY.map((entry) => entry.term),
        kind.id,
      ).toContain(kind.name);
    }
  });

  it("links every entry to a page in the registry and a section that exists", () => {
    for (const entry of GLOSSARY) {
      const [path, hash] = entry.href.split("#");
      const page = DOCS_PAGES.find((p) => p.href === path);
      expect(page, `${entry.term} -> ${entry.href}`).toBeDefined();
      expect(existsSync(page!.source)).toBe(true);
      if (hash) {
        expect(
          hasAnchor(page!.source, hash),
          `${entry.term} -> ${entry.href}`,
        ).toBe(true);
      }
    }
  });

  it("gives each entry its own anchor, one line, sorted", () => {
    const ids = GLOSSARY.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of GLOSSARY) {
      expect(entry.meaning.length, entry.term).toBeGreaterThan(10);
      expect(entry.meaning, entry.term).not.toMatch(/\n/);
    }
    const terms = GLOSSARY.map((entry) => entry.term);
    expect(terms).toEqual([...terms].sort((a, b) => a.localeCompare(b)));
  });

  it("renders every term", async () => {
    const mod = await import("@/app/docs/glossary/page");
    const html = renderToStaticMarkup(createElement(mod.default));
    for (const entry of GLOSSARY) {
      expect(html).toContain(`id="${entry.id}"`);
      expect(html).toContain(`href="${entry.href}"`);
    }
    expect(html).not.toMatch(/[–—·]/);
  });

  it("defines confidence per finding, with the range read from the scorer", () => {
    const entry = GLOSSARY.find((e) => e.term === "Confidence")!;
    expect(entry.meaning).toContain(
      `from ${CONFIDENCE_MIN} to ${CONFIDENCE_MAX}`,
    );
    expect(entry.meaning).toMatch(/finding/);
    expect(entry.meaning).toMatch(/never hidden/);
    expect(entry.href).toBe("/docs/results#confidence");
  });
});
