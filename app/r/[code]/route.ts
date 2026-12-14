import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSession } from "@/lib/auth";
import { cookiesRequireHttps } from "@/lib/auth/cookie-secure";
import { getClientIp, rateLimitIpKey } from "@/lib/api/request-utils";
import { checkRateLimit } from "@/lib/rate-limiting/rate-limit";
import { getSetting, resolveAppUrl } from "@/lib/config/runtime-config";
import { ROUTES } from "@/lib/config/constants";
import pool from "@/lib/database/db";
import { logError } from "@/lib/logging/log";
import { isReferralProgramOn } from "@/lib/referrals/program";
import { normaliseReferralCode } from "@/lib/referrals/code";
import { countLinkOpen, referralCookieName } from "@/lib/referrals/attribution";

export const runtime = "nodejs";

const LINK_OPENS_PER_MINUTE = 30;
// Looked up in place of a malformed code, so a malformed one costs the same
// query an unknown one does. Lowercase, so it can never be a stored code.
const NEVER_A_CODE = "-";

/**
 * GET /r/<code>: a referral link (RF3, RF9). Counts the open for the day,
 * remembers the code in a first-party cookie (first touch: a valid code
 * already there is kept), and sends the visitor to sign up with the code
 * filled in. Anything that is not a live code (malformed, unknown, disabled,
 * left, the program off, too many opens from one network) goes to /signup
 * the same way, with no cookie and nothing counted.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const baseUrl = await resolveAppUrl(request);
  const redirect = (path: string) => {
    const res = NextResponse.redirect(`${baseUrl}${path}`, 302);
    res.headers.set("X-Robots-Tag", "noindex");
    res.headers.set("Cache-Control", "no-store");
    return res;
  };

  try {
    // Program off first: /pricing may not exist on an instance without billing.
    if (!(await isReferralProgramOn())) return redirect(ROUTES.SIGNUP);
    // Attribution is for new accounts only.
    if (await getSession()) return redirect(ROUTES.PRICING);

    const ip = await getClientIp();
    const rl = await checkRateLimit({
      key: `referral-link:${rateLimitIpKey(ip)}`,
      maxAttempts: LINK_OPENS_PER_MINUTE,
      windowSeconds: 60,
    });
    if (!rl.allowed) return redirect(ROUTES.SIGNUP);

    const code = normaliseReferralCode((await params).code);
    const cookieStore = await cookies();
    const name = referralCookieName();
    const held = normaliseReferralCode(cookieStore.get(name)?.value);

    const live = await pool.query<{ code: string }>(
      `SELECT rc.code FROM referral_codes rc
         JOIN users u ON u.id = rc.user_id
        WHERE rc.code = ANY($1::text[])
          AND rc.disabled_at IS NULL AND rc.left_at IS NULL
          AND u.disabled_at IS NULL`,
      [[code ?? NEVER_A_CODE, held ?? NEVER_A_CODE]],
    );
    const liveCodes = new Set(live.rows.map((r) => r.code));
    if (!code || !liveCodes.has(code)) return redirect(ROUTES.SIGNUP);

    await countLinkOpen(code);

    // First touch: a different code that is still live stays, and the form
    // shows that one, so the link opened later cannot quietly replace it.
    const attributed = held && liveCodes.has(held) ? held : code;
    const res = redirect(
      `${ROUTES.SIGNUP}?ref=${encodeURIComponent(attributed)}`,
    );
    if (attributed !== held) {
      const days = await getSetting("REFERRAL_ATTRIBUTION_DAYS");
      res.cookies.set(name, attributed, {
        httpOnly: true,
        secure: cookiesRequireHttps(),
        sameSite: "lax",
        path: "/",
        maxAge: days * 24 * 60 * 60,
      });
    }
    return res;
  } catch (err) {
    logError("referrals", "referral link failed", err);
    return redirect(ROUTES.SIGNUP);
  }
}
