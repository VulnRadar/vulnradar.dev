/**
 * Google sign-in was removed in 4.0 (owner decision, 2026-12-08). This one
 * statement clears what it left behind, and both the migration
 * (scripts/migrate/versions/2.0.0-to-3.0.0.mjs) and the boot backfill
 * (lib/database/boot/backfills.ts) run it, so a database gets it whichever way
 * it reaches 4.0.
 *
 * In the same UPDATE, before the columns are cleared:
 *   - an account whose only way in was Google (no password, no GitHub, no
 *     Discord sign-in or connection) becomes auth_provider = 'google_removed',
 *     which the notice email and the admin count select, and which a password
 *     reset turns into 'password';
 *   - an account Google created that has another way in gets that provider
 *     instead. A linked provider only takes the creating slot, which a
 *     password reset leaves alone, when its verified email is the account's
 *     address: the rule lib/auth/creating-identity.ts holds every link to.
 *     Otherwise it is 'password', which a reset treats like any account;
 *   - google_id, google_email, google_name and google_avatar_url become NULL.
 *     The columns stay in the schema until a later release drops them, so
 *     rolling back to a build that still reads them is safe;
 *   - an avatar_url on a googleusercontent.com host becomes NULL, so the
 *     initials fallback shows and middleware.ts no longer has to allow it.
 *
 * Idempotent: once nothing matches the WHERE, a second run changes no row.
 */
const GOOGLE_AVATAR =
  "u.avatar_url ~* '^https?://([a-z0-9-]+\\.)*googleusercontent\\.com([/:?#]|$)'";

export const GOOGLE_REMOVAL_SQL = `
  UPDATE users u SET
    auth_provider = CASE
      WHEN (u.google_id IS NOT NULL OR u.auth_provider = 'google')
           AND u.password_hash IS NULL
           AND u.github_id IS NULL
           AND u.discord_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM discord_connections dc WHERE dc.user_id = u.id)
        THEN 'google_removed'
      WHEN u.auth_provider = 'google' THEN CASE
        WHEN u.password_hash IS NOT NULL THEN 'password'
        WHEN u.github_id IS NOT NULL AND lower(u.github_email) = lower(u.email) THEN 'github'
        WHEN u.discord_id IS NOT NULL AND lower(u.discord_email) = lower(u.email) THEN 'discord'
        ELSE 'password'
      END
      ELSE u.auth_provider
    END,
    google_id = NULL,
    google_email = NULL,
    google_name = NULL,
    google_avatar_url = NULL,
    avatar_url = CASE WHEN ${GOOGLE_AVATAR} THEN NULL ELSE u.avatar_url END
  WHERE u.google_id IS NOT NULL
     OR u.google_email IS NOT NULL
     OR u.google_name IS NOT NULL
     OR u.google_avatar_url IS NOT NULL
     OR u.auth_provider = 'google'
     OR ${GOOGLE_AVATAR}
`;
