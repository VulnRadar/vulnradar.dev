/**
 * VulnRadar — Registry of columns encrypted via lib/auth/crypto.ts's
 * encryptApiKey/decryptApiKey (the same AES-256-GCM pipeline
 * scripts/_lib/_lib.2fa-crypto-mirror.mjs already mirrors for
 * users.totp_secret).
 *
 * Found by grepping the codebase for every `encryptApiKey(`/
 * `decryptApiKey(` call site (not by guessing): lib/discord/discord-utils.ts,
 * app/api/auth/discord/callback/route.ts,
 * app/api/v3/account/ai-config/route.ts, lib/github/github-connections.ts,
 * lib/webhooks/secret.ts, lib/config/secret-settings.ts, the stored data
 * export, plus lib/auth/security-migration.ts and the 2FA routes
 * (users.totp_secret, already owned by scripts/maintenance/db-diagnose-2fa.mjs /
 * scripts/maintenance/db-repair-2fa.mjs -- deliberately NOT in
 * ENCRYPTED_COLUMNS, so db:diagnose does not report or repair it twice; see
 * db-diagnose.mjs, which calls into the 2FA tool directly and folds its
 * summary into this tool's report instead of reimplementing it). db:rotate-key
 * still has to move it, so it is TOTP_SECRET_COLUMN below.
 *
 * Two consumers read this list: db:diagnose (and db:repair after it) through
 * _lib.check-encrypted-columns.mjs, and db:rotate-key, which re-encrypts every
 * entry still on PREVIOUS_API_KEY_ENCRYPTION_KEY. A column missing here is a
 * column a rotation leaves under the old key forever.
 *
 * What an entry may carry besides its table and column:
 *
 *   - `rowFilter`: SQL ANDed into every SELECT of the column, with its own
 *     params from $1. For a table where only some rows hold ciphertext.
 *   - `prefix`: a marker in front of the ciphertext. Stripped before a decrypt
 *     and put back on a write; a value without it was never encrypted.
 *   - `isPlaintext(stored)`: true for a value that was never encrypted, which
 *     the boot backfill encrypts. Such a value is neither broken nor on a key.
 *   - `isGenuine(plaintext)`: a check on what opened, for a column where AES
 *     succeeding is not proof enough (the TOTP seed).
 *   - `rotationBatchSize`: fewer rows per db:rotate-key batch than its default,
 *     for a column whose values are large enough that 200 of them at once
 *     would not fit in memory.
 *
 * `repairKind` records the ONE safe repair for each column, each
 * mirroring an already-existing, precedented app action for "this
 * credential is dead, stop pretending it works":
 *
 *   - "clear_column": the column is nullable and unrelated to any other
 *     stored auth material -- set it to NULL. Precedent:
 *     app/api/v3/account/ai-config/route.ts's own GET handler already
 *     treats a decrypt failure on api_key_encrypted as "no key" (catches
 *     the error and returns null), so clearing it changes nothing the
 *     user could already observe.
 *   - "revoke_and_clear_api_key": a pre-4.0.0 api_keys row whose ciphertext
 *     neither key opens. The boot migration cannot turn it into a digest, so
 *     it already cannot authenticate, and it is reported on every start until
 *     something clears it. Mark it honestly revoked (revoked_at = NOW() if not
 *     already set) and clear the ciphertext and its locator.
 *   - "delete_row": discord_connections.access_token is NOT NULL, so
 *     nulling isn't an option, and a connection with a dead token is
 *     useless (every read decrypts both tokens together in
 *     lib/discord/discord-utils.ts's getDiscordConnection). Precedent:
 *     app/api/v3/account/discord/route.ts's own "disconnect" action is
 *     `DELETE FROM discord_connections WHERE user_id = $1` -- a normal,
 *     already-self-service, non-security-sensitive action a user can
 *     already trigger themselves at will. Forcing the same outcome here
 *     is not a new capability, just automating what reconnecting Discord
 *     would produce anyway.
 *   - "deactivate_webhook": the webhook's address does not open. Nothing is
 *     sent to it already (lib/webhooks/secret.ts's readWebhookUrl), so pause
 *     it and clear the ciphertext: its owner sees it paused and enters the
 *     URL again, which is the edit they would have had to make anyway.
 */
import { looksLikeTotpSecret } from "./_lib.2fa-crypto-mirror.mjs";

/**
 * The settings lib/config/registry.ts marks `secret: true`, which
 * lib/config/secret-settings.ts seals. Listed by hand because a plain .mjs
 * cannot import the registry; tests/scripts/_lib.check-encrypted-columns.test.ts
 * compares the two, so a setting marked secret later fails a test until it is
 * added here.
 */
export const SECRET_SETTING_KEYS = [
  "ADMIN_ALERT_WEBHOOK_URL",
  "ADMIN_ALERT_WEBHOOK_SECRET",
  "DISCORD_CHANGELOG_WEBHOOK_URL",
  "STAFF_OIDC_CLIENT_SECRET",
];

/** lib/config/secret-settings.ts's SEALED_SETTING_PREFIX. */
export const SEALED_PREFIX = "enc:v1:";

/** What POST /api/v3/webhooks generated before secrets were encrypted. */
const PLAINTEXT_WEBHOOK_SECRET = /^[0-9a-f]{64}$/;

export const ENCRYPTED_COLUMNS = [
  {
    table: "discord_connections",
    column: "access_token",
    nullable: false,
    repairKind: "delete_row",
    pairedColumn: "refresh_token",
    source: "lib/discord/discord-utils.ts, app/api/v3/account/discord/route.ts",
  },
  {
    table: "discord_connections",
    column: "refresh_token",
    nullable: true,
    repairKind: "delete_row",
    pairedColumn: "access_token",
    source: "lib/discord/discord-utils.ts, app/api/v3/account/discord/route.ts",
  },
  {
    table: "user_ai_configs",
    column: "api_key_encrypted",
    nullable: true,
    repairKind: "clear_column",
    source: "app/api/v3/account/ai-config/route.ts",
  },
  {
    // github_connections.access_token_encrypted was missing from this
    // registry from the start, so db:diagnose has never inspected it even
    // though lib/github/github-connections.ts encrypts it with the same
    // helper as everything else here. NOT NULL (instrumentation.ts:2216),
    // so clearing is not an option; the precedent for delete_row is the
    // same as Discord's, a disconnect the user can already perform
    // themselves (lib/github/github-connections.ts:121 is
    // `DELETE FROM github_connections WHERE user_id = $1`), and
    // reconnecting GitHub produces exactly this outcome anyway.
    table: "github_connections",
    column: "access_token_encrypted",
    nullable: false,
    repairKind: "delete_row",
    source: "lib/github/github-connections.ts",
  },
  {
    // Added when the webhook signing secret moved from plaintext to
    // AES-256-GCM. Nullable, and lib/webhooks/delivery.ts already handles a
    // null secret by delivering the payload unsigned and logging why, so
    // clearing an undecryptable value degrades exactly as the delivery path
    // already expects rather than dropping the webhook. A 64-hex value is a
    // secret from before that change, which readWebhookSecret still signs
    // with: clearing it would break a working webhook.
    table: "webhooks",
    column: "secret",
    nullable: true,
    repairKind: "clear_column",
    isPlaintext: (stored) => PLAINTEXT_WEBHOOK_SECRET.test(stored),
    source: "lib/webhooks/secret.ts",
  },
  {
    // The address, encrypted since 4.0.0 (enc-2). A row whose url column is
    // not empty is read from url instead (readWebhookUrl), and the boot
    // migration replaces its ciphertext on the next start, so only rows with
    // an empty url depend on this value.
    table: "webhooks",
    column: "url_encrypted",
    nullable: true,
    repairKind: "deactivate_webhook",
    rowFilter: { sql: `"url" = ''`, params: [] },
    source: "lib/webhooks/secret.ts",
  },
  {
    // The secret settings, sealed since 4.0.0 (enc-1). Deleting the row is
    // what the admin panel's reset does, and puts the setting back to its
    // default; the operator enters the value again.
    table: "system_settings",
    column: "value",
    nullable: false,
    repairKind: "delete_row",
    rowFilter: {
      sql: `"key" = ANY($1::text[])`,
      params: [SECRET_SETTING_KEYS],
    },
    prefix: SEALED_PREFIX,
    source: "lib/config/secret-settings.ts",
  },
  {
    // The copy of a data export kept for a re-download. A value that opens
    // under neither key costs its owner nothing but a new export. One still
    // in plain JSON was written before the copy was encrypted and is the boot
    // backfill's to seal; base64 never starts with "{". One export can hold
    // up to 10,000 scans with their findings (EXPORT_MAX_SCANS in the
    // data-request route), and db:rotate-key holds a whole batch in memory,
    // in the container the app is running in.
    table: "data_requests",
    column: "data",
    nullable: true,
    repairKind: "clear_column",
    rotationBatchSize: 10,
    isPlaintext: (stored) => stored.startsWith("{"),
    source: "app/api/v3/data-request/route.ts",
  },
  {
    // An off-site backup target's credentials, sealed as one JSON string.
    // Clearing it leaves the target asking for its secret again, the same
    // state as a secret that will not open: the target is skipped, never sent
    // half-configured, until an admin enters the secret again.
    table: "backup_targets",
    column: "secret_sealed",
    nullable: true,
    repairKind: "clear_column",
    source: "lib/database/schema/02-features.mjs (BACKUP_TARGETS_SQL)",
  },
];

/**
 * api_keys.key_encrypted, which 4.0.0 empties: the boot migration
 * (hashStoredApiKeys in lib/auth/security-migration.ts) opens each pre-4.0.0
 * key under either key and stores its digest instead. Diagnosed, so a row it
 * cannot open gets a repair, but never rotated: re-encrypting it would only
 * keep a reversible copy of a customer's key alive for longer.
 */
export const LEGACY_API_KEY_COLUMN = {
  table: "api_keys",
  column: "key_encrypted",
  nullable: true,
  repairKind: "revoke_and_clear_api_key",
  source: "lib/auth/security-migration.ts",
};

/** users.totp_secret, for db:rotate-key only (see the header). */
export const TOTP_SECRET_COLUMN = {
  table: "users",
  column: "totp_secret",
  nullable: true,
  // A plaintext seed from before seeds were encrypted, which the boot
  // migration encrypts (the same test as lib/auth/security-migration.ts).
  isPlaintext: (stored) => /^[A-Z2-7]{16,}=*$/.test(stored),
  // A value that opens to something that is not a seed is the corruption
  // _lib.2fa-crypto-mirror.mjs describes. Rewriting it under the new key
  // would make it look healthy; db:diagnose-2fa is where it belongs.
  isGenuine: looksLikeTotpSecret,
  source: "app/api/v3/auth/2fa/setup/route.ts",
};

/**
 * The ciphertext inside a stored value, or null when it holds none: empty, a
 * value without the column's prefix, or one the column calls plaintext.
 */
export function ciphertextOf(col, stored) {
  if (typeof stored !== "string" || stored === "") return null;
  if (col.prefix) {
    return stored.startsWith(col.prefix)
      ? stored.slice(col.prefix.length)
      : null;
  }
  if (col.isPlaintext?.(stored)) return null;
  return stored;
}

/** The value to store for a ciphertext, with the column's prefix back on. */
export function storedFormOf(col, ciphertext) {
  return (col.prefix ?? "") + ciphertext;
}
