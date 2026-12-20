// Staff SSO callback. See app/api/v3/auth/staff-oidc/route.ts for the
// start half and lib/auth/staff-oidc.ts for the full security posture.
//
// Deliberately narrow: this NEVER creates an account and NEVER changes a
// role. A successful callback only creates a session for an account that
// (a) already exists with the IdP's returned email, verified on this side
// too, and (b) is already staff-tier or above. Anything else is rejected
// with a generic error -- specifically not "no account with that email" vs
// "account exists but isn't staff", since leaking that distinction would
// let anyone with IdP access enumerate which emails happen to be staff on
// this instance.
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import pool from "@/lib/database/db";
import { createSession } from "@/lib/auth";
import { resolveAppUrl } from "@/lib/config/runtime-config";
import { FROZEN, V3_ADDRESSES } from "@/lib/api/frozen-paths";
import { callbackPathFor } from "@/lib/api/old-addresses";
import { STAFF_ROLE_HIERARCHY } from "@/lib/config/constants";
import { logAuditAction } from "@/lib/auth/authorization";
import { getClientIp } from "@/lib/api/request-utils";
import {
  getStaffOidcConfig,
  getDiscoveryDocument,
  exchangeStaffOidcCode,
  verifyStaffOidcIdToken,
} from "@/lib/auth/staff-oidc";
import {
  STAFF_OIDC_NONCE_COOKIE,
  verifyOAuthState,
} from "@/lib/auth/oauth-state";
import {
  deleteAuthCookie,
  loginNonceCookieName,
} from "@/lib/auth/cookie-names";
import { recordUnverifiedStaffSsoRefusal } from "@/lib/auth/staff-invite-refusal";

export async function GET(request: Request) {
  const baseUrl = await resolveAppUrl(request);
  const fail = (reason: string) =>
    NextResponse.redirect(`${baseUrl}/login?error=${reason}`);

  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const providerError = searchParams.get("error");

  if (providerError) return fail("oauth_denied");
  if (!code || !state) return fail("oauth_invalid");

  const verified = verifyOAuthState(state, "staff-oidc");
  if (!verified.ok) {
    return fail(
      verified.reason === "expired" ? "oauth_expired" : "oauth_invalid_state",
    );
  }

  const config = await getStaffOidcConfig();
  if (!config) return fail("oauth_not_configured");

  const cookieStore = await cookies();
  const nonceName = loginNonceCookieName(STAFF_OIDC_NONCE_COOKIE);
  const nonce = cookieStore.get(nonceName)?.value;
  deleteAuthCookie(cookieStore, nonceName);
  if (!nonce) return fail("oauth_expired");

  try {
    const doc = await getDiscoveryDocument(config.issuerUrl);
    const redirectUri = `${baseUrl}${callbackPathFor(
      request,
      FROZEN.STAFF_OIDC_CALLBACK,
      V3_ADDRESSES.STAFF_OIDC_CALLBACK,
    )}`;
    const { idToken } = await exchangeStaffOidcCode(
      doc,
      config,
      code,
      redirectUri,
    );
    const claims = await verifyStaffOidcIdToken(idToken, config, doc, nonce);
    const issuerHost = new URL(config.issuerUrl).hostname;

    // Compared as getUserByEmail does (see the reason there), on the address
    // verifyStaffOidcIdToken already lowercased. `email = $1` missed a staff
    // row saved with capitals, which then read as "no account".
    const result = await pool.query<{
      id: number;
      role: string | null;
      disabled_at: string | null;
      email_verified_at: string | null;
    }>(
      `SELECT id, role, disabled_at, email_verified_at FROM users
       WHERE LOWER(email) = LOWER($1)
       ORDER BY (email = $1) DESC, id
       LIMIT 1`,
      [claims.email],
    );
    const user = result.rows[0];

    const role = user?.role || "user";
    const isStaff =
      (STAFF_ROLE_HIERARCHY[role] ?? 0) >= STAFF_ROLE_HIERARCHY.support;

    // The provider did not vouch for the address (verifyStaffOidcIdToken says
    // what counts). The answer is the same whether or not the address is a
    // staff account's, so it says nothing about the row. When it is one,
    // someone at the provider may hold a staff member's address without
    // having proved it, which an admin needs to hear about.
    if (!claims.emailVerified) {
      if (user && isStaff) {
        await recordUnverifiedStaffSsoRefusal({
          userId: user.id,
          issuerHost,
          reason: "provider_unverified",
        });
      }
      return fail("oauth_email_unverified");
    }

    // Same generic rejection for "no account", "account isn't staff", and
    // "account disabled" -- see this file's header comment for why the
    // first two are deliberately not distinguished. A disabled account IS
    // told apart from the others below purely because that's already
    // public information surfaced elsewhere (a disabled account can't sign
    // in with a password either, so this reveals nothing new).
    if (!user || !isStaff) {
      return fail("oauth_no_account");
    }
    // An email match only says the row CLAIMS this address. PATCH
    // /api/v3/auth/update lets an account move to any address no other
    // account holds and only clears email_verified_at, so an unverified staff
    // row may belong to someone other than the IdP user who just proved the
    // address, and signing that user in would hand them that person's staff
    // access. The answer is the generic one, so it does not confirm that the
    // address belongs to staff, and it comes before the disabled check so an
    // unproven claim learns nothing else about the row.
    if (!user.email_verified_at) {
      await recordUnverifiedStaffSsoRefusal({
        userId: user.id,
        issuerHost,
        reason: "account_unverified",
      });
      return fail("oauth_no_account");
    }
    if (user.disabled_at) {
      return fail("oauth_account_disabled");
    }

    const ip = (await getClientIp()) ?? "unknown";
    const userAgent = request.headers.get("user-agent") || "unknown";
    await createSession(user.id, ip, userAgent);

    // A sign-in on a provider's silence is the standing exception to "the
    // provider vouched for this address", so the row names it: a review of the
    // log has to be able to tell these sessions from the ordinary ones.
    const trustNote = claims.emailVerifiedClaimMissing
      ? " The ID token had no email_verified claim and was accepted because STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED is on."
      : "";
    await logAuditAction(
      user.id,
      user.id,
      "staff_oidc_login",
      `Signed in via staff SSO (${issuerHost}).${trustNote}`,
      ip,
    );

    return NextResponse.redirect(`${baseUrl}/admin`);
  } catch (err) {
    console.error("[staff-oidc] callback error:", err);
    return fail("oauth_failed");
  }
}
