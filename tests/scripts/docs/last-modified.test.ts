import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as prettier from "prettier";

import { DOCS_PAGES } from "@/components/docs/docs-nav";
import {
  buildLastModified,
  main,
  navSources,
  renderModule,
} from "@/scripts/docs/last-modified.mjs";

const ROOT = path.resolve(__dirname, "../../..");
const NAV_SOURCE = readFileSync(
  path.join(ROOT, "components/docs/docs-nav.ts"),
  "utf8",
);

describe("navSources", () => {
  it("lists every registry source and nothing else", () => {
    expect(navSources(NAV_SOURCE)).toEqual([
      ...new Set(DOCS_PAGES.map((page) => page.source)),
    ]);
  });
});

describe("buildLastModified", () => {
  const sources = DOCS_PAGES.map((page) => page.source);

  it("has an entry for every registry source that has a date", () => {
    const map = buildLastModified(sources, () => "2026-12-01T09:30:00+01:00");
    expect(Object.keys(map)).toEqual(sources);
    for (const date of Object.values(map)) {
      expect(date).toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/,
      );
    }
  });

  it("leaves out a page with no history instead of guessing", () => {
    const map = buildLastModified(
      ["app/docs/a/page.tsx", "app/docs/b/page.tsx", "app/docs/c/page.tsx"],
      (source: string) =>
        source.includes("/a/") ? "2026-11-02T10:00:00+00:00" : "",
    );
    expect(map).toEqual({ "app/docs/a/page.tsx": "2026-11-02T10:00:00+00:00" });
  });

  it("leaves out a value that is not a date", () => {
    expect(buildLastModified(["x"], () => "fatal: bad revision")).toEqual({});
  });
});

describe("renderModule", () => {
  it("writes a file that is already formatted", async () => {
    const map = buildLastModified(
      DOCS_PAGES.map((page) => page.source),
      () => "2026-12-01T14:03:22+01:00",
    );
    const text = renderModule(map);
    expect(await prettier.format(text, { parser: "typescript" })).toBe(text);
    expect(text).toContain("export const DOCS_LAST_MODIFIED");
  });

  it("writes an empty map when nothing has a date", async () => {
    const text = renderModule({});
    expect(text).toContain("DOCS_LAST_MODIFIED: Record<string, string> = {};");
    expect(await prettier.format(text, { parser: "typescript" })).toBe(text);
  });
});

describe("main", () => {
  it("writes nothing where there is no usable git history", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "vulnradar-last-mod-"));
    const output = path.join(dir, "out.generated.ts");
    try {
      expect(main(dir, output)).toBe(false);
      expect(existsSync(output)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
