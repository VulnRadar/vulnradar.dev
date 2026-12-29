import { isAnthropicProvider } from "./provider";
import { logValue } from "@/lib/logging/log-value";

/**
 * Whether a model reasons before it answers, and what this app sends to ask
 * for it.
 *
 * - Anthropic-shaped endpoints: a `thinking` field, chosen per model by
 *   anthropicThinkingFields (lib/ai/anthropic.ts).
 * - OpenAI-compatible endpoints: `reasoning_effort`, for the models below that
 *   take it. Chat Completions does not return the reasoning text, so the field
 *   only controls how hard the model thinks.
 * - Models that reason unasked and take no field we can rely on. Those that
 *   write it inline as <think>...</think> have it stripped by the chat
 *   (lib/ai/chat/model.ts) and ignored by the one-shot callers.
 */

export type OpenAiCompatExtras = {
  reasoning_effort?: "low" | "medium" | "high";
};

/**
 * The reasoning field to merge into an OpenAI-COMPATIBLE request body, or
 * nothing. `false` is a call that must not think.
 *
 * One function for every caller, so "does this model reason, and how hard" has
 * a single answer. It is decided by the MODEL and not by the host: that is
 * what decides whether the field is accepted, and it is the only thing that
 * holds for a model reached through a gateway.
 */
export function resolveOpenAiCompatReasoningExtras(
  model: string,
  purpose: ReasoningPurpose | false = "chat",
): OpenAiCompatExtras {
  if (!purpose) {
    return minimaxThinksAtMaxEffort(model) ? { reasoning_effort: "low" } : {};
  }
  const effort = resolveOpenAiReasoningEffort(model, purpose);
  return effort ? { reasoning_effort: effort } : {};
}

/**
 * MiniMax M4 and M3.1 Flash cannot be told not to think, and think at "max"
 * effort when the request does not say, so saying nothing is the most
 * expensive request there is. "minimax/" is OpenRouter's name for them.
 */
export function minimaxThinksAtMaxEffort(model: string): boolean {
  return /^(minimax\/)?minimax-(m4|m3\.1)/i.test(model);
}

/**
 * Anthropic's thinking budget must be >=1024 tokens once enabled, and must
 * leave room under max_tokens for the visible answer. Scaled off the call's
 * own max_tokens rather than a fixed number so it stays sensible whether
 * it's a quick chat reply or a verification call with a larger budget.
 * Returns 0 when max_tokens is too small to fit a useful thinking budget —
 * callers treat 0 as "don't request thinking".
 */
export function resolveAnthropicThinkingBudget(maxTokens: number): number {
  const budget = Math.floor(maxTokens * 0.5);
  if (budget < 1024) return 0;
  return Math.min(budget, maxTokens - 256);
}

/**
 * The `reasoning_effort` value to send to an OpenAI-COMPATIBLE endpoint, or
 * null for a model that does not take the parameter.
 *
 * Reasoning used to be requested only on the Anthropic path, because that is
 * where this codebase first needed it. The effect was that every other
 * provider answered cold, including models built specifically to think:
 * GPT-5, the o-series and Gemini 3 all expose reasoning through this exact
 * field, and a verification verdict made without it is a snap judgement on a
 * question that deserves better.
 *
 * The allowlist is deliberate rather than a catch-all. A strict endpoint
 * rejects an unknown body field with a 400, so guessing would break working
 * configurations; callers additionally retry once without the field if a
 * request is refused for it, which covers a model we get wrong here (never
 * for minimaxThinksAtMaxEffort, whose default is the most thinking there is).
 *
 * "verify" asks for a lot of reasoning, because a wrong verdict is shown to
 * the user as a judgement about their security. MiniMax gets medium for it and
 * high only for "hard", a finding the scanner itself is unsure of and that
 * matters most: it is the model our own instance runs, and high on every
 * finding spent the plan without better verdicts. "summary" asks for little:
 * it restates findings that have already been decided.
 */
export type ReasoningPurpose = "verify" | "hard" | "summary" | "chat";

export type ReasoningEffort = "low" | "medium" | "high";

/** Take reasoning_effort at low, medium and high, by the provider's own docs. */
const TAKES_REASONING_EFFORT = [
  /^gpt-[56]/,
  /^gpt-oss-\d/,
  /^o[1-9](-|$)/,
  /^gemini-(2\.5|3|4|helium)/,
  // Not 4.20, which comes as separate reasoning and non-reasoning models.
  /^grok-4\.[3-9]/,
  /^mistral-large-(4|latest)/,
  /^qwen3\.8-27b/,
  /^glm-5\.3$/,
  // DeepSeek's own names for its two models. It has no "medium".
  /^deepseek-(flash|v4-pro)$/,
];

/** The id without the vendor a gateway puts before it ("openai/gpt-5.4"). */
function bareModelId(model: string): string {
  return model.toLowerCase().split("/").pop() ?? "";
}

export function resolveOpenAiReasoningEffort(
  model: string,
  purpose: ReasoningPurpose,
): ReasoningEffort | null {
  const id = bareModelId(model);
  const reasons =
    TAKES_REASONING_EFFORT.some((family) => family.test(id)) ||
    minimaxThinksAtMaxEffort(model) ||
    // Claude through OpenRouter, which turns the field into a thinking field.
    /^anthropic\/claude-[a-z]+-(4\.[6-9]|[5-9])/i.test(model);
  if (!reasons) return null;
  if (purpose === "hard") return "high";
  if (purpose === "verify") {
    return minimaxThinksAtMaxEffort(model) ? "medium" : "high";
  }
  if (purpose === "summary") return "low";
  // Chat sits between the two: a support answer benefits from some thought,
  // but the reply streams to someone watching it appear.
  return id.startsWith("deepseek-") ? null : "medium";
}

/**
 * Models that reason on every request whether or not they are asked, and are
 * not sent anything about it: they take no such field, or their provider does
 * not say which values it takes.
 *
 * These are NOT a gap in the wiring, they are the opposite: sending
 * reasoning_effort to one is at best ignored and at worst a 400. The list
 * exists so that "this model thinks" and "this app asks it to think" can be
 * told apart, which is what the catalog's supportsThinking flag is checked
 * against, and so that these calls get a reasoning model's time and tokens.
 */
const ALWAYS_REASONS =
  /^(deepseek-(reasoner|flash|v4)|kimi-k3|(zai-)?glm-5|minimax-m3|qwen3\.5-9b|grok-4\.20-\d+-reasoning)/;

export function modelReasonsWithoutRequest(model: string): boolean {
  return ALWAYS_REASONS.test(bareModelId(model));
}

/**
 * The least output a call that reasons is given. A reasoning model spends its
 * thinking out of the same allowance as its answer, so a cap sized for a few
 * words (a tag, a language code) runs out mid-thought and answers nothing.
 */
export const REASONING_MIN_OUTPUT_TOKENS = 2048;

/**
 * Whether this call will actually spend time reasoning before it answers.
 *
 * Three different mechanisms end up in the same place: an Anthropic-shaped
 * request carrying a thinking budget, an OpenAI-compatible request carrying
 * reasoning_effort, and a model that reasons on every request whether asked
 * or not. A timeout has to care about the outcome, not which of the three
 * produced it.
 */
export function callWillReason(
  baseUrl: string | null,
  model: string,
  purpose: ReasoningPurpose,
): boolean {
  if (isAnthropicProvider(baseUrl)) return true;
  if (modelReasonsWithoutRequest(model)) return true;
  return (
    Object.keys(resolveOpenAiCompatReasoningExtras(model, purpose)).length > 0
  );
}

/**
 * How long to wait for one AI call, given what that call is about to do.
 *
 * Every AI timeout in this app was a single fixed number chosen against a
 * fast, non-reasoning model, because that is what the managed deployment ran.
 * A reasoning model spends most of its wall clock before the first visible
 * token, so those ceilings cut it off mid-thought, and each surface fails
 * differently and quietly: a verification finding lands as "no verdict"
 * rather than "uncertain", a summary is dropped, a tag suggestion never
 * appears. Nothing errors, so the only symptom is output that got thinner
 * after someone changed the model.
 *
 * The multiplier applies to whatever the admin has configured rather than
 * replacing it, so the fast-model number stays the number an operator tuned,
 * and the reasoning allowance moves with it.
 */
export function resolveAiCallTimeoutMs(
  baseUrl: string | null,
  model: string,
  purpose: ReasoningPurpose,
  configuredMs: number,
  multiplier: number,
): number {
  return callWillReason(baseUrl, model, purpose)
    ? Math.round(configuredMs * multiplier)
    : configuredMs;
}

const reasoningRefusals = new Set<string>();

/**
 * Log, once per process and model, that an endpoint refused the reasoning
 * field. Every caller then retries without it, which works, so the refusal is
 * a standing fact about the configuration rather than an event: logged on
 * every call it was one error row per finding verified, per scan summarised
 * and per repository reviewed, for as long as the model stayed configured.
 */
export function noteReasoningRefusal(scope: string, model: string): void {
  if (reasoningRefusals.has(model)) return;
  reasoningRefusals.add(model);
  console.error(
    `[${scope}] ${logValue(model)} refused reasoning_effort; retrying without it (logged once per process).`,
  );
}
