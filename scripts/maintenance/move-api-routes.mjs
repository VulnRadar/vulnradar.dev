// Moves the pre-4.0 route files out of app/api/v3 into app/api/internal and
// app/api/v4, one batch at a time, and keeps every reference to them working.
//
//   node scripts/maintenance/move-api-routes.mjs <batch> [--dry-run]
//   node scripts/maintenance/move-api-routes.mjs --verify
//
// Batches are 5a, 5b, 5c, 5d (internal files, by first path segment) and 6
// (the v4 files). A batch:
//
//   - git mv's each route FILE, never a directory: history/[id]/ and
//     domains/[id]/ hold routes of two classes, so a directory move would take
//     the wrong ones with it;
//   - moves the test files that sit next to it under tests/app/api, and the
//     test files of a directory with no route of its own (tests/app/api/v3/auth)
//     with the batch that empties it;
//   - rewrites every "@/" and relative module specifier in app, lib,
//     components, hooks, tests and scripts that pointed at a moved file, and
//     every relative specifier inside a moved file whose target stayed;
//   - records each move in tests/fixtures/api-route-moves.json, which
//     tests/_helpers/api-routes.ts and the guard tests read.
//
// A route is public (v4) when its tail is a V4_ROUTES template, a permalink
// when its template is in PERMALINKS (those never move), and internal
// otherwise. Both lists are read from lib/api/route-registry.ts.
//
// --verify fails on what an import rewrite cannot reach: a string, a template
// or the joined string arguments of a call that still names a moved route's
// file under app/api/v3. Comments are not read; the comment-only codemod
// (rewrite-api-comments.mjs) is a separate pass.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import Module, { createRequire } from "node:module";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const abs = (rel) => join(root, ...rel.split("/"));

const MOVES_FILE = "tests/fixtures/api-route-moves.json";
const PRE_40_FILE = "tests/fixtures/api-routes-pre-4.0.json";

export const BATCHES = {
  "5a": ["admin", "account", "auth"],
  "5b": [
    "billing",
    "checkout",
    "stripe",
    "webhooks",
    "keys",
    "domains",
    "schedules",
    "teams",
    "support-tickets",
  ],
  "5c": [
    "ai",
    "assets",
    "compare",
    "dashboard",
    "data-request",
    "contact",
    "config",
    "notifications",
    "badge",
    "shared",
    "shares",
    "host",
    "public-scans",
    "browser",
  ],
  "5d": ["history", "scan"],
};

const SCAN_DIRS = ["app", "lib", "components", "hooks", "tests", "scripts"];
const SCAN_FILES = ["middleware.ts", "instrumentation.ts"];
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "dist"]);
const SOURCE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const RESOLVE_EXTENSIONS = [
  "",
  ".ts",
  ".tsx",
  ".mts",
  ".js",
  ".mjs",
  "/index.ts",
  "/index.tsx",
];

// --- the registry, read from its TypeScript source ---------------------------

function loadRegistry() {
  const require = createRequire(import.meta.url);
  const resolveFilename = Module._resolveFilename;
  Module._resolveFilename = function resolveAlias(request, ...rest) {
    const mapped = request.startsWith("@/")
      ? join(root, request.slice(2))
      : request;
    return resolveFilename.call(this, mapped, ...rest);
  };
  require.extensions[".ts"] = (module, filename) => {
    const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    });
    module._compile(outputText, filename);
  };
  return require(join(root, "lib", "api", "route-registry.ts"));
}

// --- classification ----------------------------------------------------------

/** Each pre-4.0 v3 route file with the space it belongs in. */
export function classify(registry, rows) {
  // The v3 spellings of the permalinks: the first move left them in place,
  // and the permalinks themselves have no version in their path since.
  const permalinks = new Set(registry.V3_PERMALINKS.map((l) => l.template));
  const v4 = new Set(
    // An address v4 gained later shares its tail with an internal route.
    registry.V4_ROUTES.filter((r) => !r.v4Only).map((r) => r.template),
  );
  return rows
    .filter((row) => row.template.startsWith("/api/v3/"))
    .map((row) => {
      const tail = row.template.slice("/api/v3".length);
      const dir = posix.dirname(row.file).slice("app/api/v3/".length);
      const space = permalinks.has(row.template)
        ? "permalink"
        : v4.has(tail)
          ? "v4"
          : "internal";
      return { file: row.file, dir, tail, space };
    });
}

function inBatch(route, batch) {
  if (route.space === "permalink") return false;
  if (batch === "6") return route.space === "v4";
  return (
    route.space === "internal" &&
    BATCHES[batch].includes(route.dir.split("/")[0])
  );
}

// --- the file walk -------------------------------------------------------------

function walk(dir, out) {
  let entries;
  try {
    entries = readdirSync(abs(dir), { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(rel, out);
    } else if (SOURCE.test(entry.name)) {
      out.push(rel);
    }
  }
}

function sourceFiles() {
  const out = [];
  for (const dir of SCAN_DIRS) walk(dir, out);
  for (const file of SCAN_FILES) if (existsSync(abs(file))) out.push(file);
  return out.sort();
}

function directFiles(dir) {
  if (!existsSync(abs(dir))) return [];
  return readdirSync(abs(dir), { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `${dir}/${entry.name}`);
}

// --- planning ----------------------------------------------------------------

function plan(batch, registry) {
  const rows = JSON.parse(readFileSync(abs(PRE_40_FILE), "utf8"));
  const routes = classify(registry, rows);
  const chosen = routes.filter((route) => inBatch(route, batch));
  const moves = new Map();
  for (const route of chosen) {
    const to = route.file.replace("app/api/v3/", `app/api/${route.space}/`);
    if (!existsSync(abs(route.file))) {
      throw new Error(`${route.file} is not on disk (already moved?)`);
    }
    moves.set(route.file, to);
    for (const test of directFiles(`tests/app/api/v3/${route.dir}`)) {
      moves.set(
        test,
        test.replace("tests/app/api/v3/", `tests/app/api/${route.space}/`),
      );
    }
  }
  // Test directories with no route of their own move to internal with the
  // batch that owns their first segment.
  if (batch !== "6") {
    const routeDirs = new Set(routes.map((r) => `tests/app/api/v3/${r.dir}`));
    const testDirs = [];
    const collect = (dir) => {
      if (!existsSync(abs(dir))) return;
      for (const entry of readdirSync(abs(dir), { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const sub = `${dir}/${entry.name}`;
        testDirs.push(sub);
        collect(sub);
      }
    };
    collect("tests/app/api/v3");
    for (const dir of testDirs) {
      if (routeDirs.has(dir)) continue;
      const first = dir.slice("tests/app/api/v3/".length).split("/")[0];
      if (!BATCHES[batch].includes(first)) continue;
      for (const test of directFiles(dir)) {
        moves.set(
          test,
          test.replace("tests/app/api/v3/", "tests/app/api/internal/"),
        );
      }
    }
  }
  return { routes: chosen, moves };
}

// --- specifier rewriting -----------------------------------------------------

const SPECIFIER = /(["'`])((?:@\/|\.\.?\/)[^"'`\s]+)\1/g;

/** The repo-relative file a specifier names, if it names one that exists (or existed). */
function resolveSpecifier(fromDir, spec, exists) {
  const base = spec.startsWith("@/")
    ? spec.slice(2)
    : posix.normalize(posix.join(fromDir, spec));
  if (base.startsWith("..")) return null;
  for (const ext of RESOLVE_EXTENSIONS) {
    if (exists(base + ext)) return { base, file: base + ext, ext };
  }
  return null;
}

export function rewriteSpecifiers(text, oldFile, newFile, moves, exists) {
  const oldDir = posix.dirname(oldFile);
  const newDir = posix.dirname(newFile);
  let changed = 0;
  const out = text.replace(SPECIFIER, (whole, quote, spec) => {
    const hit = resolveSpecifier(oldDir, spec, exists);
    if (!hit) return whole;
    const movedTo = moves.get(hit.file);
    if (!movedTo && oldFile === newFile) return whole;
    const targetFile = movedTo ?? hit.file;
    const targetBase = hit.ext
      ? targetFile.slice(0, targetFile.length - hit.ext.length)
      : targetFile;
    let next;
    if (spec.startsWith("@/")) {
      next = `@/${targetBase}`;
    } else {
      next = posix.relative(newDir, targetBase);
      if (!next.startsWith(".")) next = `./${next}`;
    }
    if (next === spec) return whole;
    changed++;
    return `${quote}${next}${quote}`;
  });
  return { text: out, changed };
}

// --- path strings ------------------------------------------------------------

/**
 * Files that name pre-4.0 route files on purpose: their baselines are keyed by
 * the file a route had before the move and resolved through the moves map, so
 * a rewrite would break the key.
 */
const KEYED_BY_PRE_40 = new Set([
  "tests/_helpers/api-routes.test.ts",
  "tests/repo/route-auth-guard.test.ts",
  "tests/repo/no-raw-request-json.test.ts",
]);

/** Where file-path strings are code: a test reads that file. lib and scripts only describe. */
const PATH_REWRITE_DIRS = ["tests/", "app/", "components/", "hooks/"];

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Each moved route directory, from its old to its new place under app/api. */
function dirMoves(routes) {
  return routes.map((route) => ({
    from: `app/api/v3/${route.dir}`,
    to: `app/api/${route.space}/${route.dir}`,
  }));
}

/**
 * Rewrites "app/api/v3/<dir>/route..." and a bare "app/api/v3/<dir>" that ends
 * the string, inside string and template literals only, never comments.
 */
export function rewritePathStrings(text, fileName, dirs) {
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
  const patterns = dirs.map(({ from, to }) => ({
    re: new RegExp(`${escapeRegExp(from)}(?=/route\\b|["'\`])`, "g"),
    to,
  }));
  const edits = [];
  const visit = (node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      const start = node.getStart(sf);
      const end = node.getEnd();
      const raw = text.slice(start, end);
      if (raw.includes("app/api/v3/") && !node.text.startsWith("@/")) {
        let next = raw;
        for (const { re, to } of patterns) next = next.replace(re, to);
        if (next !== raw) edits.push({ start, end, next });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  let out = text;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.next + out.slice(edit.end);
  }
  return { text: out, changed: edits.length };
}

// --- running a batch ---------------------------------------------------------

function run(batch, dryRun) {
  const registry = loadRegistry();
  const { routes, moves } = plan(batch, registry);
  if (routes.length === 0) {
    console.log(`Batch ${batch}: nothing left to move.`);
    return;
  }

  const before = new Set(sourceFiles());
  const existedBefore = (file) => before.has(file) || existsSync(abs(file));

  // Rewrite first, reading every file at its old place, then move.
  const dirs = dirMoves(routes);
  const edits = [];
  for (const file of before) {
    if (VERIFY_SKIP.some((skip) => file === skip || file.startsWith(skip))) {
      continue;
    }
    const newFile = moves.get(file) ?? file;
    const text = readFileSync(abs(file), "utf8");
    const specifiers = rewriteSpecifiers(
      text,
      file,
      newFile,
      moves,
      existedBefore,
    );
    const paths =
      PATH_REWRITE_DIRS.some((dir) => file.startsWith(dir)) &&
      !KEYED_BY_PRE_40.has(file) &&
      !file.startsWith("tests/spike/")
        ? rewritePathStrings(specifiers.text, file, dirs)
        : { text: specifiers.text, changed: 0 };
    const changed = specifiers.changed + paths.changed;
    if (changed > 0) edits.push({ file, newFile, next: paths.text, changed });
  }

  console.log(
    `Batch ${batch}: ${routes.length} route files, ${moves.size - routes.length} test files, specifiers rewritten in ${edits.length} files.`,
  );
  for (const [from, to] of moves) console.log(`  ${from} -> ${to}`);
  if (dryRun) {
    for (const edit of edits) {
      console.log(`  rewrite ${edit.changed} in ${edit.file}`);
    }
    return;
  }

  for (const edit of edits) writeFileSync(abs(edit.file), edit.next);
  for (const [from, to] of moves) {
    mkdirSync(dirname(abs(to)), { recursive: true });
    try {
      execFileSync("git", ["mv", from, to], { cwd: root, stdio: "pipe" });
    } catch {
      // Not tracked yet (a file created in this working tree): a plain move.
      renameSync(abs(from), abs(to));
    }
  }

  const record = JSON.parse(readFileSync(abs(MOVES_FILE), "utf8"));
  for (const route of routes) {
    record.moves[route.file] = moves.get(route.file);
  }
  record.moves = Object.fromEntries(
    Object.entries(record.moves).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  writeFileSync(abs(MOVES_FILE), `${JSON.stringify(record, null, 2)}\n`);
}

// --- verify ------------------------------------------------------------------

/** The tools and their tests spell old paths on purpose, as do the spike's fixtures. */
const VERIFY_SKIP = [
  "scripts/maintenance/move-api-routes.mjs",
  "scripts/maintenance/rewrite-api-comments.mjs",
  "tests/scripts/maintenance/move-api-routes.test.ts",
  "tests/scripts/maintenance/rewrite-api-comments.test.ts",
  "tests/spike/",
  "scripts/spike/",
];

/** Every string, template part and joined call argument list in a file. */
export function stringsOf(text, fileName) {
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
  const found = [];
  const lineOf = (node) =>
    sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const isText = (node) =>
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isTemplateHead(node) ||
    ts.isTemplateMiddle(node) ||
    ts.isTemplateTail(node);
  const visit = (node) => {
    if (isText(node)) found.push({ line: lineOf(node), text: node.text });
    if (ts.isCallExpression(node)) {
      const parts = node.arguments.filter(
        (arg) =>
          ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg),
      );
      if (parts.length > 1) {
        found.push({
          line: lineOf(node),
          text: parts.map((p) => p.text.replace(/^\/+|\/+$/g, "")).join("/"),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** Old route directories (relative to app/api/v3) whose file no longer lives there. */
function movedDirs() {
  const record = JSON.parse(readFileSync(abs(MOVES_FILE), "utf8"));
  const moved = new Set();
  for (const [from, to] of Object.entries(record.moves)) {
    if (from === to || !from.startsWith("app/api/v3/")) continue;
    moved.add(posix.dirname(from).slice("app/api/v3/".length));
  }
  return moved;
}

const V3_PATH = /app\/api\/v3\/([A-Za-z0-9_.\-[\]/]+)/g;

/** Whether a path under app/api/v3 names something that has moved away. */
export function namesMovedRoute(rest, moved, routeDirs = new Set()) {
  const dir = rest
    .replace(/\/+$/, "")
    .replace(/\/route(?:\.test)?\.(?:ts|tsx|js|mjs)$/, "")
    .replace(/\/route$/, "");
  if (moved.has(dir)) return true;
  // A route that is still where it was is named correctly, whatever moved below it.
  if (routeDirs.has(dir)) return false;
  // A directory above moved routes: a walker over it would quietly find less.
  return [...moved].some((m) => m.startsWith(`${dir}/`)) && !dir.includes(".");
}

export function findStaleReferences() {
  const moved = movedDirs();
  const routeDirs = new Set(
    JSON.parse(readFileSync(abs(PRE_40_FILE), "utf8"))
      .filter((row) => row.file.startsWith("app/api/v3/"))
      .map((row) => posix.dirname(row.file).slice("app/api/v3/".length)),
  );
  const problems = [];
  const notes = [];
  for (const file of sourceFiles()) {
    if (VERIFY_SKIP.some((skip) => file === skip || file.startsWith(skip))) {
      continue;
    }
    if (KEYED_BY_PRE_40.has(file)) continue;
    const text = readFileSync(abs(file), "utf8");
    if (!text.includes("api/v3") && !/["']v3["']/.test(text)) continue;
    const isCode = PATH_REWRITE_DIRS.some((dir) => file.startsWith(dir));
    for (const { line, text: value } of stringsOf(text, file)) {
      for (const match of value.matchAll(V3_PATH)) {
        if (namesMovedRoute(match[1], moved, routeDirs)) {
          (isCode ? problems : notes).push(`${file}:${line}  ${match[0]}`);
        }
      }
    }
  }
  return {
    moved: moved.size,
    problems: [...new Set(problems)],
    notes: [...new Set(notes)],
  };
}

function verify() {
  const { moved, problems, notes } = findStaleReferences();
  if (notes.length > 0) {
    console.log(
      `${notes.length} descriptive strings in lib or scripts name a moved route (left to rewrite-api-comments.mjs):`,
    );
    for (const n of notes) console.log(`  ${n}`);
  }
  if (problems.length > 0) {
    console.log(
      `${problems.length} references still name a moved route under app/api/v3:`,
    );
    for (const p of problems) console.log(`  ${p}`);
    process.exitCode = 1;
  } else {
    console.log(`Clean: nothing names one of the ${moved} moved routes.`);
  }
}

// --- entry -------------------------------------------------------------------

const isMain =
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  if (args.includes("--verify")) {
    verify();
  } else {
    const batch = args.find((a) => !a.startsWith("--"));
    if (!batch || (batch !== "6" && !BATCHES[batch])) {
      console.error(
        `Usage: move-api-routes.mjs <${[...Object.keys(BATCHES), "6"].join("|")}> [--dry-run] | --verify`,
      );
      process.exit(2);
    }
    run(batch, args.includes("--dry-run"));
  }
}
