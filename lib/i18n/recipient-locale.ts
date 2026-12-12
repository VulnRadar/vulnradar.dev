import pool from "@/lib/database/db";
import { DEFAULT_LOCALE, negotiateLocale, type Locale } from "./config";

/**
 * The language of the person a message goes TO.
 *
 * Never the request's: an admin resetting someone's password, a teammate
 * sending an invite, a support reply and a scheduled worker all act for one
 * person and write to another, and the cookie on the request (if there is a
 * request at all) is the sender's. The only source is the recipient's own
 * saved setting, users.locale, which signup and the language setting write.
 * An address with no account behind it, an account that never chose, and a
 * database that cannot answer all get English: a message must still go out.
 */

/**
 * A stored value as one of LOCALES. negotiateLocale already maps a regional
 * tag to the language we have (de-DE to de, pt to pt-BR) and anything else to
 * English, so a value written by an older build or by hand still lands.
 */
export function normalizeLocale(value: unknown): Locale {
  return typeof value === "string" ? negotiateLocale(value) : DEFAULT_LOCALE;
}

export interface Recipient {
  /** The account's id, when the caller has it. Preferred over the address. */
  userId?: number | null;
  /** The address the message is going to, used when there is no id. */
  email?: string | null;
}

export async function resolveRecipientLocale({
  userId,
  email,
}: Recipient): Promise<Locale> {
  try {
    if (userId) {
      const result = await pool.query<{ locale: string | null }>(
        "SELECT locale FROM users WHERE id = $1",
        [userId],
      );
      return normalizeLocale(result.rows[0]?.locale);
    }
    const address = email?.trim();
    if (address) {
      // lower() on both sides so idx_users_email_lower serves it.
      const result = await pool.query<{ locale: string | null }>(
        "SELECT locale FROM users WHERE lower(email) = lower($1)",
        [address],
      );
      return normalizeLocale(result.rows[0]?.locale);
    }
  } catch {
    // A failed lookup must not cost the recipient the message itself.
  }
  return DEFAULT_LOCALE;
}
