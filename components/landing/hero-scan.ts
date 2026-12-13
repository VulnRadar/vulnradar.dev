import { scanParamIsTarget } from "@/app/dashboard/scan-param";
import { safeRedirect } from "@/lib/auth/safe-redirect";
import { ROUTES } from "@/lib/config/client-constants";

/** What a person can type into the hero field: longer than any real host. */
export const HERO_URL_MAX_LENGTH = 200;

interface HeroScanContext {
  signedIn: boolean;
  demoMode: boolean;
}

/**
 * Where the hero's scan field sends the visitor.
 *
 * Nothing here starts a scan: the hero is a marketing page and a scan spends
 * quota, so the field only carries the target to the place that can run it.
 *
 *   signed in    the dashboard, with the form prefilled (?scan=)
 *   demo on      the demo, which scans the target at once (?url=)
 *   otherwise    signup, with the dashboard prefill as the redirect so the URL
 *                survives the account being created
 *
 * A value that does not look like a host (the dashboard reads a bare word as a
 * saved scan's id) is dropped rather than sent, and the visitor lands on the
 * plain page.
 */
export function heroScanHref(raw: string, ctx: HeroScanContext): string {
  const target = raw.trim().slice(0, HERO_URL_MAX_LENGTH);
  const looksLikeHost = target !== "" && scanParamIsTarget(target);
  const dashboardPrefill = `${ROUTES.DASHBOARD}?scan=${encodeURIComponent(target)}`;

  if (ctx.signedIn) return looksLikeHost ? dashboardPrefill : ROUTES.DASHBOARD;
  if (ctx.demoMode) {
    return target
      ? `${ROUTES.DEMO}?url=${encodeURIComponent(target)}`
      : ROUTES.DEMO;
  }
  // The same check the signup page runs on ?redirect=, so a target it would
  // refuse (percent-encoding can triple a pasted string past 512 characters)
  // is dropped here instead of arriving as a redirect that silently does
  // nothing.
  const carried =
    looksLikeHost && safeRedirect(dashboardPrefill, "") === dashboardPrefill;
  return carried
    ? `${ROUTES.SIGNUP}?redirect=${encodeURIComponent(dashboardPrefill)}`
    : ROUTES.SIGNUP;
}
