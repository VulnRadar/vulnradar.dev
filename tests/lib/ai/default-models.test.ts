import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_MODEL_CATALOG } from "@/lib/ai/model-catalog";
import { resolveAiDefaultModel } from "@/lib/ai/provider";

// The managed default stayed on a MiniMax model its provider had retired, so
// AI failed on an instance where nobody had changed a setting.
describe("the default model of each provider", () => {
  beforeEach(() => vi.stubEnv("AI_MODEL", ""));
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["openai", "https://api.openai.com/v1"],
    ["anthropic", "https://api.anthropic.com/v1"],
    ["groq", "https://api.groq.com/openai/v1"],
    ["mistral", "https://api.mistral.ai/v1"],
    ["openrouter", "https://openrouter.ai/api/v1"],
    ["together", "https://api.together.xyz/v1"],
    ["minimax", "https://api.minimax.io/v1"],
  ])("%s is one the catalog still lists", (id, baseUrl) => {
    const models = AI_MODEL_CATALOG.find((p) => p.id === id)?.models ?? [];
    expect(models.map((m) => m.id)).toContain(resolveAiDefaultModel(baseUrl));
  });
});
