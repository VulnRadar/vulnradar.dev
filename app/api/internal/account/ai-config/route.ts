import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { ApiResponse, withErrorHandling } from "@/lib/api/api-utils";
import pool from "@/lib/database/db";
import { clearAiProviderConfig } from "@/lib/ai/user-ai-config";
import { encryptApiKey, decryptApiKey } from "@/lib/auth/crypto";
import {
  getProviderCatalogEntry,
  isValidModelId,
} from "@/lib/ai/model-catalog";
import { providerLacksModel } from "@/lib/ai/model-check";

// GET /api/v3/account/ai-config — return current AI config for the user
export const GET = withErrorHandling(async () => {
  const session = await getSession();
  if (!session) return ApiResponse.unauthorized();

  try {
    const result = await pool.query(
      `SELECT use_vulnradar_ai, ai_disabled, provider, model_id, api_key_encrypted, base_url, updated_at
       FROM user_ai_configs WHERE user_id = $1`,
      [session.userId],
    );

    if (!result.rows[0]) {
      return NextResponse.json({ useVulnradarAi: true, aiDisabled: false });
    }

    const row = result.rows[0];

    let apiKeyMasked: string | null = null;
    // A stored key that does not decrypt refuses every AI call for this user
    // (resolveUserEndpoint), so the tab has to say why.
    let keyUnreadable = false;
    if (row.api_key_encrypted) {
      try {
        const plain = decryptApiKey(row.api_key_encrypted);
        // Four characters or fewer would be the whole key, not a hint of it.
        apiKeyMasked = plain.length > 4 ? plain.slice(-4) : null;
      } catch {
        keyUnreadable = true;
      }
    }

    return NextResponse.json({
      useVulnradarAi: row.use_vulnradar_ai,
      aiDisabled: row.ai_disabled ?? false,
      provider: row.provider ?? null,
      modelId: row.model_id ?? null,
      apiKeyLast4: apiKeyMasked,
      keyUnreadable,
      baseUrl: row.base_url ?? null,
      updatedAt: row.updated_at,
    });
  } catch (error) {
    console.error("AI config GET error:", error);
    return NextResponse.json(
      { error: "Failed to load AI config" },
      { status: 500 },
    );
  }
});

// PUT /api/v3/account/ai-config — save or update the user's AI config
export const PUT = withErrorHandling(async (req: Request) => {
  const session = await getSession();
  if (!session) return ApiResponse.unauthorized();

  let body: {
    useVulnradarAi?: boolean;
    aiDisabled?: boolean;
    provider?: string;
    modelId?: string;
    apiKey?: string;
    baseUrl?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400 },
    );
  }

  const { useVulnradarAi, aiDisabled, provider, modelId, apiKey, baseUrl } =
    body;

  // Toggle AI on/off entirely
  if (typeof aiDisabled === "boolean") {
    try {
      await pool.query(
        `INSERT INTO user_ai_configs (user_id, use_vulnradar_ai, ai_disabled, updated_at)
         VALUES ($1, TRUE, $2, NOW())
         ON CONFLICT (user_id) DO UPDATE SET ai_disabled = $2, updated_at = NOW()`,
        [session.userId, aiDisabled],
      );
      return NextResponse.json({ success: true, aiDisabled });
    } catch (error) {
      console.error("AI config PUT (toggle) error:", error);
      return NextResponse.json(
        { error: "Failed to update AI config" },
        { status: 500 },
      );
    }
  }

  if (useVulnradarAi === true) {
    // Switching back to VulnRadar AI: the same reset DELETE makes.
    try {
      await clearAiProviderConfig(session.userId);
      return NextResponse.json({ success: true, useVulnradarAi: true });
    } catch (error) {
      console.error("AI config PUT (reset) error:", error);
      return NextResponse.json(
        { error: "Failed to update AI config" },
        { status: 500 },
      );
    }
  }

  // Saving a custom provider config
  if (!provider || !modelId) {
    return NextResponse.json(
      { error: "provider and modelId are required when using a custom AI." },
      { status: 400 },
    );
  }

  const catalogEntry = getProviderCatalogEntry(provider);
  if (!catalogEntry) {
    return NextResponse.json(
      { error: "Unknown AI provider." },
      { status: 400 },
    );
  }
  // Any model the provider has, not only the catalog's: someone may want one we
  // do not list. What it may look like is still fixed, because it is stored,
  // logged and sent on every AI call.
  if (!isValidModelId(modelId)) {
    return NextResponse.json(
      { error: "That is not a valid model id." },
      { status: 400 },
    );
  }
  // baseUrl always comes from the catalog, never from the client: the
  // server later uses the stored base_url to make outbound requests with
  // the user's own key (lib/ai/verify-findings.ts), so accepting an
  // arbitrary client-supplied URL here would be an SSRF vector.
  if (baseUrl && baseUrl.trim() && baseUrl.trim() !== catalogEntry.baseUrl) {
    return NextResponse.json(
      { error: "baseUrl does not match the selected provider." },
      { status: 400 },
    );
  }
  const resolvedBaseUrl = catalogEntry.baseUrl;

  try {
    // A save without a key keeps the stored one, but only for the provider it
    // was saved under. Carried across a provider switch, the next scan would
    // send one company's key to another company's endpoint.
    const existing = await pool.query(
      `SELECT provider, api_key_encrypted FROM user_ai_configs WHERE user_id = $1`,
      [session.userId],
    );
    const stored = existing.rows[0];

    let encryptedKey: string | null =
      stored && stored.provider === provider
        ? (stored.api_key_encrypted ?? null)
        : null;

    let plainKey: string | null = null;
    if (apiKey && apiKey.trim().length > 0) {
      plainKey = apiKey.trim();
      encryptedKey = encryptApiKey(plainKey);
    }

    if (!encryptedKey) {
      return NextResponse.json(
        { error: "An API key is required for custom AI providers." },
        { status: 400 },
      );
    }

    if (!plainKey) {
      try {
        plainKey = decryptApiKey(encryptedKey);
      } catch {
        // GET already tells the user their saved key cannot be read.
      }
    }
    if (
      plainKey &&
      (await providerLacksModel(catalogEntry, plainKey, modelId))
    ) {
      return NextResponse.json(
        {
          error: `${catalogEntry.name} has no model with the id ${modelId} for this key.`,
          field: "model",
        },
        { status: 400 },
      );
    }

    await pool.query(
      `INSERT INTO user_ai_configs (user_id, use_vulnradar_ai, provider, model_id, api_key_encrypted, base_url, updated_at)
       VALUES ($1, FALSE, $2, $3, $4, $5, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         use_vulnradar_ai = FALSE,
         provider = $2,
         model_id = $3,
         api_key_encrypted = $4,
         base_url = $5,
         updated_at = NOW()`,
      [session.userId, provider, modelId, encryptedKey, resolvedBaseUrl],
    );

    return NextResponse.json({ success: true, useVulnradarAi: false });
  } catch (error) {
    console.error("AI config PUT error:", error);
    return NextResponse.json(
      { error: "Failed to save AI config" },
      { status: 500 },
    );
  }
});

// DELETE /api/v3/account/ai-config — reset to VulnRadar default. Removes the
// saved provider and keeps the account's AI on/off switch, which is returned
// so the settings tab shows what is stored rather than what it assumed.
export const DELETE = withErrorHandling(async () => {
  const session = await getSession();
  if (!session) return ApiResponse.unauthorized();

  try {
    const { aiDisabled } = await clearAiProviderConfig(session.userId);
    return NextResponse.json({
      success: true,
      useVulnradarAi: true,
      aiDisabled,
    });
  } catch (error) {
    console.error("AI config DELETE error:", error);
    return NextResponse.json(
      { error: "Failed to reset AI config" },
      { status: 500 },
    );
  }
});
