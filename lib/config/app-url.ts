/**
 * How APP_URL (lib/config/client-constants.ts) finds this deployment's origin.
 *
 *   server:  APP_URL ?? NEXT_PUBLIC_APP_URL, as the running process has them
 *   browser: data-app-url on <html>, which app/layout.tsx writes from the
 *            server's value, so both sides render the same string
 *
 * then the value compiled in at `next build`, then CONFIG_APP_URL.
 *
 * Next.js replaces every `process.env.NEXT_PUBLIC_*` it can see with its
 * build-time value, and the published image is built with the URL empty. A name
 * held in an array is something the build cannot rewrite.
 *
 * Never from a request: a Host header that reached this would put an
 * attacker's origin in canonical tags, emails and reports.
 *
 * Runs in the browser, in Node and in middleware's Edge bundle, so no imports.
 */

// APP_URL first: it is the server-side name, so an operator who sets it means
// it to win over a NEXT_PUBLIC_APP_URL left over from the build.
export const RUNTIME_ENV_NAMES = ["APP_URL", "NEXT_PUBLIC_APP_URL"];

/** An http(s) URL as the URL parser spells it, with no query, credentials or trailing slash. */
function normalize(raw: string | null | undefined): string | undefined {
  try {
    const { protocol, origin, pathname } = new URL(raw ?? "");
    if (protocol !== "https:" && protocol !== "http:") return undefined;
    return `${origin}${pathname}`.replace(/\/+$/, "");
  } catch {
    return undefined;
  }
}

export function publicAppUrl(
  built: string | undefined,
  shipped: string,
): string {
  const running =
    typeof document === "undefined"
      ? RUNTIME_ENV_NAMES.map((name) => process.env[name])
      : [document.documentElement.getAttribute("data-app-url")];
  for (const raw of [...running, built]) {
    const url = normalize(raw);
    if (url) return url;
  }
  return shipped;
}
