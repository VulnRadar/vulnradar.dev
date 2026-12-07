import { closeSync, existsSync, openSync, readFileSync, readSync } from "fs";
import { join } from "path";

import { tokenize } from "@/lib/ai/knowledge-tokens.mjs";

/**
 * Server-side retrieval over the compiled AI knowledge files.
 *
 * The assistant used to know only what the user had loaded by slash command.
 * Someone who asked "can we do GitHub repo scanning?" without typing anything
 * else got an answer built from no product knowledge, and the model said no
 * about a feature that has shipped. The slash commands stay, as an explicit
 * "load all of X"; this is what runs on every message so a bare question works
 * on its own.
 *
 * Why keyword scoring and not embeddings: the chat is provider-agnostic on
 * purpose (lib/ai/provider.ts: Anthropic, any OpenAI-compatible endpoint,
 * Ollama on a self-hoster's own box). An embedding step would add a second
 * provider, a network call and a per-message cost to a path that is free and
 * unmetered, and it would fail closed for exactly the self-hosted deployments
 * that have no embedding endpoint. BM25 over a build-time index needs neither.
 *
 * The index is scripts/knowledge/compile-knowledge-index.mjs's output. Nothing
 * here loads a knowledge file whole: a section is read back by the byte range
 * the index recorded, which is what keeps the ~1 MB corpus off the heap.
 */

export interface KnowledgeIndex {
  version: number;
  avgTermCount: number;
  files: { file: string; cmd: string; label: string }[];
  /** [fileIndex, byteOffset, byteLength, headingPath, termCount] */
  sections: [number, number, number, string, number][];
  postings: Record<string, [number, number][]>;
}

export interface RetrievedSection {
  /** The slash command that loads this section's whole file, for the model to
   *  suggest when the user wants everything rather than the excerpt. */
  cmd: string;
  label: string;
  heading: string;
  text: string;
  score: number;
  /** This section's address, "<cmd>/<heading>", which readKnowledgeRef reads
   *  back. It is made of the file's own headings, so it survives a rebuild. */
  ref: string;
  /** The page it belongs to, as a ref prefix ("docs/Self-Hosting"): the unit a
   *  grouped search returns one hit for. */
  page: string;
  /** Grouped searches only: refs of other matching fragments of the same page
   *  that were folded into this hit, best first. */
  more?: string[];
}

/** Standard BM25 constants. k1 controls term-frequency saturation, b how
 *  strongly a long section is penalised for its length. */
const K1 = 1.2;
const B = 0.75;

/**
 * A section has to clear this to be injected at all.
 *
 * Without a floor, "hi" retrieves whichever three sections happen to contain
 * the most obscure word in it, and every message pays for context that answers
 * nothing. Tuned against tests/lib/ai/knowledge-retrieval.test.ts: real
 * product questions score well above it, greetings and off-topic messages
 * score nothing.
 */
const MIN_SCORE = 1.5;

/** Defaults for one retrieval. ~24k characters is roughly 6k tokens: large
 *  enough for several full sections. */
export const DEFAULT_MAX_CHARS = 24_000;
export const DEFAULT_MAX_SECTIONS = 8;

/**
 * What the inline fallback (a model that cannot call tools gets excerpts
 * pasted in front of its question on every request) may spend. Half of the
 * default: it returns one hit per page now, so the same answer needs fewer
 * characters, and the rest of the room is the system prompt and the history.
 */
export const FALLBACK_MAX_CHARS = 12_000;

/** What reading a page back returns per call. A section is never cut to fit,
 *  so one part can run over when a single section is larger on its own. */
export const READ_PART_CHARS = 6_000;

/**
 * Sources are not equally likely to be what a question is about. The 217
 * changelog sections are 64% of the indexed bytes, so on a generic question
 * they win by volume ("how do I self host" used to put two release notes
 * ahead of the Self-Hosting page). A prior corrects for that after scoring,
 * and is lifted when the question is plainly about that source.
 *
 * Only when more than one source is searched. A search restricted to one
 * source has nothing to rebalance, and since MIN_SCORE is applied after the
 * prior, a prior there only raised the cutoff: a changelog-only search for
 * "webhooks" returned 2 releases instead of 6.
 */
const RELEASE_INTENT =
  /\b(?:releases?|released|versions?|changelog|changed?|new|latest|added|when|v?\d+\.\d+(?:\.\d+)?)\b/i;
const CHECK_INTENT = /\b(?:checks?|findings?|severity)\b|\b[a-z]+-[a-z]+\b/i;

function sourcePrior(cmd: string, query: string): number {
  if (cmd === "changelog") return RELEASE_INTENT.test(query) ? 1 : 0.35;
  if (cmd === "checks") return CHECK_INTENT.test(query) ? 1 : 0.5;
  if (cmd === "features") return 1.15;
  return 1;
}

/** Sources whose file is one big page: what a question is about there is a
 *  section of it, so a page is a heading and the one below it. */
const TWO_LEVEL_PAGES: ReadonlySet<string> = new Set([
  "features",
  "legal",
  "checks",
]);

const PART_SUFFIX = / \(part \d+ of \d+\)$/;

/** A heading path without the "(part 2 of 3)" a size-split section carries. */
const basePath = (heading: string) => heading.replace(PART_SUFFIX, "");

function pageOf(cmd: string, heading: string): string {
  const depth = TWO_LEVEL_PAGES.has(cmd) ? 2 : 1;
  return `${cmd}/${basePath(heading).split(" > ").slice(0, depth).join(" > ")}`;
}

/** Must equal INDEX_VERSION in scripts/knowledge/compile-knowledge-index.mjs.
 *  An index of any other version is treated as absent rather than read with a
 *  tokenizer it was not built with. */
const INDEX_VERSION = 2;

let cached: KnowledgeIndex | null | undefined;

function loadIndex(): KnowledgeIndex | null {
  if (cached !== undefined) return cached;
  const path = join(process.cwd(), "lib", "ai", "knowledge-index.json");
  if (!existsSync(path)) {
    cached = null;
    return cached;
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as KnowledgeIndex;
    cached = parsed.version === INDEX_VERSION ? parsed : null;
  } catch {
    // A corrupt index must degrade to "no retrieval", never to a 500 on the
    // chat route. The slash commands still work.
    cached = null;
  }
  return cached;
}

/** Test-only: clears the parsed index between cases. */
export function __resetKnowledgeIndexForTests(): void {
  cached = undefined;
}

/** Test-only: serve an index built in memory instead of the committed file. */
export function __setKnowledgeIndexForTests(index: KnowledgeIndex): void {
  cached = index;
}

/**
 * Read one section back out of its source file, by byte range.
 *
 * Opening and closing per section rather than holding descriptors: a request
 * reads a handful of sections, and a long-lived fd cache in a serverless
 * runtime is a leak waiting to happen for no measurable gain.
 */
function readSection(file: string, offset: number, length: number): string {
  const path = join(process.cwd(), "lib", "ai", file);
  let fd: number | null = null;
  try {
    fd = openSync(path, "r");
    const buffer = Buffer.allocUnsafe(length);
    const read = readSync(fd, buffer, 0, length, offset);
    return buffer.toString("utf8", 0, read);
  } catch {
    return "";
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/**
 * Score the query against every indexed section and return the best ones that
 * fit the budget.
 *
 * Budget behaviour is the part worth being careful about. A section is
 * atomic: it is either injected whole or not at all. Over budget, the
 * lowest-scoring sections are the ones that go, and a section too large for
 * the room that is left is skipped so a smaller one behind it can still be
 * used. Nothing is ever cut in half, and no source file is ever dropped
 * wholesale for being large: this file exists because a character-budget trim
 * once discarded an entire loaded context block and the assistant "forgot" a
 * page it had just been handed.
 */
export interface RetrieveOptions {
  maxChars?: number;
  maxSections?: number;
  /** Only sections from these files, by their slash-command name (features,
   *  docs, checks, changelog, legal). Omitted or empty means every file. */
  sources?: readonly string[];
  /** A section must match at least this many distinct query terms (capped at
   *  the number the query has). One common word such as "fix" otherwise
   *  pulls in whichever eight sections use it most. */
  minMatchedTerms?: number;
  /** One hit per page. Off by default, so that a caller that still reads the
   *  text of every fragment gets it. A docs page is indexed as a
   *  handful of fragments (Sections, Callouts, Notes, Code examples) that all
   *  score for the same question; ungrouped they fill the result and push
   *  every other page out. The best fragment is the hit and the rest are
   *  named in `more`. */
  groupByPage?: boolean;
}

export function retrieveKnowledge(
  query: string,
  options: RetrieveOptions = {},
): RetrievedSection[] {
  const index = loadIndex();
  if (!index) return [];

  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  const maxSections = options.maxSections ?? DEFAULT_MAX_SECTIONS;
  if (maxChars <= 0 || maxSections <= 0) return [];

  const queryTerms = new Map<string, number>();
  for (const term of tokenize(query))
    queryTerms.set(term, (queryTerms.get(term) ?? 0) + 1);
  if (queryTerms.size === 0) return [];

  const total = index.sections.length;
  const scores = new Map<number, number>();
  const matched = new Map<number, number>();
  const minMatched = Math.min(options.minMatchedTerms ?? 1, queryTerms.size);
  const allowedFiles = options.sources?.length
    ? new Set(
        index.files
          .map((f, i) => (options.sources!.includes(f.cmd) ? i : -1))
          .filter((i) => i >= 0),
      )
    : null;

  for (const term of queryTerms.keys()) {
    const postings = index.postings[term];
    if (!postings) continue;
    const df = postings.length;
    // A term in nearly every section says nothing about which one to pick.
    // Standard BM25 idf goes negative there; clamping at zero drops it
    // instead of letting it subtract from otherwise good matches.
    const idf = Math.max(0, Math.log(1 + (total - df + 0.5) / (df + 0.5)));
    if (idf === 0) continue;
    for (const [sectionIdx, tf] of postings) {
      if (allowedFiles && !allowedFiles.has(index.sections[sectionIdx][0]))
        continue;
      const length = index.sections[sectionIdx][4] || 1;
      const norm = tf + K1 * (1 - B + (B * length) / index.avgTermCount);
      scores.set(
        sectionIdx,
        (scores.get(sectionIdx) ?? 0) + (idf * (tf * (K1 + 1))) / norm,
      );
      matched.set(sectionIdx, (matched.get(sectionIdx) ?? 0) + 1);
    }
  }

  const weighSources = options.sources?.length !== 1;
  const ranked = [...scores.entries()]
    .map(
      ([idx, score]) =>
        [
          idx,
          weighSources
            ? score *
              sourcePrior(index.files[index.sections[idx][0]].cmd, query)
            : score,
        ] as const,
    )
    .filter(
      ([idx, score]) =>
        score >= MIN_SCORE && (matched.get(idx) ?? 0) >= minMatched,
    )
    // Tie-break on the section's own order, which is SOURCES order in the
    // index builder: features before docs before checks before changelog
    // before legal. Two equally-scoring sections then resolve the same way on
    // every request rather than by Map iteration accident.
    .sort((a, b) => b[1] - a[1] || a[0] - b[0]);

  const grouped = options.groupByPage === true;
  const out: RetrievedSection[] = [];
  const byPage = new Map<string, RetrievedSection>();
  let used = 0;
  for (const [sectionIdx, score] of ranked) {
    const [fileIdx, offset, length, heading] = index.sections[sectionIdx];
    const source = index.files[fileIdx];
    const page = pageOf(source.cmd, heading);
    const ref = `${source.cmd}/${heading}`;
    const earlier = grouped ? byPage.get(page) : undefined;
    if (earlier) {
      (earlier.more ??= []).push(ref);
      continue;
    }
    if (out.length >= maxSections) {
      // Only a grouped search keeps walking, to name the fragments that fold
      // into hits it already has.
      if (grouped) continue;
      break;
    }
    // Byte length is an upper bound on character length, so this can only ever
    // be conservative, never let the budget be exceeded.
    if (used + length > maxChars) continue;
    const text = readSection(source.file, offset, length).trim();
    if (!text) continue;
    used += text.length;
    const hit: RetrievedSection = {
      cmd: source.cmd,
      label: source.label,
      heading,
      text,
      score,
      ref,
      page,
    };
    out.push(hit);
    byPage.set(page, hit);
  }
  return out;
}

export interface KnowledgeRead {
  ref: string;
  /** 1-based. */
  part: number;
  parts: number;
  text: string;
}

/**
 * Read a section, or a whole page, back by its ref.
 *
 * A ref names a heading path. Everything at that path or below it is read, in
 * file order, so "docs/Self-Hosting" is the whole page and "docs/Self-Hosting >
 * Notes" is one section; a size-split section ("Notes (part 2 of 3)") is read
 * by its full name, or all of its parts together by the name without the
 * suffix. The text is cut into parts of at most READ_PART_CHARS at section
 * boundaries, never inside one. Returns null for a ref nothing matches, and
 * for a part that does not exist.
 */
export function readKnowledgeRef(
  ref: string,
  options: { part?: number } = {},
): KnowledgeRead | null {
  const index = loadIndex();
  const wanted = options.part ?? 1;
  const slash = ref.indexOf("/");
  if (!index || slash < 1 || !Number.isInteger(wanted) || wanted < 1)
    return null;
  const cmd = ref.slice(0, slash);
  const path = ref.slice(slash + 1).trim();
  if (!path) return null;

  const parts: string[][] = [[]];
  let size = 0;
  for (const [fileIdx, offset, length, heading] of index.sections) {
    const source = index.files[fileIdx];
    if (source.cmd !== cmd) continue;
    const bare = basePath(heading);
    const inside = (candidate: string) =>
      candidate === path || candidate.startsWith(`${path} > `);
    if (!inside(heading) && !inside(bare)) continue;
    const text = readSection(source.file, offset, length).trim();
    if (!text) continue;
    const current = parts[parts.length - 1];
    if (current.length > 0 && size + text.length > READ_PART_CHARS) {
      parts.push([]);
      size = 0;
    }
    parts[parts.length - 1].push(text);
    size += text.length + 2;
  }
  if (parts[0].length === 0 || wanted > parts.length) return null;
  return {
    ref: `${cmd}/${path}`,
    part: wanted,
    parts: parts.length,
    text: parts[wanted - 1].join("\n\n"),
  };
}

export interface KnowledgePage {
  ref: string;
  title: string;
  sections: number;
}

/**
 * The top-level pages of one source, in file order: the docs pages, the legal
 * policies, the changelog releases. What a slash command's outline lists, read
 * from the index instead of from the markdown.
 */
export function listKnowledgePages(source: string): KnowledgePage[] {
  const index = loadIndex();
  if (!index) return [];
  const pages = new Map<string, KnowledgePage>();
  for (const [fileIdx, , , heading] of index.sections) {
    if (index.files[fileIdx].cmd !== source) continue;
    const title = basePath(heading).split(" > ")[0];
    const page = pages.get(title);
    if (page) page.sections += 1;
    else pages.set(title, { ref: `${source}/${title}`, title, sections: 1 });
  }
  return [...pages.values()];
}

/**
 * The retrieved sections as one message the model can read, or null when
 * nothing scored well enough to be worth the tokens.
 *
 * Shaped like the `<context cmd="...">` blocks the widget's slash commands
 * already produce, because the system prompt teaches the model to use those.
 * The `auto` name is deliberately not a real slash command: the chat route's
 * per-message budget only widens for a block naming one of those, and a name
 * only the server can emit must not open that door.
 */
export function buildRetrievedContextBlock(
  query: string,
  options: RetrieveOptions = {},
): string | null {
  const sections = retrieveKnowledge(query, {
    maxChars: FALLBACK_MAX_CHARS,
    groupByPage: true,
    ...options,
  });
  if (sections.length === 0) return null;

  const commands = [...new Set(sections.map((s) => s.cmd))];
  const body = sections
    .map((s) => `--- ${s.label} :: ${s.heading} ---\n${s.text}`)
    .join("\n\n");

  return `<context cmd="auto">
These excerpts were picked automatically from VulnRadar's own knowledge files
because they share words with the message below. They may or may not be about
what was asked. Use one only if it answers the question.

If none of them covers the question, say so and suggest the command that loads
the whole file (${commands.map((c) => `/${c}`).join(", ")}) rather than
inventing an answer.

${body}
</context>`;
}
