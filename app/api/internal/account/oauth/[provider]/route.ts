// GitHub account-linking status + disconnect (Connections tab). Google was
// removed as a sign-in provider in 4.0, so it is a 404 like any unknown one.
//
// Discord has its own dedicated app/api/v3/account/discord/route.ts --
// intentionally not reused here, same reason app/api/v3/auth/oauth/
// [provider]/ doesn't reuse app/api/v3/auth/discord/: Discord's connection
// also stores OAuth tokens (guild-join, future avatar sync) in a separate
// discord_connections table, while GitHub linking only ever writes
// the four *_id/*_email/*_name/*_avatar_url columns straight onto `users`
// (see instrumentation.ts) because nothing here ever calls the provider's
// API again after the initial link.
//
// Also unrelated to app/api/v3/account/github/ (repo-read access for code
// scanning) -- that is a separate feature this route never touches.

import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { OAUTH_PROVIDERS } from "@/lib/auth/oauth-providers";
import { getClientIp, getUserAgent } from "@/lib/api/request-utils";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { loginMethodChangedEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { ApiResponse, withErrorHandling } from "@/lib/api/api-utils";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";

type LinkableProvider = "github";

function isLinkableProvider(value: string): value is LinkableProvider {
  return value === "github";
}

// GET /api/v3/account/oauth/[provider] - connection status
export const GET = withErrorHandling(
  async (
    _request: Request,
    { params }: { params: Promise<{ provider: string }> },
  ) => {
    const { provider } = await params;
    if (!isLinkableProvider(provider)) {
      return NextResponse.json({ error: "Unknown provider." }, { status: 404 });
    }

    const session = await getSession();
    if (!session) {
      return ApiResponse.unauthorized();
    }

    try {
      const result = await pool.query(
        `SELECT github_id AS id, github_email AS email, github_name AS name, github_avatar_url AS avatar_url FROM users WHERE id = $1`,
        [session.userId],
      );
      const row = result.rows[0];
      if (!row?.id) {
        return NextResponse.json({ connected: false });
      }

      return NextResponse.json({
        connected: true,
        id: row.id,
        email: row.email,
        name: row.name,
        avatarUrl: row.avatar_url,
      });
    } catch (error) {
      console.error(`[${provider}] connection check error:`, error);
      return NextResponse.json(
        {
          error: `Failed to check ${OAUTH_PROVIDERS[provider].label} connection.`,
        },
        { status: 500 },
      );
    }
  },
);

// DELETE /api/v3/account/oauth/[provider] - disconnect
export const DELETE = withErrorHandling(
  async (
    _request: Request,
    { params }: { params: Promise<{ provider: string }> },
  ) => {
    const { provider } = await params;
    if (!isLinkableProvider(provider)) {
      return NextResponse.json({ error: "Unknown provider." }, { status: 404 });
    }

    const session = await getSession();
    if (!session) {
      return ApiResponse.unauthorized();
    }
    const refused = refuseWhileImpersonating(
      session,
      "Disconnecting a sign-in provider",
    );
    if (refused) return refused;

    try {
      const result = await pool.query(
        `SELECT github_id, discord_id, (password_hash IS NOT NULL) AS has_password
         FROM users WHERE id = $1`,
        [session.userId],
      );
      const row = result.rows[0];
      if (!row) {
        return NextResponse.json(
          { error: "Account not found." },
          { status: 404 },
        );
      }

      if (!row.github_id) {
        return NextResponse.json(
          { error: `No ${OAUTH_PROVIDERS[provider].label} connection found.` },
          { status: 404 },
        );
      }

      // Never let a user disconnect their only way in. A password counts,
      // and so does Discord -- Discord's own login path signs a
      // user in purely by discord_id, no password required, see
      // app/api/auth/discord/callback/route.ts's "login" branch). Mirrors
      // the reasoning already established for password_hash being nullable
      // (lib/auth/oauth-providers.ts, app/api/v3/auth/update/route.ts's
      // re-auth gate): never leave an account with zero ways to sign back in.
      const hasAnotherAuthMethod = row.has_password || Boolean(row.discord_id);

      if (!hasAnotherAuthMethod) {
        return NextResponse.json(
          {
            error: `${OAUTH_PROVIDERS[provider].label} is your only way to sign in. Set a password or connect another account first.`,
          },
          { status: 400 },
        );
      }

      // Clear the identity atomically, re-asserting "another auth method must
      // remain" IN the WHERE clause. The SELECT-based checks above give friendly
      // errors in the common case, but a disconnect racing a Discord disconnect
      // could each pass that check before either commits and together leave the
      // account with zero sign-in methods. The guard here closes that race: the
      // second UPDATE sees the first's column already NULL, matches no row, and
      // is rejected below.
      const clear = await pool.query(
        `UPDATE users SET github_id = NULL, github_email = NULL, github_name = NULL, github_avatar_url = NULL, github_login = NULL
       WHERE id = $1 AND github_id IS NOT NULL
         AND (password_hash IS NOT NULL OR discord_id IS NOT NULL)
       RETURNING id`,
        [session.userId],
      );
      if ((clear.rowCount ?? 0) === 0) {
        return NextResponse.json(
          {
            error: `${OAUTH_PROVIDERS[provider].label} is your only way to sign in. Set a password or connect another account first.`,
          },
          { status: 400 },
        );
      }

      // Removing a way into the account is the mirror of turning 2FA off, which
      // does email. This did not, so an account whose only other credential was a
      // password could lose a sign-in method with no record of it anywhere the
      // owner would see.
      void (async () => {
        try {
          await sendNotificationEmail({
            userId: session.userId,
            userEmail: session.email,
            type: "security",
            emailContent: await loginMethodChangedEmail(
              await resolveRecipientLocale({ userId: session.userId }),
              OAUTH_PROVIDERS[provider].label,
              false,
              {
                ipAddress: (await getClientIp()) || "Unknown",
                userAgent: await getUserAgent(),
              },
            ),
          });
        } catch (err) {
          console.error("Failed to send OAuth disconnect notice:", err);
        }
      })();

      return NextResponse.json({
        success: true,
        message: `${OAUTH_PROVIDERS[provider].label} account disconnected`,
      });
    } catch (error) {
      console.error(`[${provider}] disconnect error:`, error);
      return NextResponse.json(
        {
          error: `Failed to disconnect ${OAUTH_PROVIDERS[provider].label} account.`,
        },
        { status: 500 },
      );
    }
  },
);
