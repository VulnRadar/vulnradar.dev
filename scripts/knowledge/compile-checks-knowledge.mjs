#!/usr/bin/env node
// Count the scanner's checks and write the two generated modules that
// carry the counts and the per-check page ids.
//
// Reads lib/scanner/checks-data/<category>.json and emits
// lib/config/check-stats.generated.ts and lib/seo/check-page-ids.generated.ts.
// It no longer writes a knowledge file: the chat finds checks through
// find_checks and get_check, which read the scanner registry directly
// (lib/ai/chat/check-search.ts), so the 1 MB markdown dump and its compact
// index had no reader left.
//
// Run: `node scripts/knowledge/compile-checks-knowledge.mjs`
// Auto-run: hooked as prebuild + predev in package.json.

import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectPageIds, renderPageIdsModule } from "./check-page-ids.mjs";
import { packCheckSources, packFiles } from "./pack-checks.mjs";
import { splitChecks } from "./check-evidence-split.mjs";
import {
  alternativeEntries,
  alternativeHash,
  alternativesIndexHash,
  alternativesShared,
  buildLastModifiedMap,
  categoryHash,
  checkHash,
  checksIndexHash,
  code,
  hashOf,
  objectEntry,
} from "./seo-last-modified.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
// A test points this at a copy of the inputs, so it never rewrites the real
// generated files and the script still resolves its packages from here.
const ROOT = process.env.CHECKS_COMPILE_ROOT
  ? pathResolve(process.env.CHECKS_COMPILE_ROOT)
  : pathResolve(__dirname, "..", "..");
const CHECKS_DIR = join(ROOT, "lib", "scanner", "checks-data");
const PAGE_CHECKS_DIR = join(ROOT, "lib", "scanner", "checks", "page-checks");
const PACKS_DIR = join(ROOT, "lib", "scanner", "packs");
const STATS_OUTPUT = join(ROOT, "lib", "config", "check-stats.generated.ts");
const PAGE_IDS_OUTPUT = join(ROOT, "lib", "seo", "check-page-ids.generated.ts");
const LAST_MODIFIED_OUTPUT = join(
  ROOT,
  "lib",
  "seo",
  "checks-last-modified.generated.json",
);

// Floor assertions. A checks-data category that stops parsing, gets renamed or
// is deleted used to shrink the compiled knowledge silently: the build stayed
// green and the assistant simply stopped knowing an entire check category
// existed. These turn that into a failed build. The category floor is exact
// because losing a whole file is the failure being guarded against; the check
// floor sits a little under the current total so removing an individual check
// stays routine. Raise both when the real numbers grow.
const MIN_CHECK_CATEGORIES = 18;
const MIN_TOTAL_CHECKS = 740;

// Rounds an exact check count down to a clean, never-overclaiming marketing
// number -- 795 -> 795 (already a multiple of 5), 793 -> 790. Used for the
// "N+ CHECKS" label baked into config, so a check added or removed can never
// leave it claiming more than the build actually has.
function roundDownForLabel(n) {
  return Math.floor(n / 5) * 5;
}

// Lists `id: "..."` occurrences across the page-checks/*.ts source files --
// that architecture declares its metadata inline instead of a JSON file, so
// there's no array to read here, just a grep-style scan.
function pageCheckIds() {
  if (!existsSync(PAGE_CHECKS_DIR)) return [];
  const files = readdirSync(PAGE_CHECKS_DIR, { withFileTypes: true }).filter(
    (d) => d.isFile() && d.name.endsWith(".ts") && d.name !== "index.ts",
  );
  const ids = [];
  for (const f of files) {
    const src = readFileSync(join(PAGE_CHECKS_DIR, f.name), "utf8");
    for (const m of src.matchAll(/\bid:\s*["']([^"']*)["']/g)) ids.push(m[1]);
  }
  return ids;
}

// The README cannot import a constant, so the one paragraph that states the
// count sits between two markers and is rewritten here on every build.
// tests/repo/public-counts.test.ts fails on any other count in the README.
function writeReadmeCounts(label, deterministic, heuristic) {
  const path = join(ROOT, "README.md");
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return;
    throw err;
  }
  const start = "<!-- checks-count:start -->";
  const end = "<!-- checks-count:end -->";
  const from = text.indexOf(start);
  const to = text.indexOf(end);
  if (from === -1 || to === -1) return;
  const block = `${start}\n\n${label}+ checks: ${deterministic} deterministic, ${heuristic} heuristic. A deterministic check reads a\nfact from the response (a header, a cookie flag, a certificate, a file that\ncame back); a heuristic check matches a pattern that usually means the problem\nand says so in its confidence. The split and the rule behind it are generated\nfrom the scanner's own check definitions on every build.\n\n`;
  writeFileSync(path, text.slice(0, from) + block + text.slice(to), "utf8");
}

// The opt-in active probes, read from the catalog the scan form and the API
// share: the `id:` lines inside both option lists ACTIVE_PROBE_IDS spreads.
function activeProbeIds() {
  const src = readFileSync(
    join(ROOT, "lib", "scanner", "active-probe-catalog.ts"),
    "utf8",
  );
  return ["ACTIVE_PROBE_OPTIONS: ", "API_QUALITY_PROBE_OPTIONS: "].flatMap(
    (name) => {
      const block = src.slice(src.indexOf(name));
      return [
        ...block
          .slice(0, block.indexOf("\n];"))
          .matchAll(/^\s+id:\s*"([^"]+)"/gm),
      ];
    },
  );
}

// Returns { data } or { error }. It used to swallow the parse error and hand
// back null, which the caller turned into a console.warn and a `continue`: an
// entire check category could stop parsing and the build would still succeed
// with that category missing from the AI's knowledge.
function readJson(path) {
  try {
    return { data: JSON.parse(readFileSync(path, "utf8")) };
  } catch (err) {
    return { error: err.message };
  }
}

// The sitemap's lastmod and a check page's dateModified. See
// seo-last-modified.mjs for why this is a hash map and not git.
function writeLastModified(byCategory, packChecks) {
  const read = (...parts) => readFileSync(join(ROOT, ...parts), "utf8");
  const contentSource = read("lib", "seo", "checks-content.ts");
  const metaSource = read("lib", "scanner", "category-meta.ts");
  const alternativesSource = read("lib", "seo", "alternatives.ts");

  // Disabled duplicates have no page (lib/seo/checks-content.ts).
  const documented = Object.fromEntries(
    Object.entries(byCategory).map(([cat, checks]) => [
      cat,
      checks.filter((c) => !c.title.includes("(disabled duplicate)")),
    ]),
  );

  // A pack check's page hashes the source of the object that declares it,
  // since its fields are TypeScript this script cannot evaluate. The pages
  // that list checks fold in every pack check, so they move when one does.
  // shortcut: a category page also moves for a pack check in another
  // category, and a change to a helper a pack spreads into its checks moves
  // nothing; read the packs as data here if either starts to matter.
  const packsHash = packChecks.length
    ? hashOf(packChecks.map((c) => [c.id, code(c.source)]))
    : null;
  const withPacks = (hash) => (packsHash ? hashOf([hash, packsHash]) : hash);

  const hashes = {
    "/checks": withPacks(checksIndexHash(documented, metaSource)),
  };
  for (const [cat, checks] of Object.entries(documented)) {
    for (const check of checks) hashes[check.id] = checkHash(check);
    hashes[`/checks/category/${cat}`] = withPacks(
      categoryHash(
        checks,
        objectEntry(contentSource, "export const CATEGORY_SEO", cat),
        objectEntry(metaSource, "export const CATEGORY_META", cat),
      ),
    );
  }
  for (const check of packChecks) hashes[check.id] = hashOf(code(check.source));
  const entries = alternativeEntries(alternativesSource);
  const shared = alternativesShared(alternativesSource);
  hashes["/alternatives"] = alternativesIndexHash(entries, shared);
  for (const [slug, entry] of Object.entries(entries)) {
    hashes[`/alternatives/${slug}`] = alternativeHash(entry, shared);
  }

  let previous = {};
  try {
    previous = JSON.parse(readFileSync(LAST_MODIFIED_OUTPUT, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  // The local date, like the commit date it replaces: the UTC date runs a day
  // ahead for hours of every evening west of UTC.
  const today = new Date().toLocaleDateString("sv-SE");
  const map = buildLastModifiedMap(hashes, previous, today);
  writeFileSync(
    LAST_MODIFIED_OUTPUT,
    `${JSON.stringify(map, null, 2)}\n`,
    "utf8",
  );
  console.log(
    `[compile-checks-knowledge] wrote ${LAST_MODIFIED_OUTPUT.replace(ROOT + "\\", "")} (${Object.keys(map).length} pages)`,
  );
}

async function build() {
  if (!existsSync(CHECKS_DIR)) {
    console.error("[compile-checks-knowledge] not found:", CHECKS_DIR);
    process.exit(1);
  }
  const files = readdirSync(CHECKS_DIR, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith(".json"))
    .map((d) => d.name.replace(/\.json$/, ""))
    .filter((name) => name !== "_schema")
    .sort();

  if (files.length < MIN_CHECK_CATEGORIES) {
    console.error(
      `[compile-checks-knowledge] found only ${files.length} check categories, expected at least ${MIN_CHECK_CATEGORIES}. A checks-data file was renamed or deleted; fix it or lower MIN_CHECK_CATEGORIES deliberately.`,
    );
    process.exit(1);
  }

  const byCategory = {};
  let totalChecks = 0;

  for (const cat of files) {
    const read = readJson(join(CHECKS_DIR, `${cat}.json`));
    if (read.error) {
      console.error(
        `[compile-checks-knowledge] ${cat}.json failed to parse: ${read.error}`,
      );
      process.exit(1);
    }
    const arr = read.data;
    if (!Array.isArray(arr)) {
      console.error(
        `[compile-checks-knowledge] ${cat}.json is not an array. Every checks-data file must be a JSON array of checks.`,
      );
      process.exit(1);
    }
    byCategory[cat] = arr;
    totalChecks += arr.length;
  }

  if (totalChecks < MIN_TOTAL_CHECKS) {
    console.error(
      `[compile-checks-knowledge] compiled only ${totalChecks} checks, expected at least ${MIN_TOTAL_CHECKS}. A category shrank unexpectedly; fix it or lower MIN_TOTAL_CHECKS deliberately.`,
    );
    process.exit(1);
  }

  // ── Exact-count constants for docs pages ──────────────────────────────
  // Regenerated on every build/dev start (see package.json's prebuild/predev
  // hooks) so a page importing these never needs a manual edit when a check
  // is added, removed, or a category changes. The marketing "N+" label is
  // ALSO regenerated here (see roundDownForLabel above) -- config-values.ts's
  // CONFIG_TOTAL_CHECKS_LABEL defaults to it, so it can't silently go stale
  // relative to the real check count the way a hand-typed "750+" eventually did.
  const pageIdList = pageCheckIds();
  const pageCheckCount = pageIdList.length;
  // A checks-data entry filed under a PageCheck's own id is that check's
  // write-up, not a second check, so it is counted once.
  const pageIdSet = new Set(pageIdList);
  const documentedPageChecks = Object.values(byCategory)
    .flat()
    .filter((c) => pageIdSet.has(c.id)).length;
  // A pack check is its own write-up: the registry refuses one whose id is
  // also a checks-data entry, so each is one more check.
  const packChecks = packCheckSources(PACKS_DIR);
  const packIds = packChecks.map((c) => c.id);
  const exactCheckCount =
    totalChecks + pageCheckCount - documentedPageChecks + packIds.length;
  const roundedLabel =
    roundDownForLabel(exactCheckCount).toLocaleString("en-US");
  const { deterministic, heuristic, total, unresolved } = splitChecks({
    root: ROOT,
    legacy: Object.values(byCategory).flat(),
    codeFiles: [
      ...readdirSync(PAGE_CHECKS_DIR)
        .filter((n) => n.endsWith(".ts") && n !== "index.ts")
        .map((n) => join(PAGE_CHECKS_DIR, n)),
      ...packFiles(PACKS_DIR).map((n) => join(PACKS_DIR, n)),
    ].map((path) => ({ name: path, source: readFileSync(path, "utf8") })),
  });
  if (unresolved.length || total !== exactCheckCount) {
    console.error(
      `[compile-checks-knowledge] the deterministic/heuristic split covers ${total} checks of ${exactCheckCount}; unclassified: ${unresolved.join(", ") || "none"}`,
    );
    process.exit(1);
  }
  const activeProbeCount = activeProbeIds().length;
  const statsLines = [
    "// AUTO-GENERATED by scripts/knowledge/compile-checks-knowledge.mjs -- do not hand-edit.",
    "// Regenerated on every `npm run build` / `npm run dev` (prebuild/predev hooks).",
    "",
    `export const EXACT_LEGACY_CHECK_COUNT = ${totalChecks};`,
    `export const EXACT_PAGE_CHECK_COUNT = ${pageCheckCount};`,
    `export const EXACT_CHECK_COUNT = ${exactCheckCount};`,
    `export const EXACT_CHECK_CATEGORY_COUNT = ${files.length};`,
    `export const EXACT_DETERMINISTIC_CHECK_COUNT = ${deterministic};`,
    `export const EXACT_HEURISTIC_CHECK_COUNT = ${heuristic};`,
    `export const ACTIVE_PROBE_COUNT = ${activeProbeCount};`,
    `export const GENERATED_CHECKS_LABEL = "${roundedLabel}+";`,
    "",
  ];
  writeFileSync(STATS_OUTPUT, statsLines.join("\n"), "utf8");
  writeReadmeCounts(roundedLabel, deterministic, heuristic);
  console.log(
    `[compile-checks-knowledge] wrote ${STATS_OUTPUT.replace(ROOT + "\\", "")} (EXACT_CHECK_COUNT=${exactCheckCount}, label=${roundedLabel}+)`,
  );

  writeLastModified(byCategory, packChecks);

  // Every pack check has a /checks page (lib/seo/checks-content.ts).
  const pageIds = collectPageIds({
    ...byCategory,
    "check-packs": packIds.map((id) => ({ id })),
  });
  writeFileSync(PAGE_IDS_OUTPUT, renderPageIdsModule(pageIds), "utf8");
  console.log(
    `[compile-checks-knowledge] wrote ${PAGE_IDS_OUTPUT.replace(ROOT + "\\", "")} (${pageIds.ids.length} page ids)`,
  );
}

await build();
