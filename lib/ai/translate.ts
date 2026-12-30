import { completeShortText } from "@/lib/ai/complete";
import { minimaxThinksAtMaxEffort } from "@/lib/ai/reasoning";
import type { AiEndpoint } from "@/lib/ai/transport";
import type { Locale } from "@/lib/i18n/config";
import { logValue } from "@/lib/logging/log-value";
import { globalSingleton } from "@/lib/runtime/global-singleton";

/**
 * MiniMax M3.1 Flash puts Chinese words into Spanish, German and Japanese
 * whatever it is told about thinking. M4 does not, on the same key. Together
 * AI is not here because it has no M4. The finding-translations-flash boot
 * step names the same two ids.
 */
export const TRANSLATES_WITH: Record<string, string> = {
  "MiniMax-M3.1-Flash": "MiniMax-M4",
  "minimax/minimax-m3.1-flash": "minimax/minimax-m4",
};

/** Letters that belong to none of the languages written in Latin script. */
export const NOT_LATIN =
  /(?![\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}])\p{L}/gu;

/** Every character Shift_JIS can write, which leaves out Chinese-only ones. */
function japaneseCharacters(): Set<string> {
  return globalSingleton("vulnradar.ai.translate.japanese", () => {
    const bytes: number[] = [];
    for (let lead = 0x81; lead <= 0xfc; lead++) {
      if (lead >= 0xa0 && lead <= 0xdf) continue;
      for (let trail = 0x40; trail <= 0xfc; trail++) bytes.push(lead, trail);
    }
    const text = new TextDecoder("shift_jis").decode(new Uint8Array(bytes));
    return new Set<string>(
      text.match(/[\p{Script=Han}\p{Script=Kana}\p{Script=Hira}]/gu),
    );
  });
}

/**
 * The letters of a translation that its language is not written with and the
 * original does not contain. Catches a word in the wrong script, not a Chinese
 * word spelled with characters Japanese also has.
 */
export function strayLetters(
  translation: string,
  original: string,
  target: Locale,
): string[] {
  const known = new Set(original);
  return (translation.match(NOT_LATIN) ?? []).filter(
    (letter) =>
      !known.has(letter) &&
      !(target === "ja" && japaneseCharacters().has(letter)),
  );
}

/**
 * One translation, asked for again once when the answer cannot be used:
 * `read` returned null for it, or it has letters from another script. Null
 * when the second is no better or the model did not answer, and then the
 * reader keeps the original.
 */
export async function askForTranslation<T>(
  endpoint: AiEndpoint,
  input: {
    system: string;
    original: string;
    target: Locale;
    maxTokens: number;
  },
  read: (answer: string) => T | null,
): Promise<{ value: T; model: string } | null> {
  const model = TRANSLATES_WITH[endpoint.model] ?? endpoint.model;
  // Both attempts share the time one had, because a reader may be waiting.
  const deadline = Date.now() + 45_000;
  for (let attempt = 0; attempt < 2; attempt++) {
    const answer = await completeShortText(
      { ...endpoint, model },
      {
        system: input.system,
        prompt: input.original,
        maxTokens: input.maxTokens,
        timeoutMs: Math.max(deadline - Date.now(), 1),
        reasoning: minimaxThinksAtMaxEffort(model) ? "chat" : false,
      },
    );
    if (!answer) return null;
    const value = read(answer);
    if (
      value !== null &&
      strayLetters(JSON.stringify(value), input.original, input.target)
        .length === 0
    ) {
      return { value, model };
    }
  }
  console.error(
    `[AI-TRANSLATE] two unusable ${input.target} translations from ${logValue(model)}, so the original is shown`,
  );
  return null;
}
