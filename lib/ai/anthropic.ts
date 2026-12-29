/**
 * Native Anthropic Messages API adapter.
 *
 * Anthropic's real API is not OpenAI-chat-completions compatible: auth uses
 * an `x-api-key` header (not `Authorization: Bearer`), every request needs
 * an `anthropic-version` header, the endpoint is `/messages` (not
 * `/chat/completions`), the system prompt is a top-level `system` field
 * (not a `role: "system"` message), and streaming uses Anthropic's own SSE
 * event shape (`message_start` / `content_block_start` /
 * `content_block_delta` / ...) instead of OpenAI's
 * `choices[0].delta.content` chunks. This file is the one place that speaks
 * that shape for the one-shot calls (verification, summaries, tags, source
 * review). The chat streams through the AI SDK's Anthropic provider instead
 * (lib/ai/chat/model.ts), which this file used to duplicate by hand.
 */

import { anthropicMessagesBase } from "@/lib/ai/provider";
import {
  minimaxThinksAtMaxEffort,
  type ReasoningEffort,
} from "@/lib/ai/reasoning";

export const ANTHROPIC_VERSION = "2023-06-01";

export interface AnthropicMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AnthropicCallOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  system: string;
  messages: AnthropicMessage[];
  maxTokens: number;
  /**
   * Extended-thinking budget in tokens. Omit or 0 asks for no thinking.
   * Only a token count on models that still take budget_tokens (see
   * anthropicThinkingFields); on the rest it says whether to think at all.
   */
  thinkingBudgetTokens?: number;
  /** How hard to think, for the models that take a level instead of a budget. */
  effort?: ReasoningEffort;
}

export interface AnthropicThinkingFields {
  thinking?:
    | { type: "adaptive" }
    | { type: "disabled" }
    | { type: "enabled"; budget_tokens: number };
  /** Sent as output_config.effort. */
  effort?: ReasoningEffort;
}

/** 5.6 as 506, from "claude-opus-5-6"; null for an id not shaped like that. */
function claudeVersion(id: string): { family: string; version: number } | null {
  const m = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-|$)/.exec(id);
  return m
    ? { family: m[1], version: Number(m[2]) * 100 + Number(m[3] ?? 0) }
    : null;
}

/**
 * What to send about thinking, for this model and this budget (0 or under
 * Anthropic's 1024 floor means "do not think").
 *
 * The models disagree, and a wrong field is a 400 rather than a worse answer:
 *   - Before Claude 4.6: {type: "enabled", budget_tokens}. Off by omission.
 *   - From 4.6 on: {type: "adaptive"}; budget_tokens is refused from 4.7.
 *     Several think unless told {type: "disabled"}, so "off" has to be said.
 *   - Fable, and everything from 5.5 on except Haiku 5.5: "disabled" is
 *     refused too. They always think, and low effort is the least of it.
 *   - MiniMax M4 and M3.1 Flash: the same, and they think at "max" effort
 *     when none is given, which can spend the whole reply on thinking. The
 *     only ones whose level depends on the caller's `effort`.
 *
 * Read from the version in the id rather than a list of ids, because an
 * account can save a model that is not in the catalog. An id that says nothing
 * about its version gets no field at all: every model answers without one.
 */
export function anthropicThinkingFields(
  model: string,
  budgetTokens: number,
  effort: ReasoningEffort = "medium",
): AnthropicThinkingFields {
  const wanted = budgetTokens >= 1024;
  const id = model.toLowerCase();

  if (minimaxThinksAtMaxEffort(id)) {
    return wanted
      ? { thinking: { type: "adaptive" }, effort }
      : { effort: "low" };
  }
  if (id === "minimax-m3" || id === "deepseek-flash") {
    return { thinking: { type: wanted ? "adaptive" : "disabled" } };
  }

  const claude = claudeVersion(id);
  if (!claude) return {};
  if (claude.version < 406) {
    return wanted
      ? { thinking: { type: "enabled", budget_tokens: budgetTokens } }
      : {};
  }
  if (wanted) return { thinking: { type: "adaptive" } };
  const canBeOff =
    claude.family === "haiku"
      ? claude.version === 505
      : claude.version < 505 && /^(opus|sonnet)$/.test(claude.family);
  return canBeOff ? { thinking: { type: "disabled" } } : { effort: "low" };
}

export class AnthropicApiError extends Error {
  constructor(
    public status: number,
    public detail: string,
  ) {
    super(`Anthropic API error ${status}: ${detail}`);
    this.name = "AnthropicApiError";
  }
}

export function buildAnthropicHeaders(apiKey: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "x-api-key": apiKey,
    "anthropic-version": ANTHROPIC_VERSION,
  };
}

export function buildAnthropicBody(
  opts: AnthropicCallOptions,
  stream: boolean,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: opts.model,
    max_tokens: opts.maxTokens,
    system: opts.system,
    messages: opts.messages,
    stream,
  };

  // The budget has to leave room under max_tokens for the answer itself.
  const { thinking, effort } = anthropicThinkingFields(
    opts.model,
    Math.min(opts.thinkingBudgetTokens ?? 0, opts.maxTokens - 256),
    opts.effort,
  );
  if (thinking) body.thinking = thinking;
  if (effort) body.output_config = { effort };

  return body;
}

async function readErrorDetail(res: Response): Promise<string> {
  try {
    const body = await res.json();
    return body?.error?.message ?? JSON.stringify(body);
  } catch {
    try {
      return await res.text();
    } catch {
      return "";
    }
  }
}

/** Real (not estimated) token usage Anthropic reports for one non-streaming call. */
export interface AnthropicUsage {
  inputTokens: number;
  outputTokens: number;
  /** Input read from the prompt cache, which input_tokens leaves out. */
  cachedTokens: number;
}

/**
 * Non-streaming call. Returns the final answer text and, separately, any
 * extended-thinking text the model produced — kept apart rather than
 * inlined, since the caller decides whether that text is worth surfacing.
 * Also returns Anthropic's own reported `usage` (input_tokens/
 * output_tokens). See lib/ai/verify-findings.ts and lib/ai/scan-summary.ts
 * for callers that feed this into lib/billing/ai-usage.ts's recordAiTokens.
 */
export async function callAnthropicMessages(
  opts: AnthropicCallOptions,
  signal?: AbortSignal,
): Promise<{ text: string; thinking: string; usage: AnthropicUsage }> {
  const res = await fetch(`${anthropicMessagesBase(opts.baseUrl)}/messages`, {
    method: "POST",
    headers: buildAnthropicHeaders(opts.apiKey),
    body: JSON.stringify(buildAnthropicBody(opts, false)),
    signal,
  });

  if (!res.ok) {
    throw new AnthropicApiError(res.status, await readErrorDetail(res));
  }

  const data = (await res.json()) as {
    content?: Array<{ type: string; text?: string; thinking?: string }>;
    usage?: {
      input_tokens?: number;
      output_tokens?: number;
      cache_read_input_tokens?: number;
    };
  };
  const blocks = Array.isArray(data.content) ? data.content : [];
  const text = blocks
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("");
  const thinking = blocks
    .filter((b) => b.type === "thinking" && typeof b.thinking === "string")
    .map((b) => b.thinking)
    .join("");
  const usage: AnthropicUsage = {
    inputTokens: data.usage?.input_tokens ?? 0,
    outputTokens: data.usage?.output_tokens ?? 0,
    cachedTokens: data.usage?.cache_read_input_tokens ?? 0,
  };

  return { text, thinking, usage };
}
