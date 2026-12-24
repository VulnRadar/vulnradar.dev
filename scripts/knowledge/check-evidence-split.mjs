// How many checks are deterministic and how many are heuristic, counted from
// what the code itself marks, for compile-checks-knowledge.mjs. Pure, so a
// test can load it.
//
// THE RULE. Every check has an evidence class (lib/scanner/evidence-class.ts).
// "proof" and "observed" are deterministic: the finding is a fact read from
// the response, a record or a handshake, or a payload that came back. "inferred"
// and "heuristic" are heuristic: a pattern that usually means the problem but
// harmless content can match. A check's class is, in order: the evidenceClass
// its pack or page check declares, the per-id table CHECK_EVIDENCE_GROUPS,
// then the default of its detection method (METHOD_CLASS). A legacy
// checks-data entry has its `type` mapped to a method first
// (LEGACY_TYPE_METHOD in confidence.ts), as the scanner does. All three
// tables are read from the source, never copied here, so this cannot drift.
// shortcut: a few checks change class per finding (INSTANCE_RULES); they are
// counted at their listed class.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const DETERMINISTIC = new Set(["proof", "observed"]);

const parse = (name, source) =>
  ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);

const str = (node) =>
  node && ts.isStringLiteralLike(node) ? node.text : undefined;

const propName = (p) =>
  ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)
    ? p.name.text
    : undefined;

/** `export const NAME ... = { "a": "b", ... }` as a plain map of strings. */
function stringMap(source, name) {
  const file = parse(`${name}.ts`, source);
  const map = {};
  const visit = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      node.name.getText(file) === name &&
      node.initializer
    ) {
      let init = node.initializer;
      while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init))
        init = init.expression;
      if (ts.isObjectLiteralExpression(init)) {
        for (const p of init.properties) {
          if (ts.isPropertyAssignment(p) && str(p.initializer) !== undefined)
            map[propName(p)] = str(p.initializer);
        }
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return map;
}

/** id -> class from the group("class", reason, [ids], confidence?) calls. */
function listedClasses(source) {
  const file = parse("evidence-class.ts", source);
  const out = {};
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "group" &&
      node.arguments.length >= 3 &&
      ts.isArrayLiteralExpression(node.arguments[2])
    ) {
      const cls = str(node.arguments[0]);
      for (const el of node.arguments[2].elements) {
        if (str(el) !== undefined && cls) out[str(el)] = cls;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

const CLASSES = ["proof", "observed", "inferred", "heuristic"];

/**
 * The class a spread factory call such as `...secret({...})` gives its check:
 * the one its argument names, else the ones written in the factory's own text
 * and the functions it calls. A factory that can give two classes (takeover
 * checks pick one per service) counts as the weaker, so the split never
 * overclaims.
 */
function classOfCall(call, funcs, file) {
  for (const a of call.arguments) {
    if (ts.isObjectLiteralExpression(a)) {
      const own = a.properties.find(
        (p) => ts.isPropertyAssignment(p) && propName(p) === "evidenceClass",
      );
      if (own && str(own.initializer)) return str(own.initializer);
    }
  }
  const found = new Set();
  const seen = new Set();
  const walk = (name, depth) => {
    const fn = funcs.get(name);
    if (!fn || seen.has(name) || depth > 4) return;
    seen.add(name);
    const text = fn.getText(file);
    for (const m of text.matchAll(/evidenceClass\b[^\n]*/g))
      for (const c of CLASSES) if (m[0].includes(`"${c}"`)) found.add(c);
    for (const m of text.matchAll(/\b([A-Za-z_]\w*)\(/g)) walk(m[1], depth + 1);
  };
  if (ts.isIdentifier(call.expression)) walk(call.expression.text, 0);
  return [...CLASSES].reverse().find((c) => found.has(c));
}

/** The string-valued `field` of a check object, own or from a spread const. */
function field(file, objectNode, consts, name, seen = new Set(), funcs) {
  let found;
  for (const p of objectNode.properties) {
    if (ts.isPropertyAssignment(p) && propName(p) === name) {
      found = str(p.initializer);
    } else if (
      ts.isSpreadAssignment(p) &&
      ts.isCallExpression(p.expression) &&
      name === "evidenceClass"
    ) {
      found ??= classOfCall(p.expression, funcs, file);
    } else if (ts.isSpreadAssignment(p) && ts.isIdentifier(p.expression)) {
      const target = consts.get(p.expression.text);
      if (target && !seen.has(target)) {
        seen.add(target);
        const inherited = field(file, target, consts, name, seen, funcs);
        if (inherited !== undefined && found === undefined) found = inherited;
      }
    }
  }
  return found;
}

function topLevelObjects(file) {
  const consts = new Map();
  const funcs = new Map();
  for (const stmt of file.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name)
      funcs.set(stmt.name.text, stmt);
    if (!ts.isVariableStatement(stmt)) continue;
    for (const d of stmt.declarationList.declarations) {
      if (d.initializer && ts.isArrowFunction(d.initializer))
        funcs.set(d.name.getText(file), d.initializer);
      let init = d.initializer;
      while (
        init &&
        (ts.isAsExpression(init) || ts.isSatisfiesExpression(init))
      )
        init = init.expression;
      if (init && ts.isObjectLiteralExpression(init))
        consts.set(d.name.getText(file), init);
    }
  }
  return { consts, funcs };
}

/**
 * @param {object} p
 * @param {string} p.root repository root
 * @param {{id:string,type?:string}[]} p.legacy checks-data entries (one per check)
 * @param {{name:string,source:string}[]} p.codeFiles page-check and pack files
 * @returns {{ deterministic:number, heuristic:number, unresolved:string[] }}
 */
export function splitChecks({ root, legacy, codeFiles }) {
  const read = (...parts) => readFileSync(join(root, ...parts), "utf8");
  const methodClass = stringMap(
    read("lib", "scanner", "evidence-class.ts"),
    "METHOD_CLASS",
  );
  const typeMethod = stringMap(
    read("lib", "scanner", "confidence.ts"),
    "LEGACY_TYPE_METHOD",
  );
  const listed = listedClasses(read("lib", "scanner", "evidence-class.ts"));

  const classes = new Map(); // id -> class
  const unresolved = [];

  // Page checks and pack checks, from the object that declares them.
  for (const { name, source } of codeFiles) {
    const file = parse(name, source);
    const { consts, funcs } = topLevelObjects(file);
    const visit = (node) => {
      if (ts.isObjectLiteralExpression(node)) {
        const idProp = node.properties.find(
          (p) =>
            ts.isPropertyAssignment(p) &&
            propName(p) === "id" &&
            ts.isStringLiteralLike(p.initializer),
        );
        if (idProp) {
          const id = idProp.initializer.text;
          const declared = field(
            file,
            node,
            consts,
            "evidenceClass",
            new Set(),
            funcs,
          );
          const method = field(file, node, consts, "method", new Set(), funcs);
          const cls = declared ?? listed[id] ?? methodClass[method];
          if (cls) classes.set(id, cls);
          else unresolved.push(`${name}:${id}`);
          return;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
  }

  for (const c of legacy) {
    if (classes.has(c.id)) continue; // a page check's own write-up
    const method = typeMethod[c.type] ?? "body-pattern";
    const cls = listed[c.id] ?? methodClass[method];
    if (cls) classes.set(c.id, cls);
    else unresolved.push(c.id);
  }

  let deterministic = 0;
  for (const cls of classes.values())
    if (DETERMINISTIC.has(cls)) deterministic++;
  return {
    deterministic,
    heuristic: classes.size - deterministic,
    total: classes.size,
    unresolved,
  };
}
