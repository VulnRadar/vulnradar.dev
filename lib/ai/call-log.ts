import { logValue } from "@/lib/logging/log-value";

/** What one call used, as the provider reported it. null: it did not say. */
export interface AiCallUsage {
  input: number | null;
  /** The part of `input` read from the provider's prompt cache. */
  cached: number | null;
  output: number | null;
  /** The part of `output` spent thinking. */
  thinking: number | null;
}

/**
 * One line per answered AI call in the server's own log: which feature, which model,
 * the thinking level that was sent, and the tokens. Never any prompt text, key
 * or account. console.log, so it does not become a row in Admin > Error Logs.
 */
export function logAiCall(
  feature: string,
  model: string,
  level: string | null,
  usage: AiCallUsage,
  steps = 1,
): void {
  // The counts are the provider's JSON, so anything but a number stays out.
  const n = (v: unknown) => (typeof v === "number" ? v : "?");
  console.log(
    `[AI-CALL] ${feature} model=${logValue(model)} level=${level ?? "none"} in=${n(usage.input)} cached=${n(usage.cached)} out=${n(usage.output)} thinking=${n(usage.thinking)} steps=${steps}`,
  );
}
