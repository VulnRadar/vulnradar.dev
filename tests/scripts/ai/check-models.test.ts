/**
 * npm run check:ai-models: reports ids a provider no longer lists, asks only
 * the providers there is a key for, and never prints a key.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkCatalog } from "@/scripts/ai/check-models.mjs";
import { AI_MODEL_CATALOG } from "@/lib/ai/model-catalog";

afterEach(() => {
  vi.unstubAllGlobals();
});

const only = (...ids: string[]) =>
  AI_MODEL_CATALOG.filter((p) => ids.includes(p.id));

describe("checkCatalog", () => {
  it("names the ids that are gone", async () => {
    const [openrouter] = only("openrouter");
    const [first, ...rest] = openrouter.models;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ data: rest })),
    );
    const { lines, missing } = await checkCatalog([openrouter], {});
    expect(missing).toBe(1);
    expect(lines[0]).toContain(`MISSING  openrouter: ${first.id} `);
  });

  it("knows a key variable for every provider that needs one", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { lines, missing } = await checkCatalog(
      AI_MODEL_CATALOG.filter((p) => p.id !== "openrouter"),
      {},
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(missing).toBe(0);
    for (const line of lines) expect(line).toMatch(/^skipped .* set [A-Z_]+ /);
  });

  it("does not print the key, even when fetch quotes it in an error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError('"Bearer sk-secret" is an invalid header value');
      }),
    );
    const { lines, missing } = await checkCatalog(only("openai"), {
      OPENAI_API_KEY: "sk-secret",
    });
    expect(lines).toEqual(["failed   openai: TypeError"]);
    expect(missing).toBe(0);
  });
});
