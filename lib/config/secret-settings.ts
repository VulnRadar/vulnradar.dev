/**
 * The secret system_settings at rest (enc-1).
 *
 * The registry marks ADMIN_ALERT_WEBHOOK_URL, ADMIN_ALERT_WEBHOOK_SECRET and
 * STAFF_OIDC_CLIENT_SECRET secret, which keeps them out of the admin API and
 * the audit log but left the row itself in the clear: a database read handed
 * over the staff SSO client secret and a Slack or Discord URL that posts into
 * the operator's alert channel. They are held the way webhook secrets, TOTP
 * seeds and AI keys are, under lib/auth/crypto.ts's AES-256-GCM.
 *
 * The prefix is what tells a sealed value from a legacy plaintext one. Without
 * it an OIDC client secret that happens to be valid base64 would be read as
 * ciphertext, fail to open and be lost, which is the trap lib/webhooks/secret.ts
 * documents for 64-hex webhook secrets.
 *
 * Server only: it reaches the encryption key.
 */
import { decryptApiKey, encryptApiKey } from "@/lib/auth/crypto";

export const SEALED_SETTING_PREFIX = "enc:v1:";

export function isSealedSetting(stored: string): boolean {
  return stored.startsWith(SEALED_SETTING_PREFIX);
}

/**
 * The value to store for a secret setting.
 *
 * '' stays '': it is how a secret is cleared, and a cleared secret has to keep
 * reading as unset. Without API_KEY_ENCRYPTION_KEY the plaintext is stored, as
 * encryptWebhookSecret does, so an install that never set the key keeps
 * working; the boot backfill seals it once the key is there. A key that is set
 * but malformed is left to encryptApiKey to refuse rather than silently
 * writing the credential in the clear.
 */
export function sealSetting(plain: string): string {
  if (plain === "") return "";
  if (!process.env.API_KEY_ENCRYPTION_KEY) return plain;
  return SEALED_SETTING_PREFIX + encryptApiKey(plain);
}

/**
 * The plaintext of a stored secret setting, or null when it is sealed and
 * neither API_KEY_ENCRYPTION_KEY nor PREVIOUS_API_KEY_ENCRYPTION_KEY opens it.
 * An unprefixed value is a row written before sealing existed and comes back
 * as it is. Logging is the caller's, which knows the key.
 */
export function openSetting(stored: string): string | null {
  if (!isSealedSetting(stored)) return stored;
  try {
    return decryptApiKey(stored.slice(SEALED_SETTING_PREFIX.length));
  } catch {
    return null;
  }
}
