import { describe, expect, it } from "vitest";
import path from "node:path";
import { PATTERNS, pack } from "@/lib/scanner/packs/js-runtime";
import { assertLinear } from "../inventory/_assert-linear";
import { judgeCase, loadCorpus, runCase } from "../corpus/_harness";

const DIR = path.resolve(
  __dirname,
  "../../../fixtures/scanner-corpus/js-runtime",
);
const cases = loadCorpus(path.dirname(DIR)).filter((c) =>
  c.id.startsWith("js-runtime/"),
);
const ids = pack.pageChecks.map((c) => c.id);

// What each check's evidence sentence must name, so a finding says what was seen.
const NAMES: Record<string, RegExp> = {
  "js-runtime-public-cors-proxy": /through corsproxy\.io/,
  "js-runtime-login-token-in-address": /adds a value to it as access_token/,
  "js-runtime-react-dev-build":
    /react-dom\.development\.js \(React 18\.2\.0\)|only React's development build prints/,
  "js-runtime-vue-dev-build": /development-build message: "You are running/,
  "js-runtime-vue-devtools-enabled": /sets Vue\.config\.devtools to true/,
  "js-runtime-angular-dev-mode":
    /ng-reflect-orders, ng-reflect-page-size|Angular's development-mode message/,
  "js-runtime-angularjs-eol": /AngularJS banner for version 1\.8\.3|ng-app/,
  "js-runtime-jquery-eol-banner": /banner of jQuery [12]\.\d+\.\d+/,
  "js-runtime-bootstrap3-eol-banner": /banner of Bootstrap 3\.\d+\.\d+/,
  "js-runtime-moment-deprecated": /banner of Moment\.js 2\.29\.1/,
  "js-runtime-local-path-in-source-url":
    /sourceURL directive points at \/Users\/dana\/|webpack public path points at C:/,
  "js-runtime-nuxt-state-secret-key":
    /"stripeSecretKey" with the value q7Zr\*{4}Yd6H/,
  "js-runtime-global-debug-flag": /debug flag (DEBUG|__DEBUG__) to true/,
  "js-runtime-webpack-eval-dev-bundle":
    /2 modules in eval with a webpack-internal sourceURL, for example \.\/src\/index\.js/,
};

describe("js-runtime pack", () => {
  it("holds page checks only", () => {
    expect(ids).toHaveLength(14);
    expect(new Set(ids).size).toBe(14);
    expect(Object.keys(NAMES).sort()).toEqual([...ids].sort());
    expect(pack.tlsChecks).toHaveLength(0);
    expect(pack.dnsChecks).toHaveLength(0);
    expect(pack.pathProbes).toHaveLength(0);
    expect(pack.referenced).toHaveLength(0);
  });

  it("gives every check its class, a reason, a CWE, references and a fix", () => {
    for (const c of pack.pageChecks) {
      expect(c.id, c.id).toMatch(/^js-runtime-[a-z0-9-]+$/);
      expect(c.category, c.id).not.toBe("active-probes");
      expect(c.evidenceClass, c.id).toBeDefined();
      expect(c.evidenceNote?.length, c.id).toBeGreaterThan(20);
      expect(c.evidenceNote?.length, c.id).toBeLessThanOrEqual(160);
      expect(c.cwe, c.id).toMatch(/^CWE-\d+$/);
      expect(c.owasp, c.id).toMatch(/^A\d{2}:2021$/);
      expect(c.seoDescription?.length, c.id).toBeGreaterThanOrEqual(90);
      expect(c.seoDescription?.length, c.id).toBeLessThanOrEqual(150);
      expect(
        c.references.every((r) => r.startsWith("https://")),
        c.id,
      ).toBe(true);
      expect(c.references.length, c.id).toBeGreaterThan(0);
      expect(c.fixSteps.length, c.id).toBeGreaterThan(0);
      const copy = [
        c.title,
        c.shortTitle,
        c.description,
        c.riskImpact,
        c.explanation,
        c.evidenceNote,
        c.seoDescription,
        ...c.fixSteps,
      ].join(" ");
      expect(copy, c.id).not.toMatch(/[\u2013\u2014\u00b7]/);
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

  it.each(
    cases
      .filter((c) => c.expect.kind === "true-positive")
      .map((c) => [c.id, c] as const),
  )("%s: the evidence names what was seen", (_id, c) => {
    const { fired } = runCase(c);
    for (const id of c.expect.mustFire.filter((i) => ids.includes(i))) {
      const mine = fired.filter((f) => f.checkId === id);
      expect(mine.length, id).toBeGreaterThan(0);
      for (const f of mine) {
        expect(f.evidence, id).toMatch(NAMES[id]!);
        expect(f.evidence, id).not.toMatch(/[\u2013\u2014\u00b7]/);
      }
    }
  });

  it("never prints a Nuxt secret whole", () => {
    const c = cases.find((x) => x.id === "js-runtime/nuxt-state-secret-key")!;
    for (const f of runCase(c).fired.filter((x) =>
      x.checkId.startsWith("js-runtime-"),
    ))
      expect(`${f.evidence} ${f.excerpt ?? ""}`).not.toContain(
        "q7Zr2mK9xVw4TbN8pLs3Yd6H",
      );
  });

  it("keeps every pattern linear on adversarial input", () => {
    for (const p of Object.values(PATTERNS)) assertLinear(p);
  });
});
