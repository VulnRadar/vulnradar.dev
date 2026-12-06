import type { Fingerprint, Rule } from "../types";
import { escapeRegExp } from "@/lib/utils/escape";

/**
 * Front-end frameworks, the libraries and third-party services a page loads,
 * and the CDN or hosting platform it is served from. This is the data the
 * `BODY_TECH_MARKERS`, `HOSTING_HEADER_MARKERS` and `CDN_TOKENS` tables in
 * software-inventory.ts held, with the same canonical names and categories
 * (the names are TechIcon keys, so renaming one blanks its icon). Gatsby's
 * markers sit with its generator tag in cms-commerce.ts.
 *
 * No rule here is taken from webappanalyzer: they were written from the
 * markers the old tables already used and from hand-built pages saved under
 * tests/fixtures/inventory/, all of them `synthetic`. Where one is taken from
 * upstream later it carries `source`, and THIRD_PARTY_NOTICES.md is built
 * from those fields.
 *
 * "Loaded from a vendor's host" is the signal most of these rest on, and it
 * was a bug once: the body is the scanned site's own markup, so a search for
 * the vendor's name as text also matched `evil-cdn.tailwindcss.com`, a URL
 * with the vendor as user info, and the name inside another URL's query
 * string. `loadedFrom` therefore compares the whole host, in two forms:
 *
 * - an `asset` rule reads the URL the tag scanner already parsed, so the host
 *   is anchored at the start and ends at a port, a path, a query or the end;
 * - an `html` rule reads inline loader snippets (`s.src='https://...'`), where
 *   the URL is a string literal, so it must open right after a quote. A URL
 *   after `=`, `?` or a space is another URL's query string or prose.
 *
 * Hostnames are built into the patterns here rather than typed as literals so
 * the escaping is in one place.
 *
 * Next.js implies React and Nuxt implies Vue.js, as before: the wrapper runs
 * on the base library, and the implication is recomputed from the wrapper's
 * confidence, so a weak wrapper signal gives a weak base row.
 */

const FIXTURE = "fixture" as const;

const asset = (match: RegExp, weight: number): Rule => ({
  in: "asset",
  match,
  weight,
  provenance: FIXTURE,
});

const markup = (match: RegExp, weight: number): Rule => ({
  in: "html",
  match,
  weight,
  provenance: FIXTURE,
});

const attribute = (
  name: string | RegExp,
  weight: number,
  match?: RegExp,
): Rule => ({
  in: "attr",
  name,
  ...(match ? { match } : {}),
  weight,
  provenance: FIXTURE,
});

const header = (name: string, weight: number, match?: RegExp): Rule => ({
  in: "header",
  name,
  ...(match ? { match } : {}),
  weight,
  provenance: FIXTURE,
});

interface Host {
  host: string;
  /** Any subdomain counts too (www.google-analytics.com, ssl.google-analytics.com). */
  subdomains?: boolean;
  /** Regular expression source for what follows the host's first slash; write each slash plain. */
  path?: string;
}

const HOST_ASSET_WEIGHT = 92;
const HOST_SNIPPET_WEIGHT = 90;

function hostSource({ host, subdomains }: Host): string {
  return (
    (subdomains ? "(?:[a-z0-9-]+\\.)*" : "") +
    escapeRegExp(host) +
    "(?::\\d{1,5})?"
  );
}

/** Rules for "the page loads a script or file from this host". */
function loadedFrom(...hosts: Host[]): Rule[] {
  return hosts.flatMap((spec) => {
    const at = hostSource(spec);
    const path = spec.path;
    // A JSON string escapes every slash, so the snippet form allows a
    // backslash before each one.
    // `path` is regular expression source already, so only its slashes change.
    const assetPath = path?.split("/").join("\\/");
    const snippetPath = path?.replace(/\//g, "\\\\?\\/");
    return [
      asset(
        new RegExp(
          `^https?:\\/\\/${at}${assetPath ? `\\/${assetPath}` : "(?=[/?#]|$)"}`,
          "i",
        ),
        HOST_ASSET_WEIGHT,
      ),
      markup(
        new RegExp(
          `["'\`](?:https?:)?(?:\\\\?\\/){2}${at}${
            snippetPath ? `\\\\?\\/${snippetPath}` : "(?=[\\\\/?#\"'`]|$)"
          }`,
          "i",
        ),
        HOST_SNIPPET_WEIGHT,
      ),
    ];
  });
}

export const frontendServiceFingerprints: readonly Fingerprint[] = [
  // ── Frameworks ───────────────────────────────────────────────────────────
  {
    name: "Next.js",
    category: "framework",
    implies: [{ name: "React", category: "framework" }],
    rules: [
      {
        // The one Next.js signal outside the page, and the only one with a
        // version. One entry per product: the engine keeps the first of two.
        in: "header",
        name: "x-powered-by",
        match: /(?<![\w.-])Next\.?js(?:[\s/]+(\d+(?:\.\d+)*))?(?![\w-])/i,
        version: { group: 1 },
        weight: 99,
        provenance: FIXTURE,
      },
      attribute("id", 95, /^__NEXT_DATA__$/),
      asset(/\/_next\/static\//i, 92),
      // The old marker matched either text anywhere in the body, inline too.
      markup(/__NEXT_DATA__|\/_next\/static\//i, 80),
    ],
  },
  {
    name: "Nuxt",
    category: "framework",
    implies: [{ name: "Vue.js", category: "framework" }],
    rules: [
      attribute("id", 90, /^__nuxt$/),
      asset(/\/_nuxt\//i, 92),
      markup(/window\.__NUXT__|\/_nuxt\//i, 80),
    ],
  },
  {
    name: "Angular",
    category: "framework",
    rules: [
      // The only marker that carries a version. A prerelease build prints
      // `17.0.0-rc.1`, which the version reader marks as a prerelease.
      {
        in: "attr",
        name: "ng-version",
        match: /^(\d+(?:\.\d+){0,3}(?:-[\w.]+)?)$/,
        version: { group: 1 },
        weight: 99,
        provenance: FIXTURE,
      },
      attribute(/^_ng(?:host|content)-/, 90),
      // Scoped-style selectors in an inline <style> and an attribute that
      // the page prints as text are what the old marker also matched.
      markup(/\sng-version=|_nghost-|_ngcontent-/i, 80),
    ],
  },
  {
    name: "Vue.js",
    category: "framework",
    rules: [
      attribute(/^data-v-(?:app|[0-9a-f]{6,10})$/, 90),
      markup(/__VUE__|data-v-app|data-v-[0-9a-f]{6,10}=/i, 80),
    ],
  },
  {
    name: "SvelteKit",
    category: "framework",
    rules: [
      asset(/\/_app\/immutable\//i, 92),
      markup(/__sveltekit|\/_app\/immutable\//i, 80),
    ],
  },
  {
    name: "Astro",
    category: "framework",
    rules: [asset(/\/_astro\//i, 90), markup(/astro-island|\/_astro\//i, 80)],
  },
  {
    name: "Remix",
    category: "framework",
    rules: [markup(/__remixContext|__remixManifest/i, 90)],
  },
  {
    name: "React",
    category: "framework",
    rules: [
      asset(/react-dom(?:\.(?:production|development|min))*\.js/i, 92),
      attribute("data-reactroot", 90),
      markup(
        /data-reactroot|react-dom(?:\.(?:production|development|min))*\.js|_reactListening/i,
        80,
      ),
    ],
  },
  {
    name: "Preact",
    category: "framework",
    rules: [
      asset(/preact(?:\.min)?\.js/i, 90),
      markup(/preact(?:\.min)?\.js|__PREACT/i, 70),
    ],
  },
  {
    name: "SolidJS",
    category: "framework",
    // `solid-js` alone is also a word in prose, so it only reaches "likely".
    rules: [markup(/_\$HY\b/, 90), markup(/solid-js/i, 65)],
  },
  {
    name: "Qwik",
    category: "framework",
    rules: [
      attribute("q:container", 95),
      markup(/q:container=|\/build\/q-/i, 80),
    ],
  },
  {
    name: "Ember.js",
    category: "framework",
    rules: [markup(/\bember-application\b|id=["']ember\d/i, 80)],
  },
  {
    name: "Alpine.js",
    category: "framework",
    rules: [attribute("x-data", 92), markup(/\sx-data=|alpinejs(?:@|\/)/i, 80)],
  },
  {
    name: "htmx",
    category: "framework",
    rules: [
      attribute(/^hx-(?:get|post|target|swap)$/, 92),
      markup(/\shx-(?:get|post|target|swap)=|htmx(?:\.org|\.min)/i, 80),
    ],
  },
  {
    name: "Backbone.js",
    category: "framework",
    rules: [
      asset(/backbone(?:\.min)?\.js/i, 90),
      markup(/backbone(?:\.min)?\.js/i, 70),
    ],
  },

  // ── Libraries and services the page loads ────────────────────────────────
  {
    name: "Tailwind CSS",
    category: "library",
    rules: loadedFrom({ host: "cdn.tailwindcss.com" }),
  },
  {
    name: "Bootstrap",
    category: "library",
    rules: [
      asset(/\/bootstrap(?:\.bundle)?(?:\.min)?\.(?:js|css)/i, 92),
      markup(/\/bootstrap(?:\.bundle)?(?:\.min)?\.(?:js|css)/i, 70),
      ...loadedFrom({ host: "cdn.jsdelivr.net", path: "npm/bootstrap" }),
    ],
  },
  {
    name: "jQuery",
    category: "library",
    rules: [
      asset(/\/jquery(?:-\d[\d.]*)?(?:\.slim)?(?:\.min)?\.js/i, 92),
      markup(/\/jquery(?:-\d[\d.]*)?(?:\.slim)?(?:\.min)?\.js/i, 70),
    ],
  },
  {
    name: "Stripe.js",
    category: "library",
    rules: loadedFrom({ host: "js.stripe.com", path: "v\\d" }),
  },
  {
    name: "Google Analytics",
    category: "library",
    rules: loadedFrom(
      {
        host: "google-analytics.com",
        subdomains: true,
        path: "(?:analytics|ga)\\.js",
      },
      { host: "googletagmanager.com", subdomains: true, path: "gtag/js" },
    ),
  },
  {
    name: "Google Tag Manager",
    category: "library",
    rules: loadedFrom({
      host: "googletagmanager.com",
      subdomains: true,
      path: "gtm\\.js",
    }),
  },
  // Cloudflare injects the Web Analytics beacon into the HTML at the edge when
  // the zone has it enabled, so it is in the markup a scan already has. It is
  // a different row from the "Cloudflare" CDN one read off the Server header.
  {
    name: "Cloudflare Web Analytics",
    category: "library",
    rules: [
      attribute("data-cf-beacon", 95),
      ...loadedFrom({ host: "static.cloudflareinsights.com" }),
    ],
  },
  {
    name: "Cloudflare Turnstile",
    category: "library",
    rules: loadedFrom({
      host: "challenges.cloudflare.com",
      path: "turnstile",
    }),
  },
  {
    name: "Plausible",
    category: "library",
    rules: loadedFrom({ host: "plausible.io", path: "js/" }),
  },
  {
    name: "Fathom Analytics",
    category: "library",
    rules: loadedFrom({ host: "cdn.usefathom.com" }),
  },
  {
    name: "PostHog",
    category: "library",
    rules: [
      markup(/\bposthog\.init\(/i, 90),
      ...loadedFrom({ host: "app.posthog.com" }),
    ],
  },
  {
    name: "Segment",
    category: "library",
    rules: loadedFrom({ host: "cdn.segment.com", path: "analytics" }),
  },
  {
    name: "Hotjar",
    category: "library",
    rules: loadedFrom({ host: "static.hotjar.com" }),
  },
  {
    name: "Mixpanel",
    category: "library",
    rules: loadedFrom({ host: "cdn.mxpnl.com" }),
  },
  {
    name: "Sentry",
    category: "library",
    rules: [
      markup(/@sentry\/(?:browser|nextjs|react)/i, 85),
      ...loadedFrom({ host: "browser.sentry-cdn.com" }),
    ],
  },
  {
    name: "Vercel Analytics",
    category: "library",
    rules: [
      asset(/\/_vercel\/insights/i, 92),
      markup(/\/_vercel\/insights/i, 85),
      ...loadedFrom({ host: "va.vercel-scripts.com" }),
    ],
  },
  {
    name: "Intercom",
    category: "library",
    rules: loadedFrom(
      { host: "widget.intercom.io" },
      { host: "js.intercomcdn.com" },
    ),
  },
  // Anti-bot widgets, alongside Cloudflare Turnstile above.
  {
    name: "Google reCAPTCHA",
    category: "library",
    rules: [
      asset(/\/recaptcha\/api\.js/i, 92),
      markup(/\/recaptcha\/api\.js/i, 85),
      ...loadedFrom({
        host: "gstatic.com",
        subdomains: true,
        path: "recaptcha",
      }),
    ],
  },
  {
    name: "hCaptcha",
    category: "library",
    rules: loadedFrom({
      host: "hcaptcha.com",
      subdomains: true,
      path: "1/api\\.js",
    }),
  },

  // ── CDN and proxy, read off the Server and Via headers ───────────────────
  {
    name: "Cloudflare",
    category: "cdn",
    rules: [
      header("server", 99, /cloudflare/i),
      header("via", 90, /cloudflare/i),
      // Set on every response Cloudflare proxies, whatever Server says.
      header("cf-ray", 97),
    ],
  },
  {
    name: "Amazon CloudFront",
    category: "cdn",
    rules: [
      header("server", 99, /cloudfront/i),
      header("via", 97, /cloudfront/i),
    ],
  },
  {
    name: "Varnish",
    category: "cdn",
    rules: [header("server", 99, /varnish/i), header("via", 95, /varnish/i)],
  },
  {
    name: "Fastly",
    category: "cdn",
    rules: [header("server", 99, /fastly/i), header("via", 95, /fastly/i)],
  },
  {
    name: "Akamai",
    category: "cdn",
    rules: [
      header("server", 99, /akamaighost/i),
      header("via", 95, /akamaighost/i),
    ],
  },
  {
    name: "Sucuri",
    category: "cdn",
    rules: [header("server", 99, /sucuri/i), header("via", 95, /sucuri/i)],
  },

  // ── Hosting platforms, read off a response header ────────────────────────
  // Surfaced as "cdn", the inventory's closest category for "where this site
  // is served from". The id-style headers carry an opaque value, so their
  // presence is the signal.
  {
    name: "Vercel",
    category: "cdn",
    rules: [header("x-vercel-id", 99)],
  },
  {
    name: "Netlify",
    category: "cdn",
    rules: [header("x-nf-request-id", 99)],
  },
  {
    name: "Fly.io",
    category: "cdn",
    rules: [header("fly-request-id", 99)],
  },
  {
    name: "Render",
    category: "cdn",
    rules: [header("x-render-origin-server", 99)],
  },
  {
    name: "GitHub Pages",
    category: "cdn",
    // The whole value: GitHub Pages sends exactly "GitHub.com", and a value
    // that only contains it is some other server mentioning GitHub.
    rules: [header("server", 97, /^github\.com$/i)],
  },
  {
    name: "Heroku",
    category: "cdn",
    rules: [header("via", 95, /vegur/i)],
  },
  {
    name: "bunny.net",
    category: "cdn",
    rules: [header("server", 97, /bunnycdn/i)],
  },
];
