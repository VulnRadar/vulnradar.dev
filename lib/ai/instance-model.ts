/**
 * The model behind the instance's own AI: the support chat, finding checks,
 * summaries, tags, translations and check research, for everyone who has not
 * set up an AI of their own.
 *
 *   the AI_MODEL setting saved in the admin panel
 *   ?? AI_MODEL in the environment
 *   ?? the provider's default (resolveAiDefaultModel)
 *
 * Only the model. The endpoint and its key stay in the environment, so a
 * stolen admin session cannot point the instance's key at another server.
 *
 * Server only: it reads the settings table.
 */
import { AI_MODEL_CATALOG } from "@/lib/ai/model-catalog";
import {
  resolveAiBaseUrl,
  resolveAiDefaultModel,
  resolveProviderName,
} from "@/lib/ai/provider";
import { getSettings } from "@/lib/config/runtime-config";

export async function resolveInstanceModel(
  baseUrl: string | null,
): Promise<string> {
  const { AI_MODEL } = await getSettings(["AI_MODEL"] as const);
  return AI_MODEL || resolveAiDefaultModel(baseUrl);
}

/** What the admin setting offers. */
export interface AiModelChoices {
  provider: string;
  /** Empty for an endpoint the catalog does not know, such as a local one. */
  models: { id: string; label: string }[];
  /** The model used while the setting is empty. */
  fallback: string;
}

/** Null when no AI endpoint is configured. */
export function instanceModelChoices(): AiModelChoices | null {
  const baseUrl = resolveAiBaseUrl();
  if (!baseUrl) return null;
  // By name rather than by URL, so a provider's other hosts and paths match.
  const name = resolveProviderName(baseUrl);
  const entry = AI_MODEL_CATALOG.find(
    (p) => resolveProviderName(p.baseUrl) === name,
  );
  return {
    provider: entry?.name ?? name,
    models: (entry?.models ?? []).map(({ id, label }) => ({ id, label })),
    fallback: resolveAiDefaultModel(baseUrl),
  };
}
