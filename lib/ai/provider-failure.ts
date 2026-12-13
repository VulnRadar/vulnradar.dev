/**
 * Turns an AI provider's failure into an audit event, so an operator can see
 * that the instance's key was refused or the provider is down without reading
 * the 30-day error log.
 *
 * Only the instance's own endpoint is reported. A user who pasted a bad key of
 * their own is not an incident for the operator, and a row per such call would
 * bury the ones that are.
 *
 * What counts is decided by the status: a refused credential (401, 403) is
 * critical; a provider that is limiting (429), failing (5xx), unreachable (no
 * status) or no longer answering at that address or model (404) is a warning.
 * Every other 4xx is the caller's own request being refused (a prompt that is
 * too long, a field the model rejects) and says nothing about the provider.
 * The registry holds repeats back for fifteen minutes per feature, so a pass
 * of fifty verifications against a dead key writes one row, not fifty.
 */
import { resolveAiBaseUrl } from "@/lib/ai/provider";

export type ProviderFailureKind =
  "credentials" | "rate_limited" | "server_error" | "not_found" | "unreachable";

/** What the failure means, or null when it is the caller's own request. */
export function classifyProviderFailure(
  status: number | null,
): ProviderFailureKind | null {
  if (status === null || status === 0 || status === 408) return "unreachable";
  if (status === 401 || status === 403) return "credentials";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server_error";
  return null;
}

const trimSlash = (url: string) => url.replace(/\/+$/, "");

/** Whether a call went out on the operator's key rather than a user's own. */
export function isInstanceEndpoint(endpoint: {
  baseUrl: string;
  apiKey: string;
}): boolean {
  const instance = resolveAiBaseUrl();
  return (
    !!instance &&
    trimSlash(endpoint.baseUrl) === trimSlash(instance) &&
    endpoint.apiKey === (process.env.AI_API_KEY ?? "")
  );
}

/** "AI-VERIFY" is the verify feature; a call that names no scope is a completion. */
export function featureOfScope(scope: string | undefined): string {
  return scope?.replace(/^AI-/i, "").toLowerCase() || "completion";
}

/**
 * Record a failed call. Never throws; callers do not wait for it (the promise
 * is only there so a test can). The audit writer is imported when it is needed
 * and not at load: it needs the database, and this module is reached from every
 * AI call, including ones that run where the database is not configured.
 *
 * `status` is null for a call that got no answer at all (no network).
 */
export async function recordProviderFailure(input: {
  feature: string;
  baseUrl: string;
  status: number | null;
}): Promise<void> {
  const kind = classifyProviderFailure(input.status);
  if (!kind) return;
  const status = input.status ?? 0;
  const feature = input.feature.slice(0, 32);
  try {
    const audit = await import("@/lib/audit/record");
    if (kind === "credentials") {
      audit.emitAuditEvent({
        event: "ai.credentials_refused",
        metadata: { feature, status, host: input.baseUrl },
      });
    } else {
      audit.emitAuditEvent({
        event: "ai.provider_failed",
        metadata: { feature, status, kind, host: input.baseUrl },
      });
    }
  } catch {
    // An audit row is never worth failing the call that is already failing.
  }
}
