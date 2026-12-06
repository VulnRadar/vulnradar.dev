import type { Fingerprint } from "../types";

/**
 * Server-side frameworks and the platforms they run on, read from response
 * headers and cookie names. None of these finds a version in a page body:
 * the versions that exist here (`X-AspNet-Version`, `X-AspNetMvc-Version`)
 * come from headers.
 *
 * Python, which Django implies, is defined in servers.ts with the other
 * runtime tokens.
 */

const RAILS = [{ name: "Ruby on Rails", category: "framework" }] as const;

export const BACKEND_FRAMEWORK_FINGERPRINTS: readonly Fingerprint[] = [
  {
    name: "ASP.NET",
    category: "framework",
    rules: [
      {
        // The version here is the CLR's (4.0.30319), as it has always been
        // reported; it is shown, and no lookup maps ASP.NET.
        in: "header",
        name: "x-aspnet-version",
        match: /^(\d+(?:\.\d+)*)/,
        version: { group: 1 },
        weight: 99,
        provenance: "fixture",
      },
      {
        in: "header",
        name: "x-powered-by",
        match: /(?:^|[^\w.-])ASP\.NET(?![\w-])/i,
        weight: 99,
        provenance: "fixture",
      },
      {
        in: "cookie",
        name: "ASP.NET_SessionId",
        weight: 98,
        provenance: "fixture",
      },
    ],
  },
  {
    name: "ASP.NET MVC",
    category: "framework",
    implies: [{ name: "ASP.NET", category: "framework" }],
    rules: [
      {
        in: "header",
        name: "x-aspnetmvc-version",
        match: /^(\d+(?:\.\d+)*)/,
        // MVC releases are two numbers (5.3), which is a whole release.
        version: { group: 1, minComponents: 2 },
        weight: 99,
        provenance: "fixture",
      },
    ],
  },
  {
    name: "Azure App Service (ARR)",
    // Where the site is hosted, which the inventory files under "cdn" with
    // Vercel and Netlify.
    category: "cdn",
    rules: [
      {
        // Also set by Application Request Routing on a self-run IIS farm, so
        // alone it stays below the certain line.
        in: "cookie",
        name: /^ARRAffinity(?:SameSite)?$/,
        weight: 65,
        provenance: "fixture",
      },
    ],
  },
  {
    name: "Java",
    category: "runtime",
    // Every servlet container sets it, so it names the platform and nothing
    // narrower (not Tomcat, not Spring).
    rules: [
      { in: "cookie", name: "JSESSIONID", weight: 92, provenance: "fixture" },
    ],
  },
  {
    name: "Servlet",
    category: "runtime",
    rules: [
      {
        in: "header",
        name: "x-powered-by",
        match: /(?<![\w.-])Servlet(?:\/(\d+(?:\.\d+)*))?(?![\w-])/i,
        version: { group: 1, minComponents: 2 },
        weight: 95,
        provenance: "fixture",
      },
    ],
  },
  {
    name: "Ruby on Rails",
    category: "framework",
    rules: [
      {
        in: "meta",
        name: "csrf-param",
        match: /^authenticity_token$/,
        weight: 80,
        provenance: "fixture",
      },
      {
        // Rack::Runtime, so Sinatra sets it too: a hint, never enough alone.
        in: "header",
        name: "x-runtime",
        match: /^\d+\.\d+$/,
        weight: 35,
        provenance: "fixture",
      },
    ],
  },
  {
    name: "Redmine",
    category: "application",
    implies: RAILS,
    rules: [
      {
        in: "cookie",
        name: "_redmine_session",
        weight: 98,
        provenance: "fixture",
      },
    ],
  },
  {
    name: "Django",
    category: "framework",
    implies: [{ name: "Python", category: "runtime" }],
    rules: [
      {
        // Django's documented default for CSRF_COOKIE_NAME. Other stacks
        // borrow the name, and a marketing site on Django sent neither this
        // nor the form field, so it is weak alone.
        in: "cookie",
        name: "csrftoken",
        weight: 60,
        provenance: "vendor-docs",
      },
      {
        in: "attr",
        tag: "input",
        name: "name",
        match: /^csrfmiddlewaretoken$/,
        weight: 80,
        provenance: "vendor-docs",
      },
    ],
  },
  {
    name: "Express",
    category: "framework",
    rules: [
      {
        in: "header",
        name: "x-powered-by",
        // Not anchored: X-Powered-By can list several products ("PHP/8.1, Express").
        match: /(?<![\w.-])Express(?![\w-])/i,
        weight: 99,
        provenance: "fixture",
      },
      {
        // express-session's default cookie name.
        in: "cookie",
        name: "connect.sid",
        weight: 80,
        provenance: "fixture",
      },
    ],
  },
  {
    // The page-body markers for Next.js live in frontend-services.ts; this
    // entry is the header only, and the index merges the two by name.
    name: "Next.js",
    category: "framework",
    rules: [
      {
        in: "header",
        name: "x-powered-by",
        match: /(?<![\w.-])Next\.?js(?:[\s/]+(\d+(?:\.\d+)*))?(?![\w-])/i,
        version: { group: 1 },
        weight: 99,
        provenance: "fixture",
      },
    ],
  },
];
