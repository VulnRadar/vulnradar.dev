/**
 * Finds ids in lib/ai/model-catalog.ts that their provider no longer serves.
 *
 *   npm run check:ai-models
 *
 * Asks each provider's own /models address and lists the catalog ids missing
 * from the answer. OpenRouter's list is public; the others need a key, read
 * from the environment variable named in KEYS, and are skipped without one. A
 * key is sent to its own provider only and never printed. Keys see different
 * models, so read a missing id as "look at docsUrl", not as proof.
 *
 * Exits 1 when an id is missing. For a maintainer to run: it depends on the
 * network and on somebody's keys, so CI does not.
 */
import { pathToFileURL } from "node:url";

const KEYS = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  google: "GEMINI_API_KEY",
  groq: "GROQ_API_KEY",
  mistral: "MISTRAL_API_KEY",
  together: "TOGETHER_API_KEY",
  minimax: "MINIMAX_API_KEY",
  "minimax-anthropic": "MINIMAX_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  xai: "XAI_API_KEY",
};

/** One line per provider, and whether any catalog id was missing. */
export async function checkCatalog(catalog, env) {
  const lines = [];
  let missing = 0;
  for (const provider of catalog) {
    const key = env[KEYS[provider.id]];
    if (!key && provider.id !== "openrouter") {
      lines.push(
        `skipped  ${provider.id}: set ${KEYS[provider.id]} to check it (list read ${provider.checkedOn})`,
      );
      continue;
    }
    const anthropicShaped =
      provider.id === "anthropic" || provider.id === "minimax-anthropic";
    const headers = anthropicShaped
      ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
      : key
        ? { Authorization: `Bearer ${key}` }
        : {};
    let ids;
    try {
      const res = await fetch(
        `${provider.baseUrl}/models${anthropicShaped ? "?limit=1000" : ""}`,
        { headers, redirect: "error", signal: AbortSignal.timeout(20_000) },
      );
      if (!res.ok) {
        lines.push(`failed   ${provider.id}: HTTP ${res.status}`);
        continue;
      }
      const body = await res.json();
      ids = new Set(
        (Array.isArray(body) ? body : body.data).map((m) =>
          m.id.replace(/^models\//, ""),
        ),
      );
    } catch (err) {
      // Not the message: fetch quotes a header it refuses, and the header is the key.
      lines.push(`failed   ${provider.id}: ${err.name}`);
      continue;
    }
    const gone = provider.models.filter((m) => !ids.has(m.id));
    missing += gone.length;
    lines.push(
      gone.length === 0
        ? `ok       ${provider.id}: all ${provider.models.length} are served`
        : `MISSING  ${provider.id}: ${gone.map((m) => m.id).join(", ")} (see ${provider.docsUrl})`,
    );
  }
  return { lines, missing };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { AI_MODEL_CATALOG } = await import("../../lib/ai/model-catalog.ts");
  const { lines, missing } = await checkCatalog(AI_MODEL_CATALOG, process.env);
  console.log(lines.join("\n"));
  process.exitCode = missing > 0 ? 1 : 0;
}
