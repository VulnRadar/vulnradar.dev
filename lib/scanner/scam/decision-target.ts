/**
 * What one staff decision covers. A site stands for its registrable domain. On
 * a host many unrelated people publish on, a decision covers one link and
 * nothing else, so confirming one page can never mark github.io or bit.ly.
 */
import { isIP } from "node:net";
import { getDomain } from "tldts";
import { platformOf } from "../platform-hosts";
import { registrableDomain } from "../root-domain";
import { isSharedHost } from "./shared-hosts";

export interface DecisionTarget {
  scope: "site" | "link";
  target: string;
}

/** Why staff cannot decide about a link, only dismiss the report of it. */
export type NoTarget = "ownSite" | "notOnePage";

/** The site a host belongs to: its registrable domain, or the host itself on
 *  a platform or a shared host. */
export function siteOf(hostname: string): { site: string; shared: boolean } {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (isIP(host)) return { site: host, shared: false };
  // The private section too: eu.org is no one person's site.
  const domain = getDomain(host, { allowPrivateDomains: true });
  if (domain === null || isSharedHost(host))
    return { site: host, shared: true };
  const tenantUnknownToTheList =
    platformOf(host) !== null && domain === registrableDomain(host);
  return { site: tenantUnknownToTheList ? host : domain, shared: false };
}

/** A path part that looks like an id, so the path alone names the page. */
const ID_IN_PATH = /\/(?=[^/]{10,})[^/]*\d/;

/**
 * What a decision about this link is stored under, and what a check looks up.
 * youtube.com/watch without its query is every video there, so such a link has
 * no target.
 */
export function decisionTarget(
  url: URL,
  queryCut: boolean,
  /** siteOf() this instance's own address. */
  ownSite: string,
): DecisionTarget | NoTarget {
  const { site, shared } = siteOf(url.hostname);
  if (site === ownSite) return "ownSite";
  if (!shared) return { scope: "site", target: site };
  if (queryCut && !ID_IN_PATH.test(url.pathname)) return "notOnePage";
  const host = site.replace(/^www\./, "");
  return {
    scope: "link",
    target: `${host}${url.pathname.replace(/\/+$/, "")}`,
  };
}
