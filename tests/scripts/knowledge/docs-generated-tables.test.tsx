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
 *
 * The same file holds the few values a page's prose names that only the real
 * code can work out: the scores on /docs/results come from the grading engine.
 */
import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { APP_URL_PLACEHOLDER } from "@/lib/ai/knowledge-tokens.mjs";
import { APP_URL } from "@/lib/config/constants";
import { createResolver } from "../../../scripts/knowledge/docs-source.mjs";
import {
  extractDocsTables,
  sameTable,
} from "../../../scripts/knowledge/docs-tables.mjs";
import {
  extractFromPage,
  listDocPages,
  uiPathLabels,
} from "../../../scripts/knowledge/compile-docs-knowledge.mjs";

interface Recorded {
  caption?: string;
  columns: { key: string; header: string }[];
  data: Record<string, unknown>[];
}

const recorded = vi.hoisted(() => [] as unknown[]);
const recordedCards = vi.hoisted(() => [] as unknown[]);

// Docs pages embed shared components that read their words from a provider;
// with none here, the hooks answer from the English catalog the docs quote.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../components/shared/_intl")).englishIntl(
    await importOriginal(),
  ),
);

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
vi.mock("@/components/docs/docs-endpoint-card", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/components/docs/docs-endpoint-card")
    >();
  return {
    ...actual,
    EndpointCard: (props: Record<string, unknown>) => {
      recordedCards.push(props);
      return actual.EndpointCard(props as never);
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
  // A "<id>" in a plain string is text. Only markup has tags to drop.
  if (!isValidElement(node)) {
    return String(node ?? "")
      .replace(/\s+/g, " ")
      .trim();
  }
  return stripTags(renderToStaticMarkup(node as never))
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

/** A cell without what the compiler writes its own way: spacing, plain quotes, this instance's URL. */
function comparable(cell: string): string {
  return cell
    .replaceAll(APP_URL_PLACEHOLDER, APP_URL)
    .replace(/\s+/g, "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"');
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

interface RecordedCard {
  id: string;
  method: string;
  path: string;
  title: string;
  description: string;
  requestBody?: string;
  responseExample: string;
  successStatus?: number;
  bodyParams?: unknown[];
  queryParams?: unknown[];
  pathParams?: unknown[];
  errors?: { code: number; description: string }[];
  notes?: (string | { body: ReactNode })[];
  auth?: ReactNode;
}

/** A card shaped as the compiler's own reading of an endpoints array shapes it. */
function cardRecord(route: string, card: RecordedCard) {
  const params = (list: unknown[] | undefined) =>
    (list ?? []).map((p) => {
      const param = p as Record<string, unknown>;
      return {
        name: param.name,
        type: plainText(param.type),
        required: param.required === true,
        ...(param.default === undefined
          ? {}
          : { default: plainText(param.default) }),
        description: plainText(param.description),
      };
    });
  return {
    route,
    method: card.method,
    path: card.path,
    title: card.title,
    id: card.id,
    description: plainText(card.description),
    auth: card.auth === undefined ? false : plainText(card.auth),
    ...(card.requestBody ? { requestBody: card.requestBody } : {}),
    responseExample: card.responseExample,
    ...(card.successStatus ? { successStatus: card.successStatus } : {}),
    bodyParams: params(card.bodyParams),
    pathParams: params(card.pathParams),
    queryParams: params(card.queryParams),
    notes: (card.notes ?? []).map((n) =>
      plainText(typeof n === "string" ? n : n.body),
    ),
    errors: (card.errors ?? []).map((e) => ({
      code: e.code,
      description: plainText(e.description),
    })),
  };
}

/** By route, then by the name the page gives the value. */
async function generatedValues() {
  const { FIXED_EXAMPLE, WORKED_EXAMPLE, scoreOf } =
    await import("@/app/docs/results/results-data");
  const { UNSURE_EXAMPLE } = await import("@/app/docs/results/confidence-data");
  return {
    "/docs/results": {
      worked: scoreOf(WORKED_EXAMPLE),
      fixed: scoreOf(FIXED_EXAMPLE),
      unsure: scoreOf(UNSURE_EXAMPLE),
    },
  };
}

async function generatedTables() {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
  const resolver = createResolver(ROOT);
  const labels = uiPathLabels(ROOT);
  const misread: string[] = [];
  const tables: {
    route: string;
    caption?: string;
    headers: string[];
    rows: string[][];
  }[] = [];
  const endpoints: ReturnType<typeof cardRecord>[] = [];

  const pages = listDocPages(path.join(ROOT, "app", "docs")).sort(
    (a: { route: string }, b: { route: string }) =>
      a.route.localeCompare(b.route),
  );
  for (const page of pages) {
    recorded.length = 0;
    recordedCards.length = 0;
    await renderPage(page.route);
    const source = readFileSync(page.path, "utf8");
    // A page that writes its endpoints array in its own source is read from
    // there. Only a page that builds its cards at render time needs the snapshot.
    const scope = resolver.scopeFor(page.path, { route: page.route });
    if (extractFromPage(source, scope, []).endpoints.length === 0) {
      for (const card of recordedCards as RecordedCard[])
        endpoints.push(cardRecord(page.route, card));
    }
    const { literal } = extractDocsTables(
      source,
      resolver.scopeFor(page.path, {
        route: page.route,
        uiPathLabels: labels,
      }),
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
      const read = literal.find((l: { rows: string[][] }) =>
        sameTable(l, table),
      );
      if (read) {
        // The compiler reads this one from source, and has to read what the
        // page prints.
        table.rows.forEach((row, r) =>
          row.forEach((printed, c) => {
            if (comparable(read.rows[r][c]) !== comparable(printed))
              misread.push(
                `${page.route} "${table.caption}" row ${r + 1}, ${headers[c]}: read "${read.rows[r][c]}", printed "${printed}"`,
              );
          }),
        );
        continue;
      }
      tables.push(table);
    }
  }
  return { tables, endpoints, misread };
}

describe("docs tables built at render time", () => {
  it("matches the committed snapshot the knowledge compiler reads", async () => {
    const { tables, endpoints, misread } = await generatedTables();
    expect(misread).toEqual([]);
    const values = await generatedValues();
    const next = `${JSON.stringify({ tables, endpoints, values }, null, 2)}\n`;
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
