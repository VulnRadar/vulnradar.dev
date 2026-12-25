// ============================================================================
// Discord OAuth Callback - Handle OAuth response

import { NextResponse } from "next/server";
import { getSession, createSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { cookies } from "next/headers";
import { getSetting, resolveAppUrl } from "@/lib/config/runtime-config";
import { FROZEN, V3_ADDRESSES } from "@/lib/api/frozen-paths";
import { callbackPathFor } from "@/lib/api/old-addresses";
import {
  DISCORD_TOKEN_TIMEOUT_MS,
  sendDiscordEmail2FACode,
  refreshDiscordProfile,
  updateDiscordTokens,
  getDiscordUserConnection,
  getUserTwoFAConfig,
} from "@/lib/discord/discord-utils";
import { DEVICE_TRUST_COOKIE_NAME } from "@/lib/config/constants";
import {
  verifyDiscordState,
  parseDiscordAction,
  DISCORD_NONCE_COOKIE,
} from "@/lib/auth/discord-state";
import { timingSafeEqual } from "node:crypto";
import { findTrustedDevice } from "@/lib/auth/device-trust";
import { signPendingToken } from "@/lib/auth/pending-2fa";
import {
  DISCORD_PENDING_COOKIE,
  otherPendingCookies,
} from "@/lib/auth/pending-user";
import { encryptApiKey } from "@/lib/auth/crypto";
import { getClientIp } from "@/lib/api/request-utils";
import { loginsPausedReasonFor } from "@/lib/admin/service-state";
import { cookiesRequireHttps } from "@/lib/auth/cookie-secure";
import {
  deleteAuthCookie,
  loginNonceCookieName,
} from "@/lib/auth/cookie-names";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import { linkWouldTakeCreatingSlot } from "@/lib/auth/creating-identity";

const DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET;
const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN;
const DISCORD_GUILD_ID = process.env.DISCORD_GUILD_ID;

interface DiscordTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  refresh_token: string;
  scope: string;
}

interface DiscordUser {
  id: string;
  username: string;
  discriminator: string;
  avatar: string | null;
  email?: string;
  verified?: boolean;
}

// GET /api/v3/auth/discord/callback - Handle OAuth callback
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const error = searchParams.get("error");

  // Get base URL from the resolved app URL (DB admin override, then
  // APP_URL, then NEXT_PUBLIC_APP_URL as read at runtime, then this
  // request's own origin). Must match
  // route.ts's redirect_uri exactly -- Discord's token exchange rejects a
  // mismatch.
  const baseUrl = await resolveAppUrl(request);
  const redirectUri = `${baseUrl}${callbackPathFor(
    request,
    FROZEN.DISCORD_CALLBACK,
    V3_ADDRESSES.DISCORD_CALLBACK,
  )}`;

  // Handle errors from Discord
  if (error) {
    return NextResponse.redirect(`${baseUrl}/login?error=discord_denied`);
  }

  if (!code || !state) {
    return NextResponse.redirect(`${baseUrl}/login?error=discord_invalid`);
  }

  if (!DISCORD_CLIENT_ID || !DISCORD_CLIENT_SECRET) {
    return NextResponse.redirect(
      `${baseUrl}/login?error=discord_not_configured`,
    );
  }

  // Bind the state to the currently signed-in user (if any) so a leaked
  // state URL can't be replayed by another session.
  const session = await getSession();

  // auth: verify HMAC-signed state before parsing. Plain
  // base64url-encoded JSON would be forgeable by anyone who
  // observed a state value — see lib/auth/discord-state.ts.
  // as a different linked user.
  const verified = verifyDiscordState(state, session?.userId);
  if (!verified.ok) {
    // verifyDiscordState returns four distinct reasons; the redirect only has
    // two codes for them, and it used to hide that behind a ternary whose
    // "user-mismatch" arm produced the same string as its else arm, so the
    // test was dead and the distinction was invisible everywhere. The
    // user-facing copy deliberately stays generic (telling a stranger WHICH
    // way their forged state failed helps only them), but the real reason is
    // logged: "user-mismatch" is the leaked-state replay this HMAC binding
    // exists to catch, and it should not look like an ordinary bad state in
    // the server logs.
    console.error(
      `[discord-oauth] state rejected (${verified.reason}); session user ${session?.userId ?? "none"}`,
    );
    const reason =
      verified.reason === "expired"
        ? "discord_expired"
        : "discord_invalid_state";
    return NextResponse.redirect(`${baseUrl}/login?error=${reason}`);
  }
  // The start route issues two actions, "connect" and "login". Anything else
  // is a state this server never meant to issue: it used to fall through to
  // the sign-in branch, so it is refused before Discord is called.
  const action = parseDiscordAction(verified.payload.action);
  if (action === null) {
    return NextResponse.redirect(
      `${baseUrl}/login?error=discord_invalid_state`,
    );
  }

  // auth: a connect attaches this Discord identity to an account, and the
  // identity can sign into that account from then on, so the state has to
  // name the account. verifyDiscordState only compares the userId when the
  // state carries one; a connect state without it would attach the identity
  // to whichever signed-in browser it reached.
  if (action === "connect") {
    if (!session) {
      return NextResponse.redirect(`${baseUrl}/login?error=session_expired`);
    }
    if (verified.payload.userId !== session.userId) {
      console.error(
        `[discord-oauth] connect state names no user; session user ${session.userId}`,
      );
      return NextResponse.redirect(
        `${baseUrl}/login?error=discord_invalid_state`,
      );
    }
    // The start route refuses this too, but a state issued to the real owner
    // is still good for its whole lifetime, and this is the branch that
    // writes. Checked before Discord is called: the guild join is a side
    // effect as well.
    if (refuseWhileImpersonating(session, "Linking a sign-in provider")) {
      return NextResponse.redirect(
        `${baseUrl}/profile?tab=social&error=discord_impersonation_blocked`,
      );
    }
  }

  // auth: sign-in must also be bound to the browser that STARTED the flow.
  // The userId binding above is skipped whenever the state carries no userId,
  // which is every logged-out sign-in, so without this an attacker could mint
  // a state for their own Discord identity, capture the callback URL, and lure
  // a victim to it: the login branch below would resolve the attacker's
  // account and createSession would overwrite the victim's session cookie.
  // The cookie is single-use, cleared whichever way this goes.
  if (action !== "connect") {
    const nonceStore = await cookies();
    const nonceName = loginNonceCookieName(DISCORD_NONCE_COOKIE);
    const nonceCookie = nonceStore.get(nonceName)?.value ?? "";
    const stateNonce = verified.payload.nonce;
    const nonceOk =
      nonceCookie.length > 0 &&
      nonceCookie.length === stateNonce.length &&
      timingSafeEqual(Buffer.from(nonceCookie), Buffer.from(stateNonce));
    deleteAuthCookie(nonceStore, nonceName);
    if (!nonceOk) {
      return NextResponse.redirect(
        `${baseUrl}/login?error=discord_invalid_state`,
      );
    }
  }

  try {
    // Exchange code for tokens
    const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: DISCORD_CLIENT_ID,
        client_secret: DISCORD_CLIENT_SECRET,
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
      }),
      signal: AbortSignal.timeout(DISCORD_TOKEN_TIMEOUT_MS),
    });

    if (!tokenResponse.ok) {
      // auth: the Discord error code tells the operator invalid_client
      // (config mismatch) from invalid_grant (expired code) at a glance. Only
      // the code: an OAuth response body is never logged.
      const body = await tokenResponse.text();
      let code = "";
      try {
        code = String(JSON.parse(body).error ?? "").slice(0, 60);
      } catch {
        /* not JSON */
      }
      console.error(
        `[Discord] Token exchange failed: HTTP ${tokenResponse.status}${code ? ` ${code}` : ""}`,
      );
      return NextResponse.redirect(
        `${baseUrl}/login?error=discord_token_failed`,
      );
    }

    const tokens: DiscordTokenResponse = await tokenResponse.json();

    // Get Discord user info
    const userResponse = await fetch("https://discord.com/api/users/@me", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(DISCORD_TOKEN_TIMEOUT_MS),
    });

    if (!userResponse.ok) {
      console.error(`[Discord] User fetch failed: HTTP ${userResponse.status}`);
      return NextResponse.redirect(
        `${baseUrl}/login?error=discord_user_failed`,
      );
    }

    const discordUser: DiscordUser = await userResponse.json();

    // Calculate token expiry
    const tokenExpiresAt = new Date(Date.now() + tokens.expires_in * 1000);

    // Try to auto-join Discord server if configured
    let guildJoined = false;
    if (DISCORD_BOT_TOKEN && DISCORD_GUILD_ID) {
      try {
        const joinResponse = await fetch(
          `https://discord.com/api/guilds/${DISCORD_GUILD_ID}/members/${discordUser.id}`,
          {
            method: "PUT",
            headers: {
              Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ access_token: tokens.access_token }),
            signal: AbortSignal.timeout(DISCORD_TOKEN_TIMEOUT_MS),
          },
        );
        guildJoined = joinResponse.ok || joinResponse.status === 204;
      } catch (e) {
        console.error("[Discord] Guild join failed:", e);
      }
    }

    if (action === "connect") {
      // Connect Discord to the account the state was issued for, which the
      // check above already matched to this session. Repeated only so the
      // type narrows here.
      if (!session) {
        return NextResponse.redirect(`${baseUrl}/login?error=session_expired`);
      }

      // Check if this Discord account is already connected to another user
      const existingConnection = await pool.query(
        "SELECT user_id FROM discord_connections WHERE discord_id = $1",
        [discordUser.id],
      );
      if (
        existingConnection.rows.length > 0 &&
        existingConnection.rows[0].user_id !== session.userId
      ) {
        return NextResponse.redirect(
          `${baseUrl}/profile?tab=social&error=discord_already_linked`,
        );
      }

      if (
        await linkWouldTakeCreatingSlot(session.userId, "discord", {
          id: discordUser.id,
          email: discordUser.email,
          emailVerified: discordUser.verified === true,
        })
      ) {
        return NextResponse.redirect(
          `${baseUrl}/profile?tab=social&error=discord_creating_identity`,
        );
      }

      // crypto: tokens are encrypted at rest via the same AES-256-GCM
      // pipeline that protects API keys. A read-only DB compromise
      // must not yield Discord refresh tokens (which grant
      // indefinite access to the linked Discord account).
      await pool.query(
        `INSERT INTO discord_connections 
         (user_id, discord_id, discord_username, discord_discriminator, discord_avatar, discord_email, access_token, refresh_token, token_expires_at, guild_joined)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (user_id) DO UPDATE SET
           discord_id = $2, discord_username = $3, discord_discriminator = $4, discord_avatar = $5,
           discord_email = $6, access_token = $7, refresh_token = $8, token_expires_at = $9,
           guild_joined = $10, updated_at = NOW()`,
        [
          session.userId,
          discordUser.id,
          discordUser.username,
          discordUser.discriminator,
          discordUser.avatar,
          discordUser.email || null,
          encryptApiKey(tokens.access_token),
          encryptApiKey(tokens.refresh_token),
          tokenExpiresAt,
          guildJoined,
        ],
      );

      // Update user's discord_id
      await pool.query("UPDATE users SET discord_id = $1 WHERE id = $2", [
        discordUser.id,
        session.userId,
      ]);
      await refreshDiscordProfile(
        discordUser.id,
        discordUser.username,
        discordUser.avatar,
      );

      // The flag only opens the sync modal, which reads the profile from the
      // stored row. Nothing about the Discord account goes in this URL: a
      // name or avatar here is something a crafted link could also supply,
      // and an address would end up in browser history, access logs and any
      // outbound Referer header.
      const redirectUrl = new URL(`${baseUrl}/profile`);
      redirectUrl.searchParams.set("tab", "social");
      redirectUrl.searchParams.set("discord_connected", "true");

      return NextResponse.redirect(redirectUrl.toString());
    } else {
      // Login with Discord
      // Check if Discord account is linked to a user
      const userId = await getDiscordUserConnection(discordUser.id);

      // Discord login ONLY works if account is already connected
      // Users must first create an account and connect Discord in profile settings
      if (!userId) {
        return NextResponse.redirect(
          `${baseUrl}/login?error=discord_not_linked`,
        );
      }

      // Update tokens
      await updateDiscordTokens(
        discordUser.id,
        tokens.access_token,
        tokens.refresh_token,
        tokenExpiresAt,
        guildJoined,
      );
      await refreshDiscordProfile(
        discordUser.id,
        discordUser.username,
        discordUser.avatar,
      );

      // Check if user has 2FA enabled
      const user2FA = await getUserTwoFAConfig(userId);

      // PAUSE_LOGINS (and MAINTENANCE_MODE, which implies it). Staff exempt.
      // Redirect rather than a 503 for the same reason as the OAuth callback:
      // this is a browser finishing a full-page round trip. Discord never
      // auto-creates accounts (an unlinked Discord id was already turned away
      // above), so this path needs no signup gate.
      if (await loginsPausedReasonFor(user2FA?.role)) {
        return NextResponse.redirect(`${baseUrl}/login?error=logins_paused`);
      }

      if (user2FA?.totp_enabled) {
        // Check if device is trusted (skip 2FA for trusted devices)
        const cookieStore = await cookies();
        // Use getClientIp() (right-to-left walk via TRUSTED_PROXY_CIDR) so
        // an attacker can't forge X-Forwarded-For to spoof the IP that
        // ends up in device_trust.ip_address, login-alert emails, and
        // admin_audit_log.
        const ip = (await getClientIp()) ?? "unknown";
        const userAgent = request.headers.get("user-agent") || "unknown";
        const deviceCookie = cookieStore.get(DEVICE_TRUST_COOKIE_NAME)?.value;

        // auth: device-trust is an opaque 256-bit random token stored
        // server-side in device_trust, not a hash of IP+UA.
        if (deviceCookie && (await findTrustedDevice(userId, deviceCookie))) {
          // Device is trusted - create session directly without 2FA
          await createSession(userId, ip, userAgent);
          return NextResponse.redirect(`${baseUrl}/dashboard`);
        }

        // User has 2FA enabled - store pending login and redirect to 2FA verification
        // Note: the cookie is HttpOnly and bound to userId; security depends
        // on the cookie being unforgeable (requires XSS or MITM to forge).

        // Store pending Discord login in a cookie
        const pendingMaxAgeSeconds = await getSetting(
          "2FA_PENDING_MAX_AGE_SECONDS",
        );
        cookieStore.set(
          "discord_pending_login",
          // Signed so the 2FA verify route can trust the userId inside it -- an
          // unsigned JSON blob was forgeable (see lib/auth/pending-2fa.ts).
          signPendingToken({
            userId,
            method: user2FA.two_factor_method,
            email: user2FA.email,
            ts: Date.now(),
          }),
          {
            httpOnly: true,
            secure: cookiesRequireHttps(),
            sameSite: "lax",
            maxAge: pendingMaxAgeSeconds,
            path: "/",
          },
        );
        // A leftover password or OAuth pending cookie would be a second
        // candidate for whose 2FA step this is (lib/auth/pending-user.ts).
        for (const name of otherPendingCookies(DISCORD_PENDING_COOKIE)) {
          cookieStore.delete(name);
        }

        // Send email 2FA code in background (non-blocking)
        if (user2FA.two_factor_method === "email") {
          setImmediate(() => {
            sendDiscordEmail2FACode(userId, user2FA.email).catch((err) => {
              console.error("[Discord] Background email send failed:", err);
            });
          });
        }

        return NextResponse.redirect(
          `${baseUrl}/login?discord_2fa=pending&method=${user2FA.two_factor_method}`,
        );
      }

      // No 2FA - create session directly
      const ip = (await getClientIp()) ?? "unknown";
      const userAgent = request.headers.get("user-agent") || "unknown";
      await createSession(userId, ip, userAgent);

      return NextResponse.redirect(`${baseUrl}/dashboard`);
    }
  } catch (error) {
    console.error("[Discord] OAuth callback error:", error);
    return NextResponse.redirect(`${baseUrl}/login?error=discord_failed`);
  }
}
