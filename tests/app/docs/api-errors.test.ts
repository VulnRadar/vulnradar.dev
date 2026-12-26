import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);
vi.mock("next/navigation", () => ({
  usePathname: () => "/docs/api/errors",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: unknown }) =>
    createElement("a", { href }, children as never),
}));

import { ERROR_CODES, ERROR_CODE_NAMES } from "@/lib/api/error-codes";
import { DOCS_NAV, DOCS_PAGES } from "@/components/docs/docs-nav";
import { ERROR_GUIDE, RETRY_LABEL } from "@/app/docs/api/errors/error-guide";
import ApiErrorsPage from "@/app/docs/api/errors/page";

const ROOT = path.resolve(__dirname, "../../..");

function walk(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(
    (entry) => {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return walk(rel);
      return /\.tsx?$/.test(entry.name) ? [rel] : [];
    },
  );
}

const html = renderToStaticMarkup(createElement(ApiErrorsPage));

describe("/docs/api/errors lists the registry", () => {
  it("shows every registry code, with its status", () => {
    for (const code of ERROR_CODE_NAMES) {
      expect(html, code).toContain(`>${code}</code>`);
      for (const status of ERROR_CODES[code].statuses) {
        expect(html).toContain(String(status));
      }
    }
  });

  it("has an advice row for exactly the registry's codes", () => {
    expect(Object.keys(ERROR_GUIDE).sort()).toEqual(
      [...ERROR_CODE_NAMES].sort(),
    );
  });

  it("states the count it renders, from the registry", () => {
    expect(html).toContain(`>${ERROR_CODE_NAMES.length}<`);
  });

  it("marks every code that waits on a limit or an outage as retryable", () => {
    for (const code of ERROR_CODE_NAMES) {
      const { statuses } = ERROR_CODES[code];
      const retryable = ERROR_GUIDE[code].retry !== "no";
      const shouldRetry = statuses.every((s) => s === 429 || s >= 500);
      expect(retryable, code).toBe(shouldRetry);
    }
  });

  it("every 429 and 503 code is told to wait for Retry-After or to back off", () => {
    expect(RETRY_LABEL.after).toContain("Retry-After");
    for (const code of ERROR_CODE_NAMES) {
      const { statuses } = ERROR_CODES[code];
      if ((statuses as readonly number[]).includes(429)) {
        expect(ERROR_GUIDE[code].retry, code).toBe("after");
      }
    }
  });

  it("shows the fixed wait the registry gives a code", () => {
    expect(html).toContain(
      `Yes, after Retry-After (${ERROR_CODES.CONCURRENT_SCAN_LIMIT.retryAfter} seconds)`,
    );
  });
});

describe("every UPPER_SNAKE code literal in app/api is in the registry", () => {
  const LITERAL =
    /\b(?:code|statusCode|errorCode)\s*:\s*["']([A-Z][A-Z0-9_]+)["']/g;
  const found = new Map<string, string[]>();
  for (const file of walk("app/api")) {
    const source = readFileSync(path.join(ROOT, file), "utf8");
    for (const match of source.matchAll(LITERAL)) {
      found.set(match[1], [...(found.get(match[1]) ?? []), file]);
    }
  }

  it("reads real call sites", () => {
    expect(found.size).toBeGreaterThan(10);
    expect(found.has("DAILY_LIMIT")).toBe(true);
  });

  it("finds no code the registry does not know", () => {
    const unknown = [...found.entries()]
      .filter(([code]) => !(code in ERROR_CODES))
      .map(([code, files]) => `${code}: ${files[0]}`);
    expect(unknown).toEqual([]);
  });
});

describe("the nav entry", () => {
  const entry = DOCS_PAGES.find((p) => p.href === "/docs/api/errors");

  it("sits in the build section as a reference page with its source and contents", () => {
    expect(entry).toBeDefined();
    expect(
      DOCS_NAV.find((s) => s.items.some((i) => i.href === "/docs/api/errors"))
        ?.audience,
    ).toBe("build");
    expect(entry?.template).toBe("reference");
    expect(entry?.source).toBe("app/docs/api/errors/page.tsx");
    expect(entry?.toc.map((t) => t.id)).toEqual([
      "overview",
      "envelope",
      "handling",
      "codes",
    ]);
  });
});
