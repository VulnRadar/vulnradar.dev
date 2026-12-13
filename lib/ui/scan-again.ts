/**
 * A one-time grant to start a scan from a /dashboard?scan=<url> link.
 *
 * The dashboard used to start a scan the moment it saw a URL-looking ?scan=,
 * with no click and no confirmation. Any site, email or chat message could
 * therefore link a signed-in person to /dashboard?scan=https://somewhere.test
 * and spend one of their daily scans on a target they never chose, recorded
 * under their account and IP history. The request is a same-origin fetch made
 * by the app's own page, so the middleware's CSRF check never sees it.
 *
 * Now ?scan= only prefills the form. A scan starts by itself only when the
 * control that sent the person here, which they clicked on purpose ("Scan this
 * site again", the Scan button on a discovered subdomain), left a grant in
 * this tab's sessionStorage first. A page on another origin cannot write to it,
 * the grant names the one target it covers, it is spent on first use, and it
 * lapses on its own if the navigation never happened.
 */

const GRANT_KEY = "vulnradar:scan-again";

/** Long enough for a soft navigation and a cold chunk load; short enough that
 *  a grant nobody used is not still lying around when something else lands. */
const GRANT_TTL_MS = 30_000;

/**
 * What the scan being repeated was run with. "Scan this site again" used to
 * carry the URL and nothing else, so a scan the person had kept private came
 * back public, and a deep or narrowed scan came back as a plain quick one.
 * Every field is optional: absent means "the form's own default", which for
 * isPublic is the account's setting (lib/scanner/scan-privacy.ts).
 */
export interface ScanAgainOptions {
  isPublic?: boolean;
  mode?: "quick" | "deep";
  scanners?: string[];
  portScan?: boolean;
  captureScreenshot?: boolean;
  /**
   * The scan signed in. The login is never stored anywhere, so it cannot be
   * repeated: the dashboard fills the form in and says why instead of
   * starting an anonymous scan that would read as the same one.
   */
  authenticated?: boolean;
}

/** Call just before navigating to /dashboard?scan=<url> on the person's behalf. */
export function armScanAgain(
  url: string,
  options: ScanAgainOptions = {},
  now: number = Date.now(),
): void {
  try {
    sessionStorage.setItem(
      GRANT_KEY,
      JSON.stringify({ url, options, expiresAt: now + GRANT_TTL_MS }),
    );
  } catch {
    // Storage unavailable (a private window, blocked site data): the link
    // still lands on a prefilled form, which is the safe outcome anyway.
  }
}

/** Keep only the fields of the type they claim: the grant is read back from
 *  storage, so it is checked rather than trusted. */
function readOptions(raw: unknown): ScanAgainOptions {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  const out: ScanAgainOptions = {};
  if (typeof o.isPublic === "boolean") out.isPublic = o.isPublic;
  if (o.mode === "quick" || o.mode === "deep") out.mode = o.mode;
  if (
    Array.isArray(o.scanners) &&
    o.scanners.every((id) => typeof id === "string")
  ) {
    out.scanners = o.scanners as string[];
  }
  if (typeof o.portScan === "boolean") out.portScan = o.portScan;
  if (typeof o.captureScreenshot === "boolean") {
    out.captureScreenshot = o.captureScreenshot;
  }
  if (typeof o.authenticated === "boolean") out.authenticated = o.authenticated;
  return out;
}

/**
 * The options `url` was armed with moments ago in this tab, or null when it
 * was not armed. Spends the grant either way: a grant that has been looked at
 * and did not match is not left for a later, different link to find.
 */
export function consumeScanAgain(
  url: string,
  now: number = Date.now(),
): ScanAgainOptions | null {
  try {
    const raw = sessionStorage.getItem(GRANT_KEY);
    if (raw === null) return null;
    sessionStorage.removeItem(GRANT_KEY);
    const grant = JSON.parse(raw) as {
      url?: unknown;
      options?: unknown;
      expiresAt?: unknown;
    };
    if (
      grant.url !== url ||
      typeof grant.expiresAt !== "number" ||
      grant.expiresAt <= now
    ) {
      return null;
    }
    return readOptions(grant.options);
  } catch {
    return null;
  }
}

/**
 * One sentence for the confirm dialog, so the person sees what the new scan
 * will be before it spends one of their scans.
 */
export function describeScanAgainVisibility(
  isPublic: boolean | undefined,
): string {
  if (isPublic === true) return "The new scan is public, like this one.";
  if (isPublic === false) return "The new scan stays private, like this one.";
  return "The new scan follows your account's default for private or public.";
}
