import {
  exposedFileCheckIds,
  runExposedFileTable,
} from "@/lib/scanner/exposed-files";
import informationChecks from "@/lib/scanner/checks-data/information-disclosure.json";
import { runPathProbes } from "@/lib/scanner/probe-runner";
import { readSoft404Baseline } from "@/lib/scanner/soft-404";
import { packPathProbes } from "@/lib/scanner/packs";
// Types only: the harness imports every kind, so a value import would be a cycle.
import type { CorpusCase, CorpusKind, KindResult } from "../_harness";
import {
  casesWith,
  firingsOf,
  recordFirings,
  storedFetch,
  storedProbeFetch,
} from "../_probe-fixtures";

/** The guides that document a check of the table, as in the tls-certificate kind. */
const documents = new Map<string, string>();
for (const check of informationChecks as { id: string; emittedAs?: string[] }[])
  for (const id of check.emittedAs ?? []) documents.set(id, check.id);

/**
 * Path probes over a case's probes.json: today's exposed-file table and every
 * pack's path probes, each judged against the soft-404 baseline the stored
 * answers give, exactly as a crawl's host half runs them: the deep tier, with
 * no request budget, because the corpus judges what each check concludes and
 * a real crawl leaves the least severe out when the packs plan more than 150.
 */
async function runCaseProbes(
  c: ReturnType<typeof casesWith>[number],
): Promise<KindResult> {
  const fetch = storedFetch(c);
  const baseline = await readSoft404Baseline(c.response.url, fetch);
  const origin = new URL(c.response.url).origin;
  const table = await runExposedFileTable(origin, { fetch, baseline });
  const packs = await runPathProbes({
    scannedUrl: c.response.url,
    tier: "deep",
    baseline,
    fetch: storedProbeFetch(c),
    budget: Infinity,
  });
  return {
    fired: recordFirings(
      c.id,
      firingsOf([...table, ...packs.findings]).map((f) => ({
        ...f,
        checkId: documents.get(f.checkId) ?? f.checkId,
      })),
    ),
    errored: [],
  };
}

const results = new Map<string, KindResult>();
for (const c of casesWith("probes.json")) {
  results.set(c.id, await runCaseProbes(c));
}

export const kind: CorpusKind = {
  name: "path-probe",
  checkIds: new Set([
    ...exposedFileCheckIds().map((id) => documents.get(id) ?? id),
    ...packPathProbes.map((c) => c.id),
  ]),
  applies: (c: CorpusCase) => results.has(c.id),
  run: (c: CorpusCase) => results.get(c.id) ?? { fired: [], errored: [] },
};
