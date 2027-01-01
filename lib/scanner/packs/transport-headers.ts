import { excerpt } from "../check-types";
import { extractRootDomain } from "../root-domain";
import type { PageContext } from "../page-context";
import type { CheckPack, PackPageCheck } from "./types";

/**
 * Check pack: transport and response headers.
 *
 * Every check here fires on a header the response carries, read as a browser
 * reads it, never on one that is missing: absences belong to the header checks
 * in checks-data/headers.json. What those checks already report is not
 * repeated. HSTS under a year, a missing includeSubDomains, an unusable
 * preload token, HSTS on plain HTTP, an unsafe Referrer-Policy, X-Frame-Options
 * ALLOW-FROM or a clash with frame-ancestors, an X-Content-Type-Options value
 * other than nosniff, a Server-Timing that names a database, an invalid
 * Origin-Agent-Cluster and a page without a charset all have a check. What
 * follows is what those cannot report: a header a browser throws away, a
 * policy that cannot do what it was written to do, and a value that goes
 * somewhere the site did not mean.
 *
 * Headers.get joins a repeated header with ", ", so a comma in a header whose
 * grammar has none is how a header sent twice shows up here.
 */

/** A header value read for a check: capped, because the value is the server's. */
const header = (ctx: PageContext, name: string): string =>
  (ctx.headers.get(name) ?? "").slice(0, 2000).trim();

/** The patterns this pack reads with, exported so the tests can hold each to linear time. */
export const TRANSPORT_HEADER_PATTERNS = {
  maxAge: /^max-age\s{0,5}=\s{0,5}(?:"(\d{1,12})"|(\d{1,12}))$/i,
  startsWithMaxAge: /^\s{0,5}max-age\s{0,5}=/i,
  privateIpv4:
    /(?<![\d.])(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3})(?![\d.]*\d)/,
  internalHost:
    /(?<![\w.-])(?:[a-z0-9-]{1,63}\.){1,6}(?:internal|local|lan|corp|intranet|home\.arpa)(?![\w-])/i,
  quoted: /^"([^"]{0,80})"$/,
} as const;

const P = TRANSPORT_HEADER_PATTERNS;

const BASE: Pick<
  PackPageCheck,
  "category" | "method" | "owasp" | "evidenceClass"
> = {
  category: "headers",
  method: "header-value",
  owasp: "A05:2021",
  evidenceClass: "observed",
};

const example = (label: string, language: string, code: string) => ({
  label,
  language,
  code,
});

const REF_RFC6797 = "https://www.rfc-editor.org/rfc/rfc6797";
const REF_MDN_HSTS =
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Strict-Transport-Security";
const REF_REFERRER = "https://www.w3.org/TR/referrer-policy/";
const REF_MDN_REFERRER =
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Referrer-Policy";
const REF_MDN_COOP =
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Cross-Origin-Opener-Policy";
const REF_MDN_COEP =
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Cross-Origin-Embedder-Policy";
const REF_MDN_CORP =
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Cross-Origin-Resource-Policy";
const REF_MDN_ISOLATION =
  "https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated";

/** The policy a Strict-Transport-Security header part sets, as a browser reads it. */
function hstsPolicy(part: string) {
  let maxAge: number | null = null;
  let includeSubDomains = false;
  let preload = false;
  for (const raw of part.split(";")) {
    const directive = raw.trim();
    const m = P.maxAge.exec(directive);
    if (m) maxAge = parseInt(m[1] ?? m[2]!, 10);
    else if (/^includesubdomains$/i.test(directive)) includeSubDomains = true;
    else if (/^preload$/i.test(directive)) preload = true;
  }
  return { maxAge, includeSubDomains, preload };
}

function describePolicy(p: ReturnType<typeof hstsPolicy>): string {
  return (
    `max-age=${p.maxAge}` +
    (p.includeSubDomains ? "; includeSubDomains" : "") +
    (p.preload ? "; preload" : "")
  );
}

/** A comma-separated header's tokens: parameters and quotes dropped, lowercased. */
function tokens(value: string): string[] {
  return value
    .split(",")
    .map((part) => {
      const bare = part.split(";")[0]!.trim();
      const q = P.quoted.exec(bare);
      return (q ? q[1]! : bare).toLowerCase();
    })
    .filter(Boolean);
}

const hstsMaxAgeZero: PackPageCheck = {
  ...BASE,
  id: "hsts-max-age-zero",
  title: "HSTS is switched off by max-age=0",
  severity: "medium",
  dedupeGroup: "hsts-max-age",
  needs: ["https"],
  cwe: "CWE-319",
  owasp: "A02:2021",
  evidenceNote:
    "The Strict-Transport-Security header on this HTTPS response sets max-age to 0.",
  seoDescription:
    "Strict-Transport-Security with max-age=0 tells every browser to forget that this host is HTTPS only, so a downgrade works again.",
  description:
    "The HTTPS response sends Strict-Transport-Security with max-age=0. That is the value a site sends to remove its HSTS entry from a browser.",
  riskImpact:
    "Every browser that receives this response deletes the host's HSTS entry. From then on a visitor who types the bare domain or follows an old http:// link can be downgraded to HTTP by anyone on the network path, which is the attack HSTS exists to stop.",
  explanation:
    "RFC 6797 section 6.1.1 says a max-age of zero tells the browser to stop treating the host as a known HSTS host, and the entry is dropped when the response is processed. It is the right value for a planned rollback and the wrong one to leave in place. The older check hsts-no-preload reports this response as a max-age under a year; this one reports what a zero means, which is that the protection is being withdrawn rather than set short. The severity here is the one hsts-missing has, because the host ends up in the same position.",
  fixSteps: [
    "Decide whether HSTS should be off. If the site is HTTPS only, replace the zero with a real value.",
    "Roll out in steps: max-age=300 first, then a week, a month, and finally 31536000 (one year).",
    "Add includeSubDomains once every subdomain answers on HTTPS.",
    "Search the proxy, CDN and application for a second place that sets the header, because a browser reads only the first header it receives.",
  ],
  codeExamples: [
    example(
      "nginx",
      "nginx",
      `add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;`,
    ),
    example(
      "Express (helmet)",
      "javascript",
      `app.use(helmet.hsts({ maxAge: 31536000, includeSubDomains: true }));`,
    ),
  ],
  references: [REF_RFC6797, REF_MDN_HSTS],
  run(ctx) {
    const value = header(ctx, "strict-transport-security");
    if (!value) return null;
    const first = value.split(",")[0]!;
    if (hstsPolicy(first).maxAge !== 0) return null;
    return {
      evidence:
        "Strict-Transport-Security sets max-age=0, which tells browsers to delete this host's HSTS entry.",
      excerpts: [excerpt("Strict-Transport-Security", value)],
    };
  },
};

const hstsDuplicate: PackPageCheck = {
  ...BASE,
  id: "hsts-duplicate-header",
  title: "Strict-Transport-Security is sent twice with different policies",
  shortTitle: "HSTS sent twice with different policies",
  severity: "low",
  needs: ["https"],
  cwe: "CWE-319",
  owasp: "A02:2021",
  evidenceNote:
    "The header value holds two max-age policies that differ, which is what a repeated header looks like when it is joined.",
  seoDescription:
    "Two Strict-Transport-Security headers with different settings: browsers apply only the first, so the second never takes effect.",
  description:
    "The response carries two Strict-Transport-Security headers whose policies differ, so only one of them is in effect.",
  riskImpact:
    "The policy a browser applies is whichever header comes first, not the stricter one. When the proxy adds a short max-age ahead of the application's year-long one, the host is protected for the short time and the owner believes it is protected for the long one.",
  explanation:
    "RFC 6797 section 8.1 says a browser that receives more than one Strict-Transport-Security header must process only the first. A proxy or CDN that adds its own header and an application that sends another produce this. Two identical headers are harmless and are not reported. The check reads the response with repeated headers joined by a comma, finds a second max-age after the comma, and fires only when it differs from the first in max-age, includeSubDomains or preload. It stays quiet on a header whose first part is not a valid policy, because hsts-comma-separated-directives reports that.",
  fixSteps: [
    "Send the header from one place only: the proxy or the application, not both.",
    "Run curl -sI against the site and count the Strict-Transport-Security lines.",
    "If the proxy must set it, tell the application not to, or the other way round.",
    "Keep the policy you want first, because it is the only one a browser reads.",
  ],
  codeExamples: [
    example(
      "nginx (hide the upstream header, set one)",
      "nginx",
      `proxy_hide_header Strict-Transport-Security;
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;`,
    ),
  ],
  references: [REF_RFC6797, REF_MDN_HSTS],
  run(ctx) {
    const value = header(ctx, "strict-transport-security");
    const comma = value.indexOf(",");
    if (comma < 0) return null;
    const rest = value.slice(comma + 1);
    if (!P.startsWithMaxAge.test(rest)) return null;
    const first = hstsPolicy(value.slice(0, comma));
    const second = hstsPolicy(rest.split(",")[0]!);
    if (first.maxAge === null || second.maxAge === null) return null;
    if (describePolicy(first) === describePolicy(second)) return null;
    return {
      evidence: `Strict-Transport-Security arrives twice: ${describePolicy(first)} first and ${describePolicy(second)} second. Browsers apply only the first.`,
      excerpts: [excerpt("Strict-Transport-Security", value)],
    };
  },
};

const hstsComma: PackPageCheck = {
  ...BASE,
  id: "hsts-comma-separated-directives",
  title: "HSTS directives are separated by a comma",
  severity: "medium",
  needs: ["https"],
  confidence: 90,
  cwe: "CWE-319",
  owasp: "A02:2021",
  evidenceNote:
    "The Strict-Transport-Security value has a comma where the header's grammar only allows a semicolon.",
  seoDescription:
    "A Strict-Transport-Security header that separates directives with a comma does not parse, and a browser that cannot parse it ignores it.",
  description:
    "The Strict-Transport-Security header joins its directives with a comma, such as max-age=31536000, includeSubDomains. The header's grammar uses semicolons.",
  riskImpact:
    "A browser that reads this as one header cannot parse the max-age value and ignores the whole header, so the host gets no HSTS at all while every other checker sees a header that is present. If it was sent as two headers, only the first counts and includeSubDomains is lost.",
  explanation:
    "RFC 6797 section 6.1 defines the value as directives separated by semicolons, and section 8.1 says a header that does not conform must be ignored. A comma is not part of the grammar, so max-age=31536000, includeSubDomains is not a max-age of 31536000 followed by a directive. The older checks read only the part before the comma and report this header as fine. The check fires when a comma follows the first part and what comes after it is not another max-age, which would be a repeated header and is the business of hsts-duplicate-header. It is rated like a missing header because the host ends up in the same state.",
  fixSteps: [
    "Replace the comma with a semicolon: max-age=31536000; includeSubDomains.",
    "If two headers produced the comma, merge them into one at the proxy or in the application.",
    "Check the result with curl -sI and confirm one line with semicolons only.",
  ],
  codeExamples: [
    example(
      "Wrong and right",
      "http",
      `# Ignored by browsers
Strict-Transport-Security: max-age=31536000, includeSubDomains

# In effect
Strict-Transport-Security: max-age=31536000; includeSubDomains`,
    ),
  ],
  references: [REF_RFC6797, REF_MDN_HSTS],
  run(ctx) {
    const value = header(ctx, "strict-transport-security");
    const comma = value.indexOf(",");
    if (comma < 0) return null;
    const rest = value.slice(comma + 1);
    if (P.startsWithMaxAge.test(rest)) return null;
    return {
      evidence: `Strict-Transport-Security separates directives with a comma (${JSON.stringify(value.slice(0, 120))}), which its grammar does not allow, so browsers that follow RFC 6797 ignore it.`,
      excerpts: [excerpt("Strict-Transport-Security", value)],
    };
  },
};

const REFERRER_TOKENS = new Set([
  "no-referrer",
  "no-referrer-when-downgrade",
  "same-origin",
  "origin",
  "strict-origin",
  "origin-when-cross-origin",
  "strict-origin-when-cross-origin",
  "unsafe-url",
]);

const referrerNoToken: PackPageCheck = {
  ...BASE,
  id: "referrer-policy-no-valid-token",
  title: "Referrer-Policy holds no policy a browser recognises",
  severity: "low",
  cwe: "CWE-200",
  owasp: "A05:2021",
  evidenceNote:
    "None of the tokens in the Referrer-Policy header is one of the eight the specification defines.",
  seoDescription:
    "The Referrer-Policy header holds no valid token, such as a misspelling of strict-origin, so browsers ignore it and use their default.",
  description:
    "The response sends a Referrer-Policy header, but none of its tokens is a policy the specification defines, so the header does nothing.",
  riskImpact:
    "The site believes it limits what the Referer header reveals, and the browser uses its own default instead. Older browsers default to sending the full address of the page, query string included, to every site it links to.",
  explanation:
    "The Referrer-Policy specification takes a list of tokens and uses the last one it recognises. A value with no recognised token leaves the policy unset. A misspelling such as strict-origin-when-cross-orign, an underscore for a hyphen, or a value copied from a meta tag with the wrong name all land here. Tokens are compared without regard to case, quotes and parameters are ignored, and a list that ends in a token this check does not know but has a known one before it is left alone, because that is how a fallback is written on purpose. A header that is present and does nothing is a fact about the response, so this is not about the header being absent.",
  fixSteps: [
    "Use one of: no-referrer, no-referrer-when-downgrade, same-origin, origin, strict-origin, origin-when-cross-origin, strict-origin-when-cross-origin, unsafe-url.",
    "strict-origin-when-cross-origin is a sound default for most sites, and no-referrer where nothing needs the Referer.",
    "Open the page in a browser's network panel and confirm the policy shows in the request's Referer behaviour.",
  ],
  codeExamples: [
    example(
      "nginx",
      "nginx",
      `add_header Referrer-Policy "strict-origin-when-cross-origin" always;`,
    ),
  ],
  references: [REF_REFERRER, REF_MDN_REFERRER],
  run(ctx) {
    const value = header(ctx, "referrer-policy");
    if (!value) return null;
    const list = tokens(value);
    if (list.length === 0 || list.some((t) => REFERRER_TOKENS.has(t)))
      return null;
    return {
      evidence: `Referrer-Policy is ${JSON.stringify(value.slice(0, 120))}, and none of it is a policy token, so browsers ignore the header.`,
      excerpts: [excerpt("Referrer-Policy", value)],
    };
  },
};

/**
 * One entry of the header: a feature, then `=` and a token, a quoted origin or
 * a list in brackets. It is a structured field, so `camera 'none'` is no entry.
 */
const POLICY_VALUE = String.raw`(?:\*|[A-Za-z][\w:/!#$%&+.^|~*-]{0,300}|"[^"\\]{0,300}"|-?\d[\d.]{0,20}|\?[01])`;
const POLICY_ENTRY = new RegExp(
  String.raw`^[a-z*][a-z0-9_.*-]{0,80}(?:=(?:\( {0,20}(?:${POLICY_VALUE}(?: {1,20}|(?=\)))){0,60}\)|${POLICY_VALUE}))?(?: {0,20}; {0,20}[a-z*][a-z0-9_.*-]{0,80}(?:=${POLICY_VALUE})?){0,10}$`,
);

const permissionsPolicyUnreadable: PackPageCheck = {
  ...BASE,
  id: "permissions-policy-unreadable",
  title: "Permissions-Policy is written in a form browsers ignore",
  severity: "low",
  cwe: "CWE-16",
  owasp: "A05:2021",
  evidenceNote:
    "An entry of the Permissions-Policy header breaks the syntax the specification defines, and a browser drops the whole header for it.",
  seoDescription:
    "A Permissions-Policy header in the old Feature-Policy form, such as camera 'none', cannot be parsed, so browsers ignore the whole header.",
  description:
    "The response sends a Permissions-Policy header that browsers cannot read, so they drop all of it and every feature keeps its default.",
  riskImpact:
    "The site believes it turned off the camera, the microphone or the location, and nothing is turned off. A script or a frame on the page can still ask the visitor for them.",
  explanation:
    "Permissions-Policy replaced Feature-Policy and changed the way it is written. The old header listed features as camera 'none'; microphone 'self'. The new one is a structured field: camera=(), microphone=(self), with commas between the features, brackets around the list and double quotes around an address. One entry a browser cannot read makes it drop all of them, and the only sign is a line in the console. A feature the browser does not know is fine and is not reported here.",
  fixSteps: [
    "Write each feature as name=(list): camera=() turns it off, camera=(self) keeps it for this site.",
    "Put commas between the features, not semicolons.",
    'Put an address in double quotes, and write self without quotes: geolocation=(self "https://maps.example.com").',
    "Load the page and check that the browser's console no longer shows an error about the header.",
  ],
  codeExamples: [
    example(
      "nginx",
      "nginx",
      `add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;`,
    ),
  ],
  references: [
    "https://www.w3.org/TR/permissions-policy/",
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy",
  ],
  run(ctx) {
    const value = header(ctx, "permissions-policy");
    if (!value) return null;
    const broken = value
      .split(",")
      .map((entry) => entry.trim())
      .find((entry) => !POLICY_ENTRY.test(entry));
    if (broken === undefined) return null;
    return {
      evidence: `Permissions-Policy has ${broken ? `the entry ${JSON.stringify(broken.slice(0, 120))}` : "an empty entry"}, which browsers cannot read, so they ignore the whole header.`,
      excerpts: [excerpt("Permissions-Policy", value)],
    };
  },
};

const LEAKY_REFERRER = new Set(["unsafe-url", "no-referrer-when-downgrade"]);

const referrerUnsafeList: PackPageCheck = {
  ...BASE,
  id: "referrer-policy-unsafe-in-token-list",
  title: "Referrer-Policy list ends on a policy that sends the full URL",
  shortTitle: "Referrer-Policy list ends on a leaky token",
  severity: "medium",
  cwe: "CWE-200",
  owasp: "A01:2021",
  evidenceNote:
    "The last recognised token in the Referrer-Policy list is the one browsers apply, and it sends the full address.",
  seoDescription:
    "A Referrer-Policy list such as no-referrer, unsafe-url applies its last recognised token, which here sends the full URL to other sites.",
  description:
    "The Referrer-Policy header is a list, and the token a browser applies, the last one it recognises, is unsafe-url or no-referrer-when-downgrade.",
  riskImpact:
    "Every link, image and script request to another site carries the full address of the page, including its query string. Reset links, share tokens and search terms in those addresses reach every third party the page loads.",
  explanation:
    "A list in Referrer-Policy exists so a browser that does not know a newer token can fall back to an older one, which means the browser reads the list from the end. no-referrer, unsafe-url looks as if it starts strict and ends in the leaky one, and the leaky one wins. The existing check referrer-policy-unsafe reads a header with a single value, so it reports unsafe-url alone and misses the same token at the end of a list; this check reports lists only. A list that ends in a strict token, such as unsafe-url, no-referrer, is left alone.",
  fixSteps: [
    "Put the policy you want last: strict-origin-when-cross-origin, or no-referrer.",
    "Keep any older token first only as a fallback for a token browsers may not know.",
    "Check the policy a page ends up with in the browser's developer tools.",
  ],
  codeExamples: [
    example(
      "Wrong and right",
      "http",
      `# Applies unsafe-url
Referrer-Policy: no-referrer, unsafe-url

# Applies strict-origin-when-cross-origin
Referrer-Policy: unsafe-url, strict-origin-when-cross-origin`,
    ),
  ],
  references: [REF_REFERRER, REF_MDN_REFERRER],
  run(ctx) {
    const value = header(ctx, "referrer-policy");
    const list = tokens(value);
    if (list.length < 2) return null;
    const known = list.filter((t) => REFERRER_TOKENS.has(t));
    const applied = known[known.length - 1];
    if (!applied || !LEAKY_REFERRER.has(applied)) return null;
    return {
      evidence: `Referrer-Policy is the list ${JSON.stringify(value.slice(0, 120))}, and browsers apply its last recognised token, ${applied}, which sends the full URL to other sites.`,
      excerpts: [excerpt("Referrer-Policy", value)],
    };
  },
};

const COOP_VALUES = new Set([
  "unsafe-none",
  "same-origin",
  "same-origin-allow-popups",
  "noopener-allow-popups",
]);
const COEP_VALUES = new Set(["unsafe-none", "require-corp", "credentialless"]);
const CORP_VALUES = new Set(["same-origin", "same-site", "cross-origin"]);

function invalidValue(
  name: string,
  allowed: ReadonlySet<string>,
  ctx: PageContext,
) {
  const value = header(ctx, name);
  if (!value) return null;
  const bad = tokens(value).filter((t) => !allowed.has(t));
  if (bad.length === 0) return null;
  return { value, bad: bad[0]! };
}

const coopInvalid: PackPageCheck = {
  ...BASE,
  id: "coop-invalid-value",
  title: "Cross-Origin-Opener-Policy has a value browsers do not accept",
  shortTitle: "COOP has an invalid value",
  severity: "low",
  cwe: "CWE-693",
  evidenceNote:
    "The Cross-Origin-Opener-Policy value is not one of the values the HTML standard defines.",
  seoDescription:
    "Cross-Origin-Opener-Policy with a value such as same-site is ignored by browsers, so the window isolation it was meant to give is off.",
  description:
    "The response sends Cross-Origin-Opener-Policy with a value the HTML standard does not define, so browsers treat the header as absent.",
  riskImpact:
    "A page that opens or is opened by a window on another origin keeps the reference between them. The site meant to cut it and did not, and the header's presence hides that from anyone reading the response.",
  explanation:
    "The header takes unsafe-none, same-origin-allow-popups, same-origin or noopener-allow-popups, optionally with a report-to parameter. Anything else, such as same-site or same_origin, fails to parse and the page gets the default, unsafe-none. The check compares without regard to case and ignores quotes and parameters, so it only fires on a value that no reading of the standard accepts. The older coop-unsafe-none reports the explicit opt-out; this is a header that tried to opt in and failed.",
  fixSteps: [
    "Use same-origin for a page that does not need to talk to windows on other origins.",
    "Use same-origin-allow-popups when it opens sign-in or payment popups on another origin.",
    "Add a Cross-Origin-Opener-Policy-Report-Only header first if you are unsure what a policy would break.",
  ],
  codeExamples: [
    example(
      "nginx",
      "nginx",
      `add_header Cross-Origin-Opener-Policy "same-origin" always;`,
    ),
  ],
  references: [
    "https://html.spec.whatwg.org/multipage/browsers.html#cross-origin-opener-policies",
    REF_MDN_COOP,
  ],
  run(ctx) {
    const bad = invalidValue("cross-origin-opener-policy", COOP_VALUES, ctx);
    if (!bad) return null;
    return {
      evidence: `Cross-Origin-Opener-Policy has the value ${JSON.stringify(bad.bad)}, which is not one of unsafe-none, same-origin-allow-popups, same-origin or noopener-allow-popups, so browsers ignore the header.`,
      excerpts: [excerpt("Cross-Origin-Opener-Policy", bad.value)],
    };
  },
};

const coepInvalid: PackPageCheck = {
  ...BASE,
  id: "coep-invalid-value",
  title: "Cross-Origin-Embedder-Policy has a value browsers do not accept",
  shortTitle: "COEP has an invalid value",
  severity: "low",
  cwe: "CWE-693",
  evidenceNote:
    "The Cross-Origin-Embedder-Policy value is not one of the three values the HTML standard defines.",
  seoDescription:
    "Cross-Origin-Embedder-Policy with a value such as require_corp is ignored by browsers, so cross-origin isolation never switches on.",
  description:
    "The response sends Cross-Origin-Embedder-Policy with a value the HTML standard does not define, so browsers treat the header as absent.",
  riskImpact:
    "Cross-origin isolation is off, and features that need it, such as SharedArrayBuffer and precise timers, stay off with it. The page also lacks the process separation that COOP and COEP give together, while its owner believes it is there.",
  explanation:
    "The header takes unsafe-none, require-corp or credentialless. require_corp, require-cors and a bare true are common slips and all fail to parse, which leaves the default, unsafe-none. The check compares without regard to case and ignores quotes and parameters. It is low because nothing breaks and nothing is exposed that was not already; the finding is that a control the site wrote does not exist.",
  fixSteps: [
    "Use require-corp, or credentialless if third-party resources cannot send Cross-Origin-Resource-Policy.",
    "Pair it with Cross-Origin-Opener-Policy: same-origin, because isolation needs both.",
    "Confirm window.crossOriginIsolated is true in the page's console.",
  ],
  codeExamples: [
    example(
      "nginx",
      "nginx",
      `add_header Cross-Origin-Opener-Policy "same-origin" always;
add_header Cross-Origin-Embedder-Policy "require-corp" always;`,
    ),
  ],
  references: [
    "https://html.spec.whatwg.org/multipage/browsers.html#coep",
    REF_MDN_COEP,
  ],
  run(ctx) {
    const bad = invalidValue("cross-origin-embedder-policy", COEP_VALUES, ctx);
    if (!bad) return null;
    return {
      evidence: `Cross-Origin-Embedder-Policy has the value ${JSON.stringify(bad.bad)}, which is not one of unsafe-none, require-corp or credentialless, so browsers ignore the header.`,
      excerpts: [excerpt("Cross-Origin-Embedder-Policy", bad.value)],
    };
  },
};

const corpInvalid: PackPageCheck = {
  ...BASE,
  id: "corp-invalid-value",
  title: "Cross-Origin-Resource-Policy has a value browsers do not accept",
  shortTitle: "CORP has an invalid value",
  severity: "low",
  cwe: "CWE-693",
  evidenceNote:
    "The Cross-Origin-Resource-Policy value is not one of the three values the Fetch standard defines.",
  seoDescription:
    "Cross-Origin-Resource-Policy with a value such as same-domain is ignored by browsers, so other sites can still load the resource.",
  description:
    "The response sends Cross-Origin-Resource-Policy with a value the Fetch standard does not define, so browsers ignore it and any site may embed the response.",
  riskImpact:
    "The header exists to stop other sites from loading this response into their own pages, where a speculative-execution or timing attack can read it. With an invalid value that protection is not there.",
  explanation:
    "The header takes same-origin, same-site or cross-origin. A value like same-domain or true is not parsed and the response is treated as if the header were absent. The check compares without regard to case and ignores quotes. It is low: it reports a control that does nothing, on a response that may or may not hold anything private.",
  fixSteps: [
    "Use same-origin for responses only your own pages embed, or same-site for your own subdomains.",
    "Use cross-origin only for resources meant to be embedded anywhere, such as public fonts.",
    "Reload with the network panel open and confirm no other site can embed the response.",
  ],
  codeExamples: [
    example(
      "nginx",
      "nginx",
      `add_header Cross-Origin-Resource-Policy "same-origin" always;`,
    ),
  ],
  references: [
    "https://fetch.spec.whatwg.org/#cross-origin-resource-policy-header",
    REF_MDN_CORP,
  ],
  run(ctx) {
    const bad = invalidValue("cross-origin-resource-policy", CORP_VALUES, ctx);
    if (!bad) return null;
    return {
      evidence: `Cross-Origin-Resource-Policy has the value ${JSON.stringify(bad.bad)}, which is not one of same-origin, same-site or cross-origin, so browsers ignore the header.`,
      excerpts: [excerpt("Cross-Origin-Resource-Policy", bad.value)],
    };
  },
};

const isolationCannot: PackPageCheck = {
  ...BASE,
  id: "coop-coep-cannot-isolate",
  title: "COOP and COEP are both set and still cannot isolate the page",
  shortTitle: "COOP and COEP cannot isolate the page",
  severity: "info",
  cwe: "CWE-693",
  evidenceNote:
    "COEP asks for isolation with require-corp or credentialless, and COOP is not same-origin, so the pair cannot isolate.",
  seoDescription:
    "Cross-Origin-Embedder-Policy asks for isolation with require-corp or credentialless, but Cross-Origin-Opener-Policy is not same-origin.",
  description:
    "The response sets Cross-Origin-Embedder-Policy to require-corp or credentialless and Cross-Origin-Opener-Policy to something other than same-origin, so the pair does not meet the rule for cross-origin isolation.",
  riskImpact:
    "The site is paying for isolation, because COEP blocks cross-origin resources that do not opt in, and not getting it: window.crossOriginIsolated stays false, so SharedArrayBuffer is unavailable and the page keeps the weaker process separation.",
  explanation:
    "A page is cross-origin isolated only when COOP is same-origin and COEP is require-corp or credentialless. A COEP of require-corp or credentialless next to any other COOP, such as same-origin-allow-popups or unsafe-none, is a policy half applied. The check needs both headers, both valid. An explicit COEP of unsafe-none costs the site nothing and is left alone, so COOP same-origin with COEP unsafe-none is not reported. The inline-script checks coep-credentialless and shared-array-buffer-not-isolated need a script that depends on isolation; this one does not, and reads the headers alone.",
  fixSteps: [
    "Set Cross-Origin-Opener-Policy: same-origin.",
    "Set Cross-Origin-Embedder-Policy: require-corp, or credentialless if third-party resources cannot opt in.",
    "If isolation is not wanted, drop the COEP header so the site does not pay for it.",
    "Confirm window.crossOriginIsolated is true in the page's console.",
  ],
  codeExamples: [
    example(
      "nginx",
      "nginx",
      `add_header Cross-Origin-Opener-Policy "same-origin" always;
add_header Cross-Origin-Embedder-Policy "require-corp" always;`,
    ),
  ],
  references: [REF_MDN_ISOLATION, "https://web.dev/articles/coop-coep"],
  run(ctx) {
    const coopRaw = header(ctx, "cross-origin-opener-policy");
    const coepRaw = header(ctx, "cross-origin-embedder-policy");
    if (!coopRaw || !coepRaw) return null;
    const coop = tokens(coopRaw);
    const coep = tokens(coepRaw);
    if (coop.length !== 1 || coep.length !== 1) return null;
    const [a] = coop;
    const [b] = coep;
    if (!COOP_VALUES.has(a!) || !COEP_VALUES.has(b!)) return null;
    if (b === "unsafe-none" || a === "same-origin") return null;
    return {
      evidence: `Cross-Origin-Opener-Policy is ${a} and Cross-Origin-Embedder-Policy is ${b}, which does not isolate the page: that needs same-origin with require-corp or credentialless.`,
      excerpts: [
        excerpt("Cross-Origin-Opener-Policy", coopRaw),
        excerpt("Cross-Origin-Embedder-Policy", coepRaw),
      ],
    };
  },
};

const oacOptOut: PackPageCheck = {
  ...BASE,
  id: "origin-agent-cluster-opted-out",
  title: "Origin-Agent-Cluster opts the page out of origin isolation",
  severity: "info",
  cwe: "CWE-693",
  evidenceNote:
    "The Origin-Agent-Cluster header is the valid value ?0, which turns origin-keyed isolation off.",
  seoDescription:
    "Origin-Agent-Cluster: ?0 turns off the origin-keyed isolation browsers apply by default, so sibling subdomains can share a process.",
  description:
    "The response sends Origin-Agent-Cluster: ?0, which asks the browser not to give this origin its own agent cluster.",
  riskImpact:
    "Browsers key pages by origin by default. With ?0 the page can again share an agent with other origins of the same site that opt out too, which brings back document.domain and shared memory between subdomains, and a bug on one of them can reach this page.",
  explanation:
    "Origin-Agent-Cluster is a structured-header boolean. ?1 asks for isolation and ?0 asks for the older, looser grouping, which Chrome keeps for sites that still set document.domain. The value is valid, so the older origin-agent-cluster-invalid-value does not fire; this reports a valid header that undoes a default. It is info because the sibling origin has to opt out as well, and sites that rely on document.domain do it knowingly.",
  fixSteps: [
    "Remove the header, or set Origin-Agent-Cluster: ?1.",
    "If the page sets document.domain, replace it with postMessage or a shared API between the origins.",
    "Check every subdomain that shares the setting, because the grouping needs both sides.",
  ],
  codeExamples: [
    example("nginx", "nginx", `add_header Origin-Agent-Cluster "?1" always;`),
  ],
  references: [
    "https://html.spec.whatwg.org/multipage/origin.html#origin-keyed-agent-clusters",
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Origin-Agent-Cluster",
  ],
  run(ctx) {
    const value = header(ctx, "origin-agent-cluster");
    if (value.split(";")[0]!.trim() !== "?0") return null;
    return {
      evidence:
        "Origin-Agent-Cluster is ?0, which opts the page out of origin-keyed isolation.",
      excerpts: [excerpt("Origin-Agent-Cluster", value)],
    };
  },
};

const expectCt: PackPageCheck = {
  ...BASE,
  id: "expect-ct-header-present",
  title: "Expect-CT is sent but browsers no longer read it",
  severity: "info",
  cwe: "CWE-16",
  evidenceNote:
    "The response carries an Expect-CT header, which current browsers ignore.",
  seoDescription:
    "Expect-CT was retired when Certificate Transparency became mandatory, so the header is dead weight and enforces nothing in any current browser.",
  description:
    "The response sends an Expect-CT header. Browsers dropped support for it after Chrome 107, because Certificate Transparency is now required for every public certificate.",
  riskImpact:
    "Nothing is exposed. The risk is a false belief: someone reading the headers may take enforce as a control that blocks a misissued certificate, and it does not.",
  explanation:
    "Expect-CT let a site ask the browser to report or refuse certificates without proof of logging. Chrome removed it in version 107 and no other browser enforced it. The header is a leftover from a hardening guide written before that. The check reports its presence only; a missing Expect-CT is not a finding and the old check for it was retired.",
  fixSteps: [
    "Delete the Expect-CT header from the server, proxy or CDN configuration.",
    "Watch certificate issuance for your domains through a Certificate Transparency monitor instead.",
    "Use a CAA record to limit which certificate authorities may issue for the domain.",
  ],
  codeExamples: [
    example(
      "nginx",
      "nginx",
      `# remove\n# add_header Expect-CT "max-age=86400, enforce";`,
    ),
  ],
  references: [
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Expect-CT",
    "https://chromestatus.com/feature/6244547273687040",
  ],
  run(ctx) {
    const value = header(ctx, "expect-ct");
    if (!value) return null;
    return {
      evidence:
        "The response sends Expect-CT, a header current browsers ignore, so it enforces nothing.",
      excerpts: [excerpt("Expect-CT", value)],
    };
  },
};

const hpkp: PackPageCheck = {
  ...BASE,
  id: "hpkp-header-present",
  title: "Public-Key-Pins is sent but browsers no longer read it",
  severity: "info",
  cwe: "CWE-16",
  evidenceNote:
    "The response carries a Public-Key-Pins header, which browsers removed years ago.",
  seoDescription:
    "Public-Key-Pins (HPKP) was removed from browsers after it proved easy to lock yourself out, so the header pins nothing in a current browser.",
  description:
    "The response sends Public-Key-Pins or Public-Key-Pins-Report-Only. HPKP was removed from Chrome in version 72 and from Firefox in version 72.",
  riskImpact:
    "The header pins nothing in a current browser, so it gives no protection against a misissued certificate. A visitor with a very old browser that still honours it could be locked out of the site for the length of max-age if the pinned key is lost.",
  explanation:
    "HPKP pinned a set of public keys for a host. It was abandoned because a mistake or an attacker who briefly controlled the header could make the site unreachable for months. The check reports the header being present, not absent, and names which of the two header names the response used.",
  fixSteps: [
    "Delete the Public-Key-Pins and Public-Key-Pins-Report-Only headers.",
    "Use a CAA record and Certificate Transparency monitoring to catch a misissued certificate.",
    "If an old pin may still be cached by a visitor, keep serving the pinned key until max-age has passed.",
  ],
  codeExamples: [
    example(
      "nginx",
      "nginx",
      `# remove\n# add_header Public-Key-Pins 'pin-sha256="..."; max-age=5184000';`,
    ),
  ],
  references: [
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Public-Key-Pins",
    "https://www.rfc-editor.org/rfc/rfc7469",
  ],
  run(ctx) {
    for (const name of ["public-key-pins", "public-key-pins-report-only"]) {
      const value = header(ctx, name);
      if (!value) continue;
      return {
        evidence: `The response sends ${name === "public-key-pins" ? "Public-Key-Pins" : "Public-Key-Pins-Report-Only"}, a header browsers removed, so it pins nothing.`,
        excerpts: [excerpt(name, value)],
      };
    }
    return null;
  },
};

/** The URL of every endpoint of the Report-To group a NEL header names. */
function reportToEndpoints(reportTo: string, group: string): string[] {
  if (reportTo.length > 2000) return [];
  let groups: unknown;
  try {
    groups = JSON.parse(`[${reportTo}]`);
  } catch {
    return [];
  }
  if (!Array.isArray(groups)) return [];
  const urls: string[] = [];
  for (const g of groups) {
    if (
      !g ||
      typeof g !== "object" ||
      (g as { group?: unknown }).group !== group
    )
      continue;
    const endpoints = (g as { endpoints?: unknown }).endpoints;
    if (!Array.isArray(endpoints)) continue;
    for (const e of endpoints) {
      const url = (e as { url?: unknown } | null)?.url;
      if (typeof url === "string") urls.push(url);
    }
  }
  return urls;
}

const nelThirdParty: PackPageCheck = {
  ...BASE,
  id: "nel-reports-successes-to-third-party",
  title: "NEL sends a report for successful requests to another site",
  severity: "info",
  needs: ["https"],
  cwe: "CWE-359",
  owasp: "A01:2021",
  evidenceNote:
    "The NEL header sets a success_fraction above zero and its Report-To group delivers to a different registrable domain.",
  seoDescription:
    "Network Error Logging with a success fraction above zero makes visitors' browsers report ordinary page loads to a host outside the site.",
  description:
    "The response sets Network Error Logging with a success_fraction above zero, and the Report-To group it names delivers to a host on another domain.",
  riskImpact:
    "Each visitor's browser sends a report for the share of successful requests the fraction names. A report carries the address requested, the visitor's IP address, the status and timings, so the other party receives a sample of who loaded what.",
  explanation:
    "NEL's default success_fraction is 0, which reports only failures. Cloudflare and most vendors send 0.0. A value above zero turns on reporting of ordinary successes, and the report goes to the url in the Report-To group named by report_to. The check needs all three facts in the response: the fraction, the group, and an endpoint whose registrable domain differs from the page's. A group name with no Report-To entry in the response is not guessed at. It is info because sites that pay a monitoring vendor do this on purpose; the point is that the visitor data leaves the site and the privacy notice should say so.",
  fixSteps: [
    "Set success_fraction to 0 unless you need success sampling, and failure_fraction to a small value.",
    "If sampling is wanted, use a collector you run, on your own domain.",
    "Name the vendor and the data in the privacy notice if reports go to one.",
  ],
  codeExamples: [
    example(
      "Failures only",
      "http",
      `NEL: {"report_to":"nel","max_age":2592000,"failure_fraction":0.05,"success_fraction":0}
Report-To: {"group":"nel","max_age":2592000,"endpoints":[{"url":"https://reports.example.com/nel"}]}`,
    ),
  ],
  references: [
    "https://www.w3.org/TR/network-error-logging/",
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/NEL",
  ],
  run(ctx) {
    const nel = header(ctx, "nel");
    const reportTo = header(ctx, "report-to");
    if (!nel || !reportTo || nel.length > 1000) return null;
    let policy: unknown;
    try {
      policy = JSON.parse(nel);
    } catch {
      return null;
    }
    const { success_fraction: fraction, report_to: group } = (policy ?? {}) as {
      success_fraction?: unknown;
      report_to?: unknown;
    };
    if (typeof fraction !== "number" || !(fraction > 0) || fraction > 1)
      return null;
    if (typeof group !== "string") return null;
    const pageDomain = extractRootDomain(ctx.hostname);
    for (const url of reportToEndpoints(reportTo, group)) {
      let host: string;
      let origin: string;
      try {
        const u = new URL(url);
        if (u.protocol !== "https:") continue;
        host = u.hostname;
        origin = u.origin;
      } catch {
        continue;
      }
      if (extractRootDomain(host) === pageDomain) continue;
      return {
        evidence: `NEL asks browsers to report ${+(fraction * 100).toFixed(2)}% of successful requests, and the Report-To group ${JSON.stringify(group)} delivers them to ${origin}, outside ${pageDomain}.`,
        excerpts: [excerpt("NEL", nel), excerpt("Report-To endpoint", origin)],
      };
    }
    return null;
  },
};

const CLEAR_SITE_DATA_TYPES = new Set([
  "cache",
  "clienthints",
  "cookies",
  "storage",
  "executioncontexts",
  "prefetchcache",
  "prerendercache",
  "*",
]);

const clearSiteData: PackPageCheck = {
  ...BASE,
  id: "clear-site-data-ignored-values",
  title: "Clear-Site-Data has values browsers ignore",
  severity: "low",
  needs: ["https"],
  cwe: "CWE-693",
  evidenceNote:
    "At least one entry in the Clear-Site-Data header is not a quoted type the specification defines.",
  seoDescription:
    'Clear-Site-Data entries that are not quoted strings, such as cookies instead of "cookies", are ignored, so nothing is cleared at sign-out.',
  description:
    "The Clear-Site-Data header has entries that are not quoted strings or not a type the specification defines, so browsers skip them.",
  riskImpact:
    "The site sends the header to wipe cookies, storage or cache when a user signs out, and the entries that do not parse are skipped. The data stays on a shared computer after sign-out, and when no entry is valid the header does nothing.",
  explanation:
    'Each entry has to be a quoted string: "cache", "cookies", "storage", "executionContexts", "clientHints", "prefetchCache", "prerenderCache" or "*". Writing cookies, storage without the quotes is the usual slip, and the browser skips each entry it cannot read, one at a time. The check names the entries that are skipped. It reports low when no entry is valid, which means the header does nothing, and info when some entries still work. The older clear-site-data-missing reports a logout page without the header; this reports a header that is there and does not work.',
  fixSteps: [
    'Quote every type: Clear-Site-Data: "cache", "cookies", "storage".',
    "Use only the types listed in the specification, spelled exactly.",
    "Send the header on the sign-out response over HTTPS, and test it in a browser's Application panel.",
  ],
  codeExamples: [
    example(
      "Wrong and right",
      "http",
      `# Ignored
Clear-Site-Data: cache, cookies

# In effect
Clear-Site-Data: "cache", "cookies"`,
    ),
  ],
  references: [
    "https://www.w3.org/TR/clear-site-data/",
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Clear-Site-Data",
  ],
  run(ctx) {
    const value = header(ctx, "clear-site-data");
    if (!value) return null;
    const entries = value
      .split(",")
      .map((e) => e.trim())
      .filter(Boolean);
    const ignored: string[] = [];
    let valid = 0;
    for (const entry of entries) {
      const q = P.quoted.exec(entry);
      if (q && CLEAR_SITE_DATA_TYPES.has(q[1]!.toLowerCase())) valid++;
      else ignored.push(entry.slice(0, 40));
    }
    if (ignored.length === 0) return null;
    return {
      evidence: `Clear-Site-Data has ${ignored.length} entr${ignored.length === 1 ? "y" : "ies"} browsers skip (${ignored
        .slice(0, 5)
        .map((e) => JSON.stringify(e))
        .join(
          ", ",
        )}), and ${valid === 0 ? "none of its entries works" : `${valid} still work`}.`,
      ...(valid > 0 ? { severity: "info" as const } : {}),
      excerpts: [excerpt("Clear-Site-Data", value)],
    };
  },
};

const serverTimingInternal: PackPageCheck = {
  ...BASE,
  id: "server-timing-internal-address",
  title: "Server-Timing names an internal address",
  severity: "low",
  dedupeGroup: "server-timing-disclosure",
  cwe: "CWE-200",
  evidenceNote:
    "A Server-Timing metric carries a private IP address or an internal host name.",
  seoDescription:
    "A Server-Timing header that names a private IP address or an internal host tells visitors how the backend is laid out and what it is called.",
  description:
    "The response's Server-Timing header carries a private IP address or an internal host name, in a metric name or its description.",
  riskImpact:
    "The header goes to every visitor and, with Timing-Allow-Origin, to scripts on other sites. A private address or a name such as db-3.prod.internal is a map of the network behind the proxy, which is what an attacker needs for a server-side request forgery or a pivot.",
  explanation:
    "Server-Timing is meant for durations. Some stacks put the upstream's address or host name in the description so a developer can see which node answered. The check reads the metric names and desc values and fires on an RFC 1918 or loopback IPv4 address, or a name ending in .internal, .local, .lan, .corp, .intranet or home.arpa. Public addresses and ordinary names are left alone. The older server-timing-exposure fires on metric names such as db or sql; this reads for addresses and hosts.",
  fixSteps: [
    "Remove upstream addresses and host names from Server-Timing in production.",
    "Keep durations and generic names such as app, db or cache, or send the header only to your own IP range.",
    "Strip the header at the edge if the application cannot be changed.",
  ],
  codeExamples: [
    example(
      "nginx (drop the header)",
      "nginx",
      `proxy_hide_header Server-Timing;`,
    ),
  ],
  references: [
    "https://www.w3.org/TR/server-timing/",
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Server-Timing",
  ],
  run(ctx) {
    const value = header(ctx, "server-timing");
    if (!value) return null;
    const ip = P.privateIpv4.exec(value);
    const host = P.internalHost.exec(value);
    const found = ip?.[0] ?? host?.[0];
    if (!found) return null;
    return {
      evidence: `Server-Timing names the internal ${ip ? "address" : "host"} ${found}.`,
      excerpts: [excerpt("Server-Timing", value)],
    };
  },
};

export const pack: CheckPack = {
  pageChecks: [
    hstsMaxAgeZero,
    hstsDuplicate,
    hstsComma,
    referrerNoToken,
    referrerUnsafeList,
    permissionsPolicyUnreadable,
    coopInvalid,
    coepInvalid,
    corpInvalid,
    isolationCannot,
    oacOptOut,
    expectCt,
    hpkp,
    nelThirdParty,
    clearSiteData,
    serverTimingInternal,
  ],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
