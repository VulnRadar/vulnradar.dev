/**
 * The API quality report over stored cases in
 * tests/fixtures/scanner-corpus/api-quality/, with no network. Each case is
 * the corpus format (response.json, probes.json and the answer files it
 * names) plus api-quality.json: the target type, the scan's `scanners`, the
 * check ids its findings carry (or "checks": run the real page checks and the
 * scan's dedupe over the scanned answer, as a scan does), the recorded answers
 * to the active requests by method, and the grade and item statuses it must
 * produce. It has no expect.json, so the check corpus does not run it.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  buildApiQuality,
  collectApiEvidence,
  finishApiQuality,
} from "@/lib/scanner/api-quality";
import { dedupeScanFindings, runSyncChecks } from "@/lib/scanner/engine";
import { readApiQuality } from "@/components/scanner/api-quality";
import type { ApiQualityItemId } from "@/lib/scanner/api-quality/grade";
import type { RawSend } from "@/lib/scanner/active-probes/api-methods";
import type { TargetType } from "@/lib/scanner/types";
import {
  storedProbeFetch,
  withFakes,
  type StoredCase,
} from "../corpus/_probe-fixtures";
import type { CorpusResponse } from "../corpus/_harness";

// The active items run only inside a server proof, which has its own suite
// (tests/lib/domains/proven-target-pin.test.ts). This file is about the
// report the recorded answers make, so the proof is taken as given.
vi.mock("@/lib/domains/target-proof", () => ({
  onProvenTarget: (_proof: unknown, _url: string, fn: () => unknown) => fn(),
  hasProofFor: () => true,
}));

const ROOT = path.resolve(
  __dirname,
  "../../../fixtures/scanner-corpus/api-quality",
);

interface ApiQualityCase {
  note: string;
  targetType: TargetType;
  scanners: string[] | null;
  findings: string[] | "checks";
  active?: Partial<Record<"OPTIONS" | "TRACE" | "POST", string>>;
  expect: {
    grade?: string | null;
    items: Partial<Record<ApiQualityItemId, string>>;
  };
}

const jsonFiles = import.meta.glob<unknown>(
  "../../../fixtures/scanner-corpus/api-quality/*/*.json",
  { eager: true, import: "default" },
);

const readJson = <T>(name: string, file: string): T => {
  const at = `../../../fixtures/scanner-corpus/api-quality/${name}/${file}`;
  if (!(at in jsonFiles)) throw new Error(`no stored file ${name}/${file}`);
  return jsonFiles[at] as T;
};

function headersOf(raw: CorpusResponse["headers"]): Headers {
  const h = new Headers();
  for (const [name, value] of Object.entries(raw))
    for (const v of Array.isArray(value) ? value : [value]) h.append(name, v);
  return h;
}

function load(name: string) {
  const dir = path.join(ROOT, name);
  const response = readJson<CorpusResponse>(name, "response.json");
  const body = withFakes(
    response.bodyFile
      ? readFileSync(path.join(dir, response.bodyFile), "utf8")
      : (response.body ?? ""),
    response,
    name,
  );
  const stored: StoredCase = {
    id: `api-quality/${name}`,
    dir,
    response,
    headers: headersOf(response.headers),
    body,
  };
  const spec = readJson<ApiQualityCase>(name, "api-quality.json");
  const send: RawSend = async (request) => {
    const file = spec.active?.[request.method];
    if (!file) throw new Error(`no recorded ${request.method} answer`);
    const answer = readJson<CorpusResponse>(name, file);
    return {
      status: answer.status,
      headers: headersOf(answer.headers),
      body: answer.body ?? "",
    };
  };
  return { stored, spec, send };
}

const cases = readdirSync(ROOT).filter((n) =>
  existsSync(path.join(ROOT, n, "api-quality.json")),
);

describe("the API quality corpus", () => {
  it("has the plan's five cases and the real-checks one", () => {
    expect(cases.sort()).toEqual([
      "gateway-rate-limit-on-429-only",
      "graphql-persisted-queries-only",
      "public-read-only-api",
      "python-traceback-in-detail",
      "weak-open-api",
      "well-built-bearer-api",
    ]);
  });

  it.each(cases)("%s", async (name) => {
    const { stored, spec, send } = load(name);
    const evidence = await collectApiEvidence({
      url: stored.response.url,
      targetType: spec.targetType,
      main: {
        url: stored.response.url,
        status: stored.response.status,
        headers: stored.headers,
        body: stored.body,
      },
      scanners: spec.scanners,
      tier: "quick",
      deadlineAt: Date.now() + 10_000,
      fetch: storedProbeFetch(stored),
      send,
    });
    const report =
      spec.findings === "checks"
        ? (await finishApiQuality(
            Promise.resolve(evidence),
            dedupeScanFindings(
              runSyncChecks(stored.response.url, stored.headers, stored.body)
                .findings,
            ),
          ))!
        : buildApiQuality(evidence, new Set(spec.findings));
    const statuses = Object.fromEntries(
      report.items.map((i) => [i.id, i.status]),
    );
    for (const [id, status] of Object.entries(spec.expect.items))
      expect(
        statuses[id],
        `${id}: ${JSON.stringify(report.items.find((i) => i.id === id))}`,
      ).toBe(status);
    if (spec.expect.grade !== undefined)
      expect(report.grade, JSON.stringify(report.items, null, 1)).toBe(
        spec.expect.grade,
      );

    // The result page reads the stored report back: every item the engine
    // wrote must survive that reader with its status, reason and fix.
    const shown = readApiQuality(
      JSON.parse(JSON.stringify({ apiQuality: report })),
    );
    expect(shown?.items.map((i) => [i.id, i.state, i.reason])).toEqual(
      report.items.map((i) => [i.id, i.status, i.why ?? ""]),
    );
    expect(shown?.items.every((i) => i.fixSteps.length > 0)).toBe(true);
  });
});
