import {
  APP_REPO,
  APP_URL,
  DISCORD_INVITE_URL,
  SOCIAL_LINKS,
} from "@/lib/config/client-constants";
import {
  CONFIG_APP_URL,
  CONFIG_CHROME_WEB_STORE_URL,
} from "@/lib/config/config-values";

/** Pages of ours on somebody else's site: these addresses and what is under them. */
const OWN_PAGES = [
  `https://github.com/${APP_REPO.split("/")[0]}`,
  DISCORD_INVITE_URL,
  CONFIG_CHROME_WEB_STORE_URL,
  ...SOCIAL_LINKS.map((link) => link.url),
];

const parse = (address: string, base?: string): URL | null => {
  try {
    return new URL(address, base);
  } catch {
    return null;
  }
};

function isUnder(url: URL, page: string): boolean {
  const own = parse(page);
  if (!own || own.host !== url.host) return false;
  const at = own.pathname.replace(/\/$/, "").toLowerCase();
  const path = url.pathname.toLowerCase();
  // A bare host is a whole site of somebody else's, never a page of ours.
  return at !== "" && (path === at || path.startsWith(`${at}/`));
}

/**
 * Where a link goes, when that is not a page of this install or of the
 * project. Null for everything the leaving notice has nothing to say about.
 */
export function outsideLink(href: string, pageUrl: string): URL | null {
  const url = parse(href, pageUrl);
  if (!url || !/^https?:$/.test(url.protocol)) return null;
  if (url.host === parse(pageUrl)?.host) return null;
  if (url.host === parse(APP_URL)?.host) return null;
  const project = parse(CONFIG_APP_URL)!.host;
  if (url.host === project || url.host.endsWith(`.${project}`)) return null;
  return OWN_PAGES.some((page) => isUnder(url, page)) ? null : url;
}

/**
 * Pages whose outside links come from a scan: the address scanned, or one it
 * led to. tests/components/shared/outside-link.test.ts makes a new page pick a side.
 */
export const SCAN_PAGES = [
  "admin",
  "alerts",
  "assets",
  "attack-surface",
  "browser",
  "compare",
  "dashboard",
  "demo",
  "domains",
  "history",
  "host",
  "notifications",
  "public-scans",
  "repos",
  "schedules",
  "shared",
  "shares",
  "support",
  "teams",
];

/** Whether the address was chosen by a scanned site or a model, not by us. */
export function isUntrustedLink(link: Element, pathname: string): boolean {
  return (
    SCAN_PAGES.includes(pathname.split("/")[1] ?? "") ||
    link.closest("[data-untrusted-links]") !== null
  );
}

const TRUSTED_KEY = "vr-leaving-ok";

/** Hosts this reader asked not to be asked about again, on this browser. */
export function trustedHosts(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(TRUSTED_KEY) ?? "");
    return Array.isArray(saved)
      ? saved.filter((host) => typeof host === "string")
      : [];
  } catch {
    return [];
  }
}

export function trustHost(host: string): void {
  try {
    localStorage.setItem(
      TRUSTED_KEY,
      JSON.stringify([...new Set([...trustedHosts(), host])]),
    );
  } catch {
    // Storage is off: they are asked again next time.
  }
}

/** window.open for an address, as a link, so the leaving notice sees it. */
export function openLink(href: string): void {
  const link = document.createElement("a");
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  document.body.append(link);
  link.click();
  link.remove();
}
