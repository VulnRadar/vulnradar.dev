import fs from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { getAdapter } from "@/lib/api/v4/adapters";
import {
  SCAN_KEPT_KEYS,
  SCAN_KEYS,
  isClassifiedScanKey,
} from "@/lib/api/v4/adapters/scan-keys";
import { V4_SCHEMAS } from "@/lib/api/v4/schemas";
import { scoreMeta, type FindingsScore } from "@/lib/scanner/score-findings";

import { v3Cases } from "./_schema";

const ROOT = path.resolve(__dirname, "../../../../..");

/**
 * The keys of every `resultMeta: { ... }` literal in a source file: the
 * object the executor stores in scan_history.result_meta, and so what the v3
 * routes spread into a scan. Spreads are followed (conditionals, the
 * redirect IIFE) but a property's own value is not, so `crawl: { pages }`
 * yields "crawl" and not "pages". `...scoreMeta(score)` is resolved by
 * calling it.
 */
function resultMetaKeys(file: string): Set<string> {
  const source = ts.createSourceFile(
    file,
    fs.readFileSync(path.join(ROOT, file), "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const keys = new Set<string>();
  let literals = 0;

  const collect = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      for (const prop of node.properties) {
        if (ts.isSpreadAssignment(prop)) collect(prop.expression);
        else if (prop.name && ts.isIdentifier(prop.name))
          keys.add(prop.name.text);
      }
      return;
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "scoreMeta"
    ) {
      for (const key of Object.keys(scoreMeta({} as FindingsScore))) {
        keys.add(key);
      }
      return;
    }
    ts.forEachChild(node, collect);
  };

  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "resultMeta" &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      literals++;
      collect(node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  // The walk finding nothing would make every assertion below vacuous.
  expect(literals, `${file} has a resultMeta literal`).toBeGreaterThan(0);
  return keys;
}

/** Keys written into result_meta by SQL rather than by an executor's literal. */
function sqlMetaKeys(file: string): Set<string> {
  const text = fs.readFileSync(path.join(ROOT, file), "utf8");
  const keys = new Set<string>();
  for (const m of text.matchAll(/jsonb_build_object\('(\w+)'/g)) keys.add(m[1]);
  for (const m of text.matchAll(/JSON\.stringify\(\{ (\w+) \}\)/g))
    keys.add(m[1]);
  return keys;
}

describe("the scan key table", () => {
  it("classifies every key the scan executors store in result_meta", () => {
    const written = new Set([
      ...resultMetaKeys("lib/scanner/execute-scan.ts"),
      ...resultMetaKeys("lib/scanner/execute-crawl-scan.ts"),
      ...sqlMetaKeys("lib/scanner/scan-jobs.ts"),
    ]);
    // Spot checks that the walk reaches spreads, conditionals and the IIFE.
    for (const key of [
      "dangerScore",
      "redirect",
      "crawl",
      "erroredChecks",
      "timedOutIn",
      "partialFindings",
    ]) {
      expect(written.has(key), key).toBe(true);
    }
    const unclassified = [...written].filter((k) => !isClassifiedScanKey(k));
    expect(unclassified).toEqual([]);
  });

  it("classifies every key of every v3 scan body in the fixtures", () => {
    const bodies: Record<string, unknown>[] = [];
    for (const c of Object.values(v3Cases("history-detail"))) {
      bodies.push(c.body as Record<string, unknown>);
    }
    for (const c of Object.values(v3Cases("scan-status"))) {
      const result = (c.body as { result?: Record<string, unknown> }).result;
      if (result) bodies.push(result);
    }
    for (const c of Object.values(v3Cases("authenticated"))) {
      const { persisted: _persisted, ...scan } = c.body as Record<
        string,
        unknown
      >;
      bodies.push(scan);
    }
    const unclassified = new Set(
      bodies
        .flatMap((b) => Object.keys(b))
        .filter((k) => !isClassifiedScanKey(k)),
    );
    expect([...unclassified]).toEqual([]);
  });

  it("is the Scan schema: kept keys plus id and the outcome, nothing else", () => {
    const schemaKeys = Object.keys(
      V4_SCHEMAS.Scan.properties as Record<string, unknown>,
    ).sort();
    expect(schemaKeys).toEqual(
      [...SCAN_KEPT_KEYS, "id", "outcome", "outcomeReason"].sort(),
    );
    expect(
      Object.keys(
        V4_SCHEMAS.AuthenticatedScan.properties as Record<string, unknown>,
      ).sort(),
    ).toEqual([...schemaKeys, "persisted"].sort());
  });

  it("never sends a dropped key", () => {
    const dropped = Object.entries(SCAN_KEYS)
      .filter(([, d]) => d.v4 !== "kept")
      .map(([key]) => key)
      .filter((key) => key !== "id");
    const outputs: Record<string, unknown>[] = [];
    for (const c of Object.values(v3Cases("history-detail"))) {
      outputs.push(
        getAdapter("history.get")(c.body, {
          op: "history.get",
          status: 200,
          requestId: "r",
        }).body as Record<string, unknown>,
      );
    }
    for (const c of Object.values(v3Cases("scan-status"))) {
      const out = getAdapter("scan.status")(c.body, {
        op: "scan.status",
        status: 200,
        requestId: "r",
      }).body as { result?: Record<string, unknown> };
      if (out.result) outputs.push(out.result);
    }
    for (const out of outputs) {
      for (const key of dropped) expect(out, key).not.toHaveProperty(key);
      expect(typeof out.id).toBe("string");
    }
  });

  it("gives a reason for every dropped key and a reader for every kept one", () => {
    for (const [key, decision] of Object.entries(SCAN_KEYS)) {
      const text = decision.v4 === "dropped" ? decision.why : decision.readBy;
      expect(text.trim().length, key).toBeGreaterThan(10);
    }
  });
});
