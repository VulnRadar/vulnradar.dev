import { API, BILLING_ENABLED } from "@/lib/config/client-constants";
import type { Formatters } from "@/lib/i18n/format";

/**
 * What GET /api/internal/referrals says about the signed-in member, as the
 * account settings page, the billing tab, the pricing page and the delete
 * dialog read it. The route answers 404 while the program is off (billing
 * off, or REFERRALS_ENABLED off), so "off" is a normal answer here and not an
 * error: nothing referral-related is drawn for it.
 */
export type ReferralRefusal =
  "program_off" | "unverified" | "disabled" | "staff" | "impersonating";

export interface ReferralStats {
  linkOpens: number;
  signUps: number;
  paidConversions: number;
  pendingCents: number;
  earnedCents: number;
  notQualified: number;
}

/** The two numbers the route reads from the admin's settings. */
export interface ReferralProgramNumbers {
  discountPercent: number;
  rewardPercent: number;
}

export interface ReferralData {
  eligible: boolean;
  reason?: ReferralRefusal;
  joined: boolean;
  code?: string;
  link?: string;
  leftAt?: string;
  /** Staff turned the member's code off: still in the program, no link. */
  codeDisabledAt?: string;
  termsVersion: string;
  stats: ReferralStats;
  /** The earliest date unspent credit starts to expire. */
  nextExpiry?: string;
  /** How much of it expires then, when the route says. */
  nextExpiryCents?: number;
  /** Absent until the route reports the settings; the lines that quote a
   *  percent are left out rather than guessed. */
  program?: ReferralProgramNumbers;
}

export type ReferralStatus =
  | { kind: "loading" }
  | { kind: "off" }
  | { kind: "error" }
  | { kind: "ready"; data: ReferralData };

const REFUSALS: readonly string[] = [
  "program_off",
  "unverified",
  "disabled",
  "staff",
  "impersonating",
];

const num = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v ? v : undefined;

/** The route's answer, or null when it is not the shape the section reads. */
export function parseReferralData(body: unknown): ReferralData | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const s = b.stats;
  if (typeof b.eligible !== "boolean" || typeof b.joined !== "boolean") {
    return null;
  }
  if (!s || typeof s !== "object") return null;
  const st = s as Record<string, unknown>;
  const p = b.program as Record<string, unknown> | undefined;
  const reason = str(b.reason);
  return {
    eligible: b.eligible,
    reason:
      reason && REFUSALS.includes(reason)
        ? (reason as ReferralRefusal)
        : undefined,
    joined: b.joined,
    code: str(b.code),
    link: str(b.link),
    leftAt: str(b.leftAt),
    codeDisabledAt: str(b.codeDisabledAt),
    termsVersion: str(b.termsVersion) ?? "",
    stats: {
      linkOpens: num(st.linkOpens),
      signUps: num(st.signUps),
      paidConversions: num(st.paidConversions),
      pendingCents: num(st.pendingCents),
      earnedCents: num(st.earnedCents),
      notQualified: num(st.notQualified),
    },
    nextExpiry: str(b.nextExpiry),
    nextExpiryCents:
      typeof b.nextExpiryCents === "number" ? b.nextExpiryCents : undefined,
    program:
      p &&
      typeof p.discountPercent === "number" &&
      typeof p.rewardPercent === "number"
        ? { discountPercent: p.discountPercent, rewardPercent: p.rewardPercent }
        : undefined,
  };
}

async function request(): Promise<ReferralStatus> {
  // A self-hosted build without billing has no referral routes to ask.
  if (!BILLING_ENABLED) return { kind: "off" };
  try {
    const res = await fetch(API.REFERRALS);
    if ([401, 403, 404].includes(res.status)) return { kind: "off" };
    if (!res.ok) return { kind: "error" };
    const data = parseReferralData(await res.json());
    return data ? { kind: "ready", data } : { kind: "error" };
  } catch {
    return { kind: "error" };
  }
}

let inflight: Promise<ReferralStatus> | null = null;

/**
 * One request however many surfaces mount at once (the page, which decides
 * whether the section is listed, and the tab under it). `fresh` is for after
 * a join or a leave, which must not read an answer from before it.
 */
export function loadReferralStatus(fresh = false): Promise<ReferralStatus> {
  if (fresh || !inflight) {
    const pending = request().finally(() => {
      if (inflight === pending) inflight = null;
    });
    inflight = pending;
  }
  return inflight;
}

/** A credit amount with its cents, in the reader's language (the admin screens use formatCents in referral-format.ts). */
export function formatCreditAmount(fmt: Formatters, cents: number): string {
  return (
    fmt.number(cents / 100, { style: "currency", currency: "USD" }) ??
    `${(cents / 100).toFixed(2)}`
  );
}
