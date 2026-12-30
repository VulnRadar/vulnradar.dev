import { certificateFindings } from "@/lib/scanner/async/tls";
import { extractCheckId } from "@/lib/scanner/check-id";
import tlsChecks from "@/lib/scanner/checks-data/tls.json";
// Types only: the harness imports every kind, so a value import would be a cycle.
import type { CorpusCase, CorpusKind, Firing } from "../_harness";
import { handshakeOf } from "./tls-pack";

/**
 * The certificate check over the case's handshake. Its findings carry the
 * async layer's ids, so each is read back to the check that documents it
 * (tls.json's emittedAs).
 */
const documents = new Map<string, string[]>();
for (const check of tlsChecks as { id: string; emittedAs?: string[] }[])
  for (const id of check.emittedAs ?? [])
    documents.set(id, [...(documents.get(id) ?? []), check.id]);

export const kind: CorpusKind = {
  name: "tls-certificate",
  checkIds: new Set([...documents.values()].flat()),
  applies: (c: CorpusCase) => c.tls !== undefined,
  run(c: CorpusCase) {
    const { url } = c.response;
    const fired: Firing[] = certificateFindings(
      handshakeOf(c.tls as Parameters<typeof handshakeOf>[0]),
      new URL(url).hostname,
      url,
      "tls",
    ).flatMap((f) =>
      (documents.get(extractCheckId(f.id)) ?? []).map((checkId) => ({
        checkId,
        severity: f.severity,
        evidence: f.evidence,
      })),
    );
    return { fired, errored: [] };
  },
};
