import { describe, it, expect, vi } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);
vi.mock("next/navigation", () => ({
  usePathname: () => "/docs/api/migrate-v4",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: unknown }) =>
    createElement("a", { href }, children as never),
}));

import { DOCS_PAGES } from "@/components/docs/docs-nav";
import {
  CHANGE_TITLES,
  changeAnchor,
  changeTitle,
} from "@/components/docs/api-differs-note";
import { retirementMessage } from "@/lib/api/deprecation";
import { CONFIG_API_V3_SUNSET } from "@/lib/config/config-values";
import { V3_TO_V4, OPS_IN_V3 } from "@/lib/api/migration";
import { OPERATIONS } from "@/lib/api/v4/operations";
import { PREFIX, resolveApiPath } from "@/lib/api/route-registry";
import MigrateV4Page from "@/app/docs/api/migrate-v4/page";

const ROOT = path.resolve(__dirname, "../../..");

const html = renderToStaticMarkup(createElement(MigrateV4Page));
const text = html
  .replace(/<[^>]+>/g, "")
  .replace(/&quot;/g, '"')
  .replace(/&#x27;/g, "'")
  .replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">")
  .replace(/&amp;/g, "&");

const plain = (value: string) => value.replace(/`/g, "");

describe("/docs/api/migrate-v4 renders lib/api/migration.ts", () => {
  it.each(V3_TO_V4.map((change) => [change.id, change] as const))(
    "shows every field of row %s",
    (_id, change) => {
      expect(html).toContain(`id="${changeAnchor(change.id)}"`);
      expect(text).toContain(changeTitle(change));
      expect(text).toContain(plain(change.v3));
      expect(text).toContain(plain(change.v4));
      expect(text).toContain(change.why);
      expect(text).toContain(plain(change.clientImpact));
    },
  );

  it("names a row of the table for each id, and no row that is gone", () => {
    expect(Object.keys(CHANGE_TITLES).sort()).toEqual(
      V3_TO_V4.map((change) => change.id).sort(),
    );
    const titles = V3_TO_V4.map(changeTitle);
    expect(new Set(titles).size).toBe(titles.length);
    const anchors = V3_TO_V4.map((change) => changeAnchor(change.id));
    expect(new Set(anchors).size).toBe(anchors.length);
  });

  it("lists the operations of a row that does not touch all of them", () => {
    const row = V3_TO_V4.find((change) => change.id === "verify-result")!;
    for (const op of row.ops) expect(html).toContain(`>${op}</code>`);
  });

  it("states the count it renders", () => {
    expect(text).toContain(`${V3_TO_V4.length} changes in`);
  });
});

describe("the path table", () => {
  it("has a row per v4 operation with its v3 and v4 path", () => {
    for (const entry of OPERATIONS.filter((o) => OPS_IN_V3.includes(o.op))) {
      expect(html, entry.op).toContain(`>${entry.op}</code>`);
      expect(text).toContain(`${PREFIX.V3}${entry.template}`);
      expect(text).toContain(`${PREFIX.V4}${entry.template}`);
    }
  });

  it("is true: each v3 path is an alias of the v4 path beside it", () => {
    for (const entry of OPERATIONS.filter((o) => OPS_IN_V3.includes(o.op))) {
      const resolved = resolveApiPath(`${PREFIX.V3}${entry.template}`, true, [
        "v3",
        "v4",
      ]);
      expect(resolved.kind, entry.op).toMatch(/alias|permalink/);
      if (resolved.kind === "alias") {
        expect(resolved.to, entry.op).toBe(`${PREFIX.V4}${entry.template}`);
      }
    }
  });
});

describe("a section per client", () => {
  it.each([
    ["client-extension", "Browser extension"],
    ["client-cli", "CLI"],
    ["client-action", "GitHub Action"],
    ["client-gitlab", "GitLab template"],
    ["client-http", "Raw HTTP and your own client"],
  ])("has %s", (id, title) => {
    expect(html).toContain(`id="${id}"`);
    expect(text).toContain(title);
  });
});

describe("what the 410 says", () => {
  it("prints the sentence the middleware sends, from the same function", () => {
    expect(text).toContain(retirementMessage(CONFIG_API_V3_SUNSET));
    expect(text).toContain("API_VERSION_SUNSET");
    expect(text).toContain("migrationGuide");
  });

  it("says a permanent URL never answers it", () => {
    expect(text).toContain(`${PREFIX.V3}/finding-types`);
  });
});

describe("the page's own rules", () => {
  it("uses none of the dashes the copy rules forbid", () => {
    expect(text).not.toMatch(/[–—·]/);
  });

  it("is a registered guide", () => {
    const page = DOCS_PAGES.find(
      (entry) => entry.href === "/docs/api/migrate-v4",
    );
    expect(page?.template).toBe("guide");
    const source = readFileSync(path.join(ROOT, page!.source), "utf8");
    expect(source).toMatch(/<DocsRelated\b/);
    expect(source).toMatch(/<DocsNextSteps\b/);
  });
});

describe("no client component imports the migration data", () => {
  function walk(dir: string): string[] {
    return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(
      (entry) => {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) {
          return entry.name === "node_modules" ? [] : walk(rel);
        }
        return /\.tsx?$/.test(entry.name) ? [rel] : [];
      },
    );
  }

  it("keeps lib/api/migration.ts and the note on the server", () => {
    const clientImporters = [
      ...walk("app"),
      ...walk("components"),
      ...walk("hooks"),
    ].filter((file) => {
      const source = readFileSync(path.join(ROOT, file), "utf8");
      return (
        /^\s*["']use client["']/m.test(source) &&
        /lib\/api\/migration|api-differs-note|lib\/api\/v4\/operations/.test(
          source,
        )
      );
    });
    expect(clientImporters).toEqual([]);
  });

  it("gives the note no client directive of its own", () => {
    const source = readFileSync(
      path.join(ROOT, "components/docs/api-differs-note.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/["']use client["']/);
    expect(
      existsSync(path.join(ROOT, "components/docs/api-differs-note.tsx")),
    ).toBe(true);
  });
});
