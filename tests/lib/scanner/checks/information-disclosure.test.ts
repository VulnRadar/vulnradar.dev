/**
 * Per-detector tests for the information-disclosure category.
 *
 * Covers every detector in lib/scanner/checks/information-disclosure.ts.
 * Every detector is exercised by the smoke harness (callable, no-throw,
 * deterministic); the curated fixtures below cover a subset of detectors
 * whose behavior we can verify by reading the regex patterns in source.
 *
 * Detectors that depend on specific page context (framework detection,
 * debug-page fingerprinting, etc.) are smoke-only — the harness ensures
 * they remain callable without throwing on empty inputs.
 */

import { describe, it, expect } from "vitest";
import { detectors } from "@/lib/scanner/checks/information-disclosure";
import { runDetectorTests, type DetectorFixtures } from "./_test-harness";

const fixtures: DetectorFixtures = {
  "dotnet-core-developer-exception-page": [
    {
      description: "the Developer Exception Page fires",
      body: '<html><body><h1>An unhandled exception occurred while processing the request.</h1><div id="stackpage" class="page">at Microsoft.AspNetCore.Mvc.Infrastructure</div></body></html>',
      expect: "fire",
    },
    {
      description: "regression: the page described in prose",
      body: "<p>An unhandled exception occurred while processing the request is what Microsoft.AspNetCore shows in Development.</p>",
      expect: "skip",
    },
  ],

  "grafana-version-exposure": [
    {
      // The definition cites CVE-2021-43798, a KEV-listed unauthenticated
      // file read, and the check used to name it at every Grafana it saw.
      // Grafana 11 has not been affected by it for four years.
      description: "a current version is not handed a 2021 KEV CVE",
      headers: { "x-grafana-version": "11.3.0" },
      expect: "fire",
      evidenceIncludes: "not in the range affected",
    },
    {
      description: "a version inside the affected range names the CVE",
      headers: { "x-grafana-version": "8.3.0" },
      expect: "fire",
      evidenceIncludes: "CVE-2021-43798",
    },
    {
      // Fixed on each 8.x line separately, so a later release is not
      // automatically a patched one: 8.2.7 is fixed and 8.3.0 is not.
      description: "a backported fix on an older line is not affected",
      headers: { "x-grafana-version": "8.2.7" },
      expect: "fire",
      evidenceIncludes: "not in the range affected",
    },
    {
      description: "a version parsed out of the page body, not a header",
      body: '<html><body><script>window.grafanaBootData = {"settings":{"buildInfo":{"hideVersion":false,"version":"9.5.0","commit":"abc"}}};</script></body></html>',
      expect: "fire",
      evidenceIncludes: "page body",
    },
    {
      description: "the version /api/health returns",
      body: '{"commit":"abc123","database":"ok","version":"8.3.0"}',
      expect: "fire",
      evidenceIncludes: "CVE-2021-43798",
    },
    {
      description: "regression: a version named in a sentence",
      body: "<p>Grafana v8.0.0 shipped the path traversal fixed in 8.3.1.</p>",
      expect: "skip",
    },
    {
      description: "no version anywhere does not fire",
      body: "<p>We use Grafana for dashboards.</p>",
      expect: "skip",
    },
  ],
  // `panic:\s+.+` had two runs competing for the same spaces with
  // "goroutine" never arriving: 21.5 seconds on a 128 KB body of `panic:`
  // followed by whitespace. Both branches of the rewritten check need a
  // genuine trace to prove they still fire.
  "golang-panic-trace-exposed": [
    {
      description: "a panic line immediately followed by the goroutine header",
      body: "<html><body>panic: runtime error: index out of range [3] with length 2\ngoroutine 1 [running]:\nmain.handler()</body></html>",
      expect: "fire",
      evidenceIncludes: "goroutine",
    },
    {
      description:
        "the goroutine header plus a .go source reference, the shape a real panic dump with a blank line takes",
      body: "<html><body>panic: boom\n\ngoroutine 17 [running]:\nmain.main()\n\t/app/cmd/server/main.go:42 +0x18</body></html>",
      expect: "fire",
      evidenceIncludes: "goroutine",
    },
    {
      description:
        "a blog post using the word goroutine in prose does not fire",
      body: "<html><body><p>A goroutine is Go's lightweight thread.</p></body></html>",
      expect: "skip",
    },
    {
      description:
        "a bare panic: label followed by a long whitespace run does not fire",
      body: `<html><body>panic:${" ".repeat(4000)}</body></html>`,
      expect: "skip",
    },
  ],

  // ── IP / PII — handled by secrets-extended.ts (wins detectorMap as bundle 8 > 6) ────────────────

  // ── Errors / stack traces ───────────────────────────────────────────

  // ── Source maps / debug paths ───────────────────────────────────────

  // "sourcemap-reference" is implemented in content.ts (which owns the
  // "content"-category definition), so its fixtures moved to content.test.ts.
  // The identical copy that used to live in information-disclosure.ts was dead
  // and these fixtures were only ever exercising that dead copy, so they
  // proved nothing about what a real scan does. ref: AUDIT-009#dup-07

  // "env-file-reference" is implemented in content.ts (owns the
  // "content"-category definition), so its fixtures live in
  // content.test.ts, not here -- fixture hygiene would fail otherwise
  // since this file's `detectors` map no longer has that key.

  // ── Endpoints / framework ───────────────────────────────────────────

  // aws-metadata-reference, s3-bucket-exposed, firebase-config-exposed, jwt-in-html,
  // jwt-in-url, token-exposure — moved to secrets-extended.ts (bundle 8 wins). Smoke-only.

  // token-exposure, exposed-session-id, outdated-angular, api-version-exposed,
  // open-api-schema-version-leak, cdn-cors-exposes-internal, email-enumeration,
  // oauth-state-missing, remember-me-token
  // — detector patterns are too narrow / require specific page context. Smoke-only.

  // outdated-jquery and outdated-angular — handled by content.ts; smoke-only here

  "html-comment-leaks": [
    {
      // TODO/FIXME/XXX/HACK are deliberately NOT flagged: they show up in
      // virtually every real production site's HTML comments and aren't a
      // credential leak. Same fix already applied once to content.ts's
      // sensitive-comments detector for the identical reason.
      description:
        "TODO in HTML comment is not flagged -- appears on nearly every real site",
      body: "<html><body><!-- TODO: remove debug print before launch --></body></html>",
      expect: "skip",
    },
    {
      description: "password with attached value in HTML comment fires",
      body: "<html><body><!-- password: hunter2fallback --></body></html>",
      expect: "fire",
      evidenceIncludes: "Sensitive keywords",
    },
    {
      description: "private key header in HTML comment fires",
      body: "<html><body><!-- -----BEGIN RSA PRIVATE KEY----- --></body></html>",
      expect: "fire",
    },
  ],

  "sql-error-exposure": [
    {
      description: "PostgreSQL error",
      body: '<html><body>pg_query(): Query failed: ERROR: syntax error at or near "FROM"</body></html>',
      expect: "fire",
      evidenceIncludes: "SQL error",
    },
    {
      description:
        "blog prose mentioning PostgreSQL and error handling, no actual DB error",
      body: "<html><body><p>We migrated our backend from MySQL to PostgreSQL. Error handling for failed queries is now centralized in a single wrapper.</p></body></html>",
      expect: "skip",
    },
    {
      description:
        "regression: a self-hosting guide mentioning PostgreSQL in one section, an unrelated <pre> env-var example, and an unrelated 'Error: ECONNREFUSED' troubleshooting entry does not fire -- fired on VulnRadar's own /docs/setup via this check's separate id from content.ts's sql-error-in-page, missed in the first pass because it's a differently-named duplicate",
      body: "<p>Configure PostgreSQL for the app.</p><pre>DATABASE_URL=postgresql://user:pass@host/db</pre><p>Error: ECONNREFUSED 127.0.0.1:5432</p>",
      expect: "skip",
    },
  ],

  // ── Cookies / framework versions ────────────────────────────────────

  "php-version-exposed-in-cookie": [
    {
      description: "PHPSESSID cookie",
      cookies: ["PHPSESSID=abc123; Path=/"],
      expect: "fire",
    },
  ],

  "django-csrftoken-cookie-exposed": [
    {
      description: "csrftoken cookie with no security attributes at all",
      cookies: ["csrftoken=abc123; Path=/"],
      expect: "fire",
      evidenceIncludes: "missing",
    },
    {
      description:
        "csrftoken cookie with Secure and SameSite set does NOT fire just for using the default name",
      cookies: ["csrftoken=abc123; Path=/; Secure; SameSite=Strict"],
      expect: "skip",
    },
    {
      description:
        "regression: a hardened csrftoken listed first must not clear a django-session that is still missing HttpOnly",
      cookies: [
        "csrftoken=abc123; Path=/; Secure; SameSite=Strict",
        "django-session=xyz; Path=/; Secure; SameSite=Strict",
      ],
      expect: "fire",
      evidenceIncludes: "HttpOnly",
    },
  ],

  "rails-version-exposure": [
    {
      description: "a Rails _<app>_session key fires",
      cookies: ["_myapp_session=abc; path=/; HttpOnly"],
      expect: "fire",
      evidenceIncludes: "_myapp_session",
    },
    {
      description: "regression: Laravel's laravel_session is not Rails",
      cookies: ["laravel_session=abc"],
      expect: "skip",
    },
    {
      description: "regression: CodeIgniter's ci_session is not Rails",
      cookies: ["ci_session=abc"],
      expect: "skip",
    },
    {
      description:
        "regression: a Laravel app-named session cookie is not Rails",
      cookies: ["oreintiotapp_session=abc", "XSRF-TOKEN=x"],
      expect: "skip",
    },
  ],

  "laravel-session-cookie-exposes": [
    {
      description: "laravel_session with no Secure fires",
      cookies: ["laravel_session=abc; path=/"],
      expect: "fire",
      evidenceIncludes: "Secure",
    },
    {
      description: "regression: CodeIgniter's ci_session is never Laravel",
      cookies: ["ci_session=abc; path=/"],
      expect: "skip",
    },
    {
      description:
        "regression: an app-named *_session next to the Laravel XSRF-TOKEN is Laravel's",
      cookies: [
        "XSRF-TOKEN=x; secure; samesite=lax",
        "oreintiotapp_session=abc; secure; samesite=lax",
      ],
      expect: "fire",
      evidenceIncludes: "HttpOnly",
    },
    {
      description: "an app-named *_session with no XSRF-TOKEN is not claimed",
      cookies: ["oreintiotapp_session=abc; path=/"],
      expect: "skip",
    },
    {
      description:
        "regression: the word secure in the Domain is not the Secure flag",
      cookies: [
        "laravel_session=abc; Domain=secure.example.com; HttpOnly; SameSite=Lax",
      ],
      expect: "fire",
      evidenceIncludes: "Secure",
    },
    {
      description: "laravel_session cookie with no security attributes at all",
      cookies: ["laravel_session=abc"],
      expect: "fire",
      evidenceIncludes: "missing",
    },
    {
      description:
        "laravel_session cookie with all attributes set does NOT fire just for using the default name",
      cookies: ["laravel_session=abc; Secure; HttpOnly; SameSite=Strict"],
      expect: "skip",
    },
    {
      description:
        "regression: a hardened XSRF-TOKEN listed first must not clear a laravel_session that is still missing HttpOnly",
      cookies: [
        "XSRF-TOKEN=tok; Secure; SameSite=Lax",
        "laravel_session=abc; Secure; SameSite=Lax",
      ],
      expect: "fire",
      evidenceIncludes: "HttpOnly",
    },
  ],

  "express-cookie-exposes": [
    {
      description: "connect.sid cookie with no security attributes at all",
      cookies: ["connect.sid=abc"],
      expect: "fire",
      evidenceIncludes: "missing",
    },
    {
      description:
        "connect.sid cookie with all attributes set does NOT fire just for using the default name",
      cookies: ["connect.sid=abc; Secure; HttpOnly; SameSite=Lax"],
      expect: "skip",
    },
  ],

  "rails-cookie-httponly": [
    {
      description: "_session_id cookie",
      cookies: ["_session_id=abc"],
      expect: "fire",
    },
    {
      description: "the app's own name, as Rails writes it",
      cookies: ["_shop_session=abc"],
      expect: "fire",
    },
    {
      description: "session cookies of other frameworks and a debugger's",
      cookies: ["ci_session=abc", "laravel_session=abc", "XDEBUG_SESSION=1"],
      expect: "skip",
    },
  ],

  "nextjs-app-router-rsc-headers": [
    {
      description: "RSC header",
      headers: { rsc: "1" },
      expect: "fire",
    },
  ],

  "vite-client-exposed": [
    {
      description: "Vite client in dev",
      body: '<html><body><script type="module" src="/@vite/client"></script></body></html>',
      expect: "fire",
    },
  ],

  "sveltekit-detection": [
    {
      description: "SvelteKit __data.json",
      body: '<html><body><script src="/__data.json"></script></body></html>',
      expect: "fire",
    },
  ],

  "config-js-leaked": [
    {
      description: "config.js script",
      body: '<html><body><script src="/config.js"></script></body></html>',
      expect: "fire",
    },
  ],

  "env-js-leaked": [
    {
      description: "env.js script",
      body: '<html><body><script src="/env.js"></script></body></html>',
      expect: "fire",
    },
  ],

  // ── 404 / version disclosure ─────────────────────────────────────────

  "nginx-version-404-disclosure": [
    {
      description: "nginx 404 page",
      body: "<html><head><title>404 Not Found</title></head><body><center><h1>404 Not Found</h1></center><hr><center>nginx/1.18.0 (Ubuntu)</center></body></html>",
      expect: "fire",
    },
    {
      description: "regression: the version string in a sentence",
      body: "<p>Upgrade anything older than nginx/1.18.0 before exposing it.</p>",
      expect: "skip",
    },
    {
      description:
        "regression: an nginx version shown inside a documented sample API response does not fire -- fired on VulnRadar's own /docs/api, which documents a scan's responseHeaders shape including a literal 'server': 'nginx/1.18.0' example",
      body: '<pre>{"responseHeaders": {"server": "nginx/1.18.0"}}</pre>',
      expect: "skip",
    },
  ],

  "apache-version-404-disclosure": [
    {
      description: "Apache 404 page",
      body: "<html><body><h1>Not Found</h1><hr><address>Apache/2.4.41 (Ubuntu) Server at example.com Port 443</address></body></html>",
      expect: "fire",
    },
    {
      description: "the footer with ServerTokens Prod still names Apache",
      body: "<html><body><h1>Forbidden</h1><hr><address>Apache Server at example.com Port 80</address></body></html>",
      expect: "fire",
    },
    {
      description: "regression: the signature quoted in prose",
      body: "<p>Default pages print Apache/2.4.41 (Ubuntu) Server at example.com Port 443 unless ServerSignature is Off.</p>",
      expect: "skip",
    },
  ],

  "iis-version-404-disclosure": [
    {
      description: "IIS 404 page",
      body: "<html><body>Microsoft-IIS/10.0</body></html>",
      expect: "fire",
    },
  ],

  "express-error-format-disclosure": [
    {
      description: "Unhandled exception with a real JS stack frame",
      body: "<html><body>TypeError: foo is not a function\n    at Object.anonymous (/app/index.js:10:5)\n</body></html>",
      expect: "fire",
    },
    {
      description:
        "default 'Cannot GET' 404 is normal Express behavior, not a stack trace (no longer fires)",
      body: "<html><body>Error: Cannot GET /admin</body></html>",
      expect: "skip",
    },
  ],

  "flask-debug-page-exposure": [
    {
      description: "Werkzeug debugger page: its resource link",
      body: '<html><head><title>KeyError // Werkzeug Debugger</title><link rel="stylesheet" href="?__debugger__=yes&amp;cmd=resource&amp;f=style.css"></head><body><div class="debugger"></div></body></html>',
      expect: "fire",
    },
    {
      description: "Werkzeug console page: its EVALEX and SECRET script",
      body: '<html><head><script>var CONSOLE_MODE = true, EVALEX = true, EVALEX_TRUSTED = false, SECRET = "abc";</script></head><body></body></html>',
      expect: "fire",
    },
    {
      description:
        "regression: a page about the debugger names it in its title, text and meta description",
      body: '<html><head><title>Werkzeug Debugger reachable</title><meta name="description" content="The Werkzeug Debugger answered at /console."></head><body><h1>Werkzeug Debugger</h1><p>Set EVALEX = False and keep the SECRET out of reach.</p><pre><code>?__debugger__=yes&amp;cmd=resource</code></pre></body></html>',
      expect: "skip",
    },
    {
      description:
        "bare Python traceback text is not Flask-specific (no longer fires)",
      body: "<html><body>Traceback (most recent call last):</body></html>",
      expect: "skip",
    },
  ],

  "django-debug-page-exposure": [
    {
      description:
        "real Django technical 500 page: version banner plus the structural markers the template always renders alongside it",
      body: "<html><body>Django Version: 4.2.1, Python Version: 3.11<br>Environment:<br>Request Method: GET</body></html>",
      expect: "fire",
    },
    {
      description:
        "bare version banner alone (e.g. a migration guide showing 'Django Version: 4.2') no longer fires -- same bug already fixed once for the sibling django-debug-page detector in content.ts",
      body: "<html><body><p>Upgrading from Django Version: 3.2 to 4.2 requires...</p></body></html>",
      expect: "skip",
    },
    {
      description:
        "bare DJANGO_SETTINGS_MODULE mention (e.g. deployment docs) no longer fires alone",
      body: "<html><body>export DJANGO_SETTINGS_MODULE=myproject.settings.production</body></html>",
      expect: "skip",
    },
    {
      description: "the DJANGO_DEBUG explanatory sentence fires on its own",
      body: "<html><body>You're seeing this error because you have <code>DJANGO_DEBUG</code> set to True.</body></html>",
      expect: "fire",
    },
  ],

  "rails-error-page-disclosure": [
    {
      description: "Rails error page",
      body: "<html><body>Rails.root: /var/www/app</body></html>",
      expect: "fire",
    },
    // The version branch is the one whose floating `.*` was bounded: it
    // rescanned to the end of the line from every `Rails N.N.N` on the page.
    {
      description:
        "the version-and-application banner Rails prints in development still fires",
      body: "<html><body>Rails 7.0.4 application starting in development on http://127.0.0.1:3000</body></html>",
      expect: "fire",
    },
    {
      description:
        "a version mention with no 'application' anywhere on the line does not fire",
      body: "<html><body>Built with Rails 7.0.4 and deployed nightly.</body></html>",
      expect: "skip",
    },
  ],

  "spring-boot-actuator-exposed": [
    {
      description: "Actuator endpoint in body",
      body: '<html><body><a href="/actuator/env">env</a></body></html>',
      expect: "fire",
    },
    {
      description: "a script fetching the endpoints",
      body: '<html><body><script>fetch("/actuator/health").then((r) => r.json());</script></body></html>',
      expect: "fire",
    },
    {
      description: "regression: the endpoint in plain quotes in a paragraph",
      body: '<html><body><p>On Spring Boot, "/actuator/health" is fine to expose; "/actuator/env" is not.</p></body></html>',
      expect: "skip",
    },
  ],

  "jenkins-version-exposure": [
    {
      description: "Jenkins version on the head element",
      body: '<html><head data-rooturl="" data-resurl="/static/abc" data-version="2.387.3"><title>Dashboard [Jenkins]</title></head><body></body></html>',
      expect: "fire",
    },
    {
      description: "Jenkins version footer",
      body: '<html><body><span class="jenkins_ver"><a href="https://www.jenkins.io/">Jenkins 2.387.3</a></span></body></html>',
      expect: "fire",
    },
    {
      description: "regression: the version and header named in prose",
      body: "<p>Jenkins ver. 2.387.3 sends an X-Jenkins header on every response.</p>",
      expect: "skip",
    },
  ],

  "aws-s3-nosuchbucket-error": [
    {
      description: "S3 NoSuchBucket XML error",
      body: "<Error><Code>NoSuchBucket</Code><Message>The specified bucket does not exist</Message></Error>",
      expect: "fire",
    },
    {
      description: "S3 website endpoint 404 page",
      body: "<html><body><h1>404 Not Found</h1><ul><li>Code: NoSuchBucket</li><li>Message: The specified bucket does not exist</li></ul></body></html>",
      expect: "fire",
    },
    {
      description: "a locked bucket refusing a stranger",
      body: "<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>",
      expect: "skip",
    },
    {
      description: "regression: the error code named in prose",
      body: "<p>A NoSuchBucket: response means the bucket does not exist.</p>",
      expect: "skip",
    },
  ],

  "mysql-access-denied-error": [
    {
      description: "MySQL Access Denied",
      body: "<html><body>Access denied for user 'root'@'localhost' (using password: YES)</body></html>",
      expect: "fire",
    },
  ],

  "open-api-schema-version-leak": [],
  "cdn-cors-exposes-internal": [],

  "sitemap-public": [
    {
      description: "URL is sitemap.xml directly",
      url: "https://example.com/sitemap.xml",
      expect: "fire",
    },
    {
      description:
        "body mentions sitemap but URL is not sitemap.xml (no longer fires on body)",
      url: "https://example.com/",
      body: '<html><body><a href="/sitemap.xml">Sitemap</a></body></html>',
      expect: "skip",
    },
  ],

  // ── Cloud / infra exposure ───────────────────────────────────────────

  "kubernetes-api-server-exposed": [
    {
      description: "real Kubernetes Status/Forbidden response body",
      body: '{"kind":"Status","apiVersion":"v1","metadata":{},"status":"Failure","message":"forbidden: User \\"system:anonymous\\" cannot get path \\"/api/v1\\"","reason":"Forbidden","details":{},"code":403}',
      expect: "fire",
      evidenceIncludes: "Status response",
    },
    {
      description: "same Status JSON shown as a documentation example in <pre>",
      body: '<html><body><p>Example Kubernetes error response:</p><pre>{"kind":"Status","apiVersion":"v1","metadata":{},"status":"Failure","message":"forbidden","reason":"Forbidden","code":403}</pre></body></html>',
      expect: "skip",
    },
  ],

  "docker-registry-v2-exposed": [
    {
      description: "open unauthenticated registry root ('{}')",
      headers: { "docker-distribution-api-version": "registry/2.0" },
      body: "{}",
      expect: "fire",
      evidenceIncludes: "no auth challenge",
    },
    {
      description:
        "properly authenticated registry (WWW-Authenticate challenge present)",
      headers: {
        "docker-distribution-api-version": "registry/2.0",
        "www-authenticate":
          'Bearer realm="https://auth.docker.io/token",service="registry.docker.io"',
      },
      body: '{"errors":[{"code":"UNAUTHORIZED","message":"authentication required"}]}',
      expect: "skip",
    },
  ],

  "terraform-state-file-exposed": [
    {
      description:
        "real .tfstate body with terraform_version, lineage UUID, and resources",
      body: '{"version":4,"terraform_version":"1.5.7","serial":12,"lineage":"a1b2c3d4-e5f6-4789-a012-3456789abcde","outputs":{},"resources":[{"mode":"managed","type":"aws_db_instance","name":"main"}]}',
      expect: "fire",
      evidenceIncludes: "terraform state file",
    },
    {
      description: "same shape shown as a documentation example",
      body: '<html><body><p>Example .tfstate structure (documentation):</p><pre>{"terraform_version":"1.5.7","lineage":"a1b2c3d4-e5f6-4789-a012-3456789abcde","resources":[]}</pre></body></html>',
      expect: "skip",
    },
  ],

  "consul-api-exposed": [
    {
      description: "Consul catalog response with Consul-specific headers",
      headers: { "x-consul-index": "42", "x-consul-knownleader": "true" },
      body: '{"consul":[],"web":["primary"],"redis":["primary","secondary"]}',
      expect: "fire",
      evidenceIncludes: "ACL token",
    },
    {
      description: "ACL enabled, permission denied",
      headers: { "x-consul-index": "42", "x-consul-knownleader": "true" },
      body: "Permission denied",
      expect: "skip",
    },
  ],

  "etcd-api-exposed": [
    {
      description: "real etcd /version response",
      body: '{"etcdserver":"3.5.9","etcdcluster":"3.5.0"}',
      expect: "fire",
      evidenceIncludes: "client certificate",
    },
    {
      description: "same fields shown as a documentation example",
      body: '<html><body><p>Example etcd version output:</p><pre>{"etcdserver":"3.5.9","etcdcluster":"3.5.0"}</pre></body></html>',
      expect: "skip",
    },
  ],

  "prometheus-metrics-exposed": [
    {
      description: "real Prometheus text-exposition output",
      body: '# HELP go_gc_duration_seconds A summary of the GC invocation durations.\n# TYPE go_gc_duration_seconds summary\ngo_gc_duration_seconds{quantile="0"} 1.7137e-05\nprocess_start_time_seconds 1.6987e+09\n',
      expect: "fire",
      evidenceIncludes: "without authentication",
    },
    {
      description: "same lines shown as a documentation example in <pre>",
      body: '<html><body><p>Example Prometheus output (documentation):</p><pre># HELP go_gc_duration_seconds A summary of GC durations.\n# TYPE go_gc_duration_seconds summary\ngo_gc_duration_seconds{quantile="0"} 1.7137e-05\n</pre></body></html>',
      expect: "skip",
    },
    {
      description: "prose mention of # HELP / # TYPE with no real metric data",
      body: "<html><body><p>Learn about Prometheus # HELP and # TYPE comment conventions in our guide.</p></body></html>",
      expect: "skip",
    },
  ],

  "elasticsearch-api-unauthenticated": [
    {
      description:
        "an Elasticsearch root document answered without credentials",
      body: '{\n  "name" : "node-1",\n  "cluster_name" : "prod-logs",\n  "cluster_uuid" : "abc",\n  "version" : {\n    "number" : "7.17.9",\n    "build_flavor" : "default"\n  },\n  "tagline" : "You Know, for Search"\n}\n',
      expect: "fire",
      evidenceIncludes:
        'Elasticsearch 7.17.9 answered its root document without authentication (cluster "prod-logs")',
    },
    {
      description: "an OpenSearch root document is named as OpenSearch",
      body: '{"name":"os-1","cluster_name":"search","version":{"distribution":"opensearch","number":"2.11.0"},"tagline":"The OpenSearch Project: https://opensearch.org/"}',
      expect: "fire",
      evidenceIncludes: "OpenSearch 2.11.0",
    },
    {
      description: "a docs page quoting the root document in HTML",
      body: '<html><body><pre>{"cluster_name":"docs","tagline":"You Know, for Search"}</pre></body></html>',
      expect: "skip",
    },
    {
      description:
        "JSON that mentions the tagline without being a cluster root",
      body: '{"title":"Our search is great","tagline":"You Know, for Search"}',
      expect: "skip",
    },
  ],

  "jupyter-server-unauthenticated": [
    {
      description: "JupyterLab served with no login",
      body: '<!doctype html><html><head><title>JupyterLab</title><script id="jupyter-config-data" type="application/json">{"baseUrl":"/","appName":"JupyterLab"}</script></head><body></body></html>',
      expect: "fire",
    },
    {
      description: "the login page of a server with auth on",
      body: '<!doctype html><html><head><title>Jupyter Server</title><script id="jupyter-config-data" type="application/json">{"baseUrl":"/"}</script></head><body><form action="/login?next=%2Flab" method="post"><input type="password" name="password" id="password_input"></form></body></html>',
      expect: "skip",
    },
    {
      description: "a tutorial showing the config script as escaped text",
      body: '<html><body><pre><code>&lt;script id="jupyter-config-data"&gt;</code></pre></body></html>',
      expect: "skip",
    },
  ],
};

runDetectorTests(detectors, fixtures);

describe("count wording", () => {
  it("counts backtrace frames without a parenthesised plural", () => {
    const body =
      "app/models/user.rb:12:in `save'\napp/models/post.rb:40:in `create'";
    const evidence = detectors["ruby-backtrace-exposed"](
      "https://example.com/",
      new Headers(),
      body,
    );
    expect(evidence).toContain("(2 frames, e.g. ");
    expect(evidence).toContain("): leaks source file paths.");
  });
});
