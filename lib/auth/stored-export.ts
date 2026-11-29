/**
 * data_requests.data at rest.
 *
 * The data export is kept so the file can be downloaded again, and the file
 * opens every webhook address (webhooks.url_encrypted, enc-2) along with the
 * sessions, IPs, support mail and everything else the account holds. Stored
 * as plain TEXT, that copy put each of those back in the database in the
 * clear, so it goes through the same AES-256-GCM pipeline as the other
 * encrypted columns (lib/auth/crypto.ts).
 *
 * Telling the two forms apart needs no marker column: the route has only ever
 * stored JSON.stringify of an object, which starts with "{", and base64 has
 * no "{" in its alphabet. The boot backfill (lib/database/boot/backfills.ts)
 * selects on the same first character.
 */
import { decryptApiKey, encryptApiKey } from "@/lib/auth/crypto";
import { APP_NAME } from "@/lib/config/constants";

export function isPlaintextStoredExport(stored: string): boolean {
  return stored.startsWith("{");
}

/**
 * The value to store for an export. The key rule of encryptWebhookUrl: no key
 * at all keeps the copy as it is, so a self-hoster who never set one still has
 * a working re-download, and a key that is set but malformed is left to
 * encryptApiKey to refuse rather than writing the copy in the clear.
 */
export function sealStoredExport(json: string): string {
  return process.env.API_KEY_ENCRYPTION_KEY ? encryptApiKey(json) : json;
}

/**
 * The export a stored value holds, in either form. Null for ciphertext that
 * opens under neither the current key nor the previous one: serving the
 * ciphertext as the file would hand over something that looks like an export
 * and is not one.
 */
export function openStoredExport(
  stored: string | null | undefined,
): string | null {
  if (!stored) return null;
  if (isPlaintextStoredExport(stored)) return stored;
  try {
    return decryptApiKey(stored);
  } catch {
    console.error(
      `[${APP_NAME}] A stored data export is ciphertext that does not decrypt under API_KEY_ENCRYPTION_KEY or PREVIOUS_API_KEY_ENCRYPTION_KEY. It cannot be downloaded again; a new export replaces it.`,
    );
    return null;
  }
}
