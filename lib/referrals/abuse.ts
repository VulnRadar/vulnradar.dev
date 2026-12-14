import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import pool from "@/lib/database/db";
import { serverHashKey } from "@/lib/auth/token-hash";
import { isStaffRole } from "@/lib/auth/permissions-client";
import { ipsInSameSubnet } from "@/lib/api/request-utils";
import { getSetting } from "@/lib/config/runtime-config";
import { ipv4ToInt, ipv6ToBigInt } from "@/lib/server/http-front.mjs";
import { isDisposableDomain } from "@/lib/referrals/disposable-domains";

/** RF8's sign-up rules that reject: the row is written as rejected with this
 *  reason, so the referrer's "did not qualify" count is honest. */
export type SignupRejectReason =
  "self" | "same_email" | "disposable_email" | "staff_referee";

/** RF8's sign-up rules that hold for staff review instead, because honest
 *  people trip them too (a shared office, a link posted somewhere busy). */
export type SignupHoldReason = "same_network" | "daily_limit";

export type SignupVerdict =
  | { state: "rejected"; reason: SignupRejectReason }
  | { state: "signed_up"; hold: SignupHoldReason | null };

const IPV4_NETWORK_BITS = 24;
const IPV6_NETWORK_BITS = 48;
const NETWORK_LOOKBACK_DAYS = 30;
const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

/**
 * One address per mailbox: lowercased, the plus-tag dropped, and for Gmail the
 * dots dropped and googlemail.com folded into gmail.com, because Gmail
 * delivers every one of those spellings to the same inbox.
 */
export function normaliseEmail(email: string): string {
  const lower = email.trim().toLowerCase();
  const at = lower.lastIndexOf("@");
  if (at <= 0) return lower;
  let local = lower.slice(0, at);
  let domain = lower.slice(at + 1);
  const plus = local.indexOf("+");
  if (plus > 0) local = local.slice(0, plus);
  if (GMAIL_DOMAINS.has(domain)) {
    local = local.replaceAll(".", "");
    domain = "gmail.com";
  }
  return `${local}@${domain}`;
}

export function emailDomain(email: string): string {
  return email.slice(email.lastIndexOf("@") + 1);
}

/**
 * Keyed digest for the referral table's hashes (an email, a sign-up network,
 * a card fingerprint). Keyed with the server secret every other stored
 * digest uses, through a key of its own so a referral hash can never be
 * compared with a token hash. A leaked table then reveals neither addresses
 * nor networks. Refuses rather than falling back to a bare SHA-256: an
 * unkeyed hash of an email is one dictionary away from the email.
 */
export function referralHash(value: string): string {
  const secret = serverHashKey();
  if (!secret) throw new Error("no server secret to key referral hashes with");
  const key = createHmac("sha256", secret).update("vr-referrals-v1").digest();
  return createHmac("sha256", key).update(value).digest("hex");
}

/** The /24 or /48 a sign-up came from, or null for "unknown". */
export function networkPrefix(ip: string): string | null {
  const version = isIP(ip);
  if (version === 4) {
    const n = ipv4ToInt(ip);
    if (n === null) return null;
    const masked = (n & (0xffffffff << (32 - IPV4_NETWORK_BITS))) >>> 0;
    return `${masked >>> 24}.${(masked >>> 16) & 255}.${(masked >>> 8) & 255}.0/${IPV4_NETWORK_BITS}`;
  }
  if (version === 6) {
    const n = ipv6ToBigInt(ip);
    if (n === null) return null;
    const top = n >> BigInt(128 - IPV6_NETWORK_BITS);
    return `${top.toString(16)}::/${IPV6_NETWORK_BITS}`;
  }
  return null;
}

export interface SignupFacts {
  code: string;
  referrerId: number;
  referrerEmail: string;
  refereeId: number;
  refereeEmail: string;
  refereeRole: string | null;
  refereeIp: string;
}

/** The rules that need nothing but the two accounts, first match wins. */
export function signupRejection(f: SignupFacts): SignupRejectReason | null {
  if (f.referrerId === f.refereeId) return "self";
  if (normaliseEmail(f.referrerEmail) === normaliseEmail(f.refereeEmail)) {
    return "same_email";
  }
  if (isDisposableDomain(emailDomain(f.refereeEmail))) {
    return "disposable_email";
  }
  if (isStaffRole(f.refereeRole)) return "staff_referee";
  return null;
}

/**
 * Every sign-up rule of RF8. "An existing email hash" is not here: it is the
 * UNIQUE on referrals.referee_email_hash, which the insert meets atomically
 * (two sign-ups racing with one address cannot both pass a read first).
 */
export async function judgeSignup(f: SignupFacts): Promise<SignupVerdict> {
  const reason = signupRejection(f);
  if (reason) return { state: "rejected", reason };

  const sessions = await pool.query<{ ip_address: string | null }>(
    `SELECT DISTINCT ip_address FROM sessions
      WHERE user_id = $1
        AND impersonated_by IS NULL
        AND created_at > now() - make_interval(days => $2)`,
    [f.referrerId, NETWORK_LOOKBACK_DAYS],
  );
  const sameNetwork = sessions.rows.some(
    (s) =>
      s.ip_address !== null &&
      ipsInSameSubnet(
        f.refereeIp,
        s.ip_address,
        IPV4_NETWORK_BITS,
        IPV6_NETWORK_BITS,
      ),
  );
  if (sameNetwork) return { state: "signed_up", hold: "same_network" };

  // shortcut: counted before the insert, so sign-ups racing on one code can
  // pass the limit by the few in flight; it only decides a hold, never money.
  const limit = await getSetting("REFERRAL_SIGNUPS_PER_CODE_PER_DAY");
  const today = await pool.query<{ n: string }>(
    `SELECT count(*) AS n FROM referrals
      WHERE code = $1 AND created_at >= date_trunc('day', now())`,
    [f.code],
  );
  if (Number(today.rows[0]?.n ?? 0) >= limit) {
    return { state: "signed_up", hold: "daily_limit" };
  }
  return { state: "signed_up", hold: null };
}
