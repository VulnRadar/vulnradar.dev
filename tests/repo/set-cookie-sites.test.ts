import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Every cookie this app sets carries httpOnly: true, a sameSite, secure:
 * cookiesRequireHttps() and path "/", checked at each Set-Cookie site rather
 * than per route. The flags used to be asserted route by route, so a new
 * cookies().set somewhere no route test looked could ship without sameSite,
 * or with a Secure decided from NODE_ENV, and nothing would notice. Path "/"
 * is also what the __Host- prefix on the session cookies requires.
 *
 * Read with the TypeScript compiler, not a regex: a call is found by shape
 * (a .set on cookies(), on a store taken from it, or on a response's
 * .cookies), and its options are resolved from an object literal, a named
 * object in the same file, spreads of those, or a function (in the same file
 * or imported) that returns one. Options that cannot be resolved that way
 * fail with their file and line, so the check never passes by not looking.
 *
 * The locale cookie (vr_locale) is the one named exception, and only for
 * httpOnly: it holds a language code, not a credential, and is meant to be
 * readable by the client.
 */

const ROOT = resolve(__dirname, "../..");
const LOCALE_COOKIE_NAMES = new Set(["LOCALE_COOKIE", "vr_locale"]);

type Props = Map<string, ts.Expression>;
type Site = { where: string; name: string };
type Problem = string;

function parse(file: string, text = readFileSync(file, "utf8")) {
  return ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

function unwrap(node: ts.Expression): ts.Expression {
  let e = node;
  while (
    ts.isParenthesizedExpression(e) ||
    ts.isAwaitExpression(e) ||
    ts.isAsExpression(e) ||
    ts.isSatisfiesExpression(e) ||
    ts.isNonNullExpression(e)
  ) {
    e = e.expression;
  }
  return e;
}

function isCookiesCall(node: ts.Expression): boolean {
  const e = unwrap(node);
  return (
    ts.isCallExpression(e) &&
    ts.isIdentifier(e.expression) &&
    e.expression.text === "cookies"
  );
}

/** `const x = await cookies()` and friends, by name, for one file. */
function cookieStoreNames(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      isCookiesCall(node.initializer)
    ) {
      names.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return names;
}

function isCookieReceiver(node: ts.Expression, stores: Set<string>): boolean {
  const e = unwrap(node);
  if (isCookiesCall(e)) return true;
  if (ts.isIdentifier(e)) return stores.has(e.text);
  // response.cookies, NextResponse.next().cookies; never this.cookies, which
  // is the scanner's own cookie jar, a Map.
  return (
    ts.isPropertyAccessExpression(e) &&
    e.name.text === "cookies" &&
    e.expression.kind !== ts.SyntaxKind.ThisKeyword
  );
}

function topLevelObject(
  sf: ts.SourceFile,
  name: string,
): ts.Expression | undefined {
  let found: ts.Expression | undefined;
  const visit = (node: ts.Node) => {
    if (found) return;
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name &&
      node.initializer
    ) {
      found = node.initializer;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

/** The single object a function returns, if it returns exactly one. */
function returnedObject(
  fn: ts.SignatureDeclaration,
): ts.Expression | undefined {
  if (
    ts.isArrowFunction(fn) &&
    !ts.isBlock(fn.body) &&
    ts.isObjectLiteralExpression(unwrap(fn.body))
  ) {
    return fn.body;
  }
  const body = (fn as ts.FunctionLikeDeclarationBase).body;
  if (!body || !ts.isBlock(body)) return undefined;
  const returns = body.statements.filter(ts.isReturnStatement);
  if (returns.length !== 1 || !returns[0].expression) return undefined;
  return returns[0].expression;
}

function functionIn(
  sf: ts.SourceFile,
  name: string,
): ts.SignatureDeclaration | undefined {
  for (const statement of sf.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) {
      return statement;
    }
    if (ts.isVariableStatement(statement)) {
      for (const d of statement.declarationList.declarations) {
        if (
          ts.isIdentifier(d.name) &&
          d.name.text === name &&
          d.initializer &&
          (ts.isArrowFunction(d.initializer) ||
            ts.isFunctionExpression(d.initializer))
        ) {
          return d.initializer;
        }
      }
    }
  }
  return undefined;
}

/** Where an `@/` or relative import of `name` in `sf` is declared. */
function importedSource(
  sf: ts.SourceFile,
  name: string,
): ts.SourceFile | undefined {
  for (const statement of sf.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      continue;
    }
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    if (!bindings.elements.some((el) => el.name.text === name)) continue;
    const spec = statement.moduleSpecifier.text;
    const base = spec.startsWith("@/")
      ? join(ROOT, spec.slice(2))
      : spec.startsWith(".")
        ? resolve(sf.fileName, "..", spec)
        : undefined;
    if (!base) return undefined;
    for (const candidate of [
      `${base}.ts`,
      `${base}.tsx`,
      join(base, "index.ts"),
    ]) {
      if (existsSync(candidate)) return parse(candidate);
    }
  }
  return undefined;
}

/** The properties an options expression resolves to, or why it does not. */
function resolveOptions(
  sf: ts.SourceFile,
  node: ts.Expression,
  depth = 0,
): Props | string {
  if (depth > 5) return "options nest too deeply to resolve";
  const e = unwrap(node);
  if (ts.isObjectLiteralExpression(e)) {
    const props: Props = new Map();
    for (const p of e.properties) {
      if (ts.isSpreadAssignment(p)) {
        const spread = resolveOptions(sf, p.expression, depth + 1);
        if (typeof spread === "string") return spread;
        for (const [k, v] of spread) props.set(k, v);
      } else if (
        ts.isPropertyAssignment(p) &&
        !ts.isComputedPropertyName(p.name)
      ) {
        props.set(p.name.getText(sf), p.initializer);
      } else if (ts.isShorthandPropertyAssignment(p)) {
        props.set(p.name.text, p.name);
      } else {
        return `options carry a property the check cannot read (${p.getText(sf)})`;
      }
    }
    return props;
  }
  if (ts.isIdentifier(e)) {
    const init = topLevelObject(sf, e.text);
    if (init) return resolveOptions(sf, init, depth + 1);
    return `options \`${e.text}\` are not an object declared in this file`;
  }
  if (
    ts.isCallExpression(e) &&
    ts.isIdentifier(e.expression) &&
    e.arguments.length === 0
  ) {
    const name = e.expression.text;
    const local = functionIn(sf, name);
    const source = local ? sf : importedSource(sf, name);
    const fn = local ?? (source && functionIn(source, name));
    const returned = fn && returnedObject(fn);
    if (source && returned) return resolveOptions(source, returned, depth + 1);
    return `options come from \`${name}()\`, which does not return one object literal`;
  }
  return `options \`${e.getText(sf)}\` cannot be resolved statically`;
}

function isTrue(e: ts.Expression | undefined) {
  return !!e && unwrap(e).kind === ts.SyntaxKind.TrueKeyword;
}

function isCookiesRequireHttps(e: ts.Expression | undefined) {
  if (!e) return false;
  const u = unwrap(e);
  return (
    ts.isCallExpression(u) &&
    ts.isIdentifier(u.expression) &&
    u.expression.text === "cookiesRequireHttps" &&
    u.arguments.length === 0
  );
}

function isRootPath(e: ts.Expression | undefined) {
  if (!e) return false;
  const u = unwrap(e);
  return ts.isStringLiteralLike(u) && u.text === "/";
}

/** Every cookie .set call in one file, and what is wrong with each. */
function checkSource(
  file: string,
  text?: string,
): { sites: Site[]; problems: Problem[] } {
  const sf = parse(file, text);
  const stores = cookieStoreNames(sf);
  const sites: Site[] = [];
  const problems: Problem[] = [];
  const rel = relative(ROOT, file).split(sep).join("/");

  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "set" &&
      isCookieReceiver(node.expression.expression, stores)
    ) {
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      const where = `${rel}:${line}`;
      const [first, , third] = node.arguments;
      // set(name, value, options) or set({ name, value, ...options }).
      const objectForm =
        node.arguments.length === 1 &&
        first &&
        ts.isObjectLiteralExpression(unwrap(first));
      const optionsNode = objectForm ? first : third;
      const nameNode = objectForm ? undefined : first;
      let name = nameNode ? nameNode.getText(sf) : "(object form)";
      if (nameNode && ts.isStringLiteralLike(unwrap(nameNode))) {
        name = (unwrap(nameNode) as ts.StringLiteralLike).text;
      }
      sites.push({ where, name });

      if (!optionsNode) {
        problems.push(`${where} ${name}: sets a cookie with no options`);
      } else {
        const props = resolveOptions(sf, optionsNode);
        if (typeof props === "string") {
          problems.push(`${where} ${name}: ${props}`);
        } else {
          if (objectForm) {
            const n = props.get("name");
            name = n ? n.getText(sf) : name;
          }
          const isLocale = LOCALE_COOKIE_NAMES.has(name);
          if (!isLocale && !isTrue(props.get("httpOnly"))) {
            problems.push(`${where} ${name}: httpOnly is not true`);
          }
          if (!props.has("sameSite")) {
            problems.push(`${where} ${name}: no sameSite`);
          }
          if (!isCookiesRequireHttps(props.get("secure"))) {
            problems.push(
              `${where} ${name}: secure is not cookiesRequireHttps()`,
            );
          }
          if (!isRootPath(props.get("path"))) {
            problems.push(`${where} ${name}: path is not "/"`);
          }
          if (props.has("domain")) {
            problems.push(`${where} ${name}: sets a Domain`);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { sites, problems };
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules") continue;
      out.push(...sourceFiles(full));
    } else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

const files = [
  ...sourceFiles(join(ROOT, "app")),
  ...sourceFiles(join(ROOT, "lib")),
  join(ROOT, "middleware.ts"),
];
const results = files.map((file) => checkSource(file));
const allSites = results.flatMap((r) => r.sites);
const allProblems = results.flatMap((r) => r.problems);

describe("every Set-Cookie site", () => {
  it("carries httpOnly, sameSite, secure: cookiesRequireHttps() and path /", () => {
    expect(allProblems).toEqual([]);
  });

  // A walker that stopped matching would pass the check above by finding
  // nothing, so the sites it has to see are named.
  it("finds the sites it is meant to guard", () => {
    const where = (file: string, name: string) =>
      allSites.some((s) => s.where.startsWith(`${file}:`) && s.name === name);
    expect(where("lib/auth/auth.ts", "sessionCookieName()")).toBe(true);
    expect(
      where("lib/auth/impersonation.ts", "impersonationReturnCookieName()"),
    ).toBe(true);
    expect(
      where("app/api/v3/auth/update/route.ts", "sessionCookieName()"),
    ).toBe(true);
    expect(
      where("app/api/v3/auth/sessions/route.ts", "sessionCookieName()"),
    ).toBe(true);
    expect(where("app/api/v3/auth/2fa/verify/route.ts", "STEP_UP_COOKIE")).toBe(
      true,
    );
    expect(
      where("app/api/v3/auth/login/route.ts", "AUTH_2FA_PENDING_COOKIE"),
    ).toBe(true);
    expect(where("app/api/v3/account/language/route.ts", "LOCALE_COOKIE")).toBe(
      true,
    );
    expect(allSites.length).toBeGreaterThanOrEqual(15);
  });
});

describe("the Set-Cookie check itself", () => {
  const fake = join(ROOT, "app", "api", "fake", "route.ts");
  const check = (body: string) =>
    checkSource(
      fake,
      `import { cookies } from "next/headers";\nimport { cookiesRequireHttps } from "@/lib/auth/cookie-secure";\nexport async function POST() {\n${body}\n}\n`,
    );

  it("fails a new cookies().set without sameSite, naming its file and line", () => {
    const { problems } = check(
      `  (await cookies()).set("x", "1", { httpOnly: true, secure: cookiesRequireHttps(), path: "/" });`,
    );
    expect(problems).toEqual(["app/api/fake/route.ts:4 x: no sameSite"]);
  });

  it("fails options it cannot resolve, naming its file and line", () => {
    const { problems } = check(
      `  const store = await cookies();\n  store.set("x", "1", makeOptions(1));`,
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^app\/api\/fake\/route\.ts:5 x: /);
  });

  it("fails a Secure decided from NODE_ENV and a missing path", () => {
    const { problems } = check(
      `  const res = new Response();\n  const opts = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production" };\n  (res as any).cookies.set("x", "1", opts);`,
    );
    expect(problems).toEqual([
      "app/api/fake/route.ts:6 x: secure is not cookiesRequireHttps()",
      'app/api/fake/route.ts:6 x: path is not "/"',
    ]);
  });

  it("resolves spreads of a named object in the same file", () => {
    const { sites, problems } = check(
      `  const base = { httpOnly: true, sameSite: "lax" as const, secure: cookiesRequireHttps(), path: "/" };\n  (await cookies()).set("x", "1", { ...base, maxAge: 5 });`,
    );
    expect(sites).toHaveLength(1);
    expect(problems).toEqual([]);
  });

  it("leaves a Map's set alone", () => {
    const { sites } = check(`  const m = new Map();\n  m.set("x", 1);`);
    expect(sites).toEqual([]);
  });
});
