import { postChatCompletion, type AiEndpoint } from "@/lib/ai/transport";
import { visibleText } from "@/lib/ai/think-parser";
import {
  callWillReason,
  REASONING_MIN_OUTPUT_TOKENS,
  type ReasoningPurpose,
} from "@/lib/ai/reasoning";
import { logSafeError, logValue } from "@/lib/logging/log-value";

/**
 * One short answer from the configured model, as plain text.
 *
 * For the small, mechanical asks: what language is this written in, say this
 * again in Japanese. No reasoning unless the caller asks, no retries, no JSON contract, which
 * is what separates it from lib/ai/verify-findings.ts's own call path: a
 * verdict on a security finding is worth a reasoning model and a second
 * attempt, and a translation is not.
 *
 * Returns null on any failure. A caller of this is always doing something the
 * product can do without: the untranslated message is still the message. The
 * failure is logged, though: returning null quietly meant a wrong model id or
 * an expired key looked, from the admin side, exactly like translation never
 * having been asked for.
 *
 * Inline reasoning is cut from the answer. A model that thinks in <think>
 * tags (MiniMax-M2, DeepSeek-R1) writes them into the content, and this
 * helper's output is sent to a customer as their translated message.
 */
export async function completeShortText(
  endpoint: AiEndpoint,
  input: {
    system: string;
    prompt: string;
    maxTokens: number;
    timeoutMs?: number;
    reasoning?: ReasoningPurpose | false;
  },
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? 30_000);
  try {
    const res = await postChatCompletion(endpoint, {
      system: input.system,
      prompt: input.prompt,
      // Some models think whatever they are asked, out of this same allowance.
      maxTokens: callWillReason(endpoint.baseUrl, endpoint.model, "summary")
        ? Math.max(input.maxTokens, REASONING_MIN_OUTPUT_TOKENS)
        : input.maxTokens,
      reasoning: input.reasoning ?? false,
      scope: "AI-SHORT-TEXT",
      signal: controller.signal,
    });
    if (!res.ok) {
      console.error(
        `[AI-SHORT-TEXT] HTTP ${res.status} from ${hostOf(endpoint.baseUrl)} (${logValue(endpoint.model)}): ${logValue(res.detail)}`,
      );
      return null;
    }
    return visibleText(res.text) || null;
  } catch (err) {
    // An Error, not its message: Admin > Error Logs keeps a stack only when an
    // argument is an Error (STYLE.md, "Logging"). Its message is escaped all
    // the same, since a SyntaxError from a reply that was not JSON quotes the
    // endpoint's body, and nothing here keeps that endpoint the operator's.
    console.error(
      `[AI-SHORT-TEXT] request to ${hostOf(endpoint.baseUrl)} (${logValue(endpoint.model)}) failed:`,
      logSafeError(err, 300),
    );
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return "invalid-url";
  }
}
