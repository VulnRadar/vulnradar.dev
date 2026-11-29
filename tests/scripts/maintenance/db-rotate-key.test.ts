import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { encryptApiKey, decryptApiKey } from "@/lib/auth/crypto";
import { generateSecret } from "@/lib/auth/totp";
import {
  BATCH_SIZE,
  parseArgs,
  rotationRefusal,
  runRotation,
  summaryLine,
} from "../../../scripts/maintenance/db-rotate-key.mjs";
import { buildMockClient } from "../_pg-mock";

/**
 * db:rotate-key against a fake pool (enc-4). What a fake can prove is the
 * script's own logic: what it refuses, that a dry run never writes, the batch
 * size, the compare-and-set on every UPDATE and the prefix of a sealed
 * setting. Whether that SQL does what it says on Postgres is
 * tests/integration/key-rotation.test.ts.
 */

const OLD_HEX = randomBytes(32).toString("hex");
const NEW_HEX = randomBytes(32).toString("hex");
const OTHER_HEX = randomBytes(32).toString("hex");

const saved = {
  current: process.env.API_KEY_ENCRYPTION_KEY,
  previous: process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY,
};

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function encryptUnder(hex: string, plaintext: string): string {
  const current = process.env.API_KEY_ENCRYPTION_KEY;
  process.env.API_KEY_ENCRYPTION_KEY = hex;
  try {
    return encryptApiKey(plaintext);
  } finally {
    restore("API_KEY_ENCRYPTION_KEY", current);
  }
}

function openUnder(hex: string, stored: string): string {
  const current = process.env.API_KEY_ENCRYPTION_KEY;
  const previous = process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY;
  process.env.API_KEY_ENCRYPTION_KEY = hex;
  delete process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY;
  try {
    return decryptApiKey(stored);
  } finally {
    restore("API_KEY_ENCRYPTION_KEY", current);
    restore("PREVIOUS_API_KEY_ENCRYPTION_KEY", previous);
  }
}

beforeEach(() => {
  process.env.API_KEY_ENCRYPTION_KEY = NEW_HEX;
  process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY = OLD_HEX;
});

afterEach(() => {
  restore("API_KEY_ENCRYPTION_KEY", saved.current);
  restore("PREVIOUS_API_KEY_ENCRYPTION_KEY", saved.previous);
});

type Row = Record<string, unknown>;

/**
 * An in-memory stand-in for the handful of statements the script issues: the
 * column listing, a keyset SELECT per column and the guarded UPDATE. Small on
 * purpose, so a statement the script starts issuing that this does not know
 * fails the test instead of being answered with nothing.
 */
function fakeDatabase(tables: Record<string, Row[]>) {
  const statements: string[] = [];
  const transactions: string[][] = [];
  let open: string[] | null = null;
  let beforeUpdate: (() => void) | null = null;
  let failUpdates = false;

  function run(sql: string, params: unknown[] = []) {
    statements.push(sql);
    if (sql.includes("information_schema.columns")) {
      const rows = Object.entries(tables).flatMap(([table, list]) =>
        Object.keys(list[0] ?? { id: 1 }).map((column) => ({
          table_name: table,
          column_name: column,
        })),
      );
      return { rows };
    }
    const select = sql.match(
      /^SELECT "(\w+)" AS pk, "(\w+)" AS value FROM "(\w+)"/,
    );
    if (select) {
      const [, pk, column, table] = select;
      const limit = Number(params[params.length - 1]);
      const after = sql.includes(`"${pk}" > $`)
        ? params[params.length - 2]
        : undefined;
      const filtered = (tables[table] ?? [])
        .filter((r) => r[column] !== null && r[column] !== undefined)
        .filter((r) => !sql.includes(`"url" = ''`) || r.url === "")
        .filter(
          (r) =>
            !sql.includes(`"key" = ANY`) ||
            (params[0] as string[]).includes(String(r.key)),
        )
        .filter((r) => after === undefined || Number(r[pk]) > Number(after))
        .sort((a, b) => Number(a[pk]) - Number(b[pk]))
        .slice(0, limit)
        .map((r) => ({ pk: r[pk], value: r[column] }));
      return { rows: filtered };
    }
    throw new Error(`Unrouted query in test mock: ${sql}`);
  }

  const pool = {
    query: vi.fn(async (sql: string, params?: unknown[]) => run(sql, params)),
    connect: vi.fn(async () =>
      buildMockClient((sql, params = []) => {
        if (sql === "BEGIN") {
          open = [];
          return {};
        }
        if (sql === "COMMIT") {
          transactions.push(open ?? []);
          open = null;
          return {};
        }
        if (sql === "ROLLBACK") {
          open = null;
          return {};
        }
        const update = sql.match(
          /^UPDATE "(\w+)" SET "(\w+)" = \$1 WHERE "(\w+)" = \$2 AND "\2" = \$3$/,
        );
        if (!update) throw new Error(`Unrouted client query: ${sql}`);
        if (failUpdates) throw new Error("simulated failure");
        beforeUpdate?.();
        beforeUpdate = null;
        open?.push(sql);
        const [, table, column, pk] = update;
        const row = (tables[table] ?? []).find(
          (r) => r[pk] === params[1] && r[column] === params[2],
        );
        if (!row) return { rowCount: 0 };
        row[column] = params[0];
        return { rowCount: 1 };
      }),
    ),
  };

  return {
    pool,
    tables,
    statements,
    transactions,
    onNextUpdate(fn: () => void) {
      beforeUpdate = fn;
    },
    failEveryUpdate() {
      failUpdates = true;
    },
  };
}

const writes = (statements: string[]) =>
  statements.filter((s) => /^\s*(UPDATE|INSERT|DELETE)/i.test(s));

describe("what db:rotate-key refuses", () => {
  it("refuses --apply without a previous key: there is nothing to move from", () => {
    delete process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY;
    expect(rotationRefusal({ apply: true })).toMatch(
      /PREVIOUS_API_KEY_ENCRYPTION_KEY is not set/,
    );
    expect(rotationRefusal({ apply: false })).toBeNull();
  });

  it("refuses --apply when the previous key is the current one", () => {
    process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY = NEW_HEX.toUpperCase();
    expect(rotationRefusal({ apply: true })).toMatch(/same key/);
    expect(rotationRefusal({ apply: false })).toBeNull();
  });

  it("refuses even a dry run when the previous key is malformed", () => {
    // Every value under the old key would be counted as unreadable, which
    // reads as data loss when it is a typo.
    process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY = "g".repeat(64);
    expect(rotationRefusal({ apply: false })).toMatch(/64-character hex/);
    expect(rotationRefusal({ apply: true })).toMatch(/64-character hex/);
  });

  it("refuses without a usable current key", () => {
    process.env.API_KEY_ENCRYPTION_KEY = "z".repeat(64);
    expect(rotationRefusal({ apply: false })).toMatch(/API_KEY_ENCRYPTION_KEY/);
  });

  it("runRotation itself refuses, not only the command line", async () => {
    delete process.env.PREVIOUS_API_KEY_ENCRYPTION_KEY;
    const db = fakeDatabase({ webhooks: [{ id: 1, secret: "x" }] });
    await expect(runRotation(db.pool, { apply: true })).rejects.toThrow(
      /PREVIOUS_API_KEY_ENCRYPTION_KEY/,
    );
    expect(db.pool.query).not.toHaveBeenCalled();
    expect(db.pool.connect).not.toHaveBeenCalled();
  });

  it("rejects --apply together with --dry-run", () => {
    expect(() => parseArgs(["--apply", "--dry-run"])).toThrow(/either/);
    expect(parseArgs([])).toMatchObject({ apply: false });
    expect(parseArgs(["--dry-run"])).toMatchObject({ apply: false });
    expect(parseArgs(["--apply", "--backup-taken"])).toMatchObject({
      apply: true,
      backupTaken: true,
    });
  });
});

describe("a dry run", () => {
  it("counts every state per column and writes nothing", async () => {
    const db = fakeDatabase({
      webhooks: [
        { id: 1, secret: encryptUnder(OLD_HEX, "s1"), url: "" },
        { id: 2, secret: encryptUnder(NEW_HEX, "s2"), url: "" },
        { id: 3, secret: encryptUnder(OTHER_HEX, "s3"), url: "" },
        { id: 4, secret: "a".repeat(64), url: "" },
      ],
    });
    const before = JSON.stringify(db.tables);
    const result = await runRotation(db.pool);
    expect(db.pool.connect).not.toHaveBeenCalled();
    expect(writes(db.statements)).toEqual([]);
    expect(JSON.stringify(db.tables)).toBe(before);
    expect(result.columns.find((c) => c.column === "secret")).toMatchObject({
      table: "webhooks",
      current: 1,
      previous: 1,
      unreadable: 1,
      plaintext: 1,
      moved: 0,
    });
    expect(result.totals.previous).toBe(1);
    expect(summaryLine(result)).toMatch(
      /1 stored value\(s\) still open only under PREVIOUS_API_KEY_ENCRYPTION_KEY/,
    );
  });

  it("skips a column this schema does not have", async () => {
    const db = fakeDatabase({ webhooks: [{ id: 1, secret: "x" }] });
    const result = await runRotation(db.pool);
    expect(result.columns.map((c) => `${c.table}.${c.column}`)).toEqual([
      "webhooks.secret",
    ]);
  });
});

describe("--apply", () => {
  it("moves a value on the previous key, guarded on the value it read", async () => {
    const db = fakeDatabase({
      user_ai_configs: [
        { id: 1, api_key_encrypted: encryptUnder(OLD_HEX, "sk-old") },
        { id: 2, api_key_encrypted: encryptUnder(NEW_HEX, "sk-new") },
      ],
    });
    const untouched = db.tables.user_ai_configs[1].api_key_encrypted;
    const result = await runRotation(db.pool, { apply: true });
    const moved = db.tables.user_ai_configs[0].api_key_encrypted as string;
    expect(openUnder(NEW_HEX, moved)).toBe("sk-old");
    expect(db.tables.user_ai_configs[1].api_key_encrypted).toBe(untouched);
    expect(result.totals).toMatchObject({ moved: 1, skipped: 0 });
    for (const sql of db.transactions.flat()) {
      expect(sql).toMatch(/WHERE "id" = \$2 AND "api_key_encrypted" = \$3$/);
    }
  });

  it("re-encrypts at most 200 rows per batch, each batch its own transaction", async () => {
    expect(BATCH_SIZE).toBe(200);
    const rows = Array.from({ length: 450 }, (_, i) => ({
      id: i + 1,
      secret: encryptUnder(OLD_HEX, `s${i}`),
      url: "",
    }));
    const db = fakeDatabase({ webhooks: rows });
    const result = await runRotation(db.pool, { apply: true });
    expect(db.transactions.map((t) => t.length)).toEqual([200, 200, 50]);
    expect(result.totals.moved).toBe(450);
    const limits = db.pool.query.mock.calls
      .filter(([sql]) => String(sql).includes(" AS pk, "))
      .map(([, params]) => (params as unknown[]).at(-1));
    expect(new Set(limits)).toEqual(new Set([200]));
  });

  it("reads stored exports in smaller batches, since one can be very large", async () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({
      id: i + 1,
      data: encryptUnder(OLD_HEX, JSON.stringify({ n: i })),
    }));
    const db = fakeDatabase({ data_requests: rows });
    const result = await runRotation(db.pool, { apply: true });
    expect(db.transactions.map((t) => t.length)).toEqual([10, 10, 5]);
    expect(result.totals.moved).toBe(25);
  });

  it("never re-encrypts a pre-4.0.0 API key, but counts one on the previous key against removing it", async () => {
    // The boot step converts it to a digest under either key; dropping the
    // previous key before that strands the key for good.
    const legacy = encryptUnder(OLD_HEX, "vr_live_legacy");
    const db = fakeDatabase({ api_keys: [{ id: 1, key_encrypted: legacy }] });
    const result = await runRotation(db.pool, { apply: true });
    expect(db.tables.api_keys[0].key_encrypted).toBe(legacy);
    expect(db.pool.connect).not.toHaveBeenCalled();
    expect(result.columns.find((c) => c.table === "api_keys")).toEqual(
      expect.objectContaining({ countOnly: true, previous: 1, moved: 0 }),
    );
    expect(summaryLine(result)).toMatch(
      /Keep PREVIOUS_API_KEY_ENCRYPTION_KEY: 1 stored value/,
    );
  });

  it("keeps a concurrent edit and reports the row as skipped", async () => {
    const db = fakeDatabase({
      webhooks: [{ id: 1, secret: encryptUnder(OLD_HEX, "old"), url: "" }],
    });
    const newer = encryptUnder(NEW_HEX, "saved-meanwhile");
    db.onNextUpdate(() => {
      db.tables.webhooks[0].secret = newer;
    });
    const result = await runRotation(db.pool, { apply: true });
    expect(db.tables.webhooks[0].secret).toBe(newer);
    expect(result.totals).toMatchObject({ moved: 0, skipped: 1 });
  });

  it("leaves an unreadable value and a plaintext one byte for byte", async () => {
    const unreadable = encryptUnder(OTHER_HEX, "lost");
    const db = fakeDatabase({
      webhooks: [
        { id: 1, secret: unreadable, url: "" },
        { id: 2, secret: "b".repeat(64), url: "" },
      ],
    });
    const result = await runRotation(db.pool, { apply: true });
    expect(db.tables.webhooks[0].secret).toBe(unreadable);
    expect(db.tables.webhooks[1].secret).toBe("b".repeat(64));
    expect(db.pool.connect).not.toHaveBeenCalled();
    expect(result.totals).toMatchObject({ unreadable: 1, plaintext: 1 });
    expect(summaryLine(result)).toMatch(/safe to remove/);
  });

  it("keeps the enc:v1: prefix on a sealed setting and only reads secret keys", async () => {
    const sealed = "enc:v1:" + encryptUnder(OLD_HEX, "oidc-client-secret");
    const db = fakeDatabase({
      system_settings: [
        { id: 1, key: "STAFF_OIDC_CLIENT_SECRET", value: sealed },
        { id: 2, key: "ADMIN_ALERT_WEBHOOK_URL", value: "" },
        { id: 3, key: "SITE_NAME", value: "enc:v1:not-a-secret-setting" },
      ],
    });
    const result = await runRotation(db.pool, { apply: true });
    const stored = db.tables.system_settings[0].value as string;
    expect(stored.startsWith("enc:v1:")).toBe(true);
    expect(openUnder(NEW_HEX, stored.slice("enc:v1:".length))).toBe(
      "oidc-client-secret",
    );
    expect(db.tables.system_settings[2].value).toBe(
      "enc:v1:not-a-secret-setting",
    );
    expect(result.columns.find((c) => c.table === "system_settings")).toEqual(
      expect.objectContaining({ previous: 1, moved: 1, unreadable: 0 }),
    );
  });

  it("does not rewrite a TOTP seed that opens to something that is not a seed", async () => {
    const garbage = encryptUnder(OLD_HEX, "not a base32 seed");
    const seed = generateSecret();
    const db = fakeDatabase({
      users: [
        { id: 1, totp_secret: garbage },
        { id: 2, totp_secret: encryptUnder(OLD_HEX, seed) },
      ],
    });
    const result = await runRotation(db.pool, { apply: true });
    expect(db.tables.users[0].totp_secret).toBe(garbage);
    expect(openUnder(NEW_HEX, db.tables.users[1].totp_secret as string)).toBe(
      seed,
    );
    expect(result.columns.find((c) => c.column === "totp_secret")).toEqual(
      expect.objectContaining({ previous: 1, unreadable: 1, moved: 1 }),
    );
  });

  it("is a no-op the second time", async () => {
    const db = fakeDatabase({
      webhooks: [{ id: 1, secret: encryptUnder(OLD_HEX, "s"), url: "" }],
    });
    await runRotation(db.pool, { apply: true });
    const after = JSON.stringify(db.tables);
    db.transactions.length = 0;
    const second = await runRotation(db.pool, { apply: true });
    expect(second.totals).toMatchObject({ previous: 0, moved: 0 });
    expect(db.transactions).toEqual([]);
    expect(JSON.stringify(db.tables)).toBe(after);
    expect(summaryLine(second)).toMatch(/safe to remove/);
  });

  it("rolls back a batch that fails and stops, so a rerun picks it up", async () => {
    const original = encryptUnder(OLD_HEX, "s");
    const db = fakeDatabase({
      webhooks: [{ id: 1, secret: original, url: "" }],
    });
    db.failEveryUpdate();
    await expect(runRotation(db.pool, { apply: true })).rejects.toThrow(
      /simulated failure/,
    );
    expect(db.transactions).toEqual([]);
    expect(db.tables.webhooks[0].secret).toBe(original);
  });
});
