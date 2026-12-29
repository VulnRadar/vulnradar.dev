import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import {
  extractReasoningMiddleware,
  wrapLanguageModel,
  type LanguageModel,
  type LanguageModelMiddleware,
} from "ai";

import { anthropicThinkingFields } from "@/lib/ai/anthropic";
import { NOT_LATIN, TRANSLATES_WITH } from "@/lib/ai/translate";
import { anthropicMessagesBase, isAnthropicProvider } from "@/lib/ai/provider";
import {
  resolveAnthropicThinkingBudget,
  resolveOpenAiCompatReasoningExtras,
  resolveOpenAiReasoningEffort,
} from "@/lib/ai/reasoning";
import { openRouterAttributionHeaders } from "@/lib/ai/transport";
import { maskSecrets, maskStrings } from "@/lib/scanner/mask-secrets.mjs";

export interface ChatModelConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  maxTokens: number;
  /** Ask the model to reason before answering. The reasoning itself is never
   *  sent to the reader either way; this only decides whether it happens. */
  reasoning: boolean;
}

export interface ResolvedChatModel {
  model: LanguageModel;
  providerOptions: Record<string, Record<string, unknown>>;
  /** The thinking level this sends, for the call log. */
  level: string | null;
}

/**
 * Merge extra top-level fields into an OpenAI-compatible request body.
 *
 * resolveOpenAiCompatReasoningExtras is the one answer to "does this model
 * reason and how is that asked for" for every AI call in the app. Splicing it
 * into the body keeps that one answer, rather than a second copy expressed as
 * SDK options that could drift from it.
 */
function fetchWithExtraBody(extra: Record<string, unknown>): typeof fetch {
  return async (input, init) => {
    if (init?.body && typeof init.body === "string") {
      try {
        const body = JSON.parse(init.body) as Record<string, unknown>;
        return fetch(input, {
          ...init,
          body: JSON.stringify({ ...body, ...extra }),
        });
      } catch {
        // Not JSON: send it as it was.
      }
    }
    return fetch(input, init);
  };
}

/**
 * Masks passwords, keys and tokens in everything the chat sends, tool results
 * included, on every step. The other AI calls do this in transport.ts.
 *
 * A reasoning part goes back exactly as it came: Anthropic signs it, and
 * refuses the conversation when a signed part has changed.
 */
export const maskOutgoing: LanguageModelMiddleware = {
  transformParams: async ({ params }) => ({
    ...params,
    prompt: params.prompt.map((message) =>
      message.role === "system"
        ? { ...message, content: maskSecrets(message.content) }
        : {
            ...message,
            content: message.content.map((part) => {
              if (part.type === "text")
                return { ...part, text: maskSecrets(part.text) };
              if (part.type === "tool-call")
                return { ...part, input: maskStrings(part.input) };
              if (part.type === "tool-result")
                return { ...part, output: maskStrings(part.output) };
              return part;
            }),
          },
    ) as typeof params.prompt,
  }),
};

/** Applied in this order: masked on the way out, reasoning split coming back. */
const MIDDLEWARE = [
  maskOutgoing,
  extractReasoningMiddleware({ tagName: "think" }),
];

/** Accented letters and marks that English is rarely written with. */
const NOT_ENGLISH_LATIN = /[¿¡ßäöüàâãáçèêëéìîïíñòôõóùûúœ]/i;

/**
 * The model that answers one conversation. MiniMax M3.1 Flash mixes Chinese
 * words into other languages (see translate.ts), so a conversation that is not
 * in English goes to M4. `earlier` is the model that already replied in this
 * conversation: it stays, which keeps the provider's prompt cache warm.
 */
// shortcut: Spanish, French, German or Portuguese typed without one accent on
// an English site reads as English; use a real language detector if that shows.
export function conversationModel(input: {
  configured: string;
  earlier: string | null;
  locale: string;
  firstMessage: string;
}): string {
  const { configured, earlier, locale, firstMessage } = input;
  const steady = TRANSLATES_WITH[configured];
  if (!steady) return configured;
  if (earlier === steady || earlier === configured) return earlier;
  const english =
    locale === "en" &&
    firstMessage.search(NOT_LATIN) === -1 &&
    !NOT_ENGLISH_LATIN.test(firstMessage);
  return english ? configured : steady;
}

/**
 * The model for one chat request, behind the reasoning extractor.
 *
 * Reasoning reaches this route three ways: Anthropic's thinking blocks, an
 * OpenAI-compatible reasoning field, and models that write it inline as
 * <think>...</think> in the answer text (MiniMax-M2, DeepSeek-R1, QwQ). The
 * first two already arrive as separate reasoning parts. The middleware moves
 * the third out of the text the same way, so the route can drop every
 * reasoning part in one place and the answer the reader sees is only the
 * answer.
 */
export function resolveChatModel(cfg: ChatModelConfig): ResolvedChatModel {
  if (isAnthropicProvider(cfg.baseUrl)) {
    const anthropic = createAnthropic({
      baseURL: anthropicMessagesBase(cfg.baseUrl),
      apiKey: cfg.apiKey,
    });
    const { thinking, effort } = anthropicThinkingFields(
      cfg.model,
      cfg.reasoning ? resolveAnthropicThinkingBudget(cfg.maxTokens) : 0,
      resolveOpenAiReasoningEffort(cfg.model, "chat") ?? undefined,
    );
    const options: Record<string, unknown> = {
      ...(thinking && {
        // The SDK spells the one field that carries a number in camelCase.
        thinking:
          thinking.type === "enabled"
            ? { type: "enabled", budgetTokens: thinking.budget_tokens }
            : thinking,
      }),
      ...(effort && { effort }),
    };
    return {
      model: wrapLanguageModel({
        model: anthropic(cfg.model),
        middleware: MIDDLEWARE,
      }),
      providerOptions: Object.keys(options).length
        ? { anthropic: options }
        : {},
      level: effort ?? thinking?.type ?? null,
    };
  }

  const extras = resolveOpenAiCompatReasoningExtras(
    cfg.model,
    cfg.reasoning && "chat",
  );
  const openai = createOpenAI({
    baseURL: cfg.baseUrl,
    // Ollama and LM Studio take no key; the SDK insists on a string.
    apiKey: cfg.apiKey || "not-needed",
    headers: openRouterAttributionHeaders(cfg.baseUrl),
    ...(Object.keys(extras).length
      ? { fetch: fetchWithExtraBody(extras) }
      : {}),
  });
  return {
    // .chat(): /chat/completions, the one surface every OpenAI-compatible
    // endpoint implements. The default would be OpenAI's Responses API.
    model: wrapLanguageModel({
      model: openai.chat(cfg.model),
      middleware: MIDDLEWARE,
    }),
    providerOptions: {},
    level: extras.reasoning_effort ?? null,
  };
}
