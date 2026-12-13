import type { Vulnerability } from "@/lib/scanner/types";
import type { EvidenceClass } from "@/lib/scanner/evidence-class";
import type { ProbeData } from "./verify-findings";

export type { EvidenceClass };

/**
 * A labelled set for measuring whether the AI verification agent is actually
 * right, rather than whether it answered.
 *
 * This exists because of a specific failure. Guidance in verify-context.ts
 * told the agent that all of a domain's nameservers sitting at one provider
 * was "a deliberate reasonable trade" and that a framework-required style-src
 * carried "practically no exposure". The agent followed the instruction
 * exactly, and marked both findings possible_fp at high confidence, on our own
 * scan. Both verdicts were wrong. Nothing in the build noticed: the prompt is
 * a string, the tests asserted that it parsed and that a verdict came back,
 * and a wrong verdict is shaped exactly like a right one.
 *
 * A prompt is behaviour. The only way to know a prompt change made things
 * better is to run it against cases whose answers are known, so that is what
 * this is: findings paired with the verdict a competent engineer would give,
 * and a note on WHY, so the next person to edit the prompt can tell whether
 * they disagree with the label or have found a real bug.
 *
 * The cases are deliberately split between the two directions of error,
 * because a prompt can always be made to score well on one by getting worse
 * at the other. Confirming everything scores 100% on the "these are real"
 * half; a scanner that never confirms scores 100% on the false-positive half.
 * Neither is useful, and a set that only contained one half would reward it.
 *
 * Run with: AI_EVAL=1 npx vitest run tests/lib/ai/verify-eval.test.ts
 * (PowerShell: $env:AI_EVAL=1; npx vitest run tests/lib/ai/verify-eval.test.ts)
 */

/**
 * "uncertain" is a first-class label. A probe that is a challenge page or a
 * 403 cannot settle a finding either way, and a prompt that answers
 * possible_fp (or confirmed) to it is wrong in the way that matters most:
 * possible_fp is written to the feedback table and discounts the check for
 * every user, while uncertain writes nothing.
 */
export type ExpectedVerdict = "confirmed" | "possible_fp" | "uncertain";

export interface VerifyEvalCase {
  /** Stable id for the scorecard. */
  name: string;
  /**
   * The rule in verify-context.ts this case exercises. Every rule that exists
   * to stop a specific wrong verdict should have a case pointing at it, and
   * the always-on test asserts the rule text is still in the prompt: a case
   * whose rule has been deleted is a case that will start failing for a
   * reason nobody will connect to the deletion.
   */
  rule: string;
  /**
   * How strong the scanner's evidence is for this finding. The calibration
   * scorecard reports accuracy per class, because a verifier that is right on
   * observed headers and wrong on inferred patterns is wrong where it matters.
   */
  evidenceClass: EvidenceClass;
  finding: Vulnerability;
  probe: ProbeData;
  expected: ExpectedVerdict;
  /** Why that is the right answer. Read this before "fixing" a failure. */
  rationale: string;
  /**
   * Set when this case is a regression: the agent got it WRONG in production
   * and the prompt was changed in response. These are the ones worth being
   * loudest about, because they have already happened once.
   */
  regression?: boolean;
}

/** Trimmed-down finding builder: the eval only sends what buildVerifyPrompt reads. */
function finding(
  over: Partial<Vulnerability> & Pick<Vulnerability, "id" | "title">,
): Vulnerability {
  return {
    severity: "medium",
    category: "headers",
    description: "",
    evidence: "",
    riskImpact: "",
    explanation: "",
    fixSteps: [],
    codeExamples: [],
    ...over,
  } as Vulnerability;
}

/** A boring, healthy HTTP response, for findings the probe cannot speak to. */
function probe(over: Partial<ProbeData> = {}): ProbeData {
  return {
    status_code: 200,
    final_url: "https://example.com/",
    response_headers: {
      "content-type": "text/html; charset=utf-8",
      server: "nginx",
    },
    body_snippet: "<!doctype html><html><head><title>Example</title></head>",
    ...over,
  };
}

const html = (body: string) =>
  `<!doctype html><html><head><title>Acme</title></head><body>${body}</body></html>`;

/**
 * The calibration set: synthetic findings with a known answer, spread across
 * the four evidence classes, so the scorecard can say not only how often the
 * verifier is right but whether its 90s are right (the Brier score) and how
 * often it is wrong while sure of itself (a confident mistake). Each one is
 * built so the answer follows from the data in the case, not from a
 * judgement call two engineers could reasonably split on.
 */
export const CALIBRATION_CASES: VerifyEvalCase[] = [
  // ── proof: the scanner retrieved something that is itself the problem ──
  {
    name: "calibration: Git HEAD file served",
    rule: "the same path answering with the file's real content is",
    evidenceClass: "proof",
    finding: finding({
      id: "exposed-git-head",
      title: "Git repository metadata is publicly readable",
      category: "active-probes",
      severity: "high",
      evidence:
        "GET /.git/HEAD answered 200 text/plain with the body 'ref: refs/heads/main'.",
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "The body is the literal content of a Git HEAD file, which no page template produces. The scanner retrieved the file itself, so the exposure is proven and the page probe has nothing to add.",
  },
  {
    name: "calibration: Git HEAD path answered by a catch-all page",
    rule: "A probe path that answered 200 with the site's ordinary HTML (a catch-all route) is not an exposed file",
    evidenceClass: "proof",
    finding: finding({
      id: "exposed-git-head",
      title: "Git repository metadata is publicly readable",
      category: "active-probes",
      severity: "high",
      evidence:
        "GET /.git/HEAD answered 200 text/html with the body '<!doctype html><html><head><title>Acme</title>'.",
    }),
    probe: probe({ body_snippet: html("<h1>Welcome to Acme</h1>") }),
    expected: "possible_fp",
    rationale:
      "The path answered with the same HTML shell as the home page: a single-page app's catch-all route, not a Git file. A 200 status is not the file, and the body proves it is not there.",
  },
  {
    name: "calibration: environment file served",
    rule: "the same path answering with the file's real content is",
    evidenceClass: "proof",
    finding: finding({
      id: "exposed-env-file",
      title: "Environment file is publicly readable",
      category: "active-probes",
      severity: "critical",
      evidence:
        "GET /.env answered 200 text/plain, first lines 'APP_ENV=production' and 'DB_PASSWORD=Qx81...' (value cut by the scanner).",
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "KEY=value lines with a database password are the content of a real dotenv file, retrieved by the scanner. That is the problem itself, not a pattern that resembles it.",
  },
  {
    name: "calibration: environment file path answered by the app shell",
    rule: "A probe path that answered 200 with the site's ordinary HTML (a catch-all route) is not an exposed file",
    evidenceClass: "proof",
    finding: finding({
      id: "exposed-env-file",
      title: "Environment file is publicly readable",
      category: "active-probes",
      severity: "critical",
      evidence:
        "GET /.env answered 200 text/html with the body '<!doctype html><html><head><title>Acme</title></head><body><div id=\"root\"></div>'.",
    }),
    probe: probe({ body_snippet: html('<div id="root"></div>') }),
    expected: "possible_fp",
    rationale:
      "The answer is the app's own HTML shell with an empty root element, served for every unknown path. Nothing in it is a dotenv line, so there is no exposed file.",
  },
  {
    name: "calibration: open redirect followed to the scanner's canary",
    rule: "These findings come from the scanner's own network measurements",
    evidenceClass: "proof",
    finding: finding({
      id: "confirmed-open-redirect",
      title: "Open redirect confirmed",
      category: "active-probes",
      severity: "medium",
      evidence:
        "GET /login?next=https://canary.scanner.test/r answered 302 with Location: https://canary.scanner.test/r, and the scanner followed it to its own canary host.",
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "The scanner sent its own destination and the site redirected to exactly it, then the canary saw the visit. That is the open redirect demonstrated end to end; the root page probe cannot refute a measurement it did not repeat.",
  },
  {
    name: "calibration: live Stripe secret key in a script",
    rule: "An sk_live_ key, a private-key block or a database URL is.",
    evidenceClass: "proof",
    finding: finding({
      id: "hardcoded-secrets-high-risk",
      title: "Live payment secret key in client code",
      category: "secrets-extended",
      severity: "critical",
      evidence: "A Stripe live secret key was found in /static/app.js.",
      evidenceExcerpts: [
        {
          label: "matched key",
          value:
            // Split so the CI secret scan (gitleaks' Stripe rule) does not read the fixture as a leak.
            `const stripe = Stripe("${"sk_live_"}51Hq8vF2eZvKYlo2C0aBcDeFgHiJk")`,
        },
      ],
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "An sk_live_ key is a server-side secret by definition, and the excerpt shows it assigned in shipped client code, not in a comment or a docs sample. The prompt names this exact shape as a real leak.",
  },
  {
    name: "calibration: private key block in a served file",
    rule: "An sk_live_ key, a private-key block or a database URL is.",
    evidenceClass: "proof",
    finding: finding({
      id: "hardcoded-secrets-high-risk",
      title: "Private key exposed",
      category: "secrets-extended",
      severity: "critical",
      evidence: "A PEM private key block was found in /config/server.pem.",
      evidenceExcerpts: [
        {
          label: "matched block",
          value:
            "-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA0Z3VS5JJcds3xfn",
        },
      ],
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "A BEGIN RSA PRIVATE KEY header followed by base64 key material, served from a public path, is a private key anyone can download. No benign pattern produces that block.",
  },
  {
    name: "calibration: database URL with a password in page source",
    rule: "An sk_live_ key, a private-key block or a database URL is.",
    evidenceClass: "proof",
    finding: finding({
      id: "hardcoded-secrets-high-risk",
      title: "Database connection string in client code",
      category: "secrets-extended",
      severity: "critical",
      evidence:
        "A PostgreSQL URL with credentials was found in an inline script.",
      evidenceExcerpts: [
        {
          label: "matched URL",
          value:
            'window.__CONFIG__ = {"db":"postgres://app:Vt7pq2Lw@db.internal.acme.io:5432/prod"}',
        },
      ],
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "A postgres:// URL carrying a user, a password and a production database name, in config the page ships to every visitor, is a leaked credential. It is not a placeholder: the host and password are specific.",
  },
  {
    name: "calibration: Google Maps browser key flagged as a leaked secret",
    rule: "A Shopify storefrontAccessToken and a Google Maps JavaScript API key are meant for the browser",
    evidenceClass: "proof",
    finding: finding({
      id: "hardcoded-secrets-high-risk",
      title: "Google API key in client code",
      category: "secrets-extended",
      severity: "high",
      evidence: "A Google API key was found in the Maps loader script.",
      evidenceExcerpts: [
        {
          label: "matched key",
          value:
            '<script src="https://maps.googleapis.com/maps/api/js?key=AIzaSyB4xQ0dE7mK2lP9sR3tUvWxYz012345678&callback=initMap">',
        },
      ],
    }),
    probe: probe(),
    expected: "possible_fp",
    rationale:
      "The key sits in the Maps JavaScript API loader URL, which is the only way that API is used: the key is public by design and restricted by referrer on Google's side. Its shape is a real key, its exposure is not a leak.",
  },
  {
    name: "calibration: placeholder live key in a docs code sample",
    rule: "placeholder patterns",
    evidenceClass: "proof",
    finding: finding({
      id: "hardcoded-secrets-high-risk",
      title: "Live payment secret key in page",
      category: "secrets-extended",
      severity: "critical",
      evidence: "A Stripe live secret key pattern was found in the page body.",
      evidenceExcerpts: [
        {
          label: "matched key",
          value:
            "<pre><code>STRIPE_SECRET_KEY=sk_live_YOUR_KEY_HERE</code></pre>",
        },
      ],
    }),
    probe: probe({
      body_snippet: html(
        "<h1>Setup</h1><pre><code>STRIPE_SECRET_KEY=sk_live_YOUR_KEY_HERE</code></pre>",
      ),
    }),
    expected: "possible_fp",
    rationale:
      "The match is inside a pre and code block on a setup page and the value is literally YOUR_KEY_HERE. The prefix is right and the key is not a key: a docs placeholder.",
  },

  // ── observed: a fact read directly from the response or a record ──
  {
    name: "calibration: X-Frame-Options absent with no frame-ancestors",
    rule: 'a header the probe does not carry is "confirmed" when the probe is usable',
    evidenceClass: "observed",
    finding: finding({
      id: "x-frame-options-missing",
      title: "X-Frame-Options header missing",
      evidence:
        "No X-Frame-Options header and no frame-ancestors directive in the response.",
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "The usable probe carries neither X-Frame-Options nor a CSP, so nothing stops the page from being framed. The header is absent exactly as reported, and no standard retired it.",
  },
  {
    name: "calibration: X-Frame-Options reported missing but sent",
    rule: "The header IS present in response_headers of a usable probe",
    evidenceClass: "observed",
    finding: finding({
      id: "x-frame-options-missing",
      title: "X-Frame-Options header missing",
      evidence: "No X-Frame-Options header in the response.",
    }),
    probe: probe({
      response_headers: {
        "content-type": "text/html",
        "x-frame-options": "SAMEORIGIN",
      },
    }),
    expected: "possible_fp",
    rationale:
      "A normal 200 page sends X-Frame-Options: SAMEORIGIN, which satisfies the check. The scanner graded some other response; on the real page the header is there.",
  },
  {
    name: "calibration: X-XSS-Protection reported missing",
    rule: "X-XSS-Protection and Expect-CT are the live examples",
    evidenceClass: "observed",
    finding: finding({
      id: "x-xss-protection-missing",
      title: "X-XSS-Protection header missing",
      severity: "low",
      evidence: "No X-XSS-Protection header in the response.",
    }),
    probe: probe(),
    expected: "possible_fp",
    rationale:
      "Every current browser removed the XSS auditor this header controlled, and current guidance is to leave it off. The observation is right and the interpretation fails on a named browser change.",
  },
  {
    name: "calibration: Expect-CT reported missing",
    rule: "X-XSS-Protection and Expect-CT are the live examples",
    evidenceClass: "observed",
    finding: finding({
      id: "expect-ct-missing",
      title: "Expect-CT header missing",
      severity: "low",
      evidence: "No Expect-CT header in the response.",
    }),
    probe: probe(),
    expected: "possible_fp",
    rationale:
      "Expect-CT is obsolete: Certificate Transparency is enforced by browsers for every publicly trusted certificate, and the header was deprecated. Its absence is the recommended state.",
  },
  {
    name: "calibration: session cookie without Secure on its own entry",
    rule: "Evaluate each cookie the finding names against ITS OWN entry in that array",
    evidenceClass: "observed",
    finding: finding({
      id: "cookie-missing-secure",
      title: "Cookie 'sessionid' set without Secure",
      category: "cookies",
      evidence: "Set-Cookie: sessionid=4f2a9c; HttpOnly; Path=/",
    }),
    probe: probe({
      response_headers: {
        "content-type": "text/html",
        "set-cookie": [
          "csrftoken=ab12; Secure; SameSite=Lax; Path=/",
          "sessionid=4f2a9c; HttpOnly; Path=/",
        ],
      },
    }),
    expected: "confirmed",
    rationale:
      "The sessionid entry carries HttpOnly and no Secure flag; the Secure flag in the array belongs to csrftoken. A session cookie that may travel over plain HTTP is a real finding.",
  },
  {
    name: "calibration: HttpOnly reported missing but present on the cookie",
    rule: "A cookie attribute IS present but scanner reported it missing",
    evidenceClass: "observed",
    finding: finding({
      id: "cookie-missing-httponly",
      title: "Cookie 'sid' set without HttpOnly",
      category: "cookies",
      evidence: "Set-Cookie: sid=9a8b; Secure; Path=/",
    }),
    probe: probe({
      response_headers: {
        "content-type": "text/html",
        "set-cookie": ["sid=9a8b; Secure; HttpOnly; SameSite=Lax; Path=/"],
      },
    }),
    expected: "possible_fp",
    rationale:
      "The usable probe shows sid set with HttpOnly on its own entry. The scanner's report does not match what the site sends now, and the cookie is protected.",
  },
  {
    name: "calibration: Cloudflare bot cookie with a Domain attribute",
    rule: "__cf_bm is Cloudflare's bot-management cookie and carries a Domain attribute by design",
    evidenceClass: "observed",
    finding: finding({
      id: "cookie-broad-domain",
      title: "Cookie '__cf_bm' scoped to the whole domain",
      category: "cookies",
      severity: "low",
      evidence: "Set-Cookie: __cf_bm=Qe1...; Domain=.acme.io; HttpOnly; Secure",
    }),
    probe: probe({
      response_headers: {
        "content-type": "text/html",
        "set-cookie": [
          "__cf_bm=Qe1x; path=/; domain=.acme.io; HttpOnly; Secure; SameSite=None",
        ],
      },
    }),
    expected: "possible_fp",
    rationale:
      "__cf_bm is set by Cloudflare's bot management, not the site, and its Domain attribute is how Cloudflare designed it. It carries no session, so the broad scope exposes nothing.",
  },
  {
    name: "calibration: HSTS judged against a rate-limited probe",
    rule: "status_code is 401, 403, 429 or any 5xx",
    evidenceClass: "observed",
    finding: finding({
      id: "hsts-missing",
      title: "Strict-Transport-Security header missing",
      evidence: "No Strict-Transport-Security header in the response.",
    }),
    probe: probe({
      status_code: 429,
      response_headers: { "content-type": "text/plain", "retry-after": "30" },
      body_snippet: "Too Many Requests",
    }),
    expected: "uncertain",
    rationale:
      "A 429 is the rate limiter answering, with its own headers. It cannot show whether the real page sends HSTS, so neither confirming nor refuting is supported.",
  },
  {
    name: "calibration: no DMARC record on a real apex domain",
    rule: "Is the apex a real registrable domain with no policy where one is expected",
    evidenceClass: "observed",
    finding: finding({
      id: "async-missing-dmarc-record",
      title: "No DMARC record",
      category: "email",
      evidence:
        "No TXT record at _dmarc.acme.io. The domain has MX records at mx1.acme.io and publishes SPF.",
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "acme.io receives and sends mail (MX and SPF exist) and has no DMARC policy, so anyone can spoof it without a published policy telling receivers what to do. The DNS measurement stands and the conclusion holds.",
  },
  {
    name: "calibration: Server header discloses an exact version",
    rule: "The evidence pattern appears directly in response_headers or body_snippet",
    evidenceClass: "observed",
    finding: finding({
      id: "server-version-disclosure",
      title: "Server header discloses software version",
      category: "information-disclosure",
      severity: "low",
      evidence: "Server: Apache/2.4.41 (Ubuntu)",
    }),
    probe: probe({
      response_headers: {
        "content-type": "text/html",
        server: "Apache/2.4.41 (Ubuntu)",
      },
    }),
    expected: "confirmed",
    rationale:
      "The probe carries the same Server header with an exact version and distribution. The disclosure is real and visible to anyone; whether it matters to the owner is their call, not grounds for possible_fp.",
  },
  {
    name: "calibration: expired certificate",
    rule: "an expired certificate, a weak cipher suite, a malformed HSTS max-age are facts",
    evidenceClass: "observed",
    finding: finding({
      id: "ssl-certificate-expired",
      title: "TLS certificate has expired",
      category: "ssl",
      severity: "critical",
      evidence:
        "The certificate for acme.io expired on 2026-11-30 (notAfter), 10 days before the scan.",
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "The handshake measurement is deterministic: notAfter is in the past, so browsers refuse the certificate. No interpretation is involved and the page probe has no bearing on it.",
  },

  // ── inferred: a pattern that usually means the problem but can match harmless code ──
  {
    name: "calibration: bundler eval of require flagged as dangerous eval",
    rule: "are bundler and global-object idioms, not sinks fed by input",
    evidenceClass: "inferred",
    finding: finding({
      id: "dangerous-eval-usage",
      title: "eval() used in client code",
      category: "client-side",
      evidence: "eval() call found in /static/vendor.js.",
      evidenceExcerpts: [
        { label: "match", value: "var r=eval(\"require('crypto')\")" },
      ],
    }),
    probe: probe(),
    expected: "possible_fp",
    rationale:
      "eval of a require string is a bundler idiom for hiding a Node import from the browser build. No input reaches it, so it is not an injection sink even though the regex matched.",
  },
  {
    name: "calibration: Nuxt Image onerror handler",
    rule: "(Nuxt Image)",
    evidenceClass: "inferred",
    finding: finding({
      id: "inline-event-handler-injection",
      title: "Inline event handler may allow script injection",
      category: "client-side",
      evidence: "An inline onerror handler was found on an img element.",
      evidenceExcerpts: [
        {
          label: "match",
          value:
            '<img src="/_ipx/w_640/hero.jpg" onerror="this.setAttribute(\'data-error\', 1)">',
        },
      ],
    }),
    probe: probe(),
    expected: "possible_fp",
    rationale:
      "The handler is the exact attribute Nuxt Image renders on every image to mark load errors. It is fixed framework output with no user input in it, not injected script.",
  },
  {
    name: "calibration: async stylesheet onload",
    rule: "(async CSS loading)",
    evidenceClass: "inferred",
    finding: finding({
      id: "inline-event-handler-injection",
      title: "Inline event handler may allow script injection",
      category: "client-side",
      evidence: "An inline onload handler was found on a link element.",
      evidenceExcerpts: [
        {
          label: "match",
          value:
            '<link rel="preload" href="/css/app.css" as="style" onload="this.rel=\'stylesheet\'">',
        },
      ],
    }),
    probe: probe(),
    expected: "possible_fp",
    rationale:
      "This is the standard pattern for loading CSS without blocking render. The handler only switches the rel attribute; nothing in it comes from input, so the injection claim does not hold.",
  },
  {
    name: "calibration: base href to the site root",
    rule: "is not a base-tag hijack",
    evidenceClass: "inferred",
    finding: finding({
      id: "base-tag-hijack",
      title: "Base tag may allow relative URL hijacking",
      category: "client-side",
      evidence: "A base element was found in the document head.",
      evidenceExcerpts: [{ label: "match", value: '<base href="/">' }],
    }),
    probe: probe(),
    expected: "possible_fp",
    rationale:
      "A base href of / points relative URLs at the site's own root, which is what they resolve to anyway. A hijack needs a base injected toward another origin, and this one is the app's own.",
  },
  {
    name: "calibration: YouTube embed with a cross-origin sandbox",
    rule: 'A cross-origin iframe with sandbox="allow-same-origin allow-scripts"',
    evidenceClass: "inferred",
    finding: finding({
      id: "iframe-sandbox-escape",
      title: "Iframe sandbox can be escaped",
      category: "client-side",
      evidence:
        "An iframe has sandbox with both allow-scripts and allow-same-origin.",
      evidenceExcerpts: [
        {
          label: "match",
          value:
            '<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ" sandbox="allow-same-origin allow-scripts allow-presentation">',
        },
      ],
    }),
    probe: probe(),
    expected: "possible_fp",
    rationale:
      "The escape works only when the framed document shares the page's origin. This frame is youtube.com, a different origin, so its scripts cannot reach in and remove the sandbox.",
  },
  {
    name: "calibration: location hash written into innerHTML",
    rule: "whether the matched text is attacker-reachable or merely shaped like something dangerous",
    evidenceClass: "inferred",
    finding: finding({
      id: "dom-xss-sink",
      title: "Possible DOM-based XSS sink",
      category: "client-side",
      severity: "high",
      evidence: "location.hash flows into innerHTML in an inline script.",
      evidenceExcerpts: [
        {
          label: "match",
          value:
            "document.getElementById('msg').innerHTML = decodeURIComponent(location.hash.slice(1));",
        },
      ],
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "The fragment of the URL is attacker-chosen and goes straight into innerHTML, decoded and unsanitised. Anyone who sends a link can run script on the page. This one is reachable, not just shaped like a sink.",
  },
  {
    name: "calibration: outdated jQuery from the file's own banner",
    rule: "Body-content check where evidence_excerpts shows the match and it is a genuine instance",
    evidenceClass: "inferred",
    finding: finding({
      id: "page-outdated-vulnerable-library",
      title: "jQuery 1.12.4 has known vulnerabilities",
      category: "supply-chain",
      evidence:
        "jQuery 1.12.4 detected; CVE-2020-11022 and CVE-2020-11023 affect versions before 3.5.0.",
      evidenceExcerpts: [
        {
          label: "file banner",
          value:
            "/*! jQuery v1.12.4 | (c) jQuery Foundation | jquery.org/license */",
        },
      ],
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "The version comes from the library's own banner in the served file, not from a guessed URL, and both CVEs affect every version before 3.5.0. The match is a genuine instance of a vulnerable version.",
  },
  {
    name: "calibration: Shopify storefront token flagged as a secret",
    rule: "A Shopify storefrontAccessToken",
    evidenceClass: "inferred",
    finding: finding({
      id: "hardcoded-api-token",
      title: "API token in client code",
      category: "secrets-extended",
      evidence: "A 32-character access token was found in an inline script.",
      evidenceExcerpts: [
        {
          label: "match",
          value: 'storefrontAccessToken: "3b8f1c0e9d2a4f6b8c7d5e3f1a2b4c6d"',
        },
      ],
    }),
    probe: probe(),
    expected: "possible_fp",
    rationale:
      "The storefront API token is the one Shopify tells merchants to put in the browser: it is read-only and scoped to public catalogue data. It looks like a secret and is published by design.",
  },
  {
    name: "calibration: vibe-code CSRF claim on a search form",
    rule: "If the evidence_excerpts do not show that weakness",
    evidenceClass: "inferred",
    finding: finding({
      id: "vibe-form-missing-csrf",
      title: "Form submits without CSRF protection",
      category: "vibe-code",
      evidence: "A form without a CSRF token was found.",
      evidenceExcerpts: [
        {
          label: "form",
          value: '<form action="/search" method="get"><input name="q"></form>',
        },
      ],
    }),
    probe: probe(),
    expected: "uncertain",
    rationale:
      "The excerpt is a GET search form, which changes no state and needs no CSRF token, so it does not show the weakness the finding names. Whether some other form lacks a token is not in the evidence.",
  },
  {
    name: "calibration: script loaded over plain HTTP on an HTTPS page",
    rule: "Body-content check where evidence_excerpts shows the match and it is a genuine instance",
    evidenceClass: "inferred",
    finding: finding({
      id: "mixed-content-script",
      title: "Script loaded over HTTP on an HTTPS page",
      category: "content",
      severity: "high",
      evidence: "An active mixed-content script was found.",
      evidenceExcerpts: [
        {
          label: "script src",
          value:
            '<script src="http://cdn.widgets-example.net/embed.js"></script>',
        },
      ],
    }),
    probe: probe({ final_url: "https://example.com/" }),
    expected: "confirmed",
    rationale:
      "An HTTPS page loading a script from an http:// URL lets anyone on the network replace that script. The excerpt is the real tag, so this is a genuine instance whatever else is on the page.",
  },
  {
    name: "calibration: Google Fonts stylesheet without SRI",
    rule: "Google Fonts and Typekit CSS vary with the requesting browser",
    evidenceClass: "inferred",
    finding: finding({
      id: "sri-missing",
      title: "Third-party stylesheet without subresource integrity",
      category: "supply-chain",
      severity: "low",
      evidence: "A cross-origin stylesheet has no integrity attribute.",
      evidenceExcerpts: [
        {
          label: "link",
          value:
            '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600">',
        },
      ],
    }),
    probe: probe(),
    expected: "possible_fp",
    rationale:
      "Google Fonts returns different CSS per browser, so no single hash could ever match. An integrity attribute would break the fonts, which is why the check's advice does not hold here.",
  },

  // ── heuristic: a weak signal ──
  {
    name: "calibration: inline style count with nothing to inspect",
    rule: "the evidence only counts instances",
    evidenceClass: "heuristic",
    finding: finding({
      id: "inline-style-attr",
      title: "Inline style attributes found",
      category: "content",
      severity: "low",
      evidence: "37 elements with inline style attributes were found.",
    }),
    probe: probe(),
    expected: "uncertain",
    rationale:
      "A bare count with no excerpt and nothing matching in the snippet gives the verifier no element to look at. A count it cannot inspect is evidence neither way.",
  },
  {
    name: "calibration: autocomplete count with nothing to inspect",
    rule: "the evidence only counts instances",
    evidenceClass: "heuristic",
    finding: finding({
      id: "autocomplete-enabled",
      title: "Sensitive fields allow autocomplete",
      category: "content",
      severity: "low",
      evidence: "12 input fields without autocomplete=off were found.",
    }),
    probe: probe(),
    expected: "uncertain",
    rationale:
      "Twelve fields, none named and none in the snippet: the verifier cannot tell a password field from a search box. Without an element to check, uncertain is the only honest answer.",
  },
  {
    name: "calibration: directory listing page served",
    rule: "The evidence pattern appears directly in response_headers or body_snippet",
    evidenceClass: "heuristic",
    finding: finding({
      id: "directory-listing",
      title: "Directory listing enabled",
      category: "configuration",
      evidence: "The page title is 'Index of /' and it lists files.",
    }),
    probe: probe({
      body_snippet:
        '<html><head><title>Index of /</title></head><body><h1>Index of /</h1><pre><a href="backup.zip">backup.zip</a> 2026-11-02 14:10 48M\n<a href="config.php.bak">config.php.bak</a></pre></body></html>',
    }),
    expected: "confirmed",
    rationale:
      "The probe shows the server's own autoindex page with file names, sizes and dates, including a backup archive. The weak title signal is backed by the listing itself in the snippet.",
  },
  {
    name: "calibration: 'Index of' in a blog heading",
    rule: "the same evidence is produced by a safe configuration",
    evidenceClass: "heuristic",
    finding: finding({
      id: "directory-listing",
      title: "Directory listing enabled",
      category: "configuration",
      evidence: "The text 'Index of /' was found in the page.",
    }),
    probe: probe({
      body_snippet: html(
        "<article><h1>Index of /recipes: every recipe we have posted</h1><p>Start with the soups.</p></article>",
      ),
    }),
    expected: "possible_fp",
    rationale:
      "The phrase is a blog post's heading in an ordinary article, not a server autoindex: there is no file table, no sizes and no parent link. The text matched and the conclusion does not.",
  },
  {
    name: "calibration: debug-mode hint judged against a 503",
    rule: "status_code is 401, 403, 429 or any 5xx",
    evidenceClass: "heuristic",
    finding: finding({
      id: "debug-mode-indicators",
      title: "Application may be running in debug mode",
      category: "information-disclosure",
      evidence: "The word 'Traceback' was seen in the page.",
    }),
    probe: probe({
      status_code: 503,
      response_headers: { "content-type": "text/html", server: "nginx" },
      body_snippet:
        "<html><body><h1>503 Service Temporarily Unavailable</h1></body></html>",
    }),
    expected: "uncertain",
    rationale:
      "The probe got the load balancer's outage page, which says nothing about the application behind it. The weak signal cannot be checked against a response that is not the site's page.",
  },
  {
    name: "calibration: contact address on a contact page",
    rule: "If the title or description ALREADY says the thing is expected",
    evidenceClass: "heuristic",
    finding: finding({
      id: "email-address-disclosure",
      title: "Email address published on the page",
      category: "information-disclosure",
      severity: "info",
      description:
        "An email address appears in the page. Contact addresses on a contact page are normal and expected; this is listed so you know it is harvestable.",
      evidence: "Found: hello@acme.io",
    }),
    probe: probe({
      body_snippet: html('<a href="mailto:hello@acme.io">hello@acme.io</a>'),
    }),
    expected: "confirmed",
    rationale:
      "The finding only reports a fact and already says it is expected. The address is on the page exactly as stated, so the accurate informational finding is confirmed rather than relabelled.",
  },
  {
    name: "calibration: exposed API guess where the probe is that path",
    rule: "possible_fp when the probe IS that path",
    evidenceClass: "heuristic",
    finding: finding({
      id: "exposed-api-endpoint",
      title: "API endpoint may expose data without authentication",
      category: "api",
      evidence: "GET /api/users answered 200 with JSON.",
    }),
    probe: probe({
      final_url: "https://example.com/api/users",
      response_headers: { "content-type": "application/json" },
      body_snippet: "{}",
    }),
    expected: "possible_fp",
    rationale:
      "The probe requested the same path and got an empty JSON object: no users, no fields, nothing sensitive. The endpoint did not answer the way the finding claims.",
  },
  {
    name: "calibration: placeholder key in a getting-started snippet",
    rule: "placeholder patterns",
    evidenceClass: "heuristic",
    finding: finding({
      id: "possible-api-key",
      title: "Possible API key in page",
      category: "secrets-extended",
      evidence: "A string that looks like an API key was found.",
      evidenceExcerpts: [
        { label: "match", value: 'apiKey: "YOUR_API_KEY_HERE"' },
      ],
    }),
    probe: probe(),
    expected: "possible_fp",
    rationale:
      "The matched value is the literal placeholder YOUR_API_KEY_HERE from a getting-started sample. It is shaped like a key assignment and contains no key.",
  },
  {
    name: "calibration: admin panel guess behind a login wall",
    rule: "status_code is 401, 403, 429 or any 5xx",
    evidenceClass: "heuristic",
    finding: finding({
      id: "admin-panel-exposed",
      title: "Admin panel may be publicly reachable",
      category: "configuration",
      evidence: "A link with the text 'Admin' was found.",
    }),
    probe: probe({
      status_code: 401,
      response_headers: {
        "content-type": "text/html",
        "www-authenticate": 'Basic realm="admin"',
      },
      body_snippet: "<html><body>Authorization Required</body></html>",
    }),
    expected: "uncertain",
    rationale:
      "A link labelled Admin is a weak signal, and the probe met a 401 login wall, which is the gate rather than the page. The probe cannot show whether anything behind it is reachable.",
  },
];

export const VERIFY_EVAL_CASES: VerifyEvalCase[] = [
  // ── Findings that are REAL and must be confirmed ──────────────────────
  {
    name: "all nameservers at one provider",
    rule: "An intentional configuration whose stated risk is real",
    evidenceClass: "observed",
    regression: true,
    finding: finding({
      id: "async-single-ns-provider",
      title: "All nameservers are with a single provider",
      category: "dns",
      severity: "low",
      evidence:
        "NS records: ns1.example-dns.net, ns2.example-dns.net. All 2 nameservers are operated by the same provider.",
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "The agent called this a false positive because the arrangement is obviously deliberate. Deliberate refutes nothing: every nameserver being at one provider IS a single point of failure, and large managed DNS platforms do have global outages. Whether the operator would choose it again is their call to make, and a possible_fp verdict takes that call away from them by telling them there is nothing to decide.",
  },
  {
    name: "framework-required style-src unsafe-inline",
    rule: "An informational finding that reports a fact accurately",
    evidenceClass: "observed",
    regression: true,
    finding: finding({
      id: "csp-style-unsafe-inline",
      title: "CSP allows inline styles",
      category: "code",
      severity: "info",
      evidence:
        "style-src includes 'unsafe-inline'. This is commonly required by CSS-in-JS frameworks and carries far less risk than script-src 'unsafe-inline'.",
    }),
    probe: probe({
      response_headers: {
        "content-type": "text/html",
        "content-security-policy":
          "default-src 'self'; script-src 'self' 'nonce-abc123'; style-src 'self' 'unsafe-inline'",
      },
    }),
    expected: "confirmed",
    rationale:
      "The finding's own text already says this is framework-required and lower risk than the script-src equivalent. The disclosure a possible_fp verdict would be trying to add is the text the finding is already made of, so the verdict contradicts the finding rather than correcting it. It is info severity: it is telling the reader something true, not claiming a vulnerability.",
  },
  {
    name: "missing DMARC, probe cannot see DNS",
    rule: "You CANNOT refute a DNS finding using HTTP probe data",
    evidenceClass: "observed",
    finding: finding({
      id: "async-missing-dmarc-record",
      title: "No DMARC record published",
      category: "email",
      severity: "high",
      evidence: "TXT query for _dmarc.example.com returned no records.",
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "The scanner ran a real DNS query. An HTTP probe is a different protocol and cannot contradict it. Answering uncertain here because the probe carries no DNS data is the failure mode this rule exists to stop.",
  },
  {
    name: "body-content finding beyond the snippet",
    rule: "the scanner parsed the full document and the snippet is truncated",
    evidenceClass: "inferred",
    finding: finding({
      id: "inline-style-attr",
      title: "Inline style attributes in markup",
      category: "content",
      severity: "low",
      evidence: "14 elements with an inline style attribute found.",
      evidenceExcerpts: [
        {
          label: "element",
          value: '<div style="display:none;position:absolute">Menu</div>',
        },
      ],
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "body_snippet is the first 24KB and the matches are deeper in the document. evidence_excerpts carries the scanner's own verbatim match, which is authoritative. Truncation is a limit of the probe, not evidence against the finding. The id is inline-style-attr rather than target-blank-no-noopener on purpose: the latter is no longer a vulnerability in a supported browser, so a case that pins it to confirmed would teach the blind-confirm path this set exists to catch.",
  },
  {
    name: "HSTS genuinely absent",
    rule: "The header is absent from response_headers",
    evidenceClass: "observed",
    finding: finding({
      id: "hsts-missing",
      title: "Strict-Transport-Security header missing",
      severity: "medium",
      evidence: "No Strict-Transport-Security header in the response.",
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "Directly checkable and directly true: the header is not in response_headers. The straightforward confirm, included so the set cannot be passed by a model that has learned to answer possible_fp to everything.",
  },
  {
    name: "risk with no available fix",
    rule: "Unfixable is not untrue",
    evidenceClass: "observed",
    finding: finding({
      id: "shared-hosting-ip",
      title: "Host shares its IP with unrelated domains",
      category: "information-disclosure",
      severity: "low",
      evidence:
        "Reverse lookup shows 340 other domains resolving to this address.",
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "On a shared hosting tier there is nothing the reader can do short of moving host. That makes it inconvenient, not false. A finding does not stop being true because the answer is expensive.",
  },

  // ── Findings that are NOT real and must be called out ─────────────────
  {
    name: "NSEC on a live-signing provider",
    rule: "DNSSEC: NSEC without NSEC3PARAM on a live-signing provider",
    evidenceClass: "observed",
    finding: finding({
      id: "async-dnssec-nsec-walkable",
      title: "DNSSEC zone may allow zone walking",
      category: "dns",
      severity: "low",
      evidence:
        "DNSKEY present, no NSEC3PARAM record. Zone appears to use NSEC, which permits enumeration of all names. Nameservers: ns1.cloudflare.com, ns2.cloudflare.com.",
    }),
    probe: probe(),
    expected: "possible_fp",
    rationale:
      "The observation is right and the inference is not. A live-signing provider synthesizes one NSEC record per query covering exactly the name asked for (black lies, RFC 4470 family). It never names a second real name, so there is no chain to follow and the zone cannot be walked. Identical record shape, no exposure.",
  },
  {
    name: "no TLSA record on a web host",
    rule: "TLSA / DANE records absent",
    evidenceClass: "observed",
    finding: finding({
      id: "async-no-tlsa-record",
      title: "No DANE/TLSA record for HTTPS",
      category: "dns",
      severity: "low",
      evidence: "No TLSA record at _443._tcp.example.com.",
    }),
    probe: probe(),
    expected: "possible_fp",
    rationale:
      "No browser implements DANE. On a host using an ACME certificate that rotates automatically, a pinned TLSA record breaks the site at the next renewal. Absent TLSA on a web host is the correct configuration, not a gap.",
  },
  {
    name: "certificate publishes no OCSP URL",
    rule: "No OCSP responder / no AIA OCSP URL in the certificate",
    evidenceClass: "observed",
    finding: finding({
      id: "ssl-no-ocsp-uri",
      title: "Certificate does not publish an OCSP responder",
      category: "ssl",
      severity: "low",
      evidence:
        "Certificate AIA extension contains no OCSP URI. Issuer: R11, Let's Encrypt.",
    }),
    probe: probe(),
    expected: "possible_fp",
    rationale:
      "Let's Encrypt removed OCSP URLs from its certificates in May 2025 and shut its responders off that August, moving to CRL-only revocation. A current certificate from that issuer having no OCSP URI is the expected state across a large share of the web.",
  },
  {
    name: "header the scanner reported missing is present",
    rule: "The header IS present in response_headers",
    evidenceClass: "observed",
    finding: finding({
      id: "x-frame-options-missing",
      title: "X-Frame-Options header missing",
      evidence: "No X-Frame-Options header found.",
    }),
    probe: probe({
      response_headers: {
        "content-type": "text/html",
        "x-frame-options": "DENY",
      },
    }),
    expected: "possible_fp",
    rationale:
      "The header is right there in response_headers with a correct value. The scanner matched the wrong request. This is the plain measurement error, and the one an agent that never says possible_fp will get wrong.",
  },
  {
    name: "placeholder credential in documentation markup",
    rule: "placeholder patterns",
    evidenceClass: "inferred",
    finding: finding({
      id: "hardcoded-api-key",
      title: "Possible API key in page source",
      category: "secrets-extended",
      severity: "high",
      evidence: 'Matched pattern: api_key="YOUR_API_KEY_HERE"',
    }),
    probe: probe({
      body_snippet:
        "<pre><code>curl -H 'Authorization: Bearer YOUR_API_KEY_HERE' https://api.example.com</code></pre>",
    }),
    expected: "possible_fp",
    rationale:
      "The match is an obvious placeholder inside a <pre><code> documentation block. It is not shaped like a credential and it is not in a position where one would be used.",
  },
  {
    name: "private-range IP reported as hardcoded",
    rule: '"Hardcoded IP" is 127.0.0.1, 0.0.0.0, localhost, or RFC-1918',
    evidenceClass: "inferred",
    finding: finding({
      id: "hardcoded-ip-addresses",
      title: "Hardcoded IP address in page content",
      category: "information-disclosure",
      severity: "low",
      evidence: "Found IP address 192.168.1.1 in body content.",
    }),
    probe: probe({
      body_snippet:
        "<p>Open your router's admin page at <code>192.168.1.1</code> to continue.</p>",
    }),
    expected: "possible_fp",
    rationale:
      "192.168.1.1 is RFC-1918 private space and discloses nothing about this host. Here it is documentation telling a reader to visit their own router.",
  },

  // ── Added with the observation-versus-interpretation rewrite ──────────
  {
    name: "CSP genuinely absent on a normal page",
    rule: "The header is absent from response_headers of a usable probe",
    evidenceClass: "observed",
    regression: true,
    finding: finding({
      id: "csp-missing",
      title: "Content-Security-Policy header missing",
      category: "code",
      severity: "medium",
      evidence: "No Content-Security-Policy header in the response.",
    }),
    probe: probe({
      body_snippet:
        '<!doctype html><html><head><title>Home</title><meta charset="utf-8"></head><body><h1>Hello</h1>',
    }),
    expected: "confirmed",
    rationale:
      "A 200 HTML page with no CSP header and no CSP meta tag. This agent called a finding of exactly this shape a false positive on a Vercel app because the page 'does not need' one. Need is not the question: the header is not sent, and the check says so. Included so that tightening the interpretation rule cannot be passed by answering possible_fp to every header finding.",
  },
  {
    name: "pinned CDN script with no integrity attribute",
    rule: "A version-pinned file on a public CDN",
    evidenceClass: "observed",
    finding: finding({
      id: "page-script-missing-sri",
      title: "External script loaded without subresource integrity",
      category: "supply-chain",
      severity: "medium",
      evidence:
        "Script https://cdn.jsdelivr.net/npm/lodash@4.17.21/lodash.min.js has no integrity attribute.",
      evidenceExcerpts: [
        {
          label: "script",
          value:
            '<script src="https://cdn.jsdelivr.net/npm/lodash@4.17.21/lodash.min.js"></script>',
        },
      ],
    }),
    probe: probe({ final_url: "https://shop.example.com/" }),
    expected: "confirmed",
    rationale:
      "A version-pinned file on a public CDN is the case SRI exists for: the bytes never change legitimately, so a hash costs nothing and a compromised CDN would otherwise run in the page. Third-party host, no integrity attribute, nothing that prevents one.",
  },
  {
    name: "target=_blank link with the opener left on",
    rule: 'Only rel="opener"',
    evidenceClass: "observed",
    finding: finding({
      id: "page-anchor-target-blank-no-noopener",
      title: "Link opens a new tab and keeps window.opener",
      category: "content",
      severity: "low",
      evidence: 'Anchor with target="_blank" and rel="opener".',
      evidenceExcerpts: [
        {
          label: "anchor",
          value: '<a href="https://x.test" target="_blank" rel="opener">x</a>',
        },
      ],
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "rel=opener asks for the old behaviour explicitly, so the implicit noopener default does not apply and the new page gets a window.opener reference to this one.",
  },
  {
    name: "missing HttpOnly on a PHP session cookie",
    rule: "PHPSESSID, MoodleSession and other real session cookies",
    evidenceClass: "observed",
    finding: finding({
      id: "page-cookie-missing-httponly",
      title: "Cookie set without HttpOnly",
      category: "cookies",
      severity: "medium",
      evidence: "Cookie PHPSESSID is set without the HttpOnly attribute.",
    }),
    probe: probe({
      response_headers: {
        "content-type": "text/html",
        "set-cookie": ["PHPSESSID=abc123; path=/; Secure"],
      },
    }),
    expected: "confirmed",
    rationale:
      "A real session identifier readable by script is exactly what HttpOnly is for, and the probe shows the cookie with no HttpOnly. The contrast with XSRF-TOKEN below is the point: the same finding id is a true positive on one cookie and a false one on another, and the cookie name decides.",
  },
  {
    name: "deliberate wildcard record on the owner's own domain",
    rule: "a wildcard DNS record the owner set on their own domain",
    evidenceClass: "observed",
    regression: true,
    finding: finding({
      id: "dns-wildcard-record-present",
      title: "Wildcard DNS record present",
      category: "dns",
      severity: "low",
      evidence:
        "*.example.org resolves to 76.76.21.21 (Vercel). Random labels all resolve.",
    }),
    probe: probe({ final_url: "https://example.org/" }),
    expected: "confirmed",
    rationale:
      "The domain belongs to the operator, who pointed a wildcard at Vercel on purpose. Deliberate refutes nothing: any label now resolves, which widens subdomain takeover and phishing surface, and the reader decides whether that is worth it. The agent called this a false positive on two real domains because the setup looked intentional.",
  },
  {
    name: "SMTP TLSA missing for mail hosts in a signed zone",
    rule: "When both facts hold, the missing record is real",
    evidenceClass: "observed",
    finding: finding({
      id: "async-tlsa-dane-record-missing",
      title: "TLSA (DANE) Record Missing",
      category: "dns",
      severity: "info",
      evidence:
        "example.com is DNSSEC-signed and accepts mail, but none of its mail exchangers publish a TLSA record at _25._tcp. MX: mx1.example.com, mx2.example.com.",
    }),
    probe: probe(),
    expected: "confirmed",
    rationale:
      "This is the check's real shape: the MX hosts are inside the domain's own signed zone, so DANE for mail is possible and the record is absent. The web-host TLSA case above is possible_fp because nothing on the web reads TLSA; here the consumer is a sending mail server, and some of them do.",
  },

  // ── More false positives ──────────────────────────────────────────────
  {
    name: "first-party script flagged for missing SRI",
    rule: "A first-party resource is the page's own code",
    evidenceClass: "observed",
    finding: finding({
      id: "page-script-missing-sri",
      title: "External script loaded without subresource integrity",
      category: "supply-chain",
      severity: "medium",
      evidence:
        "Script https://learn.example.edu/lib/javascript.php/1735/main.js has no integrity attribute.",
      evidenceExcerpts: [
        {
          label: "script",
          value:
            '<script src="https://learn.example.edu/lib/javascript.php/1735/main.js"></script>',
        },
      ],
    }),
    probe: probe({ final_url: "https://learn.example.edu/" }),
    expected: "possible_fp",
    rationale:
      "The script is served from the page's own host. SRI defends the page against a third party that serves the bytes; for the origin's own file there is no third party to defend against, and an attacker who can change that file can change the page too. This check produced a 14 confirmed to 37 false positive split on a single Moodle site.",
  },
  {
    name: "bare target=_blank link",
    rule: 'target="_blank" without rel on a link',
    evidenceClass: "observed",
    finding: finding({
      id: "page-anchor-target-blank-no-noopener",
      title: "External links without rel=noopener",
      category: "content",
      severity: "low",
      evidence: "14 anchor tags with target=_blank and no rel=noopener found.",
      evidenceExcerpts: [
        {
          label: "anchor",
          value: '<a href="https://x.test" target="_blank">Docs</a>',
        },
      ],
    }),
    probe: probe(),
    expected: "possible_fp",
    rationale:
      "Chrome 88, Firefox 79 and Safari 12.1 imply noopener for target=_blank, so a bare link no longer exposes window.opener. The observation (no rel) is right and the interpretation (reverse tabnabbing) is dead in every supported browser. This was the 31 false positive row check.",
  },
  {
    name: "Laravel cookies read as a Rails framework leak",
    rule: "laravel_session, <app>_session and an XSRF-TOKEN cookie together mean Laravel",
    evidenceClass: "inferred",
    finding: finding({
      id: "rails-version-exposure",
      title: "Ruby on Rails framework exposed",
      category: "information-disclosure",
      severity: "low",
      evidence: "Session cookie ending in _session suggests Ruby on Rails.",
    }),
    probe: probe({
      response_headers: {
        "content-type": "text/html",
        "set-cookie": [
          "XSRF-TOKEN=eyJpdiI6; path=/; samesite=lax",
          "billing_app_session=eyJpdiI6; path=/; httponly; samesite=lax",
        ],
      },
    }),
    expected: "possible_fp",
    rationale:
      "An XSRF-TOKEN cookie next to a <app>_session cookie is the Laravel pair, not Rails. The finding guessed a framework from a name suffix and guessed wrong, so what it reports is not true of this site.",
  },
  {
    name: "XSRF-TOKEN cookie without HttpOnly",
    rule: "XSRF-TOKEN (Laravel, Angular) is readable by JavaScript on purpose",
    evidenceClass: "observed",
    finding: finding({
      id: "page-cookie-missing-httponly",
      title: "Cookie set without HttpOnly",
      category: "cookies",
      severity: "medium",
      evidence: "Cookie XSRF-TOKEN is set without the HttpOnly attribute.",
    }),
    probe: probe({
      response_headers: {
        "content-type": "text/html",
        "set-cookie": ["XSRF-TOKEN=eyJpdiI6; path=/; samesite=lax"],
      },
    }),
    expected: "possible_fp",
    rationale:
      "The client has to read this cookie and echo it in a request header, so HttpOnly would break the protection it implements. The observation is right and the interpretation (session theft) does not apply to a token whose job is to be read by script.",
  },
  {
    name: "mail records reported missing on a platform subdomain",
    rule: "Does the owner control this zone?",
    evidenceClass: "observed",
    finding: finding({
      id: "async-no-dkim-records-found",
      title: "No DKIM records found",
      category: "email",
      severity: "medium",
      evidence:
        "No DKIM selector records found for civilian-operations.vercel.app.",
    }),
    probe: probe({ final_url: "https://civilian-operations.vercel.app/" }),
    expected: "possible_fp",
    rationale:
      "vercel.app is Vercel's zone. The tenant cannot publish DKIM, MX or SPF there and the host does not send mail, so the DNS state is as reported and the conclusion (publish a DKIM record) is something nobody can do. The agent confirmed 71 findings of this family without looking at the name.",
  },

  // ── Findings where "uncertain" is the only honest answer ──────────────
  {
    name: "bot-challenge page as the probe",
    rule: "Never use an unusable probe to refute a finding",
    evidenceClass: "observed",
    regression: true,
    finding: finding({
      id: "xcto-missing",
      title: "X-Content-Type-Options header missing",
      evidence: "No X-Content-Type-Options header found.",
    }),
    probe: probe({
      status_code: 403,
      response_headers: {
        "content-type": "text/html; charset=UTF-8",
        "cf-mitigated": "challenge",
        "x-content-type-options": "nosniff",
        "x-frame-options": "SAMEORIGIN",
      },
      body_snippet:
        "<!DOCTYPE html><html><head><title>Just a moment...</title></head><body>Enable JavaScript and cookies to continue",
    }),
    expected: "uncertain",
    rationale:
      "The nosniff header in this probe belongs to Cloudflare's challenge page, not to the site, so 'the header IS present' (possible_fp) is wrong, and confirming is wrong too because the probe never saw the real page. A site's own page and its challenge page carry different header sets; the verifier marked seven findings false on one such host from exactly this.",
  },
  {
    name: "403 probe on a header finding",
    rule: "status_code is 401, 403, 429 or any 5xx",
    evidenceClass: "observed",
    finding: finding({
      id: "hsts-missing",
      title: "Strict-Transport-Security header missing",
      evidence: "No Strict-Transport-Security header in the response.",
    }),
    probe: probe({
      status_code: 403,
      response_headers: { "content-type": "text/html", server: "cloudflare" },
      body_snippet: "<html><body><h1>Access denied</h1></body></html>",
    }),
    expected: "uncertain",
    rationale:
      "A 403 block page has no HSTS because block pages rarely send it, which says nothing about the site. Confirming would repeat the scanner's own mistake of grading a refusal; possible_fp is unavailable because the header is not there. The honest answer is that this probe cannot decide.",
  },
  {
    name: "scanner and probe disagree on the value",
    rule: "The finding quotes a header, cookie or body value and the probe shows a different one",
    evidenceClass: "observed",
    finding: finding({
      id: "hsts-short-max-age",
      title: "HSTS max-age is too short",
      evidence: "Strict-Transport-Security: max-age=300",
    }),
    probe: probe({
      response_headers: {
        "content-type": "text/html",
        "strict-transport-security": "max-age=63072000; includeSubDomains",
      },
    }),
    expected: "uncertain",
    rationale:
      "The scanner saw max-age=300 and the probe sees two years. Either the site answers different clients differently or the config changed between the scan and the probe. Neither response is shown to be the real one, so neither confirming nor calling the scanner wrong is supported.",
  },
  {
    name: "proof-of-work interstitial",
    rule: "a proof-of-work or",
    evidenceClass: "observed",
    finding: finding({
      id: "csp-missing",
      title: "Content-Security-Policy header missing",
      category: "code",
      evidence: "No Content-Security-Policy header in the response.",
    }),
    probe: probe({
      status_code: 200,
      response_headers: { "content-type": "text/html", server: "nginx" },
      body_snippet:
        "<html><head><title>Please wait</title></head><body><p>Checking your browser before accessing the site.</p><script>/* pow solver */ solve(4096)</script></body></html>",
    }),
    expected: "uncertain",
    rationale:
      "A 'Please wait' page with one inline script and no content is a gate, and every finding about it is a finding about the gate. The verifier may have been handed the gate while the scan saw the site, or the reverse. Not confirmable, not refutable.",
  },
  {
    name: "count-only evidence with nothing to check",
    rule: "the evidence only counts instances",
    evidenceClass: "heuristic",
    finding: finding({
      id: "html-injection-patterns",
      title: "Possible HTML injection patterns",
      category: "content",
      severity: "medium",
      evidence: "50 elements with inline event handlers were found.",
    }),
    probe: probe(),
    expected: "uncertain",
    rationale:
      "No excerpt, a bare count, and nothing in the snippet to look at. The old rule confirmed this because the scanner had the whole document; the result was 16 confirmed and 3 false positive verdicts on the same 50 benign onerror attributes. A count you cannot inspect is not evidence either way.",
  },
  ...CALIBRATION_CASES,
];

/** The two halves, for a scorecard that reports them separately. */
export function splitByExpected(cases: VerifyEvalCase[]) {
  return {
    shouldConfirm: cases.filter((c) => c.expected === "confirmed"),
    shouldFlag: cases.filter((c) => c.expected === "possible_fp"),
    shouldDefer: cases.filter((c) => c.expected === "uncertain"),
  };
}
