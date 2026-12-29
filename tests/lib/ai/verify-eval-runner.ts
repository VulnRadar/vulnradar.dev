import { postChatCompletion, type AiEndpoint } from "@/lib/ai/transport";
import { VERIFY_SYSTEM_PROMPT } from "@/lib/ai/verify-context";

/**
 * The transport half of the live eval, kept out of the test file so the test
 * reads as a scorecard rather than as HTTP plumbing.
 *
 * It asks the same question production asks: the same system prompt, the same
 * request builder (postChatCompletion) and the same reasoning effort.
 * It does NOT reuse verifyFindings itself, because that function resolves the
 * endpoint from the database, meters tokens against a user's quota and writes
 * verdicts back to a scan. The eval has no user and no scan; it wants one
 * question asked of one model.
 *
 * There is no copy of the request here to drift: the wire shape, the
 * Anthropic-versus-OpenAI branch and the retry without a refused reasoning
 * field all live in lib/ai/transport.ts, so a measurement made here is a
 * measurement of what production sends.
 */

export type EvalEndpoint = AiEndpoint;

/** Output tokens per verdict. Matches the shipped AI_VERIFY_MAX_TOKENS default. */
const MAX_TOKENS = 1600;

export async function callVerifyForEval(
  endpoint: EvalEndpoint,
  userPrompt: string,
  hard = false,
): Promise<string> {
  const res = await postChatCompletion(endpoint, {
    system: VERIFY_SYSTEM_PROMPT,
    prompt: userPrompt,
    maxTokens: MAX_TOKENS,
    reasoning: hard ? "hard" : "verify",
    scope: "AI-VERIFY-EVAL",
  });

  // An eval that quietly scored a refused request as "unparseable" would read
  // as a bad prompt when the real fault is the endpoint, so a failure throws.
  if (!res.ok) {
    throw new Error(
      `${endpoint.model} answered HTTP ${res.status}: ${res.detail.slice(0, 300)}`,
    );
  }
  return res.text;
}

/** A wrong verdict given at this confidence or above is a confident mistake. */
export const CONFIDENT_MISTAKE_FROM = 85;

export interface EvalOutcome {
  expected: string;
  got: string;
  /** The confidence the verdict was given at, 60 to 97 once parsed. */
  confidence: number;
}

/**
 * The calibration scorecard. Accuracy says how often the verdict is right.
 * The Brier score says whether the confidence means anything: the mean of
 * (confidence/100 - 1)^2 for a right verdict and (confidence/100)^2 for a
 * wrong one, so 0 is perfect, an always-70 verifier that is right 70% of the
 * time scores 0.21, and a verifier that is sure and wrong scores near 1.
 * Confident mistakes are the wrong verdicts given at CONFIDENT_MISTAKE_FROM or
 * more: the ones a reader has no reason to doubt.
 */
export function scoreCalibration<T extends EvalOutcome>(outcomes: T[]) {
  const right = (o: EvalOutcome) => o.got === o.expected;
  const n = outcomes.length;
  return {
    accuracy: n === 0 ? 1 : outcomes.filter(right).length / n,
    brier:
      n === 0
        ? 0
        : outcomes.reduce(
            (sum, o) => sum + (o.confidence / 100 - (right(o) ? 1 : 0)) ** 2,
            0,
          ) / n,
    confidentMistakes: outcomes.filter(
      (o) => !right(o) && o.confidence >= CONFIDENT_MISTAKE_FROM,
    ),
  };
}
