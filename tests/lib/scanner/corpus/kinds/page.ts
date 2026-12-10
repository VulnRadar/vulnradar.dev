import { runSyncChecks } from "@/lib/scanner/engine";
import { extractCheckId } from "@/lib/scanner/check-id";
import { describeResponse } from "@/lib/scanner/response-scope";
import { allChecks, getCheckDef } from "@/lib/scanner/registry";
import { pageChecks } from "@/lib/scanner/checks/page-checks";
// Types only: the harness imports every kind, so a value import would be a cycle.
import type { CorpusCase, CorpusKind, Firing } from "../_harness";

/**
 * The page a scan fetched, through the same call execute-scan makes: every
 * registry detector and every PageCheck, scoped by what the response was
 * (a challenge or a block page runs nothing), then deduplicated. A check that
 * deduplication folded into another finding still fired, so it is reported
 * under its own id with the survivor's evidence.
 */
export const kind: CorpusKind = {
  name: "page",
  checkIds: new Set([
    ...allChecks.flatMap((c) => (c.checkId ? [c.checkId] : [])),
    ...pageChecks.map((c) => c.id),
  ]),
  applies: () => true,
  run(c: CorpusCase, body: string = c.body) {
    const result = runSyncChecks(
      c.response.url,
      c.headers,
      body,
      null,
      undefined,
      undefined,
      describeResponse(c.response.status, c.headers, body),
    );
    const fired: Firing[] = [];
    for (const f of result.findings) {
      const checkId = extractCheckId(f.id);
      const excerpt = f.evidenceExcerpts?.[0]?.value;
      fired.push({
        checkId,
        severity: f.severity,
        evidence: f.evidence,
        ...(excerpt ? { excerpt } : {}),
      });
      for (const other of f.alsoReportedBy ?? []) {
        fired.push({
          checkId: other,
          severity: String(
            getCheckDef(other)?.severity ?? "info",
          ).toLowerCase(),
          evidence: f.evidence,
          foldedInto: checkId,
        });
      }
    }
    return { fired, errored: result.erroredChecks };
  },
};
