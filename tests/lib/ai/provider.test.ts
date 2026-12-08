import { describe, it, expect } from "vitest";
import {
  isLocalUrl,
  resolveProviderName,
  isAnthropicProvider,
  anthropicMessagesBase,
} from "@/lib/ai/provider";

describe("anthropicMessagesBase", () => {
  it("adds /v1 to a bare /anthropic path, the base MiniMax documents", () => {
    expect(anthropicMessagesBase("https://api.minimax.io/anthropic")).toBe(
      "https://api.minimax.io/anthropic/v1",
    );
    expect(anthropicMessagesBase("https://api.minimax.io/anthropic/")).toBe(
      "https://api.minimax.io/anthropic/v1",
    );
  });

  it("leaves a base that already names a version, or another path, alone", () => {
    expect(anthropicMessagesBase("https://api.minimax.io/anthropic/v1")).toBe(
      "https://api.minimax.io/anthropic/v1",
    );
    expect(anthropicMessagesBase("https://api.anthropic.com/v1")).toBe(
      "https://api.anthropic.com/v1",
    );
    expect(
      anthropicMessagesBase("https://gw.example.test/proxy/anthropic/v1"),
    ).toBe("https://gw.example.test/proxy/anthropic/v1");
  });
});

describe("isLocalUrl", () => {
  it("returns true for localhost URLs", () => {
    expect(isLocalUrl("http://localhost:11434/v1")).toBe(true);
    expect(isLocalUrl("http://localhost:3000/api")).toBe(true);
  });

  it("returns true for 127.0.0.1", () => {
    expect(isLocalUrl("http://127.0.0.1:8080/v1")).toBe(true);
    expect(isLocalUrl("http://127.0.0.1/api")).toBe(true);
  });

  it("returns true for 0.0.0.0", () => {
    expect(isLocalUrl("http://0.0.0.0:11434/v1")).toBe(true);
  });

  it("returns true for 10.x.x.x private range", () => {
    expect(isLocalUrl("http://10.0.0.1/v1")).toBe(true);
    expect(isLocalUrl("http://10.255.255.255/v1")).toBe(true);
  });

  it("returns true for 192.168.x.x private range", () => {
    expect(isLocalUrl("http://192.168.1.1/v1")).toBe(true);
    expect(isLocalUrl("http://192.168.0.100/v1")).toBe(true);
  });

  it("returns true for 172.16-31.x.x private range", () => {
    expect(isLocalUrl("http://172.16.0.1/v1")).toBe(true);
    expect(isLocalUrl("http://172.20.50.100/v1")).toBe(true);
    expect(isLocalUrl("http://172.31.255.255/v1")).toBe(true);
  });

  it("returns false for 172.x outside the private range", () => {
    expect(isLocalUrl("http://172.15.0.1/v1")).toBe(false);
    expect(isLocalUrl("http://172.32.0.1/v1")).toBe(false);
  });

  it("returns false for public hosts", () => {
    expect(isLocalUrl("https://api.openai.com/v1")).toBe(false);
    expect(isLocalUrl("https://api.anthropic.com/v1")).toBe(false);
  });

  it("returns false for empty string", () => {
    expect(isLocalUrl("")).toBe(false);
  });
});

describe("resolveProviderName", () => {
  it("returns Custom LLM for null or empty baseUrl", () => {
    expect(resolveProviderName(null)).toBe("Custom LLM");
  });

  it("returns Custom LLM for localhost URLs", () => {
    expect(resolveProviderName("http://localhost:11434/v1")).toBe("Custom LLM");
    expect(resolveProviderName("http://127.0.0.1:1234/v1")).toBe("Custom LLM");
    expect(resolveProviderName("http://192.168.1.10/v1")).toBe("Custom LLM");
  });

  it("returns ChatGPT for OpenAI URLs", () => {
    expect(resolveProviderName("https://api.openai.com/v1")).toBe("ChatGPT");
  });

  it("returns Claude for Anthropic URLs", () => {
    expect(resolveProviderName("https://api.anthropic.com/v1")).toBe("Claude");
  });

  it("returns Groq for Groq URLs", () => {
    expect(resolveProviderName("https://api.groq.com/openai/v1")).toBe("Groq");
  });

  it("returns Mistral for Mistral URLs", () => {
    expect(resolveProviderName("https://api.mistral.ai/v1")).toBe("Mistral");
  });

  it("returns OpenRouter for OpenRouter URLs", () => {
    expect(resolveProviderName("https://openrouter.ai/api/v1")).toBe(
      "OpenRouter",
    );
  });

  it("returns Together AI for Together URLs", () => {
    expect(resolveProviderName("https://api.together.xyz/v1")).toBe(
      "Together AI",
    );
  });

  it("returns DeepSeek for DeepSeek URLs", () => {
    expect(resolveProviderName("https://api.deepseek.com/v1")).toBe("DeepSeek");
  });

  it("returns MiniMax for MiniMax URLs", () => {
    expect(resolveProviderName("https://api.minimax.chat/v1")).toBe("MiniMax");
  });

  it("returns Gemini for Google Gemini URLs", () => {
    expect(
      resolveProviderName("https://generativelanguage.googleapis.com/v1beta"),
    ).toBe("Gemini");
  });

  it("returns Grok for x.AI URLs", () => {
    expect(resolveProviderName("https://api.x.ai/v1")).toBe("Grok");
  });

  it("returns Cohere for Cohere URLs", () => {
    expect(resolveProviderName("https://api.cohere.ai/v1")).toBe("Cohere");
  });

  it("returns Perplexity for Perplexity URLs", () => {
    expect(resolveProviderName("https://api.perplexity.ai")).toBe("Perplexity");
  });

  it("returns Hugging Face for HF inference URLs", () => {
    expect(
      resolveProviderName("https://api-inference.huggingface.co/models"),
    ).toBe("Hugging Face");
  });

  it("returns Replicate for Replicate URLs", () => {
    expect(resolveProviderName("https://api.replicate.com/v1")).toBe(
      "Replicate",
    );
  });

  it("returns Fireworks for Fireworks URLs", () => {
    expect(resolveProviderName("https://api.fireworks.ai/inference/v1")).toBe(
      "Fireworks",
    );
  });

  it("returns Vertex AI for Vertex URLs", () => {
    expect(
      resolveProviderName("https://us-central1-aiplatform.googleapis.com/v1"),
    ).toBe("Vertex AI");
  });

  it("returns Custom LLM for unknown public URLs", () => {
    expect(resolveProviderName("https://my-custom-llm.example.com/v1")).toBe(
      "Custom LLM",
    );
    expect(resolveProviderName("https://random-api.com/v1/chat")).toBe(
      "Custom LLM",
    );
  });

  it("returns Local Server for unusual high ports", () => {
    expect(resolveProviderName("http://example.com:8080/v1")).toBe(
      "Local Server",
    );
    expect(resolveProviderName("http://example.com:5000/v1")).toBe(
      "Local Server",
    );
  });

  it("returns Ollama for the standard Ollama port", () => {
    expect(resolveProviderName("http://example.com:11434/v1")).toBe("Ollama");
  });

  it("returns LM Studio for the standard LM Studio port", () => {
    expect(resolveProviderName("http://example.com:1234/v1")).toBe("LM Studio");
  });

  it("returns Custom LLM for unknown public URLs", () => {
    expect(resolveProviderName("https://my-custom-llm.example.com/v1")).toBe(
      "Custom LLM",
    );
    expect(resolveProviderName("https://random-api.com/v1/chat")).toBe(
      "Custom LLM",
    );
  });
});

// A provider is not the same thing as a request shape. MiniMax serves
// OpenAI-shaped requests at /v1 and Anthropic-shaped ones at /anthropic on
// the SAME host, so host-only matching sent the Anthropic route an OpenAI
// body and silently dropped thinking: the model still answered, just without
// reasoning, which is the worst way for this to be wrong.
describe("isAnthropicProvider: routes by path, not just host", () => {
  it("recognizes MiniMax's Anthropic-compatible endpoint", () => {
    expect(isAnthropicProvider("https://api.minimax.io/anthropic")).toBe(true);
    expect(isAnthropicProvider("https://api.minimax.io/anthropic/v1")).toBe(
      true,
    );
    // Mainland China host, same route.
    expect(isAnthropicProvider("https://api.minimaxi.com/anthropic")).toBe(
      true,
    );
  });

  it("still treats the OpenAI-compatible MiniMax route as not Anthropic", () => {
    expect(isAnthropicProvider("https://api.minimax.io/v1")).toBe(false);
  });

  it("keeps recognizing Anthropic itself", () => {
    expect(isAnthropicProvider("https://api.anthropic.com/v1")).toBe(true);
  });

  it("does not match a path that merely starts with the same letters", () => {
    expect(isAnthropicProvider("https://example.com/anthropicish")).toBe(false);
    expect(isAnthropicProvider("https://api.openai.com/v1")).toBe(false);
    expect(isAnthropicProvider(null)).toBe(false);
  });
});
