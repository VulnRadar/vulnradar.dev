import { getDomain } from "tldts";

/**
 * The registrable domain a hostname belongs to, e.g. "sandbox.vulnradar.dev"
 * -> "vulnradar.dev", "shop.example.co.uk" -> "example.co.uk",
 * "x.example.com.tr" -> "example.com.tr".
 *
 * Uses the ICANN section of the Public Suffix List through tldts, so a
 * multi-label public suffix (`nat.tn`, `org.in`, `com.sg`) is never returned
 * as if it were someone's domain. Private-section suffixes (`github.io`) are
 * deliberately left out: a hosted-platform subdomain is a tenant of the
 * platform, which lib/scanner/platform-hosts.ts handles on top of this.
 *
 * A name the list cannot place (an IP address, `localhost`, a bare public
 * suffix) comes back as the hostname itself rather than its last two labels,
 * which for an address would be two octets that name nothing.
 */
export function extractRootDomain(hostname: string): string {
  const stripped = hostname.replace(/^www\./, "");
  return getDomain(stripped) ?? stripped;
}

/** Same answer under the name the DNS and site-boundary callers use. */
export const registrableDomain = extractRootDomain;
