/**
 * Target classification (lib/scanner/target-type.ts) over the stored cases in
 * tests/fixtures/scanner-corpus/target-types: every true case comes out as its
 * folder's type and every look-alike as the type it really is, each rule
 * stays inside its evidence class's range, and every pattern runs in linear
 * time on a hostile page.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  BODY_WINDOW,
  STATIC_HOST_SUFFIXES,
  TARGET_TYPES,
  TARGET_TYPE_LABELS,
  TARGET_TYPE_PATTERNS,
  classifyTarget,
} from "@/lib/scanner/target-type";
import { CLASS_RANGE, inClassRange } from "@/lib/scanner/evidence-class";
import { confidenceLabel } from "@/lib/scanner/confidence";
import { platformOf } from "@/lib/scanner/platform-hosts";
import { VALUE_SET_CHECKS } from "@/lib/database/schema/04-constraints.mjs";
import { assertLinear, SUBJECT_CHARS } from "./inventory/_assert-linear";
import { classifyCase, loadTargetTypeCases } from "./corpus/kinds/target-type";

const cases = loadTargetTypeCases();
const ROOT = path.resolve(__dirname, "../../..");

describe("the target-type corpus", () => {
  it("has a true case and a look-alike for every type", () => {
    const missing: string[] = [];
    for (const type of TARGET_TYPES) {
      const own = cases.filter((c) => c.folder === type);
      if (!own.some((c) => c.expect.kind === "true-case"))
        missing.push(`${type}: no true case`);
      if (!own.some((c) => c.expect.kind === "look-alike"))
        missing.push(`${type}: no look-alike`);
    }
    expect(missing).toEqual([]);
  });

  it("files a true case under its own type and a look-alike under another", () => {
    const wrong = cases
      .filter((c) =>
        c.expect.kind === "true-case"
          ? c.expect.type !== c.folder
          : c.expect.type === c.folder,
      )
      .map((c) => c.id);
    expect(wrong).toEqual([]);
  });

  for (const c of cases) {
    it(`${c.id} is ${c.expect.type}`, () => {
      const result = classifyCase(c);
      expect(result.type, JSON.stringify(result.evidence)).toBe(c.expect.type);
      expect(inClassRange(result.evidenceClass, result.confidence)).toBe(true);
      expect(result.evidence.length).toBeGreaterThan(0);
      expect(result.evidence.length).toBeLessThanOrEqual(6);
      for (const e of result.evidence) {
        expect(e.detail.length).toBeLessThanOrEqual(160);
        expect(e.detail).not.toMatch(/[–—·]/);
      }
    });
  }
});

describe("confidence", () => {
  it("reads a JSON API as high, so its profile applies", () => {
    const c = cases.find((x) => x.id === "rest-api/json-object")!;
    expect(confidenceLabel(classifyCase(c).confidence)).toBe("high");
  });

  it("reads JSON labelled as text only as a medium suggestion", () => {
    const c = cases.find((x) => x.id === "unknown/json-labelled-text-plain")!;
    const result = classifyCase(c);
    expect(result.evidenceClass).toBe("inferred");
    expect(confidenceLabel(result.confidence)).toBe("medium");
  });

  it("keeps the inferred page shapes below high", () => {
    for (const id of ["spa/empty-root-shell", "static-site/github-pages"]) {
      const result = classifyCase(cases.find((x) => x.id === id)!);
      expect(result.evidenceClass, id).toBe("inferred");
      expect(result.confidence).toBeLessThanOrEqual(CLASS_RANGE.inferred[1]);
      expect(result.runnerUp?.type).toBe("website");
    }
  });

  it("notes the API docs on a Swagger UI page without calling it an API", () => {
    const result = classifyCase(
      cases.find((x) => x.id === "openapi-api/swagger-ui-page")!,
    );
    expect(result.evidence.map((e) => e.signal)).toContain("API docs");
  });

  it("names the runner-up a GraphQL answer also matches", () => {
    const result = classifyCase(
      cases.find((x) => x.id === "graphql/errors-envelope")!,
    );
    expect(result.runnerUp?.type).toBe("rest-api");
  });
});

describe("what the classifier reads", () => {
  it("reads only the first 64 KB of the body", () => {
    const json = `{"items":[${'"x",'.repeat(BODY_WINDOW / 4)}"x"]}`;
    expect(json.length).toBeGreaterThan(BODY_WINDOW);
    const result = classifyTarget({
      url: "https://api.example.test/items",
      response: {
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        body: json,
      },
    });
    expect(result.type).toBe("rest-api");
    expect(result.evidenceClass).toBe("inferred");
  });

  it("knows an OpenAPI document longer than the window", () => {
    const paths = Object.fromEntries(
      Array.from({ length: 3000 }, (_, i) => [`/resource-${i}`, { get: {} }]),
    );
    const at = (doc: Record<string, unknown>) => {
      const body = JSON.stringify(doc);
      expect(body.length).toBeGreaterThan(BODY_WINDOW);
      return classifyTarget({
        url: "https://api.example.test/openapi.json",
        response: {
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          body,
        },
      });
    };
    const result = at({ openapi: "3.1.0", info: {}, paths });
    expect(result.type).toBe("openapi-api");
    expect(confidenceLabel(result.confidence)).toBe("high");
    expect(at({ paths }).type).toBe("rest-api");
  });

  it("says nothing about a host the scanner was refused by", () => {
    const result = classifyTarget({
      url: "https://www.example.test/",
      response: {
        status: 403,
        headers: new Headers({ "content-type": "text/html" }),
        body: "<html><body>403 Forbidden</body></html>",
      },
    });
    expect(result.type).toBe("unknown");
  });

  it("does not call a host mail-only before its records are known", () => {
    const result = classifyTarget({
      url: "https://mail-domain.test/",
      pageUnreachable: { code: "unreachable" },
    });
    expect(result.type).toBe("unknown");
  });
});

describe("the tables", () => {
  it("labels every type", () => {
    for (const type of TARGET_TYPES)
      expect(TARGET_TYPE_LABELS[type]).toBeTruthy();
    expect(TARGET_TYPES).toHaveLength(11);
  });

  it("holds the static host suffixes to platform-hosts.ts", () => {
    for (const { suffix } of STATIC_HOST_SUFFIXES) {
      expect(platformOf(`site.${suffix}`), suffix).not.toBeNull();
    }
  });

  it("restates TARGET_TYPES in the boot step, the value-set check and the migration", () => {
    const list = TARGET_TYPES.map((t) => `'${t}'`).join(", ");
    const inList = `target_type IN (${list})`;
    const check = VALUE_SET_CHECKS.find(
      (c: { name: string }) => c.name === "scan_history_target_type_check",
    );
    expect(check?.expr).toBe(inList);
    for (const file of [
      "lib/database/schema/02-features.mjs",
      "scripts/migrate/versions/2.0.0-to-3.0.0.mjs",
    ]) {
      expect(readFileSync(path.join(ROOT, file), "utf8"), file).toContain(
        inList,
      );
    }
  });
});

describe("linear time", () => {
  for (const [name, regex] of Object.entries(TARGET_TYPE_PATTERNS)) {
    it(`${name} is linear`, () => {
      expect(() => assertLinear(regex)).not.toThrow();
    });
  }

  it("classifies a hostile page grown to the body window quickly", () => {
    const units = [
      '<div id="root" ',
      "<script ",
      "<form ",
      "<noscript>",
      '{"errors":[',
    ];
    for (const unit of units) {
      const body = unit.repeat(Math.ceil(SUBJECT_CHARS / unit.length));
      for (const ct of ["text/html", "application/json"]) {
        const started = performance.now();
        classifyTarget({
          url: "https://www.example.test/graphql",
          response: {
            status: 200,
            headers: new Headers({ "content-type": ct }),
            body,
          },
        });
        expect(performance.now() - started, `${unit} as ${ct}`).toBeLessThan(
          500,
        );
      }
    }
  });
});
