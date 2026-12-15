import { PACKS } from "@/lib/scanner/packs";
import { runDnsPacks } from "@/lib/scanner/probe-runner";
// Types only: the harness imports every kind, so a value import would be a cycle.
import type { CorpusCase, CorpusKind, KindResult } from "../_harness";
import {
  casesWith,
  firingsOf,
  recordFirings,
  storedDns,
} from "../_probe-fixtures";

/**
 * Every pack's DNS checks over a case's dns.json, through a resolver that
 * answers from it and nothing else, with the case's response as the main
 * response a takeover check reads.
 */
const results = new Map<string, KindResult>();
for (const c of casesWith("dns.json")) {
  const { records, lookup } = storedDns(c);
  const findings = await runDnsPacks({
    records,
    url: c.response.url,
    mainResponse: async () => ({
      status: c.response.status,
      headers: c.headers,
      body: c.body,
    }),
    lookup,
  });
  results.set(c.id, {
    fired: recordFirings(c.id, firingsOf(findings)),
    errored: [],
  });
}

export const kind: CorpusKind = {
  name: "dns-pack",
  checkIds: new Set(PACKS.flatMap((p) => p.dnsChecks.map((c) => c.id))),
  applies: (c: CorpusCase) => results.has(c.id),
  run: (c: CorpusCase) => results.get(c.id) ?? { fired: [], errored: [] },
};
