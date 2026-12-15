import { buildPageContext } from "@/lib/scanner/page-context";
import { packReferenced } from "@/lib/scanner/packs";
import { runReferencedChecks } from "@/lib/scanner/probe-runner";
// Types only: the harness imports every kind, so a value import would be a cycle.
import type { CorpusCase, CorpusKind, KindResult } from "../_harness";
import {
  casesWith,
  firingsOf,
  recordFirings,
  storedProbeFetch,
} from "../_probe-fixtures";

/**
 * Every pack's referenced-resource checks over a case's page, with the
 * storage URLs it references answered from its probes.json (keyed by full
 * URL there).
 */
const results = new Map<string, KindResult>();
for (const c of casesWith("probes.json")) {
  const { findings } = await runReferencedChecks({
    page: buildPageContext(c.response.url, c.headers, c.body),
    fetch: storedProbeFetch(c),
  });
  results.set(c.id, {
    fired: recordFirings(c.id, firingsOf(findings)),
    errored: [],
  });
}

export const kind: CorpusKind = {
  name: "referenced-resource",
  checkIds: new Set(packReferenced.map((c) => c.id)),
  applies: (c: CorpusCase) => results.has(c.id),
  run: (c: CorpusCase) => results.get(c.id) ?? { fired: [], errored: [] },
};
