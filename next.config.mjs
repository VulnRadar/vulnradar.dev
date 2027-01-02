import createNextIntlPlugin from "next-intl/plugin";
import { HTML_LIMITED_BOT_UA_RE } from "next/dist/shared/lib/router/utils/html-bots.js";
import { DOCS_REDIRECTS } from "./lib/docs/redirects.mjs";

// Points next-intl at lib/i18n/request.ts rather than its default ./i18n
// path, so the whole translation layer lives in one directory with the rest
// of lib/.
const withNextIntl = createNextIntlPlugin("./lib/i18n/request.ts");

const PUBLIC_ASSET_CACHE_CONTROL = {
  key: "Cache-Control",
  value: "public, max-age=86400, stale-while-revalidate=604800",
};

/** @type {import('next').NextConfig} */
const nextConfig = {
  // No `output: "standalone"` so `next start` works for non-Docker
  // deployments (Vercel, bare Node, local prod-like). For Docker
  // deployments, the Dockerfile copies .next + node_modules instead of
  // relying on a standalone bundle: the image is larger but `npm start`
  // works the same everywhere.

  // Development-only routes. A file named `page.dev.tsx` is a page outside
  // production and nothing at all inside it, so app/dev/modals (the modal
  // workbench, which renders every dialog in the product on demand including
  // the admin ones) is absent from the production route list rather than
  // present and 404ing. Its component chunk is never emitted either.
  //
  // The workbench's own `process.env.NODE_ENV === "production"` guard stays as
  // the second layer: this list is the kind of thing a future edit reorders
  // without noticing. tests/app/dev-modals-gate.test.ts asserts both, plus that
  // "/dev" is not in PUBLIC_PATHS and is in DISALLOWED_PATHS.
  pageExtensions: [
    "tsx",
    "ts",
    "jsx",
    "js",
    ...(process.env.NODE_ENV === "production" ? [] : ["dev.tsx"]),
  ],
  typescript: {
    // removed `ignoreBuildErrors: true`. Typecheck errors
    // must block the build. CI runs `tsc --noEmit` separately as a hard
    // gate; allowing the build to swallow type errors would silently ship
    // broken code. `next build` runs the project's own tsc
    // (`experimental.useTypeScriptCli`, on by default in Next 16.4.6) over
    // this project: the app without its tests, which are half the program and
    // took the check past the heap Node has on a small server. CI's Typecheck
    // job runs tsconfig.json, tests included.
    tsconfigPath: "tsconfig.build.json",
  },
  // ssh2 (the SFTP backup target) require()s an optional native .node
  // binding, which Turbopack cannot place in a server chunk and fails the
  // build on. Left external, Node loads it from node_modules at run time,
  // which the Dockerfile and `next start` both ship.
  serverExternalPackages: ["ssh2"],
  // The updater builds a new version in a folder inside the install, which has
  // a lockfile of its own: without this Next takes the install for the project.
  turbopack: { root: import.meta.dirname },
  experimental: {
    // Next 16.4 stops `next dev` and `next build` once, with exit code 1,
    // when it detects a coding agent and the installed Next has a published
    // advisory. Builds here run under unattended agents, where that turns a
    // passing gate into a failure addressed to someone who is not there.
    // Next advisories rated high or critical fail CI through
    // `npm audit --audit-level=high`, and every advisory, whatever its
    // rating, arrives as a Dependabot pull request.
    agentUpgrade: false,
    // security: keep what Next renders at run time in memory, not on disk.
    // app/checks/[id], app/checks/category/[category] and
    // app/alternatives/[competitor] set `dynamicParams = true`, so a slug
    // outside generateStaticParams is rendered on request, and with Next's
    // default (true) every response its incremental cache stores for such a
    // slug is written under .next/server and kept across restarts. On another
    // Next site a pen test filled the disk exactly that way: made-up slugs,
    // 404s included, about 126 KB a request, no sign-in needed. A Pterodactyl
    // server that goes over its disk limit is stopped. With this off, runtime
    // entries live only in Next's in-memory cache (cacheMaxMemorySize, 50 MB
    // by default, least recently used dropped first); the pages the build
    // prerendered are still read from disk.
    // This does not bound memory on its own: Next also keeps a per-path
    // cache-control record, outside that 50 MB cache, for every page it
    // caches. What keeps made-up slugs out of both is those routes answering an
    // unknown slug with a 404 before anything is cached.
    // tests/repo/isr-flush-to-disk.test.ts keeps it set.
    isrFlushToDisk: false,
  },
  images: {
    unoptimized: true,
  },
  // infra: explicitly disable browser source maps in prod. Default is
  // already false for App Router, but making it explicit prevents
  // accidental re-enablement via future config additions.
  productionBrowserSourceMaps: false,
  poweredByHeader: false,
  // Crawlers that get the <title>, canonical, hreflang and icon links in the
  // <head>. Next streams page metadata into the <body> for any user agent
  // not on this list, and its default list leaves out Googlebot itself
  // (on the reasoning that it runs JavaScript, after which React moves the
  // tags into the head). Google's documentation says it honours a canonical
  // only in the <head>, and reads the favicon from the home page's <head>,
  // so the raw HTML has to have them there. The AI crawlers mostly do not run
  // JavaScript at all. The cost is that these user agents wait for metadata
  // before the first byte, which on this app is a few milliseconds.
  //
  // Setting this replaces Next's default list, so the default is extended
  // rather than restated: a Next upgrade that moves it fails the build.
  htmlLimitedBots: new RegExp(
    `${HTML_LIMITED_BOT_UA_RE.source}|Googlebot|Google Favicon|Storebot|bingbot|GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-User|Claude-SearchBot|PerplexityBot|Perplexity-User|CCBot|Amazonbot|DuckAssistBot|Bytespider|Meta-ExternalAgent`,
    "i",
  ),
  // Retired docs pages answer 308, which keeps the method and is cached as
  // permanent. The rows are in lib/docs/redirects.mjs (redirects.ts is the
  // typed way to read them), so a test can check every destination is a page.
  async redirects() {
    return [
      ...DOCS_REDIRECTS.map(({ source, destination, permanent }) => ({
        source,
        destination,
        permanent,
      })),
      // The IntelliRadar comparison was removed (lib/seo/alternatives.ts),
      // and Search Console still reported its page as a 404.
      {
        source: "/alternatives/intelliradar",
        destination: "/alternatives",
        permanent: true,
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/.well-known/security.txt",
        destination: "/api/security-txt",
      },
      {
        source: "/security.txt",
        destination: "/api/security-txt",
      },
    ];
  },
  async headers() {
    // Set DISABLE_CSP=1 in .env.local to ship the app without any
    // security headers. Useful when debugging a third-party embed
    // (BrowserBase, Turnstile, etc.) and you want to confirm whether
    // CSP/CORP/COOP is the blocker. Self-hosters: leave it unset.
    if (
      process.env.DISABLE_CSP === "1" &&
      process.env.NODE_ENV === "production"
    ) {
      throw new Error(
        "DISABLE_CSP=1 is not allowed in production. Remove it from your environment before deploying.",
      );
    }
    if (process.env.DISABLE_CSP === "1") {
      // Next.js requires at least one header in the array, so we ship
      // a harmless debug marker that confirms the flag is active.
      return [
        {
          source: "/(.*)",
          headers: [{ key: "X-Debug-Csp-Disabled", value: "1" }],
        },
      ];
    }
    return [
      {
        source: "/(.*)",
        headers: [
          // NOTE: Content-Security-Policy and Permissions-Policy are NOT set
          // here. middleware.ts is the single source of truth for the
          // per-request nonce CSP (and the fuller Permissions-Policy).
          // Declaring them here too shipped a SECOND, drifted copy: this
          // headers() block applies to every response, Next.js does not
          // de-duplicate (see the Cross-Origin-Embedder-Policy note below,
          // where a doubled header was confirmed in a real prod scan), and
          // the old static CSP still carried 'unsafe-inline'/'unsafe-eval'
          // and had drifted out of sync with the real allowlist (missing
          // js.stripe.com, the OAuth avatar hosts, the IPv4-echo origin), so
          // where both applied their intersection could silently break Stripe
          // and avatars, and where only the static one survived it undid the
          // nonce hardening. This block now carries only the headers that must
          // also cover the static assets middleware's matcher skips
          // (_next/static, images), each identical to middleware's value.
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          // Permissions-Policy is set per-request in middleware.ts (the fuller
          // policy, which also disables interest-cohort/browsing-topics), so it
          // is not duplicated here. X-XSS-Protection is gone entirely: the
          // browser XSS auditor it controlled was removed from Chrome/Edge and
          // never existed in Firefox, so it is a dead header our own scanner
          // flags as deprecated -- CSP is the real XSS mitigation.
          {
            key: "Cross-Origin-Opener-Policy",
            value: "same-origin",
          },
          {
            key: "X-DNS-Prefetch-Control",
            value: "off",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          // Cross-Origin-Embedder-Policy intentionally NOT set here.
          // middleware.ts's applySecurityHeaders already sets it
          // ("unsafe-none" -- see that file's own comment: credentialless
          // was already tried and reverted after it broke the BrowserBase
          // live-view iframe in real Firefox testing) on every request via
          // response.headers.set(). A prior version of this file also
          // declared it here on the assumption that middleware's value
          // "always wins" over this config-level one -- a real production
          // scan proved that wrong: Next.js applies both, and the client
          // received the header TWICE ("unsafe-none, unsafe-none"), not
          // once. Removing the duplicate declaration here, not middleware's
          // (middleware re-evaluates on every request in production; this
          // config only applies at build time -- see the DISABLE_CSP guard
          // above for the same reasoning).
          // Expect-CT is not sent at all any more, here or in middleware.
          // Chrome removed support in 107 and CT is enforced unconditionally
          // at certificate validation, which is exactly what our own
          // `expect-ct-missing` check tells users. See middleware.ts.
          {
            // Added: requests per-origin process isolation
            key: "Origin-Agent-Cluster",
            value: "?1",
          },
          // No Document-Policy: force-load-at-top stopped Chromium scrolling
          // to the URL fragment, so every #anchor deep link opened at the top
          // of the page. See middleware.ts.
        ],
      },
      // Brand images in public/. Next serves public/ files with
      // `Cache-Control: public, max-age=0`, so every page view revalidated the
      // favicon and the touch icon, and the extension's store screenshots
      // (the /extension page) were refetched on each visit. They are not
      // fingerprinted (crawlers and the web manifest need stable URLs), so the
      // lifetime is a day, with a week of stale-while-revalidate: a changed
      // logo shows up within a day for anyone who comes back, and nobody waits
      // on a revalidation to see it. middleware.ts does not match image
      // suffixes (its matcher skips them), so nothing there overrides this.
      // tests/next-config-headers.test.ts keeps the sources matching.
      {
        source:
          "/:file(favicon\\.svg|favicon\\.png|favicon\\.ico|apple-touch-icon\\.png|icon[^/]*\\.png|icon[^/]*\\.svg)",
        headers: [PUBLIC_ASSET_CACHE_CONTROL],
      },
      {
        source: "/extension/:file([^/]+\\.png)",
        headers: [PUBLIC_ASSET_CACHE_CONTROL],
      },
      // Social cards are for link previews, not search results: Google was
      // crawling one per check page and listing each as not indexed.
      {
        source: "/:path*/:image(opengraph-image|twitter-image)",
        headers: [{ key: "X-Robots-Tag", value: "noindex" }],
      },
    ];
  },
};

export default withNextIntl(nextConfig);
