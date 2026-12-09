// The date each indexable page last changed, for the sitemap's <lastmod> and
// the check page's dateModified.
//
// The date used to be the last git commit of a check's category file, so
// editing one check redated a whole category, and a shallow clone or the Docker
// build (no .git) could not produce it at all. Here every page gets a hash of
// what it renders from data, kept in a committed map beside its date. A date
// moves to the compile date only when the hash changes, so the map reproduces
// byte for byte anywhere and needs neither git nor a clock for an unchanged
// page. No generation timestamp is stored.
//
// Keys: a check id, or a path starting with "/". An id never starts with a
// slash, so the two kinds cannot collide.

import { createHash } from "node:crypto";

/** JSON with object keys sorted, so key order in the source cannot change a hash. */
export function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export function hashOf(value) {
  return createHash("sha256")
    .update(stableJson(value))
    .digest("hex")
    .slice(0, 16);
}

/**
 * Source text with CRLF folded to LF (a Windows checkout would otherwise hash
 * differently from CI) and whole-line comments dropped, so a comment edit does
 * not redate a page.
 */
export function code(source) {
  return source
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join("\n");
}

/**
 * The body of `key: {` inside the object literal that follows `after`, taken
 * from the line that opens it to the line that closes it at the same
 * indentation. Reading TypeScript as text, the way compile-legal-knowledge.mjs
 * reads config-values.ts.
 */
export function objectEntry(source, after, key) {
  const text = source.replace(/\r\n/g, "\n");
  const from = text.indexOf(after);
  if (from < 0) throw new Error(`"${after}" not found`);
  const rest = text.slice(from);
  const open = new RegExp(`^( *)(?:"${key}"|${key}):\\s*\\{\\n`, "m").exec(
    rest,
  );
  if (!open) throw new Error(`no entry "${key}" after "${after}"`);
  const body = rest.slice(open.index + open[0].length);
  const close = body.indexOf(`\n${open[1]}}`);
  if (close < 0) throw new Error(`entry "${key}" is not closed`);
  return code(body.slice(0, close));
}

/** The fields of a documented check that its page renders. */
const CHECK_FIELDS = [
  "id",
  "title",
  "category",
  "severity",
  "description",
  "riskImpact",
  "explanation",
  "fixSteps",
  "codeExamples",
  "references",
  "cwe",
  "owasp",
  "seoDescription",
  "shortTitle",
];

export function checkHash(check) {
  return hashOf(Object.fromEntries(CHECK_FIELDS.map((f) => [f, check[f]])));
}

const listed = (check) => [check.id, check.title, check.severity];

/**
 * /checks/category/<category>: each listed check's id, title, severity and
 * description, the category's heading and intro (CATEGORY_SEO), and its label.
 * The FAQ is built from those.
 */
export function categoryHash(checks, seoEntry, metaEntry) {
  return hashOf({
    checks: checks.map((c) => [...listed(c), c.description]),
    seoEntry,
    metaEntry,
  });
}

/** /checks: every check's id, title and severity, and each category's label and blurb. */
export function checksIndexHash(checksByCategory, categoryMetaSource) {
  return hashOf({
    checks: Object.keys(checksByCategory)
      .sort()
      .map((cat) => [cat, checksByCategory[cat].map(listed)]),
    meta: code(categoryMetaSource),
  });
}

const STRING = '("(?:[^"\\\\]|\\\\.)*"|`(?:[^`\\\\]|\\\\.)*`)';

/**
 * One competitor entry of lib/seo/alternatives.ts, from its `{` to its `},`.
 * @returns {Record<string, string>} keyed by slug
 */
export function alternativeEntries(source) {
  const text = source.replace(/\r\n/g, "\n");
  const entries = {};
  for (const open of text.matchAll(/^ {2}\{\n/gm)) {
    const body = text.slice(open.index);
    const entry = body.slice(0, body.indexOf("\n  },\n"));
    // A comment may sit between the brace and the slug.
    const slug = /^ {4}slug: "([^"]+)"/m.exec(entry)?.[1];
    if (slug) entries[slug] = code(entry);
  }
  return entries;
}

/** What every comparison page renders besides its own entry: the shared answers. */
export function alternativesShared(source) {
  const text = source.replace(/\r\n/g, "\n");
  const between = (start, end) => {
    const from = text.indexOf(start);
    return code(text.slice(from, text.indexOf(end, from)));
  };
  return [
    between("const VR = {", "\n};"),
    between("export const AGENTIC_PENTEST_FAQ", "\n};"),
  ];
}

/** /alternatives/<slug>: its entry plus the shared answers. */
export function alternativeHash(entry, shared) {
  return hashOf({ entry, shared });
}

/**
 * /alternatives renders each entry's name, category, summary and the "Pricing
 * model" row's answer. An entry that builds one of those with something other
 * than a plain string is hashed whole, so a change cannot be missed.
 */
export function alternativesIndexHash(entries, shared) {
  const field = (entry, name) =>
    new RegExp(`^ {4}${name}:\\s*${STRING}`, "m").exec(entry)?.[1];
  const pricing = (entry) =>
    new RegExp(`feature: "Pricing model",[\\s\\S]*?\\bthem:\\s*${STRING}`).exec(
      entry,
    )?.[1];
  return hashOf({
    entries: Object.keys(entries).map((slug) => {
      const entry = entries[slug];
      const fields = [
        field(entry, "name"),
        field(entry, "category"),
        field(entry, "summary"),
        pricing(entry),
      ];
      return [slug, fields.includes(undefined) ? entry : fields];
    }),
    shared,
  });
}

/**
 * The next map: an entry keeps its date while its hash is unchanged and takes
 * `today` when the hash differs or the entry is new. Entries whose page no
 * longer exists are dropped.
 * @param {Record<string, string>} hashes
 * @param {Record<string, { hash: string, lastModified: string }>} previous
 * @param {string} today
 * @returns {Record<string, { hash: string, lastModified: string }>}
 */
export function buildLastModifiedMap(hashes, previous, today) {
  const out = {};
  for (const key of Object.keys(hashes).sort()) {
    const before = previous[key];
    out[key] = {
      hash: hashes[key],
      lastModified:
        before && before.hash === hashes[key] ? before.lastModified : today,
    };
  }
  return out;
}
