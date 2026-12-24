// <DocsTable> in the docs pages, for the AI knowledge file.
//
// A table is either written out in the page (columns and rows are literals, or
// constants in the same file) or built at render time (rows mapped from the
// settings registry, a plan catalogue, a role matrix). The first kind is read
// from source here. The second cannot be: its rows exist only once TypeScript
// has run, and tsx is not installed. For those, a test renders the pages and
// writes scripts/knowledge/docs-generated-tables.json, and this file reads that
// snapshot. The test also fails when the snapshot is stale, so the
// two halves cannot drift apart unnoticed.
//
// The guard at the bottom is the point of the file: a <DocsTable> that is
// neither read from source nor present in the snapshot fails the build, so a new
// table cannot go missing from the assistant's knowledge without anyone seeing.

import { existsSync, readFileSync } from "node:fs";

import {
  findElements,
  readAttributes,
  stripJsx,
  JsxText,
} from "./docs-source.mjs";

function cellText(value, ctx) {
  if (value instanceof JsxText) return stripJsx(value, ctx);
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  return undefined;
}

/** The caption as written, for a table whose caption is a template that needs evaluating. */
function rawCaption(attrs) {
  const m = /caption=(?:\{`([^`]*)`\}|"([^"]*)")/.exec(attrs);
  return m ? (m[1] ?? m[2]) : undefined;
}

/**
 * Every <DocsTable> of a page, split into the ones whose rows can be read from
 * source (`literal`) and the ones that cannot (`generated`).
 */
export function extractDocsTables(source, ctx) {
  const literal = [];
  const generated = [];
  for (const el of findElements(source, "DocsTable")) {
    const attrs = readAttributes(el.attrs, ctx);
    const caption =
      typeof attrs.caption === "string" ? attrs.caption : undefined;
    const columns = Array.isArray(attrs.columns) ? attrs.columns : undefined;
    const columnsKnown =
      columns !== undefined &&
      columns.every(
        (c) => c && typeof c.key === "string" && typeof c.header === "string",
      );
    const headers = columnsKnown ? columns.map((c) => c.header) : undefined;

    let rows;
    if (columnsKnown && Array.isArray(attrs.data)) {
      rows = attrs.data.map((row) =>
        row !== null && typeof row === "object"
          ? columns.map((c) => (c.key in row ? cellText(row[c.key], ctx) : ""))
          : undefined,
      );
      if (
        rows.some(
          (r) => r === undefined || r.some((cell) => cell === undefined),
        )
      ) {
        rows = undefined;
      }
    }

    if (rows) literal.push({ caption, headers, rows });
    else generated.push({ caption, headers, rawCaption: rawCaption(el.attrs) });
  }
  return { literal, generated };
}

/** Same table, by what a reader sees: the caption (when known), the headers and the row count. */
export function sameTable(a, b) {
  return (
    (a.caption === undefined ||
      b.caption === undefined ||
      a.caption === b.caption) &&
    JSON.stringify(a.headers) === JSON.stringify(b.headers) &&
    a.rows.length === b.rows.length
  );
}

export function loadTableSnapshot(path) {
  if (!existsSync(path)) return [];
  return JSON.parse(readFileSync(path, "utf8")).tables ?? [];
}

/**
 * The endpoint cards of the pages that build them at render time (/docs/api
 * reads them from the OpenAPI document), as the test that writes the snapshot
 * recorded them. A page that writes its endpoints array in its own source
 * never has an entry here.
 */
export function loadEndpointSnapshot(path) {
  if (!existsSync(path)) return [];
  return JSON.parse(readFileSync(path, "utf8")).endpoints ?? [];
}

/**
 * Values a page's prose names that only the running code can work out (a score
 * from the grading engine), as { route: { name: value } }, recorded by the same
 * test. A page has an entry only when the evaluator cannot read the value.
 */
export function loadValueSnapshot(path) {
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, "utf8")).values ?? {};
}

/**
 * The problems with a page's tables, as messages. `snapshot` is the snapshot
 * entries for this route; `allow` is a Set of "<route>|<caption>" entries that
 * are deliberately left out of the knowledge file.
 */
export function checkTables(route, { generated }, snapshot, allow = new Set()) {
  const problems = [];
  generated.forEach((table, n) => {
    const label = table.caption ?? table.rawCaption ?? `table ${n + 1}`;
    if (allow.has(`${route}|${label}`)) return;
    const found = table.headers
      ? snapshot.some(
          (s) => JSON.stringify(s.headers) === JSON.stringify(table.headers),
        )
      : snapshot.length > 0;
    if (!found) {
      problems.push(
        `${route}: <DocsTable> "${label}" has rows built at render time and no entry in the generated-tables snapshot. Regenerate it (UPDATE_DOCS_TABLE_SNAPSHOT=1 npx vitest run tests/scripts/knowledge/docs-generated-tables.test.tsx), or add "${route}|${label}" to UNEXTRACTED_TABLES in compile-docs-knowledge.mjs with a reason.`,
      );
    }
  });
  return problems;
}

function cell(text) {
  return (
    String(text)
      .replace(/\s*\n\s*/g, " ")
      // Backslash first, so a cell ending in one cannot escape the pipe added after it.
      .replace(/\\/g, "\\\\")
      .replace(/\|/g, "\\|")
      .trim()
  );
}

export function renderTable(table, fallbackTitle) {
  // Bold, not a heading: a caption is prose ("Everyday docker compose
  // commands"), and the index reads every heading as a section title.
  const lines = [`**Table: ${table.caption ?? fallbackTitle}**`, ""];
  lines.push(`| ${table.headers.map(cell).join(" | ")} |`);
  lines.push(`|${table.headers.map(() => "---").join("|")}|`);
  for (const row of table.rows) lines.push(`| ${row.map(cell).join(" | ")} |`);
  lines.push("");
  return lines;
}
