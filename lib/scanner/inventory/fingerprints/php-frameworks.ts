import type { Fingerprint, Implied } from "../types";

/**
 * PHP and the PHP frameworks: Laravel, Livewire, Statamic, Inertia.js,
 * Symfony, CodeIgniter, CakePHP and Yii.
 *
 * A rule is here because a response showed it, either a real capture under
 * tests/fixtures/inventory/ or a page built by hand from the framework's
 * public markers (kind "synthetic" in its expect.json). A rule written from
 * documentation alone is `vendor-docs`, capped at 80, so an unproven product
 * can only show as "likely" and never reaches a vulnerability lookup.
 *
 * Rules taken or adapted from webappanalyzer (GPL-3.0, enthec/webappanalyzer)
 * carry `source`; THIRD_PARTY_NOTICES.md is built from those fields.
 *
 * Laravel is read from the shape of its cookie, not its name. The session
 * cookie is named after APP_NAME (`wslatl-llc-session`, `paymenter_session`,
 * `laravelcom_session`), so a rule on `laravel_session` finds almost nothing.
 * What every Laravel session and XSRF cookie shares is the encrypted payload,
 * which starts with `eyJpdiI6`, the base64 of `{"iv":"`. The name pattern is
 * `[-_]session$` because the hyphen is exactly what an `_session$` prototype
 * missed.
 *
 * No Laminas or Zend Framework entry: it sets no cookie, header or meta tag of
 * its own (the session cookie is PHPSESSID), and its asset paths belong to the
 * application. A rule for it would only be a guess.
 *
 * Inertia.js implies nothing: it is a protocol with Laravel, Rails and Django
 * adapters, so seeing it says nothing about the language behind it.
 */

const php: Implied = { name: "PHP", category: "language" };
const laravel: Implied = { name: "Laravel", category: "framework" };

export const phpFrameworkFingerprints: readonly Fingerprint[] = [
  {
    name: "PHP",
    category: "language",
    rules: [
      {
        in: "header",
        name: "x-powered-by",
        match: /(?:^|,\s*)PHP(?:\/([\d.]+))?/i,
        version: { group: 1 },
        weight: 98,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "PHP" },
      },
      // `Server: Apache/2.4.58 (Ubuntu) PHP/8.3.12` puts the token after the
      // server's own, so it is not anchored to the start.
      {
        in: "header",
        name: "server",
        match: /(?:^|\s)PHP\/([\d.]+)/i,
        version: { group: 1 },
        weight: 98,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "PHP" },
      },
      {
        in: "cookie",
        name: "PHPSESSID",
        weight: 85,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "PHP" },
      },
      // Same-origin only: an asset URL on another origin is that origin's
      // business. The path-first pattern fails on a full URL by construction.
      {
        in: "asset",
        match: /^\/(?!\/)[^?#]*\.php(?:[?#]|$)/,
        weight: 45,
        provenance: "fixture",
      },
    ],
  },
  {
    name: "Laravel",
    category: "framework",
    rules: [
      {
        in: "cookie",
        name: /[-_]session$/,
        valueMatch: /^eyJpdiI6/,
        weight: 95,
        provenance: "fixture",
      },
      {
        in: "cookie",
        name: "laravel_session",
        weight: 95,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "Laravel" },
      },
      // Spring Security and Angular use the same name, so on its own it is
      // below the display floor.
      {
        in: "cookie",
        name: "XSRF-TOKEN",
        weight: 40,
        provenance: "fixture",
      },
      {
        in: "attr",
        tag: "input",
        name: "name",
        match: /^_token$/,
        weight: 30,
        provenance: "fixture",
      },
      // Laravel's token is 40 characters. Rails prints 86, so a Rails page
      // does not corroborate Laravel.
      {
        in: "meta",
        name: "csrf-token",
        match: /^[A-Za-z0-9]{40}$/,
        weight: 15,
        provenance: "fixture",
      },
      // Vite's default output folder with an 8 character content hash.
      {
        in: "asset",
        match: /\/build\/assets\/app-[\w-]{8}\.(?:js|css)(?:$|\?)/,
        weight: 20,
        provenance: "fixture",
      },
    ],
    implies: [php],
  },
  {
    name: "Livewire",
    category: "framework",
    rules: [
      // `/livewire/livewire.min.js` by default, `/livewire-3f8a23f8/...` when
      // the app hashes the prefix.
      {
        in: "asset",
        match: /\/livewire(?:-[0-9a-f]{8})?\/livewire(?:\.min)?\.js/i,
        weight: 98,
        provenance: "fixture",
      },
      {
        in: "attr",
        tag: "script",
        name: "data-update-uri",
        match: /\/livewire(?:-[0-9a-f]{8})?\/update/i,
        weight: 92,
        provenance: "fixture",
      },
      // An attribute rule, not the upstream `<[^>]{1,512}\bwire:` html pattern,
      // which costs 512 characters at every `<` and fails the linear-time gate.
      {
        in: "attr",
        name: /^wire:(?:click|model|submit|id|navigate|init|poll|snapshot)/,
        weight: 90,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "Livewire" },
      },
    ],
    implies: [laravel],
  },
  {
    name: "Statamic",
    category: "cms",
    rules: [
      {
        in: "header",
        name: "x-powered-by",
        match: /^Statamic/i,
        weight: 99,
        provenance: "fixture",
      },
    ],
    implies: [laravel],
  },
  {
    name: "Inertia.js",
    category: "framework",
    rules: [
      // `Vary: X-Inertia` is sent on every page of an Inertia app.
      {
        in: "header",
        name: "vary",
        match: /(?:^|,\s*)X-Inertia\b/i,
        weight: 85,
        provenance: "fixture",
      },
      // Inertia 2 and later: the page object sits in a script tag and the
      // attribute names the app root.
      {
        in: "attr",
        tag: "script",
        name: "data-page",
        match: /^[\w-]{1,64}$/,
        weight: 75,
        provenance: "fixture",
      },
      // Head tags the client manages carry `data-inertia`.
      {
        in: "attr",
        name: "data-inertia",
        weight: 70,
        provenance: "fixture",
      },
      // Inertia 1: the page object is the root element's attribute.
      {
        in: "attr",
        tag: "div",
        name: "data-page",
        match: /^\s*\{\s*"component"\s*:\s*"/,
        weight: 80,
        provenance: "vendor-docs",
      },
    ],
  },
  {
    name: "Symfony",
    category: "framework",
    rules: [
      // Sent while the profiler is on, which is the usual mistake on a
      // staging or forgotten dev host.
      {
        in: "header",
        name: "x-debug-token-link",
        weight: 80,
        provenance: "vendor-docs",
      },
      {
        in: "cookie",
        name: "sf_redirect",
        weight: 60,
        provenance: "vendor-docs",
      },
      {
        in: "asset",
        match: /^\/_(?:wdt|profiler)\//,
        weight: 55,
        provenance: "vendor-docs",
      },
    ],
    implies: [php],
  },
  {
    name: "CodeIgniter",
    category: "framework",
    rules: [
      {
        in: "cookie",
        name: "ci_session",
        weight: 90,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "CodeIgniter" },
      },
      {
        in: "cookie",
        name: "ci_csrf_token",
        weight: 80,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "CodeIgniter" },
      },
      {
        in: "attr",
        tag: "input",
        name: "name",
        match: /^ci_csrf_token$/,
        weight: 85,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "CodeIgniter" },
      },
      // The stock names of CodeIgniter 3 and 4. An app that renamed them
      // keeps `ci_session`, which is the stronger rule above.
      {
        in: "cookie",
        name: "csrf_cookie_name",
        weight: 70,
        provenance: "vendor-docs",
      },
      {
        in: "attr",
        tag: "input",
        name: "name",
        match: /^csrf_test_name$/,
        weight: 70,
        provenance: "vendor-docs",
      },
    ],
    implies: [php],
  },
  {
    name: "CakePHP",
    category: "framework",
    rules: [
      // The upstream key is lowercase; the framework's own session cookie is
      // `CAKEPHP`, and cookie names are case-sensitive here.
      {
        in: "cookie",
        name: /^cakephp$/i,
        weight: 90,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "CakePHP" },
      },
      {
        in: "meta",
        name: "application-name",
        match: /^CakePHP/i,
        weight: 90,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "CakePHP" },
      },
    ],
    implies: [php],
  },
  {
    name: "Yii",
    category: "framework",
    rules: [
      // Yii 2 signs `[name, token]` and serializes it, so the decoded value
      // holds `a:2:{i:0;s:5:"_csrf"`. The name alone (`_csrf`) is shared with
      // other stacks, which is why only the value shape carries weight. The
      // advanced template suffixes the name (`_csrf-frontend`).
      {
        in: "cookie",
        name: /^_csrf(?:-[a-z]{1,20})?$/,
        valueMatch: /a%3A2%3A%7Bi%3A0%3Bs%3A5%3A%22_csrf|a:2:\{i:0;s:5:"_csrf/,
        weight: 80,
        provenance: "vendor-docs",
      },
      {
        in: "meta",
        name: "csrf-param",
        match: /^_csrf(?:-[a-z]{1,20})?$/,
        weight: 70,
        provenance: "vendor-docs",
      },
      // Yii 1.
      {
        in: "cookie",
        name: "YII_CSRF_TOKEN",
        weight: 80,
        provenance: "vendor-docs",
      },
      {
        in: "attr",
        tag: "input",
        name: "name",
        match: /^YII_CSRF_TOKEN$/,
        weight: 80,
        provenance: "vendor-docs",
      },
      // `/assets/<8 hex>/yii.js`, `yii.activeForm.js`: Yii 2's published JS.
      {
        in: "asset",
        match: /\/yii(?:\.[A-Za-z]{1,20})?\.js(?:$|\?)/,
        weight: 80,
        provenance: "vendor-docs",
      },
      // The debug module's response headers.
      {
        in: "header",
        name: "x-debug-tag",
        weight: 70,
        provenance: "vendor-docs",
      },
    ],
    implies: [php],
  },
];
