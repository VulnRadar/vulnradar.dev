/**
 * Helpers for the checks that report a dangerous call only when something
 * could actually reach it.
 */

import { escapeRegExp } from "@/lib/utils/escape";
import { globalSingleton } from "@/lib/runtime/global-singleton";

function skipSpace(src: string, from: number): number {
  let i = from;
  while (i < src.length && " \t\r\n".includes(src[i])) i++;
  return i;
}

/**
 * The offset just past the string literal opening at `start`, or -1 when
 * nothing there is a complete, constant string. A template with `${` is not
 * constant, and a quoted string broken by a raw newline is not a string.
 *
 * With `interpolated`, a template's `${...}` is read as part of it, for a
 * caller that only needs to step over a string, not to know it is constant.
 * The scan stops at `limit`, so a quote that never closes in a large body
 * costs at most that much.
 */
export function endOfStringLiteral(
  src: string,
  start: number,
  { interpolated = false, limit = src.length } = {},
): number {
  const quote = src[start];
  if (quote !== '"' && quote !== "'" && quote !== "`") return -1;
  for (let i = start + 1; i < limit; i++) {
    const c = src[i];
    if (c === "\\") {
      i++;
    } else if (c === quote) {
      return i + 1;
    } else if (quote === "`") {
      if (c === "$" && src[i + 1] === "{" && !interpolated) return -1;
    } else if (c === "\n" || c === "\r") {
      return -1;
    }
  }
  return -1;
}

/**
 * True when every argument of the call whose `(` is at `openParenIndex` is a
 * constant string.
 *
 * `eval("require('crypto')")` is how a library hides a require from bundlers:
 * the code it runs was fixed when the file was written, so no input of anyone
 * else's can reach it. Every argument counts because `new Function("a", body)`
 * has a constant first argument and a body that is not. Anything this cannot
 * read as a plain literal answers false, so an unusual shape keeps reporting.
 */
export function isLiteralArgument(
  src: string,
  openParenIndex: number,
): boolean {
  let i = skipSpace(src, openParenIndex + 1);
  while (src[i] !== ")") {
    i = endOfStringLiteral(src, i);
    if (i === -1) return false;
    i = skipSpace(src, i);
    if (src[i] === ",") {
      i = skipSpace(src, i + 1);
    } else if (src[i] !== ")") {
      return false;
    }
  }
  return true;
}

/**
 * A browser-controlled value: something an attacker who can shape a link or
 * a message can put into the expression.
 *
 * The sink inventories (innerHTML, setAttribute) use it to tell a write that
 * a URL or a postMessage can reach from a write of a constant or of a value
 * the page built for itself. Callers match it against the expression text and
 * against the one assignment that defined an identifier, so it names sources,
 * not every property of them.
 */
export const UNTRUSTED_SOURCE =
  /\b(?:location(?:\.(?:hash|search|href|pathname))?|document\.(?:URL|documentURI|referrer|cookie|baseURI)|window\.name|URLSearchParams|\.searchParams|localStorage|sessionStorage|event\.data|e\.data|msg\.data|postMessage)\b/;

/**
 * The browser's own eval, called directly or through a global object. Not
 * `sandbox.eval(` or `redis.eval(`, which are methods that share its name, nor
 * `eval()`, which runs nothing and is how a comment writes it.
 */
export const GLOBAL_EVAL =
  /(?:(?<![\w$.])|\b(?:window|globalThis|self)\.)eval\s*\((?!\s*\))/;

/**
 * A write through __proto__, which changes every object that shares the
 * prototype: `o.__proto__.x = y`, `o.__proto__[k] = v`. Not `d.__proto__ = b`,
 * which gives one object another parent: the class helper TypeScript and Babel
 * put in most bundles does exactly that.
 */
export const PROTO_WRITE =
  /\.__proto__\s*(?:\.[\w$]{1,80}|\[[^\]]{1,80}\])\s*=(?!=)/;

/** A script shorter than this is never judged by its line shape. */
const BUNDLE_MIN_CHARS = 4096;
/** A minified bundle is a line or two; hand-written code has many. */
const BUNDLE_MAX_LINES = 3;
const BUNDLE_LONG_LINE = 2000;
/** The banner comment minifiers keep on purpose: a bang after the opener. */
const PRESERVED_BANNER = /^\s*\/\*!([\s\S]{0,500}?)\*\//;
const SEMVER = /\bv?\d+\.\d+\.\d+/;

/**
 * True when an inline script is shaped like a vendor library and not like the
 * site's own code: at least 4 KB that is either three lines or fewer or has a
 * line over 2000 characters (minified), or a script that opens with a
 * preserved bang comment carrying an x.y.z version.
 *
 * This is a shape test, not an identification: it cannot tell a site's own
 * minified bootstrap from jQuery. It is meant for the sink inventories, which
 * are noise on a library whatever the library is. A sink that reads a
 * browser-controlled source is reported either way.
 */
export function looksBundled(code: string): boolean {
  const banner = PRESERVED_BANNER.exec(code);
  if (banner && SEMVER.test(banner[1])) return true;
  if (code.length < BUNDLE_MIN_CHARS) return false;

  let lines = 1;
  let longest = 0;
  let lineStart = 0;
  for (let i = 0; i < code.length; i++) {
    if (code.charCodeAt(i) !== 10) continue;
    longest = Math.max(longest, i - lineStart);
    lineStart = i + 1;
    lines++;
  }
  longest = Math.max(longest, code.length - lineStart);
  return lines <= BUNDLE_MAX_LINES || longest > BUNDLE_LONG_LINE;
}

/** A call's arguments are read this far, so one that never closes costs no more. */
const MAX_CODE_CHARS = 2000;
/** Calls judged per page, for the same reason. */
const MAX_CALLS = 200;

/**
 * The comma-separated expressions that start at `from`, as written and without
 * their comments, up to the bracket that closes them or the end of the
 * statement: the arguments of a call when `from` is just past its `(`, one
 * value when it is just past a `:` or an `=`.
 *
 * A pattern such as `\([^)]*x` stops at the first `)` of a nested call and
 * finds an x that a comment or the next statement holds.
 *
 * `lines` also ends the value at a line break that ends the statement, for an
 * assignment written without a semicolon. `block` reads a function's body.
 */
export function expressionsFrom(
  src: string,
  from: number,
  { lines = false, block = false } = {},
): { list: string[]; end: number } {
  const limit = Math.min(src.length, from + MAX_CODE_CHARS);
  const list: string[] = [];
  let text = "";
  let last = "";
  let depth = 0;
  let i = from;
  while (i < limit) {
    const c = src[i];
    const string = endOfStringLiteral(src, i, { interpolated: true, limit });
    if (string !== -1) {
      text += src.slice(i, string);
      last = c;
      i = string;
      continue;
    }
    const comment = c === "/" || c === "#" ? commentAt(src, i, limit) : -1;
    if (comment !== -1) {
      i = comment;
      continue;
    }
    if (c === "<" && src.startsWith("</script", i)) break;
    if (depth === 0) {
      if (c === ")" || c === "]" || c === "}" || (c === ";" && !block)) break;
      if (
        lines &&
        c === "\n" &&
        last &&
        !"+=?:&|,(".includes(last) &&
        !/^\s*[+.?:&|]/.test(src.slice(i, i + 80))
      )
        break;
      if (c === ",") {
        list.push(text.trim());
        text = last = "";
        i++;
        continue;
      }
    }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    if (!" \t\r\n".includes(c)) last = c;
    text += c;
    i++;
  }
  list.push(text.trim());
  return { list, end: i };
}

/** Where the code goes on after a comment opening at `i`, or -1 for none. */
function commentAt(src: string, i: number, limit: number): number {
  const two = src.slice(i, i + 2);
  const before = src[i - 1] ?? "\n";
  let close = "";
  if (two === "/*") close = "*/";
  else if (two === "//" && before !== ":" && before !== "\\") close = "\n";
  else if (two === "# " && " \t\n".includes(before)) close = "\n";
  if (!close) return -1;
  const at = src.slice(i + 2, limit).indexOf(close);
  if (at === -1) return limit;
  // A line comment stops before its line break, which can end the statement.
  return i + 2 + at + (close === "\n" ? 0 : close.length);
}

/** The part of a line before a call that makes the call a comment. */
const IN_COMMENT = /^\s*(?:#\s|\*\s|\/[/*])|(?:^|[;{}\s])\/\/\s/;

export function isInComment(src: string, at: number): boolean {
  const before = src.slice(Math.max(0, at - 200), at);
  return IN_COMMENT.test(before.slice(before.lastIndexOf("\n") + 1));
}

/**
 * Every call the pattern opens, with its arguments. The pattern is global and
 * ends in `\(`, or in the `=` or `:` that a single value follows. A call
 * written in a comment does not run and is left out.
 *
 * shortcut: a call past the 200th is not read, raise it if a page needs it.
 */
export function* callsTo(
  src: string,
  callee: RegExp,
  options?: { lines?: boolean },
): Generator<{ callee: string; args: string[]; index: number; end: number }> {
  let calls = 0;
  for (const m of src.matchAll(callee)) {
    if (isInComment(src, m.index)) continue;
    if (++calls > MAX_CALLS) return;
    const { list, end } = expressionsFrom(src, m.index + m[0].length, options);
    yield { callee: m[0], args: list, index: m.index, end };
  }
}

/** What a template puts in, up to the brace that closes it. */
const INTERPOLATION = /\$\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*/g;

/**
 * An expression with what its strings say taken out and what they interpolate
 * left in: `"a " + x` and `a ${x}` both come back as an empty string joined to
 * x. So a name that survives is code, never text.
 */
export function withoutStrings(expr: string): string {
  let out = "";
  let i = 0;
  while (i < expr.length) {
    const end = endOfStringLiteral(expr, i, { interpolated: true });
    if (end === -1) {
      out += expr[i++];
      continue;
    }
    const text = expr.slice(i, end);
    // Python's r, b and u are part of the string, and f makes it interpolate.
    // C# writes $"...{x}".
    const prefix =
      /(?:^|\W)([rbuf]{1,2}|\$@?)$/i.exec(out.slice(-3))?.[1] ?? "";
    if (prefix) out = out.slice(0, -prefix.length);
    const holes =
      expr[i] === "`"
        ? text.match(INTERPOLATION)
        : /[f$]/i.test(prefix)
          ? text.match(/\{[^{}]*/g)
          : // Ruby on Rails.
            text.match(/#\{\s{0,5}params\b[^{}]*/g);
    out +=
      '""' +
      (holes || []).map((h) => ` + ${h.replace(/^[$#]?\{/, "")}`).join("");
    i = end;
  }
  return out;
}

/** A name written in capitals, or a path the runtime itself supplies. */
const FIXED_NAME =
  /(?<![\w$.])(?:[A-Z][A-Z0-9_]+(?![\w$])|__dirname\b|__filename\b|process\.(?:cwd\(\)|platform|arch|execPath|env\.\w+)|import\.meta\.\w+|(?:true|false|null|undefined|None)\b)/g;

/** Whether an expression holds anything besides strings and constants. */
export function isComputed(expr: string): boolean {
  return /[A-Za-z_$]/.test(withoutStrings(expr).replace(FIXED_NAME, ""));
}

/** A call that makes a value safe to place in HTML, with its arguments. */
const CLEANED =
  /(?<![\w$])(?:[\w$]{1,40}\.)?(?:DOMPurify|purify|\$?sanit\w{0,20}|\w{0,20}(?<!un)escape\w{0,20}|encodeHTML\w{0,10}|esc)(?:\.\w{1,40})?\)?\s*\((?:[^()]|\([^()]*\))*\)/gi;

/** {@link isComputed}, once the parts that were sanitised or escaped are out. */
export function buildsRawMarkup(expr: string): boolean {
  return isComputed(withoutStrings(expr).replace(CLEANED, '""'));
}

/**
 * What was already looked up in the last script read. Several checks ask for
 * the same few names, once per call that uses them.
 */
const lookedUp = globalSingleton("vulnradar.scanner.sinks.assignments", () => ({
  script: "",
  values: new Map<string, string[]>(),
  picked: null as Map<string, string[]> | null,
}));
/** shortcut: a name set more often than this is judged by its first values. */
const MAX_ASSIGNMENTS = 100;

function lookUpIn(script: string): void {
  if (script === lookedUp.script) return;
  lookedUp.values.clear();
  lookedUp.picked = null;
  lookedUp.script = script;
}

/** Notes what each name in a `{ a, b: c = 1, d: { e } }` pattern reads. */
function notePicked(
  into: Map<string, string[]>,
  fields: string[],
  from: string,
): void {
  for (const field of fields) {
    const m =
      /^["']?([\w$-]{1,60})["']?\s*(?::\s*(?:([A-Za-z_$][\w$]{0,59})|(\{)))?/.exec(
        field,
      );
    if (!m) continue;
    const value = `${from}.${m[1]}`;
    if (m[3]) {
      notePicked(into, expressionsFrom(field, m[0].length).list, value);
      continue;
    }
    const name = m[2] ?? m[1];
    into.set(name, [...(into.get(name) ?? []), value]);
  }
}

/**
 * Handlers that take the request apart in their own signature:
 * `({ body }, res) =>`, and the exported `GET(request, { params })` and
 * `loader({ params })` of Next.js, Remix and SvelteKit.
 */
const HANDLER_FIELDS: readonly [RegExp, string][] = [
  [
    /\(\s*\{(?=[^{}()]{0,200}(?:\{[^{}()]{0,200}\}[^{}()]{0,100}){0,3}\}\s*,\s*(?:res|response|reply)\b)/g,
    "req",
  ],
  [
    /\bexport\s+(?:async\s+)?(?:function\s+|const\s+)(?:GET|POST|PUT|PATCH|DELETE|loader|action)\s*(?:=\s*(?:async\s*)?)?\([^(){}]{0,100}\{/g,
    "request",
  ],
];

/**
 * What `name` was taken out of: `req.query.q` for the q in
 * `const { q } = req.query`, or `req.body` for the body in `({ body }, res)`.
 *
 * shortcut: the first 200 such statements of a script, as callsTo reads them.
 */
export function pickedFrom(script: string, name: string): string[] {
  lookUpIn(script);
  if (!lookedUp.picked) {
    const picked = new Map<string, string[]>();
    for (const { args, end } of callsTo(script, /\b(?:const|let|var)\s*\{/g)) {
      const from = /^\}\s*=(?![=>])\s*([^;\n]{1,200})/.exec(
        script.slice(end, end + 260),
      )?.[1];
      if (from) notePicked(picked, args, from.trim());
    }
    for (const [handler, from] of HANDLER_FIELDS) {
      for (const { args } of callsTo(script, handler)) {
        notePicked(picked, args, from);
      }
    }
    lookedUp.picked = picked;
  }
  return lookedUp.picked.get(name) ?? [];
}

/** The right-hand sides of every assignment to `name` in the script. */
export function assignmentsOf(script: string, name: string): string[] {
  lookUpIn(script);
  const known = lookedUp.values.get(name);
  if (known) return known;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const values = Array.from(
    script.matchAll(
      new RegExp(`(?<![\\w$.])${escaped}\\s*=(?![=>])([^;\\n]{0,200})`, "g"),
    ),
    (m) => m[1],
  ).slice(0, MAX_ASSIGNMENTS);
  lookedUp.values.set(name, values);
  return values;
}

/**
 * Whether `at` is in what a string says and not in code, judged by the 2000
 * characters before it. What a template interpolates is code.
 */
export function isInString(src: string, at: number): boolean {
  for (let i = Math.max(0, at - 2000); i < at; i++) {
    const c = src[i];
    if (c !== '"' && c !== "'" && c !== "`") continue;
    // The apostrophe of "don't" opens nothing.
    if (/[\w$]/.test(src[i - 1] ?? "")) continue;
    const end = endOfStringLiteral(src, i, { interpolated: true, limit: at });
    if (end !== -1) i = end - 1;
    else if (c === "`") {
      const text = src.slice(i, at);
      return text.lastIndexOf("${") <= text.lastIndexOf("}");
    } else if (!/[\r\n]/.test(src.slice(i, at))) return true;
  }
  return false;
}

/** What a stored value is about when it is not the credential itself. */
const ABOUT_A_CREDENTIAL =
  /_(?:count|counter|index|length|size|limit|start|started|end|time|times|timestamp|at|on|expir\w*|expires?|exp|ttl|duration|interval|timeout|age|open|opened|closed|seen|shown|dismissed|hidden|visible|enabled|disabled|active|tab|step|mode|view|modal|dialog|panel|page|path|url|uri|redirect|return|route|from|filter|sort|order|theme|lang|language|locale|label|name|type|kind|provider|method|status|error|message|warning|hint|strength|policy)$/;

/** A key as separate lower-case words: accessToken is access_token. */
const wordsOf = (key: string): string =>
  key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .toLowerCase();

/** The text of a key written out, or kept in a constant of the same script. */
export function keyText(script: string, expr: string): string | null {
  const literal = /^["'`]([^"'`$]{1,80})/;
  const named = /^[A-Za-z_$][\w$]{0,59}$/.test(expr)
    ? assignmentsOf(script, expr).map((v) => literal.exec(v.trim())?.[1])
    : [];
  return literal.exec(expr)?.[1] ?? named.find((v) => v) ?? null;
}

/**
 * The credentials a script keeps in web storage: the keys that match `names`
 * as whole words, where the value is not a flag or a short fixed text.
 */
export function storedCredentials(
  script: string,
  store: "localStorage" | "sessionStorage",
  names: RegExp,
  { reads = false } = {},
): string[] {
  const uses = new RegExp(
    `\\b${store}\\s*(?:\\??\\.\\s*(?:setItem${reads ? "|getItem" : ""})\\s*\\(|(?:\\.\\s*[\\w$]{1,60}|\\[\\s*["'\`][^"'\`\\n]{1,80}["'\`]\\s*\\])\\s*=(?!=))`,
    "g",
  );
  const found: string[] = [];
  for (const { callee, args, index } of callsTo(script, uses, {
    lines: true,
  })) {
    const call = callee.endsWith("(");
    const key = call
      ? keyText(script, args[0])
      : /([^"'`.\s[\]=]+)["'`]?\s*\]?\s*=$/.exec(callee)?.[1];
    if (!key || isInString(script, index)) continue;
    const words = wordsOf(key);
    if (/csrf|xsrf/.test(words) || ABOUT_A_CREDENTIAL.test(words)) continue;
    const value = call ? args[1] : args[0];
    if (!/getItem/.test(callee)) {
      if (
        value === undefined ||
        /^(?:(["'`])[^"'`$]{0,19}\1|!?\d+|true|false|null|undefined)$/.test(
          value,
        )
      )
        continue;
      // "refresh" is as often the name of a reload guard.
      if (
        words === "refresh" &&
        /refresh|token|jwt/i.test(withoutStrings(value))
      )
        found.push(key);
    }
    if (names.test(words)) found.push(key);
  }
  return found;
}

/** Inline script runs in a visitor's browser, never on the server. */
export function isPage(body: string): boolean {
  return /^\s*<(?!\?)/.test(body);
}

/**
 * A web address written out in code that goes over plain HTTP. Not one on this
 * machine, which browsers treat as secure without a certificate.
 */
export const OVER_HTTP =
  /^["'`]?(?:http|ws):\/\/(?!(?:localhost|127\.[\d.]{1,11}|\[::1\])(?:[:/?#"'`]|$))/i;

/**
 * A message that only says how tall or wide a frame is, as an embed tells the
 * page around it, written as an object or as JSON.
 */
export const SIZE_ONLY =
  /^(?:JSON\.stringify\s*\(\s*)?\{\s*(?:(?:type|event)\s*:\s*["'][\w:.-]{0,60}(?:resize|height)[\w:.-]{0,60}["']\s*,\s*)?(?:(?:frameHeight|height|width)(?:\s*:\s*[\w$.]{1,80})?\s*,?\s*){1,2}\}\s*\)?$/i;

/** Whether a script posts more than its own size to a window of any origin. */
export function postsToAnyOrigin(src: string): boolean {
  return [...callsTo(src, /\.postMessage\s*\(/g)].some(
    ({ args: [message = "", target = ""] }) =>
      /^(["'`])\*\1$/.test(target) && !SIZE_ONLY.test(message),
  );
}

/** Names that say the value was already made safe; "unsafeHtml" says it was not. */
const VOUCHED_FOR =
  /(?<![\w$])[\w$.]{0,60}?(?<!un)(?:sanit|clean|purif|safe|escap)\w*(?:\s*\((?:[^()]|\([^()]*\))*\))?/gi;

/** Whether `at` is in a tag, not in a sentence that says v-html="..." or a comment. */
export function isInTag(body: string, at: number): boolean {
  const before = body.slice(Math.max(0, at - 500), at);
  return (
    /<[a-z](?:[^<>"']|"[^"]*"|'[^']*')*$/i.test(before) &&
    before.lastIndexOf("<!--") <= before.lastIndexOf("-->")
  );
}

/**
 * What a v-html attribute puts in the page as raw HTML, when that is neither
 * fixed text, a translation nor a value named as made safe. Null for none.
 */
export function rawVueBinding(body: string): string | null {
  for (const m of body.matchAll(
    /\bv-html\s*=\s*(?:"([^"]{0,1000})"|'([^']{0,1000})')/gi,
  )) {
    if (!isInTag(body, m.index)) continue;
    const code = withoutStrings(m[1] ?? m[2])
      .replace(VOUCHED_FOR, '""')
      // A translation looked up by a fixed key is the site's own text.
      .replace(/\$?tc?\(\s*""\s*\)/g, '""');
    if (isComputed(code)) return code;
  }
  return null;
}

/** What a visitor sent, read from a server framework's request object. */
export const REQUEST_DATA =
  /(?<![\w$])(?:req|request|ctx\.request|c\.req)\s*\??\.\s*(?:params?|query|query_params|getParameter|body|args|form|values|cookies|headers|json|data|files?|GET|POST|nextUrl\.searchParams|get_json|get_data)(?![\w$])|(?<![\w$.])ctx\.(?:query|params)(?![\w$])/;

/**
 * Whether an expression reads what a visitor sent, written in it or in the one
 * statement that gave a variable in it its value, by name or by taking it out
 * of the request: `const { q } = req.query`.
 */
export function readsRequest(body: string, expr: string): boolean {
  const code = withoutStrings(expr);
  if (REQUEST_DATA.test(code)) return true;
  const names = new Set(code.match(/(?<![\w$.])[A-Za-z_$][\w$]*/g) ?? []);
  return [...names].slice(0, 4).some((name) =>
    [...assignmentsOf(body, name), ...pickedFrom(body, name)].some((value) =>
      // What a ternary asks about is not what it comes to.
      REQUEST_DATA.test(withoutStrings(value).replace(/^[^?]*\?(?![.?])/, "")),
    ),
  );
}

/** Marks of code that answers requests, which a page's own script has not. */
export const RUNS_ON_A_SERVER =
  /\b(?:app|router|server|fastify|api)\.(?:get|post|put|patch|delete|use|all|route)\s*\(|\bexport\s+(?:default\s+)?(?:async\s+)?function\s+(?:GET|POST|PUT|PATCH|DELETE|handler|loader|action)\b|\((?:req|request),\s*res(?:ponse)?\s*[,)]|\bmodule\.exports\b|\bexports\.handler\b|\bres\.(?:send|json|status|render|end)\s*\(|^@\w+\.\w+\(|^(?:async )?def \w{1,60}\(request\b|\bhttp\.ResponseWriter\b|\bHttpServletRe(?:quest|sponse)\b|^class \w{1,60} < \w{0,60}Controller\b|^@(?:Rest)?Controller\b|^["']use server["']|\b(?:Deno|Bun)\.serve\s*\(|\bcall\.respond\w{0,20}\s*[({]|\bclass \w{1,60}\s{0,5}:\s{0,5}Controller(?:Base)?\b/m;

/** Code a server runs, handed out as it is. */
export function isServerCode(body: string): boolean {
  return (
    /^\s*<\?php/.test(body) || (!isPage(body) && RUNS_ON_A_SERVER.test(body))
  );
}

/** Where a route, an exported function or a Python, Go or Java function begins. */
const HANDLER_START =
  /\b(?:app|router|server|fastify|api)\.(?:get|post|put|patch|delete|all|use)\s{0,5}\(\s{0,20}["'`]\/|\bexport\s{1,5}(?:default\s{1,5})?(?:async\s{1,5})?(?:function|const)\b|^[ \t]{0,8}(?:async\s{1,5})?def\s|^func\s|^[ \t]{0,8}(?:public|private|protected)\s/gm;

/**
 * The code before `at` in the same handler. Every route has an `id` or an
 * `email` of its own, and one may check what the next one does not.
 */
function handlerBefore(body: string, at: number): string {
  const before = body.slice(Math.max(0, at - 3000), at);
  let start = 0;
  for (const m of before.matchAll(HANDLER_START)) start = m.index;
  return before.slice(start);
}

/**
 * What `name` was set to before `at` in the same handler, the last one last.
 * A name the handler does not set is one of the file's own, set at the start
 * of a line.
 */
export function setBefore(body: string, name: string, at: number): string[] {
  const set = `(?<![\\w$.])${escapeRegExp(name)}\\s{0,5}[+:]?=(?![=>])`;
  const handler = handlerBefore(body, at);
  const values = (code: string, pattern: RegExp) =>
    // shortcut: the last 10, raise it if a name really is set more often.
    [...code.matchAll(pattern)]
      .filter((m) => !isInComment(code, m.index))
      .slice(-10)
      .map(
        (m) =>
          expressionsFrom(code, m.index + m[0].length, { lines: true }).list[0],
      );
  const here = values(handler, new RegExp(set, "g"));
  if (here.length > 0) return here;
  const end = at - handler.length;
  return values(
    body.slice(Math.max(0, end - 3000), end),
    new RegExp(`^(?:export )?(?:const|let|var) ${set}`, "gm"),
  );
}

/** The names an expression uses, and the variables in a string of PHP. */
export function namesIn(body: string, expr: string): string[] {
  const names =
    withoutStrings(expr).match(/(?<![\w$.])[A-Za-z_$][\w$]*/g) ?? [];
  const php = /^\s*<\?php/.test(body) ? (expr.match(/\$\w+/g) ?? []) : [];
  const ruby =
    expr.includes("#{") && /^[ \t]{0,8}def \w/m.test(body)
      ? Array.from(
          expr.matchAll(/#\{\s{0,5}([a-z_]\w*)\s{0,5}\}/g),
          (m) => m[1],
        )
      : [];
  const kotlin =
    expr.includes("$") && /\bfun [\w.]+\(/.test(body)
      ? Array.from(expr.matchAll(/\$\{?([a-z]\w*)/g), (m) => m[1])
      : [];
  return [...new Set([...names, ...php, ...ruby, ...kotlin])].slice(0, 6);
}

/** Opens with what a visitor sent, and does not only ask about it. */
const FROM_VISITOR =
  /^\(?\s{0,5}(?:await\s{1,5})?(?:(?:String|str)\s{0,5}\(\s{0,5})?(?:(?:(?:ctx|c)\.)?(?:req|request)\??\.(?:params?|query|body|args|form|values|GET|POST|json\(\)|get_json\(\))(?![\w$])|(?:new URL\((?:req|request)\.url\)|[\w$]{1,40})?\.?searchParams\.get\(|\$request->(?:input|get|query|post)\(|\$_(?:GET|POST|REQUEST)\b|request\.getParameter\(|Request\.(?:QueryString|Query|Form)\b|r\.(?:URL\.Query\(\)|(?:Post)?FormValue\()|params\[:\w|params\.(?:require|fetch)\(|ctx\.(?:query|params)(?![\w$])|formData\.get\(|call\.(?:request\.)?(?:queryP|p)arameters\b|\$request->(?!(?:user|session|route|headers|attributes|server|files|cookies)\b)\w+(?![\w(]))(?![^?]{0,200}\?(?![.?]))/;

/** Text, or a type that does not say. A number or an enum holds no payload. */
const IS_TEXT = /^(?:string|any|unknown|(?:Optional\[|Annotated\[)?str\b.*)?$/;
/** A route of Flask or FastAPI, down to the name of its function. */
const PYTHON_ROUTE =
  /^@\w{1,40}\.(?:get|post|put|patch|delete|route|api_route)\(([^\n]{0,300})\n(?:@[^\n]{0,200}\n){0,5}(?:async )?def \w{1,60}\(/gm;

/**
 * What a framework itself takes out of the request and hands to a function as
 * text: `@Query("q") q: string` in NestJS, `def find(q: str)` under a route in
 * FastAPI. A part of the path opens with "<": it holds no slash.
 */
function handedIn(body: string, name: string, at: number): string[] {
  const from = Math.max(0, at - 3000);
  const before = body.slice(from, at);
  const nest = [
    ...before.matchAll(
      new RegExp(
        `@(?:Query|Param|Body|Headers)\\([^()\\n]{0,80}\\)\\s{1,5}${escapeRegExp(name)}\\s{0,3}(?::\\s{0,3}(\\w{1,30}))?(?![\\w$])`,
        "g",
      ),
    ),
  ].at(-1);
  if (nest) return IS_TEXT.test(nest[1] ?? "") ? [nest[0]] : [];
  const route = [...before.matchAll(PYTHON_ROUTE)].at(-1);
  if (!route) return [];
  const opens = route.index + route[0].length;
  // Another function has begun since.
  if (/^(?:async )?def /m.test(before.slice(opens))) return [];
  const given = expressionsFrom(body, from + opens).list.find(
    (arg) => /^\w+/.exec(arg)?.[0] === name,
  );
  const [, type = "", value = ""] =
    /^\w+\s{0,5}(?::\s{0,5}([^=]{1,80}?))?\s{0,5}(?:=(.*))?$/s.exec(
      given ?? "",
    ) ?? [];
  if (!given || !IS_TEXT.test(type) || /^\s*Depends\(/.test(value)) return [];
  const inPath = new RegExp(`[<{](?:string:)?${escapeRegExp(name)}[>}]`);
  if (inPath.test(route[1])) return [`<${name}>`];
  return type ? [`request ${given}`] : [];
}

/**
 * What the variables in an expression took from the request on an earlier
 * line: `req.query.term` for the term in `%${term}%` after
 * `const { term } = req.query`, also through one more variable.
 */
export function visitorValues(
  body: string,
  expr: string,
  at: number,
  again = true,
): string[] {
  const handler = handlerBefore(body, at);
  return namesIn(body, expr).flatMap((name) => {
    const set = [
      ...new Set([...setBefore(body, name, at), ...pickedFrom(handler, name)]),
    ];
    // Given a value of its own since: what was handed in is gone.
    if (set.length === 0) return handedIn(body, name, at);
    return set.flatMap((value) => {
      if (FROM_VISITOR.test(value)) return [value];
      const from = /^([A-Za-z_$][\w$]*)(?:\??\.[\w$]+)*$/.exec(value)?.[1];
      return again && from && from !== name
        ? visitorValues(body, from, at, false)
        : [];
    });
  });
}

/** Calls that leave nothing of a value but plain text or a number. */
export const MADE_HARMLESS =
  /[\w$.]{0,40}(?:escape|encode\.for|encode|sanitiz|purif|clean|strip|specialchars|stringify|entities|number|parseint|parsefloat|intval|\bint)\w{0,20}\s?\((?:[^()]|\([^()]*\))*\)/gi;

/**
 * What a visitor sent, read where it is used: Express, Flask and Django,
 * then PHP, Java, C# and Go. Asking about it ("asc" or not) puts nothing in.
 */
const READ_IN_PLACE =
  /(?:(?<![\w$])(?:req|request)\??\.(?:params?|query|body|args|form|values|GET|POST|getParameter\()|\$request->(?:input|get|query|post)\(|\$_(?:GET|POST|REQUEST|COOKIE)\b|(?<![\w$])Request\.(?:QueryString|Query|Form)\b|(?<![\w$])r\.(?:URL\.Query\(\)|(?:Post)?FormValue\()|(?<![\w$.])params\[:\w|(?<![\w$.])ctx\.(?:query|params)\b|(?<![\w$.])formData\.get\(|(?<![\w$.])call\.(?:request\.)?(?:queryP|p)arameters\b|\$request->(?!(?:user|session|route|headers|attributes|server|files|cookies)\b)\w+(?![\w(]))(?![^+;}]{0,80}(?:[=!]=|(?<!\?)\?(?![.?>])))/;
/** PHP writes a number as `(int) $_GET["id"]`. */
const CAST_TO_NUMBER =
  /\(\s{0,5}(?:int|integer|float|bool)\s{0,5}\)\s{0,5}\$_\w+(?:\[[^\]\n]{0,60}\])?/g;

/** Whether an expression itself reads what a visitor sent, and uses it as it is. */
export function readsInPlace(body: string, expr: string): boolean {
  const left = expr.replace(MADE_HARMLESS, "0").replace(CAST_TO_NUMBER, "0");
  return READ_IN_PLACE.test(
    /^\s*<\?php/.test(body) ? left : withoutStrings(left),
  );
}

/** The address of the page, opened up to read one parameter from it. */
export const OPENS_ADDRESS =
  /^new\s{1,5}URL(?:SearchParams)?\(\s{0,5}(?:window\.|document\.|self\.)?(?:location|URL)\b/;
/** The same, as one expression, or the address decoded as a whole. */
const READS_ADDRESS =
  /^(?:new\s{1,5}URL(?:SearchParams)?\(\s{0,5}(?:window\.|document\.|self\.)?(?:location|URL)\b[^;\n]{0,80}\.get\(|decodeURI(?:Component)?\(\s{0,5}(?:window\.)?location\.(?:hash|search|href)\b)/;
const RAW_ADDRESS = /^(?:window\.|document\.)?location\.(?:hash|search)\b/;
/** A question about a value, or a number made of it. */
const ONLY_ASKS =
  /[=!]==?|\?(?![.?])|\.(?:includes|has|test|startsWith|endsWith|indexOf|match)\(|\b(?:Number|parseInt|parseFloat)\(/;

/**
 * Whether an expression holds a parameter of the page's own address, so that
 * whoever makes a link decides what it says. `raw` also counts location.hash
 * as it is, which browsers hand over with < and > encoded.
 */
export function holdsLinkText(
  script: string,
  expr: string,
  at: number,
  raw = false,
): boolean {
  const left = withoutStrings(expr.replace(MADE_HARMLESS, "0"));
  const reads = (value: string) =>
    !ONLY_ASKS.test(value.replace(/\?\?/g, "")) &&
    (READS_ADDRESS.test(value) ||
      (raw && RAW_ADDRESS.test(value)) ||
      fromParameters(value));
  const fromParameters = (value: string) => {
    const name = /^([A-Za-z_$][\w$]*)(?:\.searchParams)?\.get\(/.exec(
      value,
    )?.[1];
    return (
      !!name && setBefore(script, name, at).some((v) => OPENS_ADDRESS.test(v))
    );
  };
  return (
    left.split("+").some((part) => reads(part.trim())) ||
    namesIn(script, left).some((name) =>
      setBefore(script, name, at).some(reads),
    )
  );
}
