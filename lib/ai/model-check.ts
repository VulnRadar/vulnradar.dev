import { buildAnthropicHeaders } from "@/lib/ai/anthropic";
import type { AiProviderCatalogEntry } from "@/lib/ai/model-catalog";
import { isAnthropicProvider } from "@/lib/ai/provider";

const CHECK_TIMEOUT_MS = 6_000;

/** "models/gemini-4-neon" is how Google lists gemini-4-neon. */
const plainId = (id: string) => id.replace(/^models\//, "");

/** Every id in a /models answer, or null when it is not a complete list. */
function listedIds(data: unknown): Set<string> | null {
  // Together sends the bare array; everyone else wraps it in `data`.
  const wrapped = data as { data?: unknown; has_more?: unknown } | null;
  const models = Array.isArray(data) ? data : wrapped?.data;
  if (!Array.isArray(models) || wrapped?.has_more === true) return null;
  const ids = models
    .map((m: { id?: unknown } | null) => m?.id)
    .filter((id): id is string => typeof id === "string");
  return ids.length > 0 ? new Set(ids.map(plainId)) : null;
}

/**
 * Whether the provider has definitely never heard of this model, asked with
 * the user's own key.
 *
 * True only on proof: the provider would not return the model by id, AND it
 * returned its whole model list, AND the model is not in it. Anything else
 * (no network, a slow answer, a refused key, a provider without these
 * addresses, an answer in an unexpected shape) is false, because this runs
 * while someone is saving their settings and an outage must not stop them.
 *
 * It asks by id first because a list leaves out aliases that still work.
 * The address is always the catalog's own base URL for the provider, and
 * redirects are not followed, so the key goes nowhere else. Neither the key nor
 * the answer is logged.
 *
 * shortcut: a model on a Together dedicated endpoint is in neither place and
 * is reported missing; look those up separately if anyone uses one.
 */
export async function providerLacksModel(
  provider: AiProviderCatalogEntry,
  apiKey: string,
  modelId: string,
): Promise<boolean> {
  const anthropicShaped = isAnthropicProvider(provider.baseUrl);
  // OpenRouter routing variants (":nitro") are not models of their own.
  const id = plainId(
    provider.id === "openrouter" ? modelId.split(":")[0] : modelId,
  );
  const init: RequestInit = {
    headers: anthropicShaped
      ? buildAnthropicHeaders(apiKey)
      : { Authorization: `Bearer ${apiKey}` },
    redirect: "error",
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
  };
  try {
    const one = await fetch(`${provider.baseUrl}/models/${id}`, init);
    if (one.ok) return false;
    const all = await fetch(
      `${provider.baseUrl}/models${anthropicShaped ? "?limit=1000" : ""}`,
      init,
    );
    if (!all.ok) return false;
    const ids = listedIds(await all.json());
    return ids !== null && !ids.has(id);
  } catch {
    return false;
  }
}
