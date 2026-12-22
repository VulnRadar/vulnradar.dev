// Reading TypeScript and JSX source with no TypeScript toolchain.
//
// The knowledge compilers run under plain node before `next build`, and tsx is
// not installed, so a docs page cannot be imported. What they can do is read
// the source as text. The first generation of this did it with regular
// expressions, and each one had a hole: `[^>]*?` stopped at the first `>` in an
// attribute, a brace-counting loop was fooled by a brace inside a string, and
// `{expression}` children were deleted, so a sentence that reads "up to
// {max / 1000} seconds" compiled as "up to and seconds".
//
// This file replaces them with a scanner that knows about strings, template
// literals, comments and JSX, and a small evaluator for the expressions the
// pages and the config files actually use: literals, arithmetic, property
// access, constants imported from lib/config. Anything it cannot evaluate comes
// back as `undefined`, and the callers treat that as "not known" rather than
// guessing.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { APP_URL_PLACEHOLDER } from "../../lib/ai/knowledge-tokens.mjs";

const PAIRS = { "(": ")", "[": "]", "{": "}" };
const CLOSERS = new Set([")", "]", "}"]);

/** Index just past a // or block comment starting at i, or i when there is none. */
export function skipComment(src, i) {
  if (src[i] !== "/") return i;
  if (src[i + 1] === "/") {
    const end = src.indexOf("\n", i);
    return end === -1 ? src.length : end;
  }
  if (src[i + 1] === "*") {
    const end = src.indexOf("*/", i + 2);
    return end === -1 ? src.length : end + 2;
  }
  return i;
}

export function skipString(src, i) {
  const quote = src[i];
  let j = i + 1;
  while (j < src.length) {
    if (src[j] === "\\") j += 2;
    else if (src[j] === quote) return j + 1;
    else j++;
  }
  return src.length;
}

export function skipTemplate(src, i) {
  let j = i + 1;
  while (j < src.length) {
    const c = src[j];
    if (c === "\\") j += 2;
    else if (c === "`") return j + 1;
    else if (c === "$" && src[j + 1] === "{") {
      const end = scanBalanced(src, j + 1);
      if (end === -1) return src.length;
      j = end + 1;
    } else j++;
  }
  return src.length;
}

/**
 * True when the "<" at i opens JSX rather than comparing or opening a generic.
 * JSX only starts where an expression can, so the character before it decides.
 */
function startsJsx(src, i) {
  if (!/[A-Za-z>]/.test(src[i + 1] ?? "")) return false;
  let j = i - 1;
  while (j >= 0 && /\s/.test(src[j])) j--;
  return (
    j < 0 ||
    "(,:=?[{&|>".includes(src[j]) ||
    /\breturn$/.test(src.slice(0, j + 1))
  );
}

/** Index of the ">" that ends the opening tag whose "<" is at i. */
function openingTagEnd(src, i) {
  let j = i + 1;
  while (j < src.length) {
    const c = src[j];
    if (c === '"' || c === "'") j = skipString(src, j);
    else if (c === "{") {
      const end = scanBalanced(src, j);
      j = end === -1 ? src.length : end + 1;
    } else if (c === ">") return j;
    else j++;
  }
  return src.length;
}

/** Index just past the JSX element or fragment that starts at i. */
export function skipJsx(src, i) {
  let depth = 0;
  let j = i;
  while (j < src.length) {
    if (src[j] === "<") {
      if (src[j + 1] === "/") {
        const end = src.indexOf(">", j);
        j = end === -1 ? src.length : end + 1;
        depth--;
        if (depth <= 0) return j;
        continue;
      }
      const end = openingTagEnd(src, j);
      j = end + 1;
      if (src[end - 1] === "/") {
        if (depth === 0) return j;
      } else depth++;
      continue;
    }
    if (src[j] === "{") {
      const end = scanBalanced(src, j);
      j = end === -1 ? src.length : end + 1;
      continue;
    }
    j++;
  }
  return src.length;
}

/** Index of the bracket that closes the one at `open`, or -1. */
export function scanBalanced(src, open) {
  const stack = [PAIRS[src[open]]];
  let i = open + 1;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'") {
      i = skipString(src, i);
      continue;
    }
    if (c === "`") {
      i = skipTemplate(src, i);
      continue;
    }
    if (c === "/") {
      const next = skipComment(src, i);
      if (next !== i) {
        i = next;
        continue;
      }
    }
    if (c === "<" && startsJsx(src, i)) {
      i = skipJsx(src, i);
      continue;
    }
    if (PAIRS[c]) stack.push(PAIRS[c]);
    else if (CLOSERS.has(c) && c === stack[stack.length - 1]) {
      stack.pop();
      if (stack.length === 0) return i;
    }
    i++;
  }
  return -1;
}

/** Split on a separator that sits outside every string, comment, bracket and JSX element. */
export function splitTopLevel(src, sep = ",") {
  const parts = [];
  let depth = 0;
  let start = 0;
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'") {
      i = skipString(src, i);
      continue;
    }
    if (c === "`") {
      i = skipTemplate(src, i);
      continue;
    }
    if (c === "/") {
      const next = skipComment(src, i);
      if (next !== i) {
        i = next;
        continue;
      }
    }
    if (c === "<" && startsJsx(src, i)) {
      i = skipJsx(src, i);
      continue;
    }
    if (PAIRS[c]) depth++;
    else if (CLOSERS.has(c)) depth--;
    else if (c === sep && depth === 0) {
      parts.push(src.slice(start, i));
      start = i + 1;
    }
    i++;
  }
  parts.push(src.slice(start));
  return parts;
}

function decodeEscapes(s) {
  return s.replace(
    /\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(\r?\n)|([\s\S]))/g,
    (_, cp, u4, x2, lineBreak, ch) => {
      if (cp) return String.fromCodePoint(parseInt(cp, 16));
      if (u4) return String.fromCharCode(parseInt(u4, 16));
      if (x2) return String.fromCharCode(parseInt(x2, 16));
      if (lineBreak) return "";
      return { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", 0: "\0" }[ch] ?? ch;
    },
  );
}

/** JSX the evaluator met as a value. Its text is read later, by stripJsx. */
export class JsxText {
  constructor(source) {
    this.source = source;
  }
}

class ParseFailure extends Error {}

/**
 * Evaluates one expression. `ctx.lookup(name)` supplies identifiers;
 * `ctx.placeholder`, when set, stands in for a `${...}` that cannot be
 * evaluated, so a code sample keeps its shape instead of being thrown away.
 * Returns undefined for anything it cannot work out.
 */
export function evaluate(src, ctx) {
  try {
    const parser = new ExprParser(src, ctx);
    const value = parser.parseExpression();
    parser.skipSpace();
    return parser.i >= src.length ? value : undefined;
  } catch (error) {
    if (error instanceof ParseFailure) return undefined;
    throw error;
  }
}

const NUMBER_RE = /\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?/y;
const IDENT_RE = /[A-Za-z_$][\w$]*/y;

function callMethod(target, name, args) {
  if (typeof target === "number" && name === "toLocaleString") {
    return target.toLocaleString("en-US");
  }
  if (Array.isArray(target)) {
    if (name === "indexOf") return target.indexOf(args[0]);
    if (name === "includes") return target.includes(args[0]);
    if (name === "join" && target.every((v) => v !== undefined)) {
      return target.join(args[0] ?? ",");
    }
    if (name === "slice" && args.every((a) => typeof a === "number")) {
      return target.slice(...args);
    }
  }
  if (typeof target === "string") {
    if (name === "toUpperCase") return target.toUpperCase();
    if (name === "toLowerCase") return target.toLowerCase();
    if (name === "replace" && typeof args[0] === "string") {
      return target.replace(args[0], String(args[1] ?? ""));
    }
  }
  return undefined;
}

class ExprParser {
  constructor(src, ctx) {
    this.src = src;
    this.ctx = ctx;
    this.i = 0;
  }

  fail() {
    throw new ParseFailure();
  }

  skipSpace() {
    for (;;) {
      while (/\s/.test(this.src[this.i] ?? "x")) this.i++;
      const next = skipComment(this.src, this.i);
      if (next === this.i) return;
      this.i = next;
    }
  }

  eat(token) {
    this.skipSpace();
    if (this.src.startsWith(token, this.i)) {
      this.i += token.length;
      return true;
    }
    return false;
  }

  /** The rest of the text belongs to something this evaluator does not model. */
  giveUp() {
    this.i = this.src.length;
    return undefined;
  }

  parseExpression() {
    const value = this.parseOr();
    this.skipSpace();
    if (
      /^as\s/.test(this.src.slice(this.i)) ||
      /^satisfies\s/.test(this.src.slice(this.i))
    ) {
      this.i = this.src.length;
    } else if (this.src[this.i] === "?" && this.src[this.i + 1] !== "?") {
      this.i++;
      const yes = this.parseExpression();
      if (!this.eat(":")) this.fail();
      const no = this.parseExpression();
      return value === undefined ? undefined : value ? yes : no;
    }
    return value;
  }

  parseOr() {
    let left = this.parseAdd();
    for (;;) {
      if (this.eat("||") || this.eat("??")) {
        const right = this.parseAdd();
        left = left || right;
      } else return left;
    }
  }

  parseAdd() {
    let left = this.parseMul();
    for (;;) {
      this.skipSpace();
      const c = this.src[this.i];
      if (c !== "+" && c !== "-") return left;
      this.i++;
      const right = this.parseMul();
      if (left === undefined || right === undefined) left = undefined;
      else if (c === "+") left = left + right;
      else if (typeof left === "number" && typeof right === "number") {
        left = left - right;
      } else left = undefined;
    }
  }

  parseMul() {
    let left = this.parseUnary();
    for (;;) {
      this.skipSpace();
      const c = this.src[this.i];
      if (c !== "*" && c !== "/" && c !== "%") return left;
      this.i++;
      const right = this.parseUnary();
      if (typeof left !== "number" || typeof right !== "number")
        left = undefined;
      else
        left =
          c === "*" ? left * right : c === "/" ? left / right : left % right;
    }
  }

  parseUnary() {
    this.skipSpace();
    const c = this.src[this.i];
    if (c === "-") {
      this.i++;
      const v = this.parseUnary();
      return typeof v === "number" ? -v : undefined;
    }
    if (c === "!" && this.src[this.i + 1] !== "=") {
      this.i++;
      const v = this.parseUnary();
      return v === undefined ? undefined : !v;
    }
    return this.parsePostfix();
  }

  parsePostfix() {
    let value = this.parsePrimary();
    for (;;) {
      this.skipSpace();
      const c = this.src[this.i];
      if (c === "." || (c === "?" && this.src[this.i + 1] === ".")) {
        this.i += c === "?" ? 2 : 1;
        this.skipSpace();
        IDENT_RE.lastIndex = this.i;
        const m = IDENT_RE.exec(this.src);
        if (!m) this.fail();
        this.i += m[0].length;
        this.skipSpace();
        if (this.src[this.i] === "(") {
          const close = scanBalanced(this.src, this.i);
          if (close === -1) this.fail();
          const args = splitTopLevel(this.src.slice(this.i + 1, close))
            .filter((a) => a.trim() !== "")
            .map((a) => evaluate(a, this.ctx));
          this.i = close + 1;
          const member =
            value !== null &&
            typeof value === "object" &&
            Object.hasOwn(value, m[0])
              ? value[m[0]]
              : undefined;
          value =
            typeof member === "function"
              ? member(args)
              : callMethod(value, m[0], args);
        } else {
          value =
            value !== null &&
            typeof value === "object" &&
            Object.hasOwn(value, m[0])
              ? value[m[0]]
              : typeof value === "string" && m[0] === "length"
                ? value.length
                : undefined;
        }
      } else if (c === "[") {
        const close = scanBalanced(this.src, this.i);
        if (close === -1) this.fail();
        const index = evaluate(this.src.slice(this.i + 1, close), this.ctx);
        this.i = close + 1;
        value =
          value !== null &&
          typeof value === "object" &&
          index !== undefined &&
          Object.hasOwn(value, index)
            ? value[index]
            : undefined;
      } else if (c === "(") {
        const close = scanBalanced(this.src, this.i);
        if (close === -1) this.fail();
        const fn =
          typeof value === "function"
            ? value
            : this.ctx.functions?.get(this.lastIdent);
        const args = splitTopLevel(this.src.slice(this.i + 1, close))
          .filter((a) => a.trim() !== "")
          .map((a) => evaluate(a, this.ctx));
        this.i = close + 1;
        value = fn ? fn(args) : undefined;
      } else if (c === "!" && this.src[this.i + 1] !== "=") {
        this.i++;
      } else return value;
      this.lastIdent = undefined;
    }
  }

  parsePrimary() {
    this.skipSpace();
    const src = this.src;
    const c = src[this.i];
    if (c === undefined) this.fail();
    if (/\d/.test(c)) {
      NUMBER_RE.lastIndex = this.i;
      const m = NUMBER_RE.exec(src);
      this.i += m[0].length;
      return Number(m[0].replaceAll("_", ""));
    }
    if (c === '"' || c === "'") {
      const end = skipString(src, this.i);
      const text = decodeEscapes(src.slice(this.i + 1, end - 1));
      this.i = end;
      return text;
    }
    if (c === "`") return this.parseTemplate();
    if (c === "(") {
      const close = scanBalanced(src, this.i);
      if (close === -1) this.fail();
      const after = src.slice(close + 1).trimStart();
      if (after.startsWith("=>") || after.startsWith(":")) return this.giveUp();
      const inner = evaluate(src.slice(this.i + 1, close), this.ctx);
      this.i = close + 1;
      return inner;
    }
    if (c === "[") return this.parseArray();
    if (c === "{") return this.parseObject();
    if (c === "<") {
      const end = skipJsx(src, this.i);
      const jsx = new JsxText(src.slice(this.i, end));
      this.i = end;
      return jsx;
    }
    IDENT_RE.lastIndex = this.i;
    const m = IDENT_RE.exec(src);
    if (!m) this.fail();
    const name = m[0];
    this.i += name.length;
    if (name === "true") return true;
    if (name === "false") return false;
    if (name === "null") return null;
    if (name === "undefined") return undefined;
    this.skipSpace();
    if (
      src.startsWith("=>", this.i) ||
      name === "new" ||
      name === "function" ||
      name === "async"
    ) {
      return this.giveUp();
    }
    this.lastIdent = name;
    return this.ctx.lookup(name);
  }

  parseTemplate() {
    const src = this.src;
    const end = skipTemplate(src, this.i);
    const body = src.slice(this.i + 1, end - 1);
    this.i = end;
    let out = "";
    let j = 0;
    while (j < body.length) {
      if (body[j] === "\\") {
        out += decodeEscapes(body.slice(j, j + 2));
        j += 2;
      } else if (body[j] === "$" && body[j + 1] === "{") {
        const close = scanBalanced(body, j + 1);
        if (close === -1) this.fail();
        const value = evaluate(body.slice(j + 2, close), this.ctx);
        if (
          value === undefined ||
          value === null ||
          typeof value === "object"
        ) {
          if (this.ctx.placeholder === undefined) this.fail();
          out += this.ctx.placeholder;
        } else out += String(value);
        j = close + 1;
      } else out += body[j++];
    }
    return out;
  }

  parseArray() {
    const close = scanBalanced(this.src, this.i);
    if (close === -1) this.fail();
    const inner = this.src.slice(this.i + 1, close);
    this.i = close + 1;
    const out = [];
    for (const raw of splitTopLevel(inner)) {
      const part = raw.trim();
      if (part === "" || skipCommentOnly(part)) continue;
      if (part.startsWith("...")) {
        const spread = evaluate(part.slice(3), this.ctx);
        if (!Array.isArray(spread)) return undefined;
        out.push(...spread);
      } else out.push(evaluate(part, this.ctx));
    }
    return out;
  }

  parseObject() {
    const close = scanBalanced(this.src, this.i);
    if (close === -1) this.fail();
    const inner = this.src.slice(this.i + 1, close);
    this.i = close + 1;
    const out = {};
    for (const raw of splitTopLevel(inner)) {
      const part = stripLeadingComments(raw);
      if (part === "") continue;
      if (part.startsWith("...")) {
        const spread = evaluate(part.slice(3), this.ctx);
        if (spread === null || typeof spread !== "object") return undefined;
        Object.assign(out, spread);
        continue;
      }
      if (part.startsWith("[")) {
        const end = scanBalanced(part, 0);
        const computed =
          end === -1 ? undefined : evaluate(part.slice(1, end), this.ctx);
        const rest = part.slice(end + 1).trimStart();
        if (computed === undefined || !rest.startsWith(":")) return undefined;
        out[String(computed)] = evaluate(rest.slice(1), this.ctx);
        continue;
      }
      const m = /^(?:([A-Za-z_$][\w$]*)|"([^"]*)"|'([^']*)')\s*(:)?/.exec(part);
      // An entry it cannot read means the object is not what the source says it is.
      if (!m) return undefined;
      const key = m[1] ?? m[2] ?? m[3];
      out[key] = m[4]
        ? evaluate(part.slice(m[0].length), this.ctx)
        : this.ctx.lookup(key);
    }
    return out;
  }
}

function skipCommentOnly(part) {
  return stripLeadingComments(part) === "";
}

function stripLeadingComments(text) {
  let i = 0;
  for (;;) {
    while (/\s/.test(text[i] ?? "x")) i++;
    const next = skipComment(text, i);
    if (next === i) break;
    i = next;
  }
  return text.slice(i).trim();
}

/**
 * `export const NAME = <expression>;` declarations of a file, as source text.
 * `names` limits what is read, so a 3,800 line registry is not walked for the
 * three constants a page needs.
 */
export function readDeclarations(src, { exported = true } = {}) {
  const decls = new Map();
  const re = exported
    ? /^export const (\w+)(?::\s*[^=\n]+?)?\s*=\s*/gm
    : /^(?:export )?const (\w+)(?::\s*[^=\n]+?)?\s*=\s*/gm;
  let m;
  while ((m = re.exec(src)) !== null) {
    const start = re.lastIndex;
    const end = statementEnd(src, start);
    if (!decls.has(m[1])) decls.set(m[1], src.slice(start, end));
    re.lastIndex = end;
  }
  return decls;
}

function statementEnd(src, start) {
  let i = start;
  let depth = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'") i = skipString(src, i);
    else if (c === "`") i = skipTemplate(src, i);
    else if (c === "/" && skipComment(src, i) !== i) i = skipComment(src, i);
    else if (c === "<" && startsJsx(src, i)) i = skipJsx(src, i);
    else {
      if (PAIRS[c]) depth++;
      else if (CLOSERS.has(c)) depth--;
      else if (c === ";" && depth === 0) return i;
      i++;
    }
  }
  return src.length;
}

/** Local `function name(a, b) { return <expression>; }` helpers, callable by the evaluator. */
export function readSimpleFunctions(src, lookup) {
  const fns = new Map();
  const re = /^(?:export )?function (\w+)\(([^)]*)\)[^{]*\{\s*return\s+/gm;
  let m;
  while ((m = re.exec(src)) !== null) {
    const params = m[2]
      .split(",")
      .map((p) => p.trim().split(/[:=\s]/)[0])
      .filter(Boolean);
    const start = re.lastIndex;
    const end = statementEnd(src, start);
    const body = src.slice(start, end);
    fns.set(m[1], (args) => {
      const bound = new Map(params.map((p, i) => [p, args[i]]));
      return evaluate(body, {
        lookup: (name) => (bound.has(name) ? bound.get(name) : lookup(name)),
      });
    });
  }
  return fns;
}

/**
 * Every constant a docs page or the settings registry can name, read from the
 * files that define them. Resolved lazily and memoised: a constant is only
 * evaluated when something asks for it, and a cycle resolves to undefined.
 */
export function loadConstants(root) {
  const files = [
    "lib/config/config-values.ts",
    "lib/config/check-stats.generated.ts",
    "lib/config/client-constants.ts",
    "lib/config/constants.ts",
  ];
  const decls = new Map();
  for (const file of files) {
    const path = join(root, file);
    if (!existsSync(path)) continue;
    for (const [name, expr] of readDeclarations(readFileSync(path, "utf8"))) {
      if (!decls.has(name)) decls.set(name, expr);
    }
  }
  const cache = new Map();
  const resolving = new Set();
  const lookup = (name) => {
    if (name === "process") return { env: {} };
    if (cache.has(name)) return cache.get(name);
    if (!decls.has(name) || resolving.has(name)) return undefined;
    resolving.add(name);
    const value = evaluate(decls.get(name), { lookup });
    resolving.delete(name);
    cache.set(name, value);
    return value;
  };
  return lookup;
}

/** The constants of one source file layered over `fallback`, plus its helper functions. */
export function fileScope(src, fallback) {
  const decls = readDeclarations(src, { exported: false });
  const cache = new Map();
  const resolving = new Set();
  const ctx = {
    has: (name) => decls.has(name),
    lookup: (name) => {
      // Known only to the running server, which fills it in.
      if (name === "APP_URL") return APP_URL_PLACEHOLDER;
      if (cache.has(name)) return cache.get(name);
      if (decls.has(name) && !resolving.has(name)) {
        resolving.add(name);
        const value = evaluate(decls.get(name), ctx);
        resolving.delete(name);
        cache.set(name, value);
        return value;
      }
      return fallback(name);
    },
  };
  ctx.functions = readSimpleFunctions(src, ctx.lookup);
  return ctx;
}

const OBJECT_API = {
  keys: ([o]) =>
    o !== null && typeof o === "object" ? Object.keys(o) : undefined,
  values: ([o]) =>
    o !== null && typeof o === "object" ? Object.values(o) : undefined,
  entries: ([o]) =>
    o !== null && typeof o === "object" ? Object.entries(o) : undefined,
};

function parseImports(src) {
  const imports = new Map();
  for (const m of src.matchAll(
    /^import\s+(?!type\b)\{([^}]*)\}\s+from\s+"([^"]+)";/gm,
  )) {
    for (const part of m[1].split(",")) {
      const text = part.trim();
      if (!text || text.startsWith("type ")) continue;
      const [name, alias] = text.split(/\s+as\s+/).map((x) => x.trim());
      imports.set(alias ?? name, { spec: m[2], name });
    }
  }
  return imports;
}

function parseReexports(src) {
  const out = [];
  for (const m of src.matchAll(
    /^export\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"([^"]+)";/gm,
  )) {
    const names = new Map();
    for (const part of m[1].split(",")) {
      const [name, alias] = part
        .trim()
        .split(/\s+as\s+/)
        .map((x) => x.trim());
      if (name && !name.startsWith("type ")) names.set(alias ?? name, name);
    }
    out.push({ spec: m[2], names });
  }
  for (const m of src.matchAll(/^export\s+\*\s+from\s+"([^"]+)";/gm))
    out.push({ spec: m[1], names: null });
  return out;
}

/**
 * Follows `import { X } from "..."` (and `export ... from`) across the repo, so
 * a docs page's `{TEAM_ROLE_NAMES.length}` is read from the file that defines
 * it instead of from a list of files the compiler was told about. Resolving is
 * lazy, memoised per file, and gives up (undefined) on a cycle or on anything
 * the evaluator does not model.
 */
export function createResolver(root) {
  const constants = loadConstants(root);
  const scopes = new Map();
  const inProgress = new Set();

  const builtins = (name) => (name === "Object" ? OBJECT_API : constants(name));

  function find(spec, from) {
    let base;
    if (spec.startsWith("@/")) base = join(root, spec.slice(2));
    else if (spec.startsWith(".")) base = join(dirname(from), spec);
    else return null;
    for (const candidate of [
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.mjs`,
      join(base, "index.ts"),
      join(base, "index.tsx"),
    ]) {
      if (existsSync(candidate)) return candidate;
    }
    return null;
  }

  function scope(file) {
    if (scopes.has(file)) return scopes.get(file);
    const src = readFileSync(file, "utf8");
    const imports = parseImports(src);
    const ctx = fileScope(src, (name) => {
      const imported = imports.get(name);
      if (!imported) return builtins(name);
      const target = find(imported.spec, file);
      return target ? exportOf(target, imported.name) : undefined;
    });
    ctx.reexports = parseReexports(src);
    scopes.set(file, ctx);
    return ctx;
  }

  function exportOf(file, name) {
    const key = `${file}::${name}`;
    if (inProgress.has(key)) return undefined;
    inProgress.add(key);
    try {
      const ctx = scope(file);
      if (ctx.has(name)) return ctx.lookup(name);
      for (const r of ctx.reexports) {
        if (r.names && !r.names.has(name)) continue;
        const target = find(r.spec, file);
        const value = target
          ? exportOf(target, r.names ? r.names.get(name) : name)
          : undefined;
        if (value !== undefined) return value;
      }
      return undefined;
    } finally {
      inProgress.delete(key);
    }
  }

  /** A copy of the file's scope with `extra` on top, sharing its memoised values. */
  return {
    scopeFor: (file, extra = {}) => ({ ...scope(file), ...extra }),
    exportOf,
  };
}

// ---------------------------------------------------------------------------
// JSX elements and text

/** Every `<Name ...>...</Name>` (or self-closing) element in the source. */
/**
 * src with JSX comments and whole-line // comments blanked to spaces (same
 * length, so every index still points at the same place in the original). A
 * comment that talks about a "bare <p>" is not an element, and indexOf cannot
 * tell the difference.
 */
function maskComments(src) {
  const blank = (m) => m.replace(/[^\n]/g, " ");
  return src
    .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, blank)
    .replace(/^[ \t]*\/\/.*$/gm, blank);
}

export function findElements(original, name) {
  const src = maskComments(original);
  const found = [];
  let from = 0;
  for (;;) {
    const start = src.indexOf(`<${name}`, from);
    if (start === -1) return found;
    const after = src[start + name.length + 1];
    if (after !== undefined && !/[\s/>]/.test(after)) {
      from = start + 1;
      continue;
    }
    const tagEnd = openingTagEnd(src, start);
    const selfClosing = src[tagEnd - 1] === "/";
    const attrs = original.slice(
      start + name.length + 1,
      selfClosing ? tagEnd - 1 : tagEnd,
    );
    if (selfClosing) {
      found.push({ name, start, end: tagEnd + 1, attrs, body: "" });
      from = tagEnd + 1;
      continue;
    }
    let depth = 1;
    let j = tagEnd + 1;
    const open = `<${name}`;
    const close = `</${name}>`;
    while (depth > 0 && j < src.length) {
      const nextOpen = src.indexOf(open, j);
      const nextClose = src.indexOf(close, j);
      if (nextClose === -1) {
        j = src.length;
        break;
      }
      if (
        nextOpen !== -1 &&
        nextOpen < nextClose &&
        /[\s/>]/.test(src[nextOpen + open.length] ?? "")
      ) {
        depth++;
        j = nextOpen + open.length;
      } else {
        depth--;
        j = nextClose + close.length;
      }
    }
    const bodyEnd = src.lastIndexOf(close, j);
    found.push({
      name,
      start,
      end: j,
      attrs,
      body: original.slice(tagEnd + 1, bodyEnd === -1 ? j : bodyEnd),
    });
    from = tagEnd + 1;
  }
}

/** Attributes of an element as { name: evaluated value }. Undefined means not evaluable. */
export function readAttributes(attrs, ctx) {
  const out = {};
  let i = 0;
  while (i < attrs.length) {
    while (i < attrs.length && /\s/.test(attrs[i])) i++;
    if (attrs[i] === "{") {
      const end = scanBalanced(attrs, i);
      i = end === -1 ? attrs.length : end + 1;
      continue;
    }
    const m = /[\w:-]+/y;
    m.lastIndex = i;
    const name = m.exec(attrs);
    if (!name) {
      i++;
      continue;
    }
    i += name[0].length;
    while (i < attrs.length && /\s/.test(attrs[i])) i++;
    if (attrs[i] !== "=") {
      out[name[0]] = true;
      continue;
    }
    i++;
    while (i < attrs.length && /\s/.test(attrs[i])) i++;
    if (attrs[i] === '"' || attrs[i] === "'") {
      const end = skipString(attrs, i);
      out[name[0]] = attrs.slice(i + 1, end - 1);
      i = end;
    } else if (attrs[i] === "{") {
      const end = scanBalanced(attrs, i);
      const stop = end === -1 ? attrs.length : end;
      out[name[0]] = evaluate(attrs.slice(i + 1, stop), ctx);
      i = stop + 1;
    }
  }
  return out;
}

const NAMED_ENTITIES = {
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  nbsp: " ",
  hellip: "...",
  times: "x",
  rarr: "->",
};

function decodeEntities(s) {
  // &amp; last: decoding it first would turn "&amp;lt;" into "<".
  return s
    .replace(
      /&(lt|gt|quot|apos|rsquo|lsquo|rdquo|ldquo|nbsp|hellip|times|rarr);/g,
      (_, n) => NAMED_ENTITIES[n],
    )
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&amp;/g, "&");
}

/**
 * Plain text of a JSX fragment. `ctx.uiPathLabels` resolves <DocsUiPath>;
 * `ctx.unresolved` (a Set), when given, collects the `{expression}` children
 * that could not be worked out, so a hole in a sentence is reported, not silent.
 * A <CodeBlock> inside the fragment becomes a fenced block.
 */
export function stripJsx(input, ctx) {
  const fences = [];
  let s = input.replace(
    /<DocsUiPath\s+to="([^"]+)"\s*\/>/g,
    (_, key) => ctx.uiPathLabels?.get(key) ?? "",
  );

  for (const el of findElements(s, "CodeBlock").reverse()) {
    const attrs = readAttributes(el.attrs, { ...ctx, placeholder: "<value>" });
    if (typeof attrs.code !== "string") continue;
    fences.push(fence(attrs.language, attrs.code));
    s = `${s.slice(0, el.start)}\n\n\uE000${fences.length - 1}\uE000\n\n${s.slice(el.end)}`;
  }

  s = stripMarkup(s, ctx);
  s = decodeEntities(s)
    .replace(/^\s*[})]+\s*$/gm, "")
    .replace(/^\s*[({]+\s*$/gm, "")
    // JSX joins the lines of a text node with one space, so a sentence wrapped
    // in the source reads as one line.
    .replace(/([^\n])\n(?=[^\n])/g, "$1 ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return s.replace(/\uE000(\d+)\uE000/g, (_, n) => fences[Number(n)]);
}

export function fence(language, code) {
  const body = code.replace(/\$\{[^}]+\}/g, "<value>").replace(/\n+$/, "");
  return `\`\`\`${language ?? "text"}\n${body}\n\`\`\``;
}

/**
 * Drops tags and evaluates `{expression}` children in one left-to-right pass.
 * Tags go first or the expressions inside their attributes would be read as
 * text, and an expression is read whole before anything inside it is looked at,
 * so `{list.map(() => <span>x</span>)}` is one unknown value, not a stray
 * fragment. A value that is not a string or a number is dropped and noted in
 * `ctx.unresolved`, so a hole in a sentence is reported rather than silent.
 */
function stripMarkup(s, ctx) {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "<" && /[A-Za-z/>]/.test(s[i + 1] ?? "")) {
      const end = s[i + 1] === "/" ? s.indexOf(">", i) : openingTagEnd(s, i);
      i = end === -1 ? s.length : end + 1;
      continue;
    }
    if (c === "{") {
      const close = scanBalanced(s, i);
      if (close !== -1) {
        const inner = s.slice(i + 1, close);
        i = close + 1;
        if (stripLeadingComments(inner) === "") continue;
        const value = evaluate(inner, ctx);
        if (typeof value === "string" || typeof value === "number")
          out += String(value);
        else ctx.unresolved?.add(inner.trim().replace(/\s+/g, " "));
        continue;
      }
    }
    out += c;
    i++;
  }
  return out;
}

/** Text left behind by an expression the compiler could not evaluate. */
export function leftoverTokens(markdown) {
  const bad = [];
  let inFence = false;
  for (const [n, line] of markdown.split("\n").entries()) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (inFence) continue;
    const prose = line.replace(/`[^`]*`/g, "");
    if (
      /\$\{/.test(prose) ||
      /\{[A-Z][A-Z0-9_]*(?:\.\w+)*\}/.test(prose) ||
      /\{\w+\.\w+(?:\.\w+)*\}/.test(prose)
    ) {
      bad.push(`line ${n + 1}: ${line.trim().slice(0, 120)}`);
    }
  }
  return bad;
}
