import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  createResolver,
  evaluate,
  fileScope,
  findElements,
  JsxText,
  leftoverTokens,
  readAttributes,
  scanBalanced,
  splitTopLevel,
  stripJsx,
} from "../../../scripts/knowledge/docs-source.mjs";

const lookupOf = (values: Record<string, unknown>) => ({
  lookup: (name: string) => values[name],
});

describe("scanner", () => {
  it("is not fooled by a bracket inside a string, template or comment", () => {
    const src = `{ a: "}", b: '}', c: \`}\${"}"}\`, /* } */ d: 1 } tail`;
    expect(src.slice(0, scanBalanced(src, 0) + 1)).toBe(
      src.slice(0, src.indexOf(" tail")),
    );
  });

  it("skips an apostrophe in JSX text instead of reading it as a string", () => {
    const src = `{ cell: <>don't stop, ever</>, next: 2 }`;
    expect(scanBalanced(src, 0)).toBe(src.length - 1);
    expect(splitTopLevel("a: <>x, y</>, b: 2")).toEqual([
      "a: <>x, y</>",
      " b: 2",
    ]);
  });

  it("finds elements by name without matching a longer name", () => {
    const src = `<p className="a">one</p><pre>x</pre><p>two <b>b</b></p><ParamTable />`;
    expect(findElements(src, "p").map((e) => e.body)).toEqual([
      "one",
      "two <b>b</b>",
    ]);
  });

  it("does not take a tag named inside a comment for an element", () => {
    const src = [
      "{/* Wrapped rather than a bare <p>: it would lose its colour. */}",
      "<div>x</div>",
      "// a <p> in a line comment",
      "<p>real</p>",
    ].join("\n");
    expect(findElements(src, "p").map((e) => e.body)).toEqual(["real"]);
  });

  it("reads attributes written as strings, expressions and templates", () => {
    const [el] = findElements(
      `<DocsHero id="top" title={\`Docs for \${NAME}\`} stats={[1, 2]} flag />`,
      "DocsHero",
    );
    expect(readAttributes(el.attrs, lookupOf({ NAME: "VulnRadar" }))).toEqual({
      id: "top",
      title: "Docs for VulnRadar",
      stats: [1, 2],
      flag: true,
    });
  });
});

describe("evaluate", () => {
  const ctx = lookupOf({
    MAX: 120000,
    NAME: "VulnRadar",
    LIST: ["a", "b", "c"],
    OBJ: { inner: { max: 60000 }, n: 3 },
  });

  it("does the arithmetic the docs pages use", () => {
    expect(evaluate("MAX / 1000", ctx)).toBe(120);
    expect(evaluate("OBJ.inner.max / 1000", ctx)).toBe(60);
    expect(evaluate("(OBJ.n + 2) * 2 - 1", ctx)).toBe(9);
    expect(evaluate("LIST.length", ctx)).toBe(3);
    expect(evaluate("LIST.indexOf('b')", ctx)).toBe(1);
    expect(evaluate("(1234567).toLocaleString()", ctx)).toBe("1,234,567");
  });

  it("resolves templates, ternaries and fallbacks", () => {
    expect(evaluate("`v${NAME}-${OBJ.n}`", ctx)).toBe("vVulnRadar-3");
    expect(evaluate("true ? 'yes' : 'no'", ctx)).toBe("yes");
    expect(evaluate("OBJ.n ? 'yes' : 'no'", ctx)).toBe("yes");
    expect(evaluate("UNKNOWN ? 'yes' : 'no'", ctx)).toBeUndefined();
    expect(
      evaluate("process.env.NOPE || NAME", {
        lookup: (n: string) => (n === "process" ? { env: {} } : ctx.lookup(n)),
      }),
    ).toBe("VulnRadar");
  });

  it("reads computed keys, and refuses an object it cannot read in full", () => {
    expect(evaluate("{ [NAME]: 1, plain: 2 }", ctx)).toEqual({
      VulnRadar: 1,
      plain: 2,
    });
    expect(evaluate("{ [UNKNOWN]: 1 }", ctx)).toBeUndefined();
    expect(evaluate("{ a: 1, ...OBJ.inner }", ctx)).toEqual({
      a: 1,
      max: 60000,
    });
  });

  it("returns undefined for what it does not model rather than guessing", () => {
    expect(evaluate("UNKNOWN", ctx)).toBeUndefined();
    expect(evaluate("LIST.reduce((n, x) => n + x)", ctx)).toBeUndefined();
    expect(evaluate("LIST.map((x) => OBJ.go(x))", ctx)).toBeUndefined();
    expect(evaluate("UNKNOWN.map((x) => x)", ctx)).toBeUndefined();
    expect(evaluate("`${UNKNOWN}`", ctx)).toBeUndefined();
    expect(evaluate("`${UNKNOWN}`", { ...ctx, placeholder: "<value>" })).toBe(
      "<value>",
    );
    expect(evaluate("MAX +", ctx)).toBeUndefined();
  });

  it("hands JSX back as text to read later", () => {
    const value = evaluate("<>See <b>this</b></>", ctx);
    expect(value).toBeInstanceOf(JsxText);
  });
});

describe("evaluate, calls and comparisons", () => {
  const evaluateIn = (source: string, expression: string) =>
    evaluate(
      expression,
      fileScope(source, () => undefined),
    );

  it("maps, filters and sorts a list with an arrow", () => {
    const source = `const PLANS = [{ name: "Pro", max: 25 }, { name: "Free", max: 1 }];`;
    expect(
      evaluateIn(
        source,
        "PLANS.map((p) => `${p.max} on ${p.name}`).join(', ')",
      ),
    ).toBe("25 on Pro, 1 on Free");
    expect(evaluateIn(source, "PLANS.filter((p) => p.max > 1).length")).toBe(1);
    expect(
      evaluateIn(source, "PLANS.find(({ name }) => name === 'Free').max"),
    ).toBe(1);
    expect(
      evaluateIn(source, "[...PLANS].sort((a, b) => a.max - b.max)[0].name"),
    ).toBe("Free");
    expect(evaluateIn(source, "new Set([1, 1, 2]).size")).toBe(2);
  });

  it("calls a helper made of const, if and return", () => {
    const source = `
export function label(value: number, one = "item"): string {
  // -1 is the unlimited sentinel.
  if (value === -1) return "Unlimited";
  const noun = value === 1 ? one : \`\${one}s\`;
  return \`\${value} \${noun}\`;
}`;
    expect(evaluateIn(source, "label(-1)")).toBe("Unlimited");
    expect(evaluateIn(source, "label(1)")).toBe("1 item");
    expect(evaluateIn(source, "label(3, 'scan')")).toBe("3 scans");
    expect(evaluateIn(source, "label(UNKNOWN)")).toBeUndefined();
  });

  it("has no answer for a helper that does anything else", () => {
    const source = `
function total(list) {
  let n = 0;
  for (const x of list) n += x;
  return n;
}
function now() { return new Date().toISOString(); }`;
    expect(evaluateIn(source, "total([1, 2])")).toBeUndefined();
    expect(evaluateIn(source, "now()")).toBeUndefined();
  });

  it("falls back for a key that is not there, never for a value it could not read", () => {
    const source = `
const COUNTS = { dns: 4 };
const LOST = readCounts();
const byId = (id) => COUNTS[id] ?? 0;`;
    expect(evaluateIn(source, "byId('dns')")).toBe(4);
    expect(evaluateIn(source, "byId('tls')")).toBe(0);
    expect(evaluateIn(source, "LOST.dns ?? 0")).toBeUndefined();
    expect(evaluateIn(source, "LOST.dns || 0")).toBeUndefined();
  });
});

describe("stripJsx", () => {
  const ctx = {
    ...lookupOf({ MAX: 120000, NAME: "VulnRadar" }),
    unresolved: new Set<string>(),
  };

  it("keeps the numbers a sentence is built from", () => {
    expect(
      stripJsx(
        `up to {MAX / 1000} and{" "}\n <b>{NAME}</b> seconds, then {GONE} more`,
        ctx,
      ),
    ).toBe("up to 120 and VulnRadar seconds, then more");
    expect([...ctx.unresolved]).toEqual(["GONE"]);
  });

  it("reads an expression whole before its inner JSX, so a map is one unknown value", () => {
    const unresolved = new Set<string>();
    const text = stripJsx(
      `Pick: {LIST.map((c) => (<span key={c}>{c}</span>))}. Done.`,
      { ...ctx, unresolved },
    );
    expect(text).toBe("Pick: . Done.");
    expect(unresolved.size).toBe(1);
  });

  it("reads a known map, a condition and a component of the page's own", () => {
    const source = `
const WORD = { safe: "Clean" };
const LIST = ["a", "b"];
function Verdict({ rating }) {
  return (<span><i aria-hidden /> {WORD[rating]}</span>);
}`;
    const unresolved = new Set<string>();
    const text = stripJsx(
      `Pick {LIST.map((c, i) => (<span key={c}>{i > 0 && ", "}{c}</span>))}. It reads <Verdict rating="safe" />{false && <b>no</b>}.`,
      { ...fileScope(source, () => undefined), unresolved },
    );
    expect(text).toBe("Pick a, b. It reads Clean.");
    expect(unresolved.size).toBe(0);
  });

  it("turns a CodeBlock into a fenced block and keeps its shell comments out of the headings", () => {
    const text = stripJsx(
      `Pin it:\n<CodeBlock code={\`git ls-remote \${NAME} "refs/tags/v1^{}"\n# then:\n- uses: x\`} language="yaml" />\nDone.`,
      ctx,
    );
    expect(text).toContain("```yaml\ngit ls-remote VulnRadar");
    expect(text).toContain("# then:\n- uses: x\n```");
    expect(text).not.toMatch(/^# v/m);
  });

  it("decodes the entities the pages use", () => {
    expect(stripJsx("site&rsquo;s &amp;lt; &lt;b&gt; &#123;x&#125;", ctx)).toBe(
      "site's &lt; <b> {x}",
    );
  });
});

describe("leftoverTokens", () => {
  it("flags an unresolved template token in prose and ignores code", () => {
    const md = [
      "## Page",
      "# ${APP_NAME} documentation",
      "Powered by {APP_VERSION} and {section.title}.",
      "GET /scan/status/{id} is fine, and so is `{APP_URL}` inline.",
      "```ts",
      "const x = `${APP_URL}`;",
      "```",
    ].join("\n");
    expect(leftoverTokens(md)).toHaveLength(2);
  });
});

describe("createResolver", () => {
  it("follows imports and re-exports to the file that defines a constant", () => {
    const root = mkdtempSync(path.join(tmpdir(), "docs-source-"));
    mkdirSync(path.join(root, "lib"), { recursive: true });
    writeFileSync(
      path.join(root, "lib", "values.ts"),
      "export const BASE = 30;\nexport const ROLES = { a: 1, b: 2 };\nexport function doubled(n: number): number {\n  return n * 2;\n}\n",
    );
    writeFileSync(
      path.join(root, "lib", "constants.ts"),
      'import { doubled } from "./values";\nexport { BASE as LIMIT, ROLES } from "./values";\nexport { doubled };\n',
    );
    writeFileSync(path.join(root, "lib", "latest.json"), '{ "cli": "4.0.1" }');
    writeFileSync(
      path.join(root, "page.tsx"),
      [
        'import { LIMIT, ROLES, doubled } from "@/lib/constants";',
        'import LATEST from "@/lib/latest.json";',
        "const NAMES = Object.keys(ROLES);",
        "const TWICE = LIMIT * 2;",
        "export default function P() { return null; }",
      ].join("\n"),
    );
    const scope = createResolver(root).scopeFor(path.join(root, "page.tsx"));
    expect(evaluate("LATEST.cli", scope)).toBe("4.0.1");
    expect(evaluate("doubled(LIMIT)", scope)).toBe(60);
    expect(evaluate("TWICE", scope)).toBe(60);
    expect(evaluate("NAMES.length", scope)).toBe(2);
  });
});
