import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { REPO_ROOT, listApiRouteFiles } from "../_helpers/api-routes";
import { PLATFORM_AUDIT_EVENTS, getAuditEventDef } from "@/lib/audit/registry";

/**
 * Every audit row the code can write names a registered event, and every
 * registered platform event is either written somewhere or says why not yet.
 *
 * The types already refuse an unregistered literal at a call. This reads the
 * call sites themselves, so it also covers what the type cannot (a cast, the
 * maintenance scripts that INSERT directly) and names the file and line. It
 * reads the route tree through tests/_helpers/api-routes.ts, so it guards
 * app/api/internal, app/api/v4 and the permalinks left in app/api/v3 alike.
 *
 * The last check is the actor rule: outside the admin panel, a route that
 * logs a staff-only action has to be one only staff can reach. A team action
 * a person takes on their own team is registered as the user's, and a route
 * that files one as a staff action would make it look like staff did it.
 */
const TIMEOUT_MS = 60_000;

const posix = (path: string) => path.split(sep).join("/");

function walk(dir: string, pattern: RegExp): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, pattern));
    else if (pattern.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

/** String literals an expression can evaluate to; empty when it is computed. */
function literals(node: ts.Expression | undefined): string[] {
  if (!node) return [];
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return [node.text];
  }
  if (ts.isParenthesizedExpression(node)) return literals(node.expression);
  if (ts.isConditionalExpression(node)) {
    const both = [literals(node.whenTrue), literals(node.whenFalse)];
    return both.every((side) => side.length > 0) ? both.flat() : [];
  }
  return [];
}

const RECORDERS = new Set(["emitAuditEvent", "recordAuditEvent"]);
const LOGGERS = new Set(["logAction", "logAuditAction"]);

interface Site {
  file: string;
  where: string;
  names: string[];
}

function calleeName(call: ts.CallExpression): string | null {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return null;
}

function eventProperty(arg: ts.Expression | undefined): ts.Expression | null {
  if (!arg || !ts.isObjectLiteralExpression(arg)) return null;
  for (const prop of arg.properties) {
    if (
      ts.isPropertyAssignment(prop) &&
      ts.isIdentifier(prop.name) &&
      prop.name.text === "event"
    ) {
      return prop.initializer;
    }
  }
  return null;
}

function callSites(files: string[]): Site[] {
  const sites: Site[] = [];
  for (const abs of files) {
    const text = readFileSync(abs, "utf8");
    if (!/AuditEvent|logAction|logAuditAction|admin_audit_log/.test(text)) {
      continue;
    }
    const file = posix(relative(REPO_ROOT, abs));
    const source = ts.createSourceFile(abs, text, ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const name = calleeName(node);
        const line =
          source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        const where = `${file}:${line}`;
        if (name && RECORDERS.has(name) && node.arguments.length > 0) {
          const event = eventProperty(node.arguments[0]);
          sites.push({ file, where, names: literals(event ?? undefined) });
        } else if (name && LOGGERS.has(name) && node.arguments.length >= 3) {
          sites.push({ file, where, names: literals(node.arguments[2]) });
        } else {
          // A maintenance script's direct INSERT: query(sql, [admin, target, action, ...]).
          const [sql, params] = node.arguments;
          if (
            sql &&
            params &&
            literals(sql).some((s) =>
              s.startsWith("INSERT INTO admin_audit_log ("),
            ) &&
            ts.isArrayLiteralExpression(params)
          ) {
            sites.push({ file, where, names: literals(params.elements[2]) });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return sites;
}

const SOURCE = /\.(ts|tsx|mts|mjs)$/;
const files = () => [
  ...walk(join(REPO_ROOT, "app"), SOURCE),
  ...walk(join(REPO_ROOT, "lib"), SOURCE),
  ...walk(join(REPO_ROOT, "scripts"), SOURCE),
];

describe("audit emitters", () => {
  const sites = callSites(files());

  it(
    "finds the call sites it is supposed to be checking",
    () => {
      // A walk that matched nothing would pass every check below.
      expect(sites.length).toBeGreaterThan(60);
      expect(sites.some((s) => s.file.startsWith("scripts/"))).toBe(true);
      expect(sites.some((s) => s.names.includes("audit.dropped"))).toBe(true);
    },
    TIMEOUT_MS,
  );

  it("writes only registered names", () => {
    const unregistered = sites.flatMap((site) =>
      site.names
        .filter((name) => getAuditEventDef(name) === null)
        .map((name) => `${site.where} writes "${name}"`),
    );
    expect(unregistered).toEqual([]);
  });

  it("passes every name as a literal this test can read", () => {
    // A ternary of two literals is fine; anything computed hides the name.
    // logAuditAction forwards its caller's name, and its callers are read.
    const FORWARDERS = new Set(["lib/auth/authorization.ts"]);
    expect(
      sites
        .filter((s) => s.names.length === 0 && !FORWARDERS.has(s.file))
        .map((s) => s.where),
    ).toEqual([]);
  });

  it("emits every platform event, or says what will", () => {
    const emitted = new Set(sites.flatMap((s) => s.names));
    const problems = Object.entries(PLATFORM_AUDIT_EVENTS).flatMap(
      ([name, def]) => {
        const pending = "pending" in def ? def.pending : undefined;
        if (emitted.has(name) && pending) {
          return [`${name} has an emitter now: remove its pending note`];
        }
        if (!emitted.has(name) && !pending) {
          return [`${name} has no emitter and no pending note`];
        }
        return [];
      },
    );
    expect(problems).toEqual([]);
  });

  it("logs a staff-only action outside the admin panel only behind a staff gate", () => {
    // Routes that act for a staff member before any staff session exists:
    // the SSO callback and the invite acceptance make it, and ending an
    // impersonation runs on the impersonated user's session.
    const ALLOWED = new Set([
      "staff_oidc_login",
      "staff_invite_accepted",
      "stop_impersonate",
    ]);
    const routes = listApiRouteFiles().filter(
      (route) => !/^app\/api\/[^/]+\/admin\//.test(route.file),
    );
    const byFile = new Map<string, Site[]>();
    for (const site of sites) {
      byFile.set(site.file, [...(byFile.get(site.file) ?? []), site]);
    }
    const problems: string[] = [];
    for (const route of routes) {
      const routeSites = byFile.get(route.file);
      if (!routeSites) continue;
      // viewerIsSupportStaff is requirePermission for the support inbox.
      const gated =
        /\b(requireStaff|requireAdmin|requirePermission|viewerIsSupportStaff)\s*\(/.test(
          readFileSync(route.abs, "utf8"),
        );
      for (const site of routeSites) {
        for (const name of site.names) {
          const actors = getAuditEventDef(name)?.actors ?? [];
          const staffOnly = actors.every((kind) => kind === "staff");
          if (staffOnly && !gated && !ALLOWED.has(name)) {
            problems.push(`${site.where} logs the staff action "${name}"`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("walks the moved route tree, not a fixed version directory", () => {
    const spaces = new Set(listApiRouteFiles().map((r) => r.space));
    expect(spaces.has("internal")).toBe(true);
    expect(spaces.has("v4")).toBe(true);
  });
});
