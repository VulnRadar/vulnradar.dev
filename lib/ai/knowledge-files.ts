import { readFileSync, existsSync } from "fs";
import { join } from "path";

import {
  APP_URL_PLACEHOLDER,
  operatorPlaceholder,
} from "@/lib/ai/knowledge-tokens.mjs";
import { publicAppUrl } from "@/lib/config/app-url";
import { CONFIG_APP_URL } from "@/lib/config/config-values";
import {
  DISCLAIMER_GOVERNING_LAW,
  OPERATOR,
  TERMS_GOVERNING_LAW,
} from "@/lib/config/operator";

/**
 * Cached reader for the compiled AI knowledge files (lib/ai/*-knowledge.md).
 *
 * These are BUILD ARTIFACTS produced by scripts/knowledge/compile-*-knowledge.mjs and
 * they never change while the process is running, but the old context route
 * used to readFileSync them on every request (the chat's tools read them now,
 * lib/ai/chat/). The changelog file alone is over
 * 700 KB, and a synchronous read of that size blocks the event loop for
 * the whole process, not just the request that asked for it, on a route any
 * signed-in user can hit in a loop.
 *
 * Reading once into module scope is safe here precisely because the files are
 * build output: a new build means a new process, so the cache can never be
 * stale. A miss (file absent, e.g. a deployment that never ran
 * `npm run build:knowledge`) is cached as "" too, so the same missing path is
 * not re-stat'd on every request either.
 *
 * Lives here rather than inline in the route because a Next.js route module may
 * only export its handlers, and the cache needs a reset hook for tests.
 */
const cache = new Map<string, string>();

// The files are committed, so they carry a marker where a page prints this
// instance's URL or names its operator. From the running environment only,
// never the build value.
const OWN_URL = publicAppUrl(undefined, CONFIG_APP_URL);

/** One entry per OPERATOR_EXPRESSIONS, which the legal compiler writes. */
const OPERATOR_TEXT: Record<string, string> = {
  "OPERATOR.party": OPERATOR.party,
  "OPERATOR.partyAtStart": OPERATOR.partyAtStart,
  "OPERATOR.legalParty": OPERATOR.legalParty,
  "OPERATOR.legalParty.toUpperCase()": OPERATOR.legalParty.toUpperCase(),
  "OPERATOR.legalPartyAtStart": OPERATOR.legalPartyAtStart,
  TERMS_GOVERNING_LAW,
  DISCLAIMER_GOVERNING_LAW,
};

export function fillInstanceText(text: string): string {
  let filled = text.replaceAll(APP_URL_PLACEHOLDER, OWN_URL);
  for (const [expression, value] of Object.entries(OPERATOR_TEXT)) {
    // A function, so a "$&" in the operator's name is text and not a pattern.
    filled = filled.replaceAll(operatorPlaceholder(expression), () => value);
  }
  return filled;
}

export function readKnowledgeFile(...segments: string[]): string {
  // turbopackIgnore: the build cannot see which file this is and would trace
  // the whole project for it. The files are committed, and the image copies
  // lib/ whole, so nothing depends on the trace.
  const p = join(/*turbopackIgnore: true*/ process.cwd(), ...segments);
  const cached = cache.get(p);
  if (cached !== undefined) return cached;
  let content = "";
  if (existsSync(p)) {
    try {
      content = fillInstanceText(readFileSync(p, "utf8"));
    } catch {
      content = "";
    }
  }
  cache.set(p, content);
  return content;
}

/** Test-only: clears the in-memory cache between cases. */
export function __resetKnowledgeCacheForTests(): void {
  cache.clear();
}
