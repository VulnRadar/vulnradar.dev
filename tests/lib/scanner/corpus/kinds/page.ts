import {
  PASSWORD_PROMPT_CHECKS,
  refusedPageChecks,
  runSyncChecks,
} from "@/lib/scanner/engine";
import { extractCheckId } from "@/lib/scanner/check-id";
import {
  describeResponse,
  runsNoPageChecks,
  scopeApplies,
  scopeOf,
  type ResponseInfo,
} from "@/lib/scanner/response-scope";
import { allChecks, getCheckDef } from "@/lib/scanner/registry";
import { pageChecks } from "@/lib/scanner/checks/page-checks";
// Types only: the harness imports every kind, so a value import would be a cycle.
import type { CorpusCase, CorpusKind, Firing } from "../_harness";

const infoByCase = new WeakMap<CorpusCase, ResponseInfo>();
function responseInfo(c: CorpusCase): ResponseInfo {
  let info = infoByCase.get(c);
  if (!info) {
    info = describeResponse(c.response.status, c.headers, c.body);
    infoByCase.set(c, info);
  }
  return info;
}

/**
 * The page a scan fetched, through the same call execute-scan makes: every
 * registry detector and every PageCheck, scoped by what the response was
 * (a challenge or a block page runs nothing, bar what a 401 shows), then deduplicated. A check that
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
  // The engine's own scoping: a check it skips on this response proves nothing here.
  runsCheck(c: CorpusCase, checkId: string) {
    const info = responseInfo(c);
    if (runsNoPageChecks(info)) {
      return info.status === 401 && PASSWORD_PROMPT_CHECKS.has(checkId);
    }
    return scopeApplies(scopeOf(checkId, getCheckDef(checkId)?.category), info);
  },
  run(c: CorpusCase, body: string = c.body) {
    const info = describeResponse(c.response.status, c.headers, body);
    const result = runsNoPageChecks(info)
      ? refusedPageChecks(info.status, c.response.url, c.headers, null)
      : runSyncChecks(
          c.response.url,
          c.headers,
          body,
          null,
          undefined,
          undefined,
          info,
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
