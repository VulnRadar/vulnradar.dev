#!/usr/bin/env node
// Build a section-level search index over every compiled AI knowledge file, so
// the assistant can pull the right few paragraphs on any message instead of
// waiting for the user to type the right slash command.
//
// Why: the knowledge was only ever reachable by command. Someone who asked
// "can we do GitHub repo scanning?" without typing /features got an answer
// built from no knowledge at all, and the model said no about a shipped
// feature. Loading everything instead is not an option either: these files
// total well over 1.5 MB, and lib/ai/checks-knowledge.md alone is ~1 MB.
//
// So: chunk each file at its markdown headings, record where each chunk lives
// in bytes, and index its terms. At runtime lib/ai/knowledge-retrieval.ts
// scores the user's message against this index and reads back only the winning
// chunks, by byte range, never the whole file.
//
// Output: lib/ai/knowledge-index.json
//   version   INDEX_VERSION: the loader rejects any other, so an index built
//             under an older tokenizer or scoring layout is never half-read
//   files     [{ file, cmd, label }]           the sources, in priority order
//   sections  [[fileIdx, byteOffset, byteLen, headingPath, termCount]]
//   postings  { term: [[sectionIdx, termFreq], ...] }
//
// A section's address is its ref, "<cmd>/<headingPath>" ("docs/Self-Hosting >
// Notes"). It is not stored: it is the two fields the tuple already holds, and
// a stored copy could only ever disagree with them. buildIndex refuses to
// produce an index in which two sections share one, because a ref that names
// two places is not an address.
//
// Run: `node scripts/knowledge/compile-knowledge-index.mjs`
// Auto-run: hooked as prebuild + predev in package.json, and it must run LAST:
// it indexes what the other compilers write.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative, resolve as pathResolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { termFrequencies, tokenize } from "../../lib/ai/knowledge-tokens.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = pathResolve(__dirname, "..", "..");
const AI_DIR = join(ROOT, "lib", "ai");
const OUTPUT = join(AI_DIR, "knowledge-index.json");

/** Bumped when the tokenizer or the layout of the index changes. 2: heading
 *  boost 6, 128 terms per section, refs, hygiene rules (no stemmer: see
 *  lib/ai/knowledge-tokens.mjs). */
export const INDEX_VERSION = 2;

/**
 * The indexed corpus, and the slash command that loads each file whole.
 *
 * Order is the tie-break order at query time (see knowledge-retrieval.ts):
 * features first because "what can this product do" is the question that was
 * failing, then the docs, then the rest.
 *
 * checks-index.md is in and checks-knowledge.md is not. The index carries one
 * line per check (id, severity, title) for all ~750, which is what makes a
 * check findable; the full file is ~1 MB of remediation prose whose sections
 * are already reachable by exact id through /finding, and indexing it would
 * multiply the index size for chunks that only ever win when the user already
 * knew the id.
 */
export const SOURCES = [
  {
    file: "features-knowledge.md",
    cmd: "features",
    label: "Product features",
  },
  { file: "docs-knowledge.md", cmd: "docs", label: "Documentation" },
  { file: "checks-index.md", cmd: "checks", label: "Scanner checks" },
  { file: "changelog-knowledge.md", cmd: "changelog", label: "Changelog" },
  { file: "legal-knowledge.md", cmd: "legal", label: "Legal pages" },
];

/**
 * Ceiling on one indexed chunk, in bytes.
 *
 * The retrieval budget drops whole sections and never cuts one in half, which
 * is only a safe rule if no single section can be larger than the budget. A
 * changelog release or a long docs section can be, so anything over this is
 * split at a paragraph boundary here, at build time, where the split is
 * visible and stable, rather than at request time under budget pressure.
 */
export const MAX_SECTION_BYTES = 5000;

/**
 * Extra occurrences a heading's own words get, on top of their count in the
 * body. At 3 a section named "Self-Hosting" still lost to changelog entries
 * that mention self-hosting in passing; 6 puts the page that is ABOUT a thing
 * ahead of the pages that mention it (hit@3 on the retrieval cases in
 * tests/fixtures/ai-chat/retrieval-cases.json).
 */
export const HEADING_BOOST = 6;

/**
 * A section smaller than this is a heading with nothing under it: the
 * compilers emit "## Rate Limits" and then straight into "### Sections". On
 * its own it is a 39-byte hit that says only its own name, and it outscores
 * the real content because its whole vocabulary is the heading.
 */
export const MIN_SECTION_BYTES = 40;

/**
 * Terms kept per section, most frequent first. Enough to cover a section's
 * real vocabulary, capped so the index stays a file the server parses once
 * rather than a second megabyte of knowledge. 256 added 290 KB and no recall
 * on the retrieval cases.
 */
export const MAX_TERMS_PER_SECTION = 128;

/**
 * Terms kept per section on top of those, rarest across the corpus first.
 *
 * The frequency cut alone loses a fact stated once in a long section. A
 * 5,000 byte docs section has well over 128 words said twice or more, so a
 * word said once never made the cut at any cap that keeps the file small: the
 * self-hosting sections that name Pterodactyl had no posting for it, and a
 * search for it found nothing. A word few sections use is the one a search
 * for it needs, so these are picked by how few sections contain it.
 *
 * They are left out of the section's length (termCount), so the length
 * normalisation every score depends on is what it was and they only add
 * matches. 64 finds Pterodactyl and keeps the retrieval cases at or above
 * their floors, at 780 KB instead of 580 KB.
 */
export const RARE_TERMS_PER_SECTION = 64;

/**
 * Split markdown into { path, start, end } chunks, one per heading.
 *
 * A section runs from its own heading to the next heading of any level, and
 * carries the full heading path above it ("Product features > Repos"), because
 * a chunk read in isolation has to say what it is about: "Repos" alone tells a
 * reader nothing about which product it belongs to.
 *
 * Fenced code blocks are skipped, and that is not a nicety. The docs and
 * changelog files are full of shell snippets, and a bash comment
 * ("# Generate a 32-byte API encryption key") is a level-1 markdown heading as
 * far as a regex is concerned. Reading those as headings cut sections in the
 * middle of a code block AND reset the heading stack, so the Self-Hosting
 * section's chunks came out labelled "Force a regenerate instead of the cached
 * summary > cli". Every path downstream of a snippet was wrong.
 *
 * The other correction is for a heading that outranks the file's own title.
 * compile-docs-knowledge.mjs emits "## Setup" for the page and then the page's
 * own hero "# VulnRadar documentation" underneath it, so a naive stack lets
 * the hero evict the page it belongs to and every following page inherits the
 * wrong ancestor ("Webhooks > cli > Sections" for a section under Setup).
 * Any heading at or above the first heading's level is treated as sitting one
 * level below it instead: these files have exactly one document title, and
 * anything later that claims the same rank is body content.
 */
export function splitSections(content) {
  const lines = content.split("\n");
  const sections = [];
  const stack = [];
  let current = null;
  let offset = 0;
  let fence = null;
  let rootLevel = null;

  const close = (end) => {
    if (current && end > current.start) {
      current.end = end;
      sections.push(current);
    }
    current = null;
  };

  for (const line of lines) {
    const lineBytes = Buffer.byteLength(line, "utf8") + 1; // + "\n"
    const fenceMark = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMark) {
      // Only a fence of the same character closes one, so a ``` inside a ~~~
      // block stays content.
      if (fence === null) fence = fenceMark[1][0];
      else if (fenceMark[1][0] === fence) fence = null;
      offset += lineBytes;
      continue;
    }
    const heading = fence === null ? /^(#{1,6})\s+(.+?)\s*$/.exec(line) : null;
    if (heading) {
      close(offset);
      const declared = heading[1].length;
      const isRoot = rootLevel === null;
      if (isRoot) rootLevel = declared;
      const level = declared <= rootLevel ? rootLevel + 1 : declared;
      stack.length = Math.min(stack.length, level - 1);
      stack[level - 1] = heading[2].replace(/[`_*]/g, "").trim();
      // The document title is dropped from the path: every section of a file
      // shares it, so it is pure noise in the path AND in the heading terms
      // that get a scoring boost. The file's own label already says which
      // corpus a section came from.
      const path = stack.slice(rootLevel).filter(Boolean).join(" > ");
      current = {
        path: path || stack.filter(Boolean).join(" > "),
        start: offset,
        // The file's one document title, with the preamble under it.
        root: isRoot,
      };
    }
    offset += lineBytes;
  }
  close(offset);
  return sections;
}

/**
 * Break a section that exceeds MAX_SECTION_BYTES into parts.
 *
 * Blank lines first, then single lines. The second pass is not theoretical:
 * checks-index.md lists ~750 checks as one unbroken run of "- [severity] `id`
 * - title" lines, so the whole `headers` category is a single 13 KB
 * "paragraph". Left whole it is nearly three times the ceiling, which breaks
 * the promise the retriever's budget relies on (no section is larger than the
 * budget), and it spends a quarter of a message's context on 138 checks to
 * answer a question about one.
 *
 * Every part keeps the heading path, with a part number appended so a reader
 * (and a test) can tell it is one piece of a larger section.
 */
export function enforceSizeLimit(section, buffer) {
  if (section.end - section.start <= MAX_SECTION_BYTES) return [section];

  const text = buffer.toString("utf8", section.start, section.end);
  const cut = (separatorRe, joinBytes) => {
    const bounds = [];
    let partStart = section.start;
    let cursor = section.start;
    for (const piece of text.split(separatorRe)) {
      const pieceBytes = Buffer.byteLength(piece, "utf8") + joinBytes;
      if (
        cursor > partStart &&
        cursor + pieceBytes - partStart > MAX_SECTION_BYTES
      ) {
        bounds.push({ path: section.path, start: partStart, end: cursor });
        partStart = cursor;
      }
      cursor += pieceBytes;
    }
    bounds.push({ path: section.path, start: partStart, end: section.end });
    // The running byte total can drift past the real end when a separator run
    // was longer than the bytes assumed for it (three newlines counted as
    // two). Clamping keeps every part inside the section it came from.
    bounds[bounds.length - 1].end = section.end;
    return bounds;
  };

  let parts = cut(/\n{2,}/, 2);
  if (parts.some((p) => p.end - p.start > MAX_SECTION_BYTES)) {
    parts = cut(/\n/, 1);
  }
  // If even a single line is over the ceiling there is no boundary left to cut
  // on, and splitting mid-sentence would produce exactly the truncated chunk
  // this whole design refuses to emit. Such a part stays whole and is simply
  // never selected when there is not room for it.
  return parts.length > 1
    ? parts.map((p, i) => ({
        ...p,
        path: `${p.path} (part ${i + 1} of ${parts.length})`,
      }))
    : parts;
}

/** Debug and bookkeeping tables a compiler may leave in a file for humans. */
const DEBUG_HEADING = /\bfor debugging\b|^extraction summary\b/i;

/**
 * The sections worth indexing, with their ranges corrected.
 *
 * Dropped: the document title with its preamble (every file opens with a
 * paragraph about itself, and it would answer "how does the assistant read
 * the docs" with that paragraph), and debug tables. Folded: a section under
 * MIN_SECTION_BYTES is a heading with no body. Its range is handed to the
 * section right behind it when that one is its child, so the page keeps its
 * heading line in front of its first real content, and it is dropped
 * otherwise. Returns copies; the input is not touched.
 */
export function indexableSections(sections) {
  const kept = sections
    .filter(
      (s) => !s.root && !s.path.split(" > ").some((p) => DEBUG_HEADING.test(p)),
    )
    .map((s) => ({ ...s }));
  const out = [];
  for (let i = 0; i < kept.length; i++) {
    const s = kept[i];
    if (s.end - s.start >= MIN_SECTION_BYTES) {
      out.push(s);
      continue;
    }
    const next = kept[i + 1];
    if (next && next.start === s.end && next.path.startsWith(`${s.path} > `))
      next.start = s.start;
  }
  return out;
}

/**
 * Throws if two sections of the whole index share a ref. Collisions are the
 * compiler's to fix by emitting distinct headings: renumbering them here
 * ("(2)") made an address depend on file order, so a page appearing above
 * another one silently renamed it.
 */
export function assertUniqueRefs(refs) {
  const seen = new Set();
  const duplicated = new Set();
  for (const ref of refs) (seen.has(ref) ? duplicated : seen).add(ref);
  if (duplicated.size > 0)
    throw new Error(
      `${duplicated.size} duplicate section ref(s), each of which would address two places: ${[
        ...duplicated,
      ]
        .slice(0, 10)
        .map((r) => JSON.stringify(r))
        .join(
          ", ",
        )}. Make the compiler that writes the file emit distinct headings.`,
    );
}

/**
 * Build the whole index in memory from the compiled files. Pure: it reads the
 * sources and returns the object; build() is the part that writes it.
 */
export function buildIndex({ aiDir = AI_DIR, sources = SOURCES } = {}) {
  const files = [];
  const sections = [];
  const refs = [];
  const postings = new Map();
  let totalTerms = 0;
  // Every section's terms are counted before any is cut, because picking the
  // rare ones needs to know how many sections use each word.
  const pending = [];
  const sectionsWithTerm = new Map();

  for (const source of sources) {
    const path = join(aiDir, source.file);
    if (!existsSync(path))
      throw new Error(
        `missing ${source.file}. Every entry in SOURCES must exist; run the other knowledge compilers first.`,
      );
    const buffer = readFileSync(path);
    const raw = splitSections(buffer.toString("utf8"));
    if (raw.length === 0)
      throw new Error(
        `${source.file} produced 0 sections. It has no markdown headings, which means the compiler that writes it changed shape.`,
      );

    const fileIdx = files.length;
    files.push({ file: source.file, cmd: source.cmd, label: source.label });

    for (const section of indexableSections(raw)) {
      for (const part of enforceSizeLimit(section, buffer)) {
        const text = buffer.toString("utf8", part.start, part.end);
        const tf = termFrequencies(text);
        // The heading path counts again, HEADING_BOOST times. It is the most
        // compressed statement of what the section is about, and without the
        // boost a section named "Repos" loses to one that merely mentions
        // repos a dozen times in passing.
        for (const term of tokenize(part.path))
          tf.set(term, (tf.get(term) ?? 0) + HEADING_BOOST);
        if (tf.size === 0) continue;
        for (const term of tf.keys())
          sectionsWithTerm.set(term, (sectionsWithTerm.get(term) ?? 0) + 1);
        pending.push({ fileIdx, cmd: source.cmd, part, tf });
      }
    }
  }

  for (const { fileIdx, cmd, part, tf } of pending) {
    const byCount = [...tf.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    );
    const frequent = byCount.slice(0, MAX_TERMS_PER_SECTION);
    const rare = byCount
      .slice(MAX_TERMS_PER_SECTION)
      .sort(
        (a, b) =>
          sectionsWithTerm.get(a[0]) - sectionsWithTerm.get(b[0]) ||
          a[0].localeCompare(b[0]),
      )
      .slice(0, RARE_TERMS_PER_SECTION);

    const sectionIdx = sections.length;
    const termCount = frequent.reduce((sum, [, n]) => sum + n, 0);
    sections.push([
      fileIdx,
      part.start,
      part.end - part.start,
      part.path,
      termCount,
    ]);
    refs.push(`${cmd}/${part.path}`);
    totalTerms += termCount;

    for (const [term, n] of [...frequent, ...rare]) {
      let list = postings.get(term);
      if (!list) postings.set(term, (list = []));
      list.push([sectionIdx, n]);
    }
  }

  if (sections.length === 0)
    throw new Error("indexed 0 sections across every source file.");
  assertUniqueRefs(refs);

  // No build date in here. This is one long JSON line, so a date could not be
  // excluded by the CI drift gate's --ignore-matching-lines the way a line of
  // its own can be, and the gate would fail on every run made on a different
  // day than the commit.
  //
  // Adding no date field was not enough, because this indexes the .md files
  // and those each opened with "_Auto-compiled ... on <date>_": the date came
  // in as indexed TEXT, inside the same unsplittable line, which is exactly
  // the failure the ignore rule was there to prevent. The compilers no longer
  // stamp a date at all, so the index really is what this comment always
  // claimed: a pure function of the files it indexes.
  return {
    version: INDEX_VERSION,
    // BM25's length normalisation needs the mean document length; storing it
    // here keeps the retriever from having to sum 1000+ sections on boot.
    avgTermCount: totalTerms / sections.length,
    files,
    sections,
    // Sorted so the file is diffable: an unchanged corpus produces a
    // byte-identical index, which is what makes the CI drift gate meaningful.
    postings: Object.fromEntries(
      [...postings.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    ),
  };
}

function build() {
  let index;
  try {
    index = buildIndex();
  } catch (error) {
    console.error(`[compile-knowledge-index] ${error.message}`);
    process.exit(1);
  }
  writeFileSync(OUTPUT, JSON.stringify(index), "utf8");
  console.log(
    `[compile-knowledge-index] wrote ${relative(ROOT, OUTPUT)} (${index.files.length} files, ${index.sections.length} sections, ${Object.keys(index.postings).length} terms)`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  build();
