import { SCANNING } from "@/lib/config/client-constants";

/**
 * The target ?url= may put in the scan box, or null.
 *
 * The demo's sign-up link lands on /dashboard?url=<scanned site>&watch=1, and
 * anyone can write that query by hand, so the value is judged before it is
 * shown: an explicit http or https URL, no longer than the scanner accepts, no
 * whitespace or control characters. Anything else (javascript:, data:, a bare
 * word, a megabyte of padding) is ignored and the box stays empty. It only
 * ever fills the box: starting the scan spends the daily allowance, so that is
 * still the person's click.
 */
export function parsePrefillUrl(raw: string | null | undefined): string | null {
  if (!raw || raw.length > SCANNING.MAX_URL_LENGTH) return null;
  for (const ch of raw) {
    const code = ch.charCodeAt(0);
    if (code <= 0x20 || (code >= 0x7f && code <= 0xa0)) return null;
  }
  try {
    const { protocol } = new URL(raw);
    return protocol === "http:" || protocol === "https:" ? raw : null;
  } catch {
    return null;
  }
}
