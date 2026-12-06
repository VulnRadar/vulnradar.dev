/**
 * AI-generated auto-tag suggestions: the "AI generates a tag immediately
 * per-scan for cases the static rules miss" half of the layered auto-tag
 * design. The other half is a person, not this module: an admin watches the
 * AI tags that keep recurring in Admin > Engine Feedback > AI Tag Candidates
 * and can turn one into a row of `promoted_auto_tag_rules`. From then on
 * lib/tags/auto-tags.ts matches it alongside the built-in rules as a plain
 * lookup with no AI call, until an admin removes it again from "Promoted
 * rules". Nothing here promotes anything, and a suggestion that never recurs
 * never becomes a rule.
 *
 * Triggered from exactly one place: lib/tags/auto-tags.ts's
 * maybeSuggestAiTag, which only calls generateAutoTagSuggestions when
 * computeAutoTags' result for a scan was EXACTLY ["Needs Hardening"] -- a
 * scan with real findings that matched none of the ~50 hardcoded rules
 * (see that file's own header comment for why "Needs Hardening" exists at
 * all). Every caller of that trigger is fire-and-forget, kicked off only
 * after the scan's own completion has already committed and is visible to
 * a polling client -- this module's own call is never on any critical
 * path, so it can be as slow or as unavailable as the configured AI
 * provider happens to be without affecting scan completion at all.
 *
 * Provider resolution is identical to lib/ai/scan-summary.ts and
 * lib/ai/verify-findings.ts on purpose (same resolveUserEndpoint/
 * resolveServerEndpoint precedence: a user's own AI key first, VulnRadar's
 * server default otherwise), reused directly rather than reimplemented.
 * Degrades to a silent no-op (empty array, never a thrown error) at every
 * failure point: no AI endpoint configured anywhere (common on a
 * self-hosted instance with no AI_BASE_URL/AI_API_KEY set), the user has
 * disabled AI in their own settings, the provider call errors or times
 * out, or the response doesn't parse into anything usable. The caller
 * already has "Needs Hardening" saved as a real tag by the time this runs,
 * so there is nothing for a user to lose if this never produces anything.
 *
 * Token/cost accounting: FREE, same bucket as AI chat (app/api/v3/ai/chat)
 * and AI scan summaries (lib/ai/scan-summary.ts) -- NOT metered against
 * checkAiUsageQuota's aiTokensPerWindow cap, unlike AI finding verification
 * (lib/ai/verify-findings.ts) or GitHub repo AI code review, which stay
 * metered because their input is a whole finding's evidence or a whole
 * repository and their per-call cost varies widely. This call's prompt is
 * fixed-shape and small by construction (a capped list of finding
 * titles/categories/severities, never full evidence -- see buildPrompt
 * below) and its output is capped to two short tag names, putting its real
 * cost well below a single AI chat turn, the precedent scan-summary.ts's
 * own "free" classification already set for a call this cheap. Usage is
 * still recorded via recordAiTokens (skipped for a bring-your-own-key user,
 * same as every other AI feature) purely for admin cost visibility -- it
 * never gates or blocks this call.
 */

import type { Vulnerability, Severity } from "@/lib/scanner/types";
import {
  resolveEndpointFor,
  isUnreadableAiKey,
  type AiEndpoint,
} from "./verify-findings";
import { visibleText } from "./think-parser";
import { postChatCompletion } from "@/lib/ai/transport";
import { logSafeError, logValue } from "@/lib/logging/log-value";
import { callWillReason, resolveAiCallTimeoutMs } from "@/lib/ai/reasoning";
import { APP_NAME, SEVERITY_PRIORITY } from "@/lib/config/constants";
import { getSettings } from "@/lib/config/runtime-config";
import { CONFIG_MAX_TAG_LENGTH } from "@/lib/config/config-values";
import { checkAiUsageQuota, recordAiTokens } from "@/lib/billing/ai-usage";
import { isAiDisabledForUser } from "@/lib/ai/user-ai-config";

const MIN_TAG_LENGTH = 3;
/**
 * Fallback only. The real cap is the admin-editable MAX_TAG_LENGTH setting,
 * threaded through sanitizeAiTagSuggestions below, and this is what a caller
 * that passes nothing gets.
 *
 * It was a hardcoded 40 while the column's actual cap is 30, and the admin
 * promote-a-tag route carried a third copy at 50. Three limits on one
 * scan_tags.tag column: an AI suggestion between 31 and 40 characters passed
 * this filter and then failed the insert.
 */
const DEFAULT_MAX_TAG_LENGTH = CONFIG_MAX_TAG_LENGTH;
const MAX_TAG_WORDS = 6;

/**
 * The least output a call that reasons is given. AI_AUTOTAG_MAX_TOKENS is
 * sized for two short tag names, and a reasoning model spends its thinking
 * out of the same allowance: at 120 it ran out mid-thought and answered with
 * nothing, or with an unclosed <think> whose lines were read as tags.
 */
const REASONING_MIN_OUTPUT_TOKENS = 2048;

/** Letters, digits, spaces, and a narrow set of punctuation a real tag name might legitimately contain (e.g. "DNS/Email Hygiene Gaps"). Nothing else survives into a scan_tags row. */
const VALID_TAG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 /&-]*$/;

/**
 * Auxiliary/copula verbs. A real short tag name ("Weak TLS Cipher Suite",
 * "Sensitive Data in URL") is a noun phrase and essentially never contains a
 * finite verb; a model that ignores the "no explanation" instruction and
 * writes a genuine sentence fragment instead ("One is about weak TLS", "The
 * security posture is fine", "Two are about modern CSP/COEP directives")
 * almost always uses one. Checked ANYWHERE in the line (not just word 1),
 * since the fragment's subject varies ("One is", "Overall this has weak
 * headers"). Every other check in sanitizeAiTagSuggestions (length,
 * character set, word count) still passes a fragment like that, since none
 * of these words are banned punctuation -- this is the check that actually
 * catches "is this a tag or a sentence". Deliberately excludes plain
 * articles/pronouns/number-words: those alone are common in legitimate noun
 * phrases too ("A Reasonable Tag Name"), so banning them anywhere would
 * reject far more real tags than fragments.
 */
const AUXILIARY_VERBS = new Set([
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "has",
  "have",
  "had",
  "do",
  "does",
  "did",
  "will",
  "would",
  "can",
  "could",
  "should",
  "must",
  "may",
  "might",
]);

/**
 * Articles/pronouns/number-words that are fine inside a multi-word tag
 * ("A Reasonable Tag Name") but are themselves a whole sentence fragment's
 * subject when they're the ENTIRE tag on their own (a bare "The" reaching
 * scan_tags, the other real production example alongside "One is").
 */
const BARE_FRAGMENT_WORDS = new Set([
  "the",
  "a",
  "an",
  "it",
  "this",
  "that",
  "these",
  "those",
  "they",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
]);

const SYSTEM_PROMPT = `You are ${APP_NAME}'s auto-tag suggester. You are given one completed vulnerability scan's findings that did NOT match any of the product's ~50 built-in tagging rules -- only each finding's title, category, and severity, never full evidence.

Produce 1 to 2 short tag names that name the SPECIFIC security concept these findings share, in the same style as tags this product already uses: "Weak TLS Cipher Suite", "Cookie Missing SameSite", "Missing Rate Limiting", "Sensitive Data in URL". Rules for each tag name:
- 2 to 4 words, Title Case.
- Name the concept, not the fix and not the severity ("DNS Email Hygiene Gaps" is good; "Fix Your DNS" and "Medium Risk Issue" are not).
- No generic filler word alone as the whole tag ("Security Issue", "Risk Found").
- Only letters, digits, spaces, hyphens, ampersands, and slashes -- no quotes, no punctuation like periods or colons, no markdown.
- Do not repeat a tag this product already has reserved -- avoid these exact phrases: "Clean", "Critical Exposure", "Needs Hardening".

If the findings given to you don't share any coherent, nameable concept, return fewer tags (even zero) rather than inventing a weak one.

Return ONLY the tag names, one per line, nothing else -- no numbering, no bullets, no preamble, no explanation.`;

/** Worst first, so the prompt spends its finding budget on what matters. An
 *  unrecognised severity ranks below info rather than above critical, which is
 *  what the local table this replaced achieved with its own inverted
 *  convention and a `?? 5` fallback. ref: AUDIT-013#dup-02 */
function severityRank(s: Severity): number {
  return SEVERITY_PRIORITY[s] ?? 0;
}

function buildPrompt(
  findings: Vulnerability[],
  topFindingsLimit: number,
): string {
  const lines = [...findings]
    .sort((a, b) => severityRank(b.severity) - severityRank(a.severity))
    .slice(0, topFindingsLimit)
    .map((f) => `- [${f.severity}] ${f.category}: ${f.title}`)
    .join("\n");

  const omitted = findings.length - Math.min(findings.length, topFindingsLimit);

  return `findings${omitted > 0 ? ` (top ${topFindingsLimit} of ${findings.length} total, ${omitted} more not shown)` : ""}:
${lines || "(none)"}`;
}

/** Strips a leading list marker ("- ", "1. ", "* ") a model sometimes adds despite being told not to number its output. */
function stripListMarker(line: string): string {
  return line.replace(/^[-*•]\s+/, "").replace(/^\d+[.)]\s+/, "");
}

const RESERVED_TAGS = new Set([
  "clean",
  "critical exposure",
  "needs hardening",
]);

/**
 * Turns raw model output into a validated, deduplicated list of at most
 * `maxSuggestions` tag strings. This is the one place untrusted model text
 * becomes a value that renders as a UI chip, so every line is checked for
 * length, character set, and word count before it survives -- a line that
 * fails any check is dropped, never truncated-and-kept (a truncated tag
 * reads as a bug, not a feature).
 */
export function sanitizeAiTagSuggestions(
  text: string,
  maxSuggestions: number = 2,
  maxTagLength: number = DEFAULT_MAX_TAG_LENGTH,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  // Lines of reasoning are shaped like tags often enough to pass every check
  // below, so they are removed first, and a reply that is only reasoning
  // gives no tags.
  for (const rawLine of visibleText(text).split(/\r?\n/)) {
    if (out.length >= maxSuggestions) break;

    const clean = stripListMarker(rawLine).replace(/["'`]/g, "").trim();
    if (clean.length < MIN_TAG_LENGTH || clean.length > maxTagLength) continue;
    if (!VALID_TAG_PATTERN.test(clean)) continue;
    const words = clean.split(/\s+/);
    if (words.length > MAX_TAG_WORDS) continue;
    if (words.some((w) => AUXILIARY_VERBS.has(w.toLowerCase()))) continue;
    if (words.length === 1 && BARE_FRAGMENT_WORDS.has(words[0].toLowerCase()))
      continue;

    const key = clean.toLowerCase();
    if (RESERVED_TAGS.has(key) || seen.has(key)) continue;

    seen.add(key);
    out.push(clean);
  }

  return out;
}

interface CallResult {
  suggestions: string[];
  tokensUsed: number;
}

async function callSuggestionModel(
  endpoint: AiEndpoint,
  prompt: string,
  maxOutputTokens: number,
  maxSuggestions: number,
  maxTagLength: number,
  signal: AbortSignal,
): Promise<CallResult> {
  // The caller's timeout already stretches for a model that reasons, and
  // resolveAiCallTimeoutMs decides that with the same rules the transport
  // uses to decide what to send. When this request left the field out, the
  // allowance was granted for thinking it never asked for: the Anthropic
  // branch got a thinking budget, the OpenAI-compatible one got the long
  // timeout and answered as fast as it ever had. Asking for it also means an
  // endpoint can refuse it, which the transport answers with one retry
  // instead of a lost suggestion.
  const res = await postChatCompletion(endpoint, {
    system: SYSTEM_PROMPT,
    prompt,
    maxTokens: maxOutputTokens,
    reasoning: "summary",
    scope: "AI-AUTO-TAG-SUGGEST",
    signal,
  });

  if (!res.ok) {
    console.error(
      `[AI-AUTO-TAG-SUGGEST] HTTP ${res.status} from ${logValue(endpoint.baseUrl)}: ${logValue(res.detail, 300)}`,
    );
    return { suggestions: [], tokensUsed: 0 };
  }

  return {
    suggestions: sanitizeAiTagSuggestions(
      res.text,
      maxSuggestions,
      maxTagLength,
    ),
    tokensUsed: res.tokensUsed,
  };
}

/**
 * Generates 0-2 specific tag names for a scan whose findings matched none
 * of lib/tags/auto-tags.ts's hardcoded rules. Never throws: every failure
 * path (AI disabled for this user, no endpoint configured, provider error,
 * timeout, unparseable response) resolves to an empty array instead.
 */
export async function generateAutoTagSuggestions(
  findings: Vulnerability[],
  userId: number,
): Promise<string[]> {
  if (findings.length === 0) return [];

  try {
    // A failed read rejects into the catch below, which returns no
    // suggestions: a switched-off account is never sent to the model because
    // the setting could not be read.
    if (await isAiDisabledForUser(userId)) return [];

    const endpoint = await resolveEndpointFor(userId);
    // A saved key that does not decrypt gets no tags rather than the
    // instance's AI reading this user's scan.
    if (!endpoint || isUnreadableAiKey(endpoint)) return [];

    // Reused only for its usingOwnAi resolution (same account-level "does
    // this user have their own AI key" fact every AI feature in this app
    // resolves through) -- .allowed is never checked, matching
    // generateScanSummary's own "free" call: this never blocks on quota.
    const { usingOwnAi } = await checkAiUsageQuota(userId);
    const {
      AI_AUTOTAG_CALL_TIMEOUT_MS: baseCallTimeoutMs,
      AI_REASONING_TIMEOUT_MULTIPLIER: reasoningTimeoutMultiplier,
      AI_AUTOTAG_MAX_TOKENS: maxOutputTokens,
      AI_AUTOTAG_TOP_FINDINGS_LIMIT: topFindingsLimit,
      AI_AUTOTAG_MAX_SUGGESTIONS: maxSuggestions,
      MAX_TAG_LENGTH: maxTagLength,
    } = await getSettings([
      "AI_AUTOTAG_CALL_TIMEOUT_MS",
      "AI_REASONING_TIMEOUT_MULTIPLIER",
      "AI_AUTOTAG_MAX_TOKENS",
      "AI_AUTOTAG_TOP_FINDINGS_LIMIT",
      "AI_AUTOTAG_MAX_SUGGESTIONS",
      "MAX_TAG_LENGTH",
    ] as const);
    const prompt = buildPrompt(findings, topFindingsLimit);
    const controller = new AbortController();
    // 12s was the tightest ceiling in the app and the one a reasoning model
    // is least able to meet: a tag suggestion that overruns simply never
    // appears, with nothing logged to say why.
    const callTimeoutMs = resolveAiCallTimeoutMs(
      endpoint.baseUrl,
      endpoint.model,
      "summary",
      baseCallTimeoutMs,
      reasoningTimeoutMultiplier,
    );
    const timer = setTimeout(() => controller.abort(), callTimeoutMs);

    try {
      const { suggestions, tokensUsed } = await callSuggestionModel(
        endpoint,
        prompt,
        callWillReason(endpoint.baseUrl, endpoint.model, "summary")
          ? Math.max(maxOutputTokens, REASONING_MIN_OUTPUT_TOKENS)
          : maxOutputTokens,
        maxSuggestions,
        maxTagLength,
        controller.signal,
      );
      if (tokensUsed > 0 && !usingOwnAi) {
        try {
          // Recorded for admin cost visibility, never charged. This runs on its
          // own after a scan with no user action, so charging for it took money
          // for something the user did not ask for and could not see.
          // Its own kind, so it never counts against the verification
          // allowance either.
          await recordAiTokens(userId, tokensUsed, undefined, false, "tag");
        } catch (err) {
          console.error(
            "[AI-AUTO-TAG-SUGGEST] Failed to record token usage (non-fatal):",
            err instanceof Error ? err.message : err,
          );
        }
      }
      return suggestions;
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    // The endpoint can be a user's own, and a 200 that is not JSON throws a
    // SyntaxError quoting its body.
    console.error(
      "[AI-AUTO-TAG-SUGGEST] generateAutoTagSuggestions failed (non-fatal):",
      logSafeError(err, 300),
    );
    return [];
  }
}
