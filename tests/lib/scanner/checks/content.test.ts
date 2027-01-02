/**
 * Per-detector tests for the content category.
 *
 * "sensitive-meta-tags", "service-worker-scope", "bearer-token-exposed",
 * "form-method-get-sensitive", "open-form-action",
 * and "env-file-reference" have curated fixtures
 * (each added alongside a real bug fix -- see lib/scanner/checks/content.ts).
 * The rest of this category's detectors still get smoke coverage only,
 * same as before this file existed.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// checkSourceMapSourcesExposed makes a real follow-up fetch via safeFetch,
// which resolves the target hostname through dns/promises' lookup before
// ever calling fetch(). Mocked here to a public IP so tests exercise the
// real fetch/parse logic instead of failing on DNS resolution in the test
// sandbox -- same mock async-checks.test.ts uses for the same reason.
vi.mock("dns/promises", () => ({
  lookup: vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]),
}));

import {
  detectors,
  checkSourceMapSourcesExposed,
} from "@/lib/scanner/checks/content";
import { SCANNER_UA, SCANNER_UA_PRODUCT } from "@/lib/scanner/user-agent";
import { userAgentOf } from "../_user-agent-of";
import { runDetectorTests, type DetectorFixtures } from "./_test-harness";

// Assembled at runtime so the source never holds a token-shaped literal,
// which GitHub push protection rejects even when it is a made-up fixture.
const DOCKER_PAT = ["dckr", "pat", "AbCdEfGhIjKlMnOpQrStUvWxYz0"].join("_");
const DOCKER_OAT = ["dckr", "oat", "AbCdEfGhIjKlMnOpQrStUvWxYz012345"].join(
  "_",
);

const fixtures: DetectorFixtures = {
  "sensitive-files": [
    {
      description: "a same-origin link to a database dump",
      url: "https://example.com/",
      body: '<a href="/backups/site.sql">db</a>',
      expect: "fire",
    },
    {
      description: "regression: a GitHub clone URL is not this site's file",
      url: "https://example.com/",
      body: '<a href="https://github.com/example/app.git">Clone</a>',
      expect: "skip",
    },
    {
      description: "regression: a release archive is a download",
      url: "https://example.com/",
      body: '<a href="/downloads/app-1.2.0.zip">Download</a>',
      expect: "skip",
    },
  ],
  // The version comparison is versionBelow (lib/scanner/library-fingerprints.ts),
  // which replaced an inline compare of three numbers here.
  "outdated-js-libs": [
    {
      description: "Lodash below the patched 4.17.21",
      body: '<script src="/js/lodash-4.17.5.min.js"></script>',
      expect: "fire",
      evidenceIncludes: "Lodash < 4.17.21 (found 4.17.5)",
    },
    {
      description:
        "Lodash 4.9.0 is below 4.17.21 by number, though it sorts above it as text",
      body: '<script src="/js/lodash-4.9.0.js"></script>',
      expect: "fire",
      evidenceIncludes: "found 4.9.0",
    },
    {
      description: "Lodash at the patched version",
      body: '<script src="/js/lodash-4.17.21.min.js"></script>',
      expect: "skip",
    },
    {
      description: "Lodash newer than the patched version",
      body: '<script src="/js/lodash-4.18.1.min.js"></script>',
      expect: "skip",
    },
    {
      description: "Bootstrap below 5.3.0",
      body: '<script src="/js/bootstrap-4.6.2.min.js"></script>',
      expect: "fire",
      evidenceIncludes: "Bootstrap < 5.3.0 (found 4.6.2)",
    },
    {
      description: "Bootstrap one minor below 5.3.0",
      body: '<script src="/js/bootstrap-5.2.3.min.js"></script>',
      expect: "fire",
      evidenceIncludes: "found 5.2.3",
    },
    {
      description: "Bootstrap at 5.3.0 and above",
      body: '<script src="/js/bootstrap-5.3.0.min.js"></script><script src="/js/bootstrap-5.3.3.min.js"></script>',
      expect: "skip",
    },
    {
      description: "Moment.js is reported whatever its version",
      body: '<script src="/js/moment.min.js"></script>',
      expect: "fire",
      evidenceIncludes: "Moment.js (deprecated)",
    },
    {
      description: "regression: a library named in prose is not a script",
      body: "<p>We moved off lodash-3.10.1 last year.</p>",
      expect: "skip",
    },
  ],
  "base-tag-insecure": [
    {
      description: "an http: base on an HTTPS page",
      url: "https://example.com/",
      body: '<html><head><base href="http://cdn.example.com/"></head></html>',
      expect: "fire",
    },
    {
      description:
        "regression: the same tag on a page already served over HTTP",
      url: "http://example.com/",
      body: '<html><head><base href="http://cdn.example.com/"></head></html>',
      expect: "skip",
    },
  ],
  "readonly-sensitive-field": [
    {
      description: "a readonly card number rendered with its value",
      body: '<input name="card_number" value="4111 1111 1111 1111" readonly>',
      expect: "fire",
    },
    {
      description: "regression: a readonly tax rate on a checkout",
      body: '<input name="tax_rate" value="8.25" readonly>',
      expect: "skip",
    },
    {
      description: "regression: a code editor's syntax field",
      body: '<input id="syntax-mode" value="javascript" readonly>',
      expect: "skip",
    },
    {
      description: "an empty readonly field shows no data",
      body: '<input name="ssn" value="" readonly>',
      expect: "skip",
    },
  ],
  "hidden-password-field": [
    {
      description: "the hidden attribute fires",
      body: '<input type="password" name="pw" hidden>',
      expect: "fire",
    },
    {
      description: "a hiding utility class fires",
      body: '<input type="password" name="pw" class="hidden">',
      expect: "fire",
    },
    {
      description:
        "regression: Tailwind outline-hidden hides an outline, not the field",
      body: '<input type="password" name="password" class="rounded-md focus-visible:outline-hidden overflow-hidden">',
      expect: "skip",
    },
  ],
  "opengraph-injection": [
    {
      description: "a script scheme in og:image fires",
      body: '<meta property="og:image" content="javascript:alert(1)">',
      expect: "fire",
    },
    {
      description: "an attribute that broke out of content fires",
      body: '<meta property="og:title" content="x" onerror="alert(1)">',
      expect: "fire",
    },
    {
      description:
        "regression: a description that talks about javascript: URLs",
      body: '<meta property="og:description" content="Blocks javascript: and data: URIs and onerror= handlers.">',
      expect: "skip",
    },
  ],
  "subdomain-takeover-fingerprint": [
    {
      description: "an unclaimed Heroku app page fires",
      body: "<html><head><title>No such app</title></head><body><p>There is no app configured at that hostname.</p></body></html>",
      expect: "fire",
    },
    {
      description: "the frame Heroku's own page loads fires",
      body: '<html><body><iframe src="//www.herokucdn.com/error-pages/no-such-app.html"></iframe></body></html>',
      expect: "fire",
    },
    {
      description: "an unclaimed Squarespace address fires",
      body: "<html><head><title>Squarespace - No Such Account</title></head><body></body></html>",
      expect: "fire",
    },
    {
      description: "a site's own answer about an account or an app",
      body: '{"error":"No such account"}',
      expect: "skip",
    },
    {
      description: "an app store that lacks the app somebody asked for",
      body: "<html><head><title>Add-ons</title></head><body><p>No such app: calendar</p></body></html>",
      expect: "skip",
    },
    {
      description: "regression: a long page quoting the fingerprint",
      body: `<html><body><p>${"Release notes. ".repeat(200)}</p><p>Squarespace answers No Such Account for an unclaimed domain.</p></body></html>`,
      expect: "skip",
    },
  ],
  "xxe-server-xml": [
    {
      description: "regression: library names in prose",
      body: "<html><body><p>Use DocumentBuilderFactory with external entities disabled; libxml and SAXParser too.</p></body></html>",
      expect: "skip",
    },
  ],
  "jsonp-endpoint": [
    {
      description: "a callback parameter in a script URL fires",
      body: '<html><body><script src="https://api.example.com/data?callback=handle"></script></body></html>',
      expect: "fire",
    },
    {
      description:
        "regression: the parameter written in a code sample in prose",
      body: "<html><body><pre>GET /api?callback=cb</pre><p>A ?callback= parameter wraps JSON.</p></body></html>",
      expect: "skip",
    },
  ],

  "docker-hub-token-exposed": [
    {
      description: "a personal access token fires",
      body: `<script>const t = "${DOCKER_PAT}";</script>`,
      expect: "fire",
    },
    {
      // Only a detector with no definition knew this prefix, so it never ran.
      description: "regression: an organization access token fires too",
      body: `<script>const t = "${DOCKER_OAT}";</script>`,
      expect: "fire",
    },
    {
      description: "the bare prefix with no token body does not fire",
      body: `<p>Docker tokens start with dckr_pat_ or dckr_oat_.</p>`,
      expect: "skip",
    },
  ],
  "config-file-leaked": [
    {
      description: "regression: a guide linking another site's config.json",
      url: "https://kb.example.com/article/openmp",
      body: '<a href="https://open.mp/docs/server/config.json">config.json</a><a href="//cdn.example.net/config.yaml">x</a>',
      expect: "skip",
    },
    {
      description: "a relative link to this site's own config file fires",
      url: "https://example.com/",
      body: '<a href="https://open.mp/config.json">a</a><a href="/config.json">b</a>',
      expect: "fire",
      evidenceIncludes: 'links/assets: href="/config.json"',
    },
    {
      description: "an absolute link to the scanned host fires",
      url: "https://example.com/",
      body: `<script src='https://example.com/.env.production'></script>`,
      expect: "fire",
      evidenceIncludes: ".env.production",
    },
  ],
  "swagger-docs-exposed": [
    {
      description: "regression: a page whose path starts with swagger",
      url: "https://example.com/checks/swagger-docs-exposed",
      expect: "skip",
    },
    {
      description: "regression: a link to a vendor's API docs",
      url: "https://example.com/guide",
      body: '<a href="https://developer.hashicorp.com/consul/api-docs">Consul API</a>',
      expect: "skip",
    },
    {
      description: "this site's own spec linked absolutely fires",
      url: "https://example.com/docs",
      body: '<a href="https://example.com/openapi.json">Spec</a>',
      expect: "fire",
    },

    {
      description: "a link to /swagger/ui fires",
      body: `<a href="/swagger/ui">API</a>`,
      expect: "fire",
    },
    {
      // springdoc and Swashbuckle both serve the UI at /swagger-ui, which the
      // pattern only accepted as /swagger/ui.
      description: "regression: the /swagger-ui path springdoc serves fires",
      body: `<a href="/swagger-ui/index.html">API</a>`,
      expect: "fire",
    },
    {
      description: "a mention in prose does not fire",
      body: `<p>We publish a /swagger-ui for partners.</p>`,
      expect: "skip",
    },
  ],
  "postmessage-star-origin": [
    {
      description: "wildcard target origin fires",
      body: `<script>parent.postMessage(data, "*");</script>`,
      expect: "fire",
    },
    {
      description: "regression: a transfer list after the origin still fires",
      body: `<script>frame.postMessage(msg, "*", [channel.port2]);</script>`,
      expect: "fire",
    },
    {
      description: "a specific target origin does not fire",
      body: `<script>parent.postMessage(data, "https://app.example.com");</script>`,
      expect: "skip",
    },
  ],
  "git-directory-exposed": [
    {
      description: "a link to a .git path fires",
      body: `<a href="/.git/config">config</a>`,
      expect: "fire",
    },
    {
      description: "regression: hardening advice in prose is not an exposure",
      body: `<p>Make sure /.git/config is not readable from the web.</p>`,
      expect: "skip",
    },
    {
      description: "regression: an nginx deny rule in a code example",
      body: `<pre><code>location ~ /\\.git { deny all; } # blocks /.git/HEAD</code></pre>`,
      expect: "skip",
    },
  ],

  "server-info": [
    {
      description:
        "regression: a Server header with a product name and no version gives nothing away",
      headers: { server: "nginx" },
      expect: "skip",
    },
    {
      description: "Server: nginx/1.18.0 -- real version disclosure fires",
      headers: { server: "nginx/1.18.0" },
      expect: "fire",
      evidenceIncludes: "nginx",
    },
    {
      description:
        "Server: cloudflare -- names the CDN, not the origin, does not fire",
      headers: { server: "cloudflare" },
      expect: "skip",
    },
    {
      description: "Server: Vercel -- same as cloudflare, does not fire",
      headers: { server: "Vercel" },
      expect: "skip",
    },
    {
      description:
        "X-Powered-By still fires even when Server is the exempted cloudflare value",
      headers: { server: "cloudflare", "x-powered-by": "Express" },
      expect: "fire",
      evidenceIncludes: "x-powered-by",
    },
  ],
  "sensitive-meta-tags": [
    {
      description:
        "a meta tag naming an API secret still fires (the csrf pattern does not)",
      body: '<html><head><meta name="api-secret" content="abc123"></head></html>',
      expect: "fire",
      evidenceIncludes: "sensitive data",
    },
    {
      description:
        "a CSRF token in a meta tag is how Laravel, Rails and Django hand it to script",
      body: '<html><head><meta name="csrf-token" content="abc123"><meta name="csrf-param" content="authenticity_token"></head></html>',
      expect: "skip",
    },
    {
      description:
        "ordinary meta description mentioning 'secrets' as a scan category, not a leaked credential",
      body:
        '<html><head><meta name="description" content="650+ deterministic checks across headers, TLS, cookies, DNS, and secrets.">' +
        '<meta property="og:description" content="650+ deterministic checks across headers, TLS, cookies, DNS, and secrets.">' +
        "</head></html>",
      expect: "skip",
    },
  ],
  // Moved here from information-disclosure.test.ts: content.ts owns the
  // "content"-category definition, so content.ts's detector is the one a real
  // scan runs. The identical copies in information-disclosure.ts and code.ts
  // were dead and have been deleted. ref: AUDIT-009#dup-07
  "sourcemap-reference": [
    {
      description: "JS with sourceMappingURL",
      body: '<html><body><script src="/app.js">//# sourceMappingURL=/app.js.map</script></body></html>',
      expect: "fire",
      evidenceIncludes: "source map",
    },
    {
      description: "page with no sourceMappingURL comment does not fire",
      body: '<html><body><script src="/app.js"></script></body></html>',
      expect: "skip",
    },
  ],
  "env-file-reference": [
    {
      description: ".env file reference in href attribute",
      body: '<html><body><a href="/.env.local">backup</a></body></html>',
      expect: "fire",
      evidenceIncludes: ".env",
    },
    {
      description:
        "bare .env mention in text (not in attribute, no longer fires -- e.g. docs/README prose)",
      body: "<html><body>Cannot load /.env.local</body></html>",
      expect: "skip",
    },
    {
      description:
        "nginx remediation snippet mentioning /.env (documentation, not a real link, no longer fires)",
      body: "<html><body><pre>location ~ /\\.env { deny all; }</pre></body></html>",
      expect: "skip",
    },
  ],
  "service-worker-scope": [
    {
      description:
        "plain register('/sw.js') with an explicit narrow scope option does not fire",
      body: "<script>navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' })</script>",
      expect: "skip",
    },
    {
      description:
        "register('/sw.js') with no options object -- the ordinary, expected PWA pattern -- still flags as broad but at low severity (checked via checks-data, not here)",
      body: "<script>navigator.serviceWorker.register('/sw.js')</script>",
      expect: "fire",
      evidenceIncludes: "narrow scope",
    },
  ],
  "bearer-token-exposed": [
    {
      description: "regression: an example repeated in the flight payload",
      body: '<html><body><pre>Authorization: Bearer abcDEF123456ghiJKL789mno</pre><script>self.__next_f.push([1,"Authorization: Bearer abcDEF123456ghiJKL789mno"])</script></body></html>',
      expect: "skip",
    },
    {
      description: "a token only in the flight payload is a prop that leaked",
      body: '<html><body><p>Dashboard</p><script>self.__next_f.push([1,"{\\"token\\":\\"Bearer abcDEF123456ghiJKL789mno\\"}"])</script></body></html>',
      expect: "fire",
    },

    {
      description:
        "API docs placeholder 'Bearer YOUR_ACCESS_TOKEN_HERE' does not fire",
      body: "<pre>Authorization: Bearer YOUR_ACCESS_TOKEN_HERE</pre>",
      expect: "skip",
    },
    {
      description: "a real-looking mixed-case bearer token fires",
      body: "<script>headers.Authorization = 'Bearer aZ9x.k3Lp8qRstuVwXyz012345'</script>",
      expect: "fire",
      evidenceIncludes: "bearer token",
    },
    {
      description:
        "regression: repeated-x placeholder ('Bearer vr_live_xxxxxxxxxxxxxxxxxxxxxxxx', our own API docs' example) does not fire -- not ALL-CAPS, so it slipped past that exclusion alone",
      body: "<code>Authorization: Bearer vr_live_xxxxxxxxxxxxxxxxxxxxxxxx</code>",
      expect: "skip",
    },
    {
      description:
        "regression (false negative): a docs placeholder FIRST and a real token second still fires -- the old non-global body.match judged only the first 'Bearer ...' on the page, so the placeholder masked the real leak below it",
      body:
        "<pre>Authorization: Bearer YOUR_ACCESS_TOKEN_HERE</pre>" +
        "<script>h.Authorization = 'Bearer aZ9x.k3Lp8qRstuVwXyz012345'</script>",
      expect: "fire",
      evidenceIncludes: "bearer token",
    },
  ],
  "aws-credentials-exposed": [
    {
      description:
        "AWS's own documentation example key (AKIAIOSFODNN7EXAMPLE) alone does not fire",
      body: "<p>Example credentials: AKIAIOSFODNN7EXAMPLE</p>",
      expect: "skip",
    },
    {
      description:
        "regression (false negative): the EXAMPLE key FIRST and a real access key ID second still fires -- the old non-global body.match judged only the first AKIA match",
      body:
        "<p>Example credentials: AKIAIOSFODNN7EXAMPLE</p>" +
        '<script>var k = "AKIA3XZQ7NPLM2VKD6RT";</script>',
      expect: "fire",
      evidenceIncludes: "access key id",
    },
  ],
  "github-token-exposed": [
    {
      description:
        "a redacted docs placeholder (ghp_ followed by 36 literal x characters) alone does not fire",
      body: `<pre>ghp_${"x".repeat(36)}</pre>`,
      expect: "skip",
    },
    {
      description:
        "regression (false negative): the redacted placeholder FIRST and a real-looking PAT second still fires -- the old non-global body.match judged only the first ghp_ match",
      body:
        `<pre>ghp_${"x".repeat(36)}</pre>` +
        '<script>const t = "ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";</script>',
      expect: "fire",
      evidenceIncludes: "github pat",
    },
  ],
  "private-key-exposed": [
    {
      description:
        "regression (false negative): an armored PGP key, whose header ends in BLOCK, fires",
      body: "<pre>-----BEGIN PGP PRIVATE KEY BLOCK-----\nlQOYBGJ0Kx3Qm8vN2pL5tYh7sRfB1cZu0eXg6oIaWdE9\n-----END PGP PRIVATE KEY BLOCK-----</pre>",
      expect: "fire",
    },
    {
      description:
        "regression: the armour lines around a placeholder sentence are not a key",
      body: "<pre><code>-----BEGIN PRIVATE KEY-----\n(your private key goes here)\n-----END PRIVATE KEY-----</code></pre>",
      expect: "skip",
    },
    {
      description: "a PEM key without BLOCK still fires",
      body: "<pre>-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW</pre>",
      expect: "fire",
    },
    {
      description: "a PGP public key block does not fire",
      body: "<pre>-----BEGIN PGP PUBLIC KEY BLOCK-----</pre>",
      expect: "skip",
    },
  ],
  "database-connection-string": [
    {
      description:
        "a getting-started placeholder connection string (user:password@) alone does not fire",
      body: "<p>Set DATABASE_URL to postgresql://user:password@localhost:5432/mydb in your env file.</p>",
      expect: "skip",
    },
    {
      description:
        "regression (false negative): the placeholder FIRST and a real connection string second still fires -- the old non-global html.match judged only the first match of each pattern",
      body:
        "<p>Set DATABASE_URL to postgresql://user:password@localhost:5432/mydb in your env file.</p>" +
        "<p>Live value: postgres://appuser:S3cr3tP4ss@db.internal:5432/prod is used in staging.</p>",
      expect: "fire",
      evidenceIncludes: "connection string",
    },
    {
      description:
        "a long percent-encoded password is still inside the bound that keeps this pattern linear",
      body: `<p>postgres://appuser:${"%41b3".repeat(90)}@db.internal:5432/prod</p>`,
      expect: "fire",
      evidenceIncludes: "connection string",
    },
    {
      description: "a password holding an @ is still a connection string",
      body: "<p>mysql://appuser:S3cr3t@P4ss@db.internal/prod</p>",
      expect: "fire",
      evidenceIncludes: "connection string",
    },
  ],
  "reflected-input": [
    {
      // The false positive that made this HIGH-severity id worthless. A
      // placeholder href is on a large share of the web and does nothing;
      // the check reported it as a dangerous reflected pattern.
      description: 'href="javascript:void(0)" is a placeholder, not a finding',
      body: '<a href="javascript:void(0)" onclick="open()">Menu</a>',
      expect: "skip",
    },
    {
      description: "a javascript: URI carrying no payload does not fire",
      body: '<a href="javascript:;">Menu</a><a href="JavaScript:void(0);">More</a>',
      expect: "skip",
    },
    {
      description: "a javascript: URI that reads document.cookie does fire",
      body: "<a href=\"javascript:fetch('/x?c='+document.cookie)\">click</a>",
      expect: "fire",
      evidenceIncludes: "javascript: URI",
    },
    {
      // The implementation that was supposed to be running all along: it
      // lived in checks/code.ts under the same id, and the registry resolves
      // an id through the bundle that owns its definition, which is this
      // one. It never ran once.
      description:
        "an inline script writing location.hash into innerHTML fires",
      body: "<script>document.getElementById('out').innerHTML = location.hash.slice(1);</script>",
      expect: "fire",
      evidenceIncludes: "DOM XSS sink",
    },
    {
      description: "a bundled script tag is not judged, only inline ones",
      body: '<script src="/app.js"></script><p>document.write(location.search)</p>',
      expect: "skip",
    },
  ],
  "oauth-state-missing": [
    {
      description:
        "regression: a privacy policy describing an OAuth integration in prose ('Discord OAuth (Optional)... whatever repos you authorize') does not fire -- no actual URL present",
      body: "<p><strong>Discord OAuth (Optional)</strong>: connects your account. GitHub OAuth lets you authorize repo access.</p>",
      expect: "skip",
    },
    {
      description:
        "a real authorization URL with client_id but no state parameter fires",
      body: '<a href="https://accounts.example.com/oauth2/authorize?client_id=abc123&redirect_uri=https://app.example.com/callback">Sign in</a>',
      expect: "fire",
      evidenceIncludes: "state parameter",
    },
    {
      description:
        "the same authorization URL WITH a state parameter does not fire",
      body: '<a href="https://accounts.example.com/oauth2/authorize?client_id=abc123&state=xyz789&redirect_uri=https://app.example.com/callback">Sign in</a>',
      expect: "skip",
    },
  ],
  "sql-error-in-page": [
    {
      description:
        "regression: a self-hosting guide mentioning PostgreSQL in one section and an unrelated 'Error: ECONNREFUSED' in a later troubleshooting section does not fire -- the two are far apart on the page, not part of the same error string",
      body: "<p>Configure PostgreSQL for the app.</p><p>Some unrelated paragraph text sits here to separate the two mentions on the page.</p><p>Error: ECONNREFUSED 127.0.0.1:5432</p>",
      expect: "skip",
    },
    {
      description: "a real raw Postgres error string fires",
      body: 'Query failed: PostgreSQL query error: ERROR:  relation "users" does not exist',
      expect: "fire",
      evidenceIncludes: "PostgreSQL",
    },
    {
      description:
        'regression: stripping an unrelated <pre> code example out from between two distant mentions must not collapse them adjacent to each other -- stripExampleContent deletes matched regions to "", which briefly re-broke this exact case on VulnRadar\'s own /docs/setup after the first fix above',
      body: "<p>Configure PostgreSQL for the app.</p><pre>DATABASE_URL=postgresql://user:pass@host/db</pre><p>Error: ECONNREFUSED 127.0.0.1:5432</p>",
      expect: "skip",
    },
  ],
  "open-form-action": [
    {
      description:
        "regression: an absolute action URL back to the page's own site (www. subdomain) is not a third-party submission and does not fire",
      url: "https://example.com/pricing",
      body: '<form method="post" action="https://www.example.com/subscribe"><input name="email"></form>',
      expect: "skip",
    },
    {
      description:
        "regression: a Mailchimp-hosted newsletter signup, whose published embed code requires the cross-origin action, does not fire",
      url: "https://example.com/",
      body: '<form method="post" action="https://example.us1.list-manage.com/subscribe/post?u=abc&id=def"><input name="EMAIL"></form>',
      expect: "skip",
    },
    {
      description:
        "a form posting to an unrelated third-party domain still fires",
      url: "https://example.com/",
      body: '<form method="post" action="https://collector.unknown-vendor.tld/harvest"><input name="email"></form>',
      expect: "fire",
      evidenceIncludes: "third-party domain",
    },
    {
      description:
        "a same-site action over plain HTTP still fires -- cleartext submission is a finding regardless of whose host it targets",
      url: "https://example.com/",
      body: '<form method="post" action="http://example.com/login"><input type="password" name="pw"></form>',
      expect: "fire",
      evidenceIncludes: "plain HTTP",
    },
  ],
  "form-method-get-sensitive": [
    {
      description:
        'explicit method="get" with a password field is a real credential-in-URL bug and fires',
      body: '<form method="get" action="/login"><input type="password" name="password"></form>',
      expect: "fire",
      evidenceIncludes: "GET method",
    },
    {
      description:
        "no method attribute at all with a password field, on a plain (non-framework) page, defaults to native GET and fires",
      body: '<form action="/login"><input type="password" name="password"></form>',
      expect: "fire",
      evidenceIncludes: "GET method",
    },
    {
      description:
        "React/Next.js login form with no method attribute does not fire -- onSubmit+preventDefault() intercepts native submission and posts via fetch() instead, the exact shape that misfired on VulnRadar's own /login",
      body: '<div id="__next"><script>window.__NEXT_DATA__ = {}</script><form><input type="password" name="password"></form></div>',
      expect: "skip",
    },
    {
      description:
        'explicit method="get" still fires even on a framework page -- a developer wrote it, real signal regardless of any JS layer on top',
      body: '<div id="__next"><script>window.__NEXT_DATA__ = {}</script><form method="get"><input type="password" name="password"></form></div>',
      expect: "fire",
      evidenceIncludes: "GET method",
    },
  ],
  "google-api-key-exposed": [
    {
      description:
        "real-format key embedded in a <script src> query string for an API a browser has no business holding fires",
      body: '<script src="https://translation.googleapis.com/language/translate/v2?key=AIzaSyDaGmWKa4JsXZ-HjGw7ISLn_3namBGewQe"></script>',
      expect: "fire",
      evidenceIncludes: "google api key",
    },
    {
      description:
        "regression: the Maps JavaScript loader's key is a browser key restricted by referrer, so it does not fire",
      body: '<script src="https://maps.googleapis.com/maps/api/js?key=AIzaSyDaGmWKa4JsXZ-HjGw7ISLn_3namBGewQe&callback=initMap"></script>',
      expect: "skip",
    },
    {
      description:
        "regression: the apiKey of a Firebase web config is public by design, so it does not fire",
      body: '<script>const c = { apiKey: "AIzaSyDaGmWKa4JsXZ-HjGw7ISLn_3namBGewQe", authDomain: "demo.firebaseapp.com", projectId: "demo" };</script>',
      expect: "skip",
    },
    {
      description:
        "a bare maps.googleapis.com reference with no key at all does not fire",
      body: '<link rel="dns-prefetch" href="https://maps.googleapis.com">',
      expect: "skip",
    },
    {
      description:
        "a tutorial/docs page showing the key format as literal sample text inside <pre> does not fire",
      body: "<p>Your key will look like this:</p><pre>AIzaSyDaGmWKa4JsXZ-HjGw7ISLn_3namBGewQe</pre>",
      expect: "skip",
    },
  ],
  "stripe-key-exposed": [
    {
      description:
        "regression: sk_test_ and a run of one letter is documentation",
      body: "<script>const stripe = require('stripe')('sk_test_xxxxxxxxxxxxxxxxxxxxxxxx');</script>",
      expect: "skip",
    },
    {
      description: "sk_live_ secret key in source fires",
      body: "<script>const stripe = require('stripe')('sk_live_51H8xJKLQWERTYUIOPASDFGHJKLZXCVB');</script>",
      expect: "fire",
      evidenceIncludes: "stripe secret key",
    },
    {
      description:
        "standard Stripe.js client-side init with only a pk_live_ publishable key (the required, documented pattern for every Stripe Checkout/Elements integration) does not fire -- publishable keys are meant to be public",
      body: "<script>Stripe('pk_live_51H8xJKLQWERTYUIOPASDFGHJKLZXCVB').elements();</script>",
      expect: "skip",
    },
  ],
  "phishing-lookalike-domain": [
    {
      description: "actual brand homoglyph in a link fires",
      body: '<a href="http://secure.faceb00k.com/login">Verify your account</a>',
      expect: "fire",
      evidenceIncludes: "lookalike",
    },
    {
      description:
        "legitimate IDN domain (xn-- ACE prefix, e.g. a German umlaut domain's own canonical link) does not fire -- xn-- alone isn't a brand-lookalike signal",
      body: '<link rel="canonical" href="https://www.xn--mnchen-3ya.de/">',
      expect: "skip",
    },
  ],
  "graphql-introspection": [
    {
      description:
        "__schema{ reference on an actual /graphql endpoint response fires",
      url: "https://example.com/graphql",
      body: '{"query":"query IntrospectionQuery { __schema { types { name } } }"}',
      expect: "fire",
      evidenceIncludes: "introspection",
    },
    {
      description:
        "query IntrospectionQuery reference alongside a real GraphQL data/errors envelope (non-/graphql URL) fires",
      url: "https://example.com/api/proxy",
      body: '{"data":null,"errors":[{"message":"Blocked: run a query IntrospectionQuery to inspect the schema"}]}',
      expect: "fire",
      evidenceIncludes: "introspection",
    },
    {
      description:
        "Apollo Client bundle mentioning getIntrospectionQuery on an ordinary marketing page (not /graphql, no GraphQL response envelope nearby) does not fire",
      url: "https://example.com/about",
      body: '<script>function getIntrospectionQuery(){}; var __schema=\'reserved for internal fragment matching\';</script><p>__NEXT_DATA__ style blob: {"props":{"pageProps":{"data":{"title":"About us"}}}}</p>',
      expect: "skip",
    },
    {
      description:
        "blog post prose discussing GraphQL introspection (documentation, no live endpoint context) does not fire",
      url: "https://example.com/blog/api-security-tips",
      body: "<p>Disabling __schema introspection with a query IntrospectionQuery hardening step is common GraphQL advice.</p>",
      expect: "skip",
    },
  ],
  "clipboard-hijack-pattern": [
    {
      description:
        "copy listener that discards the selection and substitutes a static string (e.g. a crypto address swap) fires",
      body: "<script>document.addEventListener('copy', function(e){ e.clipboardData.setData('text/plain', 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh'); e.preventDefault(); });</script>",
      expect: "fire",
      evidenceIncludes: "clipboard-hijacking",
    },
    {
      description:
        "common 'Read more at <url>' copy-attribution snippet that appends to the original getSelection() text does not fire",
      body: "<script>document.addEventListener('copy', function(e){ e.clipboardData.setData('text/plain', document.getSelection() + '\\n\\nRead more at ' + location.href); e.preventDefault(); });</script>",
      expect: "skip",
    },
    {
      description:
        "regression (false negative): a benign attribution listener FIRST and a hijacking one second still fires -- the old single exec() judged only the first copy listener on the page",
      body:
        "<script>document.addEventListener('copy', function(e){ e.clipboardData.setData('text/plain', document.getSelection() + ' Read more at ' + location.href); });</script>" +
        `<p>${"spacer ".repeat(60)}</p>` +
        "<script>document.addEventListener('copy', function(e){ e.clipboardData.setData('text/plain', 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh'); });</script>",
      expect: "fire",
      evidenceIncludes: "clipboard-hijacking",
    },
  ],
  "source-code-comment": [
    {
      description:
        "regression: two unrelated HTML comments (React/Next.js SSR hydration markers) with a code example containing 'console.log' more than 300 chars away does not fire -- the old unbounded [\\s\\S]*? spanned from a content-free marker across real page content to the next one",
      body: `<!--$-->${"padding ".repeat(60)}console.log(result)${"padding ".repeat(60)}<!--/$-->`,
      expect: "skip",
    },
    {
      description: "a real leftover TODO inside one HTML comment fires",
      body: "<!-- TODO: remove this before shipping -->",
      expect: "fire",
      evidenceIncludes: "developer notes",
    },
    {
      description:
        "regression: React's own genuinely-empty '<!-- -->' text-node marker sitting a few dozen chars from real page content (a console.log code example) does not fire -- the marker's own content is just a space, nothing to bridge with; a char-count bound alone (an earlier version of this fix) was still too loose for how densely React emits these",
      body: "<!-- -->temporarily add <code>console.log</code> in your handler<!-- -->",
      expect: "skip",
    },
    {
      description:
        "a comment naming Hacker News does not fire -- HACK had no word boundary, so it matched inside hacker/hackathon/life-hack",
      body: "<!-- Hacker News share button -->",
      expect: "skip",
    },
    {
      description:
        "a comment labelling a to-do list does not fire -- TODO had no word boundary, so it matched inside 'todos'",
      body: "<!-- todos are rendered below -->",
      expect: "skip",
    },
    {
      description:
        "a rule of x characters does not fire -- XXX had no word boundary",
      body: "<!-- xxxxxxxxxxxxxxxx section break xxxxxxxxxxxxxxxx -->",
      expect: "skip",
    },
    {
      description: "a FIXME annotation still fires",
      body: "<!-- FIXME: the retry loop here is wrong -->",
      expect: "fire",
      evidenceIncludes: "developer notes",
    },
  ],

  "exposed-session-id": [
    {
      description:
        "an opaque 32-character PHPSESSID in a link's query string fires",
      body: '<a href="/dashboard?PHPSESSID=a3f9c2e18b7d40f6a5c1e9b2d7f04c83">Dashboard</a>',
      expect: "fire",
      evidenceIncludes: "session fixation",
    },
    {
      description:
        "an API docs snippet with a named placeholder does not fire -- the literal text '?session_id=' on a page is far more often documentation than a leak",
      body: "<pre><code>GET /v1/sessions?session_id=YOUR_SESSION_ID</code></pre>",
      expect: "skip",
    },
    {
      description:
        "?sid= carrying a small integer does not fire -- sid is used for store/section/slide ids all over the web and a real session token is never 2 digits",
      body: '<a href="/catalog?sid=42">Store 42</a>',
      expect: "skip",
    },
    {
      description:
        "a templated href with the id not yet substituted does not fire",
      body: '<a href="/view?session_id={{currentUserSessionIdentifier}}">View</a>',
      expect: "skip",
    },
  ],
  "sensitive-endpoints": [
    {
      description:
        "regression: a docs page whose subject matter IS the webhook endpoint (inside a <pre> code example) does not fire",
      body: "<pre>POST /api/v3/webhook</pre>",
      expect: "skip",
    },
    {
      description: "a link to the path fires",
      body: '<a href="/api/v3/webhook">Webhook</a>',
      expect: "fire",
      evidenceIncludes: "webhook",
    },
    {
      description: "an absolute URL to the path fires",
      body: '<form action="https://example.com/phpmyadmin/index.php"></form>',
      expect: "fire",
      evidenceIncludes: "phpmyadmin",
    },
    {
      description:
        "regression: the path mentioned in a sentence is not a reference",
      body: "<p>Try hitting /api/v3/webhook directly.</p>",
      expect: "skip",
    },
    {
      // The self-scan: every link in this product's check catalog.
      description:
        "regression: a longer path that merely contains the name does not fire",
      body: '<a href="/checks/phpmyadmin-login-exposed">phpMyAdmin</a>',
      expect: "skip",
    },
  ],
  "webcam-microphone-access": [
    {
      description: "regression: a link to the getUserMedia documentation",
      url: "https://example.com/",
      body: '<a href="https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia#security">MediaDevices getUserMedia</a>',
      expect: "skip",
    },
    {
      description: "a real camera request",
      url: "https://example.com/",
      body: "<script>navigator.mediaDevices.getUserMedia({ video: true });</script>",
      expect: "fire",
    },
    {
      description: "the legacy prefixed call",
      url: "https://example.com/",
      body: "<script>navigator.webkitGetUserMedia({ audio: true }, ok, fail);</script>",
      expect: "fire",
    },
  ],
  "debug-endpoint": [
    {
      description:
        "regression: a documented example URL shape inside a <pre> block does not fire",
      body: '<pre>"connectUrl": "wss://connect.browserbase.com/debug/..."</pre>',
      expect: "skip",
    },
    {
      description: "a same-origin link to a debug console fires",
      url: "https://example.com/",
      body: '<a href="/debug/console">Diagnostics</a>',
      expect: "fire",
      evidenceIncludes: "/debug/console",
    },
    {
      description: "a form posting to the Symfony profiler fires",
      url: "https://example.com/",
      body: '<form action="https://example.com/_profiler/search"></form>',
      expect: "fire",
    },
    {
      // The self-scan: our own changelog describes the profiler checks.
      description: "regression: a sentence naming a debug path",
      url: "https://example.com/changelog",
      body: "<p>Visit /debug/console for diagnostics, or /_profiler/ in Symfony.</p>",
      expect: "skip",
    },
    {
      description: "regression: a third-party script with /trace/ in its path",
      url: "https://example.com/",
      body: '<script src="https://cdn.vendor.example/trace/sdk.js"></script>',
      expect: "skip",
    },
    {
      description: "a same-origin /trace/ link is usually package tracking",
      url: "https://shop.example.com/",
      body: '<a href="/trace/AB123456">Track your package</a>',
      expect: "skip",
    },
    {
      description: "Django's debug toolbar mount",
      url: "https://example.com/",
      body: '<a href="/__debug__/render_panel/">Debug toolbar</a>',
      expect: "fire",
    },
  ],
  "email-enumeration": [
    {
      description:
        "regression: 'email' and an unrelated 'already exists' phrase over 60 chars apart does not fire",
      body:
        "<p>Enter your email below.</p>" +
        "<p>padding padding padding padding padding padding padding padding padding</p>" +
        "<p>Note: a Python SDK already exists for this API.</p>",
      expect: "skip",
    },
    {
      description: "a real enumeration-revealing error message fires",
      body: "<p>This email is already registered.</p>",
      expect: "fire",
      evidenceIncludes: "enumeration",
    },
    {
      // The self-scan: /docs/api lists the kinds of conflict a 409 means.
      description: "regression: the phrase inside a sentence describing errors",
      body: "<p>409 means the request collides with the resource's current state: cancelling a scan that already finished, an email already in use, or a backup already running.</p>",
      expect: "skip",
    },
  ],
  "dom-clobbering-vulnerable": [
    {
      description:
        'regression: a docs page heading anchor id="config" does not fire -- a compile-time-constant section anchor can\'t be attacker-clobbered, same noise-vs-signal tradeoff as the already-removed submit/action ids',
      body: '<h2 id="config">Configuration</h2>',
      expect: "skip",
    },
    {
      description:
        'id="form" still fires -- a real DOM-global collision target',
      body: '<div id="form"></div>',
      expect: "fire",
      evidenceIncludes: "clobber",
    },
  ],
  "hardcoded-ip-addresses": [
    {
      // knowledge.wslatl.com, a TShock guide naming two game versions.
      description: "regression: a version number in an article's text",
      body: '<html><head><meta property="og:type" content="article"></head><body><p>It is for Terraria 1.4.4.9, not 1.4.5.8.</p></body></html>',
      expect: "skip",
    },
    {
      description: "an address in an article's own markup still fires",
      body: '<html><head><meta property="og:type" content="article"></head><body><form action="http://45.33.32.156/x"></form></body></html>',
      expect: "fire",
    },
    {
      // A four-part version number is a dotted quad. The web is full of
      // them, and every one was reported as a leaked public IP.
      description: "a four-part version number is not an IP address",
      body: '<p>Running app version 4.17.21.0 (build 2.5.0.1)</p><script src="/vendor/jquery/3.6.0.2/jquery.js"></script>',
      expect: "skip",
    },
    {
      description: "a v-prefixed four-part release tag is not an IP address",
      body: "<footer>v1.2.3.4</footer>",
      expect: "skip",
    },
    {
      description: "a longer dotted run is not an IP address at either end",
      body: "<p>Schema 1.2.3.4.5 supersedes 9.8.7.6.5.</p>",
      expect: "skip",
    },
    {
      // RFC 6598 carrier-grade NAT and the multicast/reserved space above
      // 224. Neither is a host anyone could connect to.
      description: "CGNAT and multicast space are not disclosures",
      body: "<p>Relay 100.64.12.9 broadcasts on 239.255.255.250.</p>",
      expect: "skip",
    },
    {
      description:
        "regression: an RFC 5737 TEST-NET-3 documentation address (203.0.113.x) does not fire -- our own scan-form placeholder text uses 203.0.113.10 for exactly this reason",
      body: '<input placeholder="example.com or 203.0.113.10">',
      expect: "skip",
    },
    {
      description: "a real public IP address fires",
      body: "<p>Connect to 198.18.0.5 directly.</p>",
      expect: "fire",
      evidenceIncludes: "hardcoded public IP",
    },
    {
      description:
        "regression: a public DNS resolver is not the site's address",
      body: "<p>Quad9 (9.9.9.9) is a security DNS resolver.</p>",
      expect: "skip",
    },
    {
      description: "regression: a numbered specification section",
      body: "<p>OpenID Connect Core section 3.2.2.1 requires a nonce.</p>",
      expect: "skip",
    },
  ],
  "weak-crypto": [
    {
      // High severity, and it fired on the word. A page explaining why not
      // to use these algorithms scored worse than a page that used one.
      description: "prose naming an algorithm does not fire",
      body: "<article><h2>Why we replaced Blowfish and 3DES</h2><p>The DES family and RC4 are no longer acceptable.</p></article>",
      expect: "skip",
    },
    {
      description:
        "the dead /\\bECBD[A-Z]?\\b/ pattern is gone, real ECB is caught",
      body: "<script>const c = crypto.createCipheriv('aes-128-ecb', key, null);</script>",
      expect: "fire",
      evidenceIncludes: "Weak cryptographic algorithm",
    },
    {
      description: "a real MD5 hash call fires",
      body: "<script>const h = crypto.createHash('md5').update(x).digest('hex');</script>",
      expect: "fire",
      evidenceIncludes: "Weak cryptographic algorithm",
    },
    {
      description: "a real DES cipher construction fires",
      body: "<script>CryptoJS.TripleDES.encrypt(msg, key);</script>",
      expect: "fire",
      evidenceIncludes: "Weak cryptographic algorithm",
    },
  ],

  "sensitive-comments": [
    {
      // The comment that made this check noise: it labels a form, it does
      // not disclose anything, and almost every login page has one.
      description: "a comment that labels a form does not fire",
      body: "<!-- password reset form --><!-- begin: api key section --><!-- secret sauce below -->",
      expect: "skip",
    },
    {
      description: "a masked or templated value is documentation, not a leak",
      body: "<!-- password: ******** --><!-- api_key: YOUR_API_KEY_HERE --><!-- client_secret: {{ env.SECRET }} -->",
      expect: "skip",
    },
    {
      description: "a keyword attached to a real value fires",
      body: "<!-- db password: hunter2correct -->",
      expect: "fire",
      evidenceIncludes: "sensitive keywords",
    },
    {
      description: "a private key block fires",
      body: "<!-- -----BEGIN RSA PRIVATE KEY----- -->",
      expect: "fire",
      evidenceIncludes: "sensitive keywords",
    },
  ],

  "admin-endpoint": [
    {
      description:
        "regression: the page is a login form, which is the authentication the finding asks about",
      url: "https://example.com/admin/login/",
      body: '<form method="post"><input type="text" name="username"><input type="password" name="password"></form>',
      expect: "skip",
    },
    {
      description:
        "regression: a catch-all that answers the path with its not-found page",
      url: "https://example.com/admin/config.php",
      body: "<html><head><title>Page not found</title></head><body><h1>We could not find that page</h1></body></html>",
      expect: "skip",
    },
    {
      description:
        "regression: evidence text no longer overclaims 'publicly accessible' -- this check only inspects the URL shape and can't verify auth was skipped",
      url: "https://example.com/admin",
      body: "",
      expect: "fire",
      evidenceIncludes: "verify this endpoint",
    },
  ],
  "weak-password-policy": [
    {
      description:
        "regression: minlength=\"12\" does not fire -- the old missing (?!\\d) matched just the leading '1', misreading a strong 12-char minimum as under 6",
      body: '<input type="password" minlength="12">',
      expect: "skip",
    },
    {
      description: "a real weak minlength (under 6) fires",
      body: '<input type="password" minlength="4">',
      expect: "fire",
      evidenceIncludes: "weak minlength",
    },
  ],
  "exposed-error-messages": [
    {
      description: "Fatal error with line number",
      body: "<html><body>Fatal error: Call to undefined function foo() in /var/www/app.php on line 42</body></html>",
      expect: "fire",
      evidenceIncludes: "PHP",
    },
  ],
  "php-error-in-page": [
    {
      description: "PHP Fatal error",
      body: "<html><body>PHP Fatal error: Allowed memory size exhausted in /var/www/app.php on line 42</body></html>",
      expect: "fire",
    },
    {
      description: "html_errors output: the level and the file in <b>",
      body: "<br />\n<b>Warning</b>:  Undefined variable $user in <b>/var/www/html/profile.php</b> on line <b>14</b><br />\n<html><body></body></html>",
      expect: "fire",
    },
    {
      description:
        "PHP 8 uncaught exception: the file and line joined by a colon",
      body: "<br />\n<b>Fatal error</b>:  Uncaught Error: Call to undefined function foo() in /var/www/html/index.php:3\nStack trace:\n#0 {main}",
      expect: "fire",
    },
    {
      description: "regression: a page describing PHP's log by its level words",
      body: "<html><body><p>A debug log whose lines begin with a date and PHP Warning, PHP Notice or PHP Fatal error.</p></body></html>",
      expect: "skip",
    },
    {
      description: "a whole error line quoted as a code example",
      body: "<html><body><pre><code>PHP Warning:  Undefined variable $x in /var/www/a.php on line 3</code></pre></body></html>",
      expect: "skip",
    },
  ],
  "asp-error-in-page": [
    {
      description: "the ASP.NET yellow screen",
      body: "<html><body><span><H1>Server Error in '/' Application.<hr></H1><h2><i>Runtime Error</i></h2></span><b> Exception Details: </b>System.Web.HttpException</body></html>",
      expect: "fire",
    },
    {
      description: "regression: the page described in prose",
      body: "<p>The classic Server Error in '/' Application page leaks the stack.</p>",
      expect: "skip",
    },
  ],
  "phpinfo-exposed": [
    {
      description: "phpinfo() page title",
      body: "<html><head><title>phpinfo()</title></head></html>",
      expect: "fire",
    },
  ],
  "wp-login-exposed": [
    {
      description: "wp-login + WordPress generator",
      body: '<html><head><meta name="generator" content="WordPress 6.4"></head><body><a href="/wp-login.php">Login</a></body></html>',
      expect: "fire",
    },
  ],
  "spring-boot-actuator": [
    {
      description: "Actuator /env endpoint",
      body: '<html><body><a href="/actuator/env">env</a></body></html>',
      expect: "fire",
    },
    {
      description: "Actuator's own _links index",
      body: '{"_links":{"health":{"href":"https://api.example.test/actuator/health","templated":false}}}',
      expect: "fire",
    },
    {
      description:
        "regression: a link titled with the endpoint, to a page about it",
      body: '<html><body><a href="/checks/actuator-env-readable">Spring Boot /actuator/env answers without a login</a></body></html>',
      expect: "skip",
    },
  ],
  "cms-fingerprinting": [
    {
      description: "a WordPress theme stylesheet",
      body: '<html><head><link rel="stylesheet" href="/wp-content/themes/x/style.css"></head><body></body></html>',
      expect: "fire",
      evidenceIncludes: "WordPress",
    },
    {
      description: "a plugin URL JSON-escaped in an inline script",
      body: '<html><body><script>var cfg = {"ajax":"https:\\/\\/www.example.test\\/wp-content\\/plugins\\/x\\/a.php"};</script></body></html>',
      expect: "fire",
      evidenceIncludes: "WordPress",
    },
    {
      description: "Drupal's settings in an inline script",
      body: '<html><body><script>jQuery.extend(Drupal.settings, {"basePath":"/"});</script></body></html>',
      expect: "fire",
      evidenceIncludes: "Drupal",
    },
    {
      description: "a generator meta tag",
      body: '<html><head><meta name="generator" content="WordPress 6.7"></head><body></body></html>',
      expect: "fire",
      evidenceIncludes: "Generator: WordPress 6.7",
    },
    {
      description:
        "regression: link text and a paragraph that name wp-content, Drupal.settings and /joomla/",
      body: '<html><body><a href="/checks/exposed-wordpress-debug-log">WordPress debug.log downloadable from wp-content</a><p>Drupal.settings in drupal.js, or an old /joomla/ folder.</p></body></html>',
      expect: "skip",
    },
  ],
  // outdated-jquery and outdated-angular — handled by content.ts; smoke-only here

  "exposed-api-version": [
    {
      description: "X-API-Version header",
      headers: { "x-api-version": "2.0" },
      expect: "fire",
    },
  ],
  "remember-me-token": [],
  "debug-indicators": [
    {
      description:
        "regression: a Java trace quoted in a <code> block of an article is being shown, not thrown",
      body: '<article><pre><code class="language-text">Exception in thread "main" java.lang.NullPointerException\n\tat com.example.Orders.total(Orders.java:42)</code></pre></article>',
      expect: "skip",
    },
    {
      description:
        "a Python traceback printed into the page in a bare <pre> fires",
      body: "<pre>Traceback (most recent call last):\n  File \"/srv/app/views.py\", line 8, in index\nKeyError: 'x'</pre>",
      expect: "fire",
      evidenceIncludes: "python traceback",
    },
    {
      description: "the Django Debug Toolbar's injected element",
      body: '<html><body><div id="djDebug" class="djdt-hidden"></div></body></html>',
      expect: "fire",
    },
    {
      // The Django debug page itself is django-debug-page's, by its markup.
      description: "regression: the setting named in a sentence",
      body: "<p>Never deploy with DEBUG = True, and remove debug_toolbar.</p>",
      expect: "skip",
    },
    {
      description: "regression: Laravel and a stack trace mentioned in prose",
      body: "<p>Laravel prints a Stack trace when debug is on.</p>",
      expect: "skip",
    },
  ],
  // The three below had a bridge that rescanned the rest of the line from
  // every copy of its start word. The tempered bridge that replaced it only
  // ever matches from the last copy before the end word, so these pin that
  // an earlier copy on the same line does not hide the match.
  "cross-site-websocket": [
    {
      description: "a socket opened with no origin check",
      body: '<script>const s = new WebSocket("wss://example.com/live");</script>',
      expect: "fire",
    },
    {
      description: "a check after several socket names on one line",
      body: "<script>const ws = new WebSocket(u); ws.send(1); ws.check(t);</script>",
      expect: "skip",
    },
    {
      description: "a long run of ws with no check is still a finding",
      body: "<script>new WebSocket(" + "ws".repeat(5000) + "</script>",
      expect: "fire",
    },
  ],
  "django-debug-page": [
    {
      description: "the technical_500 page, with a repeated Traceback",
      body: "<pre>Traceback Traceback (most recent call last):</pre><p>Environment:</p><p>Request Method: GET</p><p>INSTALLED_APPS</p>",
      expect: "fire",
    },
    {
      description: "regression: Traceback and the call line on different lines",
      body: "<pre>Traceback\n(most recent call last)</pre><p>Environment:</p><p>Request Method: GET</p><p>INSTALLED_APPS</p>",
      expect: "skip",
    },
  ],
  "laravel-debug-page": [
    {
      description: "Whoops twice before Laravel on one line",
      body: "<title>Whoops! Whoops, looks like something went wrong.</title><span>Laravel</span>",
      expect: "fire",
    },
    {
      description: "regression: Whoops and Laravel on different lines",
      body: "<title>Whoops!</title>\n<p>Built with Laravel</p>",
      expect: "skip",
    },
    {
      description:
        "an Illuminate exception class after another, with the stack trace",
      body: "<h1>Illuminate\\Foo then Illuminate\\Database\\QueryException</h1><p>Stack trace</p>",
      expect: "fire",
    },
  ],
};

runDetectorTests(detectors, fixtures);

describe("count wording", () => {
  const url = "https://example.com/";
  const run = (id: string, body: string) =>
    detectors[id](url, new Headers(), body);

  it("agrees with one iframe and with several", () => {
    const frame = '<iframe src="http://evil.example.org/x"></iframe>';
    expect(run("insecure-iframes", frame)).toBe(
      "Found 1 iframe loading HTTP content on HTTPS page.",
    );
    expect(run("insecure-iframes", frame.repeat(2))).toBe(
      "Found 2 iframes loading HTTP content on HTTPS page.",
    );
  });

  it("takes the -es plural where a trailing s would be wrong", () => {
    const line = "document.cookie = 'session=' + value;";
    expect(run("document-cookie-access", line)).toContain(
      "1 document.cookie access near",
    );
    expect(run("document-cookie-access", `${line}\n${line}`)).toContain(
      "2 document.cookie accesses near",
    );
  });

  it("agrees its verb with the count", () => {
    const tag = '<script src="http://52.14.7.9/a.js"></script>';
    expect(run("script-loaded-from-raw-ip", tag)).toContain(
      "1 <script> tag loads code",
    );
    expect(run("script-loaded-from-raw-ip", tag.repeat(2))).toContain(
      "2 <script> tags load code",
    );
  });
});

// checkSourceMapSourcesExposed is exported separately from `detectors`
// (see the comment above its definition in content.ts): it needs a real
// follow-up HTTP fetch, which the synchronous detector map's contract
// can't support, so it isn't covered by runDetectorTests above.
describe("checkSourceMapSourcesExposed", () => {
  // checkSourceMapSourcesExposed now reads the .map through the shared
  // bounded reader (lib/scanner/read-bounded-body.ts) rather than
  // res.text(), so a chunked .map can no longer be buffered without limit
  // and a trickling one can no longer hold the scan open. That means the
  // mocked Response has to expose a real body stream, not just text().
  function mapResponse(payload: unknown) {
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
    };
  }
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns null when the body has no sourceMappingURL comment at all", async () => {
    const result = await checkSourceMapSourcesExposed(
      "https://example.com/static/app.js",
      new Headers(),
      "console.log('no map reference here');",
    );
    expect(result).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("fires when the referenced .map file is fetched and contains non-empty sourcesContent", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      mapResponse({
        version: 3,
        sources: ["webpack:///src/app.js"],
        sourcesContent: ["export function secretLogic() { return 42; }"],
      }),
    );
    const body = "console.log(1);\n//# sourceMappingURL=app.js.map";
    const result = await checkSourceMapSourcesExposed(
      "https://example.com/static/app.js",
      new Headers(),
      body,
    );
    expect(result).not.toBeNull();
    expect(result!.toLowerCase()).toContain("sourcescontent");
    expect(fetch).toHaveBeenCalledWith(
      "https://example.com/static/app.js.map",
      expect.anything(),
    );
  });

  it("names the scanner in the User-Agent of the .map fetch", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      mapResponse({ version: 3, sources: [], sourcesContent: ["x"] }),
    );
    await checkSourceMapSourcesExposed(
      "https://example.com/static/app.js",
      new Headers(),
      "//# sourceMappingURL=app.js.map",
    );
    const [, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit];
    expect(userAgentOf(init)).toBe(SCANNER_UA);
    expect(SCANNER_UA).toContain(SCANNER_UA_PRODUCT);
  });

  it("does not fire when the .map file 404s -- leaves the reference-only finding as the only signal", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 404,
    });
    const body = "console.log(1);\n//# sourceMappingURL=app.js.map";
    const result = await checkSourceMapSourcesExposed(
      "https://example.com/static/app.js",
      new Headers(),
      body,
    );
    expect(result).toBeNull();
  });

  it("does not fire when the map is reachable but has no sourcesContent field", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      mapResponse({
        version: 3,
        sources: ["src/app.js"],
        mappings: "AAAA",
      }),
    );
    const body = "console.log(1);\n//# sourceMappingURL=app.js.map";
    const result = await checkSourceMapSourcesExposed(
      "https://example.com/static/app.js",
      new Headers(),
      body,
    );
    expect(result).toBeNull();
  });

  it("does not fire when sourcesContent is present but every entry is empty/null", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      mapResponse({
        version: 3,
        sources: ["src/app.js"],
        sourcesContent: [null, ""],
      }),
    );
    const body = "console.log(1);\n//# sourceMappingURL=app.js.map";
    const result = await checkSourceMapSourcesExposed(
      "https://example.com/static/app.js",
      new Headers(),
      body,
    );
    expect(result).toBeNull();
  });

  it("does not fire on a fetch that throws (timeout/network error) -- falls back to the reference-only finding", async () => {
    vi.mocked(fetch as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("network error"),
    );
    const body = "console.log(1);\n//# sourceMappingURL=app.js.map";
    const result = await checkSourceMapSourcesExposed(
      "https://example.com/static/app.js",
      new Headers(),
      body,
    );
    expect(result).toBeNull();
  });

  it("does not attempt a network fetch for an inline data: source map reference", async () => {
    // Contrived (real data: URIs don't naturally end in ".map"), but
    // exercises the explicit data: guard rather than relying on the
    // capture regex to reject it for an unrelated reason.
    const body =
      "console.log(1);\n//# sourceMappingURL=data:text/plain;base64,Zm9v.map";
    const result = await checkSourceMapSourcesExposed(
      "https://example.com/static/app.js",
      new Headers(),
      body,
    );
    expect(result).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
