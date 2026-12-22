// The tokenizer shared by the knowledge index builder
// (scripts/knowledge/compile-knowledge-index.mjs) and the runtime retriever
// (lib/ai/knowledge-retrieval.ts).
//
// It is one file, in .mjs, precisely so there is only one of it. The build
// script runs under bare `node` and cannot import TypeScript; the retriever is
// a TypeScript module in the Next app. A second copy would be free to drift,
// and the failure mode of a drifted tokenizer is silent: query terms stop
// matching the postings that were built from the same words, retrieval quietly
// returns less, and nothing errors.
//
// There is no stemmer, on purpose, and that was measured rather than assumed.
// A light one (plural, "ed", "ing") was built into this tokenizer and run
// through the real index against tests/fixtures/ai-chat/retrieval-cases.json:
// it put the right page first for two more of a reader's own sentences (19 to
// 21 of 30) and out of the first three for three (27 to 24), and did no better
// on the keywords a model writes (29 to 28 in the first three). Stripping
// only plurals landed between the two (25). If one is added, add it here, bump
// INDEX_VERSION in the index builder and the loader, and re-run that eval: it
// is the gate.

/**
 * Words carrying no retrieval signal. Deliberately short: an aggressive stop
 * list would strip terms that are load-bearing in this corpus ("no" in "no
 * agent to install", "not" in "not a URL problem"). These are the words that
 * appear in nearly every section of every file, so their IDF would be ~0
 * anyway; dropping them at build time is a size win, not a scoring change.
 */
const STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "been",
  "but",
  "by",
  "can",
  "do",
  "does",
  "for",
  "from",
  "has",
  "have",
  "how",
  "i",
  "if",
  "in",
  "is",
  "it",
  "its",
  "of",
  "on",
  "or",
  "so",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "they",
  "this",
  "to",
  "was",
  "were",
  "what",
  "when",
  "which",
  "who",
  "will",
  "with",
  "you",
  "your",
]);

/**
 * Split text into retrieval terms.
 *
 * Hyphenated identifiers are kept whole AND split, so `csp-missing` is findable
 * both by someone who typed the finding ID exactly and by someone who typed
 * "csp missing". That matters here more than in a general corpus: roughly 750
 * of the indexed sections are named by a hyphenated check ID.
 *
 * @param {string} text
 * @returns {string[]} terms, in order, with duplicates kept (callers count them)
 */
export function tokenize(text) {
  const terms = [];
  const matches = String(text)
    .toLowerCase()
    // Letters and digits in any script, not just ASCII: "sécurité" used to
    // split into "s" and "curit", which then matched English sections on
    // fragments of a word nobody typed.
    .match(/[\p{L}\p{N}]+(?:[-_/.][\p{L}\p{N}]+)*/gu);
  if (!matches) return terms;
  for (const raw of matches) {
    if (raw.length > 40) continue;
    if (!STOPWORDS.has(raw)) terms.push(raw);
    // A version with and without its "v". The changelog's headings are
    // "v3.8.0 - September 3, 2026" and people ask "what changed in 3.8.0",
    // which are two different tokens: without this the release a question
    // names by number is the one release it cannot find.
    const version = /^v(\d[\d.]*)$/.exec(raw);
    if (version) terms.push(version[1]);
    if (!/[-_/.]/.test(raw)) continue;
    for (const part of raw.split(/[-_/.]/)) {
      // Single characters are noise once an identifier is split apart
      // ("v3.8.0" would otherwise contribute "v"), and a stopword is a
      // stopword whichever side of a hyphen it arrived on.
      if (part.length < 2 || STOPWORDS.has(part)) continue;
      terms.push(part);
    }
  }
  return terms;
}

/**
 * What the compiled knowledge files say where a docs page prints APP_URL. The
 * files are committed and ship in the image, and the URL is known only once
 * the server runs, so whatever reads them puts it in (knowledge-files.ts,
 * knowledge-retrieval.ts). A URL on a reserved host, so it survives the page's
 * own string handling and could never lead anywhere if one slipped through.
 */
export const APP_URL_PLACEHOLDER = "https://app-url.invalid";

/**
 * The same for who operates this instance: what the legal pages print from
 * lib/config/operator.ts stays in the compiled file as [[expression]], and
 * knowledge-files.ts puts this instance's own words in.
 */
export const OPERATOR_EXPRESSIONS = [
  "OPERATOR.party",
  "OPERATOR.partyAtStart",
  "OPERATOR.legalParty",
  "OPERATOR.legalParty.toUpperCase()",
  "OPERATOR.legalPartyAtStart",
  "TERMS_GOVERNING_LAW",
  "DISCLAIMER_GOVERNING_LAW",
];

export function operatorPlaceholder(expression) {
  return `[[${expression}]]`;
}

/** Term -> occurrence count, for one document. */
export function termFrequencies(text) {
  const tf = new Map();
  for (const term of tokenize(text)) tf.set(term, (tf.get(term) ?? 0) + 1);
  return tf;
}
