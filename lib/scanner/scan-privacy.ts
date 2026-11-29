/**
 * Resolves whether a new scan should publish to the public host_reputation
 * cache and the public /host/[hostname] page.
 *
 * Shared by every path that creates a scan_history row and needs to fill in
 * its `is_public` column: app/api/v3/scan/route.ts, app/api/v3/scan/crawl/
 * route.ts, app/api/v3/scan/bulk/route.ts and lib/scanner/scheduled-scans-
 * worker.ts. (app/api/v3/scan/authenticated/route.ts deliberately does NOT
 * use this -- see its own comment for why an authenticated scan gets a
 * stricter, account-setting-independent default instead.)
 */

import { APP_NAME } from "@/lib/config/constants";
import pool from "@/lib/database/db";

export interface ScanPrivacyContext {
  /**
   * True when nobody chose this scan's visibility: a request from the
   * browser extension (see isBrowserExtensionRequest below), whose released
   * versions never send `isPublic` and auto-scan pages the user merely
   * visits, or a scheduled run, which has no per-run choice at all. Such a
   * scan is private unless the request explicitly asked for `isPublic: true`,
   * whatever the account default says.
   */
  privateUnlessAsked?: boolean;
}

/**
 * `requestedIsPublic` is the caller's explicit choice for this one scan --
 * the pre-scan "Keep this scan private" toggle (components/scanner/
 * scan-form.tsx) or an API client's own `isPublic` field. When it is an
 * actual boolean, it always wins: that is the entire point of a per-scan
 * override.
 *
 * When it is `undefined` (the field was never in the request body -- an
 * older API client, a re-scan triggered without going through the toggle,
 * or a scheduled run with no per-scan UI at all), a scan that nobody chose
 * a visibility for (`context.privateUnlessAsked`) is private. Anything else
 * falls back to the account-level `users.scans_private_by_default` setting
 * (see components/profile/tabs/profile-privacy-tab.tsx and
 * PUT /api/v3/account/privacy), so an account that opted into "private by
 * default" gets that behavior everywhere a scan can start, not only from
 * the one form that happens to send the flag.
 *
 * Fails closed: if the lookup itself fails (DB hiccup), the scan is
 * treated as private rather than silently falling through to public --
 * a lookup failure should never be the reason a scan's findings end up on
 * a public page.
 */
export async function resolveScanIsPublic(
  userId: number,
  requestedIsPublic: boolean | undefined,
  context: ScanPrivacyContext = {},
): Promise<boolean> {
  if (typeof requestedIsPublic === "boolean") return requestedIsPublic;
  if (context.privateUnlessAsked) return false;

  try {
    const result = await pool.query<{
      scans_private_by_default: boolean;
    }>("SELECT scans_private_by_default FROM users WHERE id = $1", [userId]);
    return !(result.rows[0]?.scans_private_by_default ?? false);
  } catch (err) {
    console.error(
      `[${APP_NAME}] Failed to resolve the account's scan-privacy default; defaulting this scan to private:`,
      err instanceof Error ? err.message : err,
    );
    return false;
  }
}

const EXTENSION_ORIGIN = /^(chrome|moz|safari-web)-extension:\/\//i;

/**
 * True when a scan request came from a browser extension, or from some other
 * browser context calling the API with an API key.
 *
 * Released versions of the extension (0.2.0 to 0.2.3) send only Accept,
 * Authorization: Bearer <key> and Content-Type, with credentials omitted. No
 * client header, no `isPublic`, and nothing that tells an auto-scan from one
 * the user pressed. What identifies them is what the browser adds itself:
 *
 *   - `Origin`. A POST from an extension's service worker or background page
 *     carries `chrome-extension://<id>` in Chromium (Chrome, Edge, Brave,
 *     Opera) and `moz-extension://<uuid>` in Firefox. Both scan-starting
 *     calls are POSTs.
 *   - `Sec-Fetch-Site`. Every current browser adds it to every fetch
 *     (Chromium sends `none` from an extension, Firefox `same-origin`). Node's
 *     built-in fetch does not: undici sends `Sec-Fetch-Mode: cors` and
 *     `User-Agent: node` but no Sec-Fetch-Site or Sec-Fetch-Dest, so the CLI
 *     and any Node script are not matched, and neither is curl. The web app
 *     signs in with a session cookie, so a Bearer-key request carrying it was
 *     made by a browser: the extension, or the API playground at
 *     /docs/api/playground, whose request form can still send `isPublic`.
 *     This one still holds if a privacy add-on strips Origin.
 *
 * Both are forbidden header names: a web page cannot set or change them, so
 * a page cannot make a scan look like it came from somewhere else. Any
 * non-browser client can send them, and the only thing that achieves is
 * making its own scan private, which is harmless. Nothing here can make a
 * scan public; a request that matches neither keeps the account default.
 */
export function isBrowserExtensionRequest(
  headers: Pick<Headers, "get">,
  isApiKeyAuth: boolean,
): boolean {
  const origin = headers.get("origin") ?? "";
  if (EXTENSION_ORIGIN.test(origin.trim())) return true;
  return isApiKeyAuth && Boolean(headers.get("sec-fetch-site"));
}
