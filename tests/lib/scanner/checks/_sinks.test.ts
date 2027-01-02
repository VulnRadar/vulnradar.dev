import { describe, expect, it } from "vitest";
import {
  buildsRawMarkup,
  callsTo,
  endOfStringLiteral,
  expressionsFrom,
  holdsLinkText,
  isComputed,
  isInString,
  isLiteralArgument,
  looksBundled,
  UNTRUSTED_SOURCE,
  visitorValues,
  withoutStrings,
} from "@/lib/scanner/checks/_sinks";

/** Call {@link isLiteralArgument} at the first `(` of the source. */
function literal(src: string): boolean {
  return isLiteralArgument(src, src.indexOf("("));
}

describe("isLiteralArgument", () => {
  it.each([
    ["double quotes", `eval("require('crypto')")`],
    ["single quotes", `eval('1 + 1')`],
    ["a template with no interpolation", "eval(`1 + 1`)"],
    ["an escaped quote", `eval("a\\"b")`],
    ["a dollar with no brace", "eval(`cost $5`)"],
    ["padding inside the parens", `eval(  "x"  )`],
    ["several literal arguments", `new Function("a", "b", "return a + b")`],
    ["no arguments at all", "new Function()"],
    ["a call with a trailing comma", `new Function("a", "return a",)`],
  ])("%s is literal", (_name, src) => {
    expect(literal(src)).toBe(true);
  });

  it.each([
    ["a variable", "eval(x)"],
    ["a call", "eval(getIt())"],
    ["concatenation", `eval("return " + data)`],
    ["concatenation on a later argument", `new Function("a", "b" + c)`],
    ["a non-literal later argument", `new Function("a", body)`],
    ["interpolation", "eval(`x${y}`)"],
    ["a member read on the literal", `eval("x".concat(y))`],
    ["a parenthesised expression", `eval(("x"))`],
    ["a string that never closes", `eval("abc`],
    ["a quoted string broken by a newline", `eval("abc\ndef")`],
    ["no closing paren", `eval("abc"`],
    ["an escape at the very end", `eval("abc\\`],
  ])("%s is not literal", (_name, src) => {
    expect(literal(src)).toBe(false);
  });

  it("allows a newline in a template, where it is legal", () => {
    expect(literal("eval(`a\nb`)")).toBe(true);
  });

  it("reads from the offset it is given", () => {
    const src = `eval(x); eval("y")`;
    expect(isLiteralArgument(src, src.lastIndexOf("("))).toBe(true);
    expect(isLiteralArgument(src, src.indexOf("("))).toBe(false);
  });
});

describe("endOfStringLiteral", () => {
  it("ends just past the closing quote, stepping over an escaped one", () => {
    const src = `x = "a\\"b" + y`;
    expect(src.slice(endOfStringLiteral(src, 4))).toBe(" + y");
  });

  it("refuses an interpolated template unless asked to read through it", () => {
    const src = "`a ${b}, c` + d";
    expect(endOfStringLiteral(src, 0)).toBe(-1);
    expect(src.slice(endOfStringLiteral(src, 0, { interpolated: true }))).toBe(
      " + d",
    );
  });

  it("does not let a quoted string run onto the next line, but a template may", () => {
    expect(endOfStringLiteral("'a\nb'", 0)).toBe(-1);
    expect(endOfStringLiteral("`a\nb`", 0)).toBe(5);
  });

  it("stops at the limit", () => {
    expect(endOfStringLiteral(`"abcdef"`, 0, { limit: 4 })).toBe(-1);
  });
});

describe("UNTRUSTED_SOURCE", () => {
  it.each([
    "location.hash.slice(1)",
    "window.location.search",
    "new URLSearchParams(location.search).get('next')",
    "url.searchParams.get('q')",
    "document.referrer",
    "document.URL",
    "window.name",
    "localStorage.getItem('x')",
    "event.data.html",
    "e.data",
    "msg.data",
    "window.postMessage(x, '*')",
  ])("matches %s", (expr) => {
    expect(UNTRUSTED_SOURCE.test(expr)).toBe(true);
  });

  it.each([
    "tpl",
    "withReferral(href, code)",
    "img.getAttribute('data-src')",
    "thisThemeFix.css",
    "relocation.x",
    "allocation",
    "'<b>' + name + '</b>'",
  ])("does not match %s", (expr) => {
    expect(UNTRUSTED_SOURCE.test(expr)).toBe(false);
  });
});

describe("looksBundled", () => {
  const longLine = (n: number) => `var a=${"x+1,".repeat(n)}0;`;

  it("is true for a minified script: 4 KB or more on one line", () => {
    const code = longLine(1500);
    expect(code.length).toBeGreaterThan(4096);
    expect(looksBundled(code)).toBe(true);
  });

  it("is true for 4 KB or more in three lines or fewer", () => {
    const part = `var a=${"x+1,".repeat(500)}0;`;
    expect(looksBundled([part, part, part].join("\n"))).toBe(true);
  });

  it("is true for a long script that has one line over 2000 characters", () => {
    const filler = Array.from({ length: 200 }, (_, i) => `var v${i} = ${i};`);
    const code = [...filler, longLine(700), ...filler].join("\n");
    expect(code.length).toBeGreaterThan(4096);
    expect(looksBundled(code)).toBe(true);
  });

  it("is false for 4 KB of ordinary hand-written lines", () => {
    const code = Array.from(
      { length: 200 },
      (_, i) => `var value${i} = compute(${i}); // step ${i}`,
    ).join("\n");
    expect(code.length).toBeGreaterThan(4096);
    expect(looksBundled(code)).toBe(false);
  });

  it("is false for a short minified line: it has to be library-sized", () => {
    expect(looksBundled(`!function(){document.title="x"}();`)).toBe(false);
  });

  it("is true for a preserved /*! banner with a version, whatever the size", () => {
    expect(looksBundled(`/*! tiny v1.4.2 | MIT */\n!function(){}();`)).toBe(
      true,
    );
    expect(looksBundled(`  /*! lib 2.0.0 */ var a = 1;`)).toBe(true);
  });

  it("is false for a banner with no version or an ordinary comment", () => {
    expect(looksBundled(`/*! (c) Example Ltd */\nvar a = 1;`)).toBe(false);
    expect(looksBundled(`/* tiny v1.4.2 */\nvar a = 1;`)).toBe(false);
    expect(looksBundled(`var a = 1; /*! v1.4.2 */`)).toBe(false);
  });
});

describe("reading a call's arguments", () => {
  const args = (src: string) =>
    [...callsTo(src, /\bf\s*\(/g)].map((call) => call.args);

  it.each([
    [
      "nested calls and commas",
      `f(g(a, b), { c: 1, d: [2, 3] })`,
      ["g(a, b)", "{ c: 1, d: [2, 3] }"],
    ],
    [
      "brackets inside strings",
      `f("a)", 'b,(', \`c}\`)`,
      [`"a)"`, `'b,('`, "`c}`"],
    ],
    ["comments", `f(a, // not (this\n b /* , c */)`, ["a", "b"]],
    [
      "an address is not a comment",
      `f("http://x", http://y)`,
      [`"http://x"`, "http://y"],
    ],
    ["a call that never closes", `f(a, b`, ["a", "b"]],
  ])("%s", (_name, src, expected) => {
    expect(args(src)).toEqual([expected]);
  });

  it("leaves out a call written in a comment", () => {
    expect(args("// f(a)\n  # f(b)\n * f(c)\n g(); // f(d)\nf(e)")).toEqual([
      ["e"],
    ]);
  });

  it("ends an assigned value at the line that ends it", () => {
    const value = (src: string) =>
      expressionsFrom(src, 0, { lines: true }).list;
    expect(value(`a + b\nnext()`)).toEqual(["a + b"]);
    expect(value(`a +\n  b\n  + c\nnext()`)).toEqual(["a +\n  b\n  + c"]);
  });

  it("keeps what a string interpolates and drops what it says", () => {
    expect(withoutStrings("`a ${x} b`")).toBe('"" + x');
    expect(withoutStrings(`"a + b" + c`)).toBe('"" + c');
    expect(withoutStrings(`f"ls {name}"`)).toBe('"" + name');
  });

  it("tells a value from text and constants", () => {
    expect(isComputed(`"a" + MAX_SIZE + __dirname`)).toBe(false);
    expect(isComputed(`"a" + name`)).toBe(true);
    expect(buildsRawMarkup(`"<b>" + escapeHtml(name(x)) + "</b>"`)).toBe(false);
    expect(buildsRawMarkup(`escapeHtml(a) + b`)).toBe(true);
  });
});

describe("isInString", () => {
  const at = (src: string) => isInString(src, src.indexOf("HERE"));

  it.each([
    ["a template that is still open", "x = `some text HERE", true],
    ["what an open template says after a value", "x = `${a} HERE", true],
    ["what an open template puts in", "x = `a ${HERE", false],
    ["an open string on the same line", `x = "some HERE`, true],
    ["a quote on an earlier line", `it is 5" wide\nHERE`, false],
    ["the apostrophe of a word", "don't HERE", false],
    ["code after a closed string", `x = "a"; HERE`, false],
  ])("%s", (_name, src, expected) => {
    expect(at(src)).toBe(expected);
  });
});

describe("visitorValues in Ruby", () => {
  const values = (body: string, expr: string) =>
    visitorValues(body, expr, body.indexOf(expr));

  it("reads the variable a string holds back to the parameter", () => {
    const expr = `"ping #{host}"`;
    const body = `class PingController < ApplicationController\n  def show\n    host = params[:host]\n    system(${expr})\n  end\nend\n`;
    expect(values(body, expr)).toEqual(["params[:host]"]);
    expect(values(body.replace("params[:host]", '"a"'), expr)).toEqual([]);
  });

  it("does not take the same signs in another language for a variable", () => {
    const expr = `"a #{host}"`;
    expect(values(`const host = req.query.host;\nrun(${expr});`, expr)).toEqual(
      [],
    );
  });
});

describe("holdsLinkText", () => {
  it("knows a value the file set above an exported function", () => {
    const top = 'const q = new URLSearchParams(location.search).get("q");\n';
    const use = "export const Show = () => <p innerHTML={q} />;";
    expect(holdsLinkText(top + use, "q", (top + use).length)).toBe(true);
    // One inside another function is that function's own.
    const other = `function read() {\n  ${top}}\n`;
    expect(holdsLinkText(other + use, "q", (other + use).length)).toBe(false);
    // And the handler's own value counts before the file's.
    const own = 'export const Show = () => { const q = "Hi"; return q; };';
    expect(holdsLinkText(top + own, "q", (top + own).length)).toBe(false);
  });

  const holds = (script: string, expr: string, raw = false) =>
    holdsLinkText(script, expr, script.length, raw);

  it("follows a parameter through the variable its address is kept in", () => {
    const read = `const name = params.get("name");\n`;
    const own = `const params = new URLSearchParams(location.search);\n`;
    expect(holds(own + read, `"<b>" + name`)).toBe(true);
    expect(holds(own, `"<b>" + params.get("name")`)).toBe(true);
    // A map of the page's own has a get() too.
    expect(holds(`const params = new Map();\n${read}`, `"<b>" + name`)).toBe(
      false,
    );
  });

  it("counts the fragment as it is only when asked to", () => {
    const script = "const tab = location.hash;\n";
    expect(holds(script, `"<b>" + tab`)).toBe(false);
    expect(holds(script, `"<b>" + tab`, true)).toBe(true);
  });
});

describe("what a framework has handed to a function", () => {
  const values = (body: string, expr: string) =>
    visitorValues(body, expr, body.lastIndexOf(expr));
  const nest = (given: string) =>
    values(
      `@Controller("a")\nexport class A {\n  @Get()\n  one(${given}) {\n    return this.db.query(sql + name);\n  }\n}\n`,
      "sql + name",
    );
  const python = (path: string, given: string, between = "") =>
    values(
      `@app.get("${path}")\ndef one(${given}):\n${between}    run(sql + name)\n`,
      "sql + name",
    );

  it("takes text from a NestJS parameter, and no number", () => {
    expect(nest(`@Query("name") name: string`)).toHaveLength(1);
    expect(nest(`@Query("name") name`)).toHaveLength(1);
    expect(nest(`@Query("name") name: number`)).toEqual([]);
    expect(nest(`@Query("other") other: string`)).toEqual([]);
  });

  it("takes text from the function under a Python route", () => {
    expect(python("/a", "name: str")).toEqual(["request name: str"]);
    expect(python("/a", `q: int, name: str = "x"`)).toHaveLength(1);
    expect(python("/a", "name: Optional[str] = None")).toHaveLength(1);
    expect(python("/a", "name: int")).toEqual([]);
    expect(python("/a", "name: SortOrder")).toEqual([]);
    expect(python("/a", "name: str = Depends(current)")).toEqual([]);
    expect(python("/a", "other: str")).toEqual([]);
    // No type and not in the path: nothing says where it comes from.
    expect(python("/a", "name")).toEqual([]);
  });

  it("marks a part of the path, which holds no slash", () => {
    expect(python("/a/{name}", "name: str")).toEqual(["<name>"]);
    expect(python("/a/<name>", "name")).toEqual(["<name>"]);
    expect(python("/a/<string:name>", "name")).toEqual(["<name>"]);
    expect(python("/a/<int:name>", "name")).toEqual([]);
  });

  it("stops where the value is set again or another function begins", () => {
    expect(python("/a", "name: str", `    name = "x"\n`)).toEqual([]);
    expect(python("/a", "name: str", "    pass\n\ndef two(name):\n")).toEqual(
      [],
    );
  });

  it("reads the names in a Kotlin string", () => {
    const expr = `"ping $host"`;
    const body = `fun Application.module() {\n  val host = call.parameters["host"]\n  exec(${expr})\n}\n`;
    expect(values(body, expr)).toEqual([`call.parameters["host"]`]);
    expect(values(body.replace("fun ", ""), expr)).toEqual([]);
  });
});
