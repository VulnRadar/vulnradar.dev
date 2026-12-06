import { describe, expect, it } from "vitest";
import { detect, validateTable } from "@/lib/scanner/inventory/engine";
import { frontendServiceFingerprints as TABLE } from "@/lib/scanner/inventory/fingerprints/frontend-services";
import { buildInventoryInput } from "@/lib/scanner/inventory/input";
import { assertLinear } from "../_assert-linear";
import { runModuleFixtures } from "../_fixture-harness";

const NAMES = TABLE.map((fingerprint) => fingerprint.name);

/** Run the table on a hand-built response. */
function run(
  options: {
    headers?: Record<string, string>;
    body?: string;
    url?: string;
  } = {},
) {
  const found = detect(
    buildInventoryInput(
      new Headers(options.headers),
      options.body ?? "",
      options.url ?? "https://example.test/",
    ),
    TABLE,
  );
  return new Map(found.map((detection) => [detection.name, detection]));
}

const names = (body: string, headers?: Record<string, string>) => [
  ...run({ body, headers }).keys(),
];

runModuleFixtures(TABLE, NAMES);

describe("front-end services table", () => {
  it("is sound", () => {
    expect(validateTable(TABLE)).toEqual([]);
  });

  it("keeps every regular expression linear on hostile markup", () => {
    for (const fingerprint of TABLE) {
      for (const rule of fingerprint.rules) {
        const patterns = [
          "match" in rule ? rule.match : undefined,
          "valueMatch" in rule ? rule.valueMatch : undefined,
          "name" in rule && rule.name instanceof RegExp ? rule.name : undefined,
        ];
        for (const pattern of patterns) {
          if (pattern) assertLinear(pattern);
        }
      }
    }
  });

  it("has a fixture for every product, so no rule rests on documentation alone", () => {
    for (const fingerprint of TABLE) {
      for (const rule of fingerprint.rules) {
        expect(rule.provenance, fingerprint.name).toBe("fixture");
      }
    }
  });

  it("marks no rule as taken from webappanalyzer, because none was", () => {
    for (const fingerprint of TABLE) {
      for (const rule of fingerprint.rules) expect(rule.source).toBeUndefined();
    }
  });
});

// The 35 body markers, 7 hosting headers and 6 CDN tokens of the table this
// replaced, less Gatsby, whose markers moved to cms-commerce.ts beside its
// generator tag. The names are TechIcon keys, so the set may not drift.
const LEGACY: Record<string, string> = {
  "Next.js": "framework",
  Nuxt: "framework",
  Angular: "framework",
  "Vue.js": "framework",
  SvelteKit: "framework",
  Astro: "framework",
  Remix: "framework",
  React: "framework",
  Preact: "framework",
  SolidJS: "framework",
  Qwik: "framework",
  "Ember.js": "framework",
  "Alpine.js": "framework",
  htmx: "framework",
  "Backbone.js": "framework",
  "Tailwind CSS": "library",
  Bootstrap: "library",
  jQuery: "library",
  "Stripe.js": "library",
  "Google Analytics": "library",
  "Google Tag Manager": "library",
  "Cloudflare Web Analytics": "library",
  "Cloudflare Turnstile": "library",
  Plausible: "library",
  "Fathom Analytics": "library",
  PostHog: "library",
  Segment: "library",
  Hotjar: "library",
  Mixpanel: "library",
  Sentry: "library",
  "Vercel Analytics": "library",
  Intercom: "library",
  "Google reCAPTCHA": "library",
  hCaptcha: "library",
  Vercel: "cdn",
  Netlify: "cdn",
  "Fly.io": "cdn",
  Render: "cdn",
  "GitHub Pages": "cdn",
  Heroku: "cdn",
  "bunny.net": "cdn",
  Cloudflare: "cdn",
  "Amazon CloudFront": "cdn",
  Varnish: "cdn",
  Fastly: "cdn",
  Akamai: "cdn",
  Sucuri: "cdn",
};

/** The smallest response that named each product before. */
const ONE_LINE: Record<
  string,
  { body?: string; headers?: Record<string, string> }
> = {
  "Next.js": {
    body: '<script id="__NEXT_DATA__" type="application/json">{}</script>',
  },
  Nuxt: { body: "<script>window.__NUXT__={}</script>" },
  Angular: { body: '<app-root ng-version="17.1.2"></app-root>' },
  "Vue.js": { body: '<div data-v-app=""></div>' },
  SvelteKit: { body: "<script>__sveltekit_x = {}</script>" },
  Astro: { body: '<astro-island uid="a"></astro-island>' },
  Remix: { body: "<script>window.__remixContext = {}</script>" },
  React: { body: '<div data-reactroot=""></div>' },
  Preact: { body: '<script src="/preact.min.js"></script>' },
  SolidJS: { body: "<script>window._$HY = {}</script>" },
  Qwik: { body: '<div q:container="paused"></div>' },
  "Ember.js": { body: '<div class="ember-application"></div>' },
  "Alpine.js": { body: '<div x-data="{}"></div>' },
  htmx: { body: '<button hx-get="/x">go</button>' },
  "Backbone.js": { body: '<script src="/backbone.min.js"></script>' },
  "Tailwind CSS": {
    body: '<script src="https://cdn.tailwindcss.com"></script>',
  },
  Bootstrap: { body: '<link rel="stylesheet" href="/css/bootstrap.min.css">' },
  jQuery: { body: '<script src="/js/jquery-3.7.1.min.js"></script>' },
  "Stripe.js": { body: '<script src="https://js.stripe.com/v3/"></script>' },
  "Google Analytics": {
    body: '<script src="https://www.google-analytics.com/analytics.js"></script>',
  },
  "Google Tag Manager": {
    body: '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-X"></script>',
  },
  "Cloudflare Web Analytics": {
    body: '<script src="https://static.cloudflareinsights.com/beacon.min.js"></script>',
  },
  "Cloudflare Turnstile": {
    body: '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script>',
  },
  Plausible: {
    body: '<script src="https://plausible.io/js/script.js"></script>',
  },
  "Fathom Analytics": {
    body: '<script src="https://cdn.usefathom.com/script.js"></script>',
  },
  PostHog: { body: "<script>posthog.init('phc_x')</script>" },
  Segment: {
    body: '<script src="https://cdn.segment.com/analytics.js/v1/k/analytics.min.js"></script>',
  },
  Hotjar: {
    body: '<script src="https://static.hotjar.com/c/hotjar-1.js"></script>',
  },
  Mixpanel: {
    body: '<script src="https://cdn.mxpnl.com/libs/mixpanel.js"></script>',
  },
  Sentry: { body: '<script src="/static/@sentry/browser/bundle.js"></script>' },
  "Vercel Analytics": {
    body: '<script src="/_vercel/insights/script.js"></script>',
  },
  Intercom: {
    body: '<script src="https://widget.intercom.io/widget/abc"></script>',
  },
  "Google reCAPTCHA": {
    body: '<script src="https://www.google.com/recaptcha/api.js"></script>',
  },
  hCaptcha: {
    body: '<script src="https://js.hcaptcha.com/1/api.js"></script>',
  },
  Vercel: { headers: { "x-vercel-id": "iad1::abc" } },
  Netlify: { headers: { "x-nf-request-id": "01ABC" } },
  "Fly.io": { headers: { "fly-request-id": "01ABC-iad" } },
  Render: { headers: { "x-render-origin-server": "Render" } },
  "GitHub Pages": { headers: { server: "GitHub.com" } },
  Heroku: { headers: { via: "1.1 vegur" } },
  "bunny.net": { headers: { server: "BunnyCDN-NY1-1234" } },
  Cloudflare: { headers: { server: "cloudflare" } },
  "Amazon CloudFront": {
    headers: { via: "1.1 abc.cloudfront.net (CloudFront)" },
  },
  Varnish: { headers: { via: "1.1 varnish" } },
  Fastly: { headers: { server: "Fastly" } },
  Akamai: { headers: { server: "AkamaiGHost" } },
  Sucuri: { headers: { server: "Sucuri/Cloudproxy" } },
};

describe("the names the old tables produced", () => {
  it("are exactly the 47 this table holds, with the same categories", () => {
    expect(Object.keys(LEGACY)).toHaveLength(47);
    expect(NAMES.slice().sort()).toEqual(Object.keys(LEGACY).sort());
    for (const fingerprint of TABLE) {
      expect(fingerprint.category, fingerprint.name).toBe(
        LEGACY[fingerprint.name],
      );
    }
  });

  for (const [name, input] of Object.entries(ONE_LINE)) {
    it(`${name} is still detected from one line, and plain rather than likely`, () => {
      const found = run(input).get(name);
      expect(found, name).toBeDefined();
      expect(found?.category).toBe(LEGACY[name]);
      expect(found?.confidence).toBeGreaterThanOrEqual(60);
    });
  }

  it("covers every name", () => {
    expect(Object.keys(ONE_LINE).sort()).toEqual(Object.keys(LEGACY).sort());
  });
});

describe("Angular", () => {
  const angular = (version: string) =>
    run({ body: `<app-root ng-version="${version}"></app-root>` }).get(
      "Angular",
    );

  it("reads 17.1.2 as an exact version", () => {
    expect(angular("17.1.2")).toMatchObject({
      version: "17.1.2",
      versionKind: "exact",
    });
    expect(angular("17.1.2")?.confidence).toBeGreaterThanOrEqual(99);
  });

  it("reads a release candidate as a prerelease and a bare major as a major", () => {
    expect(angular("17.0.0-rc.1")).toMatchObject({
      version: "17.0.0",
      versionKind: "prerelease",
    });
    expect(angular("17")).toMatchObject({
      version: "17",
      versionKind: "major",
    });
  });

  it("is still named without a version by its scoped-style attributes", () => {
    const found = run({ body: "<div _nghost-ng-c1 _ngcontent-ng-c1></div>" });
    expect(found.get("Angular")?.version).toBeUndefined();
    expect(found.get("Angular")?.confidence).toBeGreaterThanOrEqual(90);
  });

  it("does not take a version from anything but ng-version", () => {
    expect(
      run({
        body: '<app-root data-version="17.1.2" _nghost-x></app-root>',
      }).get("Angular")?.version,
    ).toBeUndefined();
    expect(angular("not-a-version")?.version).toBeUndefined();
  });
});

describe("implications", () => {
  it("Next.js implies React and Nuxt implies Vue.js, at the wrapper's confidence", () => {
    const next = run({ body: '<script id="__NEXT_DATA__">{}</script>' });
    expect(next.get("React")?.evidence).toContain("implied by Next.js");
    expect(next.get("React")?.confidence).toBe(next.get("Next.js")?.confidence);
    const nuxt = run({ body: "<script>window.__NUXT__={}</script>" });
    expect(nuxt.get("Vue.js")?.evidence).toContain("implied by Nuxt");
  });

  it("does not run the other way", () => {
    expect(names('<div data-reactroot=""></div>')).not.toContain("Next.js");
    expect(names('<div data-v-app=""></div>')).not.toContain("Nuxt");
  });

  it("lists the base library once, with its own evidence added", () => {
    const found = run({
      body: '<script id="__NEXT_DATA__">{}</script><div data-reactroot=""></div>',
    });
    expect(found.get("React")?.evidence).toEqual(
      expect.arrayContaining([
        "attribute div data-reactroot",
        "implied by Next.js",
      ]),
    );
  });

  it("gives a weak wrapper signal a weak base row, not a certain one", () => {
    const weak = run({ body: "<p>Next.js uses /_next/static/ for assets</p>" });
    expect(weak.get("Next.js")?.confidence).toBe(80);
    expect(weak.get("React")?.confidence).toBe(80);
  });
});

describe("Next.js X-Powered-By", () => {
  it.each([
    ["Next.js", undefined],
    ["NextJS", undefined],
    ["Next.js 14.1.0", "14.1.0"],
  ])("%s names Next.js, and React with it", (value, version) => {
    const found = run({ headers: { "x-powered-by": value } });
    expect(found.get("Next.js")).toMatchObject({
      category: "framework",
      confidence: 99,
    });
    expect(found.get("Next.js")?.version).toBe(version);
    expect(found.get("React")?.evidence).toContain("implied by Next.js");
  });
});

describe("Cloudflare", () => {
  it("is named by the Server header and by cf-ray alone", () => {
    expect(
      run({ headers: { server: "cloudflare" } }).get("Cloudflare"),
    ).toMatchObject({ confidence: 99 });
    expect(
      run({ headers: { "cf-ray": "abc-LHR" } }).get("Cloudflare"),
    ).toMatchObject({ confidence: 97 });
  });

  it("is not the same row as Cloudflare Web Analytics", () => {
    const found = run({
      body: '<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon=\'{"token":"x"}\'></script>',
    });
    expect(found.has("Cloudflare Web Analytics")).toBe(true);
    expect(found.has("Cloudflare")).toBe(false);
  });
});

describe("hosting platforms read from a header", () => {
  it("lists GitHub Pages for the value it sends and not for one that mentions it", () => {
    for (const server of [
      "github.com.evil.example",
      "notgithub.com",
      "nginx (proxy for github.com)",
    ]) {
      expect(run({ headers: { server } }).has("GitHub Pages"), server).toBe(
        false,
      );
    }
  });

  it("does not take a Heroku, bunny.net or CloudFront name from the wrong header", () => {
    expect(run({ headers: { server: "vegur" } }).has("Heroku")).toBe(false);
    expect(run({ headers: { via: "BunnyCDN" } }).has("bunny.net")).toBe(false);
    expect(run({ headers: { "x-cache": "Hit from cloudfront" } }).size).toBe(0);
  });
});

interface HostCase {
  name: string;
  host: string;
  /** The host the rule is keyed on: `host`, or the vendor's domain when any subdomain counts. */
  ruleHost: string;
  path: string;
}

const HOSTS: HostCase[] = [
  {
    name: "Tailwind CSS",
    host: "cdn.tailwindcss.com",
    ruleHost: "cdn.tailwindcss.com",
    path: "",
  },
  {
    name: "Bootstrap",
    host: "cdn.jsdelivr.net",
    ruleHost: "cdn.jsdelivr.net",
    path: "/npm/bootstrap@5.3.3/",
  },
  {
    name: "Stripe.js",
    host: "js.stripe.com",
    ruleHost: "js.stripe.com",
    path: "/v3/",
  },
  {
    name: "Google Analytics",
    host: "www.google-analytics.com",
    ruleHost: "google-analytics.com",
    path: "/analytics.js",
  },
  {
    name: "Google Analytics",
    host: "www.googletagmanager.com",
    ruleHost: "googletagmanager.com",
    path: "/gtag/js?id=G-ABC123",
  },
  {
    name: "Google Tag Manager",
    host: "www.googletagmanager.com",
    ruleHost: "googletagmanager.com",
    path: "/gtm.js?id=GTM-ABC123",
  },
  {
    name: "Cloudflare Web Analytics",
    host: "static.cloudflareinsights.com",
    ruleHost: "static.cloudflareinsights.com",
    path: "/beacon.min.js",
  },
  {
    name: "Cloudflare Turnstile",
    host: "challenges.cloudflare.com",
    ruleHost: "challenges.cloudflare.com",
    path: "/turnstile/v0/api.js",
  },
  {
    name: "Plausible",
    host: "plausible.io",
    ruleHost: "plausible.io",
    path: "/js/script.js",
  },
  {
    name: "Fathom Analytics",
    host: "cdn.usefathom.com",
    ruleHost: "cdn.usefathom.com",
    path: "/script.js",
  },
  {
    name: "PostHog",
    host: "app.posthog.com",
    ruleHost: "app.posthog.com",
    path: "/static/array.js",
  },
  {
    name: "Segment",
    host: "cdn.segment.com",
    ruleHost: "cdn.segment.com",
    path: "/analytics.js/v1/KEY/analytics.min.js",
  },
  {
    name: "Hotjar",
    host: "static.hotjar.com",
    ruleHost: "static.hotjar.com",
    path: "/c/hotjar-123.js",
  },
  {
    name: "Mixpanel",
    host: "cdn.mxpnl.com",
    ruleHost: "cdn.mxpnl.com",
    path: "/libs/mixpanel-2-latest.min.js",
  },
  {
    name: "Sentry",
    host: "browser.sentry-cdn.com",
    ruleHost: "browser.sentry-cdn.com",
    path: "/7.0.0/bundle.min.js",
  },
  {
    name: "Vercel Analytics",
    host: "va.vercel-scripts.com",
    ruleHost: "va.vercel-scripts.com",
    path: "/v1/script.debug.js",
  },
  {
    name: "Intercom",
    host: "widget.intercom.io",
    ruleHost: "widget.intercom.io",
    path: "/widget/abc123",
  },
  {
    name: "Intercom",
    host: "js.intercomcdn.com",
    ruleHost: "js.intercomcdn.com",
    path: "/shim.latest.js",
  },
  {
    name: "Google reCAPTCHA",
    host: "www.gstatic.com",
    ruleHost: "gstatic.com",
    path: "/recaptcha/releases/abc/recaptcha__en.js",
  },
  {
    name: "hCaptcha",
    host: "js.hcaptcha.com",
    ruleHost: "hcaptcha.com",
    path: "/1/api.js",
  },
];

// The page is the scanned site's own markup, so the site chooses what its
// inventory says. A vendor is named for the host a URL loads from, not for
// the vendor's name appearing as text somewhere in the page.
describe("a vendor is read from the URL's host, not from text", () => {
  for (const c of HOSTS) {
    const label = `${c.name} (${c.host}${c.path})`;
    const url = `${c.host}${c.path}`;

    it(`${label}: a script loaded from the host is listed`, () => {
      expect(names(`<script src="https://${url}"></script>`)).toContain(c.name);
    });

    it(`${label}: an unquoted src, as minifiers write it, is listed`, () => {
      expect(names(`<script src=https://${url} defer></script>`)).toContain(
        c.name,
      );
    });

    it(`${label}: the URL in an inline loader snippet is listed`, () => {
      expect(names(`<script>s.src='https://${url}'+k;</script>`)).toContain(
        c.name,
      );
      expect(names(`<script>s.src="//${url}"+k;</script>`)).toContain(c.name);
    });

    it(`${label}: a JSON-escaped URL is listed`, () => {
      const escaped = `https://${url}`.replace(/[\\/]/g, "\\$&");
      expect(
        names(`<script>self.__next_f.push(["${escaped}"])</script>`),
      ).toContain(c.name);
    });

    // A <link> and not a <script>: Bootstrap and reCAPTCHA are also named by a
    // file name on any host, which is a path signal and not under test here.
    it(`${label}: a host that continues past the vendor's name is not listed`, () => {
      const spoof = `${c.ruleHost}.evil.example${c.path}`;
      expect(
        names(`<link rel="preload" as="script" href="https://${spoof}">`),
      ).not.toContain(c.name);
      expect(names(`<script>s.src='https://${spoof}'</script>`)).not.toContain(
        c.name,
      );
    });

    it(`${label}: a host that only ends in the vendor's name is not listed`, () => {
      const spoof = `evil${c.ruleHost}${c.path}`;
      expect(
        names(`<link rel="preload" as="script" href="https://${spoof}">`),
      ).not.toContain(c.name);
      expect(names(`<script>s.src='https://${spoof}'</script>`)).not.toContain(
        c.name,
      );
    });

    it(`${label}: the vendor's host as user info before another host is not listed`, () => {
      const spoof = `${c.host}@evil.example${c.path}`;
      expect(
        names(`<link rel="preload" as="script" href="https://${spoof}">`),
      ).not.toContain(c.name);
      expect(names(`<script>s.src='https://${spoof}'</script>`)).not.toContain(
        c.name,
      );
    });

    it(`${label}: the name in another URL's query string or in prose is not listed`, () => {
      expect(
        names(`<a href="https://evil.example/?${url}">x</a>`),
      ).not.toContain(c.name);
      expect(
        names(`<a href="https://evil.example/?u=https://${url}">x</a>`),
      ).not.toContain(c.name);
      expect(names(`<p>We stopped using ${url}.</p>`)).not.toContain(c.name);
      expect(names(`<p>We stopped using "https://${url}".</p>`)).toContain(
        c.name,
      );
    });
  }

  it("keeps a port on the vendor's host", () => {
    expect(
      names('<script src="https://plausible.io:443/js/script.js">'),
    ).toContain("Plausible");
  });

  it("the markers that were never host based match the page anywhere", () => {
    const listed = names(
      `<script>posthog.init('phc_x')</script>
       <script src="/static/@sentry/browser/bundle.js"></script>
       <script src="/_vercel/insights/script.js"></script>
       <script src="/assets/bootstrap.bundle.min.js"></script>
       <script src="https://www.google.com/recaptcha/api.js"></script>`,
    );
    expect(listed).toEqual(
      expect.arrayContaining([
        "PostHog",
        "Sentry",
        "Vercel Analytics",
        "Bootstrap",
        "Google reCAPTCHA",
      ]),
    );
  });
});

describe("reading a hostile page", () => {
  // Every pattern here runs once over a body of up to 1 MiB that the scanned
  // site controls. The shapes are the ones inventory-perf.test.ts holds the
  // pipeline to, plus URL-shaped runs for the host patterns.
  const SHAPES: Record<string, string> = {
    quoteSlashRun: '"//a.'.repeat(100_000),
    hostWithoutDot: `"//${"a".repeat(1_000_000)}`,
    labelRun: `"//${"a.".repeat(500_000)}`,
    escapedSlashes: '"https:\\/\\/a.b\\/'.repeat(70_000),
    slashRun: "/".repeat(1_000_000),
    unterminatedTags: '<script src="'.repeat(60_000),
    ngVersionRun: "ng-version=".repeat(90_000),
  };
  for (const [shape, body] of Object.entries(SHAPES)) {
    it(`is not slowed by: ${shape}`, () => {
      const started = Date.now();
      names(body);
      expect(Date.now() - started).toBeLessThan(2_000);
    });
  }

  it("reads a 1 MiB page of ordinary markup in well under a second", () => {
    const row =
      '<div class="row" data-id="1"><a href="/items/1">item</a> <img src="/i/1.png" alt="x"> "text" //comment</div>\n';
    const body = row.repeat(Math.ceil(1_048_576 / row.length));
    const started = Date.now();
    names(body);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("never puts a cookie value or a query string in the evidence", () => {
    const found = detect(
      buildInventoryInput(
        new Headers([
          ["set-cookie", "session=SECRETVALUE123; path=/"],
          ["server", "cloudflare"],
        ]),
        '<script src="https://static.hotjar.com/c/hotjar-1.js?token=QUERYSECRET"></script>',
        "https://example.test/",
      ),
      TABLE,
    );
    const text = JSON.stringify(found);
    expect(text).not.toContain("SECRETVALUE123");
    expect(text).not.toContain("QUERYSECRET");
    expect(found.map((d) => d.name)).toEqual(
      expect.arrayContaining(["Hotjar", "Cloudflare"]),
    );
  });
});
