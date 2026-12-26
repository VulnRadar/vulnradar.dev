import { randomBytes } from "node:crypto";
import pool from "@/lib/database/db";
import {
  REFERRAL_CODE_ALPHABET,
  REFERRAL_CODE_LENGTH,
  isReferralCode,
} from "@/lib/referrals/states";

const MAX_ATTEMPTS = 5;

/** The badge a member wears while their code works (schema/seeds.mjs). */
export const REFERRAL_BADGE = "referral_partner";

/** 8 characters from 40 random bits. 256 is a multiple of 32, so masking
 *  each byte to 5 bits keeps every character equally likely. */
export function generateReferralCode(): string {
  const bytes = randomBytes(REFERRAL_CODE_LENGTH);
  let out = "";
  for (const byte of bytes) out += REFERRAL_CODE_ALPHABET[byte & 31];
  return out;
}

/** The code as it is stored, or null for anything that cannot be one.
 *  Case is forgiven because people type codes; nothing else is. */
export function normaliseReferralCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const upper = value.trim().toUpperCase();
  return isReferralCode(upper) ? upper : null;
}

export type JoinResult =
  { joined: true; code: string; created: boolean } | { joined: false };

/**
 * Give the user a code, or return the one they already have.
 *
 * Somebody who left gets their own code back, so the links they shared work
 * again. Not when staff had turned it off: leaving and joining again must not
 * undo that.
 *
 * A candidate is refused when it was ever issued before, not only when it is
 * live: referral_codes.code catches a live or disabled one, and referrals.code
 * and referral_click_days.code catch one whose row is gone (a deleted
 * referrer's code cascades away, its referrals and counters stay). Reissuing
 * one would hand the new owner somebody else's history and old links.
 */
export async function joinWithNewCode(
  userId: number,
  termsVersion: string,
): Promise<JoinResult> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const existing = await pool.query<{
      code: string;
      left_at: Date | null;
      disabled_reason: string | null;
    }>(
      "SELECT code, left_at, disabled_reason FROM referral_codes WHERE user_id = $1",
      [userId],
    );
    const row = existing.rows[0];
    if (row && !row.left_at) {
      return { joined: true, code: row.code, created: false };
    }
    if (row) {
      if (row.disabled_reason !== "left") return { joined: false };
      const back = await pool.query<{ code: string }>(
        `WITH joined AS (
           UPDATE referral_codes
              SET left_at = NULL, disabled_at = NULL, disabled_reason = NULL,
                  joined_at = now(), terms_version = $2
            WHERE user_id = $1 AND left_at IS NOT NULL
              AND disabled_reason = 'left'
            RETURNING user_id, code
         ), badge AS (
           INSERT INTO user_badges (user_id, badge_id)
           SELECT j.user_id, b.id FROM joined j
             JOIN badges b ON b.name = $3
           ON CONFLICT DO NOTHING
         )
         SELECT code FROM joined`,
        [userId, termsVersion, REFERRAL_BADGE],
      );
      if (back.rows[0]) {
        return { joined: true, code: back.rows[0].code, created: false };
      }
      // A second tab joined first: the next pass reads what it left.
      continue;
    }

    const candidate = generateReferralCode();
    // ON CONFLICT DO NOTHING covers both a second join racing this one (the
    // user_id key) and a candidate another user just took (the code key); the
    // loop reads which it was.
    // $2 is cast because Postgres reads it as varchar for the column and text
    // for the comparisons, and refuses a parameter with two types.
    const inserted = await pool.query<{ code: string }>(
      `WITH joined AS (
         INSERT INTO referral_codes (user_id, code, terms_version)
         SELECT $1, $2::varchar, $3
          WHERE NOT EXISTS (SELECT 1 FROM referrals WHERE code = $2)
            AND NOT EXISTS (SELECT 1 FROM referral_click_days WHERE code = $2)
         ON CONFLICT DO NOTHING
         RETURNING user_id, code
       ), badge AS (
         INSERT INTO user_badges (user_id, badge_id)
         SELECT j.user_id, b.id FROM joined j
           JOIN badges b ON b.name = $4
         ON CONFLICT DO NOTHING
       )
       SELECT code FROM joined`,
      [userId, candidate, termsVersion, REFERRAL_BADGE],
    );
    if (inserted.rows[0]) {
      return { joined: true, code: inserted.rows[0].code, created: true };
    }
  }
  throw new Error("no unused referral code after several attempts");
}
