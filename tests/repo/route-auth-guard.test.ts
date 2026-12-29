import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { NextRequest } from "next/server";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import {
  REPO_ROOT,
  listApiRouteFiles,
  readPre40Routes,
  readRouteMoves,
} from "../_helpers/api-routes";

/**
 * Every exported API handler reaches an authentication gate, or sits on a
 * reviewed anonymous list with a reason.
 *
 * Middleware cannot stand in for a forgotten gate. The edge cannot validate a
 * session, so it lets a request through when a session cookie is merely
 * present, and in the spaces that take an API key it lets any
 * `Authorization: Bearer <anything>` through for the handler to judge. A
 * handler that never checks is open to both. The registry tests pin which
 * paths are anonymous; this pins that every other handler checks.
 *
 * "Reaches a gate" is read from the syntax tree, with imports resolved by the
 * TypeScript module resolver: the handler (a function, a const arrow, or a
 * const wrapped in withErrorHandling, versioned or similar) calls one of
 * GATES, or calls a function declared in its own file that does, or calls a
 * function imported from lib/ whose body does (one import, then anything that
 * module declares for itself). A gate is matched by where it is exported from,
 * never by its name alone, so a local function called requireAuth is not one.
 *
 * What this cannot see: whether the gate's answer is honoured. A handler that
 * calls getSession and carries on when it returns null passes here, and so
 * does one whose only gate is a lib helper reading the session for something
 * else, such as checkStaff2FALockout; the route tests and the cross-tenant
 * matrix own that.
 */

type Reason =
  | "public-read"
  | "signed-token"
  | "pending-2fa"
  | "auth-flow"
  | "webhook-signature"
  | "owned-scan"
  | "health"
  | "not-found"
  | "retired";

interface Gate {
  name: string;
  /** Repo-relative module that exports it, or "stripe" for the SDK method. */
  module: string;
}

/**
 * The gates. Session and key checks first, then the pending-sign-in resolver
 * the 2FA routes use, then the signed-state verifiers the OAuth and Discord
 * callbacks use, then the Stripe signature check. The last test in this file
 * fails if one of these stops being exported where it says, or stops being
 * what any handler reaches, so the list cannot rot either.
 *
 * validateApiKey is not here on purpose: no handler calls it. A key is
 * checked through authenticateApiKey, which adds the scope, Terms and
 * network-binding checks validateApiKey alone does not make, so a handler
 * that called validateApiKey directly should be reported.
 *
 * Neither is verifyIpv4Token. GET /whoami-ip signs one for any anonymous
 * caller, so a valid token proves which address was seen, not who sent it.
 * The one route that verifies it calls getSession as well.
 */
const GATES: readonly Gate[] = [
  { name: "getSession", module: "lib/auth/auth.ts" },
  { name: "requireStaff", module: "lib/auth/authorization.ts" },
  { name: "requireAdmin", module: "lib/auth/authorization.ts" },
  { name: "requirePermission", module: "lib/auth/authorization.ts" },
  { name: "authenticateApiKey", module: "lib/api/api-key-auth.ts" },
  { name: "resolveOwnedScan", module: "lib/history/refresh-scan.ts" },
  { name: "resolvePendingUser", module: "lib/auth/pending-user.ts" },
  { name: "verifyOAuthState", module: "lib/auth/oauth-state.ts" },
  { name: "verifyDiscordState", module: "lib/auth/discord-state.ts" },
  { name: "constructEvent", module: "stripe" },
];

/**
 * The reviewed anonymous handlers, keyed by the pre-4.0 route file
 * (tests/fixtures/api-routes-pre-4.0.json) and resolved to wherever the file
 * lives now through api-route-moves.json, so the Move needs no edit here. A
 * route file that did not exist before 4.0 is keyed by its own path.
 *
 * Adding a row is a security review: say in the reason what stands in for a
 * session. signed-token means a capability token in the URL or body that is
 * looked up by its hash (share, badge, unsubscribe, verify-email, password
 * reset, the staff invite).
 */
const ANONYMOUS: Record<string, Record<string, Reason>> = {
  "app/api/[...path]/route.ts": {
    GET: "not-found",
    HEAD: "not-found",
    POST: "not-found",
    PUT: "not-found",
    PATCH: "not-found",
    DELETE: "not-found",
    OPTIONS: "not-found",
  },
  // New in 4.0.0: API and client versions, the same body for every caller.
  "app/api/health/route.ts": { GET: "health" },
  "app/api/security-txt/route.ts": { GET: "public-read" },
  "app/api/v3/account/share-privacy/route.ts": {
    GET: "retired",
    PUT: "retired",
  },
  "app/api/v3/account/unsubscribe/route.ts": {
    GET: "signed-token",
    POST: "signed-token",
  },
  "app/api/v3/auth/forgot-password/route.ts": { POST: "auth-flow" },
  "app/api/v3/auth/login/route.ts": { POST: "auth-flow" },
  "app/api/v3/auth/logout/route.ts": { POST: "auth-flow" },
  "app/api/v3/auth/oauth/info/route.ts": { GET: "public-read" },
  "app/api/v3/auth/resend-verification/route.ts": { POST: "auth-flow" },
  "app/api/v3/auth/reset-password/route.ts": { POST: "signed-token" },
  "app/api/v3/auth/signup/route.ts": { POST: "auth-flow" },
  "app/api/v3/auth/staff-invite/[token]/route.ts": {
    GET: "signed-token",
    POST: "signed-token",
  },
  "app/api/v3/auth/staff-oidc/info/route.ts": { GET: "public-read" },
  "app/api/v3/auth/staff-oidc/route.ts": { GET: "auth-flow" },
  "app/api/v3/auth/verify-email/route.ts": {
    GET: "signed-token",
    POST: "signed-token",
  },
  "app/api/v3/avatar/[userId]/route.ts": { GET: "public-read" },
  "app/api/v3/badge/[token]/route.ts": { GET: "signed-token" },
  "app/api/v3/billing/plan-limits/route.ts": { GET: "public-read" },
  // The same numbers for the pricing page, split off when API v4 got them.
  "app/api/internal/billing/plan-limits/route.ts": { GET: "public-read" },
  "app/api/v3/config/client/route.ts": { GET: "public-read" },
  "app/api/v3/contact/route.ts": { POST: "public-read" },
  // The Link Checker page's box: IP and site limits plus Turnstile.
  "app/api/internal/link-check/route.ts": { POST: "public-read" },
  "app/api/v3/demo-scan/route.ts": { POST: "public-read" },
  "app/api/v3/finding-types/route.ts": { GET: "public-read" },
  "app/api/v3/health/route.ts": { GET: "health" },
  "app/api/v3/host/[hostname]/route.ts": { GET: "public-read" },
  "app/api/v3/openapi.json/route.ts": { GET: "public-read" },
  // New in 4.0.0: the v4 description, public and read-only like the v3 one.
  "app/api/v4/openapi.json/route.ts": { GET: "public-read" },
  "app/api/v3/public-scans/route.ts": { GET: "public-read" },
  "app/api/v3/shared/[token]/route.ts": { GET: "signed-token" },
  "app/api/v3/shared/[token]/screenshot/route.ts": { GET: "signed-token" },
  "app/api/v3/whoami-ip/route.ts": { GET: "public-read" },
};

const REASONS: readonly Reason[] = [
  "public-read",
  "signed-token",
  "pending-2fa",
  "auth-flow",
  "webhook-signature",
  "owned-scan",
  "health",
  "not-found",
  "retired",
];

const HTTP_METHODS = new Set([
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
]);

// ---------------------------------------------------------------------------
// Modules, resolved the way the compiler resolves them.
// ---------------------------------------------------------------------------

const posix = (path: string) => path.split(sep).join("/");
const rel = (abs: string) => posix(relative(REPO_ROOT, abs));

const compilerOptions = (() => {
  const configPath = join(REPO_ROOT, "tsconfig.json");
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  // readDirectory answers nothing: only the options are wanted here, and
  // enumerating every source file in the repo would cost seconds for no use.
  return ts.parseJsonConfigFileContent(
    read.config,
    { ...ts.sys, readDirectory: () => [] },
    REPO_ROOT,
    undefined,
    configPath,
  ).options;
})();

interface ImportBinding {
  spec: string;
  /** The exported name, "default", or "*" for a namespace import. */
  name: string;
}

interface Mod {
  abs: string;
  file: string;
  source: ts.SourceFile;
  /** Top-level functions and initialised variables, by name. */
  locals: Map<string, ts.Node>;
  imports: Map<string, ImportBinding>;
  /** exported name -> local name, for exports written in this module. */
  localExports: Map<string, string>;
  /** exported name -> where it is re-exported from. */
  reExports: Map<string, ImportBinding>;
  starExports: string[];
}

const modules = new Map<string, Mod>();

function hasExport(node: ts.Node): boolean {
  return (
    ts
      .getModifiers(node as ts.HasModifiers)
      ?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false
  );
}

/** Every name a binding introduces, through destructuring. */
function boundNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((element) =>
    ts.isOmittedExpression(element) ? [] : boundNames(element.name),
  );
}

function loadModule(abs: string): Mod {
  const cached = modules.get(abs);
  if (cached) return cached;
  const source = ts.createSourceFile(
    abs,
    readFileSync(abs, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    abs.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const mod: Mod = {
    abs,
    file: rel(abs),
    source,
    locals: new Map(),
    imports: new Map(),
    localExports: new Map(),
    reExports: new Map(),
    starExports: [],
  };
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) {
      const spec = (statement.moduleSpecifier as ts.StringLiteral).text;
      const clause = statement.importClause;
      if (!clause) continue;
      if (clause.name) {
        mod.imports.set(clause.name.text, { spec, name: "default" });
      }
      const bindings = clause.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) {
        mod.imports.set(bindings.name.text, { spec, name: "*" });
      } else if (bindings) {
        for (const element of bindings.elements) {
          mod.imports.set(element.name.text, {
            spec,
            name: (element.propertyName ?? element.name).text,
          });
        }
      }
    } else if (ts.isExportDeclaration(statement)) {
      const spec = statement.moduleSpecifier
        ? (statement.moduleSpecifier as ts.StringLiteral).text
        : undefined;
      const clause = statement.exportClause;
      if (!clause) {
        if (spec) mod.starExports.push(spec);
      } else if (ts.isNamedExports(clause)) {
        for (const element of clause.elements) {
          const from = (element.propertyName ?? element.name).text;
          if (spec) {
            mod.reExports.set(element.name.text, { spec, name: from });
          } else {
            mod.localExports.set(element.name.text, from);
          }
        }
      }
    } else if (ts.isFunctionDeclaration(statement) && statement.name) {
      mod.locals.set(statement.name.text, statement);
      if (hasExport(statement)) {
        mod.localExports.set(statement.name.text, statement.name.text);
      }
    } else if (ts.isVariableStatement(statement)) {
      // `export const { GET, POST } = makeHandlers()` serves both names, and
      // `export let POST` serves whatever is assigned later. Both are read
      // here so neither drops out of the walk unseen: a destructured name is
      // judged by its initialiser, and a name with none is reported.
      for (const declaration of statement.declarationList.declarations) {
        for (const name of boundNames(declaration.name)) {
          if (declaration.initializer) {
            mod.locals.set(name, declaration.initializer);
          }
          if (hasExport(statement)) mod.localExports.set(name, name);
        }
      }
    }
  }
  modules.set(abs, mod);
  return mod;
}

const resolvedSpecs = new Map<string, string | null>();

/** The repo file a specifier names, or null for a package or anything unresolvable. */
function resolveSpec(spec: string, fromAbs: string): string | null {
  const cacheKey = `${dirname(fromAbs)}|${spec}`;
  const cached = resolvedSpecs.get(cacheKey);
  if (cached !== undefined) return cached;
  const resolved = ts.resolveModuleName(
    spec,
    fromAbs,
    compilerOptions,
    ts.sys,
  ).resolvedModule;
  const file = resolved?.resolvedFileName;
  const abs =
    !file ||
    resolved.isExternalLibraryImport ||
    file.includes("/node_modules/") ||
    file.endsWith(".d.ts")
      ? null
      : join(file);
  resolvedSpecs.set(cacheKey, abs);
  return abs;
}

interface Target {
  mod: Mod;
  /** The name it is exported under in `mod`. */
  name: string;
  /** Its declaration in `mod`, when it is declared there. */
  node?: ts.Node;
}

/** Follows re-exports (barrels, alias files) to the module that declares `name`. */
function resolveExport(
  mod: Mod,
  name: string,
  seen = new Set<string>(),
): Target | null {
  const key = `${mod.abs}#${name}`;
  if (seen.has(key)) return null;
  seen.add(key);
  const local = mod.localExports.get(name);
  if (local !== undefined) {
    const imported = mod.imports.get(local);
    if (imported) return resolveBinding(mod, imported, seen);
    return { mod, name, node: mod.locals.get(local) };
  }
  const reExport = mod.reExports.get(name);
  if (reExport) return resolveBinding(mod, reExport, seen);
  for (const spec of mod.starExports) {
    const abs = resolveSpec(spec, mod.abs);
    if (!abs) continue;
    const found = resolveExport(loadModule(abs), name, seen);
    if (found) return found;
  }
  return null;
}

function resolveBinding(
  from: Mod,
  binding: ImportBinding,
  seen?: Set<string>,
): Target | null {
  const abs = resolveSpec(binding.spec, from.abs);
  if (!abs) return null;
  return resolveExport(loadModule(abs), binding.name, seen);
}

// ---------------------------------------------------------------------------
// The walk.
// ---------------------------------------------------------------------------

function gateAt(target: Target): Gate | undefined {
  return GATES.find(
    (gate) => gate.module === target.mod.file && gate.name === target.name,
  );
}

const STRIPE_GATES = new Set(
  GATES.filter((gate) => gate.module === "stripe").map((gate) => gate.name),
);

interface WalkContext {
  /** Imported modules may be followed only under these repo prefixes. */
  followRoots: readonly string[];
  seen: Set<string>;
  /** When set, the walk does not stop at the first gate and records every one. */
  reached?: Set<string>;
}

/**
 * The references in a body that can lead to a gate: every callee, and every
 * identifier handed to a call as an argument (a handler passed to a wrapper,
 * a callback). Plus the node itself when it is a bare identifier, which is
 * `export const GET = notFound`.
 *
 * A name declared anywhere inside the body is dropped: the module-level
 * lookup would otherwise take `const getSession = async () => null` inside a
 * handler for the imported gate it shadows. Whatever such a local does is
 * still read, because its body is part of this one.
 */
function referencesIn(node: ts.Node): ts.Expression[] {
  const declared = new Set<string>();
  const out: ts.Expression[] = [];
  if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
    out.push(node);
  }
  const visit = (current: ts.Node) => {
    if (ts.isVariableDeclaration(current) || ts.isParameter(current)) {
      for (const name of boundNames(current.name)) declared.add(name);
    } else if (
      current !== node &&
      (ts.isFunctionDeclaration(current) ||
        ts.isFunctionExpression(current) ||
        ts.isClassDeclaration(current) ||
        ts.isClassExpression(current)) &&
      current.name
    ) {
      declared.add(current.name.text);
    }
    if (ts.isCallExpression(current)) {
      out.push(current.expression);
      for (const argument of current.arguments) {
        if (
          ts.isIdentifier(argument) ||
          ts.isPropertyAccessExpression(argument)
        ) {
          out.push(argument);
        }
      }
    }
    ts.forEachChild(current, visit);
  };
  visit(node);
  const root = (reference: ts.Expression): ts.Expression =>
    ts.isPropertyAccessExpression(reference)
      ? root(reference.expression)
      : reference;
  return out.filter((reference) => {
    // The Stripe client is usually built inside the handler, and its gate is
    // matched by the method name, so the object it hangs off does not matter.
    if (
      ts.isPropertyAccessExpression(reference) &&
      STRIPE_GATES.has(reference.name.text)
    ) {
      return true;
    }
    const base = root(reference);
    return !ts.isIdentifier(base) || !declared.has(base.text);
  });
}

/**
 * The chain of names from `node` to a gate, or null when there is none.
 * `importsLeft` is how many more imports may be followed into a body: one
 * from a handler, none from inside an imported module. Inside an imported
 * module the gate has to be in the function's own body: its module-local
 * helpers are not followed. That is not caution for its own sake: lib's
 * logAction reaches getSession through a local resolveActingAdmin, to name
 * the admin in the audit row, and following it passed the staff-invite POST
 * as gated when it is a signed-token route.
 */
function gatePath(
  mod: Mod,
  node: ts.Node,
  importsLeft: number,
  ctx: WalkContext,
): string[] | null {
  let first: string[] | null = null;
  for (const reference of referencesIn(node)) {
    const found = followReference(mod, reference, importsLeft, ctx);
    if (found && !first) {
      first = found;
      if (!ctx.reached) break;
    }
  }
  return first;
}

function followTarget(
  label: string,
  target: Target | null,
  importsLeft: number,
  ctx: WalkContext,
): string[] | null {
  if (!target) return null;
  const gate = gateAt(target);
  if (gate) {
    ctx.reached?.add(gate.name);
    return [gate.name];
  }
  if (importsLeft === 0 || !target.node) return null;
  if (!ctx.followRoots.some((root) => target.mod.file.startsWith(root))) {
    return null;
  }
  const key = `${target.mod.abs}#${target.name}`;
  if (ctx.seen.has(key)) return null;
  ctx.seen.add(key);
  const rest = gatePath(target.mod, target.node, importsLeft - 1, ctx);
  return rest && [label, ...rest];
}

function followReference(
  mod: Mod,
  reference: ts.Expression,
  importsLeft: number,
  ctx: WalkContext,
): string[] | null {
  if (ts.isPropertyAccessExpression(reference)) {
    const name = reference.name.text;
    // stripe.webhooks.constructEvent: the SDK object is built at runtime, so
    // this one is matched by the method it calls.
    if (STRIPE_GATES.has(name)) {
      ctx.reached?.add(name);
      return [name];
    }
    // auth.getSession() through `import * as auth`.
    if (ts.isIdentifier(reference.expression)) {
      const binding = mod.imports.get(reference.expression.text);
      if (binding?.name === "*") {
        const target = resolveBinding(mod, { spec: binding.spec, name });
        return followTarget(
          `${reference.expression.text}.${name}`,
          target,
          importsLeft,
          ctx,
        );
      }
    }
    return null;
  }
  if (!ts.isIdentifier(reference)) return null;
  const name = reference.text;
  const imported = mod.imports.get(name);
  if (imported && imported.name !== "*") {
    return followTarget(name, resolveBinding(mod, imported), importsLeft, ctx);
  }
  const local = importsLeft > 0 ? mod.locals.get(name) : undefined;
  if (local) {
    const key = `${mod.abs}#${name}`;
    if (ctx.seen.has(key)) return null;
    ctx.seen.add(key);
    const rest = gatePath(mod, local, importsLeft, ctx);
    return rest && [name, ...rest];
  }
  return null;
}

interface HandlerResult {
  /** The file and export the handler is written in, after following aliases. */
  file: string;
  handler: string;
  /** The method the route serves it as. */
  method: string;
  /** The file and export a route serves it under, before following aliases. */
  servedBy: string;
  gate: string[] | null;
}

/**
 * Every name `mod` exports, through `export *` chains (which never carry a
 * default), plus each `export *` the resolver could not follow. What such a
 * module adds cannot be known, so the caller reports it rather than guess.
 */
function exportedNames(
  mod: Mod,
  seen = new Set<string>(),
): { names: Set<string>; unresolved: string[] } {
  const unresolved: string[] = [];
  if (seen.has(mod.abs)) return { names: new Set(), unresolved };
  seen.add(mod.abs);
  const names = new Set([...mod.localExports.keys(), ...mod.reExports.keys()]);
  for (const spec of mod.starExports) {
    const abs = resolveSpec(spec, mod.abs);
    if (!abs) {
      unresolved.push(`${mod.file}: export * from "${spec}"`);
      continue;
    }
    const inner = exportedNames(loadModule(abs), seen);
    for (const name of inner.names) if (name !== "default") names.add(name);
    unresolved.push(...inner.unresolved);
  }
  return { names, unresolved };
}

/** Each HTTP method `abs` exports, judged where it is written. */
function walkRouteModule(
  abs: string,
  followRoots: readonly string[] = ["lib/"],
  reached?: Set<string>,
): HandlerResult[] {
  const mod = loadModule(abs);
  const { names, unresolved } = exportedNames(mod);
  const rows = [...names]
    .filter((name) => HTTP_METHODS.has(name))
    .map((name) => {
      const target = resolveExport(mod, name);
      const where = target?.node ? target : undefined;
      const ctx: WalkContext = { followRoots, seen: new Set(), reached };
      return {
        file: where ? where.mod.file : mod.file,
        handler: where ? where.name : name,
        method: name,
        servedBy: `${mod.file} ${name}`,
        gate: where ? gatePath(where.mod, where.node!, 1, ctx) : null,
      };
    });
  // A star export from a package or an unresolvable path may serve a method
  // the walk cannot see, so it is reported as a handler with no gate.
  return [
    ...rows,
    ...unresolved.map((star) => ({
      file: mod.file,
      handler: star,
      method: star,
      servedBy: star,
      gate: null,
    })),
  ];
}

// ---------------------------------------------------------------------------
// Baseline keys across the Move.
// ---------------------------------------------------------------------------

/**
 * The baseline key for a current route file: the pre-4.0 file that moved to
 * it, or, for a file that is not the destination of a move, its own path.
 */
function baselineKeyOf(
  file: string,
  moves: Record<string, string> = readRouteMoves().moves,
): string {
  for (const [before, after] of Object.entries(moves)) {
    if (after === file) return before;
  }
  return file;
}

/** The current file a baseline key names. */
function currentFileOf(
  key: string,
  moves: Record<string, string> = readRouteMoves().moves,
): string {
  return moves[key] ?? key;
}

// ---------------------------------------------------------------------------
// The tests.
// ---------------------------------------------------------------------------

const FIXTURES = join(REPO_ROOT, "tests", "fixtures", "route-auth-guard");
const FIXTURE_ROOTS = ["lib/", "tests/fixtures/route-auth-guard/"];

describe("the walk, on a route-shaped fixture", () => {
  const results = walkRouteModule(
    join(FIXTURES, "route-shaped.ts"),
    FIXTURE_ROOTS,
  );
  const byHandler = Object.fromEntries(
    results.map((row) => [row.handler, row.gate]),
  );

  it("reads every exported method", () => {
    expect(Object.keys(byHandler).sort()).toEqual(
      ["DELETE", "GET", "OPTIONS", "PATCH", "POST", "PUT"].sort(),
    );
  });

  it("passes a GET that reaches getSession through a local helper", () => {
    expect(byHandler.GET).toEqual(["currentUser", "getSession"]);
  });

  it("reports a POST that calls no gate, even inside withErrorHandling", () => {
    expect(byHandler.POST).toBeNull();
  });

  it("follows one import into a helper whose own body calls a gate", () => {
    expect(byHandler.PUT).toEqual(["sessionOrNull", "getSession"]);
  });

  it("does not follow an imported helper into its module's locals", () => {
    expect(byHandler.PATCH).toBeNull();
  });

  it("does not follow a second import", () => {
    expect(byHandler.DELETE).toBeNull();
  });

  it("does not take a local function for a gate because of its name", () => {
    expect(byHandler.OPTIONS).toBeNull();
  });

  it("judges an alias file's handlers where they are written", () => {
    const alias = walkRouteModule(
      join(FIXTURES, "alias-route.ts"),
      FIXTURE_ROOTS,
    );
    expect(
      alias.map((row) => [row.servedBy, row.file, row.handler, row.gate]),
    ).toEqual([
      [
        "tests/fixtures/route-auth-guard/alias-route.ts GET",
        "tests/fixtures/route-auth-guard/route-shaped.ts",
        "GET",
        ["currentUser", "getSession"],
      ],
      [
        "tests/fixtures/route-auth-guard/alias-route.ts POST",
        "tests/fixtures/route-auth-guard/route-shaped.ts",
        "POST",
        null,
      ],
    ]);
  });

  it("only follows imports into the roots it is given", () => {
    const strict = walkRouteModule(join(FIXTURES, "route-shaped.ts"), ["lib/"]);
    const gate = (handler: string) =>
      strict.find((row) => row.handler === handler)?.gate;
    expect(gate("GET")).toEqual(["currentUser", "getSession"]);
    expect(gate("PUT")).toBeNull();
  });
});

describe("the walk, on export shapes a method list can miss", () => {
  const walk = (file: string) =>
    Object.fromEntries(
      walkRouteModule(join(FIXTURES, file), FIXTURE_ROOTS).map((row) => [
        row.handler,
        row.gate,
      ]),
    );

  it("judges destructured exports by their initialiser, and reports a method with none", () => {
    const byHandler = walk("export-forms.ts");
    expect(Object.keys(byHandler).sort()).toEqual(
      ["DELETE", "GET", "PATCH", "POST", "PUT"].sort(),
    );
    expect(byHandler.GET).toBeNull();
    expect(byHandler.DELETE).toEqual(["getSession"]);
    expect(byHandler.POST).toBeNull();
  });

  it("does not take a local that shadows a gate for the gate", () => {
    const byHandler = walk("export-forms.ts");
    expect(byHandler.PUT).toBeNull();
    expect(byHandler.PATCH).toEqual(["getSession"]);
  });

  it("follows export * through a named re-export", () => {
    expect(walk("star-route.ts")).toEqual({
      GET: ["currentUser", "getSession"],
      POST: null,
    });
  });

  it("reports an export * it cannot follow", () => {
    expect(walk("package-star-route.ts")).toEqual({
      'tests/fixtures/route-auth-guard/package-star-route.ts: export * from "next/server"':
        null,
    });
  });
});

describe("baseline keys across the Move", () => {
  const moves = {
    "app/api/v3/history/route.ts": "app/api/v4/history/route.ts",
    "app/api/v3/auth/login/route.ts": "app/api/internal/auth/login/route.ts",
  };

  it("keys a moved file by the pre-4.0 file it came from", () => {
    expect(baselineKeyOf("app/api/internal/auth/login/route.ts", moves)).toBe(
      "app/api/v3/auth/login/route.ts",
    );
    expect(currentFileOf("app/api/v3/auth/login/route.ts", moves)).toBe(
      "app/api/internal/auth/login/route.ts",
    );
  });

  it("keys a file that did not move, or is new, by its own path", () => {
    expect(baselineKeyOf("app/api/v3/health/route.ts", moves)).toBe(
      "app/api/v3/health/route.ts",
    );
    expect(baselineKeyOf("app/api/[...path]/route.ts", moves)).toBe(
      "app/api/[...path]/route.ts",
    );
  });
});

describe("every API handler reaches a gate or is on the reviewed anonymous list", () => {
  const routes = listApiRouteFiles();
  const routeFiles = new Set(routes.map((route) => route.file));
  const pre40 = new Set(readPre40Routes().map((row) => row.file));

  /**
   * Every handler a route serves, deduplicated where an alias serves another
   * route's. A handler written in a module that is not a route file belongs
   * to the route serving it, under the method it is served as.
   */
  // Every gate any handler reaches, collected by the same walk rather than a
  // second one inside a test, where it would count against CI's 5s timeout.
  const reached = new Set<string>();
  const handlers = (() => {
    const seen = new Map<string, HandlerResult & { key: string }>();
    for (const route of routes) {
      for (const row of walkRouteModule(route.abs, ["lib/"], reached)) {
        const inRoute = routeFiles.has(row.file);
        const handler = inRoute ? row.handler : row.method;
        const key = baselineKeyOf(inRoute ? row.file : route.file);
        const id = `${key} ${handler}`;
        if (!seen.has(id)) seen.set(id, { ...row, handler, key });
      }
    }
    return [...seen.values()];
  })();

  it("reads every route file Next serves", () => {
    // next.config.mjs serves route.tsx, .ts, .jsx and .js. A route file the
    // walk does not list would be served with nothing checking it.
    const unread: string[] = [];
    const visit = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) visit(full);
        else if (
          /^route\.(?:tsx|ts|jsx|js)$/.test(entry.name) &&
          !routeFiles.has(rel(full))
        ) {
          unread.push(rel(full));
        }
      }
    };
    visit(join(REPO_ROOT, "app", "api"));
    expect(unread).toEqual([]);
  });

  it("walks the whole tree", () => {
    // A floor, so a broken walk cannot pass by finding nothing: 170 route
    // files and about 260 handlers before 4.0.
    expect(routes.length).toBeGreaterThan(150);
    expect(handlers.length).toBeGreaterThan(220);
    expect(handlers.filter((row) => row.gate).length).toBeGreaterThan(180);
  });

  it("finds a gate in every handler that is not on the list", () => {
    const open = handlers
      .filter((row) => !row.gate && !ANONYMOUS[row.key]?.[row.handler])
      .map((row) => `${row.servedBy} (baseline key ${row.key})`);
    expect(
      open,
      "These handlers reach no authentication gate. Add the gate, or, if the " +
        "route is anonymous by design, add a reviewed row to ANONYMOUS.",
    ).toEqual([]);
  });

  it("has no row for a file or handler that no longer exists, or that is gated now", () => {
    const problems: string[] = [];
    for (const [key, rows] of Object.entries(ANONYMOUS)) {
      const current = currentFileOf(key);
      if (!pre40.has(key) && current !== key) {
        problems.push(`${key}: not a pre-4.0 file, yet the moves map has it`);
      }
      if (!routeFiles.has(current)) {
        problems.push(`${key}: no route file at ${current}`);
        continue;
      }
      if (!pre40.has(key) && baselineKeyOf(current) !== key) {
        problems.push(`${key}: key it by ${baselineKeyOf(current)}`);
      }
      for (const [handler, reason] of Object.entries(rows)) {
        if (!REASONS.includes(reason)) {
          problems.push(`${key} ${handler}: unknown reason ${reason}`);
        }
        const row = handlers.find(
          (h) => h.key === key && h.handler === handler,
        );
        if (!row) problems.push(`${key} ${handler}: no such handler`);
        else if (row.gate) {
          problems.push(
            `${key} ${handler}: reaches ${row.gate.join(" -> ")} now, remove the row`,
          );
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("answers 404 from every handler it lists as not-found", async () => {
    const rows = Object.entries(ANONYMOUS).flatMap(([key, methods]) =>
      Object.entries(methods)
        .filter(([, reason]) => reason === "not-found")
        .map(([method]) => [currentFileOf(key), method] as const),
    );
    expect(rows.length).toBe(7);
    for (const [file, method] of rows) {
      const abs = join(REPO_ROOT, ...file.split("/"));
      expect(existsSync(abs), file).toBe(true);
      const route = (await import(pathToFileURL(abs).href)) as Record<
        string,
        (request: NextRequest) => Promise<Response> | Response
      >;
      const response = await route[method](
        new NextRequest("https://vulnradar.dev/api/v3/no-such-route", {
          method,
        }),
      );
      expect(response.status, `${file} ${method}`).toBe(404);
    }
  });

  it("answers 410 from every handler it lists as retired", async () => {
    const rows = Object.entries(ANONYMOUS).flatMap(([key, methods]) =>
      Object.entries(methods)
        .filter(([, reason]) => reason === "retired")
        .map(([method]) => [currentFileOf(key), method] as const),
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const [file, method] of rows) {
      const abs = join(REPO_ROOT, ...file.split("/"));
      const route = (await import(pathToFileURL(abs).href)) as Record<
        string,
        (request: NextRequest) => Promise<Response> | Response
      >;
      const response = await route[method](
        new NextRequest("https://vulnradar.dev/api/v3/retired", { method }),
      );
      expect(response.status, `${file} ${method}`).toBe(410);
    }
  });

  it("names gates that exist where it says, and that some handler reaches", () => {
    for (const gate of GATES) {
      if (gate.module !== "stripe") {
        const target = resolveExport(
          loadModule(join(REPO_ROOT, ...gate.module.split("/"))),
          gate.name,
        );
        expect(target?.mod.file, `${gate.name} in ${gate.module}`).toBe(
          gate.module,
        );
      }
      expect(
        reached.has(gate.name),
        `${gate.name} is reached by no handler`,
      ).toBe(true);
    }
  });
});
