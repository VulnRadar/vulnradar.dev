/**
 * The sentence behind every `?error=` code the GitHub and Discord
 * connect callbacks send to /profile?tab=social, as a key of
 * the profile namespace. The URL only selects a
 * sentence, it never supplies one, for the reason components/auth/
 * auth-error-copy.ts gives: this is a signed-in page, and a link could carry
 * "call this number to restore your account" in the product's own voice.
 *
 * A Map because the key is chosen by whoever wrote the link: `?error=constructor`
 * on a plain object finds a function.
 */
const SOCIAL_ERRORS = new Map([
  ["oauth_impersonation_blocked", "profile.social.errors.impersonationBlocked"],
  [
    "discord_impersonation_blocked",
    "profile.social.errors.impersonationBlocked",
  ],
  ["oauth_already_linked", "profile.social.errors.alreadyLinked"],
  ["discord_already_linked", "profile.social.errors.discordAlreadyLinked"],
  ["oauth_creating_identity", "profile.social.errors.creatingIdentity"],
  [
    "discord_creating_identity",
    "profile.social.errors.discordCreatingIdentity",
  ],
  ["oauth_email_unverified", "profile.social.errors.emailUnverified"],
  ["oauth_session_expired", "profile.social.errors.sessionExpired"],
]);

/** The full message key (read with a translator that has no namespace). */
export function socialErrorKey(code: string): string {
  return SOCIAL_ERRORS.get(code) ?? "profile.social.errors.unknown";
}
