import { excerpt } from "../check-types";
import type { CheckHit } from "../check-types";
import { extractRootDomain } from "../root-domain";
import { pluralize } from "@/lib/ui/plural";
import type { CheckPack, PackPageCheck } from "./types";

/**
 * Check pack: cross-origin policy.
 *
 * Every check here reads something the scan already received: the CORS
 * headers of the main response, or the page's own inline script and markup.
 * Nothing is requested and nothing is sent.
 *
 * Dropped against what the scanner already has (the existing check wins):
 *   Access-Control-Allow-Origin * with credentials   cors-credentials-wildcard
 *   Allow-Origin null                                 cors-null-origin-allowed
 *   Allow-Headers * (with or without credentials)     access-control-allow-headers-wildcard
 *   Expose-Headers naming Authorization or Set-Cookie access-control-expose
 *   a message listener that never reads event.origin  postmessage-no-origin-check
 *   JSONP on a script (callback=)                     jsonp-endpoint, jsonp-callback-endpoint, api-jsonp-callback
 *   document.domain assignment                        cs-document-domain-relaxation, document-domain-usage
 *   Timing-Allow-Origin *                             timing-allow-origin-wide, server-timing-allow-origin-public
 * Reflected-origin CORS stays the opt-in active probe.
 *
 * What is built here reports something those cannot: an origin check that is
 * present but can be satisfied by an attacker's host, a handler that writes
 * message data into the page, credentials granted to a cleartext or loopback
 * origin, and a third-party resource requested with cookies.
 */

const CWE_346 = "https://cwe.mitre.org/data/definitions/346.html";
const MDN_POSTMESSAGE =
  "https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage#security_concerns";
const MDN_CORS =
  "https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS#requests_with_credentials";

// ── Message listeners ──────────────────────────────────────────────────────

interface Listener {
  /** The name the handler gives the event. */
  param: string;
  /** The handler's source, cut at its closing brace. */
  body: string;
}

const LISTENER_START =
  /(?:addEventListener\s*\(\s*["']message["']\s*,|\bonmessage\s*=)\s*(?:async\s+)?(?:function\s*[\w$]{0,40}\s*\(\s*([A-Za-z_$][\w$]*)|\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*=>)/g;

const HANDLER_MAX = 4000;
/** A page has a handful; a script of nothing else is not read past this. */
const MAX_LISTENERS = 25;

/**
 * The handler's text from where its parameter ends to its closing brace. A
 * brace inside a string can end it early or late by a little, which only
 * narrows or widens what is read.
 */
function handlerBody(script: string, from: number): string {
  const end = Math.min(script.length, from + HANDLER_MAX);
  const open = script.indexOf("{", from);
  // An arrow with an expression body has no brace of its own.
  if (open === -1 || open > from + 80) return script.slice(from, from + 300);
  let depth = 0;
  for (let i = open; i < end; i++) {
    const c = script[i];
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return script.slice(open, i + 1);
  }
  return script.slice(open, end);
}

/** Message listeners whose handler is written out here, so its body is visible. */
function listeners(script: string): Listener[] {
  const found: Listener[] = [];
  if (script.indexOf("message") === -1) return found;
  LISTENER_START.lastIndex = 0;
  let m: RegExpExecArray | null;
  while (
    found.length < MAX_LISTENERS &&
    (m = LISTENER_START.exec(script)) !== null
  ) {
    found.push({
      param: m[1] ?? m[2],
      body: handlerBody(script, m.index + m[0].length),
    });
  }
  return found;
}

const esc = (s: string) => s.replace(/[$]/g, "\\$&");

/** An exact comparison against the sender, wherever the allow-list lives. */
function comparesOrigin(l: Listener): boolean {
  const p = esc(l.param);
  return (
    new RegExp(`\\b${p}\\.origin\\s*[!=]==?`).test(l.body) ||
    new RegExp(`(?<![\\w$.])[\\w$]+\\(\\s*${p}\\.origin\\s*\\)`).test(l.body) ||
    new RegExp(
      `[\\w$\\]]\\.(?:has|includes|indexOf)\\(\\s*${p}\\.origin\\b`,
    ).test(l.body)
  );
}

interface WeakMatch {
  how: string;
  /** Why an attacker's host passes it. */
  bypass: string;
}

const STRING_METHODS =
  /^(?:indexOf|includes|startsWith|endsWith|search|match)$/;

/** The pattern is anchored at its end, so a longer host cannot satisfy it. */
const anchoredEnd = (source: string) => /(?:^|[^\\])\$\)*$/.test(source);

function weakOriginTest(l: Listener): WeakMatch | null {
  const p = esc(l.param);
  const str = new RegExp(
    `\\b${p}\\.origin\\s*\\.\\s*(indexOf|includes|startsWith|endsWith|search|match)\\s*\\(\\s*(["'\`])([^"'\`\\n]{1,120})\\2`,
  ).exec(l.body);
  if (str && STRING_METHODS.test(str[1])) {
    const [text, method, , lit] = str;
    // An origin never ends in a slash and never has a path, so a literal that
    // starts or ends with one can only fail closed. An endsWith of a whole
    // origin (scheme included) cannot be extended on the left either.
    if (method === "startsWith" && lit.endsWith("/")) return null;
    if (method === "endsWith" && /^(?:[./]|https?:\/\/)/.test(lit)) return null;
    const verb =
      method === "startsWith"
        ? "begins with"
        : method === "endsWith"
          ? "ends with"
          : "contains";
    return {
      how: text,
      bypass: `a host that only ${verb} "${lit}" passes, such as one the attacker registers`,
    };
  }
  const re = new RegExp(
    `(?:\\b${p}\\.origin\\s*\\.\\s*(?:match|search)\\s*\\(\\s*\\/((?:[^/\\\\\\n]|\\\\.){1,160})\\/[dgimsuvy]{0,6}|\\/((?:[^/\\\\\\n]|\\\\.){1,160})\\/[dgimsuvy]{0,6}\\s*\\.test\\s*\\(\\s*${p}\\.origin\\s*\\))`,
  ).exec(l.body);
  if (re) {
    const source = re[1] ?? re[2];
    if (anchoredEnd(source)) return null;
    return {
      how: re[0],
      bypass:
        "the pattern has no $ at its end, so a longer host that begins with the same text passes",
    };
  }
  return null;
}

const ONE_LINE = 200;
const clip = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, ONE_LINE);

const weakOriginCheck: PackPageCheck = {
  id: "postmessage-origin-check-bypassable",
  title:
    "Message listener checks the sender's origin in a way a look-alike host passes",
  shortTitle: "postMessage origin check can be bypassed",
  category: "client-side",
  severity: "medium",
  method: "script-analysis",
  evidenceClass: "inferred",
  evidenceNote:
    "The handler tests event.origin with a substring or an unanchored pattern, which a host the attacker registers can satisfy.",
  description:
    "An inline script listens for message events and decides whether to trust the sender with a substring test, a prefix test, an unanchored suffix test or an unanchored regular expression on event.origin.",
  riskImpact:
    "The listener is meant to accept messages from one site, but a page on a host the attacker registers (https://example.com.evil.test, https://evilexample.com) passes the same test. That page can open or frame this one and send messages the handler treats as its own partner's, which reaches whatever the handler does with them: change state, read a token, write into the page.",
  explanation:
    "event.origin is the exact scheme, host and port of the sender, so the safe comparison is equality against a list of full origins. indexOf, includes, search and match ask whether some text appears in the origin, startsWith asks whether it begins with it, and endsWith without a leading dot asks whether it ends with it. Each is satisfied by a longer host the attacker controls. A regular expression without a $ at its end has the same flaw. The check reads the inline script only, finds each listener whose handler is written out, and reports the first origin test of this kind unless the same handler also compares the origin exactly. It cannot see what the handler does after the test, or any script loaded from a file, so the rating is medium and the evidence is inferred.",
  fixSteps: [
    "Compare event.origin for equality with a full origin, or look it up in a Set of full origins.",
    "If subdomains must be allowed, parse the origin with new URL(event.origin) and compare the hostname for equality or with an endsWith that starts with a dot, and check the scheme too.",
    "Return early when the origin is not allowed, before reading event.data.",
  ],
  codeExamples: [
    {
      label: "Exact allow-list",
      language: "javascript",
      code: 'const ALLOWED = new Set(["https://app.example.com"]);\nwindow.addEventListener("message", (event) => {\n  if (!ALLOWED.has(event.origin)) return;\n  handle(event.data);\n});',
    },
  ],
  references: [
    MDN_POSTMESSAGE,
    CWE_346,
    "https://owasp.org/Top10/A05_2021-Security_Misconfiguration/",
  ],
  cwe: "CWE-346",
  owasp: "A05:2021",
  seoDescription:
    "Finds a postMessage listener that checks event.origin with indexOf, includes, startsWith or an unanchored regex that a look-alike host passes.",
  dedupeGroup: "postmessage-weak-origin",
  run(ctx) {
    for (const l of listeners(ctx.inlineScript)) {
      if (comparesOrigin(l)) continue;
      const weak = weakOriginTest(l);
      if (!weak) continue;
      return {
        evidence: `A message listener tests the sender with ${clip(weak.how)}: ${weak.bypass}.`,
        excerpts: [excerpt("origin test", weak.how)],
      };
    }
    return null;
  },
};

const SINKS: ReadonlyArray<{ name: string; re: (p: string) => RegExp }> = [
  {
    name: "innerHTML",
    re: (p) =>
      new RegExp(
        `\\.(?:innerHTML|outerHTML)\\s*\\+?=\\s*(?:["'\`][^"'\`\\n]{0,60}["'\`]\\s*\\+\\s*)?${p}\\.data\\b(?:\\.[\\w$]+)*\\s*(?:[;,)}\\n+]|$)`,
      ),
  },
  {
    name: "insertAdjacentHTML",
    re: (p) =>
      new RegExp(
        `\\.insertAdjacentHTML\\s*\\(\\s*["'][a-z]+["']\\s*,\\s*${p}\\.data\\b(?:\\.[\\w$]+)*\\s*\\)`,
      ),
  },
  {
    name: "document.write",
    re: (p) =>
      new RegExp(
        `document\\.write(?:ln)?\\s*\\(\\s*${p}\\.data\\b(?:\\.[\\w$]+)*\\s*\\)`,
      ),
  },
  {
    name: "jQuery .html()",
    re: (p) =>
      new RegExp(`\\.html\\s*\\(\\s*${p}\\.data\\b(?:\\.[\\w$]+)*\\s*\\)`),
  },
  {
    name: "eval",
    re: (p) =>
      new RegExp(`\\beval\\s*\\(\\s*${p}\\.data\\b(?:\\.[\\w$]+)*\\s*\\)`),
  },
  {
    name: "new Function",
    re: (p) =>
      new RegExp(
        `\\bnew\\s+Function\\s*\\([^)]{0,80}\\b${p}\\.data\\b(?:\\.[\\w$]+)*`,
      ),
  },
  {
    name: "a navigation",
    re: (p) =>
      new RegExp(
        `(?:\\blocation(?:\\.href)?\\s*=|\\blocation\\.(?:assign|replace)\\s*\\()\\s*${p}\\.data\\b(?:\\.[\\w$]+)*\\s*(?:[;,)}\\n]|$)`,
      ),
  },
];

function untrustedSink(l: Listener): { sink: string; text: string } | null {
  const p = esc(l.param);
  // Any look at the sender or the source window is an attempt at validation,
  // and whether it holds is the other checks' question.
  if (new RegExp(`\\b${p}\\.(?:origin|source)\\b`).test(l.body)) return null;
  for (const s of SINKS) {
    const m = s.re(p).exec(l.body);
    if (m) return { sink: s.name, text: m[0] };
  }
  return null;
}

const dataToSink: PackPageCheck = {
  id: "postmessage-data-to-sink-unchecked",
  title:
    "Message listener writes event.data into the page without looking at who sent it",
  shortTitle: "postMessage data reaches a DOM sink unchecked",
  category: "client-side",
  severity: "high",
  method: "script-analysis",
  evidenceClass: "inferred",
  confidence: 72,
  evidenceNote:
    "The handler passes event.data to a script or markup sink and never reads event.origin or event.source, read from the inline script.",
  description:
    "An inline script's message handler assigns event.data to innerHTML, document.write, eval, a jQuery .html() call or the location, and does not read event.origin or event.source anywhere in the handler.",
  riskImpact:
    "Any page that can open this one in a window or frame it can post a message, so the sender chooses the string that becomes markup, script or the next URL. For innerHTML and document.write that is script running on this site's origin, with the visitor's session, from a page the attacker hosts.",
  explanation:
    "A message event carries data from whichever window sent it. A handler that checks event.origin or event.source can narrow that to a partner, and this one does neither: it takes event.data straight into a sink. The check reads the inline script, finds each listener whose handler is written out, and reports one that assigns event.data directly to a sink. A value wrapped in a sanitiser, a textContent write or a handler that mentions event.origin or event.source is not reported. It differs from postmessage-no-origin-check, which reports any listener without an origin test and cannot see what the handler does: this one reports only the listener that also reaches a sink, so it is rated high and wins when both fire.",
  fixSteps: [
    "Check event.origin against a list of full origins before reading event.data, and return early on a mismatch.",
    "Write the data with textContent, or run it through a sanitiser such as DOMPurify before any HTML sink. Never pass it to eval or new Function.",
    "Validate the shape of the message (a type field from a fixed list) before acting on it.",
  ],
  codeExamples: [
    {
      label: "Check the sender, then write text",
      language: "javascript",
      code: 'window.addEventListener("message", (event) => {\n  if (event.origin !== "https://app.example.com") return;\n  if (typeof event.data !== "string") return;\n  banner.textContent = event.data;\n});',
    },
  ],
  references: [
    MDN_POSTMESSAGE,
    "https://cwe.mitre.org/data/definitions/79.html",
    "https://owasp.org/Top10/A03_2021-Injection/",
  ],
  cwe: "CWE-79",
  owasp: "A03:2021",
  seoDescription:
    "Finds a postMessage listener that writes event.data to innerHTML, document.write or eval without checking event.origin, a route to DOM XSS.",
  dedupeGroup: "postmessage-unchecked-listener",
  run(ctx) {
    for (const l of listeners(ctx.inlineScript)) {
      const hit = untrustedSink(l);
      if (!hit) continue;
      return {
        evidence: `A message listener passes event.data to ${hit.sink} (${clip(hit.text)}) and never reads event.origin or event.source.`,
        excerpts: [excerpt("handler", hit.text)],
      };
    }
    return null;
  },
};

// ── CORS headers that grant credentials to the wrong kind of origin ────────

const LOOPBACK =
  /^(?:localhost|.+\.localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\])$/i;

function grantedOrigin(headers: Headers): URL | null {
  const allow = headers.get("access-control-allow-origin")?.trim();
  if (!allow || allow.includes(",")) return null;
  if (
    headers.get("access-control-allow-credentials")?.trim().toLowerCase() !==
    "true"
  ) {
    return null;
  }
  try {
    const u = new URL(allow);
    // An origin has no path: anything else is not one and browsers refuse it.
    return u.origin === allow ? u : null;
  } catch {
    return null;
  }
}

const cleartextOrigin: PackPageCheck = {
  id: "cors-credentials-cleartext-origin",
  title: "CORS allows credentials for a plain HTTP origin",
  shortTitle: "CORS credentials granted to an HTTP origin",
  category: "headers",
  severity: "medium",
  method: "header-value",
  evidenceClass: "observed",
  evidenceNote:
    "Read from two response headers: Access-Control-Allow-Origin names an http:// origin and Access-Control-Allow-Credentials is true.",
  description:
    "Access-Control-Allow-Origin names an origin that uses http://, and Access-Control-Allow-Credentials is true, so pages on that origin may read this site's answers with the visitor's cookies attached.",
  riskImpact:
    "A page served over HTTP can be rewritten by anyone on the visitor's network, such as shared Wi-Fi or a hostile router. That attacker injects a script into the trusted origin's page, and the script reads this site's credentialed responses: account data, tokens, anything the endpoint returns to a logged-in user.",
  explanation:
    "Allow-Credentials true makes the browser send cookies with a cross-origin request and lets the named origin read the reply. The origin is trusted with the visitor's session, but a cleartext origin is only as trustworthy as the network between the visitor and it. The check reads the two headers on the response the scan fetched and reports an http:// origin that is not the scanned page's own origin and is not a loopback address (cors-credentials-loopback-origin covers those). An https:// origin, or an http:// one without Allow-Credentials, is not reported: without credentials the reply carries nothing that belongs to the visitor.",
  fixSteps: [
    "Serve the allowed origin over HTTPS and name its https:// form in Access-Control-Allow-Origin.",
    "Remove the http:// entry from the allow-list, and redirect that origin to HTTPS with HSTS.",
    "Keep the list to origins you operate, and compare the request's Origin against it exactly.",
  ],
  codeExamples: [
    {
      label: "Allow-list of HTTPS origins (Express)",
      language: "javascript",
      code: 'const ALLOWED = new Set(["https://app.example.com"]);\napp.use((req, res, next) => {\n  const origin = req.get("Origin");\n  if (origin && ALLOWED.has(origin)) {\n    res.set("Access-Control-Allow-Origin", origin);\n    res.set("Access-Control-Allow-Credentials", "true");\n    res.vary("Origin");\n  }\n  next();\n});',
    },
  ],
  references: [
    MDN_CORS,
    "https://fetch.spec.whatwg.org/#cors-protocol-and-credentials",
    "https://cwe.mitre.org/data/definitions/319.html",
  ],
  cwe: "CWE-319",
  owasp: "A02:2021",
  seoDescription:
    "Finds a CORS response that allows credentials for an http:// origin, which anyone on the network can script to read logged-in answers.",
  run(ctx) {
    const origin = grantedOrigin(ctx.headers);
    if (!origin || origin.protocol !== "http:") return null;
    if (LOOPBACK.test(origin.hostname) || origin.origin === ctx.origin)
      return null;
    return {
      evidence: `Access-Control-Allow-Origin is ${origin.origin}, a plain HTTP origin, and Access-Control-Allow-Credentials is true.`,
      excerpts: [
        excerpt("Access-Control-Allow-Origin", origin.origin),
        excerpt("Access-Control-Allow-Credentials", "true"),
      ],
    };
  },
};

const loopbackOrigin: PackPageCheck = {
  id: "cors-credentials-loopback-origin",
  title: "CORS allows credentials for a localhost origin",
  shortTitle: "CORS credentials granted to localhost",
  category: "headers",
  severity: "low",
  method: "header-value",
  evidenceClass: "observed",
  evidenceNote:
    "Read from two response headers: Access-Control-Allow-Origin names a localhost address and Access-Control-Allow-Credentials is true.",
  description:
    "Access-Control-Allow-Origin names localhost, 127.0.0.1 or another loopback address, and Access-Control-Allow-Credentials is true, on a site that is not itself running on loopback.",
  riskImpact:
    "Whatever web server runs on the visitor's own machine, on any port, is allowed to read this site's credentialed answers: a development server left running, a local tool with a web interface, a page served by another program. A malicious one reads the visitor's account data. The attacker needs code on the visitor's machine, which is why the rating is low.",
  explanation:
    "A localhost entry is usually a leftover from development that shipped to production. Browsers treat each loopback port as its own origin, but any program on the machine can open one, so the entry trusts every local web server. The check reads the two headers on the response the scan fetched and reports a loopback origin when the scanned host is not itself a loopback address. A localhost origin without Allow-Credentials is not reported: without cookies the reply holds nothing private.",
  fixSteps: [
    "Remove localhost, 127.0.0.1 and [::1] from the production allow-list.",
    "Keep development origins in a separate configuration that only the development environment loads.",
    "Test locally against a development API, not the production one.",
  ],
  codeExamples: [
    {
      label: "Development origins only outside production",
      language: "javascript",
      code: 'const ALLOWED = new Set(["https://app.example.com"]);\nif (process.env.NODE_ENV !== "production") ALLOWED.add("http://localhost:3000");',
    },
  ],
  references: [
    MDN_CORS,
    "https://portswigger.net/web-security/cors",
    "https://cwe.mitre.org/data/definitions/942.html",
  ],
  cwe: "CWE-942",
  owasp: "A05:2021",
  seoDescription:
    "Finds a CORS response that allows credentials for localhost or 127.0.0.1, a development origin left in a production allow-list.",
  run(ctx) {
    const origin = grantedOrigin(ctx.headers);
    if (!origin || !LOOPBACK.test(origin.hostname)) return null;
    if (LOOPBACK.test(ctx.hostname)) return null;
    return {
      evidence: `Access-Control-Allow-Origin is ${origin.origin}, a loopback address, and Access-Control-Allow-Credentials is true, on ${ctx.hostname}.`,
      excerpts: [
        excerpt("Access-Control-Allow-Origin", origin.origin),
        excerpt("Access-Control-Allow-Credentials", "true"),
      ],
    };
  },
};

// ── Third-party resources requested with cookies ───────────────────────────

const credentialedThirdParty: PackPageCheck = {
  id: "crossorigin-use-credentials-third-party",
  title: "Third-party script or stylesheet requested with cookies",
  shortTitle: "Third-party resource loaded with credentials",
  category: "client-side",
  severity: "info",
  method: "dom-structure",
  needs: ["html"],
  evidenceClass: "observed",
  evidenceNote:
    'Read from the page markup: a script or stylesheet on another site carries crossorigin="use-credentials".',
  description:
    'A script or stylesheet from a different site is loaded with crossorigin="use-credentials", so the browser sends that site\'s cookies with the request.',
  riskImpact:
    "The other site receives its own cookies with every page view, which lets it recognise the visitor across the sites that load it. Its reply is only readable when it answers with Access-Control-Allow-Credentials: true and this site's exact origin, so the attribute also shows the host has agreed to serve this page personalised files. A host that serves a different script to a logged-in visitor is a larger prize for anyone who compromises it. This is information about the dependency, not a defect.",
  explanation:
    'The default for a cross-origin script or stylesheet with crossorigin is "anonymous", which sends no cookies. use-credentials is a deliberate opt-in and is rare on a public CDN: it belongs on a host the site runs, a partner that personalises a script, or a leftover from copying a snippet. The check compares registrable domains, so a script from a sibling subdomain such as static.example.com on a page at www.example.com is not reported. It reports the attribute, not a problem, and is rated info.',
  fixSteps: [
    'Use crossorigin="anonymous" unless the host really needs its cookies to answer.',
    "If it does, confirm the host is one you contract with, and pin the file with integrity so a change on their side is refused.",
    "Prefer serving the file from your own origin or a subdomain you control.",
  ],
  codeExamples: [
    {
      label: "Anonymous request with a hash",
      language: "html",
      code: '<script src="https://cdn.example.net/lib.js" integrity="sha384-..." crossorigin="anonymous"></script>',
    },
  ],
  references: [
    "https://developer.mozilla.org/en-US/docs/Web/HTML/Attributes/crossorigin",
    "https://html.spec.whatwg.org/multipage/urls-and-fetching.html#cors-settings-attributes",
    "https://owasp.org/Top10/A06_2021-Vulnerable_and_Outdated_Components/",
  ],
  cwe: "CWE-829",
  owasp: "A06:2021",
  seoDescription:
    'Finds a script or stylesheet from another site loaded with crossorigin="use-credentials", which sends that site its cookies on every visit.',
  run(ctx) {
    const mine = extractRootDomain(ctx.hostname);
    const hit = (
      origin: string | null,
      resolved: string | null,
      mode: string | null,
    ) => {
      if (mode === null || mode.trim().toLowerCase() !== "use-credentials")
        return null;
      if (!origin || !resolved) return null;
      try {
        return extractRootDomain(new URL(origin).hostname) === mine
          ? null
          : resolved;
      } catch {
        return null;
      }
    };
    const urls = [
      ...ctx.scripts
        .filter((s) => s.thirdParty)
        .map((s) => hit(s.origin, s.resolved, s.crossOrigin)),
      ...ctx.stylesheets
        .filter((s) => s.thirdParty)
        .map((s) => hit(s.origin, s.resolved, s.crossOrigin)),
    ].filter((u): u is string => u !== null);
    const distinct = [...new Set(urls)];
    if (distinct.length === 0) return null;
    const shown = distinct.slice(0, 3);
    const hitResult: CheckHit = {
      evidence: `${pluralize(distinct.length, "third-party resource")} requested with crossorigin="use-credentials": ${shown.join(", ")}${distinct.length > shown.length ? ", and more" : ""}.`,
      excerpts: shown.map((u) => excerpt("src or href", u)),
    };
    return hitResult;
  },
};

export const pack: CheckPack = {
  pageChecks: [
    weakOriginCheck,
    dataToSink,
    cleartextOrigin,
    loopbackOrigin,
    credentialedThirdParty,
  ],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
