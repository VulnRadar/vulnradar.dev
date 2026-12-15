import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {
  reduce,
  toMarkdown,
} from "../../scripts/qa/mobile-audit/summarize.mjs";

/**
 * The mobile audit harness measures in a browser, which vitest has no DOM
 * for, so what is held here is the part that decides pass or fail: the reducer
 * that turns one measurement per page and viewport into failures, and the
 * budgets file it reads.
 */

const DIR = path.resolve(__dirname, "../../scripts/qa/mobile-audit");

type Result = Record<string, unknown>;

/** A page that passes every rule, the shape analyze.js writes. */
const page = (over: Result = {}): Result => ({
  requested: "/",
  viewport: "390x844",
  docStatus: 200,
  vw: 390,
  layoutW: 390,
  pageOverflow: [],
  targetsUnder24Strict: 5,
  tinyText11Chars: 40,
  inputsUnder16pxCount: 0,
  ...over,
});

const budgets = { pages: { "/": { taps: 5, tinyChars: 40, inputs: 0 } } };
const failedRules = (results: Result[], b = budgets) =>
  reduce(results, b).failures.map((f: { rule: string }) => f.rule);

describe("reduce: the hard rules", () => {
  it("passes a page that fits and is inside its budget", () => {
    const r = reduce([page()], budgets);
    expect(r.ok).toBe(true);
    expect(r.failures).toEqual([]);
    expect(r.notes).toEqual([]);
  });

  it("fails when the layout viewport is wider than the device", () => {
    // The host report case: 501px laid out on a 390px phone.
    expect(failedRules([page({ layoutW: 501 })])).toEqual(["layout viewport"]);
  });

  it("fails on an absolutely positioned element past the right edge", () => {
    const stray = {
      kind: "page",
      pos: "absolute",
      right: 500,
      sel: "div > table.sr-only",
    };
    const r = reduce([page({ pageOverflow: [stray] })], budgets);
    expect(r.failures).toHaveLength(1);
    expect(r.failures[0].rule).toBe("absolute past the right edge");
    expect(r.failures[0].detail).toContain("table.sr-only");
  });

  it("does not fail on in-flow overflow or a left-edge overhang alone", () => {
    const inFlow = { pos: "static", right: 431, sel: "span" };
    const leftEdge = { pos: "absolute", right: 300, sel: "div.blur" };
    expect(failedRules([page({ pageOverflow: [inFlow, leftEdge] })])).toEqual(
      [],
    );
  });

  it.each([404, 500, null])("fails on a page that answered %s", (status) => {
    expect(failedRules([page({ docStatus: status })])).toEqual(["status"]);
  });

  it("fails when there is nothing to judge", () => {
    expect(reduce([], budgets).ok).toBe(false);
  });
});

describe("reduce: the ratchets", () => {
  it.each([
    ["targetsUnder24Strict", 6, "targets under 24px"],
    ["tinyText11Chars", 41, "characters under 11px"],
    ["inputsUnder16pxCount", 1, "inputs under 16px"],
  ])("fails when %s goes over its budget", (field, value, rule) => {
    expect(failedRules([page({ [field]: value })])).toEqual([rule]);
  });

  it("asks for a lower budget when a page is under it", () => {
    const r = reduce([page({ targetsUnder24Strict: 2 })], budgets);
    expect(r.ok).toBe(true);
    expect(r.notes).toHaveLength(1);
    expect(r.notes[0]).toContain("targets under 24px is 2, budget 5");
  });

  it("holds a page with no budget to the hard rules only", () => {
    const loose = page({
      requested: "/host/example.com",
      targetsUnder24Strict: 900,
      tinyText11Chars: 9000,
      inputsUnder16pxCount: 30,
    });
    expect(reduce([loose], budgets).ok).toBe(true);
    expect(failedRules([{ ...loose, layoutW: 500 }])).toEqual([
      "layout viewport",
    ]);
  });

  it("judges each viewport on its own", () => {
    const r = reduce(
      [page(), page({ viewport: "360x740", vw: 360, layoutW: 431 })],
      budgets,
    );
    expect(r.failures.map((f: { vp: string }) => f.vp)).toEqual(["360x740"]);
  });
});

describe("toMarkdown", () => {
  it("marks the failing row and lists why", () => {
    const md = toMarkdown(
      reduce([page(), page({ requested: "/docs/api", layoutW: 431 })], budgets),
    );
    expect(md).toContain("## Mobile audit: FAIL");
    expect(md).toContain("| /docs/api | 390x844 | 431 / 390 |");
    expect(md).toMatch(/\| FAIL \|/);
    expect(md).toContain("- /docs/api at 390x844: layout viewport: 431px");
  });

  it("says pass, and shows measured over budget", () => {
    const md = toMarkdown(reduce([page()], budgets));
    expect(md).toContain("## Mobile audit: pass");
    expect(md).toContain(
      "| / | 390x844 | 390 / 390 | 5 / 5 | 40 / 40 | 0 / 0 | ok |",
    );
  });

  it("does not let a pipe in a path break the table", () => {
    const md = toMarkdown(reduce([page({ requested: "/a|b" })], budgets));
    expect(md).toContain("/a\\|b");
  });

  it("does not let a backslash before a pipe undo the escape", () => {
    const md = toMarkdown(reduce([page({ requested: "/a\\|b" })], budgets));
    expect(md).toContain("/a\\\\\\|b");
  });
});

describe("budgets.json", () => {
  const file = JSON.parse(readFileSync(path.join(DIR, "budgets.json"), "utf8"));
  const pages = Object.entries(file.pages) as [
    string,
    Record<string, number>,
  ][];

  it("lists pages by path with whole-number ceilings and known keys only", () => {
    expect(pages.length).toBeGreaterThan(10);
    for (const [p, b] of pages) {
      expect(p, p).toMatch(/^\/[^\s?#]*$/);
      for (const [key, n] of Object.entries(b)) {
        expect(["taps", "tinyChars", "inputs"], `${p} ${key}`).toContain(key);
        expect(Number.isInteger(n) && n >= 0, `${p} ${key}`).toBe(true);
      }
    }
  });
});

describe("analyze.js", () => {
  it("is one expression that parses and reports the under-11px count the budgets use", () => {
    const src = readFileSync(path.join(DIR, "analyze.js"), "utf8");
    expect(() => new vm.Script(src)).not.toThrow();
    expect(src).toContain("out.tinyText11Chars");
    expect(src).toContain("out.inputsUnder16pxCount");
    expect(src).toContain("out.targetsUnder24Strict");
  });
});
