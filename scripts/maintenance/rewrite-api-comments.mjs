// Rewrites the app/api/v3/<route> mentions that the 4.0.0 move left in
// comments, and in the descriptive strings of lib and scripts (report text,
// SQL comments), to where each route file lives now.
//
//   node scripts/maintenance/rewrite-api-comments.mjs [--write]
//
// Without --write it only counts. It changes no code: comments everywhere,
// and string literals only under lib/ and scripts/, where move-api-routes.mjs
// --verify reports them as notes because nothing reads them as a path. It is
// run once, after the last wave that moves or renames a route, as a commit of
// its own, so a reviewer sees prose and nothing else.
//
// The destinations come from tests/fixtures/api-route-moves.json, so a route
// that has not moved (a permalink) is never touched, and a mention of a
// directory that is not a route (app/api/v3/scan/foo) is left alone.
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

import { rewritePathStrings } from "./move-api-routes.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const abs = (rel) => join(root, ...rel.split("/"));

const SCAN_DIRS = ["app", "lib", "components", "hooks", "tests", "scripts"];
const SCAN_FILES = ["middleware.ts", "instrumentation.ts"];
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "dist", "spike"]);
const SKIP_FILES = new Set([
  "scripts/maintenance/move-api-routes.mjs",
  "scripts/maintenance/rewrite-api-comments.mjs",
  "tests/scripts/maintenance/move-api-routes.test.ts",
  "tests/scripts/maintenance/rewrite-api-comments.test.ts",
  // Baselines keyed by the pre-4.0 file, on purpose.
  "tests/_helpers/api-routes.test.ts",
  "tests/repo/route-auth-guard.test.ts",
  "tests/repo/no-raw-request-json.test.ts",
]);
const SOURCE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
/** Where a string literal is prose rather than a path something reads. */
const DESCRIPTIVE_STRING_DIRS = ["lib/", "scripts/"];

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Each moved route directory, longest first so a parent never wins. */
export function directoryMoves(moves) {
  return Object.entries(moves)
    .filter(([from, to]) => from !== to && from.startsWith("app/api/v3/"))
    .map(([from, to]) => ({
      from: posix.dirname(from),
      to: posix.dirname(to),
    }))
    .sort((a, b) => b.from.length - a.from.length);
}

/** One mention: the directory itself, or its route file, followed by a non-path character. */
function rewriteText(text, dirs) {
  let out = text;
  for (const { from, to } of dirs) {
    out = out.replace(
      new RegExp(`${escapeRegExp(from)}(?=/route\\b|[^\\w\\-\\[\\]/]|$)`, "g"),
      to,
    );
  }
  return out;
}

/** Rewrites mentions inside the comments of a source file, and nothing else. */
export function rewriteComments(text, fileName, dirs) {
  if (!text.includes("app/api/v3/")) return { text, changed: 0 };
  const kind = /\.(?:tsx|jsx)$/.test(fileName)
    ? ts.ScriptKind.TSX
    : /\.(?:js|mjs|cjs)$/.test(fileName)
      ? ts.ScriptKind.JS
      : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    kind,
  );
  // Comment ranges come from the parser's node positions, so a "//" inside a
  // regular expression or a string is never taken for a comment.
  const ranges = new Map();
  const collect = (list) => {
    for (const range of list ?? []) ranges.set(range.pos, range.end);
  };
  const visit = (node) => {
    collect(ts.getLeadingCommentRanges(text, node.pos));
    collect(ts.getTrailingCommentRanges(text, node.end));
    ts.forEachChild(node, visit);
  };
  visit(sf);
  collect(ts.getLeadingCommentRanges(text, sf.endOfFileToken.pos));
  const edits = [];
  for (const [start, end] of ranges) {
    const raw = text.slice(start, end);
    const next = rewriteText(raw, dirs);
    if (next !== raw) edits.push({ start, end, next });
  }
  let out = text;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.next + out.slice(edit.end);
  }
  return { text: out, changed: edits.length };
}

function walk(dir, out) {
  if (!existsSync(abs(dir))) return;
  for (const entry of readdirSync(abs(dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(rel, out);
    } else if (SOURCE.test(entry.name)) out.push(rel);
  }
}

function run(write) {
  const record = JSON.parse(
    readFileSync(abs("tests/fixtures/api-route-moves.json"), "utf8"),
  );
  const dirs = directoryMoves(record.moves);
  const files = [];
  for (const dir of SCAN_DIRS) walk(dir, files);
  for (const file of SCAN_FILES) if (existsSync(abs(file))) files.push(file);

  let touched = 0;
  let mentions = 0;
  for (const file of files.sort()) {
    if (SKIP_FILES.has(file)) continue;
    const text = readFileSync(abs(file), "utf8");
    if (!text.includes("app/api/v3/")) continue;
    const comments = rewriteComments(text, file, dirs);
    const strings = DESCRIPTIVE_STRING_DIRS.some((d) => file.startsWith(d))
      ? rewritePathStrings(
          comments.text,
          file,
          dirs.map((d) => ({ from: d.from, to: d.to })),
        )
      : { text: comments.text, changed: 0 };
    const changed = comments.changed + strings.changed;
    if (changed === 0) continue;
    touched++;
    mentions += changed;
    console.log(`  ${changed}  ${file}`);
    if (write) writeFileSync(abs(file), strings.text);
  }
  console.log(
    `${write ? "Rewrote" : "Would rewrite"} ${mentions} comments and descriptive strings in ${touched} files.`,
  );
}

const isMain =
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) run(process.argv.includes("--write"));
