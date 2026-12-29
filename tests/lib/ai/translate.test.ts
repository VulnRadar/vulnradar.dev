/**
 * lib/ai/translate.ts: which model translates, how hard it thinks, and what
 * happens to an answer with a word from another script in it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockComplete = vi.fn();
vi.mock("@/lib/ai/complete", () => ({
  completeShortText: (...args: unknown[]) => mockComplete(...args),
}));

const { askForTranslation, strayLetters } = await import("@/lib/ai/translate");

const endpoint = (model: string) => ({
  baseUrl: "https://api.example/v1",
  apiKey: "k",
  model,
});
const input = {
  system: "s",
  original: "Turn off the old key on your phone.",
  target: "es" as const,
  maxTokens: 3000,
};
const asIs = (answer: string) => answer;

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  mockComplete.mockReset();
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => errors.mockRestore());

describe("strayLetters", () => {
  it.each([
    ["es", "Desactiva la clave 速率 antigua."],
    ["de", "Der Schlüssel bleibt ключ aktiv."],
    ["ja", "请 古いキーを無効にしてください。"],
    ["ja", "古い키を無効にしてください。"],
  ] as const)("finds the wrong script in %s: %s", (target, text) => {
    expect(strayLetters(text, "Turn it off.", target)).not.toEqual([]);
  });

  it.each([
    ["es", "¿Cómo la desactivo? Año nº 1ª, 5 µs → «sí»."],
    ["fr", "L’œuvre où ça coûte 29 €."],
    ["de", "Größe prüfen: `Content-Security-Policy`."],
    ["pt-BR", "Não é possível: ação já concluída."],
    ["ja", "二要素認証（２ＦＡ）をオフにする。コード々、ー・「」"],
  ] as const)("accepts ordinary %s", (target, text) => {
    expect(strayLetters(text, "Turn it off.", target)).toEqual([]);
  });

  it("accepts letters the original already has", () => {
    expect(strayLetters("Hola, 李伟:", "Hi 李伟,", "es")).toEqual([]);
  });
});

describe("askForTranslation", () => {
  it.each([
    ["MiniMax-M3.1-Flash", "MiniMax-M4", "chat"],
    ["minimax/minimax-m3.1-flash", "minimax/minimax-m4", "chat"],
    ["MiniMaxAI/MiniMax-M3.1-Flash", "MiniMaxAI/MiniMax-M3.1-Flash", false],
    ["gpt-5.4-mini", "gpt-5.4-mini", false],
  ])("asks for %s with %s", async (configured, asked, reasoning) => {
    mockComplete.mockResolvedValue("Hola");
    expect(await askForTranslation(endpoint(configured), input, asIs)).toEqual({
      value: "Hola",
      model: asked,
    });
    expect(mockComplete.mock.calls[0][0]).toMatchObject({ model: asked });
    expect(mockComplete.mock.calls[0][1]).toMatchObject({ reasoning });
  });

  it("asks once more after a wrong script, and uses the second answer", async () => {
    mockComplete
      .mockResolvedValueOnce("Desactiva la 手机.")
      .mockResolvedValueOnce("Desactiva el teléfono.");
    const result = await askForTranslation(endpoint("m"), input, asIs);
    expect(result?.value).toBe("Desactiva el teléfono.");
    expect(mockComplete).toHaveBeenCalledTimes(2);
  });

  it("sees a wrong script a JSON answer spelled as an escape", async () => {
    mockComplete.mockResolvedValue(String.raw`{"t":"\u624b"}`);
    const read = (answer: string) => JSON.parse(answer) as { t: string };
    expect(await askForTranslation(endpoint("m"), input, read)).toBeNull();
  });

  it("gives up after two bad answers and says so once", async () => {
    mockComplete.mockResolvedValue("手机");
    expect(await askForTranslation(endpoint("m"), input, asIs)).toBeNull();
    expect(mockComplete).toHaveBeenCalledTimes(2);
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it("does not ask again when the model did not answer", async () => {
    mockComplete.mockResolvedValue(null);
    expect(await askForTranslation(endpoint("m"), input, asIs)).toBeNull();
    expect(mockComplete).toHaveBeenCalledTimes(1);
  });
});
