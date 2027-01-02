import { describe, expect, it } from "vitest";
import path from "node:path";
import {
  PATTERNS,
  bech32Valid,
  crc32,
  githubChecksumValid,
  pack,
} from "@/lib/scanner/packs/client-secrets";
import { runSyncChecks } from "@/lib/scanner/engine";
import { extractCheckId } from "@/lib/scanner/check-id";
import { describeResponse } from "@/lib/scanner/response-scope";
import { assertLinear } from "../inventory/_assert-linear";
import { judgeCase, loadCorpus, runCase } from "../corpus/_harness";
import { tagElements } from "@/lib/scanner/checks/_tag-scan";

const DIR = path.resolve(
  __dirname,
  "../../../fixtures/scanner-corpus/client-secrets",
);
const cases = loadCorpus(path.dirname(DIR)).filter((c) =>
  c.id.startsWith("client-secrets/"),
);
const ids = pack.pageChecks.map((c) => c.id);

describe("client-secrets pack", () => {
  it("holds 28 page checks and nothing of the other kinds", () => {
    expect(ids).toHaveLength(28);
    expect(new Set(ids).size).toBe(28);
    expect(pack.tlsChecks).toHaveLength(0);
    expect(pack.dnsChecks).toHaveLength(0);
    expect(pack.pathProbes).toHaveLength(0);
    expect(pack.referenced).toHaveLength(0);
  });

  it("gives every check its class, a reason, a CWE, references and a fix", () => {
    for (const c of pack.pageChecks) {
      expect(c.category, c.id).toBe("secrets-extended");
      expect(c.evidenceClass, c.id).toBeDefined();
      expect(c.evidenceNote?.length, c.id).toBeLessThanOrEqual(160);
      expect(c.cwe, c.id).toBe("CWE-798");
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

  // Every run of token characters in a fixture body that is long enough to
  // be a secret, so the test needs no list of the tokens themselves.
  const secretRuns = (body: string) =>
    [...body.matchAll(/[A-Za-z0-9_.+/=:-]{20,}/g)].map((m) => m[0]);

  it.each(
    cases
      .filter((c) => c.expect.kind === "true-positive")
      .map((c) => [c.id, c] as const),
  )(
    "%s: the finding names the provider and never holds the token",
    (_id, c) => {
      const result = runSyncChecks(
        c.response.url,
        c.headers,
        c.body,
        null,
        undefined,
        undefined,
        describeResponse(c.response.status, c.headers, c.body),
      );
      const mine = result.findings.filter((f) =>
        ids.includes(extractCheckId(f.id)),
      );
      expect(mine.length).toBeGreaterThan(0);
      const place = !c.body.trimStart().startsWith("<")
        ? "the response body"
        : tagElements(c.body, "script").length > 0
          ? "an inline script"
          : "the page markup";
      for (const f of mine) {
        expect(f.evidence).toMatch(
          /^An? [A-Za-z][\w ]+ .* in (an inline script|the page markup|the response body): (?:\S{4}\*{4}\S{4}|[A-Z_]+[^*]* The values are not repeated here\.$)/,
        );
        expect(f.evidence).toContain(` in ${place}: `);
        const serialized = JSON.stringify(f);
        for (const run of secretRuns(c.body)) {
          // A run made of the provider's own fixed words is not a secret.
          if (!/\d/.test(run) || !/[A-Za-z]/.test(run)) continue;
          if (/^(https?:|[a-z.-]+\.(com|io|test))/.test(run)) continue;
          if (run.length < 24) continue;
          expect(
            serialized.includes(run),
            `${f.id} holds ${run.slice(0, 6)}`,
          ).toBe(false);
        }
      }
    },
  );

  it("keeps every pattern linear on adversarial input", () => {
    for (const p of PATTERNS) assertLinear(p);
  });
});

describe("the structure the checks verify", () => {
  it("computes CRC-32 as IEEE 802.3 does", () => {
    expect(crc32("123456789")).toBe(0xcbf43926);
    expect(crc32("")).toBe(0);
  });

  it("refuses a GitHub token whose last six characters are not its checksum", () => {
    const random = "a".repeat(30);
    expect(githubChecksumValid(`ghp_${random}000000`)).toBe(false);
    expect(githubChecksumValid("ghp_short")).toBe(false);
  });

  it("checks Bech32 against BIP 173's own vectors", () => {
    for (const valid of [
      "A12UEL5L",
      "a12uel5l",
      "abcdef1qpzry9x8gf2tvdw0s3jn54khce6mua7lmqqqxw",
      "split1checkupstagehandshakeupstreamerranterredcaperred2y9e3w",
      "?1ezyfcl",
    ])
      expect(bech32Valid(valid), valid).toBe(true);
    for (const invalid of [
      "a12uel5m",
      "pzry9x0s0muk",
      "1pzry9x0s0muk",
      "abc1rzg",
    ])
      expect(bech32Valid(invalid), invalid).toBe(false);
  });
});
