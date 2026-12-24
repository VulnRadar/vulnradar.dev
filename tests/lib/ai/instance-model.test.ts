/**
 * The instance's own AI model: the saved setting, then AI_MODEL, then the
 * provider's default. It could only be changed in the environment, so a new
 * model meant editing .env and restarting.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));
vi.mock("@/lib/auth", () => ({ getSession: async () => null }));

const { instanceModelChoices, resolveInstanceModel } =
  await import("@/lib/ai/instance-model");
const { resolveEndpointFor, resolveServerEndpoint } =
  await import("@/lib/ai/verify-findings");
const { invalidateSettingsCache } = await import("@/lib/config/runtime-config");
const { encryptApiKey } = await import("@/lib/auth/crypto");
const { GET: aiInfo } = await import("@/app/api/internal/ai/info/route");

const OPENAI = "https://api.openai.com/v1";

function saved(model: string | null, userRow?: Record<string, unknown>) {
  mockQuery.mockImplementation(async (sql: string) => {
    if (sql.includes("FROM system_settings")) {
      return {
        rows: model === null ? [] : [{ key: "AI_MODEL", value: model }],
      };
    }
    if (sql.includes("FROM user_ai_configs")) {
      return { rows: userRow ? [userRow] : [] };
    }
    return { rows: [] };
  });
  invalidateSettingsCache();
}

beforeEach(() => {
  vi.stubEnv("AI_BASE_URL", OPENAI);
  vi.stubEnv("AI_PROVIDER", "");
  vi.stubEnv("AI_API_KEY", "k");
  vi.stubEnv("AI_MODEL", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("resolveInstanceModel", () => {
  it("takes the saved model over the environment", async () => {
    vi.stubEnv("AI_MODEL", "from-env");
    saved("gpt-6.3-astra");
    expect(await resolveInstanceModel(OPENAI)).toBe("gpt-6.3-astra");
  });

  it("falls back to the environment, then to the provider's default", async () => {
    vi.stubEnv("AI_MODEL", "from-env");
    saved(null);
    expect(await resolveInstanceModel(OPENAI)).toBe("from-env");
    vi.stubEnv("AI_MODEL", "");
    expect(await resolveInstanceModel(OPENAI)).toBe("gpt-5.4-mini");
  });

  it("treats an empty row as unset", async () => {
    vi.stubEnv("AI_MODEL", "from-env");
    saved("");
    expect(await resolveInstanceModel(OPENAI)).toBe("from-env");
  });

  it("applies a new choice without a restart", async () => {
    saved("gpt-6.3-astra");
    expect((await resolveServerEndpoint())?.model).toBe("gpt-6.3-astra");
    saved("gpt-6.2-sol");
    expect((await resolveServerEndpoint())?.model).toBe("gpt-6.2-sol");
  });

  it("is what the AI info route reports", async () => {
    saved("gpt-6.3-astra");
    expect((await (await aiInfo()).json()).model).toBe("gpt-6.3-astra");
  });

  it("does not touch someone who set up their own AI", async () => {
    vi.stubEnv("API_KEY_ENCRYPTION_KEY", "a".repeat(64));
    saved("gpt-6.3-astra", {
      use_vulnradar_ai: false,
      model_id: "their-model",
      base_url: "https://api.mistral.ai/v1",
      api_key_encrypted: encryptApiKey("their-key"),
    });
    expect(await resolveEndpointFor(7)).toMatchObject({
      model: "their-model",
      baseUrl: "https://api.mistral.ai/v1",
    });
  });
});

describe("instanceModelChoices", () => {
  it("lists the configured provider's models and what Default means", () => {
    const choices = instanceModelChoices();
    expect(choices?.provider).toBe("OpenAI");
    expect(choices?.models.map((m) => m.id)).toContain("gpt-6.3-astra");
    expect(choices?.fallback).toBe("gpt-5.4-mini");
    expect(JSON.stringify(choices)).not.toContain(OPENAI);
  });

  it("knows a provider by the AI_PROVIDER shorthand and by an alias host", () => {
    vi.stubEnv("AI_BASE_URL", "");
    vi.stubEnv("AI_PROVIDER", "minimax");
    const byName = instanceModelChoices();
    vi.stubEnv("AI_BASE_URL", "https://api.minimaxi.com/v1");
    expect(byName?.models.length).toBeGreaterThan(0);
    expect(instanceModelChoices()?.models).toEqual(byName?.models);
  });

  it("offers no list for a local endpoint, and nothing with AI off", () => {
    vi.stubEnv("AI_BASE_URL", "http://localhost:11434/v1");
    expect(instanceModelChoices()?.models).toEqual([]);
    vi.stubEnv("AI_BASE_URL", "");
    expect(instanceModelChoices()).toBeNull();
  });
});
