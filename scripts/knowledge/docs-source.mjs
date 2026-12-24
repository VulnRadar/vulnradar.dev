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
// pages and the config files actually use: literals, arithmetic, comparisons,
// property access, constants followed through imports, `list.map(...)`, and
// calls to helper functions made of `const`, `if` and `return`. It runs none of
// the source: the only code behind a call is the short list in this file, so
// nothing here reads a file, a clock or the environment. Anything it cannot
// evaluate comes back as `undefined`, and the callers treat that as "not known"
// rather than guessing.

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

/**
 * JSX the evaluator met as a value. Its text is read later, by stripJsx.
 * `scope` is set when a function returned it, for the parameters it names.
 */
export class JsxText {
  constructor(source, scope) {
    this.source = source;
    if (scope) this.scope = scope;
  }
}

class ParseFailure extends Error {}

/**
 * JavaScript's own undefined: a key that is not there, an argument nobody
 * passed. It has to be told apart from "not known", which `undefined` means in
 * this file. `COUNTS[id] ?? 0` is 0 when the id has no count, and is not known
 * when COUNTS could not be read. It never leaves this file.
 */
const ABSENT = Symbol("absent");

const truthy = (value) => value !== ABSENT && Boolean(value);
/** Has a value to work with, as opposed to being absent or not known. */
const present = (value) => value !== undefined && value !== ABSENT;

/**
 * Evaluates one expression. `ctx.lookup(name)` supplies identifiers;
 * `ctx.placeholder`, when set, stands in for a `${...}` that cannot be
 * evaluated, so a code sample keeps its shape instead of being thrown away.
 * Returns undefined for anything it cannot work out.
 */
export function evaluate(src, ctx) {
  const value = evaluateRaw(src, ctx);
  return value === ABSENT ? undefined : value;
}

/** The same, with a value that is absent kept apart from one that is not known. */
function evaluateRaw(src, ctx) {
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
const COMPARE_RE = /===|!==|[<>]=?/y;

/** Calls `fn` on every item, or fails as a whole when one answer is unknown. */
function mapKnown(list, fn) {
  const out = list.map((item, i) => fn([item, i]));
  if (out.includes(undefined)) throw new ParseFailure();
  return out;
}

function callMethod(target, name, args) {
  if (typeof target === "number" && name === "toLocaleString") {
    if (args.length > 1 && !present(args[1])) return undefined;
    return target.toLocaleString("en-US", args[1]);
  }
  if (args.includes(ABSENT)) return undefined;
  if (target instanceof Date && name === "toISOString" && !isNaN(target)) {
    return target.toISOString();
  }
  if (Array.isArray(target)) {
    const fn = args[0];
    if (typeof fn === "function") {
      if (name === "map") return mapKnown(target, fn);
      if (name === "flatMap") return mapKnown(target, fn).flat();
      if (name === "filter" || name === "find") {
        const keep = mapKnown(target, fn).map(truthy);
        if (name === "find" && !keep.includes(true)) return ABSENT;
        return target[name]((_, i) => keep[i]);
      }
      if (name === "sort") {
        return [...target].sort((a, b) => mapKnown([a], () => fn([a, b]))[0]);
      }
      return undefined;
    }
    if (name === "indexOf") return target.indexOf(args[0]);
    if (name === "includes") return target.includes(args[0]);
    if (name === "join" && target.every(present)) {
      return target.join(args[0] ?? ",");
    }
    if (name === "slice" && args.every((a) => typeof a === "number")) {
      return target.slice(...args);
    }
  }
  if (typeof target === "string") {
    if (name === "toUpperCase") return target.toUpperCase();
    if (name === "toLowerCase") return target.toLowerCase();
    if (name === "localeCompare" && typeof args[0] === "string") {
      return target.localeCompare(args[0], "en");
    }
    if (name === "replace" && typeof args[0] === "string") {
      return target.replace(args[0], String(args[1] ?? ""));
    }
    if (
      ["startsWith", "split", "slice", "padStart"].includes(name) &&
      !args.includes(undefined)
    ) {
      return target[name](...args);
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
      return value === undefined ? undefined : truthy(value) ? yes : no;
    }
    return value;
  }

  parseOr() {
    let left = this.parseAnd();
    for (;;) {
      const op = this.eat("||") ? "||" : this.eat("??") ? "??" : null;
      if (!op) return left;
      const right = this.parseAnd();
      if (left === undefined) continue;
      const keepLeft =
        op === "||" ? truthy(left) : present(left) && left !== null;
      if (!keepLeft) left = right;
    }
  }

  parseAnd() {
    let left = this.parseCompare();
    while (this.eat("&&")) {
      const right = this.parseCompare();
      if (truthy(left)) left = right;
    }
    return left;
  }

  parseCompare() {
    const left = this.parseAdd();
    this.skipSpace();
    COMPARE_RE.lastIndex = this.i;
    const op = COMPARE_RE.exec(this.src)?.[0];
    if (!op) return left;
    this.i += op.length;
    const right = this.parseAdd();
    if (left === undefined || right === undefined) return undefined;
    if (op === "===") return left === right;
    if (op === "!==") return left !== right;
    if (left === ABSENT || right === ABSENT) return undefined;
    if (op === "<") return left < right;
    if (op === ">") return left > right;
    return op === "<=" ? left <= right : left >= right;
  }

  parseAdd() {
    let left = this.parseMul();
    for (;;) {
      this.skipSpace();
      const c = this.src[this.i];
      if (c !== "+" && c !== "-") return left;
      this.i++;
      const right = this.parseMul();
      if (!present(left) || !present(right)) left = undefined;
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
      return v === undefined ? undefined : !truthy(v);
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
            .map((a) => evaluateRaw(a, this.ctx));
          this.i = close + 1;
          const member = ownMember(value, m[0]);
          value =
            typeof member === "function"
              ? member(args)
              : callMethod(value, m[0], args);
        } else value = ownMember(value, m[0]);
      } else if (c === "[") {
        const close = scanBalanced(this.src, this.i);
        if (close === -1) this.fail();
        const index = evaluate(this.src.slice(this.i + 1, close), this.ctx);
        this.i = close + 1;
        value = index === undefined ? undefined : ownMember(value, index);
      } else if (c === "(") {
        const close = scanBalanced(this.src, this.i);
        if (close === -1) this.fail();
        const args = splitTopLevel(this.src.slice(this.i + 1, close))
          .filter((a) => a.trim() !== "")
          .map((a) => evaluateRaw(a, this.ctx));
        this.i = close + 1;
        value = typeof value === "function" ? value(args) : undefined;
      } else if (c === "!" && this.src[this.i + 1] !== "=") {
        this.i++;
      } else return value;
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
      ARROW_RE.lastIndex = close + 1;
      const arrow = ARROW_RE.exec(src);
      if (arrow) {
        return this.parseArrow(
          src.slice(this.i + 1, close),
          close + 1 + arrow[0].length,
        );
      }
      const inner = evaluateRaw(src.slice(this.i + 1, close), this.ctx);
      this.i = close + 1;
      return inner;
    }
    if (c === "[") return this.parseArray();
    if (c === "{") return this.parseObject();
    if (c === "<") {
      const end = skipJsx(src, this.i);
      const jsx = new JsxText(
        src.slice(this.i, end),
        this.ctx.isCall ? this.ctx : undefined,
      );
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
    if (name === "undefined") return ABSENT;
    this.skipSpace();
    if (src.startsWith("=>", this.i)) return this.parseArrow(name, this.i + 2);
    if (name === "new") return this.parseNew();
    if (name === "function" || name === "async") return this.giveUp();
    return this.ctx.lookup(name);
  }

  /** `(a, i) => ...`: takes the rest of the text, which is where an arrow always ends here. */
  parseArrow(params, bodyStart) {
    const body = this.src.slice(bodyStart).trim();
    this.i = this.src.length;
    const block = body.startsWith("{");
    return makeFunction(params, block ? body.slice(1, -1) : body, this.ctx, {
      block,
    });
  }

  /** `new Set([...])`, `new Map([...])` and `new Date(value)`. Never the clock: a Date needs its value. */
  parseNew() {
    NEW_RE.lastIndex = this.i;
    const m = NEW_RE.exec(this.src);
    if (!m) return this.giveUp();
    const open = this.i + m[0].length - 1;
    const close = scanBalanced(this.src, open);
    if (close === -1) this.fail();
    const items = evaluate(this.src.slice(open + 1, close), this.ctx);
    this.i = close + 1;
    if (m[1] === "Date")
      return items === undefined ? undefined : new Date(items);
    if (!Array.isArray(items) || items.includes(undefined)) return undefined;
    return m[1] === "Set" ? new Set(items) : new Map(items);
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
          typeof value === "object" ||
          typeof value === "function"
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
        if (!Array.isArray(spread) && !(spread instanceof Set))
          return undefined;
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
      const value = m[4]
        ? evaluateRaw(part.slice(m[0].length), this.ctx)
        : this.ctx.lookup(key);
      if (value !== ABSENT) out[key] = value;
    }
    return out;
  }
}

const ARROW_RE = /\s*(?::[^=]*?)?=>/y;
const NEW_RE = /(Set|Map|Date)(?:<[^()]*?>)?\s*\(/y;
/** A parameter: its name or pattern, any type, and any default. */
const PARAM_RE =
  /^(\w+|\{[^}]*\}|\[[^\]]*\])\??\s*(?::[^=]*)?(?:=\s*([\s\S]+))?$/;
const CONST_RE =
  /^const\s+(\w+|\{[^}]*\}|\[[^\]]*\])\s*(?::[^=]*)?=\s*([\s\S]+)$/;

/** A property the value itself holds, or a string's length and a set's size. */
function ownMember(value, name) {
  if (value === ABSENT) return ABSENT;
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string")
    return name === "length" ? value.length : undefined;
  if (value instanceof Set || value instanceof Map)
    return name === "size" ? value.size : undefined;
  if (typeof value === "function")
    return Object.hasOwn(value, name) ? value[name] : undefined;
  if (typeof value !== "object" || value instanceof JsxText) return undefined;
  return Object.hasOwn(value, name) ? value[name] : ABSENT;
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
export function readDeclarations(src, { exported = true, prefix } = {}) {
  const decls = new Map();
  const re = new RegExp(
    `^${prefix ?? (exported ? "export " : "(?:export )?")}const (\\w+)(?::\\s*[^=\\n]+?)?\\s*=\\s*`,
    "gm",
  );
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

/** Binds one parameter (`a`, `{ a, b: c }`, `[, b]`, `a = 1`) to its argument. */
function bindParam(param, value, bound, ctx) {
  const m = PARAM_RE.exec(param.trim());
  if (!m) throw new ParseFailure();
  const [, pattern, fallback] = m;
  if (value === ABSENT && fallback) value = evaluateRaw(fallback, ctx);
  if (/^\w+$/.test(pattern)) {
    bound.set(pattern, value);
    return;
  }
  const byIndex = pattern.startsWith("[");
  for (const [i, part] of splitTopLevel(pattern.slice(1, -1)).entries()) {
    if (!part.trim()) continue;
    const [key, alias] = part.split(":").map((x) => x.trim());
    if (!/^\w+$/.test(alias ?? key)) throw new ParseFailure();
    bound.set(alias ?? key, ownMember(value, byIndex ? i : key));
  }
}

/**
 * A function of the source as something the evaluator can call with an array of
 * arguments. Its answer is undefined ("not known") when the body holds anything
 * but const, if and return, or when a condition cannot be worked out.
 */
function makeFunction(params, body, ctx, { block }) {
  return (args) => {
    const bound = new Map();
    const scope = {
      ...ctx,
      isCall: true,
      lookup: (name) => (bound.has(name) ? bound.get(name) : ctx.lookup(name)),
    };
    try {
      for (const [i, param] of splitTopLevel(params).entries()) {
        const value = i < args.length ? args[i] : ABSENT;
        if (param.trim()) bindParam(param, value, bound, scope);
      }
      return block
        ? runBlock(body, scope, bound)?.value
        : evaluateRaw(body, scope);
    } catch (error) {
      if (error instanceof ParseFailure) return undefined;
      throw error;
    }
  };
}

/** Runs const, if and return statements. Answers { value } once one returned. */
function runBlock(src, scope, bound) {
  let i = 0;
  for (;;) {
    while (/[\s;]/.test(src[i] ?? "x")) i++;
    const next = skipComment(src, i);
    if (next !== i) {
      i = next;
      continue;
    }
    if (i >= src.length) return undefined;
    const rest = src.slice(i);
    const end = statementEnd(src, i);
    if (/^return\b/.test(rest)) {
      return {
        value: evaluateRaw(src.slice(i + "return".length, end), scope),
      };
    }
    if (/^const\s/.test(rest)) {
      const m = CONST_RE.exec(src.slice(i, end));
      if (!m) throw new ParseFailure();
      bindParam(m[1], evaluateRaw(m[2], scope), bound, scope);
      i = end;
      continue;
    }
    const open = /^if\s*\(/.exec(rest);
    if (!open) throw new ParseFailure();
    const close = scanBalanced(src, i + open[0].length - 1);
    if (close === -1) throw new ParseFailure();
    const met = evaluateRaw(src.slice(i + open[0].length, close), scope);
    if (met === undefined) throw new ParseFailure();
    i = close + 1;
    while (/\s/.test(src[i] ?? "x")) i++;
    const branchEnd =
      src[i] === "{" ? scanBalanced(src, i) + 1 : statementEnd(src, i) + 1;
    if (branchEnd === 0) throw new ParseFailure();
    if (/^\s*else\b/.test(src.slice(branchEnd))) throw new ParseFailure();
    if (truthy(met)) {
      const branch = src.slice(i, branchEnd);
      const done = runBlock(
        branch.startsWith("{") ? branch.slice(1, -1) : branch,
        scope,
        bound,
      );
      if (done) return done;
    }
    i = branchEnd;
  }
}

/** The top-level `function name(...) { ... }` helpers of a file, callable by the evaluator. */
function readFunctions(src, ctx) {
  const fns = new Map();
  for (const m of src.matchAll(/^(?:export )?function (\w+)\(/gm)) {
    const open = m.index + m[0].length - 1;
    const close = scanBalanced(src, open);
    const bodyOpen = close === -1 ? -1 : src.indexOf("{", close);
    const bodyClose = bodyOpen === -1 ? -1 : scanBalanced(src, bodyOpen);
    if (bodyClose === -1) continue;
    fns.set(
      m[1],
      makeFunction(
        src.slice(open + 1, close),
        src.slice(bodyOpen + 1, bodyClose),
        ctx,
        { block: true },
      ),
    );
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
  // What a component names for itself, looked at last: another component in the
  // file may use the same name for something else, but only an import could have
  // been meant outside it.
  const locals = readDeclarations(src, { prefix: " {2}" });
  const cache = new Map();
  const resolving = new Set();
  const ctx = {
    has: (name) => decls.has(name) || functions.has(name),
    lookup: (name) => {
      // Known only to the running server, which fills it in.
      if (name === "APP_URL") return APP_URL_PLACEHOLDER;
      // The saved setting, also the running server's: the docs show the shipped one.
      if (name === "supportEmail")
        return () => fallback("CONFIG_SUPPORT_EMAIL");
      if (cache.has(name)) return cache.get(name);
      if (decls.has(name) && !resolving.has(name)) {
        resolving.add(name);
        const value = evaluate(decls.get(name), ctx);
        resolving.delete(name);
        cache.set(name, value);
        return value;
      }
      const outer = functions.get(name) ?? fallback(name);
      if (outer !== undefined || !locals.has(name) || resolving.has(name))
        return outer;
      resolving.add(name);
      const value = evaluate(locals.get(name), ctx);
      resolving.delete(name);
      return value;
    },
  };
  const functions = readFunctions(src, ctx);
  return ctx;
}

const OBJECT_API = {
  keys: ([o]) =>
    o !== null && typeof o === "object" ? Object.keys(o) : undefined,
  values: ([o]) =>
    o !== null && typeof o === "object" ? Object.values(o) : undefined,
  entries: ([o]) =>
    o !== null && typeof o === "object" ? Object.entries(o) : undefined,
  fromEntries: ([list]) =>
    Array.isArray(list) ? Object.fromEntries(list) : undefined,
};

/** A built-in that has no answer while one of its arguments is unknown. */
const known = (fn) => (args) => (args.every(present) ? fn(...args) : undefined);

function toJson(value) {
  return JSON.stringify(value, (_, inner) => {
    if (
      inner === undefined ||
      inner instanceof JsxText ||
      typeof inner === "function"
    )
      throw new ParseFailure();
    return inner;
  });
}

const BUILTINS = {
  Object: OBJECT_API,
  JSON: { stringify: known(toJson) },
  Math: {
    round: known(Math.round),
    floor: known(Math.floor),
    ceil: known(Math.ceil),
    min: known(Math.min),
    max: known(Math.max),
  },
  Date: { parse: known(Date.parse) },
  Number: Object.assign(known(Number), {
    isFinite: known(Number.isFinite),
    isNaN: known(Number.isNaN),
  }),
  String: known(String),
};

function parseImports(src) {
  const imports = new Map();
  for (const m of src.matchAll(/^import\s+(\w+)\s+from\s+"([^"]+\.json)";/gm))
    imports.set(m[1], { spec: m[2], name: "default" });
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

  const builtins = (name) =>
    Object.hasOwn(BUILTINS, name) ? BUILTINS[name] : constants(name);

  function find(spec, from) {
    let base;
    if (spec.startsWith("@/")) base = join(root, spec.slice(2));
    else if (spec.startsWith(".")) base = join(dirname(from), spec);
    else return null;
    if (base.endsWith(".json")) return existsSync(base) ? base : null;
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
      if (file.endsWith(".json")) return JSON.parse(readFileSync(file, "utf8"));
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
      // `export { X };` of a name the file imported.
      return ctx.lookup(name);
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
  if (input instanceof JsxText)
    return stripJsx(input.source, scopeOf(input, ctx));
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
  const body = code.replace(/\n+$/, "");
  return `\`\`\`${language ?? "text"}\n${body}\n\`\`\``;
}

/**
 * Drops tags and evaluates `{expression}` children in one left-to-right pass.
 * Tags go first or the expressions inside their attributes would be read as
 * text, and an expression is read whole before anything inside it is looked at,
 * so `{list.map(() => <span>x</span>)}` is one unknown value, not a stray
 * fragment. A value with no text to it is dropped and noted in
 * `ctx.unresolved`, so a hole in a sentence is reported rather than silent.
 */
function stripMarkup(s, ctx) {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "<" && /[A-Za-z/>]/.test(s[i + 1] ?? "")) {
      const end = s[i + 1] === "/" ? s.indexOf(">", i) : openingTagEnd(s, i);
      if (s[end - 1] === "/") out += componentText(s.slice(i, end + 1), ctx);
      i = end === -1 ? s.length : end + 1;
      continue;
    }
    if (c === "{") {
      const close = scanBalanced(s, i);
      if (close !== -1) {
        const inner = s.slice(i + 1, close);
        i = close + 1;
        if (stripLeadingComments(inner) === "") continue;
        const text = renderedText(evaluateRaw(inner, ctx), ctx);
        if (text !== undefined) out += text;
        else ctx.unresolved?.add(inner.trim().replace(/\s+/g, " "));
        continue;
      }
    }
    out += c;
    i++;
  }
  return out;
}

/**
 * The text of a self-closing component that only arranges its own props, such
 * as `<Verdict rating="safe" />`: one the evaluator can call. Anything else
 * has no text here, as before.
 */
function componentText(tag, ctx) {
  const m = /^<([A-Z]\w*)\b([\s\S]*)\/>$/.exec(tag);
  const component = m && ctx.lookup?.(m[1]);
  if (typeof component !== "function") return "";
  const value = component([readAttributes(m[2], ctx)]);
  return value instanceof JsxText
    ? stripMarkup(
        value.source,
        scopeOf(value, { uiPathLabels: ctx.uiPathLabels }),
      )
    : "";
}

/** The names a piece of JSX was written under, reporting to the reader's own `ctx`. */
function scopeOf(jsx, ctx) {
  if (!jsx.scope) return ctx;
  return {
    ...jsx.scope,
    unresolved: ctx.unresolved,
    uiPathLabels: ctx.uiPathLabels,
  };
}

/**
 * The rows of the outermost `{list.map((row) => <...>)}` around an element, as
 * one JsxText each, or undefined when it is not in one that can be evaluated.
 */
export function rowsAround(src, el, ctx) {
  for (const { index } of src.matchAll(/\{/g)) {
    if (index > el.start) return undefined;
    const close = scanBalanced(src, index);
    if (close < el.end) continue;
    const inner = src.slice(index + 1, close);
    if (!inner.includes(".map(")) continue;
    const rows = evaluate(inner, ctx);
    if (Array.isArray(rows) && rows.every((row) => row instanceof JsxText))
      return { index, rows };
  }
  return undefined;
}

/** What React would print for a value, or undefined when the value is not known. */
function renderedText(value, ctx) {
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  if (value === null || value === ABSENT || typeof value === "boolean")
    return "";
  if (value instanceof JsxText)
    return stripMarkup(value.source, scopeOf(value, ctx));
  if (!Array.isArray(value)) return undefined;
  const parts = value.map((item) => renderedText(item, ctx));
  return parts.includes(undefined) ? undefined : parts.join("");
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
