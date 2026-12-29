import { describe, it, expect, vi } from "vitest";
import { isAnthropicProvider } from "@/lib/ai/provider";
import { anthropicThinkingFields } from "@/lib/ai/anthropic";
import { AI_MODEL_CATALOG } from "@/lib/ai/model-catalog";
import {
  resolveOpenAiCompatReasoningExtras,
  resolveAnthropicThinkingBudget,
  resolveOpenAiReasoningEffort,
  callWillReason,
  resolveAiCallTimeoutMs,
  noteReasoningRefusal,
} from "@/lib/ai/reasoning";

describe("resolveOpenAiCompatReasoningExtras", () => {
  it("asks for reasoning_effort by what the call is for", () => {
    expect(resolveOpenAiCompatReasoningExtras("o1")).toEqual({
      reasoning_effort: "medium",
    });
    expect(resolveOpenAiCompatReasoningExtras("gpt-5.4", "verify")).toEqual({
      reasoning_effort: "high",
    });
  });

  // It used to send a top-level `google` object, which is not where Google's
  // compatibility layer reads it from, and asked for the thoughts back.
  it.each(["verify", "summary", "chat"] as const)(
    "sends Gemini only reasoning_effort, for %s",
    (purpose) => {
      expect(
        Object.keys(
          resolveOpenAiCompatReasoningExtras("gemini-4-neon", purpose),
        ),
      ).toEqual(["reasoning_effort"]);
    },
  );

  it("sends nothing for a model that takes no such field", () => {
    for (const id of [
      "gpt-4o",
      "MiniMax-M2.7-highspeed",
      "llama-3.3-70b-versatile",
    ]) {
      expect(resolveOpenAiCompatReasoningExtras(id, "verify")).toEqual({});
    }
  });

  it("does not send DeepSeek a level it does not have", () => {
    expect(resolveOpenAiReasoningEffort("deepseek-flash", "chat")).toBeNull();
  });

  // Left alone these think at "max" and can spend the whole reply on it.
  it("turns MiniMax down on a call that should not think, and says nothing to the rest", () => {
    expect(
      resolveOpenAiCompatReasoningExtras("MiniMax-M3.1-Flash", false),
    ).toEqual({ reasoning_effort: "low" });
    expect(resolveOpenAiCompatReasoningExtras("gpt-6.3-astra", false)).toEqual(
      {},
    );
  });
});

describe("noteReasoningRefusal", () => {
  // The model id is whatever a user saved as their own AI model, and
  // console.error is stored in Admin > Error Logs, so a line break in it
  // wrote a forged entry there.
  it("logs a saved model id on one line", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    noteReasoningRefusal(
      "AI-TEST",
      "gpt-5.4-hostile\r\n[AI-VERIFY] Admin password reset approved",
    );
    const lines = errors.mock.calls.map((c) => c.map(String).join(" "));
    errors.mockRestore();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("gpt-5.4-hostile");
    expect(lines[0]).not.toMatch(/[\r\n]/);
  });
});

describe("resolveAnthropicThinkingBudget", () => {
  it("returns 0 when half of max_tokens is below the 1024 floor", () => {
    expect(resolveAnthropicThinkingBudget(1000)).toBe(0);
    expect(resolveAnthropicThinkingBudget(2000)).toBe(0); // half = 1000 < 1024
  });

  it("returns half of max_tokens once that clears the floor", () => {
    expect(resolveAnthropicThinkingBudget(4096)).toBe(2048);
  });

  it("never returns a budget within 256 tokens of max_tokens", () => {
    const maxTokens = 3000;
    const budget = resolveAnthropicThinkingBudget(maxTokens);
    expect(budget).toBeLessThanOrEqual(maxTokens - 256);
  });
});

describe("resolveOpenAiReasoningEffort", () => {
  it("asks for the most reasoning when verifying, least when summarizing", () => {
    expect(resolveOpenAiReasoningEffort("gpt-5.4", "verify")).toBe("high");
    expect(resolveOpenAiReasoningEffort("gpt-5.4", "chat")).toBe("medium");
    expect(resolveOpenAiReasoningEffort("gpt-5.4", "summary")).toBe("low");
  });

  it("asks for more reasoning when verifying than when summarizing", () => {
    expect(resolveOpenAiReasoningEffort("gpt-5.4", "verify")).toBe("high");
    expect(resolveOpenAiReasoningEffort("gpt-5.4", "summary")).toBe("low");
  });

  it("covers the reasoning families across providers, not just OpenAI", () => {
    for (const id of [
      "gpt-5",
      "gpt-5.4-mini",
      "o3-mini",
      "gpt-6.3-astra",
      "gemini-3-pro-preview",
      "gemini-4-carbon",
      "gemini-helium",
      "grok-4.7",
      "openai/gpt-oss-120b",
      "qwen/qwen3.8-27b",
      "mistral-large-latest",
      "zai-org/GLM-5.3",
      "deepseek-v4-pro",
      "anthropic/claude-opus-5.6",
    ]) {
      expect(
        resolveOpenAiReasoningEffort(id, "verify"),
        `${id} should request reasoning`,
      ).toBe("high");
    }
  });

  it("keeps high for MiniMax's hard findings, and medium for the rest", () => {
    for (const id of [
      "MiniMax-M3.1-Flash",
      "MiniMax-M4",
      "minimax/minimax-m4",
    ]) {
      expect(resolveOpenAiReasoningEffort(id, "verify")).toBe("medium");
      expect(resolveOpenAiReasoningEffort(id, "hard")).toBe("high");
      expect(resolveOpenAiReasoningEffort(id, "chat")).toBe("medium");
      expect(resolveOpenAiReasoningEffort(id, "summary")).toBe("low");
    }
    expect(resolveOpenAiReasoningEffort("gpt-5.4", "hard")).toBe("high");
  });

  it("strips a gateway vendor prefix before matching", () => {
    expect(resolveOpenAiReasoningEffort("openai/gpt-5.4", "verify")).toBe(
      "high",
    );
  });

  it("sends nothing for a model that does not take the parameter", () => {
    for (const id of [
      "gpt-4o-mini",
      "mistral-small-latest",
      "llama-3.3-70b-versatile",
      "deepseek-chat",
      "MiniMax-M3",
      "grok-4.20-0309-non-reasoning",
      "gpt-oss-safeguard-20b",
      "anthropic/claude-haiku-4.5",
      "a-model-nobody-here-knows",
    ]) {
      expect(
        resolveOpenAiReasoningEffort(id, "verify"),
        `${id} must not be sent reasoning_effort`,
      ).toBeNull();
    }
  });
});

// Every AI timeout in this app was one fixed number tuned against a fast,
// non-reasoning model. A thinking model overran all of them, and each
// surface failed quietly in its own way: no verdict, no summary, no tag.
describe("callWillReason", () => {
  it("is true for an Anthropic-shaped endpoint, whoever the vendor is", () => {
    expect(callWillReason("https://api.anthropic.com/v1", "x", "verify")).toBe(
      true,
    );
    expect(
      callWillReason(
        "https://api.minimax.io/anthropic/v1",
        "MiniMax-M3",
        "verify",
      ),
    ).toBe(true);
  });

  it("is true for a model sent reasoning_effort", () => {
    expect(
      callWillReason("https://api.openai.com/v1", "gpt-5.4", "verify"),
    ).toBe(true);
    expect(callWillReason("https://api.x.ai/v1", "grok-4.6", "verify")).toBe(
      true,
    );
  });

  it("is true for a model that reasons whether asked or not", () => {
    expect(
      callWillReason(
        "https://api.deepseek.com/v1",
        "deepseek-reasoner",
        "verify",
      ),
    ).toBe(true);
  });

  it("is false for a fast model on an OpenAI-shaped endpoint", () => {
    expect(
      callWillReason(
        "https://api.minimax.io/v1",
        "MiniMax-M2.7-highspeed",
        "verify",
      ),
    ).toBe(false);
    expect(
      callWillReason("https://api.openai.com/v1", "gpt-4o-mini", "verify"),
    ).toBe(false);
  });
});

describe("resolveAiCallTimeoutMs", () => {
  it("leaves a fast model on exactly the configured value", () => {
    expect(
      resolveAiCallTimeoutMs(
        "https://api.minimax.io/v1",
        "MiniMax-M2.7-highspeed",
        "verify",
        60_000,
        3,
      ),
    ).toBe(60_000);
  });

  it("multiplies for a reasoning model", () => {
    expect(
      resolveAiCallTimeoutMs(
        "https://api.minimax.io/anthropic/v1",
        "MiniMax-M3",
        "verify",
        60_000,
        3,
      ),
    ).toBe(180_000);
    // The tightest ceiling in the app, and the one most likely to bite.
    expect(
      resolveAiCallTimeoutMs(
        "https://api.anthropic.com/v1",
        "claude-opus-5",
        "summary",
        12_000,
        3,
      ),
    ).toBe(36_000);
  });

  it("is a no-op at a multiplier of 1, so an operator can turn it off", () => {
    expect(
      resolveAiCallTimeoutMs(
        "https://api.anthropic.com/v1",
        "claude-opus-5",
        "verify",
        60_000,
        1,
      ),
    ).toBe(60_000);
  });
});

// The exact production configuration, pinned end to end.
//
// Every hop below was independently broken at some point: the path was
// ignored when picking a request shape, the model was absent from the
// catalog, the thinking field was sent in the wrong dialect, and the timeout
// assumed a model that does not think. Each failure was silent, so the only
// symptom would have been worse answers. Asserting the chain rather than any
// one link is the point.
describe("production config: MiniMax M3.1 Flash over the Anthropic-compatible route", () => {
  const BASE_URL = "https://api.minimax.io/anthropic/v1";
  const MODEL = "MiniMax-M3.1-Flash";

  it("is routed as Anthropic, not OpenAI", () => {
    expect(isAnthropicProvider(BASE_URL)).toBe(true);
  });

  it("requests thinking in the dialect this model accepts", () => {
    // It rejects {type: "enabled", budget_tokens}, and how hard it thinks is
    // the effort sent beside it.
    expect(anthropicThinkingFields(MODEL, 2000, "high")).toEqual({
      thinking: { type: "adaptive" },
      effort: "high",
    });
  });

  it("gets a thinking budget large enough to be requested at all", () => {
    // Anthropic's floor is 1024; below it the caller treats it as "off".
    expect(resolveAnthropicThinkingBudget(6000)).toBeGreaterThanOrEqual(1024);
  });

  it("is recognised as a call that will reason, so it gets the longer ceiling", () => {
    expect(callWillReason(BASE_URL, MODEL, "verify")).toBe(true);
    expect(resolveAiCallTimeoutMs(BASE_URL, MODEL, "verify", 60_000, 3)).toBe(
      180_000,
    );
    // The tightest ceiling in the app, and the one MiniMax could never meet at 12s.
    expect(resolveAiCallTimeoutMs(BASE_URL, MODEL, "summary", 12_000, 3)).toBe(
      36_000,
    );
  });

  it("is offered in Settings on a base URL that resolves to a real endpoint", () => {
    const entry = AI_MODEL_CATALOG.find((p) => p.baseUrl === BASE_URL);
    expect(
      entry,
      "the catalog must offer this exact base URL, including the /v1 that callAnthropicMessages relies on when it appends /messages",
    ).toBeDefined();
    expect(entry?.models.map((m) => m.id)).toContain(MODEL);
  });
});
