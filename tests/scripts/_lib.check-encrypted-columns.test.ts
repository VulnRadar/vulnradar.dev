import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomBytes } from "node:crypto";
import { encryptApiKey } from "@/lib/auth/crypto";
import { isPlaintextStoredExport } from "@/lib/auth/stored-export";
import { SEALED_SETTING_PREFIX } from "@/lib/config/secret-settings";
import { isSecretSetting, SETTINGS_REGISTRY } from "@/lib/config/registry";
import { diagnose } from "../../scripts/_lib/_lib.check-encrypted-columns.mjs";
import {
  ENCRYPTED_COLUMNS,
  LEGACY_API_KEY_COLUMN,
  SECRET_SETTING_KEYS,
  SEALED_PREFIX,
} from "../../scripts/_lib/_lib.encrypted-columns.mjs";
import { makeQueryRouterPool, containsAll } from "./_query-router-mock";

const KEY_HEX = randomBytes(32).toString("hex");
const originalKey = process.env.API_KEY_ENCRYPTION_KEY;
beforeAll(() => {
  process.env.API_KEY_ENCRYPTION_KEY = KEY_HEX;
});
afterAll(() => {
  if (originalKey === undefined) delete process.env.API_KEY_ENCRYPTION_KEY;
  else process.env.API_KEY_ENCRYPTION_KEY = originalKey;
});

function ctxWith(
  tables: string[],
  columnsDetailed: Record<string, Array<{ name: string }>>,
) {
  return {
    tables: new Set(tables),
    columnsDetailed,
    primaryKeys: {},
    foreignKeys: [],
    checkConstraintEnums: [],
  };
}

describe("the registry", () => {
  const registered = ENCRYPTED_COLUMNS.map(
    (c: { table: string; column: string }) => `${c.table}.${c.column}`,
  );

  it("no longer rotates api_keys.key_encrypted, which 4.0.0 empties", () => {
    // The boot migration turns every one into a digest, so re-encrypting it
    // under the new key would only keep a reversible copy of the key alive.
    expect(registered).not.toContain("api_keys.key_encrypted");
    expect(LEGACY_API_KEY_COLUMN).toMatchObject({
      table: "api_keys",
      column: "key_encrypted",
      repairKind: "revoke_and_clear_api_key",
    });
  });

  it("covers this release's ciphertext", () => {
    expect(registered).toEqual(
      expect.arrayContaining([
        "webhooks.url_encrypted",
        "system_settings.value",
        "data_requests.data",
      ]),
    );
  });

  it("lists exactly the settings the app seals", () => {
    const sealed = Object.keys(SETTINGS_REGISTRY).filter(isSecretSetting);
    expect([...SECRET_SETTING_KEYS].sort()).toEqual(sealed.sort());
    expect(SEALED_PREFIX).toBe(SEALED_SETTING_PREFIX);
  });

  it("calls a stored export plaintext exactly when the app does", () => {
    const column = ENCRYPTED_COLUMNS.find(
      (c) => c.table === "data_requests" && c.column === "data",
    );
    expect(column?.isPlaintext).toBeTypeOf("function");
    const samples = [
      '{"user":{}}',
      "{",
      ' {"user":{}}',
      '\n{"user":{}}',
      "\t{",
      encryptApiKey('{"user":{}}'),
      "plain text",
      "",
    ];
    for (const sample of samples) {
      expect(column?.isPlaintext?.(sample), JSON.stringify(sample)).toBe(
        isPlaintextStoredExport(sample),
      );
    }
  });
});

describe("encrypted-columns: legacy api_keys.key_encrypted", () => {
  const ctx = ctxWith(["api_keys"], {
    api_keys: [
      { name: "id" },
      { name: "key_encrypted" },
      { name: "key_locator" },
    ],
  });

  it("revokes and clears a key neither key opens, which the boot reports on every start", async () => {
    const pool = makeQueryRouterPool([
      {
        match: containsAll('FROM "api_keys"'),
        handler: () => ({
          rows: [{ id: 1, key_encrypted: "not-valid-ciphertext" }],
        }),
      },
    ]);
    const { findings } = await diagnose(pool, ctx);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe("auto-fixable");
    expect(findings[0].repair?.sql).toBe(
      'UPDATE "api_keys" SET "key_encrypted" = NULL, key_locator = NULL, revoked_at = COALESCE(revoked_at, NOW()) WHERE "id" IN (1)',
    );
  });

  it("leaves a key that opens alone: the next boot turns it into a digest", async () => {
    const pool = makeQueryRouterPool([
      {
        match: containsAll('FROM "api_keys"'),
        handler: () => ({
          rows: [{ id: 3, key_encrypted: encryptApiKey("vr_live_real") }],
        }),
      },
    ]);
    const { findings } = await diagnose(pool, ctx);
    expect(findings).toHaveLength(0);
  });

  it("skips the whole check gracefully when the table doesn't exist on this schema", async () => {
    const pool = makeQueryRouterPool([]); // any call is a bug
    const { findings } = await diagnose(pool, ctxWith([], {}));
    expect(findings).toHaveLength(0);
    expect(pool.query).not.toHaveBeenCalled();
  });
});

describe("encrypted-columns: discord_connections (paired columns)", () => {
  const ctx = ctxWith(["discord_connections"], {
    discord_connections: [
      { name: "id" },
      { name: "access_token" },
      { name: "refresh_token" },
    ],
  });

  it("reports ONE finding for the whole row when either token fails to decrypt, repaired via delete_row", async () => {
    const pool = makeQueryRouterPool([
      {
        match: containsAll('FROM "discord_connections"'),
        handler: () => ({
          rows: [
            { id: 9, access_token: "garbage", refresh_token: "also-garbage" },
          ],
        }),
      },
    ]);
    const { findings } = await diagnose(pool, ctx);
    expect(findings).toHaveLength(1);
    expect(findings[0].severity).toBe("auto-fixable");
    expect(findings[0].repair?.sql).toContain(
      'DELETE FROM "discord_connections"',
    );
    expect(findings[0].repair?.sql).toContain("IN (9)");
  });

  it("does not flag a row where both tokens decrypt fine", async () => {
    const pool = makeQueryRouterPool([
      {
        match: containsAll('FROM "discord_connections"'),
        handler: () => ({
          rows: [
            {
              id: 10,
              access_token: encryptApiKey("access-token-value"),
              refresh_token: encryptApiKey("refresh-token-value"),
            },
          ],
        }),
      },
    ]);
    const { findings } = await diagnose(pool, ctx);
    expect(findings).toHaveLength(0);
  });
});

describe("encrypted-columns: user_ai_configs.api_key_encrypted (clear_column)", () => {
  it("clears the column without touching anything else", async () => {
    const ctx = ctxWith(["user_ai_configs"], {
      user_ai_configs: [{ name: "id" }, { name: "api_key_encrypted" }],
    });
    const pool = makeQueryRouterPool([
      {
        match: containsAll('FROM "user_ai_configs"'),
        handler: () => ({ rows: [{ id: 4, api_key_encrypted: "garbage" }] }),
      },
    ]);
    const { findings } = await diagnose(pool, ctx);
    expect(findings).toHaveLength(1);
    expect(findings[0].repair?.sql).toBe(
      'UPDATE "user_ai_configs" SET "api_key_encrypted" = NULL WHERE "id" IN (4)',
    );
  });
});

describe("encrypted-columns: webhooks", () => {
  const ctx = ctxWith(["webhooks"], {
    webhooks: [
      { name: "id" },
      { name: "secret" },
      { name: "url" },
      { name: "url_encrypted" },
    ],
  });

  it("pauses a webhook whose address opens under neither key", async () => {
    const pool = makeQueryRouterPool([
      {
        match: containsAll('FROM "webhooks"', "\"url\" = ''"),
        handler: () => ({ rows: [{ id: 5, url_encrypted: "garbage" }] }),
      },
      {
        match: containsAll('FROM "webhooks"'),
        handler: () => ({ rows: [] }),
      },
    ]);
    const { findings } = await diagnose(pool, ctx);
    expect(findings).toHaveLength(1);
    expect(findings[0].column).toBe("url_encrypted");
    expect(findings[0].repair?.sql).toBe(
      'UPDATE "webhooks" SET active = false, "url_encrypted" = NULL WHERE "id" IN (5)',
    );
  });

  it("only reads an address whose plaintext column is empty", async () => {
    // A row with url set is read from url, so its ciphertext is not what
    // delivery depends on, and pausing it would stop a working webhook.
    const pool = makeQueryRouterPool([
      {
        match: containsAll('FROM "webhooks"'),
        handler: () => ({ rows: [] }),
      },
    ]);
    await diagnose(pool, ctx);
    const addressQuery = pool.query.mock.calls
      .map(([sql]) => String(sql))
      .find((sql) => sql.includes('"url_encrypted" IS NOT NULL'));
    expect(addressQuery).toContain(`"url" = ''`);
  });

  it("does not clear a signing secret still stored in plain text", async () => {
    // A 64-hex secret is what 3.x stored and readWebhookSecret still signs
    // with; the boot backfill encrypts it. It never opened under a key, and
    // that is not corruption.
    const pool = makeQueryRouterPool([
      {
        match: containsAll('FROM "webhooks"', '"secret" IS NOT NULL'),
        handler: () => ({ rows: [{ id: 6, secret: "a".repeat(64) }] }),
      },
      {
        match: containsAll('FROM "webhooks"'),
        handler: () => ({ rows: [] }),
      },
    ]);
    const { findings } = await diagnose(pool, ctx);
    expect(findings).toHaveLength(0);
  });
});

describe("encrypted-columns: system_settings.value (sealed secret settings)", () => {
  const ctx = ctxWith(["system_settings"], {
    system_settings: [{ name: "id" }, { name: "key" }, { name: "value" }],
  });

  function poolWith(rows: Record<string, unknown>[]) {
    return makeQueryRouterPool([
      {
        match: containsAll('FROM "system_settings"', '"key" = ANY($1'),
        handler: (_sql, params) => {
          expect(params?.[0]).toEqual(SECRET_SETTING_KEYS);
          return { rows };
        },
      },
    ]);
  }

  it("resets a sealed setting neither key opens to its default, as the admin reset does", async () => {
    const { findings } = await diagnose(
      poolWith([
        {
          id: 7,
          value: SEALED_SETTING_PREFIX + "bm90LWNpcGhlcnRleHQtYXQtYWxsLWhlcmU=",
        },
      ]),
      ctx,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].repair?.sql).toBe(
      'DELETE FROM "system_settings" WHERE "id" IN (7)',
    );
  });

  it("opens the value after the prefix", async () => {
    const { findings } = await diagnose(
      poolWith([
        { id: 8, value: SEALED_SETTING_PREFIX + encryptApiKey("oidc-secret") },
      ]),
      ctx,
    );
    expect(findings).toHaveLength(0);
  });

  it("leaves an unsealed value and a cleared one alone", async () => {
    const { findings } = await diagnose(
      poolWith([
        { id: 9, value: "https://hooks.slack.test/services/T/B/legacy" },
        { id: 10, value: "" },
      ]),
      ctx,
    );
    expect(findings).toHaveLength(0);
  });
});

describe("encrypted-columns: data_requests.data (the stored export)", () => {
  const ctx = ctxWith(["data_requests"], {
    data_requests: [{ name: "id" }, { name: "data" }],
  });

  it("clears a stored export neither key opens, which only costs a re-export", async () => {
    const pool = makeQueryRouterPool([
      {
        match: containsAll('FROM "data_requests"'),
        handler: () => ({
          rows: [{ id: 11, data: "garbagegarbagegarbagegarbage==" }],
        }),
      },
    ]);
    const { findings } = await diagnose(pool, ctx);
    expect(findings).toHaveLength(1);
    expect(findings[0].repair?.sql).toBe(
      'UPDATE "data_requests" SET "data" = NULL WHERE "id" IN (11)',
    );
  });

  it("leaves an export written in plain JSON for the boot backfill", async () => {
    const pool = makeQueryRouterPool([
      {
        match: containsAll('FROM "data_requests"'),
        handler: () => ({
          rows: [{ id: 12, data: JSON.stringify({ user: {} }, null, 2) }],
        }),
      },
    ]);
    const { findings } = await diagnose(pool, ctx);
    expect(findings).toHaveLength(0);
  });
});

describe("encrypted-columns: encryption not configured", () => {
  it("reports a needs-human 'could not check' finding instead of guessing", async () => {
    const saved = process.env.API_KEY_ENCRYPTION_KEY;
    delete process.env.API_KEY_ENCRYPTION_KEY;
    try {
      const ctx = ctxWith(["api_keys"], {
        api_keys: [
          { name: "id" },
          { name: "key_encrypted" },
          { name: "key_locator" },
        ],
      });
      const pool = makeQueryRouterPool([]); // must not query row data without a key
      const { findings } = await diagnose(pool, ctx);
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe("needs-human");
      expect(findings[0].description).toContain(
        "API_KEY_ENCRYPTION_KEY is not configured",
      );
      expect(pool.query).not.toHaveBeenCalled();
    } finally {
      process.env.API_KEY_ENCRYPTION_KEY = saved;
    }
  });
});
