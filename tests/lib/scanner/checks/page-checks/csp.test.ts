import { describe, expect, it } from "vitest";
import { buildPageContext } from "@/lib/scanner/page-context";
import { cspChecks } from "@/lib/scanner/checks/page-checks/csp";
import { runPageCheckTests, type PageCheckFixtures } from "./_test-harness";

const fixtures: PageCheckFixtures = {
  "page-csp-script-src-bypass-host": [
    {
      description: "a CDN that serves arbitrary published packages",
      headers: {
        "content-security-policy":
          "default-src 'self'; script-src 'self' cdnjs.cloudflare.com",
      },
      expect: "fire",
      evidenceIncludes: "cdnjs.cloudflare.com",
    },
    {
      description: "strict-dynamic makes the whole host list inert",
      headers: {
        "content-security-policy":
          "script-src 'self' 'strict-dynamic' 'nonce-EDNnf03nceIOfn39fn3e9h3sdfa' https://cdnjs.cloudflare.com",
      },
      expect: "skip",
    },
    {
      description: "the same host in img-src, which is not a script sink",
      headers: {
        "content-security-policy":
          "default-src 'self'; script-src 'self'; img-src https://ajax.googleapis.com",
      },
      expect: "skip",
    },
    {
      description: "a path-scoped source pins the allowlist to one directory",
      headers: {
        "content-security-policy":
          "script-src 'self' https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/",
      },
      expect: "skip",
    },
    {
      description: "a host nobody can publish to",
      headers: {
        "content-security-policy": "script-src 'self' https://js.stripe.com",
      },
      expect: "skip",
    },
  ],

  "page-csp-nonce-low-entropy": [
    {
      description:
        "the template never rendered, so every visitor gets the same literal",
      headers: {
        "content-security-policy": "script-src 'nonce-{{cspNonce}}'",
      },
      expect: "fire",
      evidenceIncludes: "not a per-response random value",
    },
    {
      description: "a nonce short enough to guess",
      headers: { "content-security-policy": "script-src 'nonce-abc123'" },
      expect: "fire",
    },
    {
      description: "a real per-response nonce",
      headers: {
        "content-security-policy":
          "script-src 'nonce-EDNnf03nceIOfn39fn3e9h3sdfa'",
      },
      expect: "skip",
    },
    {
      description: "a hash is not a nonce and must not be read as one",
      headers: {
        "content-security-policy":
          "script-src 'sha256-B2yPHKaXnvFWtRChIbabYmUBFZdVfKKXHbWtWidDVF8='",
      },
      expect: "skip",
    },
  ],

  "page-meta-csp-directive-ignored": [
    {
      description: "frame-ancestors in a meta tag, which browsers drop",
      body: '<meta http-equiv="Content-Security-Policy" content="frame-ancestors \'none\'">',
      expect: "fire",
      evidenceIncludes: "frame-ancestors",
    },
    {
      description: "the same meta alongside a real header, which is enforced",
      headers: {
        "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
      },
      body: '<meta http-equiv="Content-Security-Policy" content="frame-ancestors \'none\'">',
      expect: "skip",
    },
    {
      description: "default-src IS honoured in a meta tag",
      body: '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'">',
      expect: "skip",
    },
  ],

  "page-meta-x-frame-options-ignored": [
    {
      description: "the meta form, which has never worked in any browser",
      body: '<meta http-equiv="X-Frame-Options" content="DENY">',
      expect: "fire",
      evidenceIncludes: "X-Frame-Options",
    },
    {
      description: "the meta tag beside a real header",
      headers: { "x-frame-options": "DENY" },
      body: '<meta http-equiv="X-Frame-Options" content="DENY">',
      expect: "skip",
    },
    {
      description: "the meta tag beside an enforced frame-ancestors",
      headers: { "content-security-policy": "frame-ancestors 'none'" },
      body: '<meta http-equiv="X-Frame-Options" content="SAMEORIGIN">',
      expect: "skip",
    },
    {
      description:
        "no meta tag at all is clickjack-missing's job, not this one",
      body: "<p>hello</p>",
      expect: "skip",
    },
  ],

  "page-csp-unsafe-inline-effective": [
    {
      description: "unsafe-inline with no nonce or hash",
      headers: {
        "content-security-policy": "script-src 'self' 'unsafe-inline'",
      },
      expect: "fire",
      evidenceIncludes: "unsafe-inline",
    },
    {
      description: "unsafe-inline alongside a nonce",
      headers: {
        "content-security-policy":
          "script-src 'self' 'unsafe-inline' 'nonce-abc123'",
      },
      expect: "skip",
    },
    {
      description: "no unsafe-inline at all",
      headers: { "content-security-policy": "script-src 'self'" },
      expect: "skip",
    },
    {
      description: "report-only policy is not enforced",
      headers: {
        "content-security-policy-report-only": "script-src 'unsafe-inline'",
      },
      expect: "skip",
    },
  ],
  "page-csp-unsafe-eval-effective": [
    {
      description: "unsafe-eval present",
      headers: {
        "content-security-policy": "script-src 'self' 'unsafe-eval'",
      },
      expect: "fire",
      evidenceIncludes: "unsafe-eval",
    },
    {
      description: "no unsafe-eval",
      headers: { "content-security-policy": "script-src 'self'" },
      expect: "skip",
    },
  ],
  "page-csp-wildcard-host-source": [
    {
      description: "wildcard script-src",
      headers: { "content-security-policy": "script-src *" },
      expect: "fire",
      evidenceIncludes: "script-src",
    },
    {
      description: "wildcard subdomain source",
      headers: { "content-security-policy": "script-src *.example.com" },
      expect: "fire",
    },
    {
      description: "specific host, no wildcard",
      headers: {
        "content-security-policy": "script-src 'self' https://cdn.example.com",
      },
      expect: "skip",
    },
  ],
  "page-csp-object-src-unrestricted": [
    {
      description: "object-src not set and no default-src fallback",
      headers: { "content-security-policy": "script-src 'self'" },
      expect: "fire",
    },
    {
      description: "default-src 'none' covers object-src",
      headers: { "content-security-policy": "default-src 'none'" },
      expect: "skip",
    },
    {
      description: "object-src explicitly 'none'",
      headers: {
        "content-security-policy": "script-src 'self'; object-src 'none'",
      },
      expect: "skip",
    },
    {
      // csp-no-default-src is the one finding such a policy gets.
      description: "a frame-ancestors-only policy is not a content policy",
      headers: { "content-security-policy": "frame-ancestors 'none'" },
      expect: "skip",
    },
    {
      description: "no fetch directive among several others",
      headers: {
        "content-security-policy":
          "frame-ancestors 'self'; base-uri 'self'; upgrade-insecure-requests",
      },
      expect: "skip",
    },
    {
      description: "a fetch directive in the second of two joined CSP headers",
      headers: {
        "content-security-policy": "frame-ancestors 'none', script-src 'self'",
      },
      expect: "fire",
    },
  ],
  "page-csp-http-source-on-https-page": [
    {
      description: "script-src allows an http:// origin on an https page",
      url: "https://example.com/",
      headers: {
        "content-security-policy": "script-src 'self' http://insecure.example",
      },
      expect: "fire",
      evidenceIncludes: "http",
    },
    {
      description: "all sources are https",
      url: "https://example.com/",
      headers: {
        "content-security-policy": "script-src 'self' https://cdn.example.com",
      },
      expect: "skip",
    },
  ],
  "page-clickjacking-xfo-csp-contradiction": [
    {
      description:
        "X-Frame-Options: DENY contradicted by a permissive frame-ancestors",
      headers: {
        "x-frame-options": "DENY",
        "content-security-policy": "frame-ancestors https://embed.example.net",
      },
      expect: "fire",
      evidenceIncludes: "deny",
    },
    {
      description:
        "X-Frame-Options: SAMEORIGIN with a wildcard frame-ancestors",
      headers: {
        "x-frame-options": "SAMEORIGIN",
        "content-security-policy": "frame-ancestors *",
      },
      expect: "fire",
    },
    {
      description: "X-Frame-Options: DENY and frame-ancestors 'none' agree",
      headers: {
        "x-frame-options": "DENY",
        "content-security-policy": "frame-ancestors 'none'",
      },
      expect: "skip",
    },
    {
      // Only the literal token 'self' used to count as same-origin, so
      // writing the page's own origin out in full -- which plenty of
      // policies do, alongside 'self' or instead of it -- was reported as a
      // high-severity contradiction of SAMEORIGIN. It is the same policy.
      description:
        "frame-ancestors naming the page's own origin explicitly is the same policy as SAMEORIGIN, not a contradiction",
      url: "https://example.com/",
      headers: {
        "x-frame-options": "SAMEORIGIN",
        "content-security-policy": "frame-ancestors 'self' https://example.com",
      },
      expect: "skip",
    },
    {
      description:
        "X-Frame-Options: SAMEORIGIN and frame-ancestors 'self' agree",
      headers: {
        "x-frame-options": "SAMEORIGIN",
        "content-security-policy": "frame-ancestors 'self'",
      },
      expect: "skip",
    },
    {
      description: "no X-Frame-Options header present",
      headers: {
        "content-security-policy": "frame-ancestors *",
      },
      expect: "skip",
    },
  ],
  "page-csp-frame-ancestors-wildcard": [
    {
      description: "frame-ancestors allows any host",
      headers: { "content-security-policy": "frame-ancestors *" },
      expect: "fire",
      evidenceIncludes: "frame-ancestors",
    },
    {
      description: "frame-ancestors allows a wildcard subdomain",
      headers: {
        "content-security-policy": "frame-ancestors *.example.com",
      },
      expect: "fire",
    },
    {
      description: "frame-ancestors restricted to self",
      headers: { "content-security-policy": "frame-ancestors 'self'" },
      expect: "skip",
    },
    {
      description: "no frame-ancestors directive set",
      headers: { "content-security-policy": "script-src 'self'" },
      expect: "skip",
    },
  ],
};

describe("page-checks/csp", () => {
  runPageCheckTests(cspChecks, fixtures);
});

describe("page-clickjacking-xfo-csp-contradiction severity", () => {
  const check = cspChecks.find(
    (c) => c.id === "page-clickjacking-xfo-csp-contradiction",
  )!;
  const severityFor = (xfo: string, csp: string) => {
    const ctx = buildPageContext(
      "https://example.com/",
      new Headers({
        "x-frame-options": xfo,
        "content-security-policy": csp,
      }),
      "",
    );
    const hit = check.run(ctx);
    return (Array.isArray(hit) ? hit[0] : hit)?.severity;
  };

  it("is info for SAMEORIGIN plus named https partner origins", () => {
    expect(
      severityFor(
        "SAMEORIGIN",
        "frame-ancestors 'self' https://a.example.net https://b.example.org:8443",
      ),
    ).toBe("info");
  });

  it("is low for DENY plus a wildcard", () => {
    expect(severityFor("DENY", "frame-ancestors *")).toBe("low");
  });

  it("is low when any source is a wildcard host, bare scheme or http origin", () => {
    expect(
      severityFor("SAMEORIGIN", "frame-ancestors https://a.example.net *"),
    ).toBe("low");
    expect(
      severityFor("SAMEORIGIN", "frame-ancestors https://*.example.net"),
    ).toBe("low");
    expect(severityFor("SAMEORIGIN", "frame-ancestors https:")).toBe("low");
    expect(
      severityFor("SAMEORIGIN", "frame-ancestors http://a.example.net"),
    ).toBe("low");
  });
});
