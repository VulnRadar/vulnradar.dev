import { tokenize } from "@/lib/ai/knowledge-tokens.mjs";
import { allCheckDefs } from "@/lib/scanner/registry";
import { getCheckEmission } from "@/lib/scanner/check-emission";
import { SEVERITY_ORDER } from "@/lib/config/client-constants";
import { globalSingleton } from "@/lib/runtime/global-singleton";

/**
 * Finding scanner checks by topic.
 *
 * get_check needs an exact id, and the model rarely has one: "what checks
 * cover cookies" matched nothing because the old near-miss lookup tested
 * `"cookie-secure-missing".includes("cookies")`. This ranks all of the
 * registry's definitions against a few words, over the id, title, category and
 * description, and returns rows small enough to list ten of without a second
 * lookup.
 *
 * Ranking is a small BM25 over the shared tokenizer
 * (lib/ai/knowledge-tokens.mjs), not the knowledge index: the index would need
 * a section per check to do this, and was the 1 MB file the checks source
 * existed to feed. A query word matches a document word when one is a prefix
 * of the other (cookies/cookie, scans/scan, hosting/host), which is the stemming
 * a corpus this size needs and keeps working when the shared tokenizer starts
 * stemming for itself.
 */

export const FIND_CHECKS_MAX = 15;

const K1 = 1.2;
const B = 0.6;
/** Field weights: a word in the id or title says more about a check than one
 *  somewhere in its description. */
const WEIGHT_ID_TITLE = 3;
const WEIGHT_CATEGORY = 2;
const WEIGHT_DESCRIPTION = 1;
const MIN_PREFIX = 4;

interface Doc {
  id: string;
  title: string;
  category: string;
  severity: string;
  /** Weighted term frequency. */
  tf: Map<string, number>;
  length: number;
}

function add(tf: Map<string, number>, text: string, weight: number) {
  for (const term of tokenize(text)) tf.set(term, (tf.get(term) ?? 0) + weight);
}

/** The registry as documents, built on first use. Kept on globalThis so the
 *  route bundles and instrumentation share one copy instead of each building
 *  its own. */
function corpus(): { docs: Doc[]; avgLength: number } {
  return globalSingleton("vulnradar.ai.check-search.corpus", () => {
    const docs = allCheckDefs.map((def): Doc => {
      const tf = new Map<string, number>();
      add(tf, def.id, WEIGHT_ID_TITLE);
      add(tf, def.title, WEIGHT_ID_TITLE);
      add(tf, def.category, WEIGHT_CATEGORY);
      add(tf, def.description, WEIGHT_DESCRIPTION);
      let length = 0;
      for (const n of tf.values()) length += n;
      return {
        id: def.id,
        title: def.title,
        category: def.category,
        severity: String(def.severity),
        tf,
        length,
      };
    });
    const avgLength =
      docs.reduce((n, d) => n + d.length, 0) / (docs.length || 1);
    return { docs, avgLength };
  });
}

function termsMatch(query: string, word: string): boolean {
  if (query === word) return true;
  const [short, long] =
    query.length <= word.length ? [query, word] : [word, query];
  return (
    short.length >= MIN_PREFIX &&
    long.length - short.length <= 3 &&
    long.startsWith(short)
  );
}

/** Weighted frequency of everything in the document that matches the term. */
function matchedFrequency(doc: Doc, term: string): number {
  let tf = 0;
  for (const [word, n] of doc.tf) if (termsMatch(term, word)) tf += n;
  return tf;
}

function severityRank(severity: string): number {
  const i = (SEVERITY_ORDER as readonly string[]).indexOf(severity);
  return i === -1 ? SEVERITY_ORDER.length : i;
}

export interface CheckFilter {
  query?: string;
  category?: string;
  severity?: string;
}

export interface CheckRow {
  id: string;
  title: string;
  severity: string;
  category: string;
}

const toRow = (d: Doc): CheckRow => ({
  id: d.id,
  title: d.title,
  severity: d.severity,
  category: d.category,
});

/**
 * Checks matching the filter, best first. With no query the filters alone
 * select, worst severity first, so "list the high checks" is one call.
 *
 * A check that is write-up only (no scan reports it under any id) is left out
 * unless the query names its id exactly, so a topic search does not offer an
 * id no finding will ever carry.
 */
export function findChecks(filter: CheckFilter, limit = 10): CheckRow[] {
  const cap = Math.min(Math.max(Math.trunc(limit) || 1, 1), FIND_CHECKS_MAX);
  const { docs: all, avgLength } = corpus();
  const queryTerms = [...new Set(tokenize(filter.query ?? ""))];
  const named = new Set(
    (filter.query ?? "").toLowerCase().split(/[^a-z0-9-]+/),
  );

  const pool = all.filter(
    (d) =>
      (!filter.category || d.category === filter.category) &&
      (!filter.severity || d.severity === filter.severity) &&
      (named.has(d.id) || !getCheckEmission(d.id).documentationOnly),
  );

  if (queryTerms.length === 0) {
    // tokenize() drops a token over 40 characters, so a query that is only a
    // long check id has no terms; the id it names still has to come first.
    return pool
      .slice()
      .sort(
        (a, b) =>
          Number(named.has(b.id)) - Number(named.has(a.id)) ||
          severityRank(a.severity) - severityRank(b.severity) ||
          a.id.localeCompare(b.id),
      )
      .slice(0, cap)
      .map(toRow);
  }

  // Document frequency over the whole registry, not the filtered pool, so a
  // category filter does not make every word in it look rare.
  const idf = new Map<string, number>();
  for (const term of queryTerms) {
    const df = all.filter((d) => matchedFrequency(d, term) > 0).length;
    idf.set(term, Math.log(1 + (all.length - df + 0.5) / (df + 0.5)));
  }

  const scored: { doc: Doc; score: number }[] = [];
  for (const doc of pool) {
    let score = 0;
    for (const term of queryTerms) {
      const tf = matchedFrequency(doc, term);
      if (tf === 0) continue;
      const norm = tf + K1 * (1 - B + (B * doc.length) / avgLength);
      score += (idf.get(term) ?? 0) * ((tf * (K1 + 1)) / norm);
    }
    if (named.has(doc.id)) score += 100;
    if (score > 0) scored.push({ doc, score });
  }
  return scored
    .sort(
      (a, b) =>
        b.score - a.score ||
        severityRank(a.doc.severity) - severityRank(b.doc.severity) ||
        a.doc.id.localeCompare(b.doc.id),
    )
    .slice(0, cap)
    .map((s) => toRow(s.doc));
}

/** Ids close to what the model typed, for a get_check that missed. */
export function similarCheckIds(query: string): string[] {
  return findChecks({ query }, 8).map((r) => r.id);
}
