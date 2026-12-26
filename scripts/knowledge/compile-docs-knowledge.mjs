#!/usr/bin/env node
// Compile the public docs page content into a single knowledge file
// that the AI system prompt loads at runtime.
//
// Why a build step: the docs pages live in `app/docs/*/page.tsx` as
// React components with hardcoded JSX. The AI prompt is plain text.
// We extract a concise markdown summary here and the server reads
// the result on every chat request.
//
// What we extract (per page):
//   - DocsHero title / description
//   - All DocsSection ids and titles (the page's TOC)
//   - All CodeBlock blocks (inline + template-literal forms)
//   - All DocsCallout blocks (variant + title + body, code blocks inside kept)
//   - All DocsCodeTabs blocks (each tab: label + language + code)
//   - The typed endpoints: Endpoint[] array (API + Webhooks pages), with each
//     endpoint's parameters, notes and error codes
//   - The platformFeatures / apiCategories / etc. Feature[] arrays
//   - All DocsTable captions, headers and rows. A table written out in the page
//     is read from source; a table built at render time comes from the snapshot
//     docs-generated-tables.json, and a table that is neither fails the build
//   - H3 and H4 headings (for "Step N:" structure)
//   - Paragraph text (cleaned of JSX noise), none dropped
//   - One "Settings: <group>" section per group of lib/config/registry.ts
//
// Page names, their order and the page-count floor come from DOCS_NAV in
// components/docs/docs-nav.ts, the same registry that drives the sidebar.
//
// Also writes public/docs-search-index.json for the docs search box: one record
// per page and per table-of-contents anchor, with a line or two of its text.
//
// Run: `node scripts/knowledge/compile-docs-knowledge.mjs`
// Auto-run: hooked as prebuild + predev in package.json.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve as pathResolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { APP_URL_PLACEHOLDER } from "../../lib/ai/knowledge-tokens.mjs";
import {
  evaluate,
  fence,
  createResolver,
  findElements,
  JsxText,
  leftoverTokens,
  readAttributes,
  readDeclarations,
  rowsAround,
  scanBalanced,
  stripJsx,
} from "./docs-source.mjs";
import {
  checkTables,
  extractDocsTables,
  loadEndpointSnapshot,
  loadTableSnapshot,
  loadValueSnapshot,
  renderTable,
} from "./docs-tables.mjs";
import { inlineMessages } from "./page-messages.mjs";
import { replaceOutput } from "./replace-output.mjs";
import { renderSettings } from "./settings-reader.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = pathResolve(__dirname, "..", "..");
const OUTPUT = join(ROOT, "lib", "ai", "docs-knowledge.md");
const SEARCH_INDEX_OUTPUT = join(ROOT, "public", "docs-search-index.json");
const TABLE_SNAPSHOT = join(__dirname, "docs-generated-tables.json");

/**
 * Tables left out of the knowledge file on purpose, as "<route>|<caption>".
 * A table lands here only with a reason next to it.
 */
const UNEXTRACTED_TABLES = new Set([
  // One table per settings group, mapped from the registry. The knowledge file
  // carries the same facts as the "Settings: <group>" sections, read from
  // lib/config/registry.ts, so a table of them would say everything twice.
  "/docs/config|${group} settings",
]);

/**
 * `{expression}` children with no value until somebody is on the page, by
 * route: what a visitor typed, and the answers to it. They are left out of the
 * knowledge file without a warning. Anything else the compiler cannot read is
 * reported, and tests/scripts/knowledge/compile-docs-knowledge.test.ts fails on
 * it, so list an expression here only when a browser is what gives it a value.
 */
export const BROWSER_ONLY_EXPRESSIONS = new Map([
  [
    "/docs/api/playground",
    new Set([
      // The operation list and the one picked from it, from the OpenAPI
      // document. The API reference page carries the same operations.
      'filter ? t("operationCountFiltered", { visible: visibleCount, count: ops.length, }) : t("operationCount", { count: ops.length })',
      "group.description",
      "op.description",
      "hint",
      // The base URL the visitor typed.
      'baseUrl || apiPath("")',
      // Why the visitor's last request did not go out.
      "sendError",
    ]),
  ],
]);

/** The route the settings sections hang off. */
const SETTINGS_ROUTE = "/docs/config";

/**
 * Walk app/docs for every page.tsx at any depth. This used to read one
 * directory level, which silently dropped app/docs/api/playground/page.tsx:
 * 19 of the 20 docs pages were compiled and the assistant knew nothing about
 * the playground. Any future nested route is now picked up automatically.
 */
export function listDocPages(dir, route = "/docs") {
  if (!existsSync(dir)) return [];
  const pages = [];
  const page = join(dir, "page.tsx");
  if (existsSync(page)) pages.push({ path: page, route });
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    pages.push(
      ...listDocPages(join(dir, entry.name), `${route}/${entry.name}`),
    );
  }
  return pages;
}

/**
 * The docs registry, flattened in reading order, with each page's section
 * and audience. Read from components/docs/docs-nav.ts so this file never keeps
 * a second list of pages: it used to, and the pages added after it was written
 * were titled by their folder name ("## account-security") and sorted last.
 */
export function readDocsNav(root, resolver = createResolver(root)) {
  const src = readFileSync(
    join(root, "components", "docs", "docs-nav.ts"),
    "utf8",
  );
  const marker = /export const DOCS_NAV: NavSection\[\] = \[/.exec(src);
  if (!marker)
    throw new Error("DOCS_NAV not found in components/docs/docs-nav.ts");
  const open = marker.index + marker[0].length - 1;
  const close = scanBalanced(src, open);
  const sections = evaluate(
    src.slice(open, close + 1),
    resolver.scopeFor(join(root, "components", "docs", "docs-nav.ts")),
  );
  if (!Array.isArray(sections)) throw new Error("DOCS_NAV could not be read");

  const pages = [];
  const visit = (items, section) => {
    for (const item of items ?? []) {
      pages.push({
        href: item.href,
        label: item.label,
        summary: item.summary,
        section: section.title,
        audience: section.audience,
        toc: item.toc,
      });
      visit(item.children, section);
    }
  };
  for (const section of sections) visit(section.items, section);
  for (const page of pages) {
    if (typeof page.href !== "string" || typeof page.label !== "string") {
      throw new Error(
        `DOCS_NAV has an entry with no href or label: ${JSON.stringify(page)}`,
      );
    }
  }
  return pages;
}

export function uiPathLabels(root) {
  const src = readFileSync(join(root, "lib", "docs", "ui-paths.ts"), "utf8");
  return new Map(
    [...src.matchAll(/"?([\w.]+)"?:\s*\{\s*segments:\s*\[([^\]]*)\]/g)].map(
      ([, key, segments]) => [
        key,
        [...segments.matchAll(/"([^"]+)"/g)]
          .map(([, label]) => label)
          .join(" > "),
      ],
    ),
  );
}

// Callout bodies used to be hard-sliced at 300 characters, which cut 20 of the
// 52 docs callouts off mid-word: the API page's Scopes callout ended at
// "returns 403 naming", losing the half of the sentence that tells the reader
// a 403 names the missing scope. The assistant then either invented the rest
// or dropped the caveat entirely. The longest real callout is 522 characters,
// so this is generous headroom, and anything past it is trimmed back to a
// sentence boundary instead of mid-word.
const CALLOUT_MAX_CHARS = 1200;

function clampCallout(text) {
  if (text.length <= CALLOUT_MAX_CHARS) return text;
  const cut = text.slice(0, CALLOUT_MAX_CHARS);
  const lastStop = Math.max(
    cut.lastIndexOf(". "),
    cut.lastIndexOf(".\n"),
    cut.lastIndexOf("! "),
    cut.lastIndexOf("? "),
  );
  return lastStop > CALLOUT_MAX_CHARS / 2
    ? cut.slice(0, lastStop + 1)
    : `${cut.trimEnd()}...`;
}

/** Paragraphs shorter than this are labels and captions, not something to answer from. */
const MIN_PARAGRAPH_CHARS = 31;

/** A bullet longer than this is split at a sentence boundary. */
const MAX_BULLET_CHARS = 600;

/**
 * One paragraph as bullets of at most MAX_BULLET_CHARS, cut only between
 * sentences. This used to drop any paragraph of 600 characters or more, which
 * is how 8 of the CLI page's 18 paragraphs never reached the assistant. A
 * single sentence longer than the limit stays whole: cutting inside it would
 * produce the truncated fragment this exists to avoid.
 */
export function splitParagraph(text, max = MAX_BULLET_CHARS) {
  if (text.length <= max) return [text];
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z0-9"'`(])/);
  const out = [];
  let current = "";
  for (const sentence of sentences) {
    if (current && current.length + 1 + sentence.length > max) {
      out.push(current);
      current = sentence;
    } else current = current ? `${current} ${sentence}` : sentence;
  }
  if (current) out.push(current);
  return out;
}

function textOf(value, ctx) {
  if (value instanceof JsxText) return stripJsx(value, ctx);
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return "";
}

const FEATURE_ARRAYS = [
  "platformFeatures",
  "apiCategories",
  "webhookFeatures",
  "rateLimitTiers",
  "architectureLayers",
  "developerTools",
  "configCategories",
  "selfHostingPaths",
  "selfHostingOptions",
];

const STRING_ARRAYS = [
  "principles",
  "rules",
  "requirements",
  "considerations",
  "commonTasks",
];

function normaliseParams(list, ctx) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((p) => p && typeof p === "object" && typeof p.name === "string")
    .map((p) => ({
      name: p.name,
      type: textOf(p.type, ctx),
      required: p.required === true,
      default: p.default === undefined ? undefined : textOf(p.default, ctx),
      description: textOf(p.description, ctx),
    }));
}

function normaliseEndpoint(e, ctx) {
  const notes = (Array.isArray(e.notes) ? e.notes : [])
    .map((n) =>
      n && typeof n === "object" && !(n instanceof JsxText)
        ? textOf(n.body, ctx)
        : textOf(n, ctx),
    )
    .filter(Boolean);
  const errors = (Array.isArray(e.errors) ? e.errors : [])
    .filter((er) => er && typeof er === "object")
    .map((er) => ({ code: er.code, description: textOf(er.description, ctx) }));
  return {
    method: textOf(e.method, ctx),
    path: textOf(e.path, ctx),
    title: textOf(e.title, ctx),
    id: textOf(e.id, ctx),
    successStatus:
      typeof e.successStatus === "number" ? e.successStatus : undefined,
    description: textOf(e.description, ctx),
    auth:
      e.auth instanceof JsxText || typeof e.auth === "string"
        ? textOf(e.auth, ctx)
        : e.auth === true,
    requestBody: typeof e.requestBody === "string" ? e.requestBody : undefined,
    responseExample:
      typeof e.responseExample === "string" ? e.responseExample : undefined,
    bodyParams: normaliseParams(e.bodyParams, ctx),
    pathParams: normaliseParams(e.pathParams, ctx),
    queryParams: normaliseParams(e.queryParams, ctx),
    notes,
    errors,
  };
}

export function extractFromPage(source, ctx, tableSnapshot) {
  const out = {
    hero: null,
    sections: [],
    callouts: [],
    codeTabs: [],
    codeBlocks: [],
    headings: [],
    paragraphs: [],
    endpoints: [],
    featureArrays: {},
    arrays: {},
    tables: { literal: [], generated: [] },
    problems: [],
  };
  const lenient = { ...ctx, placeholder: "<value>" };
  const decls = readDeclarations(source, { exported: false });
  const declared = (name) =>
    decls.has(name) ? evaluate(decls.get(name), lenient) : undefined;

  const hero = findElements(source, "DocsHero")[0];
  if (hero) {
    const a = readAttributes(hero.attrs, ctx);
    if (typeof a.title === "string") {
      out.hero = {
        title: a.title,
        description: typeof a.description === "string" ? a.description : "",
      };
    }
  }

  for (const el of findElements(source, "DocsSection")) {
    const a = readAttributes(el.attrs, ctx);
    if (typeof a.id === "string") {
      out.sections.push({
        id: a.id,
        title: typeof a.title === "string" ? a.title : a.id,
        body: el.body,
      });
    }
  }

  const calloutRanges = [];
  for (const el of findElements(source, "DocsCallout")) {
    calloutRanges.push([el.start, el.end]);
    const a = readAttributes(el.attrs, ctx);
    out.callouts.push({
      variant: typeof a.variant === "string" ? a.variant : "info",
      title: typeof a.title === "string" ? a.title : "Note",
      body: clampCallout(stripJsx(el.body, ctx)),
    });
  }

  for (const el of findElements(source, "DocsCodeTabs")) {
    const a = readAttributes(el.attrs, lenient);
    const tabs = (Array.isArray(a.tabs) ? a.tabs : [])
      .filter((t) => t && typeof t.code === "string")
      .map((t) => ({
        label: typeof t.label === "string" ? t.label : String(t.id ?? ""),
        language: typeof t.language === "string" ? t.language : "text",
        code: t.code,
      }));
    if (tabs.length) out.codeTabs.push(tabs);
  }

  for (const el of findElements(source, "CodeBlock")) {
    if (calloutRanges.some(([from, to]) => el.start >= from && el.end <= to))
      continue;
    const a = readAttributes(el.attrs, lenient);
    if (typeof a.code === "string") {
      out.codeBlocks.push({
        code: a.code,
        language: typeof a.language === "string" ? a.language : "text",
      });
    }
  }

  const seen = new Set();
  const addParagraph = (text) => {
    const t = text.replace(/\s+/g, " ").trim();
    if (t.length >= MIN_PARAGRAPH_CHARS && !/^[{<]/.test(t) && !seen.has(t)) {
      seen.add(t);
      out.paragraphs.push(...splitParagraph(t));
    }
  };
  // Text that names a list's row (`{entry.meaning}`) is not one paragraph but
  // one a row, so the list is written out whole, once, a row at a time.
  const listsWritten = new Set();
  const textOrRows = (el) => {
    const unresolved = new Set();
    const text = stripJsx(el.body, { ...ctx, unresolved });
    if (unresolved.size === 0) return text;
    const list = rowsAround(source, el, ctx);
    if (!list) {
      for (const expression of unresolved) ctx.unresolved?.add(expression);
      return text;
    }
    if (!listsWritten.has(list.index)) {
      listsWritten.add(list.index);
      // A row is one line, so its code sample is inline code, beside its label.
      for (const row of list.rows)
        addParagraph(stripJsx(row, ctx).replace(/```\w+\n|\n```(?!\w)/g, "`"));
    }
    return "";
  };

  const heading = new Set();
  for (const tag of ["h3", "h4"]) {
    for (const el of findElements(source, tag)) {
      const t = textOrRows(el).replace(/\s+/g, " ");
      if (t) heading.add(t);
    }
  }
  out.headings = [...heading];

  for (const el of findElements(source, "p")) addParagraph(textOrRows(el));

  const endpointDecl = declared("endpoints");
  if (Array.isArray(endpointDecl)) {
    out.endpoints = endpointDecl
      .filter(
        (e) => e && typeof e === "object" && (e.method || e.path || e.title),
      )
      .map((e) => normaliseEndpoint(e, ctx));
  }

  for (const name of FEATURE_ARRAYS) {
    const arr = declared(name);
    if (Array.isArray(arr) && arr.length) {
      out.featureArrays[name] = arr
        .filter((item) => item && typeof item === "object")
        .map((item) => ({
          title: textOf(item.title ?? item.name, ctx),
          description: textOf(item.description ?? item.desc, ctx),
        }));
    }
  }

  for (const name of STRING_ARRAYS) {
    const arr = declared(name);
    if (Array.isArray(arr)) {
      const strings = arr.filter((s) => typeof s === "string");
      if (strings.length) out.arrays[name] = strings;
    }
  }

  out.tables = extractDocsTables(source, ctx);
  out.problems.push(
    ...checkTables(
      ctx.route,
      out.tables,
      tableSnapshot.filter((t) => t.route === ctx.route),
      UNEXTRACTED_TABLES,
    ),
  );
  return out;
}

function renderParams(lines, title, params) {
  if (!params.length) return;
  lines.push(`- **${title}:**`);
  for (const p of params) {
    const extras = [
      p.required ? "required" : null,
      p.default !== undefined ? `default ${p.default}` : null,
    ].filter(Boolean);
    lines.push(
      `  - \`${p.name}\` (${p.type})${extras.length ? ` ${extras.join(", ")}` : ""}: ${p.description}`,
    );
  }
  lines.push("");
}

export function renderPage(route, label, extracted, tableSnapshot) {
  const lines = [`## ${label}`, `Route: ${route}`, ""];

  if (extracted.hero) {
    // The hero's title is the page's own name on almost every page, and a second
    // heading with the same text made the index list the page twice.
    if (extracted.hero.title.toLowerCase() !== label.toLowerCase()) {
      lines.push(`**${extracted.hero.title}**`);
    }
    if (extracted.hero.description) lines.push(extracted.hero.description);
    lines.push("");
  }

  if (extracted.sections.length) {
    lines.push("### Sections");
    for (const s of extracted.sections)
      lines.push(`- **${s.title}** (\`#${s.id}\`)`);
    lines.push("");
  }

  if (extracted.callouts.length) {
    lines.push("### Callouts");
    for (const c of extracted.callouts) {
      lines.push(`> **${c.variant.toUpperCase()}: ${c.title}**`);
      for (const line of c.body.split("\n"))
        lines.push(line ? `> ${line}` : ">");
      lines.push("");
    }
  }

  const tables = [
    ...extracted.tables.literal,
    ...tableSnapshot.filter((t) => t.route === route),
  ];
  if (tables.length) {
    lines.push("### Tables");
    tables.forEach((table, n) =>
      lines.push(...renderTable(table, `${label} table ${n + 1}`)),
    );
  }

  if (Object.keys(extracted.featureArrays).length) {
    lines.push("### Feature lists");
    for (const [name, arr] of Object.entries(extracted.featureArrays)) {
      lines.push(`#### ${name}`);
      for (const item of arr) {
        const title = item.title || "(untitled)";
        lines.push(
          item.description
            ? `- **${title}**: ${item.description.slice(0, 250)}`
            : `- ${title}`,
        );
      }
      lines.push("");
    }
  }

  if (Object.keys(extracted.arrays).length) {
    lines.push("### Lists");
    for (const [name, arr] of Object.entries(extracted.arrays)) {
      lines.push(`#### ${name}`);
      for (const s of arr) lines.push(`- ${s}`);
      lines.push("");
    }
  }

  if (extracted.endpoints.length) {
    lines.push("### Endpoints");
    for (const e of extracted.endpoints) {
      lines.push(`#### \`${e.method || "?"} ${e.path || "/"}\`: ${e.title}`);
      if (e.description) lines.push(e.description);
      lines.push("");
      if (e.auth === true) lines.push("- **Auth required:** yes");
      else if (e.auth) lines.push(`- **Auth:** ${e.auth}`);
      if (e.requestBody)
        lines.push("- **Request body:**", fence("json", e.requestBody), "");
      if (e.responseExample)
        lines.push(
          `- **Response (${e.successStatus ?? 200}):**`,
          fence("json", e.responseExample),
          "",
        );
      renderParams(lines, "Path parameters", e.pathParams);
      renderParams(lines, "Query parameters", e.queryParams);
      renderParams(lines, "Body parameters", e.bodyParams);
      if (e.notes.length) {
        lines.push("- **Notes:**");
        for (const n of e.notes) lines.push(`  - ${n}`);
        lines.push("");
      }
      if (e.errors.length) {
        lines.push("- **Errors:**");
        for (const er of e.errors)
          lines.push(`  - \`${er.code}\`: ${er.description}`);
        lines.push("");
      }
    }
  }

  if (extracted.codeTabs.length) {
    lines.push("### Code tabs");
    for (const tabs of extracted.codeTabs) {
      for (const t of tabs)
        lines.push(
          `**${t.label}** (${t.language}):`,
          fence(t.language, t.code),
          "",
        );
    }
  }

  if (extracted.headings.length) {
    lines.push("### Headings");
    for (const h of extracted.headings.slice(0, 25)) lines.push(`- ${h}`);
    lines.push("");
  }

  if (extracted.paragraphs.length) {
    lines.push("### Notes");
    for (const p of extracted.paragraphs) lines.push(`- ${p}`);
    lines.push("");
  }

  if (extracted.codeBlocks.length) {
    lines.push("### Code examples");
    for (const c of extracted.codeBlocks.slice(0, 8))
      lines.push(fence(c.language, c.code), "");
  }

  return lines;
}

const SEARCH_TEXT_CHARS = 280;

function searchText(text) {
  const flat = text
    .replaceAll(APP_URL_PLACEHOLDER, "your instance's URL")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (flat.length <= SEARCH_TEXT_CHARS) return flat;
  const cut = flat.slice(0, SEARCH_TEXT_CHARS);
  return `${cut.slice(0, cut.lastIndexOf(" "))}...`;
}

/** One record per page and per table-of-contents anchor, in the shape DocsSearch reads. */
function searchRecords(navPage, extracted, ctx, toc) {
  const base = {
    page: navPage.label,
    section: navPage.section,
    audience: navPage.audience,
  };
  const records = [
    {
      ...base,
      href: navPage.href,
      text: searchText(
        [navPage.summary, extracted.hero?.description]
          .filter(Boolean)
          .join(" "),
      ),
    },
  ];
  for (const entry of toc) {
    const section = extracted.sections.find((s) => s.id === entry.id);
    const endpoint = extracted.endpoints.find((e) => e.id === entry.id);
    const text = section
      ? searchText(stripJsx(section.body, ctx))
      : endpoint
        ? searchText(
            `${endpoint.method} ${endpoint.path}. ${endpoint.description}`,
          )
        : "";
    records.push({
      ...base,
      href: `${navPage.href}#${entry.id}`,
      heading: entry.label,
      ...(text ? { text } : {}),
    });
  }
  return records;
}

/** What a page's expressions can name: its own scope, under the snapshot's values for it. */
export function pageScope(resolver, page, { labels, values, unresolved }) {
  const { lookup } = resolver.scopeFor(page.disk.path);
  const known = values[page.href] ?? {};
  return resolver.scopeFor(page.disk.path, {
    lookup: (name) => known[name] ?? lookup(name),
    uiPathLabels: labels,
    unresolved,
    route: page.href,
  });
}

/**
 * Compile every docs page. Pure: reads sources, returns the files' contents
 * and the problems found, writes nothing, so a test can call it.
 */
export function compileDocs({
  root = ROOT,
  snapshotPath = TABLE_SNAPSHOT,
} = {}) {
  const resolver = createResolver(root);
  const labels = uiPathLabels(root);
  const nav = readDocsNav(root, resolver);
  const snapshot = loadTableSnapshot(snapshotPath);
  const endpointSnapshot = loadEndpointSnapshot(snapshotPath);
  const values = loadValueSnapshot(snapshotPath);
  const problems = [];
  const unresolved = new Map();

  const onDisk = new Map(
    listDocPages(join(root, "app", "docs")).map((p) => [p.route, p]),
  );
  const navHrefs = new Set(nav.map((p) => p.href));
  const ordered = [
    ...nav.map((p) => ({ ...p, disk: onDisk.get(p.href) })),
    ...[...onDisk.keys()]
      .filter((route) => !navHrefs.has(route))
      .sort()
      .map((route) => ({
        href: route,
        label: route.replace(/^\/docs\//, ""),
        section: "Docs",
        audience: "shared",
        summary: "",
        disk: onDisk.get(route),
      })),
  ];

  // The floor is the registry itself: a page that is in the nav but has no
  // file, or no readable content, would otherwise vanish and the build stay green.
  if (nav.length === 0) problems.push("DOCS_NAV lists no pages.");
  if (onDisk.size < nav.length) {
    problems.push(
      `app/docs has ${onDisk.size} pages but DOCS_NAV lists ${nav.length}. A page was renamed, moved or deleted.`,
    );
  }
  for (const route of onDisk.keys()) {
    if (!navHrefs.has(route))
      console.warn(
        `[compile-docs-knowledge] ${route} has a page but no DOCS_NAV entry; it is listed after the registered pages.`,
      );
  }

  const out = [
    "# VulnRadar Public Docs: AI Knowledge",
    "",
    `_Auto-compiled from \`app/docs/*/page.tsx\`._`,
    "",
    "This file is consumed by the AI system prompt at runtime so the",
    "assistant can answer questions about every public docs page. Edit",
    "the source pages; this file regenerates on `npm run build` and",
    "`npm run dev`.",
    "",
    "Extraction covers: DocsHero, DocsSection, DocsCallout,",
    "DocsCodeTabs, CodeBlock, DocsTable, EndpointCard (typed endpoints array),",
    "Feature[] arrays (platformFeatures, apiCategories, etc.), TOC",
    "headings, prose paragraphs, and every setting in the settings registry.",
    "",
    "---",
    "",
  ];

  const records = [];
  const summary = [];
  for (const page of ordered) {
    if (!page.disk) {
      problems.push(
        `${page.href} is in DOCS_NAV but app/docs has no page for it.`,
      );
      continue;
    }
    const source = inlineMessages(readFileSync(page.disk.path, "utf8"), root);
    const ctx = pageScope(resolver, page, {
      labels,
      values,
      unresolved: new Set(),
    });
    const extracted = extractFromPage(source, ctx, snapshot);
    if (extracted.endpoints.length === 0) {
      extracted.endpoints = endpointSnapshot
        .filter((e) => e.route === page.href)
        .map(({ route: _route, ...endpoint }) => endpoint);
    }
    problems.push(...extracted.problems);
    const browserOnly = BROWSER_ONLY_EXPRESSIONS.get(page.href);
    const unread = [...ctx.unresolved].filter((e) => !browserOnly?.has(e));
    if (unread.length) unresolved.set(page.href, unread);
    if (!extracted.hero && extracted.sections.length === 0) {
      problems.push(
        `${page.href}: no hero and no sections were read, so the page would be empty in the knowledge file.`,
      );
    }

    const lines = renderPage(page.href, page.label, extracted, snapshot);
    if (page.href === SETTINGS_ROUTE) {
      lines.push(...renderSettings(root, resolver).lines);
    }
    out.push(lines.join("\n"));
    records.push(...searchRecords(page, extracted, ctx, page.toc ?? []));
    summary.push({
      route: page.href,
      sections: extracted.sections.length,
      callouts: extracted.callouts.length,
      tables:
        extracted.tables.literal.length +
        snapshot.filter((t) => t.route === page.href).length,
      endpoints: extracted.endpoints.length,
      paragraphs: extracted.paragraphs.length,
    });
  }

  const markdown = `${out.join("\n")}\n`;
  for (const bad of leftoverTokens(markdown)) {
    problems.push(
      `an unresolved template token reached the knowledge file: ${bad}`,
    );
  }

  return {
    markdown,
    searchIndex: `[\n${records.map((r) => JSON.stringify(r)).join(",\n")}\n]\n`,
    pages: ordered.filter((p) => p.disk),
    summary,
    problems,
    unresolved,
  };
}

function build() {
  const result = compileDocs();
  if (result.problems.length) {
    for (const problem of result.problems)
      console.error(`[compile-docs-knowledge] ${problem}`);
    process.exit(1);
  }

  const newestPage = result.pages
    .map((p) => statSync(p.disk.path).mtimeMs)
    .reduce((a, b) => Math.max(a, b), 0);

  // replaceOutput returns the previous output's mtime, read before it writes.
  // This block used to stat after the write, so the mtime was always "now",
  // daysStale was always negative and the warning could never fire. It is a
  // working-tree signal only: git does not record mtimes, so on a fresh clone
  // (CI, the Docker build) every file carries the checkout time and this stays
  // quiet.
  const previousMtime = replaceOutput(OUTPUT, result.markdown);
  replaceOutput(SEARCH_INDEX_OUTPUT, result.searchIndex);
  console.log(
    `[compile-docs-knowledge] wrote ${relative(ROOT, OUTPUT)} (${result.pages.length} pages, ${result.markdown.length} bytes) and ${relative(ROOT, SEARCH_INDEX_OUTPUT)}`,
  );
  for (const [route, names] of result.unresolved) {
    console.warn(
      `[compile-docs-knowledge] ${route}: left out ${names.length} expression(s) it could not evaluate: ${names.map((n) => n.slice(0, 70)).join("; ")}`,
    );
  }

  const daysStale = (newestPage - previousMtime) / 86400000;
  if (daysStale > 30) {
    console.warn(
      `[compile-docs-knowledge] NOTE: docs had been edited ${Math.round(daysStale)} days after the previous knowledge file. This run refreshed it.`,
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  build();
