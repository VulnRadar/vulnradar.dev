import { describe, expect, it } from "vitest";
import path from "node:path";
import {
  SUPPLY_PATTERNS,
  pack,
} from "@/lib/scanner/packs/supply-chain-scripts";
import { buildPageContext } from "@/lib/scanner/page-context";
import { assertLinear, SHAPES } from "../inventory/_assert-linear";
import { judgeCase, loadCorpus, runCase } from "../corpus/_harness";

const DIR = path.resolve(
  __dirname,
  "../../../fixtures/scanner-corpus/supply-chain-scripts",
);
const cases = loadCorpus(path.dirname(DIR)).filter((c) =>
  c.id.startsWith("supply-chain-scripts/"),
);
const ids = pack.pageChecks.map((c) => c.id);

function hits(id: string, body: string, url = "https://www.example.test/") {
  const check = pack.pageChecks.find((c) => c.id === id)!;
  const ctx = buildPageContext(
    url,
    new Headers({ "content-type": "text/html" }),
    body,
  );
  const out = check.run(ctx);
  return out === null ? [] : Array.isArray(out) ? out : [out];
}

describe("supply-chain-scripts pack", () => {
  it("holds 7 page checks and nothing of the other kinds", () => {
    expect(ids).toHaveLength(7);
    expect(new Set(ids).size).toBe(7);
    expect(pack.tlsChecks).toHaveLength(0);
    expect(pack.dnsChecks).toHaveLength(0);
    expect(pack.pathProbes).toHaveLength(0);
    expect(pack.referenced).toHaveLength(0);
  });

  it("gives every check its class, a reason, a CWE, references and a fix", () => {
    for (const c of pack.pageChecks) {
      expect(c.category, c.id).toBe("supply-chain");
      expect(c.evidenceClass, c.id).toBeDefined();
      expect(c.evidenceNote?.length, c.id).toBeLessThanOrEqual(160);
      expect(c.cwe, c.id).toMatch(/^CWE-\d+$/);
      expect(c.owasp, c.id).toMatch(/^A\d\d:2021$/);
      expect(
        c.references.every((r) => r.startsWith("https://")),
        c.id,
      ).toBe(true);
      expect(c.fixSteps.length, c.id).toBeGreaterThan(0);
      expect(c.codeExamples.length, c.id).toBeGreaterThan(0);
      const copy = [
        c.title,
        c.description,
        c.riskImpact,
        c.explanation,
        c.evidenceNote,
        ...c.fixSteps,
      ].join(" ");
      expect(copy, c.id).not.toMatch(/[–—·]/);
    }
  });

  it("has a true positive and a look-alike case for every check", () => {
    for (const id of ids) {
      const named = (kind: string) =>
        cases.some(
          (c) =>
            c.expect.kind === kind &&
            (kind === "true-positive"
              ? c.expect.mustFire.includes(id)
              : c.expect.mustNotFire !== "*" &&
                c.expect.mustNotFire.includes(id)),
        );
      expect(named("true-positive"), id).toBe(true);
      expect(named("look-alike"), id).toBe(true);
    }
  });

  it.each(cases.map((c) => [c.id, c] as const))(
    "%s meets its expectations",
    (_id, c) => {
      expect(judgeCase(c, runCase(c), new Set(), new Set())).toEqual([]);
    },
  );

  it("names what it saw in the evidence", () => {
    const polyfill = hits(
      "supply-chain-polyfill-io-script",
      '<script src="https://cdn.polyfill.io/v3/polyfill.min.js"></script>',
    );
    expect(polyfill[0]!.evidence).toContain(
      "https://cdn.polyfill.io/v3/polyfill.min.js",
    );
    const sri = hits(
      "supply-chain-sri-integrity-unparseable",
      '<script src="https://cdn.vendor-cdn.test/a.js" integrity="sha384-%HASH%"></script>',
    );
    expect(sri[0]!.evidence).toContain('integrity="sha384-%HASH%"');
    expect(sri[0]!.severity).toBe("low");
  });

  it("raises an unreadable hash on a version-pinned library to medium", () => {
    const out = hits(
      "supply-chain-sri-integrity-unparseable",
      '<script src="https://cdn.jsdelivr.net/npm/jquery@3.7.1/dist/jquery.min.js" integrity="sha384-"></script>',
    );
    expect(out[0]!.severity).toBe("medium");
  });

  it("reads import map values only, and ignores a map that is not JSON", () => {
    const id = "supply-chain-importmap-github-raw-source";
    expect(
      hits(
        id,
        '<script type="importmap">{"imports":{"https://raw.githubusercontent.com/a/b/main/x.js":"/own.js"}}</script>',
      ),
    ).toHaveLength(0);
    expect(
      hits(
        id,
        '<script type="importmap">{"imports":{"x":"https://raw.githubusercontent.com/a/b/main/x.js",}}</script>',
      ),
    ).toHaveLength(0);
  });

  it("separates a range from the unversioned forms the older check owns", () => {
    const id = "supply-chain-cdn-script-floating-version-range";
    const run = (src: string) =>
      hits(id, `<script src="${src}"></script>`).length;
    expect(run("https://unpkg.com/react@18/x.js")).toBe(1);
    expect(run("https://unpkg.com/@scope/pkg@~1.2/x.js")).toBe(1);
    expect(run("https://unpkg.com/react@next/x.js")).toBe(1);
    expect(run("https://unpkg.com/react@18.3.1/x.js")).toBe(0);
    expect(run("https://unpkg.com/react@1.0.0-rc.1/x.js")).toBe(0);
    expect(run("https://unpkg.com/react@latest/x.js")).toBe(0);
    expect(run("https://unpkg.com/react/x.js")).toBe(0);
    expect(run("https://cdn.jsdelivr.net/gh/o/r@main/x.js")).toBe(0);
  });

  it("keeps every pattern linear on adversarial input", () => {
    for (const p of Object.values(SUPPLY_PATTERNS)) assertLinear(p);
  });

  it("stays inside the time budget on a 256 KB page of near misses", () => {
    const shapes = [
      ...Object.values(SHAPES),
      '<script src="https://cdn.polyfill.io/'.repeat(8_000),
      '<link rel="modulepreload" href="https://cdn.vendor-cdn.test/'.repeat(
        4_000,
      ),
      '<script type="importmap">'.repeat(10_000),
    ];
    for (const shape of shapes) {
      const body = shape.slice(0, 256 * 1024);
      const ctx = buildPageContext(
        "https://www.example.test/",
        new Headers({ "content-type": "text/html" }),
        body,
      );
      const start = performance.now();
      for (const c of pack.pageChecks) c.run(ctx);
      expect(performance.now() - start).toBeLessThan(1500);
    }
  });
});
