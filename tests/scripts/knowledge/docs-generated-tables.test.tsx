/**
 * The tables on the docs pages whose rows exist only once TypeScript has run
 * (mapped from the settings registry, a plan catalogue, a role matrix), written
 * to scripts/knowledge/docs-generated-tables.json for the knowledge compiler.
 *
 * The compiler runs under plain node and cannot import a page, so it reads the
 * tables written out in a page's source and takes these from the snapshot.
 * This test is the other half of that: it renders every docs page, records the
 * tables the compiler could not read, and fails when the committed snapshot
 * differs. After changing a docs table or the data behind one, regenerate with
 *
 *   UPDATE_DOCS_TABLE_SNAPSHOT=1 npx vitest run tests/scripts/knowledge/docs-generated-tables.test.tsx
 *
 * and commit the JSON.
 */
import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { createResolver } from "../../../scripts/knowledge/docs-source.mjs";
import {
  extractDocsTables,
  sameTable,
} from "../../../scripts/knowledge/docs-tables.mjs";
import { listDocPages } from "../../../scripts/knowledge/compile-docs-knowledge.mjs";

interface Recorded {
  caption?: string;
  columns: { key: string; header: string }[];
  data: Record<string, unknown>[];
}

const recorded = vi.hoisted(() => [] as unknown[]);

vi.mock("@/components/docs/docs-table", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/components/docs/docs-table")>();
  return {
    ...actual,
    DocsTable: (props: Record<string, unknown>) => {
      recorded.push(props);
      return actual.DocsTable(props as never);
    },
  };
});
vi.mock("next/headers", () => ({ headers: async () => new Map() }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
  usePathname: () => "/docs",
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/database/db", () => ({
  default: { query: async () => ({ rows: [] }) },
  POOL_CONFIG: {},
  getPoolStats: () => ({}),
}));

const ROOT = path.resolve(__dirname, "../../..");
const SNAPSHOT = path.join(
  ROOT,
  "scripts",
  "knowledge",
  "docs-generated-tables.json",
);

/** The settings registry table: /docs/config renders one per group, and the knowledge file gets them from the registry reader instead. */
const SETTINGS_HEADERS = ["Setting", "Tier", "Type", "Default", "Description"];

/** Drops each "<...>" span, the same cut /<[^>]+>/g made, without a pattern. */
function stripTags(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const close = text[i] === "<" ? text.indexOf(">", i + 1) : -1;
    if (close > i + 1) {
      i = close + 1;
    } else {
      out += text[i];
      i++;
    }
  }
  return out;
}

function plainText(node: unknown): string {
  if (isValidElement(node)) {
    return plainText(renderToStaticMarkup(node as never));
  }
  return stripTags(String(node ?? ""))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) =>
      String.fromCharCode(parseInt(h, 16)),
    )
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

async function renderPage(route: string): Promise<void> {
  const mod = await import(/* @vite-ignore */ `@/app${route}/page`);
  const Page = mod.default as (props: object) => ReactNode | Promise<ReactNode>;
  const element =
    Page.constructor.name === "AsyncFunction"
      ? await Page({})
      : createElement(Page as never);
  renderToStaticMarkup(element as never);
}

async function generatedTables() {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
  const resolver = createResolver(ROOT);
  const tables: {
    route: string;
    caption?: string;
    headers: string[];
    rows: string[][];
  }[] = [];

  const pages = listDocPages(path.join(ROOT, "app", "docs")).sort(
    (a: { route: string }, b: { route: string }) =>
      a.route.localeCompare(b.route),
  );
  for (const page of pages) {
    recorded.length = 0;
    await renderPage(page.route);
    const source = readFileSync(page.path, "utf8");
    const { literal } = extractDocsTables(
      source,
      resolver.scopeFor(page.path, { route: page.route }),
    );
    for (const props of recorded as Recorded[]) {
      const headers = props.columns.map((c) => c.header);
      if (JSON.stringify(headers) === JSON.stringify(SETTINGS_HEADERS))
        continue;
      const table = {
        route: page.route,
        ...(props.caption ? { caption: props.caption } : {}),
        headers,
        rows: props.data.map((row) =>
          props.columns.map((c) => plainText(row[c.key])),
        ),
      };
      if (literal.some((l: { rows: unknown[] }) => sameTable(l, table)))
        continue;
      tables.push(table);
    }
  }
  return tables;
}

describe("docs tables built at render time", () => {
  it("matches the committed snapshot the knowledge compiler reads", async () => {
    const tables = await generatedTables();
    const next = `${JSON.stringify({ tables }, null, 2)}\n`;
    if (process.env.UPDATE_DOCS_TABLE_SNAPSHOT) {
      writeFileSync(SNAPSHOT, next, "utf8");
    }
    expect(
      readFileSync(SNAPSHOT, "utf8"),
      "scripts/knowledge/docs-generated-tables.json is stale. Run: UPDATE_DOCS_TABLE_SNAPSHOT=1 npx vitest run tests/scripts/knowledge/docs-generated-tables.test.tsx",
    ).toBe(next);
  }, 120_000);

  it("is not empty, and every table in it has headers and rows", () => {
    const { tables } = JSON.parse(readFileSync(SNAPSHOT, "utf8"));
    expect(tables.length).toBeGreaterThan(5);
    for (const t of tables) {
      expect(t.headers.length, t.route).toBeGreaterThan(0);
      expect(t.rows.length, `${t.route} ${t.caption}`).toBeGreaterThan(0);
      for (const row of t.rows) expect(row).toHaveLength(t.headers.length);
    }
  });
});
