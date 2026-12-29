import { tool } from "ai";
import { z } from "zod";

import { readKnowledgeFile } from "@/lib/ai/knowledge-files";
import {
  readKnowledgeRef,
  retrieveKnowledge,
} from "@/lib/ai/knowledge-retrieval";
import { getCheckDef } from "@/lib/scanner/registry";
import { LEGACY_DEDUPE_GROUPS } from "@/lib/scanner/dedupe";
import { pageCheckGroups } from "@/lib/scanner/checks/page-checks";
import { extractCheckId } from "@/lib/scanner/check-id";
import { checkPageHref, checkPageId } from "@/lib/seo/check-page-href";
import { CATEGORY_META } from "@/lib/scanner/category-meta";
import { APP_VERSION, SEVERITY_ORDER } from "@/lib/config/client-constants";
import type { Category } from "@/lib/scanner/types";
import {
  FIND_CHECKS_MAX,
  findChecks,
  similarCheckIds,
} from "@/lib/ai/chat/check-search";

/**
 * The tools that read what VulnRadar itself says: the knowledge files, the
 * scanner's check definitions and the changelog. Nothing here touches the
 * database or knows who is asking, so these are safe to offer to any reader
 * and to a staff member impersonating one.
 *
 * Outputs are bounded on purpose. A tool result is sent back to the provider
 * on the next step of the same request, so an unbounded one is the same
 * cost-amplification hole a pasted context block was. The numbers come from
 * measuring the old shape: 12 of 18 typical searches returned over 6,000
 * characters, and get_release_notes() with no argument returned 16,189.
 */

export const KNOWLEDGE_SOURCES = [
  "features",
  "docs",
  "changelog",
  "legal",
] as const;

/** What the search tool offers. Checks are found by find_checks, which
 *  returns an id and a title instead of a 4,800 byte section per hit. */
const SEARCH_SOURCES = ["features", "docs", "changelog", "legal"] as const;

const SEARCH_MAX_HITS = 6;
const SEARCH_RETRIEVE_CHARS = 14_000;
const SEARCH_SNIPPET_CHARS = 220;
const SEARCH_TOP_TEXT_CHARS = 3_500;
const SEARCH_TOTAL_CHARS = 5_500;
const MIN_TOP_TEXT_CHARS = 400;
const RELEASE_PART_CHARS = 4_000;
/** The highest part either reader accepts. It only bounds the input: the
 *  4.0.0 release runs to about 30 parts of release notes and the
 *  Configuration page to over 20, and a lower cap made their ends
 *  unreachable. */
const MAX_PART = 200;

/**
 * Heading lines and blank lines carry no information a snippet needs. The
 * snippet starts at the sentence that holds the most query words, so a hit
 * whose match is deep in a long section shows it instead of the section's
 * opening lines (the impersonation sentence under "How We Use Your
 * Information" used to read as the list's first item).
 */
function snippetOf(text: string, query: string): string {
  const body = text
    .split("\n")
    .filter((line) => line.trim() && !/^#{1,6}\s/.test(line))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const words = [...new Set(query.toLowerCase().match(/[a-z0-9]{3,}/g))];
  let start = 0;
  let best = 0;
  let offset = 0;
  for (const sentence of body.split(/(?<=[.!?:]) /)) {
    const lower = sentence.toLowerCase();
    const matched = words.filter((w) => lower.includes(w)).length;
    if (matched > best) {
      best = matched;
      start = offset;
    }
    offset += sentence.length + 1;
  }
  const lead = start > 0 ? "..." : "";
  const rest = body.slice(start);
  const room = SEARCH_SNIPPET_CHARS - lead.length;
  return rest.length > room
    ? `${lead}${rest.slice(0, room - 3).trimEnd()}...`
    : `${lead}${rest}`;
}

export function searchKnowledge(
  query: string,
  source?: string,
  limit = SEARCH_MAX_HITS,
) {
  const sections = retrieveKnowledge(query, {
    maxChars: SEARCH_RETRIEVE_CHARS,
    maxSections: Math.min(Math.max(limit, 1), SEARCH_MAX_HITS),
    sources: source ? [source] : SEARCH_SOURCES,
    // One hit per page: a docs page is indexed as several fragments that all
    // match the same question, and ungrouped they fill every slot.
    groupByPage: true,
  });
  if (sections.length === 0) {
    return {
      found: false as const,
      note: "Nothing in the knowledge files matched. Try different words, a broader query, or another source before saying the product cannot do something.",
    };
  }
  const hits = sections.map((s) => ({
    ref: `${s.cmd}/${s.heading}`,
    source: s.cmd,
    title: s.heading,
    snippet: snippetOf(s.text, query),
    chars: s.text.length,
  }));
  // The best hit's own text, so the common question needs one call and not
  // two. Cut until the whole result, as JSON, fits: escaping newlines and
  // quotes makes the serialised text longer than the raw one.
  const result: {
    found: true;
    hits: typeof hits;
    top?: { ref: string; text: string };
  } = { found: true, hits };
  const topText = sections[0].text;
  let keep = Math.min(topText.length, SEARCH_TOP_TEXT_CHARS);
  while (keep >= Math.min(MIN_TOP_TEXT_CHARS, topText.length)) {
    const text =
      keep < topText.length
        ? `${topText.slice(0, keep)}
[cut: open this ref with read_knowledge for the rest]`
        : topText;
    const withTop = { ...result, top: { ref: hits[0].ref, text } };
    const over = JSON.stringify(withTop).length - SEARCH_TOTAL_CHARS;
    if (over <= 0) return withTop;
    keep -= over;
  }
  return result;
}

/**
 * The public fix guide for a check or finding id, or null when it has none. The page route
 * 404s an id the SEO catalogue does not list, so a link built from the id
 * alone sent people to a dead page for every check written against the newer
 * PageCheck interface. Those that merge into a legacy check (same dedupe
 * group) point at that sibling's guide instead, which is what the scan
 * reports them under.
 */
export function checkPagePath(id: string): string | null {
  const own = checkPageHref(id);
  if (own) return own;
  const group = pageCheckGroups[extractCheckId(id)];
  if (!group) return null;
  const sibling = Object.keys(LEGACY_DEDUPE_GROUPS).find(
    (legacyId) =>
      LEGACY_DEDUPE_GROUPS[legacyId] === group && checkPageHref(legacyId),
  );
  return sibling ? checkPageHref(sibling) : null;
}

/** The definition for a check id or for a finding id from a scan
 *  (`hsts-missing--1a2b3c4d`, or `async-<slug>--hash` for a finding the async
 *  layer builds, which is documented under a page id of its own). */
function resolveCheckDef(id: string) {
  const wanted = id.trim();
  return (
    getCheckDef(wanted) ??
    getCheckDef(extractCheckId(wanted)) ??
    getCheckDef(checkPageId(wanted) ?? "")
  );
}

export function readKnowledge(ref: string, part = 1) {
  const read = readKnowledgeRef(ref.trim(), { part });
  if (!read) {
    return {
      found: false as const,
      note: "Nothing has that ref, or the page has fewer parts. Use a ref exactly as search_knowledge returned it, or search again.",
    };
  }
  return {
    found: true as const,
    ...read,
    ...(read.part < read.parts
      ? {
          more: `Part ${read.part} of ${read.parts}. If this answers the question, answer now; pass part ${read.part + 1} only for something it leaves out.`,
        }
      : {}),
  };
}

export function getCheck(id: string) {
  const def = resolveCheckDef(id);
  if (!def) {
    return {
      found: false as const,
      similar: similarCheckIds(extractCheckId(id.trim())),
      note: "No check has that id. If one of the similar ids is what was meant, look that up instead.",
    };
  }
  return {
    found: true as const,
    id: def.id,
    title: def.title,
    category: def.category,
    severity: def.severity,
    description: def.description,
    risk: def.riskImpact,
    explanation: def.explanation,
    fixSteps: def.fixSteps,
    codeExamples: def.codeExamples.slice(0, 4),
    cwe: def.cwe ?? null,
    owasp: def.owasp ?? null,
    references: def.references?.slice(0, 5) ?? [],
    page: checkPagePath(def.id),
  };
}

export function findChecksTool(opts: {
  query?: string;
  category?: string;
  severity?: string;
  limit?: number;
}) {
  const rows = findChecks(opts, opts.limit);
  if (rows.length === 0) {
    return {
      found: false as const,
      note: "No check matched. Try other words, or drop the category or severity filter.",
    };
  }
  return {
    found: true as const,
    count: rows.length,
    checks: rows.map((row) => ({ ...row, page: checkPagePath(row.id) })),
  };
}

const RELEASE_HEADING = /^## v(\d+\.\d+(?:\.\d+)?)\b.*$/gm;

interface Release {
  version: string;
  heading: string;
  body: string;
  /** The changelog marks a release that has not shipped with "Unreleased" in
   *  its heading, and the newest entry is often that one. */
  published: boolean;
}

/** The changelog's releases, newest first. */
function releases(): Release[] {
  const text = readKnowledgeFile("lib", "ai", "changelog-knowledge.md");
  if (!text) return [];
  const marks = [...text.matchAll(RELEASE_HEADING)];
  return marks.map((m, i) => {
    const start = m.index ?? 0;
    const end = marks[i + 1]?.index ?? text.length;
    return {
      version: m[1],
      heading: m[0].replace(/^## /, ""),
      body: text.slice(start, end).trim(),
      published: !/\bunreleased\b/i.test(m[0]),
    };
  });
}

/** Cut at the start of a change or a heading, so a part never ends in the
 *  middle of an entry. A single entry longer than a part is cut by length. */
function splitParts(body: string, max: number): string[] {
  const parts: string[] = [];
  let current = "";
  for (const block of body.split(/\n(?=- |#{1,6} )/)) {
    for (let i = 0; i < block.length || i === 0; i += max) {
      const piece = block.slice(i, i + max);
      if (current && current.length + piece.length + 1 > max) {
        parts.push(current);
        current = "";
      }
      current = current ? `${current}\n${piece}` : piece;
    }
  }
  if (current) parts.push(current);
  return parts;
}

export function getReleaseNotes(version?: string, part = 1) {
  const all = releases();
  if (all.length === 0) {
    return { found: false as const, note: "The changelog is not available." };
  }
  const wanted = version?.trim().replace(/^v/i, "");
  const hit = wanted
    ? (all.find((r) => r.version === wanted) ??
      all.find((r) => r.version.startsWith(`${wanted}.`)))
    : all.find((r) => r.published);
  if (!hit) {
    return {
      found: false as const,
      knownVersions: all.slice(0, 30).map((r) => r.version),
    };
  }
  const parts = splitParts(hit.body, RELEASE_PART_CHARS);
  const index = Math.min(Math.max(Math.trunc(part) || 1, 1), parts.length);
  const unreleased = all.filter((r) => !r.published).map((r) => r.version);
  return {
    found: true as const,
    instanceVersion: APP_VERSION,
    part: index,
    parts: parts.length,
    // One release, as an array, the shape the tool had when it returned two.
    releases: [
      {
        version: hit.version,
        heading: hit.heading,
        published: hit.published,
        notes: parts[index - 1],
      },
    ],
    ...(!hit.published
      ? { note: "This release has not been published yet." }
      : {}),
    ...(index < parts.length
      ? { more: `Pass part ${index + 1} for the rest of this release.` }
      : {}),
    ...(!wanted
      ? {
          olderVersions: all
            .filter((r) => r.published && r.version !== hit.version)
            .slice(0, 30)
            .map((r) => r.version),
          ...(unreleased.length ? { unreleasedVersions: unreleased } : {}),
        }
      : {}),
  };
}

export const KNOWLEDGE_TOOL_NAMES = [
  "search_knowledge",
  "read_knowledge",
  "find_checks",
  "get_check",
  "get_release_notes",
] as const;

const CATEGORIES = Object.keys(CATEGORY_META) as [Category, ...Category[]];

export function buildKnowledgeTools() {
  return {
    search_knowledge: tool({
      description:
        "Search VulnRadar's docs, feature inventory, legal pages or changelog. Returns the best matching pages with a short snippet and a ref, plus the text of the top hit. Use it before answering how-to, where-is, what-does-it-do or policy questions. Write the query as English keywords. Search again with other words before saying VulnRadar cannot do something.",
      inputSchema: z.object({
        query: z.string().trim().min(1).max(300),
        source: z
          .enum(SEARCH_SOURCES)
          .optional()
          .describe(
            "features (what exists and where), docs (how to use and self-host), changelog (releases), legal (terms, privacy).",
          ),
        limit: z.coerce.number().int().min(1).max(SEARCH_MAX_HITS).optional(),
      }),
      execute: async ({ query, source, limit }) =>
        searchKnowledge(query, source, limit),
    }),
    read_knowledge: tool({
      description:
        "Open a page or section found by search_knowledge, using its ref exactly as given. A page ref such as docs/Self-Hosting returns the whole page in parts; pass part to continue.",
      inputSchema: z.object({
        ref: z.string().trim().min(1).max(200),
        part: z.coerce.number().int().min(1).max(MAX_PART).optional(),
      }),
      execute: async ({ ref, part }) => readKnowledge(ref, part),
    }),
    find_checks: tool({
      description:
        "List scanner checks by topic, category or severity, for example cookies, tls or high. Returns id, title, severity, category and guide page. Use get_check for the fix.",
      inputSchema: z.object({
        query: z.string().trim().max(200).optional(),
        category: z.enum(CATEGORIES).optional(),
        severity: z.enum(SEVERITY_ORDER).optional(),
        limit: z.coerce.number().int().min(1).max(FIND_CHECKS_MAX).optional(),
      }),
      execute: async (input) => findChecksTool(input),
    }),
    get_check: tool({
      description:
        "One scanner check by id: what it detects, why it matters, fix steps and code. Also accepts a finding id from a scan, such as hsts-missing--ab12cd34. Returns similar ids when the id is not exact.",
      inputSchema: z.object({
        id: z.string().trim().min(1).max(120),
      }),
      execute: async ({ id }) => getCheck(id),
    }),
    get_release_notes: tool({
      description:
        "Release notes from the changelog. With no version: the latest published release. With a version such as 4.0.0 or 3.9: that release; pass part to continue a long one. Says when a release is not published yet.",
      inputSchema: z.object({
        version: z.string().trim().max(20).optional(),
        part: z.coerce.number().int().min(1).max(MAX_PART).optional(),
      }),
      execute: async ({ version, part }) => getReleaseNotes(version, part),
    }),
  };
}
