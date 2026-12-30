/**
 * Cookies detectors.
 *
 * Reads the Set-Cookie headers from the response and inspects each one
 * for missing flags, suspicious prefixes, and config-level issues.
 */

import {
  getSetCookies,
  parseCookieName,
  cookieHasAttribute,
  type EvidenceFn as DetectFn,
} from "../_helpers";
import {
  isCsrfTokenReadableByDesign,
  isSessionLikeName,
} from "../cookie-names";

// "cookie-security" used to have a second, simpler implementation here. It
// was dead: the check's definition lives in checks-data/headers.json with
// category "headers", and registry.ts's resolveDetector always prefers the
// bundle that owns the definition's category, so headers.ts's copy has always
// been the one that runs. The dead copy was also the worse of the two, since
// it flagged every cookie rather than only session/auth-shaped ones, which
// meant a maintainer "fixing" a `_ga` false positive here would have changed
// nothing at all. ref: AUDIT-009#dup-09

/**
 * Three parts whose first is a JWT header, which always names its algorithm.
 * A signed preference from Flask or Django has three parts as well.
 */
function hasJwtHeader(value: string): boolean {
  const header = /^([\w-]+)\.[\w-]+\.[\w-]*$/.exec(value)?.[1];
  if (!header) return false;
  try {
    return (
      "alg" in JSON.parse(atob(header.replace(/-/g, "+").replace(/_/g, "/")))
    );
  } catch {
    return false;
  }
}

/** What an attribute of a cookie is set to. A value can hold `path=` itself. */
function attributeOf(cookie: string, attribute: string): string | undefined {
  return cookie
    .split(";")
    .slice(1)
    .map((part) => part.split("="))
    .findLast(([name]) => name.trim().toLowerCase() === attribute)?.[1]
    ?.trim();
}

/** Whether the header takes the cookie away instead of setting it. */
function isRemoved(cookie: string): boolean {
  const maxAge = attributeOf(cookie, "max-age");
  if (maxAge) return Number(maxAge) <= 0;
  return Date.parse(attributeOf(cookie, "expires") ?? "") < Date.now();
}

/** What a remote access gateway sets for the visitor's own sign-in. */
const GATEWAY_COOKIE =
  /^NSC_(?:AAAC|TMA[ACPS]|EPAC|USER|TEMP|PERS|CERT|DLGE|FSSO|SAMS|TASS|LDAP|ESNS|BASEURL|VPNERR|CLIENTTYPE)$/i;

export const detectors: Record<string, DetectFn> = {
  "cookie-httponly-missing": (_url, headers) => {
    const cookies = getSetCookies(headers);
    const sensitive = cookies.filter((c) => {
      const name = parseCookieName(c).toLowerCase();
      // A double-submit CSRF token has to be readable by the page's own
      // script, so HttpOnly on it would break CSRF protection rather than
      // strengthen it. Excluded here and only here: Secure and SameSite are
      // still real findings on one.
      if (isCsrfTokenReadableByDesign(name)) return false;
      return (
        name.includes("session") ||
        name.includes("token") ||
        name.includes("auth") ||
        name.includes("jwt")
      );
    });
    const missing = sensitive.filter((c) => !cookieHasAttribute(c, "httponly"));
    return missing.length > 0
      ? `${missing.length} cookie(s) missing HttpOnly: ${missing.map(parseCookieName).join(", ")}`
      : null;
  },

  "cookie-secure-missing": (_url, headers) => {
    const cookies = getSetCookies(headers);
    const sensitive = cookies.filter((c) => {
      const name = parseCookieName(c).toLowerCase();
      return (
        name.includes("session") ||
        name.includes("token") ||
        name.includes("auth") ||
        name.includes("jwt")
      );
    });
    const missing = sensitive.filter((c) => !cookieHasAttribute(c, "secure"));
    return missing.length > 0
      ? `${missing.length} cookie(s) missing Secure: ${missing.map(parseCookieName).join(", ")}`
      : null;
  },

  "cookie-samesite-missing": (_url, headers) => {
    const cookies = getSetCookies(headers);
    const sensitive = cookies.filter((c) => {
      const name = parseCookieName(c).toLowerCase();
      return (
        name.includes("session") ||
        name.includes("token") ||
        name.includes("auth") ||
        name.includes("jwt")
      );
    });
    const missing = sensitive.filter((c) => !cookieHasAttribute(c, "samesite"));
    return missing.length > 0
      ? `${missing.length} cookie(s) missing SameSite: ${missing.map(parseCookieName).join(", ")}`
      : null;
  },

  "cookie-no-secure-prefix": (_url, headers) => {
    const cookies = getSetCookies(headers);
    if (cookies.length === 0) return null;
    const sensitive = cookies.filter((c) => {
      const name = parseCookieName(c).toLowerCase();
      return (
        name.includes("session") ||
        name.includes("token") ||
        name.includes("auth") ||
        name.includes("jwt")
      );
    });
    const noPrefixed = sensitive.filter((c) => {
      const name = parseCookieName(c);
      return !name.startsWith("__Host-") && !name.startsWith("__Secure-");
    });
    return noPrefixed.length > 0
      ? `${noPrefixed.length} sensitive cookie(s) lack __Host- or __Secure- prefix: ${noPrefixed.map(parseCookieName).join(", ")}`
      : null;
  },

  "set-cookie-samesite-none-no-secure": (_url, headers) => {
    const cookies = getSetCookies(headers);
    for (const c of cookies) {
      const parts = c.split(";").slice(1);
      const sameSiteNone = parts.some(
        (p) => p.trim().toLowerCase() === "samesite=none",
      );
      if (sameSiteNone && !cookieHasAttribute(c, "secure")) {
        return `Cookie has SameSite=None without Secure flag: ${parseCookieName(c)}.`;
      }
    }
    return null;
  },

  // ── Per-attribute detectors ───────────────────────────────────────────────
  // Fallback branches that fired for ANY cookie regardless of the actual
  // misconfiguration have been removed. Only the primary condition (the real
  // bad behaviour) triggers a finding.

  // Per RFC 6265bis, a leading dot on Domain= is stripped and ignored --
  // Domain=example.com and Domain=.example.com send the cookie to every
  // subdomain identically. Both syntaxes used to be split into separate
  // checks (one flagging the leading-dot form, one flagging its absence),
  // which meant the "no leading dot" check fired on the RFC-6265bis-correct
  // syntax and told the site to add back the deprecated dot -- backwards
  // advice for the one form that was already fine. A single check on
  // whether Domain= is present at all (regardless of dot) covers the real
  // risk described in riskImpact/explanation above.
  "cookie-domain-broad": (_url, headers) => {
    const cookies = getSetCookies(headers);
    for (const c of cookies) {
      // Only a session or credential cookie is judged. Analytics, consent,
      // display preferences, a CSRF token and an edge cookie such as
      // Cloudflare's __cf_bm are shared across subdomains on purpose or set
      // by someone other than the site, and none of them is worth stealing
      // from a sibling subdomain, which is the risk this check describes.
      if (!isSessionLikeName(parseCookieName(c))) continue;
      // Only the attribute segments (after name=value): a "domain=" inside the
      // cookie VALUE (e.g. a stored return-URL like `last=/x?domain=acme.com`)
      // is not the Domain attribute and must not trip this.
      const domainAttr = c
        .split(";")
        .slice(1)
        .map((p) => p.trim())
        .find((p) => /^domain\s*=/i.test(p));
      if (domainAttr) {
        const value = domainAttr.replace(/^domain\s*=\s*/i, "").trim();
        if (/\./.test(value)) {
          return `Cookie '${parseCookieName(c)}' sets Domain=${value} (sent to all subdomains).`;
        }
      }
    }
    return null;
  },

  "cookie-expires-in-past": (_url, headers) => {
    const cookies = getSetCookies(headers);
    for (const c of cookies) {
      // Capture up to the next ';' only, NOT [^;,\s]+ -- every RFC-1123 cookie
      // date ("Thu, 01 Jan 1970 00:00:00 GMT") contains a comma and spaces, so
      // the old class stopped at "Thu", new Date("Thu") was Invalid, and this
      // check never fired on a genuinely past-dated cookie.
      const m = c.match(/expires\s*=\s*([^;]+)/i);
      if (m) {
        const value = m[1].trim();
        const d = new Date(value);
        if (!isNaN(d.getTime()) && d.getTime() < Date.now()) {
          return `Cookie '${parseCookieName(c)}' has Expires=${value} (already in the past).`;
        }
      }
    }
    return null;
  },

  "cookie-expires-too-far": (_url, headers) => {
    const cookies = getSetCookies(headers);
    // Long-lived, non-sensitive cookies (analytics, marketing, locale/theme
    // preference, consent acknowledgement) are standard practice and not a
    // vulnerability. Restrict to session/auth-like cookies, matching every
    // other per-attribute check in this file.
    const sensitive = cookies.filter((c) => {
      const name = parseCookieName(c).toLowerCase();
      return (
        name.includes("session") ||
        name.includes("token") ||
        name.includes("auth") ||
        name.includes("jwt")
      );
    });
    for (const c of sensitive) {
      // [^;]+ not [^;,\s]+: a numeric max-age has no comma/space so it is
      // unaffected, but an Expires date is an RFC-1123 string with both, which
      // the old class truncated at the weekday -- so the Expires branch below
      // never ran. Trimmed before use.
      const m = c.match(/(?:max-age|expires)\s*=\s*([^;]+)/i);
      if (m) {
        const v = m[1].trim();
        if (/^\d+$/.test(v)) {
          const secs = parseInt(v, 10);
          if (secs > 31536000) {
            return `Cookie '${parseCookieName(c)}' max-age=${secs} (~${Math.round(secs / 86400)} days) exceeds 1 year.`;
          }
        } else {
          const d = new Date(v);
          if (!isNaN(d.getTime())) {
            const days = (d.getTime() - Date.now()) / 86400000;
            if (days > 365) {
              return `Cookie '${parseCookieName(c)}' Expires=${v} (~${Math.round(days)} days) exceeds 1 year.`;
            }
          }
        }
      }
    }
    return null;
  },

  "cookie-host-prefix-not-secure": (_url, headers) => {
    const cookies = getSetCookies(headers);
    for (const c of cookies) {
      const name = parseCookieName(c);
      if (name.startsWith("__Host-") && !cookieHasAttribute(c, "secure")) {
        return `Cookie '${name}' uses __Host- prefix but is missing Secure.`;
      }
    }
    return null;
  },

  "cookie-host-prefix-wrong-path": (_url, headers) => {
    const cookies = getSetCookies(headers);
    for (const c of cookies) {
      const name = parseCookieName(c);
      if (name.startsWith("__Host-")) {
        const pathMatch = c.match(/path\s*=\s*([^;,\s]+)/i);
        if (!pathMatch || pathMatch[1].trim() !== "/") {
          return `Cookie '${name}' uses __Host- prefix but Path is not '/' (found ${pathMatch ? pathMatch[1] : "missing"}).`;
        }
      }
    }
    return null;
  },

  "cookie-name-disclosure": (_url, headers) => {
    const cookies = getSetCookies(headers);
    for (const c of cookies) {
      const name = parseCookieName(c).toLowerCase();
      if (
        name === "phpsessid" ||
        name === "jsessionid" ||
        /^asp\.net_sessionid$/i.test(name) ||
        /^connect\.sid$/i.test(name)
      ) {
        return `Cookie name '${parseCookieName(c)}' reveals backend framework.`;
      }
    }
    return null;
  },

  "cookie-partitioned-without-secure": (_url, headers) => {
    const cookies = getSetCookies(headers);
    for (const c of cookies) {
      // Partitioned and Secure are boolean flags (no = sign), check attributes after first ;
      const attrs = c.includes(";") ? c.substring(c.indexOf(";")) : "";
      if (/\bpartitioned\b/i.test(attrs) && !/\bsecure\b/i.test(attrs)) {
        return `Cookie '${parseCookieName(c)}' has Partitioned but is missing Secure (browsers will reject).`;
      }
    }
    return null;
  },

  "cookie-secure-prefix-not-secure": (_url, headers) => {
    const cookies = getSetCookies(headers);
    for (const c of cookies) {
      const name = parseCookieName(c);
      if (name.startsWith("__Secure-")) {
        // Check attributes only (after first ;) so the prefix name "Secure" doesn't match itself.
        const attrs = c.includes(";") ? c.substring(c.indexOf(";")) : "";
        if (!/\bsecure\b/i.test(attrs)) {
          return `Cookie '${name}' uses __Secure- prefix but is missing Secure attribute.`;
        }
      }
    }
    // Removed fallback that fired for any cookie missing Secure; that is
    // already covered by cookie-secure-missing.
    return null;
  },

  // ── Additional attribute / naming heuristics ──────────────────────────────

  "cookie-samesite-invalid-value": (_url, headers) => {
    const cookies = getSetCookies(headers);
    for (const c of cookies) {
      const value = attributeOf(c, "samesite")?.split(/[,\s]/)[0];
      if (value && !["strict", "lax", "none"].includes(value.toLowerCase())) {
        return `Cookie '${parseCookieName(c)}' has invalid SameSite value '${value}' — browsers ignore or reinterpret unrecognized values instead of applying the intended protection.`;
      }
    }
    return null;
  },

  "cookie-duplicate-name-different-path": (url, headers) => {
    // Clearing the old path while the new one is set leaves one cookie.
    const cookies = getSetCookies(headers).filter((c) => !isRemoved(c));
    // Without a path the browser takes the folder of the page.
    const folder = URL.canParse(url)
      ? new URL(url).pathname.replace(/\/[^/]*$/, "") || "/"
      : "/";
    const byName = new Map<string, Set<string>>();
    for (const c of cookies) {
      const name = parseCookieName(c);
      const stated = attributeOf(c, "path")?.split(/[,\s]/)[0] ?? "";
      const path = stated.startsWith("/") ? stated : folder;
      if (!byName.has(name)) byName.set(name, new Set());
      byName.get(name)!.add(path);
    }
    for (const [name, paths] of byName) {
      if (paths.size > 1) {
        return `Cookie '${name}' is set multiple times with different Path values (${[...paths].join(", ")}) — the browser stores both, and code reading document.cookie may see the wrong one.`;
      }
    }
    return null;
  },

  "cookie-jwt-value-not-httponly": (_url, headers) => {
    const cookies = getSetCookies(headers);
    for (const c of cookies) {
      const eq = c.indexOf("=");
      if (eq === -1) continue;
      const value = c
        .slice(eq + 1)
        .split(";")[0]
        .trim()
        .replace(/^"|"$|^Bearer(?:%20|\s)+/gi, "");
      if (
        hasJwtHeader(value) &&
        !cookieHasAttribute(c, "httponly") &&
        !isCsrfTokenReadableByDesign(parseCookieName(c))
      ) {
        return `Cookie '${parseCookieName(c)}' holds a JWT-shaped value but lacks HttpOnly — the token is readable via document.cookie by any injected script.`;
      }
    }
    return null;
  },

  "f5-bigip-cookie-exposes-internal-ip": (_url, headers) => {
    const cookies = getSetCookies(headers);
    for (const c of cookies) {
      const name = parseCookieName(c);
      const value = /^[^=]*=\s*"?([^;"]*)/.exec(c)?.[1].trim() ?? "";
      // An encrypted value starts with an exclamation mark. The plain one is
      // the address, the port and four zeros, whatever the cookie is called.
      if (
        /^BIGipServer/i.test(name)
          ? value && !value.startsWith("!")
          : /^\d{8,10}\.\d{1,5}\.0000$/.test(value)
      ) {
        return `Cookie '${name}' is an F5 BIG-IP persistence cookie — its value encodes the internal pool member's IP address and port unless the load balancer's cookie insert mode is set to encrypt it.`;
      }
    }
    return null;
  },

  "netscaler-cookie-exposes-internal-server": (_url, headers) => {
    const cookies = getSetCookies(headers);
    for (const c of cookies) {
      const name = parseCookieName(c);
      if (GATEWAY_COOKIE.test(name)) continue;
      if (/^NSC_/i.test(name) || /^citrix_ns_id/i.test(name)) {
        return `Cookie '${name}' is a Citrix NetScaler/ADC persistence cookie — depending on configuration its value can encode the backend server's internal IP and port.`;
      }
    }
    return null;
  },

  "cookie-maxage-expires-conflict": (_url, headers) => {
    const cookies = getSetCookies(headers);
    for (const c of cookies) {
      const maxAgeMatch = c.match(/max-age\s*=\s*(\d+)/i);
      // Not [^;,]+. Every RFC 1123 cookie date has a comma in it
      // ("Wed, 09 Jun 2027 10:18:14 GMT"), so the old class stopped at the
      // third character and Date.parse rejected "Wed" as invalid, which made
      // this check dead code from the day it was written. The same mistake
      // has already been fixed twice in this file.
      const expiresMatch = c.match(/expires\s*=\s*([^;]+)/i);
      if (!maxAgeMatch || !expiresMatch) continue;
      const maxAgeSecs = parseInt(maxAgeMatch[1], 10);
      const expiresDate = new Date(expiresMatch[1].trim());
      if (isNaN(expiresDate.getTime())) continue;
      const expiresSecs = (expiresDate.getTime() - Date.now()) / 1000;
      if (Math.abs(expiresSecs - maxAgeSecs) > 3600) {
        return `Cookie '${parseCookieName(c)}' has Max-Age=${maxAgeSecs}s but Expires resolves to a different lifetime (~${Math.round(expiresSecs)}s) — legacy browsers using Expires get a different session lifetime than modern ones using Max-Age.`;
      }
    }
    return null;
  },
};
