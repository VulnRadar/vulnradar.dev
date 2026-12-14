/**
 * Throwaway mailbox domains, for the referral rules only (RF8). A match
 * rejects the referral and never the sign-up: people use these for honest
 * reasons, they just do not earn anyone a reward.
 *
 * Source: the disposable-email-domains project
 * (https://github.com/disposable-email-domains/disposable-email-domains),
 * disposable_email_blocklist.conf, released under CC0 1.0 Universal (public
 * domain dedication). Vendored by hand, kept sorted, no dependency.
 *
 * shortcut: the most used entries of that list, not all of it; vendor the
 * whole file when the admin Referrals tab shows rejections slipping through.
 */
const DISPOSABLE_DOMAINS: ReadonlySet<string> = new Set([
  "0-mail.com",
  "10minutemail.com",
  "10minutemail.net",
  "1secmail.com",
  "1secmail.net",
  "1secmail.org",
  "20minutemail.com",
  "33mail.com",
  "anonbox.net",
  "armyspy.com",
  "burnermail.io",
  "cuvox.de",
  "dayrep.com",
  "discard.email",
  "dispostable.com",
  "dropmail.me",
  "einrot.com",
  "emailondeck.com",
  "emltmp.com",
  "fakeinbox.com",
  "fleckens.hu",
  "getairmail.com",
  "getnada.com",
  "grr.la",
  "guerrillamail.biz",
  "guerrillamail.com",
  "guerrillamail.de",
  "guerrillamail.info",
  "guerrillamail.net",
  "guerrillamail.org",
  "guerrillamailblock.com",
  "gustr.com",
  "harakirimail.com",
  "inboxkitten.com",
  "jourrapide.com",
  "mailcatch.com",
  "maildrop.cc",
  "mailinator.com",
  "mailinator.net",
  "mailinator2.com",
  "mailnesia.com",
  "mailpoof.com",
  "mintemail.com",
  "moakt.com",
  "mohmal.com",
  "mytemp.email",
  "pokemail.net",
  "rhyta.com",
  "rmqkr.net",
  "sharklasers.com",
  "spam4.me",
  "spamgourmet.com",
  "superrito.com",
  "teleworm.us",
  "temp-mail.org",
  "tempail.com",
  "tempmailo.com",
  "tempr.email",
  "throwawaymail.com",
  "tmpmail.net",
  "tmpmail.org",
  "trashmail.com",
  "trashmail.de",
  "trashmail.net",
  "yopmail.com",
  "yopmail.fr",
  "yopmail.net",
]);

/** True for a listed domain or any subdomain of one ("x.mailinator.com"),
 *  since several of these services hand out a subdomain per inbox. */
export function isDisposableDomain(domain: string): boolean {
  const labels = domain.trim().toLowerCase().replace(/\.$/, "").split(".");
  for (let i = 0; i < labels.length - 1; i++) {
    if (DISPOSABLE_DOMAINS.has(labels.slice(i).join("."))) return true;
  }
  return false;
}
