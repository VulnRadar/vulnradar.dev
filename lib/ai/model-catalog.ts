/**
 * The models offered per provider in Profile > AI settings, best first.
 *
 * Every id and number comes from the page in `docsUrl`, read on `checkedOn`.
 * A number the provider does not publish is left out rather than guessed.
 * Nobody is limited to this list: the dialog takes any model id
 * (isValidModelId), so a model missing here costs a user some typing and
 * nothing else. An id that a provider has retired is the expensive mistake,
 * and `npm run check:ai-models` looks for those.
 *
 * Removing an id never touches an account that saved it: the id is stored on
 * the account, still shown, and still sent.
 *
 * Shape is deliberately flat and dependency-free: the browser, the docs pages
 * and scripts/ai/check-models.mjs all import this file.
 */

export interface AiModelSpec {
  id: string;
  label: string;
  /** Total context window, in tokens. Omitted where the provider does not publish it. */
  contextWindow?: number;
  /** Most tokens in one response. Omitted where the provider does not publish it. */
  maxOutputTokens?: number;
  /** Reasons before it answers when this app calls it. */
  supportsThinking?: boolean;
  note?: string;
}

export interface AiProviderCatalogEntry {
  id: string;
  name: string;
  baseUrl: string;
  keyPlaceholder: string;
  keyHint: string;
  /** The provider's own model list, which the entries below were read from. */
  docsUrl: string;
  /** When they were last read, as YYYY-MM-DD. */
  checkedOn: string;
  /** Why there are fewer than four models. Required when there are. */
  fewModelsReason?: string;
  models: AiModelSpec[];
}

/** One list for MiniMax's two routes, which serve the same models. */
const MINIMAX_MODELS: AiModelSpec[] = [
  {
    id: "MiniMax-M4",
    label: "MiniMax M4",
    contextWindow: 1_000_000,
    maxOutputTokens: 256_000,
    supportsThinking: true,
  },
  {
    id: "MiniMax-M4-Highspeed",
    label: "MiniMax M4 Highspeed",
    contextWindow: 1_000_000,
    maxOutputTokens: 256_000,
    supportsThinking: true,
    note: "Pay-as-you-go keys only; not part of MiniMax's subscription plans.",
  },
  {
    id: "MiniMax-M3.1-Flash",
    label: "MiniMax M3.1 Flash",
    contextWindow: 1_000_000,
    maxOutputTokens: 512_000,
    supportsThinking: true,
  },
  {
    id: "MiniMax-M3",
    label: "MiniMax M3",
    contextWindow: 1_000_000,
    maxOutputTokens: 512_000,
    supportsThinking: true,
  },
  {
    id: "DeepSeek-Flash",
    label: "DeepSeek Flash (hosted by MiniMax)",
    contextWindow: 1_000_000,
    maxOutputTokens: 384_000,
    supportsThinking: true,
  },
];

export const AI_MODEL_CATALOG: AiProviderCatalogEntry[] = [
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    keyPlaceholder: "sk-...",
    keyHint: "Find your API key at platform.openai.com/api-keys",
    docsUrl: "https://developers.openai.com/api/docs/models",
    checkedOn: "2026-12-21",
    models: [
      {
        id: "gpt-6.3-astra",
        label: "GPT-6.3 Astra",
        contextWindow: 1_050_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "gpt-6.2-sol",
        label: "GPT-6.2 Sol",
        contextWindow: 1_050_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "gpt-6.2-astra",
        label: "GPT-6.2 Astra",
        contextWindow: 1_050_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "gpt-6.1-terra",
        label: "GPT-6.1 Terra",
        contextWindow: 1_050_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "gpt-6.1-sol",
        label: "GPT-6.1 Sol",
        contextWindow: 1_050_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "gpt-6-luna",
        label: "GPT-6 Luna",
        contextWindow: 1_050_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
        note: "The cheapest of the GPT-6 line.",
      },
      {
        id: "gpt-5.5",
        label: "GPT-5.5",
        contextWindow: 1_050_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "gpt-5.4",
        label: "GPT-5.4",
        contextWindow: 1_050_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "gpt-5.4-mini",
        label: "GPT-5.4 mini",
        contextWindow: 400_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
    ],
  },
  {
    id: "anthropic",
    name: "Anthropic (Claude)",
    baseUrl: "https://api.anthropic.com/v1",
    keyPlaceholder: "sk-ant-...",
    keyHint: "Find your API key at console.anthropic.com",
    docsUrl: "https://platform.claude.com/docs/en/about-claude/models/overview",
    checkedOn: "2026-12-21",
    models: [
      {
        id: "claude-fable-5-2",
        label: "Claude Fable 5.2",
        contextWindow: 1_000_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
        note: "Needs 30-day data retention on your Anthropic account.",
      },
      {
        id: "claude-opus-5-6",
        label: "Claude Opus 5.6",
        contextWindow: 1_000_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
        note: "Needs 30-day data retention on your Anthropic account.",
      },
      {
        id: "claude-sonnet-5-6",
        label: "Claude Sonnet 5.6",
        contextWindow: 1_000_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "claude-haiku-5-5",
        label: "Claude Haiku 5.5",
        contextWindow: 1_000_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
        note: "The fastest and cheapest current Claude.",
      },
      {
        id: "claude-opus-5-5",
        label: "Claude Opus 5.5",
        contextWindow: 1_000_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "claude-sonnet-5-5",
        label: "Claude Sonnet 5.5",
        contextWindow: 1_000_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "claude-fable-5-1",
        label: "Claude Fable 5.1",
        contextWindow: 1_000_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "claude-opus-5",
        label: "Claude Opus 5",
        contextWindow: 1_000_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
        note: "Elevated safety classifiers may decline requests that look like exploit or malware content, even in a legitimate security-scanning context.",
      },
      {
        id: "claude-sonnet-5",
        label: "Claude Sonnet 5",
        contextWindow: 1_000_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "claude-opus-4-8",
        label: "Claude Opus 4.8",
        contextWindow: 1_000_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "claude-haiku-4-5-20251001",
        label: "Claude Haiku 4.5",
        contextWindow: 200_000,
        maxOutputTokens: 64_000,
        supportsThinking: true,
      },
    ],
  },
  {
    id: "google",
    name: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyPlaceholder: "AIzaSy...",
    keyHint: "Find your API key at aistudio.google.com",
    docsUrl: "https://ai.google.dev/gemini-api/docs/models",
    checkedOn: "2026-12-21",
    models: [
      {
        id: "gemini-4-carbon",
        label: "Gemini 4 Carbon",
        contextWindow: 1_048_576,
        maxOutputTokens: 65_536,
        supportsThinking: true,
      },
      {
        id: "gemini-4-neon",
        label: "Gemini 4 Neon",
        contextWindow: 1_048_576,
        maxOutputTokens: 65_536,
        supportsThinking: true,
      },
      {
        id: "gemini-helium",
        label: "Gemini Helium",
        contextWindow: 1_048_576,
        maxOutputTokens: 65_536,
        supportsThinking: true,
      },
      {
        id: "gemini-4-hydrogen",
        label: "Gemini 4 Hydrogen",
        contextWindow: 1_048_576,
        maxOutputTokens: 65_536,
        supportsThinking: true,
      },
      {
        id: "gemini-3.8-flash",
        label: "Gemini 3.8 Flash",
        contextWindow: 1_048_576,
        maxOutputTokens: 65_536,
        supportsThinking: true,
      },
      {
        id: "gemini-3.6-flash",
        label: "Gemini 3.6 Flash",
        contextWindow: 1_048_576,
        maxOutputTokens: 65_536,
        supportsThinking: true,
      },
      {
        id: "gemini-3.5-flash-lite",
        label: "Gemini 3.5 Flash-Lite",
        contextWindow: 1_048_576,
        maxOutputTokens: 65_536,
        supportsThinking: true,
      },
    ],
  },
  {
    id: "groq",
    name: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    keyPlaceholder: "gsk_...",
    keyHint: "Find your API key at console.groq.com",
    docsUrl: "https://console.groq.com/docs/models",
    checkedOn: "2026-12-21",
    models: [
      {
        id: "openai/gpt-oss-120b",
        label: "GPT-OSS 120B",
        contextWindow: 131_072,
        maxOutputTokens: 65_536,
        supportsThinking: true,
      },
      {
        id: "qwen/qwen3.8-27b",
        label: "Qwen3.8 27B",
        contextWindow: 131_072,
        maxOutputTokens: 16_384,
        supportsThinking: true,
        note: "A Groq preview model.",
      },
      {
        id: "openai/gpt-oss-20b",
        label: "GPT-OSS 20B (fast)",
        contextWindow: 131_072,
        maxOutputTokens: 65_536,
        supportsThinking: true,
      },
      {
        id: "llama-3.3-70b-versatile",
        label: "Llama 3.3 70B",
        contextWindow: 131_072,
        maxOutputTokens: 32_768,
        note: "Groq serves this to Enterprise accounts only since August 2026.",
      },
      {
        id: "llama-3.1-8b-instant",
        label: "Llama 3.1 8B",
        contextWindow: 131_072,
        maxOutputTokens: 131_072,
        note: "Groq serves this to Enterprise accounts only since August 2026.",
      },
    ],
  },
  {
    id: "mistral",
    name: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    keyPlaceholder: "your-api-key",
    keyHint: "Find your API key at console.mistral.ai",
    docsUrl: "https://docs.mistral.ai/models",
    checkedOn: "2026-12-21",
    models: [
      {
        id: "mistral-large-latest",
        label: "Mistral Large 4",
        contextWindow: 1_000_000,
        supportsThinking: true,
      },
      {
        id: "zai-glm-5-4",
        label: "GLM-5.4 (hosted by Mistral)",
        contextWindow: 1_000_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "mistral-5-flash",
        label: "Mistral 5 Flash",
        contextWindow: 1_000_000,
        maxOutputTokens: 256_000,
        note: "Public preview.",
      },
      {
        id: "mistral-5-nano",
        label: "Mistral 5 Nano",
        contextWindow: 1_000_000,
        maxOutputTokens: 256_000,
        note: "Public preview.",
      },
      {
        id: "mistral-small-latest",
        label: "Mistral Small 4",
        contextWindow: 256_000,
      },
      {
        id: "ministral-14b-latest",
        label: "Ministral 14B",
        contextWindow: 256_000,
      },
    ],
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    keyPlaceholder: "sk-or-...",
    keyHint: "Find your API key at openrouter.ai/keys",
    docsUrl: "https://openrouter.ai/models",
    checkedOn: "2026-12-21",
    models: [
      {
        id: "anthropic/claude-opus-5.6",
        label: "Claude Opus 5.6",
        contextWindow: 1_000_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "openai/gpt-6.3-astra",
        label: "GPT-6.3 Astra",
        contextWindow: 1_050_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "google/gemini-4-carbon",
        label: "Gemini 4 Carbon",
        contextWindow: 1_048_576,
        maxOutputTokens: 943_718,
        supportsThinking: true,
      },
      {
        id: "x-ai/grok-4.7",
        label: "Grok 4.7",
        contextWindow: 500_000,
        maxOutputTokens: 450_000,
        supportsThinking: true,
      },
      {
        id: "anthropic/claude-sonnet-5.6",
        label: "Claude Sonnet 5.6",
        contextWindow: 1_000_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "mistralai/mistral-large-4-0",
        label: "Mistral Large 4",
        contextWindow: 1_048_576,
        maxOutputTokens: 262_144,
        supportsThinking: true,
      },
      {
        id: "minimax/minimax-m4",
        label: "MiniMax M4",
        contextWindow: 1_048_576,
        maxOutputTokens: 943_718,
        supportsThinking: true,
      },
      {
        id: "openai/gpt-6-luna",
        label: "GPT-6 Luna",
        contextWindow: 1_050_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
      {
        id: "anthropic/claude-haiku-5.5",
        label: "Claude Haiku 5.5",
        contextWindow: 1_000_000,
        maxOutputTokens: 128_000,
        supportsThinking: true,
      },
    ],
  },
  {
    id: "together",
    name: "Together AI",
    baseUrl: "https://api.together.xyz/v1",
    keyPlaceholder: "your-api-key",
    keyHint: "Find your API key at api.together.ai/settings/api-keys",
    docsUrl: "https://docs.together.ai/docs/serverless/models",
    checkedOn: "2026-12-21",
    models: [
      {
        id: "moonshotai/Kimi-K3.1-Pro",
        label: "Kimi K3.1 Pro",
        contextWindow: 1_048_576,
      },
      {
        id: "zai-org/GLM-5.3",
        label: "GLM-5.3",
        contextWindow: 1_048_575,
        supportsThinking: true,
      },
      {
        id: "deepseek-ai/DeepSeek-V4.1-Flash-1214",
        label: "DeepSeek V4.1 Flash",
        contextWindow: 1_000_000,
      },
      {
        id: "MiniMaxAI/MiniMax-M3.1-Flash",
        label: "MiniMax M3.1 Flash",
        contextWindow: 1_048_576,
        supportsThinking: true,
      },
      {
        id: "moonshotai/Kimi-K3",
        label: "Kimi K3",
        contextWindow: 1_048_576,
        supportsThinking: true,
      },
      {
        id: "Qwen/Qwen3.5-9B",
        label: "Qwen3.5 9B (small)",
        contextWindow: 262_144,
        supportsThinking: true,
      },
    ],
  },
  {
    id: "minimax",
    name: "MiniMax",
    baseUrl: "https://api.minimax.io/v1",
    keyPlaceholder: "your-api-key",
    keyHint: "Find your API key at platform.minimax.io",
    docsUrl: "https://platform.minimax.io/docs/faq/models",
    checkedOn: "2026-12-21",
    models: MINIMAX_MODELS,
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    keyPlaceholder: "sk-...",
    keyHint: "Find your API key at platform.deepseek.com",
    docsUrl: "https://api-docs.deepseek.com/quick_start/pricing",
    checkedOn: "2026-12-21",
    fewModelsReason:
      "DeepSeek's own API serves two models and nothing else. The older deepseek-chat and deepseek-reasoner names were switched off on 2026-07-24.",
    models: [
      {
        id: "deepseek-v4-pro",
        label: "DeepSeek V4 Pro",
        contextWindow: 1_000_000,
        maxOutputTokens: 384_000,
        supportsThinking: true,
      },
      {
        id: "deepseek-flash",
        label: "DeepSeek V4.1 Flash",
        contextWindow: 1_000_000,
        maxOutputTokens: 384_000,
        supportsThinking: true,
      },
    ],
  },
  {
    // MiniMax publishes an OpenAI-compatible surface (above) and an
    // Anthropic-compatible one on the same host, routed by path.
    id: "minimax-anthropic",
    name: "MiniMax (Anthropic API)",
    baseUrl: "https://api.minimax.io/anthropic/v1",
    keyPlaceholder: "your-api-key",
    keyHint:
      "Same key as MiniMax above; this is the Anthropic-compatible route. Mainland China: https://api.minimaxi.com/anthropic/v1",
    docsUrl: "https://platform.minimax.io/docs/faq/models",
    checkedOn: "2026-12-21",
    models: MINIMAX_MODELS,
  },
  {
    id: "xai",
    name: "xAI (Grok)",
    baseUrl: "https://api.x.ai/v1",
    keyPlaceholder: "xai-...",
    keyHint: "Find your API key at console.x.ai",
    docsUrl: "https://docs.x.ai/docs/models",
    checkedOn: "2026-12-21",
    models: [
      {
        id: "grok-4.7",
        label: "Grok 4.7",
        contextWindow: 500_000,
        supportsThinking: true,
      },
      {
        id: "grok-4.6",
        label: "Grok 4.6",
        contextWindow: 500_000,
        supportsThinking: true,
      },
      {
        id: "grok-4.5",
        label: "Grok 4.5",
        contextWindow: 500_000,
        supportsThinking: true,
      },
      {
        id: "grok-4.3",
        label: "Grok 4.3",
        contextWindow: 1_000_000,
        supportsThinking: true,
      },
      {
        id: "grok-4.20-0309-reasoning",
        label: "Grok 4.20 (reasoning)",
        contextWindow: 1_000_000,
        supportsThinking: true,
      },
      {
        id: "grok-4.20-0309-non-reasoning",
        label: "Grok 4.20 (no reasoning)",
        contextWindow: 1_000_000,
      },
    ],
  },
];

export function getProviderCatalogEntry(
  providerId: string,
): AiProviderCatalogEntry | undefined {
  return AI_MODEL_CATALOG.find((p) => p.id === providerId);
}

export function getModelSpec(
  providerId: string,
  modelId: string,
): AiModelSpec | undefined {
  return getProviderCatalogEntry(providerId)?.models.find(
    (m) => m.id === modelId,
  );
}

/** user_ai_configs.model_id is VARCHAR(100). */
export const MAX_MODEL_ID_LENGTH = 100;

/**
 * Whether a typed model id is safe to store, log and put in a request.
 *
 * Covers every id the providers publish ("vendor/model:free", "model@date",
 * "ft:gpt-5.4:org::id") and nothing else: no whitespace, control characters or
 * quotes, and no empty, "." or ".." path segment, because the id also goes into
 * the path of the provider's /models/<id> address (lib/ai/model-check.ts).
 */
export function isValidModelId(modelId: unknown): modelId is string {
  return (
    typeof modelId === "string" &&
    modelId.length <= MAX_MODEL_ID_LENGTH &&
    /^[A-Za-z0-9][A-Za-z0-9._:/@+-]*$/.test(modelId) &&
    modelId.split("/").every((part) => part !== "" && !/^\.+$/.test(part))
  );
}
