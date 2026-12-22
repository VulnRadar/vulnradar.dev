import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  PACKS,
  assertValidPackChecks,
  packBaseConfidence,
  packChecks,
  packFinding,
} from "@/lib/scanner/packs";
import { CLASS_BASE } from "@/lib/scanner/evidence-class";
import { METHOD_CONFIDENCE } from "@/lib/scanner/check-types";
import { samplePack } from "./_sample-pack";
import { checksInSource } from "../../../../scripts/knowledge/pack-checks.mjs";

/** The real pack files, as they are on disk. */

const PACKS_DIR = path.resolve(__dirname, "../../../../lib/scanner/packs");
// A file starting with "_" holds helpers the packs share, not a pack.
const packFiles = readdirSync(PACKS_DIR)
  .filter(
    (f) =>
      f.endsWith(".ts") &&
      !f.startsWith("_") &&
      f !== "index.ts" &&
      f !== "types.ts",
  )
  .sort();

const [samplePage] = samplePack.pageChecks;
const [sampleTls] = samplePack.tlsChecks;

describe("the check packs", () => {
  it("writes none of the shared probe helpers again", () => {
    const local =
      /^(?:function|const)\s+(mediaType|isRecord|pathOf|plural|noun)\b/m;
    for (const file of packFiles) {
      const source = readFileSync(path.join(PACKS_DIR, file), "utf8");
      expect(source.match(local)?.[1], file).toBeUndefined();
    }
  });

  it("imports every pack file in lib/scanner/packs", () => {
    const index = readFileSync(path.join(PACKS_DIR, "index.ts"), "utf8");
    const imported = [
      ...index.matchAll(/^import \{ pack as \w+ \} from "\.\/([a-z-]+)";$/gm),
    ].map((m) => `${m[1]}.ts`);
    expect(imported.sort()).toEqual(packFiles);
    expect(PACKS).toHaveLength(packFiles.length);
    expect(packFiles).toHaveLength(20);
  });

  it("loads each pack with all five lists", () => {
    for (const pack of PACKS) {
      for (const list of [
        pack.pageChecks,
        pack.tlsChecks,
        pack.dnsChecks,
        pack.pathProbes,
        pack.referenced,
      ])
        expect(Array.isArray(list)).toBe(true);
    }
  });

  it("declares every check id where the check count can read it", async () => {
    for (const file of packFiles) {
      const source = readFileSync(path.join(PACKS_DIR, file), "utf8");
      const { pack } = (await import(path.join(PACKS_DIR, file))) as {
        pack: (typeof PACKS)[number];
      };
      const declared = [
        ...pack.pageChecks,
        ...pack.tlsChecks,
        ...pack.dnsChecks,
        ...pack.pathProbes,
        ...pack.referenced,
        ...(pack.versionChecks ?? []),
      ].map((c) => c.id);
      const counted = checksInSource(file, source).map(
        ({ id }: { id: string }) => id,
      );
      expect(counted.sort(), file).toEqual(declared.sort());
    }
  });

  it("counts an id written in a check's object and not one inside a string", () => {
    const source = `export const pack = { tlsChecks: [
      { ...meta(), id: "real", codeExamples: [{ code: '{ id: "quoted" }' }] },
    ] };`;
    expect(
      checksInSource("x.ts", source).map(({ id }: { id: string }) => id),
    ).toEqual(["real"]);
  });

  it("keeps active-probes for the opt-in probes and names a CWE and an OWASP category", () => {
    for (const { check } of packChecks) {
      expect(check.category as string, check.id).not.toBe("active-probes");
      expect(check.cwe, check.id).toMatch(/^CWE-\d+$/);
      expect(check.owasp, check.id).toMatch(/^A\d{2}:2021$/);
    }
  });
});

describe("assertValidPackChecks", () => {
  it("refuses an id two pack checks share", () => {
    expect(() =>
      assertValidPackChecks([
        { check: samplePage, method: "body-pattern" },
        { check: { ...sampleTls, id: samplePage.id }, method: "tls-handshake" },
      ]),
    ).toThrow(`Duplicate check pack id: ${samplePage.id}`);
  });

  it("refuses a confidence outside the check's evidence class", () => {
    expect(() =>
      assertValidPackChecks([
        {
          check: { ...sampleTls, evidenceClass: "observed", confidence: 60 },
          method: "tls-handshake",
        },
      ]),
    ).toThrow(/confidence 60 is outside observed \(88 to 98\)/);
  });

  it("accepts the sample pack", () => {
    expect(() =>
      assertValidPackChecks([
        { check: samplePage, method: "body-pattern" },
        { check: sampleTls, method: "tls-handshake" },
      ]),
    ).not.toThrow();
  });
});

describe("packBaseConfidence", () => {
  it("takes the class's base when the method belongs to another class", () => {
    // body-pattern is inferred by default; the check declared proof.
    expect(packBaseConfidence(samplePage, "body-pattern")).toBe(
      CLASS_BASE.proof,
    );
  });

  it("takes the method's own number when the classes agree", () => {
    expect(packBaseConfidence(sampleTls, "tls-handshake")).toBe(
      METHOD_CONFIDENCE["tls-handshake"],
    );
  });

  it("keeps a declared number inside the class", () => {
    expect(
      packBaseConfidence({ ...sampleTls, confidence: 90 }, "tls-handshake"),
    ).toBe(90);
  });
});

describe("packFinding", () => {
  it("carries the check's metadata, CWE and OWASP, and the method", () => {
    const f = packFinding(
      sampleTls,
      "tls-handshake",
      { evidence: "seen" },
      "https://example.test/",
      false,
    );
    expect(f.id.split("--")[0]).toBe(sampleTls.id);
    expect(f).toMatchObject({
      title: sampleTls.title,
      category: "tls",
      severity: "medium",
      evidence: "seen",
      cwe: "CWE-200",
      owasp: "A05:2021",
      detectionMethod: "tls-handshake",
      confidence: METHOD_CONFIDENCE["tls-handshake"],
    });
  });

  it("pulls a hit's confidence back inside the check's class", () => {
    const f = packFinding(
      sampleTls,
      "tls-handshake",
      { evidence: "seen", confidence: 40 },
      "https://example.test/",
      false,
    );
    expect(f.confidence).toBe(88);
  });

  it("folds each hit of an array result into its id", () => {
    const id = (evidence: string) =>
      packFinding(
        sampleTls,
        "tls-handshake",
        { evidence },
        "https://example.test/",
        true,
      ).id;
    expect(id("a")).not.toBe(id("b"));
  });
});
