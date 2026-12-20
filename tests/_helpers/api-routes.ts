import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/**
 * Where the route files are, for the tests that read route sources or walk the
 * tree. About fifteen guard tests used to hard-code `app/api/v3`; once the
 * files move across three directories that would silently shrink what they
 * guard, so they ask this module instead.
 *
 * `api-route-moves.json` maps each pre-4.0 route file to the file that serves
 * it now. It is empty until the move starts, which makes every lookup the
 * identity.
 */

export type ApiSpace = "v3" | "v4" | "internal" | "root";

export interface ApiRouteFile {
  /** Repo-relative, forward slashes: "app/api/v3/history/[id]/route.ts". */
  file: string;
  /** Absolute path. */
  abs: string;
  /** "root" is app/api itself: version, security-txt, the catch-all. */
  space: ApiSpace;
  /** The URL template: "/api/v3/history/:id". A catch-all is "/api/*path". */
  template: string;
}

export interface RouteMoves {
  moves: Record<string, string>;
  newRoutes: string[];
}

/** One row of tests/fixtures/api-routes-pre-4.0.json, the API as it was before the move. */
export interface Pre40Route {
  file: string;
  template: string;
  methods: string[];
}

export const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

const API_DIR = join(REPO_ROOT, "app", "api");
const FIXTURES = join(REPO_ROOT, "tests", "fixtures");
const MOVES_FILE = join(FIXTURES, "api-route-moves.json");
const PRE_40_FILE = join(FIXTURES, "api-routes-pre-4.0.json");

const toPosix = (p: string) => p.split(sep).join("/");

function walk(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (/^route\.(?:ts|tsx|js|mjs)$/.test(entry.name)) files.push(full);
  }
  return files;
}

export function templateOfRouteFile(file: string): string {
  const dir = toPosix(relative(join(REPO_ROOT, "app"), dirname(file)));
  const segments = dir
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      const catchAll = /^\[\[?\.\.\.(\w+)\]?\]$/.exec(segment);
      if (catchAll) return `*${catchAll[1]}`;
      const dynamic = /^\[(\w+)\]$/.exec(segment);
      if (dynamic) return `:${dynamic[1]}`;
      return segment;
    });
  return `/${segments.join("/")}`;
}

function spaceOf(file: string): ApiSpace {
  const rest = toPosix(relative(API_DIR, file));
  const first = rest.split("/")[0];
  return first === "v3" || first === "v4" || first === "internal"
    ? first
    : "root";
}

/** Every route file under app/api, sorted by path. */
export function listApiRouteFiles(
  options: { spaces?: readonly ApiSpace[] } = {},
): ApiRouteFile[] {
  return walk(API_DIR)
    .map((abs) => ({
      file: toPosix(relative(REPO_ROOT, abs)),
      abs,
      space: spaceOf(abs),
      template: templateOfRouteFile(abs),
    }))
    .filter((route) => !options.spaces || options.spaces.includes(route.space))
    .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

/**
 * The permalinks that moved out of /api/v3 in 4.0, decided after the moves
 * fixture was frozen. The handler lives at the new file; the v3 file stays on
 * disk as a one-line re-export of it until v3 retires, which is the one way a
 * moved source may still exist.
 */
export const PERMALINK_MOVES: Readonly<Record<string, string>> = {
  "app/api/v3/health/route.ts": "app/api/health/ready/route.ts",
  "app/api/v3/webhooks/stripe/route.ts": "app/api/webhooks/stripe/route.ts",
  "app/api/v3/account/unsubscribe/route.ts":
    "app/api/account/unsubscribe/route.ts",
  "app/api/v3/auth/discord/callback/route.ts":
    "app/api/auth/discord/callback/route.ts",
  "app/api/v3/auth/oauth/[provider]/callback/route.ts":
    "app/api/auth/oauth/[provider]/callback/route.ts",
  "app/api/v3/auth/staff-oidc/callback/route.ts":
    "app/api/auth/staff-oidc/callback/route.ts",
  "app/api/v3/whoami-ip/route.ts": "app/api/whoami-ip/route.ts",
  "app/api/v3/avatar/[userId]/route.ts": "app/api/avatar/[userId]/route.ts",
  "app/api/v3/badge/[token]/route.ts": "app/api/badge/[token]/route.ts",
};

export function readRouteMoves(): RouteMoves {
  const fixture = JSON.parse(readFileSync(MOVES_FILE, "utf8")) as RouteMoves;
  return {
    moves: { ...fixture.moves, ...PERMALINK_MOVES },
    newRoutes: fixture.newRoutes,
  };
}

/** The 170 route files that existed before the move, sorted by file. */
export function readPre40Routes(): Pre40Route[] {
  return JSON.parse(readFileSync(PRE_40_FILE, "utf8")) as Pre40Route[];
}

/**
 * The route file that now serves what `app/api/v3/<oldTail>/route.ts` served
 * before the move, as a repo-relative path. `oldTail` is the directory path
 * with its brackets, for example "scan/status/[id]"; an empty tail is
 * app/api/v3/route.ts. A file that has not moved answers with itself.
 */
export function routeFile(oldTail: string): string {
  const oldFile = oldTail
    ? `app/api/v3/${oldTail}/route.ts`
    : "app/api/v3/route.ts";
  return readRouteMoves().moves[oldFile] ?? oldFile;
}

/**
 * The pre-4.0 file a current route file came from, so a baseline keyed by
 * the old layout keeps naming the same route after it moves. A file the
 * moves map does not know (a permalink, a new route) answers with itself.
 */
export function pre40FileOf(file: string): string {
  for (const [before, after] of Object.entries(readRouteMoves().moves)) {
    if (after === file) return before;
  }
  return file;
}

/**
 * How many pre-4.0 route files live in each space now, by the moves map.
 * A walker asserts at least this many per space, so pointing it at one tree
 * cannot quietly drop the routes that moved to another.
 */
export function spaceFloors(): Record<ApiSpace, number> {
  const floors: Record<ApiSpace, number> = {
    v3: 0,
    v4: 0,
    internal: 0,
    root: 0,
  };
  const moves = readRouteMoves().moves;
  for (const row of readPre40Routes()) {
    floors[
      spaceOf(join(REPO_ROOT, ...(moves[row.file] ?? row.file).split("/")))
    ]++;
  }
  return floors;
}

/**
 * The route file the App Router serves a concrete path from, or null. Static
 * segments beat dynamic ones, as in Next. The `[...path]` catch-all is never
 * an answer: it exports every method, so accepting it would let a missing
 * alias row, a mistyped template or a file in the wrong directory pass.
 */
export function servingRouteFile(
  path: string,
  routes: readonly ApiRouteFile[] = listApiRouteFiles(),
): ApiRouteFile | null {
  const have = path.split("?")[0].split("/").slice(1);
  let best: ApiRouteFile | null = null;
  let bestScore = "";
  for (const route of routes) {
    if (route.template.includes("*")) continue;
    const want = route.template.split("/").slice(1);
    if (want.length !== have.length) continue;
    if (
      !want.every((segment, i) =>
        segment.startsWith(":") ? have[i] !== "" : segment === have[i],
      )
    ) {
      continue;
    }
    // "0" for a static segment sorts it above a dynamic "1", position by position.
    const score = want.map((s) => (s.startsWith(":") ? "1" : "0")).join("");
    if (best === null || score < bestScore) {
      best = route;
      bestScore = score;
    }
  }
  return best;
}

/** The source text of {@link routeFile}. */
export function routeSource(oldTail: string): string {
  const file = routeFile(oldTail);
  const abs = join(REPO_ROOT, ...file.split("/"));
  if (!existsSync(abs)) {
    throw new Error(`No route file at ${file} (old tail "${oldTail}")`);
  }
  return readFileSync(abs, "utf8");
}

const HTTP_METHODS = [
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
] as const;
export type RouteMethod = (typeof HTTP_METHODS)[number];

/** The methods that change state, the ones the Origin check applies to. */
export const MUTATING_METHODS: readonly RouteMethod[] = [
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
];

/**
 * The HTTP methods a route file exports, read from its syntax tree the same
 * way scripts/maintenance/snapshot-api-routes.mjs reads them for the frozen
 * inventory: `export function POST`, `export const POST = ...` and
 * `export { handler as POST }` all count.
 */
export function exportedHttpMethods(abs: string): RouteMethod[] {
  const source = ts.createSourceFile(
    abs,
    readFileSync(abs, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const names = new Set<string>();
  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement)) {
      if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) {
          names.add(element.name.text);
        }
      }
      continue;
    }
    const exported = ts
      .getModifiers(statement as ts.HasModifiers)
      ?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) continue;
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      names.add(statement.name.text);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.add(declaration.name.text);
      }
    }
  }
  return HTTP_METHODS.filter((method) => names.has(method));
}

export interface MutatingHandler {
  route: ApiRouteFile;
  method: RouteMethod;
}

/** Every exported POST, PUT, PATCH and DELETE handler under app/api. */
export function mutatingHandlers(
  options: { spaces?: readonly ApiSpace[] } = {},
): MutatingHandler[] {
  return listApiRouteFiles(options).flatMap((route) =>
    exportedHttpMethods(route.abs)
      .filter((method) => MUTATING_METHODS.includes(method))
      .map((method) => ({ route, method })),
  );
}
