/**
 * The limits on the prose of a check, shared by the drafter, the edit route and
 * the Edit dialog. No imports, so client code can read it.
 */

/** The most each field of the model's answer may hold, in characters. */
export const FIELD_LIMITS = {
  title: 90,
  description: 400,
  riskImpact: 300,
  explanation: 600,
  fixStep: 200,
  skipReason: 200,
  reason: 400,
} as const;

export const MAX_FIX_STEPS = 5;
