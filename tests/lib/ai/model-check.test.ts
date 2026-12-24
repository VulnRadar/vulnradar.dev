/**
 * providerLacksModel (lib/ai/model-check.ts): true only on proof, because a
 * true stops somebody saving their AI settings. Only the network is mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { providerLacksModel } from "@/lib/ai/model-check";
import { getProviderCatalogEntry } from "@/lib/ai/model-catalog";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const reply = (status: number, data: unknown = {}) =>
  new Response(JSON.stringify(data), { status });
const lacks = (provider: string, model: string) =>
  providerLacksModel(getProviderCatalogEntry(provider)!, "k-1", model);
const list = (...ids: string[]) => ({ data: ids.map((id) => ({ id })) });

describe("providerLacksModel", () => {
  it("is false as soon as the provider returns the model", async () => {
    fetchMock.mockResolvedValueOnce(reply(200));
    expect(await lacks("openai", "gpt-5.4")).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("is true when the model is neither returned nor listed", async () => {
    fetchMock
      .mockResolvedValueOnce(reply(404))
      .mockResolvedValueOnce(reply(200, list("gpt-5.4")));
    expect(await lacks("openai", "gpt-nope")).toBe(true);
  });

  it("reads a bare array and Google's models/ prefix", async () => {
    fetchMock
      .mockResolvedValueOnce(reply(404))
      .mockResolvedValueOnce(reply(200, [{ id: "zai-org/GLM-5.3" }]));
    expect(await lacks("together", "zai-org/GLM-5.3")).toBe(false);
    fetchMock
      .mockResolvedValueOnce(reply(404))
      .mockResolvedValueOnce(reply(200, list("models/gemini-4-neon")));
    expect(await lacks("google", "gemini-4-neon")).toBe(false);
  });

  it("looks up an OpenRouter routing variant by its model", async () => {
    fetchMock
      .mockResolvedValueOnce(reply(404))
      .mockResolvedValueOnce(reply(200, list("openai/gpt-6-luna")));
    expect(await lacks("openrouter", "openai/gpt-6-luna:nitro")).toBe(false);
  });

  it("speaks Anthropic's dialect to an Anthropic-shaped provider", async () => {
    fetchMock.mockImplementation(async () => reply(404));
    await lacks("anthropic", "claude-opus-5-6");
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe("https://api.anthropic.com/v1/models?limit=1000");
    expect(init.headers["x-api-key"]).toBe("k-1");
    expect(init.headers).not.toHaveProperty("Authorization");
  });

  it.each([
    ["the key is refused", 401, {}],
    ["the provider is down", 503, {}],
    ["the list is empty", 200, { data: [] }],
    ["the list is only a first page", 200, { ...list("a"), has_more: true }],
    ["the list has another shape", 200, { models: ["a"] }],
    ["the list has no ids", 200, { data: [null, { name: "a" }] }],
    ["the answer is null", 200, null],
  ])("is false when %s", async (_why, status, data) => {
    fetchMock
      .mockResolvedValueOnce(reply(404))
      .mockResolvedValueOnce(reply(status, data));
    expect(await lacks("openai", "gpt-nope")).toBe(false);
  });

  it("is false when there is no answer, or one that is not JSON", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await lacks("openai", "gpt-nope")).toBe(false);
    fetchMock
      .mockResolvedValueOnce(reply(404))
      .mockResolvedValueOnce(new Response("<html>"));
    expect(await lacks("openai", "gpt-nope")).toBe(false);
  });
});
