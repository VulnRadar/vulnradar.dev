import type { Vulnerability } from "./types";
import { SEVERITY_PRIORITY } from "@/lib/config/client-constants";
import { generateId } from "./_helpers";
import { maskFinding } from "./mask-secrets.mjs";
import { UNMASKED_EVIDENCE, type WithUnmaskedEvidence } from "./dedupe";

/**
 * Merge a crawl's per-page findings into one list where each problem appears
 * ONCE, with the pages it was seen on.
 *
 * A finding's id is `${checkId}--${hash(pageUrl)}` (lib/scanner/_helpers.ts
 * generateId), so the same missing header on thirty pages arrives as thirty
 * findings with thirty different ids. The crawl used to merge by id alone,
 * which removed nothing across pages: a crawl of a Moodle site came back with
 * 3,177 findings where a single-page scan of the same site reported under a
 * hundred, every one of them repeated once per page crawled. The summary,
 * the danger score and the site grade were all computed from that inflated
 * list.
 *
 * "The same problem" is the same check with the same evidence once the page's
 * own URL is taken out of it. A header missing everywhere has identical
 * evidence on every page and collapses to one entry. A script that differs
 * page to page has different evidence and stays separate, because those are
 * genuinely different findings. How many times one page has the problem is not
 * a difference, so a leading count ("30 elements have ...") is ignored: it
 * listed one problem once per page. Nothing is lost either way: each merged entry
 * records every page it was seen on in `affectedPages`.
 *
 * A merged finding's id is derived from what it is, not from which page was
 * read first or which instance was the most severe: the check, the evidence
 * with the page's address taken out, and the crawl's main URL. The same
 * problem keeps the same id on every crawl whatever order the pages finished
 * in, which is what keeps triage (suppressions, remediation status) attached
 * across a rescan. It used to keep the id of the first or the most severe
 * occurrence, so a re-crawl that reached the pages in another order, or in
 * which a different page was the worst, moved the id and dropped the owner's
 * marks. The per-page ids stay on the per-page rows, and `affectedPages`
 * names the pages.
 */
export interface PageFindings {
  url: string;
  findings: Vulnerability[];
}

/** The check a finding came from: everything before the `--` hash suffix. */
export function checkIdOf(findingId: string): string {
  const cut = findingId.indexOf("--");
  return cut === -1 ? findingId : findingId.slice(0, cut);
}

/** Evidence with the page's own address taken out, so pages can be compared. */
function evidenceKey(evidence: string | undefined, pageUrl: string): string {
  let text = evidence ?? "";
  if (pageUrl) {
    text = text.split(pageUrl).join("<page>");
    try {
      const { pathname, search } = new URL(pageUrl);
      const tail = `${pathname}${search}`;
      if (tail.length > 1) text = text.split(tail).join("<path>");
    } catch {
      /* not a URL: nothing more to take out */
    }
  }
  return text.replace(/\s+/g, " ").trim();
}

/** The same evidence without the count it opens with. */
function withoutCount(evidence: string): string {
  return evidence.replace(/^\d+ (?=[a-z])/i, "<n> ");
}

export function mergeFindingsAcrossPages(
  groups: PageFindings[],
  mainUrl: string,
): Vulnerability[] {
  const byKey = new Map<string, Vulnerability>();
  // The surest instance across pages: the merged finding states its
  // confidence and that page's reasons, whichever instance is shown.
  const surestByKey = new Map<string, Vulnerability>();
  const pagesByKey = new Map<string, string[]>();
  // Each group's evidence as its first page gave it, or null once another
  // page counted differently.
  const evidenceByKey = new Map<string, string | null>();
  const order: string[] = [];

  for (const { url, findings } of groups) {
    for (const finding of findings) {
      // Masked, two different keys can read the same, and every id moves.
      const quote =
        (finding as WithUnmaskedEvidence)[UNMASKED_EVIDENCE] ??
        finding.evidence;
      const evidence = evidenceKey(quote, url);
      const key = JSON.stringify([
        checkIdOf(finding.id),
        withoutCount(evidence),
      ]);
      const seen = byKey.get(key);
      const surest = surestByKey.get(key);
      if ((finding.confidence ?? -1) > (surest?.confidence ?? -1)) {
        surestByKey.set(key, finding);
      }
      if (!seen) {
        byKey.set(key, finding);
        pagesByKey.set(key, [url]);
        evidenceByKey.set(key, evidence);
        order.push(key);
        continue;
      }
      if (evidenceByKey.get(key) !== evidence) evidenceByKey.set(key, null);
      const pages = pagesByKey.get(key)!;
      if (!pages.includes(url)) pages.push(url);
      // Keep the most severe instance as the one shown.
      if (
        (SEVERITY_PRIORITY[finding.severity] ?? 0) >
        (SEVERITY_PRIORITY[seen.severity] ?? 0)
      ) {
        byKey.set(key, finding);
      }
    }
  }

  return order.map((key) => {
    const finding = byKey.get(key)!;
    const surest = surestByKey.get(key);
    const pages = pagesByKey.get(key)!;
    const [checkId, uncounted] = JSON.parse(key) as [string, string];
    // Pages that agree keep the id they always had, and the marks on it.
    const evidence = evidenceByKey.get(key) ?? uncounted;
    const merged: WithUnmaskedEvidence = {
      ...finding,
      id: generateId(checkId, mainUrl, evidence),
    };
    delete merged[UNMASKED_EVIDENCE];
    if (surest && surest !== finding) {
      merged.confidence = surest.confidence;
      if (surest.confidenceFactors) {
        merged.confidenceFactors = surest.confidenceFactors;
      } else {
        delete merged.confidenceFactors;
      }
    }
    // The host's own findings come here straight from their checks, unmasked.
    const safe = maskFinding(merged);
    return pages.length > 1 ? { ...safe, affectedPages: pages } : safe;
  });
}
