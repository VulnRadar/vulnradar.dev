#!/usr/bin/env node
// Writes lib/docs/last-modified.generated.ts: the date each docs page was last
// edited, keyed by NavItem.source, read from `git log -1 --format=%aI`.
//
// The author date, not the committer date: a cherry-pick or a rebase keeps the
// first and rewrites the second, so the committer date would say a page changed
// on the day a branch was integrated.
//
// Not part of build:knowledge. The file records the date of the commit that
// changed a page, which that commit cannot contain, so a diff gate on it would
// fail every docs edit. The integrator runs this after a wave lands and commits
// the result, like lib/config/check-stats.generated.ts.
//
// A page with no history is left out, and a shallow clone writes nothing: every
// page in one would carry the date of the single commit it fetched, and a build
// date shown as an edit date is the thing this file exists to avoid.
//
// Run: `npm run docs:last-modified`

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const NAV = join("components", "docs", "docs-nav.ts");
const OUTPUT = join(ROOT, "lib", "docs", "last-modified.generated.ts");

/** Every registry entry's `source`, in reading order, without duplicates. */
export function navSources(navSource) {
  const found = [...navSource.matchAll(/^\s+source:\s*"([^"]+)",\s*$/gm)];
  return [...new Set(found.map((match) => match[1]))];
}

function git(root, args) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

/** The author date of the last commit that touched `source`, or "" if none. */
export function gitAuthorDate(root, source) {
  try {
    return git(root, ["log", "-1", "--format=%aI", "--", source]);
  } catch {
    return "";
  }
}

/** False when git is missing, the tree is not a checkout, or history is cut. */
export function hasFullHistory(root) {
  try {
    return git(root, ["rev-parse", "--is-shallow-repository"]) === "false";
  } catch {
    return false;
  }
}

/**
 * `readDate` is injected so the test runs without git history. An entry whose
 * date is empty, or does not parse, is omitted rather than guessed.
 */
export function buildLastModified(sources, readDate) {
  const map = {};
  for (const source of sources) {
    const date = readDate(source);
    if (date && !Number.isNaN(new Date(date).getTime())) map[source] = date;
  }
  return map;
}

const HEADER = `/**
 * Last edit of each docs page, keyed by NavItem.source, as an ISO date. Written
 * by scripts/docs/last-modified.mjs; a page with no entry shows no date,
 * because a build date dressed as an edit date would be wrong.
 */
`;

/** Prettier's layout, so the committed file passes the format check as is. */
export function renderModule(map) {
  const entries = Object.entries(map).map(([source, date]) => {
    const line = `  ${JSON.stringify(source)}: ${JSON.stringify(date)},`;
    return line.length <= 80
      ? line
      : `  ${JSON.stringify(source)}:\n    ${JSON.stringify(date)},`;
  });
  const body = entries.length === 0 ? "{}" : `{\n${entries.join("\n")}\n}`;
  return `${HEADER}export const DOCS_LAST_MODIFIED: Record<string, string> = ${body};\n`;
}

export function main(root = ROOT, output = OUTPUT) {
  if (!hasFullHistory(root)) {
    process.stdout.write(
      "docs:last-modified: no full git history here, left the file as it was.\n",
    );
    return false;
  }
  const sources = navSources(readFileSync(join(root, NAV), "utf8"));
  const map = buildLastModified(sources, (source) =>
    gitAuthorDate(root, source),
  );
  const next = renderModule(map);
  let current = "";
  try {
    current = readFileSync(output, "utf8");
  } catch {
    // First run: nothing to compare with.
  }
  if (next !== current) writeFileSync(output, next);
  process.stdout.write(
    `docs:last-modified: ${Object.keys(map).length} of ${sources.length} pages dated.\n`,
  );
  return next !== current;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
