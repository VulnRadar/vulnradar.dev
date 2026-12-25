/**
 * Fetching from the address the target was checked at, and no other.
 */

import { pinToResolvedIp, validateScanTarget } from "@/lib/scanner/safe-fetch";
import { SCANNER_UA } from "@/lib/scanner/user-agent";

// ── Live Fetch Checks (robots.txt, security.txt) ─────────────────────────────

export const FETCH_OPTS = {
  signal: undefined as AbortSignal | undefined,
  // "error" prevents redirect-based SSRF: if a probe target redirects to a
  // private IP (e.g., 169.254.169.254), fetch throws rather than following.
  // The caller's try/catch (or Promise.allSettled) handles this gracefully.
  //
  // This blanket "error" also means ANY redirect — including a completely
  // benign apex-to-www redirect on the exact same site — makes the fetch
  // throw, which several callers below were treating as "not found". Checks
  // that only care about the final response body/status (robots.txt,
  // security.txt, the exposed-file probes) use fetchFollowingSameHostRedirect
  // below instead, which follows same-registered-domain redirects (apex <->
  // www) while still refusing to follow a redirect to a different host or a
  // private IP. Checks that need to inspect a raw 3xx response itself
  // (CORS/method probes, X-Forwarded-Host injection, GraphQL introspection)
  // still use FETCH_OPTS directly and keep this stricter "error" behavior.
  redirect: "error" as RequestRedirect,
  headers: {
    "User-Agent": SCANNER_UA,
    Accept: "text/plain, text/*;q=0.9, */*;q=0.8",
  },
};

/**
 * Result of DNS-resolving and validating a scan target's origin once.
 * `safe` mirrors SafetyCheckResult.safe; `resolvedIp`, when present, is the
 * public IP validateScanTarget resolved for the origin's hostname at that
 * moment.
 */
interface PinnedTarget {
  safe: boolean;
  resolvedIp?: string;
}

/**
 * DNS-resolve and validate `originOrUrl`'s hostname exactly the way
 * checkActiveCORS / checkActiveHttpMethods / checkXForwardedHostInjection
 * above already do (validateScanTarget, not just the syntactic
 * isPrivateHostname check), returning the resolved IP so callers can pin it
 * into every subsequent request to that origin instead of re-resolving DNS
 * per request. Call this once per check invocation — not once per probe —
 * so a check that fires many probes at the same origin (the exposed-file table's
 * ~23 requests, checkGraphQLIntrospection's up to 4) pays for exactly one
 * DNS lookup, the same "resolve once, pin, reuse" contract
 * lib/scanner/safe-fetch.ts's safeFetch applies to its own single request.
 */
export async function validateAndPinOrigin(
  originOrUrl: string,
): Promise<PinnedTarget> {
  const safety = await validateScanTarget(originOrUrl);
  return { safe: safety.safe, resolvedIp: safety.resolvedIp };
}

/**
 * Pin a request for `url` to `pinned`'s resolved address, through the same
 * dispatcher safeFetch uses: the socket opens to that address for http and
 * https alike, with the hostname kept in Host and SNI, so a DNS change
 * between validateAndPinOrigin and this fetch cannot matter and nothing
 * resolves the name a second time. The URL itself is never rewritten.
 */
export function applyPinnedTarget(
  url: string,
  pinned: PinnedTarget,
  init: RequestInit,
): { url: string; init: RequestInit } {
  return {
    url,
    init: pinToResolvedIp(url, pinned.resolvedIp, init).init ?? init,
  };
}

/**
 * Fetch a URL, following a redirect only when it stays on the same
 * registrable host or hops between the apex and its `www.` subdomain (e.g.
 * walmart.com <-> www.walmart.com) — the pattern behind the false "Missing
 * security.txt" finding on walmart.com: the apex redirects every path to
 * www, and the real file only lives at www.walmart.com/.well-known/
 * security.txt. Raw fetch with FETCH_OPTS's redirect: "error" throws on
 * that 301, which the caller's try/catch turned into "not found".
 *
 * The caller supplies `pinned`, the result of a single validateAndPinOrigin
 * call for the starting URL's origin (not re-resolved here, so multiple
 * probes to the same origin share one DNS lookup). Every redirect hop is
 * re-validated with validateAndPinOrigin — the same DNS-resolving guard the
 * starting origin was checked with, not the syntactic-only isPrivateHostname
 * this loop used before — and re-pinned before the next fetch, since a
 * redirect target (same host or the apex/www counterpart) can have been
 * rebound to a private/internal IP since the previous hop was validated. Any
 * other cross-host redirect, or a hop that fails re-validation, is left
 * unfollowed — the caller sees that 3xx response and treats it as "not
 * found", the same as it would have before this helper existed. Bounded to
 * a handful of hops so a redirect loop can't hang the check.
 *
 * Deliberately local to this file rather than reusing lib/scanner/
 * safe-fetch.ts's `safeFetch`: that function is also used (and mock-counted
 * in tests) for the single per-scan page fetch, and the exposed-file table alone
 * makes ~23 probe requests per scan, so routing every probe through it would
 * multiply call counts other tests assert on without changing what's
 * actually being verified here.
 */
export async function fetchFollowingSameHostRedirect(
  url: string,
  init: RequestInit,
  pinned: PinnedTarget,
  maxHops = 3,
): Promise<Response> {
  let currentUrl = url;
  let currentPinned = pinned;

  for (let hop = 0; hop <= maxHops; hop++) {
    const { url: fetchUrl, init: fetchInit } = applyPinnedTarget(
      currentUrl,
      currentPinned,
      init,
    );
    const res = await fetch(fetchUrl, { ...fetchInit, redirect: "manual" });
    if (res.status < 300 || res.status >= 400) return res;

    const location = res.headers.get("location");
    if (!location || hop === maxHops) return res;

    let nextUrl: URL;
    try {
      nextUrl = new URL(location, currentUrl);
    } catch {
      return res;
    }
    if (nextUrl.protocol !== "http:" && nextUrl.protocol !== "https:")
      return res;

    const currentHostname = new URL(currentUrl).hostname.toLowerCase();
    const nextHostname = nextUrl.hostname.toLowerCase();
    const sameRegisteredHost =
      nextHostname === currentHostname ||
      nextHostname === `www.${currentHostname}` ||
      currentHostname === `www.${nextHostname}`;
    if (!sameRegisteredHost) return res;

    const nextPinned = await validateAndPinOrigin(nextUrl.href);
    if (!nextPinned.safe) return res;

    // This hop's body is never read; release its connection now.
    void res.body?.cancel().catch(() => {});
    currentUrl = nextUrl.href;
    currentPinned = nextPinned;
  }
  /* istanbul ignore next -- unreachable: the loop above always returns by
   * the time hop === maxHops. */
  throw new Error("unreachable: redirect loop exited without returning");
}
