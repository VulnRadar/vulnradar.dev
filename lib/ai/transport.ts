/**
 * The request half of every one-shot AI call: which URL, which headers, which
 * body, what to do when the endpoint refuses the reasoning field, and where
 * the answer and the token count are in the response.
 *
 * Five modules (verification, scan summaries, tag suggestions, repository
 * review, short completions) each carried their own copy of that. The copies
 * had drifted: the tag suggester sent the reasoning field but, unlike
 * verification, summaries and repository review, did not post again when an
 * endpoint refused it, and the error line differed in all of them. A new
 * gateway header or provider quirk had to be added five times, and a missed
 * copy failed quietly, as an answer that never arrived.
 *
 * This is deliberately only the request. It does not build prompts, parse what
 * the model wrote, log a failure or decide what a failure means, because that
 * differs per caller and the difference is the point: verification reads a 429
 * as "stop the whole pass" and a 401 as "the key is wrong", a tag suggestion
 * reads both as "no tags this time". So an HTTP failure comes back as a value
 * ({ ok: false, status, detail }) for the caller to read, and the Anthropic
 * adapter's thrown error is turned into the same value. A request that got no
 * answer at all (no network, the caller's AbortSignal) still throws, which is
 * what every caller's own try/catch already expects.
 *
 * The chat does not come through here: it streams through the AI SDK
 * (lib/ai/chat/model.ts) and takes only the OpenRouter headers from this file.
 */

import { APP_NAME, APP_URL } from "@/lib/config/constants";
import {
  AnthropicApiError,
  anthropicThinkingFields,
  callAnthropicMessages,
} from "@/lib/ai/anthropic";
import { logAiCall, type AiCallUsage } from "@/lib/ai/call-log";
import { isAnthropicProvider } from "@/lib/ai/provider";
import {
  featureOfScope,
  isInstanceEndpoint,
  recordProviderFailure,
} from "@/lib/ai/provider-failure";
import { logValue } from "@/lib/logging/log-value";
import { maskSecrets } from "@/lib/scanner/mask-secrets.mjs";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import {
  minimaxThinksAtMaxEffort,
  noteReasoningRefusal,
  resolveAnthropicThinkingBudget,
  resolveOpenAiCompatReasoningExtras,
  resolveOpenAiReasoningEffort,
  type ReasoningPurpose,
} from "@/lib/ai/reasoning";

/** Where a call goes and as whom: an instance-wide endpoint or a user's own. */
export interface AiEndpoint {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface ChatCompletionRequest {
  system: string;
  prompt: string;
  maxTokens: number;
  /**
   * How hard the model should think before it answers, named by what the call
   * is for ("hard" asks for the most, "summary" for little), or false for a
   * call that must not think at all, such as a translation that is sent to a
   * customer as written. The purpose decides what goes on the wire:
   * reasoning_effort for an OpenAI-compatible endpoint, a thinking field for
   * an Anthropic-shaped one. A model that takes neither is sent neither.
   */
  reasoning: ReasoningPurpose | false;
  /**
   * Anthropic extended-thinking budget in tokens, for an Anthropic-shaped
   * endpoint only. Left out, it is derived from maxTokens when reasoning is on
   * and is zero when it is off; 0 asks for no thinking at all.
   */
  thinkingBudget?: number;
  signal?: AbortSignal;
  /**
   * Names the feature in the call log and in the notice that an endpoint
   * refused the reasoning field, for example "AI-VERIFY".
   */
  scope?: string;
}

export type ChatCompletionResult =
  | {
      ok: true;
      /** The model's reply as sent, "" when the response carried none. Reasoning is not removed here. */
      text: string;
      /** Real tokens the provider reported, 0 when it reported none. */
      tokensUsed: number;
    }
  | {
      ok: false;
      status: number;
      /** What the endpoint said, untruncated. "" when the body could not be read. */
      detail: string;
    };

/**
 * The headers that tell OpenRouter which application a request belongs to, and
 * nothing for any other host.
 *
 * They identify THIS deployment, not the SaaS: APP_URL resolves
 * NEXT_PUBLIC_APP_URL first, so a self-hoster's AI spend is not attributed to
 * vulnradar.dev by a hardcoded fallback. The host is compared exactly, so a
 * lookalike such as openrouter.ai.example.com gets nothing.
 */
export function openRouterAttributionHeaders(
  baseUrl: string,
): Record<string, string> {
  try {
    if (new URL(baseUrl).hostname.toLowerCase() === "openrouter.ai") {
      return { "HTTP-Referer": APP_URL, "X-Title": APP_NAME };
    }
  } catch {
    // An unparseable base URL fails at request time with a clearer error.
  }
  return {};
}

async function readText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return "";
  }
}

function logCall(
  request: ChatCompletionRequest,
  endpoint: AiEndpoint,
  level: string | null,
  usage: AiCallUsage,
): void {
  logAiCall(request.scope ?? "AI", endpoint.model, level, usage);
}

/** Models that have refused the thinking field this process, so it is logged once. */
const thinkingRefusals = globalSingleton(
  "vulnradar.ai-transport.thinkingRefusals",
  () => new Set<string>(),
);

/** Anthropic-shaped endpoints (Claude itself, and providers' /anthropic paths). */
async function postToMessagesApi(
  endpoint: AiEndpoint,
  request: ChatCompletionRequest,
): Promise<ChatCompletionResult> {
  const thinkingBudget =
    request.thinkingBudget ??
    (request.reasoning ? resolveAnthropicThinkingBudget(request.maxTokens) : 0);
  const effort =
    (request.reasoning &&
      resolveOpenAiReasoningEffort(endpoint.model, request.reasoning)) ||
    undefined;
  const post = (thinkingBudgetTokens: number) =>
    callAnthropicMessages(
      {
        baseUrl: endpoint.baseUrl,
        apiKey: endpoint.apiKey,
        model: endpoint.model,
        system: request.system,
        messages: [{ role: "user", content: request.prompt }],
        maxTokens: request.maxTokens,
        thinkingBudgetTokens,
        effort,
      },
      request.signal,
    );
  try {
    let reply: Awaited<ReturnType<typeof post>>;
    let budget = thinkingBudget;
    try {
      reply = await post(thinkingBudget);
    } catch (err) {
      // The same trade the chat-completions path makes for reasoning_effort:
      // an Anthropic-compatible provider that does not take the thinking
      // field answers a 400 naming it, and the answer is worth more than the
      // knob. Only when thinking was asked for (a budget the adapter sends,
      // 1024 or more), and only when the 400 is about it.
      if (
        !(err instanceof AnthropicApiError) ||
        err.status !== 400 ||
        thinkingBudget < 1024 ||
        !/thinking/i.test(err.detail)
      ) {
        throw err;
      }
      if (!thinkingRefusals.has(endpoint.model)) {
        thinkingRefusals.add(endpoint.model);
        console.error(
          `[${request.scope ?? "AI"}] ${logValue(endpoint.model)} refused the thinking field; retrying without it (logged once per process).`,
        );
      }
      budget = 0;
      reply = await post(0);
    }
    const { inputTokens, outputTokens, cachedTokens } = reply.usage;
    const sent = anthropicThinkingFields(endpoint.model, budget, effort);
    logCall(request, endpoint, sent.effort ?? sent.thinking?.type ?? null, {
      input: inputTokens + cachedTokens,
      cached: cachedTokens,
      output: outputTokens,
      thinking: null,
    });
    return {
      ok: true,
      text: reply.text,
      // Input read from the cache is left out, so a pass over one page is not
      // charged for that page again with every finding.
      tokensUsed: inputTokens + outputTokens,
    };
  } catch (err) {
    if (err instanceof AnthropicApiError) {
      return { ok: false, status: err.status, detail: err.detail };
    }
    throw err;
  }
}

/**
 * Endpoints (base URL and model) that have said they want max_completion_tokens
 * in place of max_tokens. OpenAI's GPT-5 and o-series models answer max_tokens
 * with a 400 that names the replacement, and the field is the same for every
 * later call, so only the first one pays for the round trip.
 */
const wantsCompletionTokens = globalSingleton(
  "vulnradar.ai-transport.wantsCompletionTokens",
  () => new Set<string>(),
);

/**
 * The answer in a chat completion's message.content. Mistral's reasoning
 * models send a list of chunks there, the thinking and the text apart, where
 * every other provider sends the text itself.
 */
function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return (content as Array<{ type?: unknown; text?: unknown } | null>)
    .map((c) =>
      c?.type === "text" && typeof c.text === "string" ? c.text : "",
    )
    .join("");
}

async function postToChatCompletionsApi(
  endpoint: AiEndpoint,
  request: ChatCompletionRequest,
): Promise<ChatCompletionResult> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...openRouterAttributionHeaders(endpoint.baseUrl),
  };
  // Ollama and LM Studio take no key.
  if (endpoint.apiKey) headers["Authorization"] = `Bearer ${endpoint.apiKey}`;

  const extras = resolveOpenAiCompatReasoningExtras(
    endpoint.model,
    request.reasoning,
  );
  const modelKey = `${endpoint.baseUrl}|${endpoint.model}`;
  let withReasoning = Object.keys(extras).length > 0;
  let completionTokens = wantsCompletionTokens.has(modelKey);
  const body = (): Record<string, unknown> => ({
    model: endpoint.model,
    [completionTokens ? "max_completion_tokens" : "max_tokens"]:
      request.maxTokens,
    messages: [
      { role: "system", content: request.system },
      { role: "user", content: request.prompt },
    ],
    ...(withReasoning ? extras : {}),
  });
  const post = () =>
    fetch(`${endpoint.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body()),
      signal: request.signal,
    });

  let res = await post();
  // A strict endpoint answers a body field it does not take with a 400 that
  // names the field, and each of the two below is worth one more request
  // rather than the answer:
  //   - max_tokens, which OpenAI's GPT-5 and o-series refuse in favour of
  //     max_completion_tokens. Sent that way from then on.
  //   - reasoning, an optional quality knob that the allowlist in
  //     resolveOpenAiReasoningEffort cannot get right for every model.
  //     Never for the MiniMax models that think at "max" without it: there
  //     the retry is the most expensive request there is.
  // Only when the 400 says it is about that field, and only when the field was
  // sent, so an unrelated 400 is not repeated into the same wall. Each is
  // fixed at most once, in either order.
  for (let fixes = 0; !res.ok && res.status === 400 && fixes < 2; fixes++) {
    const refusal = await readText(res);
    if (!completionTokens && /max_completion_tokens/i.test(refusal)) {
      completionTokens = true;
      wantsCompletionTokens.add(modelKey);
    } else if (
      withReasoning &&
      !minimaxThinksAtMaxEffort(endpoint.model) &&
      /reasoning/i.test(refusal)
    ) {
      noteReasoningRefusal(request.scope ?? "AI", endpoint.model);
      withReasoning = false;
    } else {
      return { ok: false, status: res.status, detail: refusal };
    }
    res = await post();
  }

  if (!res.ok) {
    return { ok: false, status: res.status, detail: await readText(res) };
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: unknown } }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
      prompt_tokens_details?: { cached_tokens?: number };
      completion_tokens_details?: { reasoning_tokens?: number };
    };
  };
  const content = data?.choices?.[0]?.message?.content;
  const usage = data?.usage;
  const tokensUsed =
    typeof usage?.total_tokens === "number"
      ? usage.total_tokens
      : (usage?.prompt_tokens ?? 0) + (usage?.completion_tokens ?? 0);
  logCall(
    request,
    endpoint,
    (withReasoning && extras.reasoning_effort) || null,
    {
      input: usage?.prompt_tokens ?? null,
      cached: usage?.prompt_tokens_details?.cached_tokens ?? null,
      output: usage?.completion_tokens ?? null,
      thinking: usage?.completion_tokens_details?.reasoning_tokens ?? null,
    },
  );
  return {
    ok: true,
    text: contentText(content),
    tokensUsed,
  };
}

/**
 * One system prompt and one user prompt in, one reply out, against whichever
 * API the endpoint speaks.
 *
 * What is sent is masked here, so no caller can forget: a finding, a page or a
 * source file can hold somebody's password, key or token, and the provider is
 * another company.
 */
export async function postChatCompletion(
  endpoint: AiEndpoint,
  unmasked: ChatCompletionRequest,
): Promise<ChatCompletionResult> {
  const request = {
    ...unmasked,
    system: maskSecrets(unmasked.system),
    prompt: maskSecrets(unmasked.prompt),
  };
  const report = (status: number | null) => {
    if (isInstanceEndpoint(endpoint)) {
      void recordProviderFailure({
        feature: featureOfScope(request.scope),
        baseUrl: endpoint.baseUrl,
        status,
      });
    }
  };
  try {
    const result = await (isAnthropicProvider(endpoint.baseUrl)
      ? postToMessagesApi(endpoint, request)
      : postToChatCompletionsApi(endpoint, request));
    if (!result.ok) report(result.status);
    return result;
  } catch (err) {
    // The caller's own abort or timeout says nothing about the provider; a
    // connection that never formed does.
    if (!request.signal?.aborted) report(null);
    throw err;
  }
}
