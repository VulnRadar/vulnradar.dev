import { createHash } from "node:crypto";
import pool from "@/lib/database/db";
import type { ReferralState } from "@/lib/referrals/states";
import { unique } from "./_db";

/** A 64-character digest no other row has, standing in for referralHash. */
export function freshHash(): string {
  return createHash("sha256").update(unique("referee")).digest("hex");
}

/** An 8-character code no other row has. */
export function freshCode(): string {
  return createHash("sha256")
    .update(unique("code"))
    .digest("hex")
    .slice(0, 8)
    .toUpperCase();
}

export async function insertReferral(opts: {
  referrerId: number | null;
  refereeId?: number | null;
  state: ReferralState;
  code?: string;
  emailHash?: string;
}): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO referrals
       (referrer_user_id, referee_user_id, referee_email_hash, code, state, source)
     VALUES ($1, $2, $3, $4, $5, 'link')
     RETURNING id`,
    [
      opts.referrerId,
      opts.refereeId ?? null,
      opts.emailHash ?? freshHash(),
      opts.code ?? freshCode(),
      opts.state,
    ],
  );
  return Number(rows[0].id);
}
