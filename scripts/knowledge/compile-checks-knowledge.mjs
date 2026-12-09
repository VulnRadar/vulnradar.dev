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
import { execFileSync } from "node:child_process";
import { dirname, join, resolve as pathResolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collectPageIds, renderPageIdsModule } from "./check-page-ids.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = pathResolve(__dirname, "..", "..");
const CHECKS_DIR = join(ROOT, "lib", "scanner", "checks-data");
const PAGE_CHECKS_DIR = join(ROOT, "lib", "scanner", "checks", "page-checks");
const STATS_OUTPUT = join(ROOT, "lib", "config", "check-stats.generated.ts");
const PAGE_IDS_OUTPUT = join(ROOT, "lib", "seo", "check-page-ids.generated.ts");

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

// ── Sitemap <lastmod> source dates ────────────────────────────────────────
//
// app/sitemap.ts used to stamp one build timestamp on all ~820 URLs, so every
// deploy told crawlers that the whole site changed at the same instant.
// Google only uses lastmod when it is consistently accurate and ignores the
// field site-wide otherwise, so the field was worse than absent. The real
// modification date of a per-check page is the last commit that touched its
// category JSON, which is what these two functions read.
//
// Two environments cannot produce that date and must NOT overwrite it:
//
//  - A shallow clone. actions/checkout defaults to fetch-depth 1, where
//    `git log` sees a single commit and reports the checkout date for every
//    file, which would reintroduce the exact "everything changed at once"
//    problem AND fail CI's regenerate-and-diff drift gate on every run.
//  - The Docker build, which copies the source without .git (and whose
//    builder image has no git binary at all).
//
// Both keep whatever dates are already committed in check-stats.generated.ts.
function gitHistoryAvailable() {
  try {
    const shallow = execFileSync(
      "git",
      ["rev-parse", "--is-shallow-repository"],
      {
        cwd: ROOT,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      },
    ).trim();
    return shallow === "false";
  } catch {
    return false;
  }
}

/** The `{ category: "YYYY-MM-DD" }` map already committed to the stats file. */
function committedCategoryDates() {
  let src;
  try {
    src = readFileSync(STATS_OUTPUT, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
  const block = src.match(
    /CHECK_CATEGORY_LAST_MODIFIED[^=]*=\s*\{([\s\S]*?)\n\};/,
  );
  if (!block) return {};
  const out = {};
  // Keys are emitted quoted only where they have to be (see quoteKey below),
  // so both forms have to parse back out.
  for (const [, quoted, bare, date] of block[1].matchAll(
    /(?:"([^"]+)"|([A-Za-z_$][\w$]*)):\s*"(\d{4}-\d{2}-\d{2})"/g,
  )) {
    out[quoted ?? bare] = date;
  }
  return out;
}

// Prettier's default quoteProps is "as-needed" and CI runs `format:check`, so
// the emitted object literal has to already be in the shape Prettier would
// produce: bare keys where they are valid identifiers, quoted where they are
// not ("client-side", "vibe-code"). Emitting them all quoted made the
// generated file fail formatting the moment it was regenerated.
function quoteKey(key) {
  return /^[A-Za-z_$][\w$]*$/.test(key) ? key : `"${key}"`;
}

function categoryLastModified(categories) {
  const committed = committedCategoryDates();
  if (!gitHistoryAvailable()) return committed;

  const out = {};
  for (const cat of categories) {
    const relative = `lib/scanner/checks-data/${cat}.json`;
    let dirty = false;
    let committedDate = "";
    try {
      // A category edited but not yet committed would otherwise be stamped
      // with its PREVIOUS commit date, which is wrong the moment the edit
      // lands. Today's date is what that commit will carry, and the `%cI`
      // below is the committer's LOCAL date, so this has to be the local date
      // too: the UTC date runs a day ahead for hours of every evening west of
      // UTC, and the drift gate then disagrees with a commit made that evening.
      dirty =
        execFileSync("git", ["status", "--porcelain", "--", relative], {
          cwd: ROOT,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim().length > 0;
      committedDate = execFileSync(
        "git",
        ["log", "-1", "--format=%cI", "--", relative],
        { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      )
        .trim()
        .slice(0, 10);
    } catch {
      // Leave both at their defaults; the fallbacks below cover it.
    }

    const date = dirty
      ? new Date().toLocaleDateString("sv-SE")
      : committedDate || committed[cat];
    // A category with no commit and no previously recorded date is left out
    // rather than given an invented one: lib/seo/routes.ts falls back to the
    // build timestamp for any route with no source date.
    if (date) out[cat] = date;
  }
  return out;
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
  const exactCheckCount = totalChecks + pageCheckCount - documentedPageChecks;
  const roundedLabel = roundDownForLabel(exactCheckCount);
  const lastModified = categoryLastModified(files);
  const statsLines = [
    "// AUTO-GENERATED by scripts/knowledge/compile-checks-knowledge.mjs -- do not hand-edit.",
    "// Regenerated on every `npm run build` / `npm run dev` (prebuild/predev hooks).",
    "",
    `export const EXACT_LEGACY_CHECK_COUNT = ${totalChecks};`,
    `export const EXACT_PAGE_CHECK_COUNT = ${pageCheckCount};`,
    `export const EXACT_CHECK_COUNT = ${exactCheckCount};`,
    `export const EXACT_CHECK_CATEGORY_COUNT = ${files.length};`,
    `export const GENERATED_CHECKS_LABEL = "${roundedLabel}+";`,
    "",
    "/**",
    " * Last commit date of each `lib/scanner/checks-data/<category>.json`, used",
    " * as the sitemap <lastmod> for that category's per-check pages. A category",
    " * missing here has no recorded source date and falls back to the build",
    " * timestamp in lib/seo/routes.ts.",
    " */",
    "export const CHECK_CATEGORY_LAST_MODIFIED: Record<string, string> = {",
    ...Object.keys(lastModified)
      .sort()
      .map((cat) => `  ${quoteKey(cat)}: "${lastModified[cat]}",`),
    "};",
    "",
  ];
  writeFileSync(STATS_OUTPUT, statsLines.join("\n"), "utf8");
  console.log(
    `[compile-checks-knowledge] wrote ${STATS_OUTPUT.replace(ROOT + "\\", "")} (EXACT_CHECK_COUNT=${exactCheckCount}, label=${roundedLabel}+)`,
  );

  const pageIds = collectPageIds(byCategory);
  writeFileSync(PAGE_IDS_OUTPUT, renderPageIdsModule(pageIds), "utf8");
  console.log(
    `[compile-checks-knowledge] wrote ${PAGE_IDS_OUTPUT.replace(ROOT + "\\", "")} (${pageIds.ids.length} page ids)`,
  );
}

await build();
