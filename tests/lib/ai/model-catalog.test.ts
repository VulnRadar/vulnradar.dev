import { describe, it, expect } from "vitest";
import { isAnthropicProvider } from "@/lib/ai/provider";
import {
  resolveOpenAiReasoningEffort,
  modelReasonsWithoutRequest,
} from "@/lib/ai/reasoning";
import {
  AI_MODEL_CATALOG,
  getProviderCatalogEntry,
  getModelSpec,
  isValidModelId,
  MAX_MODEL_ID_LENGTH,
} from "@/lib/ai/model-catalog";
import { KNOWN_PROVIDER_BASE_URLS } from "@/lib/ai/provider";

describe("AI_MODEL_CATALOG", () => {
  it("has no duplicate provider ids", () => {
    const ids = AI_MODEL_CATALOG.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("has no duplicate model ids within a provider", () => {
    for (const provider of AI_MODEL_CATALOG) {
      const ids = provider.models.map((m) => m.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("every model with a spec has a positive context window and output cap", () => {
    for (const provider of AI_MODEL_CATALOG) {
      for (const model of provider.models) {
        if (model.contextWindow !== undefined) {
          expect(model.contextWindow).toBeGreaterThan(0);
        }
        if (model.maxOutputTokens !== undefined) {
          expect(model.maxOutputTokens).toBeGreaterThan(0);
        }
      }
    }
  });

  it("records where each list came from and when", () => {
    for (const p of AI_MODEL_CATALOG) {
      expect(p.docsUrl, p.id).toMatch(/^https:\/\/[^\s]+$/);
      expect(p.checkedOn, p.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Date.parse(p.checkedOn), p.id).not.toBeNaN();
    }
  });

  it("offers at least four models per provider, or says why not", () => {
    for (const p of AI_MODEL_CATALOG) {
      expect(p.models.length, p.id).toBeGreaterThan(0);
      if (p.models.length < 4) {
        expect(p.fewModelsReason, `${p.id} needs a reason`).toBeTruthy();
      } else {
        expect(p.fewModelsReason, `${p.id} has a stale reason`).toBeUndefined();
      }
    }
  });

  it("lists only ids the save route accepts", () => {
    for (const p of AI_MODEL_CATALOG) {
      for (const m of p.models) expect(isValidModelId(m.id), m.id).toBe(true);
    }
  });

  it("every model with supportsThinking has a real reasoning path (Anthropic native adapter or the OpenAI-compat reasoning_effort wiring)", () => {
    // This isn't exhaustive provider detection, it's a guard against
    // flagging a model as "thinking-capable" for a provider this app has no
    // native or OpenAI-compat reasoning wiring for at all.
    // Derived from the ACTUAL wiring rather than a hand-kept provider list:
    // the previous version listed provider ids, so adding a provider with a
    // thinking model and forgetting to wire it would pass as long as someone
    // also remembered to edit this set. A model earns the flag if this app
    // sends it down the Anthropic body, sends it reasoning_effort, or it is
    // one of the models that reasons unconditionally.
    for (const provider of AI_MODEL_CATALOG) {
      for (const model of provider.models) {
        if (!model.supportsThinking) continue;
        const anthropicShaped = isAnthropicProvider(provider.baseUrl);
        const asked = resolveOpenAiReasoningEffort(model.id, "verify") !== null;
        const always = modelReasonsWithoutRequest(model.id);
        expect(
          anthropicShaped || asked || always,
          `${provider.id}/${model.id} advertises thinking, but nothing sends a reasoning request on that route (anthropic-shaped=${anthropicShaped}, reasoning_effort=${asked}, always-reasons=${always})`,
        ).toBe(true);
      }
    }
  });

  it("keeps each provider's baseUrl in sync with the KNOWN_PROVIDER_BASE_URLS map in provider.ts, for providers present in both", () => {
    // provider.ts documents that keeping independent copies of provider base
    // URLs is exactly how the MiniMax entry once drifted to a retired
    // domain. This guards the catalog side of that single-source-of-truth
    // claim for every provider id the two files share.
    for (const provider of AI_MODEL_CATALOG) {
      const known = KNOWN_PROVIDER_BASE_URLS[provider.id];
      if (known !== undefined) {
        expect(provider.baseUrl).toBe(known);
      }
    }
  });
});

describe("getProviderCatalogEntry", () => {
  it("returns undefined for an unknown provider id", () => {
    expect(getProviderCatalogEntry("not-a-provider")).toBeUndefined();
  });
});

describe("getModelSpec", () => {
  it("finds a model under its own provider and nowhere else", () => {
    const spec = getModelSpec("anthropic", "claude-opus-5-6");
    expect(spec?.label).toBe("Claude Opus 5.6");
    expect(getModelSpec("openai", "claude-opus-5-6")).toBeUndefined();
    expect(getModelSpec("not-a-provider", "claude-opus-5-6")).toBeUndefined();
  });
});

describe("isValidModelId", () => {
  it.each([
    "claude-opus-4-1-20250805",
    "gpt-4o",
    "meta-llama/llama-3.3-70b-instruct:free",
    "accounts/me/models/tuned@v2",
    "ft:gpt-5.4-mini:my-org::abc123",
    "a".repeat(MAX_MODEL_ID_LENGTH),
  ])("accepts %s", (id) => {
    expect(isValidModelId(id)).toBe(true);
  });

  it.each([
    ["empty", ""],
    ["a space", "gpt 5"],
    ["a leading space", " gpt-5"],
    ["a trailing line break", "gpt-5\n"],
    ["a line break inside", "gpt-5\r\n[AI] forged"],
    ["a control character", `gpt-5${String.fromCharCode(0)}`],
    ["a quote", 'gpt-5"'],
    ["markup", "<b>gpt</b>"],
    ["a query", "gpt-5?x=1"],
    ["a fragment", "gpt-5#x"],
    ["an escape", "gpt-5%2e%2e"],
    ["a backslash", "a\\b"],
    ["a path climb", "a/../../files"],
    ["a dot segment", "a/./b"],
    ["an empty segment", "a//b"],
    ["a leading slash", "/v1/files"],
    ["a trailing slash", "gpt-5/"],
    ["too many characters", "a".repeat(MAX_MODEL_ID_LENGTH + 1)],
    ["a number", 5],
    ["an object", { id: "gpt-5" }],
  ])("refuses %s", (_what, id) => {
    expect(isValidModelId(id)).toBe(false);
  });
});

describe("catalog coverage", () => {
  const all = AI_MODEL_CATALOG.flatMap((p) =>
    p.models.map((m) => ({ provider: p.id, ...m })),
  );

  it.each(["MiniMax-M4", "MiniMax-M3.1-Flash"])(
    "offers %s on both the OpenAI and the Anthropic route",
    (id) => {
      const found = all.filter((m) => m.id === id);
      expect(found.map((m) => m.provider).sort()).toEqual([
        "minimax",
        "minimax-anthropic",
      ]);
      for (const m of found) expect(m.contextWindow).toBe(1_000_000);
    },
  );

  it("no longer offers MiniMax M3, which MiniMax ends on 28 December 2026", () => {
    expect(all.filter((m) => m.id === "MiniMax-M3")).toEqual([]);
  });

  it("has no duplicate provider ids or base URLs", () => {
    const ids = AI_MODEL_CATALOG.map((p) => p.id);
    expect(
      new Set(ids).size,
      `duplicate provider id in ${ids.join(", ")}`,
    ).toBe(ids.length);
    const urls = AI_MODEL_CATALOG.map((p) => p.baseUrl);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("never repeats a model id inside one provider", () => {
    for (const p of AI_MODEL_CATALOG) {
      const ids = p.models.map((m) => m.id);
      expect(new Set(ids).size, `${p.id} repeats a model id`).toBe(ids.length);
    }
  });

  it("gives every model a label and a context window", () => {
    for (const m of all) {
      expect(m.label, `${m.provider}/${m.id} has no label`).toBeTruthy();
      expect(
        m.contextWindow,
        `${m.provider}/${m.id} has no context window`,
      ).toBeGreaterThan(0);
    }
  });
});
