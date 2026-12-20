import { describe, expect, it } from "vitest";
import { listProducts } from "@/lib/check-research/products";
import { cveMapEntryFor } from "@/lib/scanner/inventory/cve-map";
import { FINGERPRINTS } from "@/lib/scanner/inventory/fingerprints";
import type { Fingerprint } from "@/lib/scanner/inventory/types";
import { LIBRARY_FINGERPRINTS } from "@/lib/scanner/library-fingerprints";

const { researchable, noIdentifier, keyConflicts } = listProducts();
const byKey = new Map(researchable.map((p) => [p.key, p]));

describe("listProducts", () => {
  it("lists a versioned fingerprint with its cve-map identifier and where the version is read", () => {
    expect(byKey.get("nginx")).toEqual({
      key: "nginx",
      name: "nginx",
      kind: "inventory",
      versionFrom: ["Server header"],
      nvd: { vendor: "f5", product: "nginx" },
    });
    expect(byKey.get("werkzeug")?.osv).toEqual({
      ecosystem: "PyPI",
      package: "werkzeug",
    });
    expect(byKey.get("wordpress")?.versionFrom).toContain("meta generator");
  });

  it("lists every client-side library by its npm package", () => {
    const held = new Set(keyConflicts.map((p) => p.key));
    for (const lib of LIBRARY_FINGERPRINTS.filter(
      (l) => !held.has(l.npmPackage),
    )) {
      expect(byKey.get(lib.npmPackage)).toMatchObject({
        kind: "library",
        versionFrom: ["script URL"],
        osv: { ecosystem: "npm", package: lib.npmPackage },
      });
    }
  });

  it("holds out AngularJS, whose npm package is the Angular inventory key", () => {
    expect(keyConflicts).toEqual([
      {
        key: "angular",
        name: "AngularJS",
        versionFrom: ["script URL"],
        note: "same product key as Angular",
      },
    ]);
    expect(byKey.get("angular")).toMatchObject({
      kind: "inventory",
      osv: { ecosystem: "npm", package: "@angular/core" },
    });
  });

  it("only lists inventory products that have an identifier", () => {
    for (const product of researchable.filter((p) => p.kind === "inventory")) {
      expect(cveMapEntryFor(product.key), product.key).toBeDefined();
      expect(product.nvd ?? product.osv).toBeDefined();
    }
    expect(new Set(researchable.map((p) => p.key)).size).toBe(
      researchable.length,
    );
  });

  it("lists a versioned product with no identifier as such", () => {
    expect(noIdentifier).toContainEqual({
      key: "microsoft iis",
      name: "Microsoft IIS",
      versionFrom: ["Server header"],
      note: "no advisory identifier",
    });
    for (const product of noIdentifier) {
      expect(cveMapEntryFor(product.key)).toBeUndefined();
    }
  });

  it("leaves out a product whose version is never read", () => {
    // A versionless inventory product (React) can share its key with a library.
    const npm = new Set(LIBRARY_FINGERPRINTS.map((l) => l.npmPackage));
    const versionless = FINGERPRINTS.filter(
      (fp) =>
        !fp.rules.some((r) => "version" in r && r.version) &&
        !npm.has(fp.name.toLowerCase()),
    );
    expect(versionless.length).toBeGreaterThan(0);
    const listed = new Set([
      ...researchable.map((p) => p.key),
      ...noIdentifier.map((p) => p.key),
    ]);
    for (const fp of versionless) {
      expect(listed.has(fp.name.toLowerCase()), fp.name).toBe(false);
    }
  });

  it("reads only the tables it is given", () => {
    const table: Fingerprint[] = [
      {
        name: "nginx",
        category: "server",
        rules: [
          {
            in: "header",
            name: "server",
            match: /nginx\/(\S+)/,
            version: { group: 1 },
            weight: 99,
            provenance: "fixture",
          },
        ],
      },
      {
        name: "Made Up Server",
        category: "server",
        rules: [
          {
            in: "html",
            match: /made-up (\S+)/,
            version: { group: 1 },
            weight: 50,
            provenance: "fixture",
          },
        ],
      },
    ];
    expect(listProducts(table, [])).toEqual({
      researchable: [
        {
          key: "nginx",
          name: "nginx",
          kind: "inventory",
          versionFrom: ["Server header"],
          nvd: { vendor: "f5", product: "nginx" },
        },
      ],
      noIdentifier: [
        {
          key: "made up server",
          name: "Made Up Server",
          versionFrom: ["page markup"],
          note: "no advisory identifier",
        },
      ],
      keyConflicts: [],
    });
  });
});
