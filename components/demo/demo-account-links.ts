import { ROUTES } from "@/lib/config/client-constants";

/** safeRedirect refuses a redirect longer than this (lib/auth/safe-redirect.ts). */
const REDIRECT_LIMIT = 512;

export interface DemoAccountLinks {
  host: string;
  /** Where a signed-in visitor goes to scan the demo's target. */
  dashboard: string;
  /** Sign-up that comes back to `dashboard` once the account exists. */
  signup: string;
}

/**
 * The two links the demo's result offers for the site it just scanned.
 *
 * The demo result belongs to an anonymous visitor and is not stored, so what
 * travels through sign-up is the target, not the report: the dashboard opens
 * with the address filled in and the person presses Scan. watch=1 asks the
 * first result there to offer a watch on the site. The redirect rides in
 * ?redirect=, which /signup (and the verify and OAuth steps after it) pass
 * through safeRedirect, so it has to stay a plain path on this origin under
 * that function's length limit; a long address falls back to its origin
 * rather than losing the redirect altogether.
 *
 * Null when there is no http or https target to carry.
 */
export function demoAccountLinks(
  scanned: string | null | undefined,
): DemoAccountLinks | null {
  if (!scanned) return null;
  let parsed: URL;
  try {
    parsed = new URL(scanned);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;

  const to = (target: string) =>
    `${ROUTES.DASHBOARD}?url=${encodeURIComponent(target)}&watch=1`;
  let dashboard = to(parsed.href);
  if (dashboard.length > REDIRECT_LIMIT) dashboard = to(parsed.origin);

  return {
    host: parsed.hostname,
    dashboard,
    signup: `${ROUTES.SIGNUP}?redirect=${encodeURIComponent(dashboard)}`,
  };
}
