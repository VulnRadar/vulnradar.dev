/**
 * Client-safe: the 0 to 100 scale the finding page draws the AI second opinion
 * on. It lives apart from verify-findings.ts, which imports the database and
 * the model transport, so a component can read the bands without pulling the
 * server in. verify-findings re-exports it, so the pass and the page can never
 * disagree on where a band starts.
 */

type AiVerdict = "confirmed" | "possible_fp" | "uncertain";

/**
 * The AI second opinion on one 0 to 100 scale: 0 is "certainly a false
 * positive", 100 "certainly real". A possible_fp verdict at confidence c sits
 * at 100 - c, a confirmed one at c, and uncertain in the middle, so the bands
 * below fall out of the verdict and its confidence without anyone retyping
 * them in a component.
 */
export const VERDICT_BANDS = [
  { band: "likely_fp", label: "Likely false positive", min: 0, max: 39 },
  { band: "needs_human", label: "Needs a human", min: 40, max: 69 },
  { band: "likely_real", label: "Likely real", min: 70, max: 100 },
] as const;

export type VerdictBand = (typeof VERDICT_BANDS)[number]["band"];

const UNCERTAIN_SCALE_SCORE = 50;

export function verdictScale(
  verdict: AiVerdict,
  confidence: number,
): { score: number; band: VerdictBand; label: string } {
  const c = Math.max(0, Math.min(100, Math.round(confidence)));
  // A stored verdict without a usable confidence sits in the middle.
  const score = !Number.isFinite(c)
    ? UNCERTAIN_SCALE_SCORE
    : verdict === "confirmed"
      ? c
      : verdict === "possible_fp"
        ? 100 - c
        : UNCERTAIN_SCALE_SCORE;
  const { band, label } = VERDICT_BANDS.find((b) => score <= b.max)!;
  return { score, band, label };
}
