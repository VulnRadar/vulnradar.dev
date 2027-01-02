/**
 * Content / page-structure detectors.
 *
 * Inspects the response body for HTML and JS issues that aren't quite
 * code (which lives in code.ts), cookies (cookies.ts), or secrets
 * (secrets-extended.ts). Examples: SRI on external assets, mixed
 * content, iframe sandboxing, deprecated HTML, accessibility.
 */

import {
  holdsDatabaseLogin,
  isPlaceholderPassword,
  extractScriptContents,
  findAwsAccessKeyIds,
  getEffectiveCsp,
  isFillerValue,
  isPlausibleAwsSecretKey,
  stripExampleContent,
  stripDocBlocks,
  isDemonstratedExample,
  NODE_STACK_FRAME,
  printedByServer,
  stripArticleProse,
  stripArticleQuotes,
  stripProse,
  withoutWorkerRequests,
  withProseStripped,
  externalEntityDeclarationAt,
  type EvidenceFn as DetectFn,
  printsPythonTrace,
} from "../_helpers";
import { plural, pluralize } from "@/lib/ui/plural";
import { safeFetch } from "../safe-fetch";
import { guardedCheck } from "../check-guard";
import { safeReadBody } from "../read-bounded-body";
import { versionBelow } from "../library-fingerprints";
import { SCANNER_UA } from "../user-agent";
import { DISCORD_HOST_RUN, hostPart } from "./code";
import { isSessionLikeName } from "../cookie-names";
import { startTagAt, startTagAttributes, tokenize } from "../html/tokenizer";
import { registrableDomain } from "../root-domain";
import { plainSlashView } from "./_plain-slashes";
import {
  assignmentsOf,
  callsTo,
  withoutStrings,
  isInString,
  looksBundled,
  OVER_HTTP,
  postsToAnyOrigin,
  storedCredentials,
  expressionsFrom,
  isPage,
  pickedFrom,
  REQUEST_DATA,
  RUNS_ON_A_SERVER,
  holdsLinkText,
  setBefore,
} from "./_sinks";
import { looksLikeNotFoundPage } from "./_not-found";
import { leadingHost, loadsFrom, urlRefs, type HostRule } from "./_url-hosts";
import {
  anyOpenTags,
  hasTagWith,
  htmlComments,
  liveTagsAt,
  openTags,
  openTagsAt,
  remembered,
  stripTagElements,
  tagElementContents,
  tagElements,
  tagsWith,
} from "./_tag-scan";
import {
  discordWebhookPattern,
  isDiscordHost,
} from "@/lib/net/discord-webhook";

/** A JSON Web Key's members, also inside a string of JSON. */
const JWK_TYPE = /\\?["']?kty\\?["']?\s{0,5}:\s{0,5}\\?["'](RSA|EC|OKP|oct)\b/;
const JWK_PRIVATE = /[{,\s]\\?["']?d\\?["']?\s{0,5}:\s{0,5}\\?["'][\w-]{43}/;
const JWK_SHARED = /[{,\s]\\?["']?k\\?["']?\s{0,5}:\s{0,5}\\?["'][\w-]{20}/;

/**
 * One error line as PHP's display_errors prints it: the level, the message,
 * then the file and line, with or without html_errors' <b> tags. The message
 * run is bounded, so each "Warning:" with no file after it costs at most one
 * line of 500 characters.
 */
const PHP_ERROR_LINE =
  /(?:\bPHP |<b>)?\b(?:Fatal error|Parse error|Warning|Notice|Deprecated|Recoverable fatal error|Strict Standards)(?:<\/b>)?:\s{1,4}[^\n]{1,500}?\bin\s{1,3}(?:<b>)?(?:\/|[A-Za-z]:\\)[^\s<>"']{1,300}\.(?:php\d?|phtml|inc)(?:<\/b>)?(?::\d{1,6}|\s{1,3}on line\s{1,3}(?:<b>)?\d{1,6})/;

/**
 * A form control named for a payment card. Matched against the control's name
 * and id with a boundary of anything that is not a letter or a digit on both
 * sides, which is looser than `\b` on one point that matters: `\b` does not
 * sit between `_` and a letter, so `cc_cvv` never matched `cvv`.
 */
const CARD_FIELD_NAME =
  /(?:^|[^a-z0-9])(?:card[-_ ]?num(?:ber)?|cc[-_ ]?num(?:ber)?|credit[-_ ]?card(?:[-_ ]?num(?:ber)?)?|cvv|cvc|cc[-_ ]?csc)(?:[^a-z0-9]|$)/i;

/** A field a recording must not hold, by its name with every word set apart. */
const REPLAY_SENSITIVE =
  /(?:^|-)ssn|ssn\d{0,2}(?:-|$)|social-?security|credit-?card|(?<!post|dis)card-?number|cvv/;

/** What keeps a field, or all of a box around it, out of a recording. */
const REPLAY_MASK = String.raw`(?:data-hj-(?:suppress|masked)|fs-exclude|fs-mask|data-clarity-mask|lr-(?:ignore|hide)|data-private|ph-no-capture)`;
const MASKED_BOX = new RegExp(
  String.raw`<(form|fieldset|section|div|label|p)\b[^<>]{0,500}${REPLAY_MASK}[^<>]{0,500}>(?![\s\S]*</\1\s*>)`,
  "i",
);

/** A field that is about a password and holds none, or a one-time code. */
const ABOUT_PASSWORD =
  /(?:password|passwd|pwd)[-_ ]?(?:hint|reset|recover|remind|e-?mail|user|question|answer|search|filter|label|length|strength|policy|expir|manager|less|protected|url|link|name)|(?:one[-_ ]?time|generated)[-_ ]?(?:password|passwd|pwd)/i;

/** An action that runs nothing: a form its own script handles. */
const NO_ACTION =
  /^\s*javascript:\s*(?:void\s*(?:\(\s*0?\s*\)|0)|(?:return\s+)?false|undefined|\/\/)?\s*;*\s*$/i;

/** AngularJS by its file name or package, with the version either gives. */
const ANGULARJS_SRC =
  /(?:^|[/=,])angular(?:js)?(?:[-.@]v?(\d{1,2})(?=\.)[\w.-]{0,40})?(?:\.min)?(?:[-.][0-9a-f]{6,40})?\.js(?:[?#&,]|$)|\/angular(?:\.js|js)?[@/]v?(\d{1,2})(?:\.[\w.-]{1,40})?(?:\/angular[\w.-]{0,60}\.js|[?#]|$)/i;

/** jQuery's version, in its file name, its folder, or WordPress's ?ver=. */
const JQUERY_VERSIONS = [
  /jquery[-.@_]?v?(\d+)\.(\d+)/i,
  /\/jquery\/v?(\d+)\.(\d+)[\w.-]{0,20}\/(?:dist\/)?jquery(?:\.slim)?(?:\.min)?\.js/i,
  /\/wp-includes\/js\/jquery\/jquery(?:\.min)?\.js\?(?:[^"'\s]{0,200}&)?ver=(\d+)\.(\d+)/i,
];

/**
 * Prototype.js by its file name, plain, with a version, a build word or a
 * digest, or by the versioned folder a library host keeps it in. A page about
 * a prototype has a script named after it too.
 */
const PROTOTYPE_SRC =
  /(?:^|[/,=])(?:prototype|protoaculous)(?:(?:[-._]?v?\d{1,3}(?:[._]\d{1,3}){1,4}|[-._](?:min|packed|compressed|lite|core|ujs|rails|[0-9a-f]{32}))[\w.-]{0,80})?\.js(?:[?#&,]|$)|\/prototype\/v?\d+\.\d/i;
const MOOTOOLS_SRC = /(?:^|[/,=])mootools(?![a-z])/i;

/** The addresses the page's scripts load from, now or once a loader runs. */
function scriptSources(body: string): string[] {
  return liveTagsAt(body, "script").flatMap(({ tag }) => {
    const attrs = startTagAttributes(tag);
    return attrs.src ?? attrs["data-src"] ?? [];
  });
}

/** A frame's opening tag is read this far, which a srcdoc can fill. */
const MAX_FRAME_CHARS = 20_000;

/** Each frame's attributes, read past the ">" that a srcdoc's own tags hold. */
function framesOf(body: string): Record<string, string>[] {
  let from = 0;
  return liveTagsAt(body, "iframe").flatMap(({ index }) => {
    if (index < from) return [];
    const { attrs, end } = startTagAt(
      body.slice(index, index + MAX_FRAME_CHARS),
    );
    from = index + end;
    return [attrs];
  });
}

/** The attributes of each tag of one name that is not commented out. */
function liveTags(body: string, name: string): Record<string, string>[] {
  return name === "meta" ? liveMeta(body) : readLiveTags(body, name);
}
function readLiveTags(body: string, name: string): Record<string, string>[] {
  return liveTagsAt(body, name).map(({ tag }) => startTagAttributes(tag));
}
const liveMeta = remembered("live-meta", 3, (body) =>
  readLiveTags(body, "meta"),
);

/** What a button that is meant to skip a form's checks calls itself. */
const SKIPS_ON_PURPOSE =
  /\b(?:cancel|draft|skip|back|previous|later|discard|reset|remove|delete)\b/i;

/** A name attribute, or what a framework writes one from. */
const NAMES_A_FIELD = /^(?:(?:v-bind:|:|\[|ng-attr-)?name\]?|formcontrolname)$/;

/** The address a meta refresh goes to, with or without `url=` before it. */
const REFRESH_TARGET =
  /^\s{0,20}[\d.]{0,20}(?:\s{0,20}[;,]\s{0,20}|\s{1,20})(?:url\s{0,20}=\s{0,20})?["']?([^"'\s].{0,2000})/i;

/** Host of an absolute web address, or null for any other. */
function hostOf(address: string | undefined): string | null {
  if (!address || !/^\s*(?:https?:)?\/\//i.test(address)) return null;
  try {
    return new URL(address.trim(), "https://x").hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** The policies a meta referrer can set; a browser ignores any other word. */
const REFERRER_POLICY =
  /^(?:no-referrer(?:-when-downgrade)?|(?:strict-)?origin(?:-when-cross-origin)?|same-origin|unsafe-url|never|default|always|origin-when-crossorigin)$/;

/** A field for a code of a fixed length and not for a password. */
const CODE_FIELD =
  /(?:^|[^a-z])(?:pin|otp|totp|mfa|2fa|cvc|cvv|csc|code)(?![a-z])/i;

/**
 * An exception as a server prints it: with its message, over its trace, as a
 * value in JSON, or as a heading. A sentence or a table of a manual only names
 * one.
 */
function printedException(names: string): RegExp {
  return new RegExp(
    `(?:${names})(?:\\s{0,3}:\\s{0,3}\\S|;\\s|\\(|\\s{0,3}(?:\\n|\\\\n)\\s{0,40}at\\s)|` +
      `:\\s{0,3}\\\\?["'][\\w.$]{0,120}(?:${names})\\\\?["']|` +
      `<(?:title|h[1-6]|pre|p|b|strong)\\b[^<>]{0,200}>\\s{0,20}[\\w.$]{0,120}(?:${names})\\s{0,20}<`,
    "i",
  );
}
const LDAP_ERROR = printedException(
  String.raw`javax\.naming\.(?:Naming|Authentication)Exception|LDAPException`,
);
const XML_ERROR = printedException(
  String.raw`org\.xml\.sax\.SAXParseException|javax\.xml\.parsers\.ParserConfigurationException|System\.Xml\.XmlException|lxml\.etree\.XMLSyntaxError`,
);
/** How libxml words its own errors, in PHP and anywhere else it is built in. */
const LIBXML_ERROR =
  /\bEntity: line \d+: |\bin Entity, line: \d+|\blibxml2? error\s{0,3}[:([]|\bsimplexml_load_(?:string|file)\(\)\s{0,3}(?::|\[<a)/i;

/** Input types that cannot hold a typed card number. */
const NON_TEXT_INPUT_TYPE =
  /^\s*(?:radio|checkbox|hidden|submit|button|image|reset)\s*$/i;

/**
 * What follows `document.cookie` when it is written or searched against a
 * literal: `= "NAME=...`, `.indexOf("NAME=")`, `.match(/NAME=/)`. Group 1 is
 * a quoted literal, group 2 a regex literal. Both are bounded, and the regex
 * body alternates an escape with a character that is not one, so neither can
 * backtrack across the other.
 */
const COOKIE_NAME_LITERAL =
  /^\s*(?:=\s*|\.\s*(?:indexOf|includes|match|search|startsWith|test)\s*\(\s*)(?:["'`]([^"'`]{0,80})|\/((?:\\.|[^/\\\n]){1,120})\/)/;

/** The cookie name a `document.cookie` access is written against, or null
 *  when the name is computed and cannot be read from the source. */
function cookieNameAfter(rest: string): string | null {
  const m = COOKIE_NAME_LITERAL.exec(rest);
  if (!m) return null;
  const quoted = m[1] !== undefined;
  const literal = m[1] ?? m[2];
  const named = /([A-Za-z0-9_.%-]+)\s*=/.exec(literal);
  if (named) return named[1];
  const bare = literal.trim();
  return quoted && /^[A-Za-z0-9_.%-]+$/.test(bare) ? bare : null;
}

/**
 * A remember-me parameter in a link: its value as text, or what a script or a
 * template joins on.
 */
const REMEMBER_PARAM =
  /(?:[?&]|&amp;|&#0?38;)(remember(?:_?me)?(?:_token)?)=(?:([\w%.~+/=|-]{1,200})|(["']\s*\+\s*[\w$.]{1,60}|\$\{[^}]{1,60}))/gi;

/** Code that reads as an injected probe or payload, not as page behaviour. */
const INJECTION_PAYLOAD =
  /\b(?:alert|prompt|confirm|eval)\s*\(|document\.(?:cookie|domain)|\bfetch\s*\(|\blocation\s*=|\batob\s*\(|String\.fromCharCode|javascript:/i;

/**
 * The src an error-forcing probe uses: one throwaway token. An empty src is how
 * templates write an image that has no picture yet.
 */
const INJECTION_PROBE_SRC = /^(?:x|1|#)$/i;

/** `</title>` followed straight away by a script whose first statement is a
 *  payload. The adjacency alone is how every minified head is written. */
const TITLE_BREAKOUT = new RegExp(
  String.raw`<\/title\s*>\s*<script\b[^>]{0,200}>\s*(?:${INJECTION_PAYLOAD.source})`,
  "i",
);

/** How much of an event-handler attribute is read to tell handlers apart. */
const INLINE_HANDLER_WINDOW = 300;

const CDN_FALLBACK_HOSTS = new Set([
  "cdnjs.cloudflare.com",
  "cdn.jsdelivr.net",
  "unpkg.com",
]);

/** Characters after a CDN script tag that can still be its fallback. */
const CDN_FALLBACK_WINDOW = 600;

/** The two shapes a local fallback takes: a truthiness test on the global the
 *  library defines, or a typeof test for it. */
const CDN_FALLBACK_SHAPE =
  /!\s*window\.\w+|window\.\w+\s*\|\||typeof\s+\w+\s*===?\s*["']undefined["']/;

/** Whether a script src names one of the public CDNs by its whole hostname. */
function isFallbackCdnHost(src: string): boolean {
  try {
    return CDN_FALLBACK_HOSTS.has(
      new URL(src.trim(), "https://page.invalid/").hostname,
    );
  } catch {
    return false;
  }
}

const DISCORD_WEBHOOK = discordWebhookPattern(
  DISCORD_HOST_RUN,
  String.raw`[0-9]+\/[\w-]+`,
  { global: true },
);

/**
 * True when a "data" JSON key and an "errors" JSON key both appear within a
 * short window of each other -- the practical shape of a GraphQL response
 * envelope ({"data": ..., "errors": [...]}), as opposed to either key
 * appearing in isolation somewhere else on the page. A bare "data": key
 * alone is extremely common outside GraphQL (e.g. every Next.js page embeds
 * one inside its __NEXT_DATA__ JSON blob), and a bare "errors": array is a
 * common shape for ordinary REST validation errors too -- so requiring both
 * keys close together is what actually distinguishes a real GraphQL
 * envelope from that noise.
 */
function hasGraphQLResponseEnvelope(body: string): boolean {
  const dataMatch = body.match(/"data"\s*:\s*(?:\{|null)/);
  const errorsMatch = body.match(/"errors"\s*:\s*\[/);
  if (!dataMatch || !errorsMatch) return false;
  return Math.abs((dataMatch.index ?? 0) - (errorsMatch.index ?? 0)) < 400;
}

/**
 * True when two hostnames belong to the same site: identical, or one is a
 * subdomain of the other (example.com <-> www.example.com, shop.example.com).
 * Deliberately no public-suffix list: this is only used to stop a page's own
 * absolute self-referencing URLs from being read as "third party", and an
 * unrelated host is never a suffix of the scanned page's host.
 */
function isSameSite(hostname: string, pageHost: string): boolean {
  if (!pageHost || !hostname) return false;
  return (
    hostname === pageHost ||
    hostname.endsWith("." + pageHost) ||
    pageHost.endsWith("." + hostname)
  );
}

/**
 * Hosts whose own published, copy-paste integration snippet sets
 * `<form action="https://<host>/...">` on the customer's page. A form posting
 * to one of these is the vendor's documented integration, not an exfiltration
 * sink, so open-form-action must not report it.
 *
 * Three groups, each justified by the same rule (the vendor tells you to point
 * your form action at them):
 *
 *  - Payments: the merchant page posts card/checkout data straight to the
 *    processor precisely so it never touches the merchant's own server.
 *    stripe.com, paypal.com, braintreegateway.com (Braintree transparent
 *    redirect), squareup.com, authorize.net (Simple Checkout / SIM posts to
 *    secure.authorize.net).
 *  - Newsletter / marketing: the embed snippet the vendor hands you is
 *    literally a cross-origin <form>. list-manage.com (Mailchimp),
 *    hsforms.com + hubspot.com (HubSpot), createsend.com (Campaign Monitor),
 *    constantcontact.com, aweber.com, convertkit.com + kit.com,
 *    mailerlite.com.
 *  - Form backends, surveys, and CRM web-to-lead, where "point your form
 *    action here" IS the product: formspree.io, jotform.com, wufoo.com,
 *    typeform.com, surveymonkey.com, salesforce.com (Web-to-Lead posts to
 *    webto.salesforce.com), pardot.com (form handlers), google.com (Google
 *    Forms posts to docs.google.com/forms/.../formResponse, and site search
 *    posts to google.com).
 *
 * Intentionally NOT a general "reputable SaaS" list: a host earns a place here
 * only by publishing a cross-origin form action as its normal integration.
 */
const FORM_PROCESSOR_HOSTS = [
  "stripe.com",
  "paypal.com",
  "braintreegateway.com",
  "squareup.com",
  "authorize.net",
  "list-manage.com",
  "hsforms.com",
  "hubspot.com",
  "createsend.com",
  "constantcontact.com",
  "aweber.com",
  "convertkit.com",
  "kit.com",
  "mailerlite.com",
  "formspree.io",
  "jotform.com",
  "wufoo.com",
  "typeform.com",
  "surveymonkey.com",
  "salesforce.com",
  "pardot.com",
  "google.com",
];

/**
 * Whether a reader would see more than `limit` characters of text, whitespace
 * collapsed, with script and style removed. One forward pass over the body,
 * which ends as soon as the answer is known.
 */
function showsMoreTextThan(limit: number, body: string): boolean {
  const html = stripTagElements(body, ["script", "style"]);
  let inTag = false;
  let lastSpace = true;
  let count = 0;
  for (let i = 0; i < html.length; i++) {
    const c = html.charCodeAt(i);
    if (c === 60) {
      inTag = true;
      continue;
    }
    if (inTag) {
      if (c === 62) inTag = false;
      continue;
    }
    const space = c === 32 || c === 10 || c === 13 || c === 9;
    if ((!space || !lastSpace) && ++count > limit) return true;
    lastSpace = space;
  }
  return false;
}

const PUBLIC_RESOLVERS = new Set([
  "1.1.1.1",
  "1.0.0.1",
  "8.8.8.8",
  "8.8.4.4",
  "9.9.9.9",
  "149.112.112.112",
  "208.67.222.222",
  "208.67.220.220",
]);

/** A relative link, or one to the scanned page's own host. */
function pointsAtScannedHost(value: string, url: string): boolean {
  if (!/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(value)) return true;
  try {
    return new URL(value, url).hostname === new URL(url).hostname;
  } catch {
    return false;
  }
}

/** The registrable domain `value` points at, or `value` when it is no URL. */
function siteOf(value: string, base?: string): string {
  try {
    return registrableDomain(new URL(value, base).hostname);
  } catch {
    return value;
  }
}

/** Whether an address hands over a password in its query string. */
function carriesPassword(address: string): boolean {
  const query = address.slice(address.indexOf("?") + 1);
  if (query.length === address.length) return false;
  const names = new Set(
    query
      .split("#")[0]!
      .split(/&(?:amp;)?/)
      .filter((pair) => /=./.test(pair))
      .map((pair) => pair.slice(0, pair.indexOf("=")).toLowerCase()),
  );
  if (names.has("password") || names.has("passwd")) return true;
  // The passcode in an invitation to a call is there for whoever has the link.
  if (names.has("pwd"))
    return !/\/(?:j|w|join|meeting)\/\d{6,}\?/.test(address);
  // ?pass=adult-day is a ticket: "pass" is a password beside who signs in.
  return (
    names.has("pass") &&
    ["user", "username", "login", "email", "uid"].some((n) => names.has(n))
  );
}

/** `form.password.value`, or `getElementById("pwd").value`. */
const TYPED_PASSWORD =
  /(?<!(?:show|hide|remember|save)[_-]?)(?:password|passwd|pwd)(?:_?(?:field|input|el))?["'`]?\s{0,5}[\])]?\s{0,5}[?!]?\.value\b/i;

/** What somebody who makes a link decides: the address, the referrer, the name. */
const PAGE_ADDRESS =
  /(?<![\w$.])(?:(?:window|document|self|top|parent)\.)?location(?:\.(?:hash|search|href|pathname)(?![\w$])|(?![\w$.:]))|\bdocument\.(?:URL|referrer|documentURI|baseURI)\b|\bwindow\.name\b/;

/** The places a script puts the page's own address in unread. */
function pageAddressSinks(script: string): string[] {
  const reads = (value: string) => PAGE_ADDRESS.test(withoutStrings(value));
  const found: string[] = [];
  const add = (name: string, sink: RegExp, bad: (value: string) => boolean) => {
    for (const { args } of callsTo(script, sink, { lines: true })) {
      if (!args.some(bad)) continue;
      found.push(name);
      return;
    }
  };
  const first = (sink: RegExp) =>
    [...callsTo(script, sink, { lines: true })].some(({ args }) =>
      reads(args[0]),
    );
  if (first(/\.(?:inner|outer)HTML\s*\+?=(?!=)/g))
    found.push("innerHTML with URL data");
  add("document.write with URL", /\bdocument\.write(?:ln)?\s*\(/g, reads);
  add("eval with URL data", /(?<![\w$.])eval\s*\(/g, reads);
  // "/login?next=" + location.search stays on the site, so only what the new
  // address starts with counts.
  for (const { args } of callsTo(
    script,
    /(?<![\w$])location(?:\.href)?\s*=(?!=)/g,
    { lines: true },
  )) {
    const start = withoutStrings(args[0]).split("+")[0];
    if (/location\.(?:hash|search)\b|document\.referrer\b/.test(start)) {
      found.push("location assignment");
      break;
    }
  }
  return found;
}

/** A look at a value, or a tool that cleans it, before it is used. */
const LINK_TEXT_CHECKED =
  /\.(?:includes|has|test|match|startsWith|hasOwnProperty)\(|sanitiz|escape|purify|allowed|valid|\.origin\b/i;

/** DOMPurify options that let an event handler or a srcdoc through. */
const KEEPS_HANDLERS =
  /\bsanitize\s*\([^;]{0,500}\b(?:ADD|ALLOWED)_ATTR\s*:\s*\[[^\]]{0,300}["'`](?:on[a-z]{3,30}|srcdoc)["'`]/;

/** The places a script puts a parameter of the page's address in, by way of a variable. */
function linkTextSinks(script: string): string[] {
  if (!/\blocation\b|document\.URL/.test(script) || looksBundled(script))
    return [];
  const found: string[] = [];
  const add = (
    name: string,
    sink: RegExp,
    which = 0,
    { whole = false, where = (_before: string): boolean => true } = {},
  ) => {
    for (const { callee, args, index } of callsTo(script, sink, {
      lines: true,
    })) {
      // A cleaner told to keep onclick and the like cleans nothing.
      const value = KEEPS_HANDLERS.test(args[which] ?? "")
        ? args[which].replace(/\bsanitize\s*\(/g, "(")
        : (args[which] ?? "");
      // "/frames/" + page stays on the site.
      if (whole && !/^(?:`\$\{|[A-Za-z_$])/.test(value)) continue;
      if (!holdsLinkText(script, value, index, whole)) continue;
      const before = script.slice(Math.max(0, index - 500), index);
      if (LINK_TEXT_CHECKED.test(before) || !where(before + callee)) continue;
      found.push(name);
      return;
    }
  };
  const made = (tag: string) => (before: string) => {
    const target = /([\w$]{1,60})\.src\s*=$/.exec(before)?.[1];
    return (
      !!target &&
      setBefore(script, target, script.length).some((v) =>
        new RegExp(`createElement\\(\\s{0,5}["'\`]${tag}["'\`]`).test(v),
      )
    );
  };
  add("innerHTML with a link parameter", /\.(?:inner|outer)HTML\s*\+?=(?!=)/g);
  add(
    "insertAdjacentHTML with a link parameter",
    /\.insertAdjacentHTML\s*\(/g,
    1,
  );
  add(
    "createContextualFragment with a link parameter",
    /\.createContextualFragment\s*\(/g,
  );
  add("setHTMLUnsafe with a link parameter", /\.setHTMLUnsafe\s*\(/g);
  add(
    "React's raw HTML with a link parameter",
    /\bdangerouslySetInnerHTML\s*(?::|=\s*\{)\s*\{\s*__html\s*:/g,
  );
  add("Solid's raw HTML with a link parameter", /\sinnerHTML=\{/g);
  add(
    "Lit's raw HTML with a link parameter",
    /(?<![\w$.])unsafe(?:HTML|SVG)\s*\(/g,
  );
  add(
    "parseHTMLUnsafe with a link parameter",
    /\bDocument\.parseHTMLUnsafe\s*\(/g,
  );
  add("srcdoc with a link parameter", /\.srcdoc\s*=(?!=)/g, 0, {
    where: (before) => !/sandbox/.test(before),
  });
  add(
    "jQuery .html() with a link parameter",
    /(?:\$\([^()\n]{0,100}\)|\$[\w$]{1,40})\.html\s*\(/g,
  );
  add("document.write with a link parameter", /\bdocument\.write(?:ln)?\s*\(/g);
  add("eval with a link parameter", /(?<![\w$.])eval\s*\(/g, 0, {
    whole: true,
  });
  add(
    "timer that runs a link parameter",
    /(?<![\w$.])(?:window\.)?set(?:Timeout|Interval)\s*\(/g,
    0,
    { whole: true },
  );
  add(
    "importScripts with a link parameter",
    /(?<![\w$.])importScripts\s*\(/g,
    0,
    { whole: true },
  );
  add("script loaded from a link parameter", /\.src\s*=(?!=)/g, 0, {
    whole: true,
    where: made("script"),
  });
  add("frame loaded from a link parameter", /\.src\s*=(?!=)/g, 0, {
    whole: true,
    where: (before) =>
      /frame[^;\n]{0,40}\.src\s*=$/i.test(before) || made("iframe")(before),
  });
  add("link set from a link parameter", /(?<!location)\.href\s*=(?!=)/g, 0, {
    whole: true,
  });
  return found;
}

/**
 * The lookups (`getElementById("pw")`, `querySelector("[type=password]")`) of
 * the fields a script stops from being pasted into. A handler that reads the
 * clipboard puts the text in by itself, so it blocks nothing.
 */
function pasteBlockedOn(script: string): string[] {
  const fields: string[] = [];
  const handlers = /\.(?:addEventListener\s*\(|onpaste\s*=(?!=))/g;
  for (const { callee, args, index } of callsTo(script, handlers)) {
    const listens = callee.endsWith("(");
    if (listens && !/^["'`]paste["'`]$/.test(args[0] ?? "")) continue;
    const handler = args[listens ? 1 : 0] ?? "";
    if (!/preventDefault/.test(handler) || /clipboardData/.test(handler)) {
      continue;
    }
    const before = script.slice(Math.max(0, index - 300), index);
    const lookup =
      /(?:getElementById|querySelector)\s*\([^()]{0,200}\)\s*[?!]?$/.exec(
        before,
      );
    if (lookup) {
      fields.push(lookup[0]);
      continue;
    }
    const name = /([\w$]{1,80})\s*[?!]?$/.exec(before)?.[1];
    if (!name) continue;
    fields.push(...assignmentsOf(script, name));
    const each =
      /querySelectorAll\s*\(([^()]{0,200})\)\s*\.forEach\s*\(\s*(?:function\b[^(]{0,40})?\(?\s*([\w$]{1,80})/g;
    for (const [, selector, item] of before.matchAll(each)) {
      if (item === name) fields.push(`querySelector(${selector})`);
    }
  }
  return fields;
}

/** Whether a lookup finds the password field with this id. */
function selects(lookup: string, id: string | undefined): boolean {
  if (/\btype\s*=\s*\\?["']?password/i.test(lookup)) return true;
  const named =
    /getElementById\s*\(\s*["'`]([^"'`]{1,100})["'`]/.exec(lookup)?.[1] ??
    /querySelector\s*\(\s*["'`][^"'`]{0,100}#([\w-]{1,100})["'`]/.exec(
      lookup,
    )?.[1];
  return named !== undefined && named === id;
}

const CALLS_ANOTHER_SERVER =
  /(?<![\w$])(?:fetch|axios\s{0,5}(?:\.\s{0,5}(?:get|post|put|patch|delete|head|request)\s{0,5})?|requests\.(?:get|post|put|patch|delete|head)|urllib2?\.(?:request\.)?(?:urlopen|Request))\s{0,5}\(/g;

/**
 * Whether the visitor's request decides which server an address points at. A
 * header that is passed on, or an id at the end of a fixed address, does not.
 */
function hostComesFromRequest(
  code: string,
  url: string,
  onServer: () => boolean,
): boolean {
  // Python's f"https://{host}/" read as the template it is.
  const part = hostPart(
    url.replace(
      /^[fr]{1,2}(["'])([\s\S]*)\1$/i,
      (_, _quote, text) => `\`${text.replace(/\{/g, "${")}\``,
    ),
  );
  if (!part) return false;
  if (/(?<![\w$])(?:req|request)\??\./i.test(withoutStrings(part))) return true;
  if (!/^[A-Za-z_$][\w$]*$/.test(part)) return false;
  if (!onServer()) return false;
  return [...assignmentsOf(code, part), ...pickedFrom(code, part)].some(
    (value) => REQUEST_DATA.test(withoutStrings(hostPart(value) ?? "")),
  );
}

/** The field that carries a sign-in from one site to the other. */
const SIGN_IN_ANSWER =
  /<input\b[^>]{0,300}\sname=["']?(?:SAMLRe(?:quest|sponse)|wresult|id_token)\b/i;

const rawDetectors: Record<string, DetectFn> = {
  // ── iframes ──────────────────────────────────────────────────────────────

  "insecure-iframes": (url, _headers, body) => {
    if (!url.startsWith("https://")) return null;
    // ReDoS-safe bounding: every unbounded [^>] gap inside an HTML-tag
    // pattern is capped ([^>]* -> [^>]{0,2000}, [^>]+ -> [^>]{1,2000}). 2000
    // is far beyond any real tag's attribute length, so every legitimate
    // match is preserved while the O(n^2) backtracking on a body of many
    // unclosed tags (e.g. "<form " repeated with no ">") is eliminated.
    const httpIframes = tagsWith(
      body,
      "iframe",
      /src=["']http:\/\/[^"']+["']/i,
    );
    return httpIframes.length > 0
      ? `Found ${pluralize(httpIframes.length, "iframe")} loading HTTP content on HTTPS page.`
      : null;
  },

  "iframe-sandbox-missing": (url, _headers, body) => {
    // Skip well-known trusted embed providers, which never carry a sandbox
    // attribute in their own embed code (sandboxing would break required
    // permissions) -- same allowlist idea open-form-action already uses.
    const trustedEmbedHosts = [
      "youtube.com",
      "youtube-nocookie.com",
      "vimeo.com",
      "google.com",
      "stripe.com",
      "paypal.com",
      "intercom.io",
      "intercomcdn.com",
    ];
    // A page of the site itself has nothing to be kept out of.
    const own = hostOf(url);
    const noSandbox = framesOf(body).filter((attrs) => {
      if ("sandbox" in attrs) return false;
      // A lazy loader keeps the address in an attribute of its own.
      const hostname = hostOf(attrs.src) ?? hostOf(attrs["data-src"]);
      return (
        hostname !== null &&
        hostname !== own &&
        !trustedEmbedHosts.some(
          (host) => hostname === host || hostname.endsWith("." + host),
        )
      );
    });
    return noSandbox.length > 2
      ? `Found ${pluralize(noSandbox.length, "iframe")} without sandbox attribute.`
      : null;
  },

  // ── Forms ────────────────────────────────────────────────────────────────

  "form-target-blank": (_url, _headers, body) => {
    const forms = liveTags(body, "form").filter(
      (attrs) => attrs.target?.toLowerCase() === "_blank",
    );
    return forms.length > 0
      ? `Found ${pluralize(forms.length, "form")} with target="_blank".`
      : null;
  },

  "open-form-action": (url, _headers, body) => {
    // Match the form's opening tag only, then read the action out of it in the
    // loop below. The previous single pattern spliced the action match between
    // two `[^>]{0,2000}` runs, and on markup where the tag never closes (a
    // page that emits `<form action="https://` over and over) every one of the
    // action hits inside the first run made the second run scan its full 2000
    // characters and back looking for a `>` that is not there: 1.5 seconds on
    // a 24 KB body, roughly a minute at the 1 MB body cap execute-scan allows
    // from any scanned page. `<form\b[^>]{0,2000}>` has no such splice point,
    // so its worst case is one bounded scan per tag. Same defect class as the
    // detectors guarded by tests/lib/scanner/_perf-budget.test.ts.
    const forms = [...body.matchAll(/<form\b[^>]{0,2000}>/gi)];
    if (forms.length === 0) return null;
    // An absolute action URL back to the page's own site
    // (action="https://www.example.com/subscribe" on https://example.com/) is
    // ordinary CMS-rendered markup, not a third-party submission at all. The
    // old code compared only against a three-host allowlist, so every one of
    // those reported as "submitting to external domains".
    let pageHost = "";
    try {
      pageHost = new URL(url).hostname.toLowerCase();
    } catch {
      // Malformed scan URL: fall back to processor-allowlist filtering alone.
    }
    let insecure = 0;
    let thirdParty = 0;
    for (const { 0: f, index } of forms) {
      const match = f.match(/\saction=["'](https?:\/\/[^"'/]+)/i);
      if (!match) continue;
      // A plain-http action puts the submission on the wire in cleartext no
      // matter whose host it points at, so the same-site and processor
      // exemptions below apply only to https actions.
      if (/^http:/i.test(match[1])) {
        insecure++;
        continue;
      }
      let hostname: string;
      try {
        hostname = new URL(match[1].toLowerCase()).hostname;
      } catch {
        thirdParty++;
        continue;
      }
      if (isSameSite(hostname, pageHost)) continue;
      // Signing in through another site ends with a form of this kind.
      if (
        SIGN_IN_ANSWER.test(
          body.slice(index, index + 3000).split("</form", 1)[0],
        )
      )
        continue;
      if (
        FORM_PROCESSOR_HOSTS.some(
          (host) => hostname === host || hostname.endsWith("." + host),
        )
      )
        continue;
      thirdParty++;
    }
    const parts: string[] = [];
    if (insecure > 0)
      parts.push(`${pluralize(insecure, "form")} submitting over plain HTTP`);
    if (thirdParty > 0)
      parts.push(
        `${pluralize(thirdParty, "form")} submitting to a third-party domain`,
      );
    return parts.length > 0 ? `Found ${parts.join(" and ")}.` : null;
  },

  "form-method-get-sensitive": (_url, _headers, body) => {
    // Track each opening tag's own match index (via exec/lastIndex) instead of
    // body.indexOf(f), which always resolves to the FIRST occurrence of that
    // exact tag string -- a problem for templated pages with byte-identical
    // form markup repeated (e.g. desktop/mobile header search). Also bound
    // the password-field lookahead to this form's own </form> close tag
    // instead of a fixed 500-char window, so a password field belonging to a
    // separate, properly-configured POST form nearby isn't misattributed.
    //
    // A <form> with no method attribute at all only defaults to a real,
    // credential-leaking native GET submission when the browser actually
    // performs the submit. React/Vue/etc. login forms almost always render
    // <form onSubmit={handleSubmit}> with no method/action attributes and
    // call preventDefault() + fetch(..., {method: "POST"}) instead -- the
    // native default never fires, and onSubmit is a JS prop that never
    // appears in server-rendered HTML for the scanner to see either way.
    // Misfired critical on VulnRadar's own /login (a Next.js page built
    // exactly this way). An explicit method="get" is still real signal
    // either way -- a developer wrote it, even if some JS layer overrides
    // it -- so only the "attribute absent" branch gets the framework guard.
    const isFramework =
      body.includes("__NEXT_DATA__") ||
      body.includes("_next/") ||
      body.includes("__nuxt");
    const formOpenRe = /<form[^>]{0,2000}>/gi;
    // `body.indexOf("</form>", ...)` inside the loop rescans the whole
    // remainder of the document for every <form> when the document never
    // closes one, which is quadratic: `"<form>"` repeated measured 359 ms at
    // 64 KB and 22,775 ms at 512 KB, four times the cost for twice the input.
    // This cursor only moves forward, and the opening tags come back in
    // document order, so the closing-tag search over the whole loop is a
    // single pass. Once it runs out, every later form is unclosed too.
    let nextClose = body.indexOf("</form>");
    let m: RegExpExecArray | null;
    while ((m = formOpenRe.exec(body))) {
      const f = m[0];
      const explicitGet = /method\s*=\s*["']?get/i.test(f);
      const noMethod = !f.includes("method");
      if (explicitGet || (noMethod && !isFramework)) {
        while (nextClose !== -1 && nextClose < formOpenRe.lastIndex) {
          nextClose = body.indexOf("</form>", nextClose + 1);
        }
        const closeIdx = nextClose;
        const after = body.substring(
          formOpenRe.lastIndex,
          closeIdx === -1 ? formOpenRe.lastIndex + 500 : closeIdx,
        );
        if (/type\s*=\s*["']?password/i.test(after)) {
          return "Form with password field uses GET method, exposing credentials in URL.";
        }
      }
    }
    return null;
  },

  "autocomplete-sensitive": (_url, _headers, body) => {
    // Card fields only. A password field with no autocomplete attribute is the
    // browser default and works with password managers, so reporting it was
    // advice from the era when autocomplete="off" was honoured, and
    // page-password-field-autocomplete-wrong owns the password case where the
    // attribute is wrong rather than missing. A card number does gain from
    // naming its token (cc-number, cc-exp, cc-csc): the browser can then
    // offer the saved card and an assistive tool can say what the field is.
    const noAC = tagsWith(body, "input", /\b(?:name|id)\s*=/i).filter((tag) => {
      const attrs = startTagAttributes(tag);
      // A radio or checkbox that picks "credit-card" as the payment method,
      // and a button or hidden input, holds no card number to autofill.
      return (
        !NON_TEXT_INPUT_TYPE.test(attrs.type ?? "") &&
        CARD_FIELD_NAME.test(`${attrs.name ?? ""} ${attrs.id ?? ""}`) &&
        !("autocomplete" in attrs)
      );
    });
    return noAC.length > 0
      ? `Found ${pluralize(noAC.length, "card field")} without an autocomplete attribute (cc-number, cc-exp and cc-csc let the browser fill it).`
      : null;
  },

  "password-input-no-name": (_url, _headers, body) => {
    // Only the name-missing condition: a missing autocomplete attribute
    // alone is already fully covered by autocomplete-sensitive, so keeping
    // it here too meant every password field missing both attributes
    // produced two findings for one underlying defect.
    const noName = liveTags(body, "input").filter(
      (attrs) =>
        attrs.type?.toLowerCase() === "password" &&
        !Object.keys(attrs).some(
          (name) => NAMES_A_FIELD.test(name) && attrs[name],
        ),
    );
    return noName.length > 0
      ? `Found ${pluralize(noName.length, "password field")} missing name attribute.`
      : null;
  },

  "weak-password-policy": (_url, _headers, body) => {
    // (?!\d) after the digit class -- without it, the optional trailing
    // quote let this match just the LEADING digit of any multi-digit
    // value: minlength="12" matched on the "1", flagging a genuinely
    // strong 12-char minimum as "weak, under 6 characters" (fired on
    // VulnRadar's own /signup, which actually requires 12).
    if (
      hasTagWith(
        body,
        "input",
        /type=["']?password/i,
        /minlength=["']?[1-5](?!\d)["']?/i,
      )
    ) {
      return "Password field with weak minlength constraint (< 6 characters).";
    }
    return null;
  },

  // ── HTML structure / accessibility ───────────────────────────────────────

  "viewport-user-scalable-no": (_url, _headers, body) => {
    const settings = liveTags(body, "meta")
      .filter((attrs) => attrs.name?.trim().toLowerCase() === "viewport")
      .map((attrs) => attrs.content ?? "");
    const zoom = /user-scalable\s{0,20}=\s{0,20}(no|0(?![.\d]))/i;
    const most =
      /maximum-scale\s{0,20}=\s{0,20}(1(?:\.0{0,9})?|0?\.\d{1,9})(?![.\d])/i;
    for (const [setting, name] of [
      [zoom, "user-scalable"],
      [most, "maximum-scale"],
    ] as const) {
      const value = settings
        .map((content) => setting.exec(content)?.[1])
        .find(Boolean);
      if (value) return `Viewport sets ${name}=${value}.`;
    }
    return null;
  },

  // ── Service worker / open graph / redirect ──────────────────────────────

  "service-worker-scope": (_url, _headers, body) => {
    // Capture the full register(...) call, not just the URL string arg --
    // the old regex stopped at the closing quote of the first argument, so
    // it could never see a `{ scope: '/foo/' }` options object passed as a
    // second argument. That made `wide` true for every registration
    // (including ones that explicitly narrow scope), so this fired on
    // virtually every site that registers a service worker at all -- the
    // single most common, expected PWA pattern there is.
    const swReg =
      body.match(/navigator\.serviceWorker\.register\s*\([^)]*\)/gi) || [];
    if (swReg.length === 0) return null;
    const wide = swReg.filter(
      (r) => /scope\s*:\s*["']\/["']/i.test(r) || !/scope\s*:/i.test(r),
    );
    return wide.length > 0
      ? "Service worker registered without an explicit narrow scope option."
      : null;
  },

  "opengraph-injection": (_url, _headers, body) => {
    const ogTags = tagsWith(
      body,
      "meta",
      /property=["']og:[^"']+["']/i,
      /content=["'][^"']+["']/i,
    );
    // Two real shapes. A URL-valued property (og:url, og:image, og:video,
    // og:audio and their sub-properties) whose value is a script scheme. Or
    // an event handler attribute that broke out of the content value. A
    // description or title that mentions javascript: URLs or onerror= is
    // escaped text; this product's own check pages were all flagged for
    // describing exactly those attacks in their og:description.
    const suspicious = ogTags.filter((t) => {
      const property = /property=["'](og:[^"']+)["']/i.exec(t)?.[1] ?? "";
      const content = /content=(["'])([\s\S]*?)\1/i.exec(t)?.[2] ?? "";
      if (
        /^og:(?:url|image|video|audio)\b/i.test(property) &&
        /^\s*(?:javascript|vbscript|data):/i.test(content)
      )
        return true;
      const withoutContent = t.replace(/content=(["'])[\s\S]*?\1/i, "");
      return /\son\w+\s*=/i.test(withoutContent);
    });
    return suspicious.length > 0
      ? `Found ${pluralize(suspicious.length, "suspicious OpenGraph tag")}.`
      : null;
  },

  "meta-refresh": (url, _headers, body) => {
    for (const attrs of liveTags(body, "meta")) {
      if (attrs["http-equiv"]?.toLowerCase() !== "refresh") continue;
      const content = attrs.content ?? "";
      const target = REFRESH_TARGET.exec(content)?.[1].replace(/["'].*$/, "");
      if (!target || /^url\s{0,20}=/i.test(target)) continue;
      // A page that opens itself again is reloaded and goes nowhere.
      if (URL.canParse(target, url) && new URL(target, url).href === url)
        continue;
      return `Meta refresh redirect detected: ${content}`;
    }
    return null;
  },

  "base-tag": (url, headers, body) => {
    // A <base href="/"> is how an app shell makes its relative URLs work, and
    // a <base> that is already there adds no hijack risk: one injected ahead
    // of it wins whether or not it exists. What is worth a finding is a base
    // that points the page's relative URLs somewhere else, so the href is
    // resolved against the page (protocol-relative and scheme changes
    // included) and only another origin reports. A base-uri directive in the
    // header or the meta CSP is the control that stops an injected base, so
    // either one clears it.
    const base = tagsWith(body, "base", /\bhref\s*=/i)
      .map((tag) => startTagAttributes(tag).href)
      .find((href) => href !== undefined && href.trim() !== "");
    if (base === undefined) return null;
    if (/\bbase-uri\b/i.test(getEffectiveCsp(headers, body))) return null;
    let pageOrigin: string | null = null;
    try {
      pageOrigin = new URL(url).origin;
    } catch {
      pageOrigin = null;
    }
    let target: URL;
    try {
      target = new URL(base.trim(), url);
    } catch {
      return null;
    }
    if (target.origin === pageOrigin) return null;
    return `<base> tag found with href="${base.trim().slice(0, 200)}", which sends the page's relative URLs to ${target.origin === "null" ? target.protocol : target.origin}. Without CSP base-uri, a <base> can also be injected.`;
  },

  "sensitive-meta-tags": (_url, _headers, body) => {
    const metas = tagsWith(
      body,
      "meta",
      /(?:name|property)=["'][^"']*["']/i,
      /content=["'][^"']+["']/i,
    );
    const sensitiveNames = [
      "token",
      "api-key",
      "secret",
      "session",
      "internal",
    ];
    // Match against the tag's name/property identifier only (e.g.
    // name="api-secret"), never the freeform content= value -- otherwise
    // ordinary copy that happens to use a word like "secrets" (e.g. a meta
    // description mentioning "...headers, TLS, cookies, DNS, and secrets")
    // gets flagged as if a real credential were exposed.
    //
    // csrf and xsrf names are left out on purpose: a CSRF token in a meta tag
    // is the documented Laravel, Rails and Django way to hand the token to
    // script, and any same-origin script can read it from a hidden input
    // anyway. They have to be skipped by name, not just dropped from the
    // list, because "csrf-token" also contains "token".
    const found = metas.filter((m) => {
      const identifier = m.match(/(?:name|property)=["']([^"']*)["']/i)?.[1];
      if (!identifier) return false;
      const lower = identifier.toLowerCase();
      if (/csrf|xsrf/.test(lower)) return false;
      // Shopify prints its public storefront token on every shop page.
      if (lower === "shopify-checkout-api-token") return false;
      return sensitiveNames.some((s) => lower.includes(s));
    });
    return found.length > 0
      ? `Found ${pluralize(found.length, "meta tag")} with sensitive data.`
      : null;
  },

  "sourcemap-reference": (_url, _headers, body) => {
    if (/\/\/[#@]\s*sourceMappingURL\s*=\s*\S+\.map/i.test(body)) {
      return "JavaScript source map URL reference found. Source maps expose original source code.";
    }
    return null;
  },

  // Always null: this id's real detection is checkSourceMapSourcesExposed
  // below, an async follow-up fetch of the referenced .map file that this
  // synchronous (url, headers, body) => string|null contract can't express
  // (see that function's own header comment). Registered here purely so
  // tests/lib/scanner/registry.test.ts's "every JSON-defined check has a
  // detector" coverage guard doesn't flag content.json's
  // sourcemap-sourcescontent-exposed entry as a silent no-op -- the same
  // stub-in-the-sync-map pattern this file would need for any check whose
  // real detection genuinely lives outside the synchronous detector map.
  "sourcemap-sourcescontent-exposed": () => null,

  // ── Third-party / outdated libs ──────────────────────────────────────────

  "outdated-js-libs": (_url, _headers, body) => {
    // Only match version strings inside <script src="..."> attributes to avoid
    // FPs from body text mentioning library names (e.g. documentation pages,
    // changelogs). jQuery/Angular have dedicated src-scoped detectors below;
    // keep Lodash, Bootstrap, and Moment.js here scoped to src= only.
    const scripts = tagsWith(body, "script", /src=["'][^"']*["']/i);
    const srcBlock = scripts.join("\n");
    const libs: { name: string; pattern: RegExp; maxSafe: string }[] = [
      {
        name: "Lodash < 4.17.21",
        pattern: /lodash(?:\.js)?[./@-]([0-9]+\.[0-9]+\.[0-9]+)/i,
        maxSafe: "4.17.21",
      },
      {
        name: "Bootstrap < 5.3.0",
        pattern: /bootstrap[./@-]([0-9]+\.[0-9]+\.[0-9]+)/i,
        maxSafe: "5.3.0",
      },
      {
        name: "Moment.js (deprecated)",
        pattern: /moment(?:\.min)?\.js/i,
        maxSafe: "",
      },
    ];
    const found: string[] = [];
    for (const lib of libs) {
      const match = srcBlock.match(lib.pattern);
      if (match) {
        if (!lib.maxSafe) {
          found.push(lib.name);
        } else if (match[1] && versionBelow(match[1], lib.maxSafe)) {
          found.push(`${lib.name} (found ${match[1]})`);
        }
      }
    }
    return found.length > 0
      ? `Outdated libraries detected: ${found.join("; ")}`
      : null;
  },

  "outdated-jquery": (_url, _headers, body) => {
    for (const src of scriptSources(body)) {
      for (const versions of JQUERY_VERSIONS) {
        const m = versions.exec(src);
        if (!m) continue;
        const major = parseInt(m[1]);
        const minor = parseInt(m[2]);
        if (major < 3 || (major === 3 && minor < 5)) {
          return `Outdated jQuery loaded via script src (${major}.${minor}). Upgrade to 3.5+.`;
        }
        break;
      }
    }
    return null;
  },

  "outdated-angular": (_url, _headers, body) => {
    const loadsAngularJs = openTags(body, "script").some((tag) => {
      const attrs = startTagAttributes(tag);
      // A lazy loader keeps the address in an attribute of its own.
      const src = attrs.src ?? attrs["data-src"] ?? attrs["data-rocket-src"];
      const m = ANGULARJS_SRC.exec(src ?? "");
      return m !== null && Number(m[1] ?? m[2] ?? 1) < 2;
    });
    return loadsAngularJs
      ? "AngularJS (1.x) loaded via script src: end-of-life framework with known vulnerabilities."
      : null;
  },

  "prototype-js-outdated": (_url, _headers, body) => {
    if (scriptSources(body).some((src) => PROTOTYPE_SRC.test(src))) {
      return "Prototype.js loaded via script src: outdated library with known vulnerabilities.";
    }
    return null;
  },

  "mootools-outdated": (_url, _headers, body) => {
    if (scriptSources(body).some((src) => MOOTOOLS_SRC.test(src))) {
      return "MooTools loaded via script src: outdated library with potential security issues.";
    }
    return null;
  },

  "cdn-fallback-missing": (_url, _headers, body) => {
    // Judged per script. The page used to be cleared by any `onerror=` in the
    // whole body, so an unrelated <img onerror> hid a cdnjs script with no
    // fallback. A script has one if its own tag handles onerror, or if the
    // inline code right after it tests for the library and loads a local copy
    // (`window.jQuery || document.write(...)`, `typeof X === "undefined"`).
    // That inline block is also where a script that is configured after it
    // loads (MathJax) puts its setup, so the window runs past the closing tag.
    const withoutFallback = openTagsAt(body, ["script"]).filter(
      ({ index, tag }) => {
        const attrs = startTagAttributes(tag);
        if (!attrs.src || !isFallbackCdnHost(attrs.src)) return false;
        if ("onerror" in attrs) return false;
        const after = body.slice(
          index + tag.length,
          index + tag.length + CDN_FALLBACK_WINDOW,
        );
        return !CDN_FALLBACK_SHAPE.test(after);
      },
    );
    if (withoutFallback.length > 0) {
      return `${pluralize(withoutFallback.length, "CDN script")} without fallback mechanism.`;
    }
    return null;
  },

  // ── CMS / framework fingerprints ─────────────────────────────────────────

  "cms-fingerprinting": (_url, headers, body) => {
    const found: string[] = [];
    const generatorTag = tagsWith(
      body,
      "meta",
      /name=["']generator["']/i,
      /content=["'][^"']+["']/i,
    )[0];
    const generator = generatorTag
      ? /content=["']([^"']+)["']/i.exec(generatorTag)
      : null;
    if (generator) found.push(`Generator: ${generator[1]}`);
    const powered = headers.get("x-powered-by");
    if (powered) found.push(`X-Powered-By: ${powered}`);
    // The CMS's own asset paths and script globals, read where a page loads
    // or runs them. Searched in the whole page, a catalogue entry titled
    // "WordPress debug.log downloadable from wp-content" made the catalogue
    // a WordPress site.
    const code = stripProse(body);
    // A JSON-escaped path in wp_localize_script output reads wp-content\/.
    if (/\/wp-(?:content|includes)\\?\//i.test(code)) found.push("WordPress");
    if (/drupal\.js|Drupal\.settings/i.test(code)) found.push("Drupal");
    if (/\/joomla\//i.test(code)) found.push("Joomla");
    // Removed Next.js and Nuxt.js: __NEXT_DATA__ / /_next/ appear on EVERY
    // page of those frameworks — flagging them produces a finding on 100 % of
    // Next.js / Nuxt.js sites with no actionable security signal.
    return found.length > 0
      ? `Technology fingerprints: ${found.join(", ")}`
      : null;
  },

  // ── Directory listing ────────────────────────────────────────────────────

  "directory-listing": (_url, _headers, body) => {
    const indicators = [
      /<title>Index of \/[^<]*<\/title>/i,
      /<h1>Index of \/[^<]*<\/h1>/i,
      /\[To Parent Directory\]/i,
      // Python's http.server and Tomcat, then the "serve" package.
      /<title>Directory Listing For \[?\/[^<]*<\/title>/i,
      /<h1>\s{0,20}Index of\s{1,20}<a\s/i,
    ];
    for (const p of indicators) {
      if (p.test(body))
        return "Directory listing indicators found in response.";
    }
    // Apache/nginx <pre>-formatted autoindex: a <pre> block containing BOTH a
    // link and an ISO date. The blocks come from the one-pass tag walk. A
    // lazy /<pre[^>]{0,2000}>([\s\S]*?)<\/pre>/ replaced a catastrophic
    // pattern here but was itself quadratic: with no </pre> anywhere, every
    // <pre> rescanned to the end of the document.
    for (const inner of tagElementContents(body, ["pre"])) {
      if (
        /<a\s+href="[^"]*">/i.test(inner) &&
        /\d{4}-\d{2}-\d{2}/.test(inner)
      ) {
        return "Directory listing indicators found in response.";
      }
    }
    return null;
  },

  // ── Robots / sensitive endpoints in body ────────────────────────────────

  "robots-txt-exposure": (_url, _headers, body) => {
    // Only fire when the body is an actual robots.txt file: its first line that
    // is not a comment is one of the file's own fields. A page that shows such
    // a file starts with something else.
    const start = /^[^\S\r\n]*([^#\s].*)/m.exec(body)?.[1] ?? "";
    const field =
      /^(?:user-agent|allow|disallow|sitemap|host|crawl-delay|content-signal|clean-param|noindex)[ \t]{0,20}:/i;
    if (
      field.test(start) &&
      /^[ \t]{0,20}user-agent[ \t]{0,20}:/im.test(body) &&
      /^[ \t]{0,20}(?:disallow|allow)[ \t]{0,20}:/im.test(body)
    ) {
      return "Response body appears to be robots.txt content. Verify no sensitive paths are listed.";
    }
    return null;
  },

  "sensitive-endpoints": (url, _headers, body) => {
    // stripExampleContent so a docs page whose actual subject matter IS one
    // of these paths (our own /docs/webhooks documenting /api/v3/webhook,
    // /docs/contributing documenting /.env) doesn't flag itself -- same pairing
    // several sibling checks in this file already use.
    const html = stripExampleContent(body);
    // A reference is a link, form or asset the page points at, and the path
    // is a whole segment from the root. Matched as bare text, a paragraph
    // mentioning /phpmyadmin and a link to /checks/phpmyadmin-login-exposed
    // both counted, so every page about these endpoints reported itself.
    const endpoint =
      /(?:\/api\/v\d+\/(?:admin|internal|debug|webhook)|\/wp-admin|\/phpmyadmin|\/\.env|\/actuator|\/elmah\.axd|\/server-status)(?=[/?#"']|$)/i;
    const found: string[] = [];
    for (const m of html.matchAll(
      /(?:href|src|action)\s*=\s*["']((?:https?:\/\/[^/"']+)?(\/[^"']*))["']/gi,
    )) {
      const hit = endpoint.exec(m[2]);
      if (hit && hit.index === 0 && siteOf(m[1], url) === siteOf(url))
        found.push(hit[0]);
    }
    const unique = [...new Set(found)];
    return unique.length > 0
      ? `Sensitive endpoint references: ${unique.slice(0, 5).join(", ")}`
      : null;
  },

  "debug-endpoint": (url, _headers, body) => {
    // What the page links to, loads or submits to on its own origin. This
    // used to match the path anywhere in the body, so a sentence mentioning
    // /debug/, a changelog describing a profiler check, or a third-party
    // script URL with /trace/ in it all read as this site exposing one. The
    // self-scan caught it on our own changelog.
    let origin: string;
    try {
      origin = new URL(url).origin;
    } catch {
      return null;
    }
    // No bare "trace": a same-origin /trace/<id> is package tracking far more
    // often than a debug route. Django's debug toolbar mounts /__debug__/.
    const DEBUG_SEGMENT = /\/(?:_?debug|__debug__|_?profiler)\//i;
    const html = stripExampleContent(body);
    for (const m of html.matchAll(
      /\b(?:href|src|action|formaction)\s*=\s*["']([^"']{1,500})["']/gi,
    )) {
      let target: URL;
      try {
        target = new URL(m[1], url);
      } catch {
        continue;
      }
      if (target.origin !== origin) continue;
      if (DEBUG_SEGMENT.test(`${target.pathname}/`)) {
        return `Debug endpoint referenced by the page: ${target.pathname}`;
      }
    }
    return null;
  },

  "admin-endpoint": (url, _headers, body) => {
    // URL-shape signal only -- this never checks the response status or
    // whether the request was authenticated, so it can't actually confirm
    // "publicly accessible" (that wording used to be unconditional, even
    // when the scan itself was logged in as an admin to reach the page).
    // checks-data's own description/riskImpact/fixSteps already frame this
    // as "manually verify"; the evidence string now matches that honesty.
    if (
      /\/admin(?:\/|$)|\/administrator(?:\/|$)|\/management(?:\/|$)/i.test(url)
    ) {
      // The page that answered is what the path points at. A password field
      // is the authentication the finding asks about, and a not-found page
      // answered for a path that does not exist.
      if (/<input\b[^>]{0,300}\btype\s*=\s*["']?password\b/i.test(body))
        return null;
      if (looksLikeNotFoundPage(body)) return null;
      return "Admin/management path segment found in the URL. Verify this endpoint actually requires authentication.";
    }
    return null;
  },

  // ── Backup / IDE / VCS / .env references ─────────────────────────────────

  "git-directory-exposed": (_url, _headers, body) => {
    // A link or asset reference, not prose. The bare pattern matched any page
    // that mentions /.git/config, which is every hardening guide and every
    // nginx snippet that denies it ("location ~ /\.git { deny all; }"), the
    // same false positive env-file-reference and phpinfo-exposed were already
    // fixed for. Whether .git is actually served is confirmed by the active
    // exposed-files probe, which fetches it and checks the content.
    const m = stripExampleContent(body).match(
      /(?:href|src|action)=["'][^"']*\/\.git\/(?:HEAD|config|objects|refs)[^"']*["']/i,
    );
    return m ? `.git directory referenced by a link or asset: ${m[0]}` : null;
  },

  "env-file-reference": (url, _headers, body) => {
    // Only fire when the reference appears inside a href/src/action attribute
    // (a real link the browser would navigate to), the same guard
    // sensitive-files uses. The old
    // bare-substring version matched any page whose HTML merely contained
    // the text ".env" in quotes or after a slash -- including our own docs
    // and any other project's docs/READMEs showing an nginx snippet like
    // "location ~ /\.env { deny all; }" as remediation advice, or a
    // "cp .env.example .env" setup instruction. That's prose about env
    // files, not an actual exposed reference, and shouldn't score as a
    // critical finding.
    // Only this site's files: another host's .env is its own, and a
    // "#process.env" anchor names no file.
    const site = siteOf(url);
    const found = [
      ...body.matchAll(
        /(?:href|src|action)=["'][^"']*\.env(\.(local|production|development|test))?["']/gi,
      ),
    ]
      .map((m) => m[0])
      .filter((attr) => {
        const value = attr.slice(attr.indexOf("=") + 2, -1).split("#")[0]!;
        return (
          /\.env(\.(local|production|development|test))?$/i.test(value) &&
          siteOf(value, url) === site
        );
      });
    if (found.length > 0) {
      return `.env file reference found in links/assets: ${found.slice(0, 2).join(", ")}`;
    }
    return null;
  },

  "phpinfo-exposed": (_url, _headers, body) => {
    // The bare "phpinfo.php" branch used to match the string anywhere in the
    // page text, including hardening-advice prose like "delete phpinfo.php
    // before going live". Require it to appear in an actual href/src/action
    // link, the same guard env-file-reference uses for the same reason.
    if (
      /<title>(?:PHP \d[^<]{0,40} - )?phpinfo\(\)/i.test(body) ||
      /(?:href|src|action)=["'][^"']*phpinfo\.php["']/i.test(body)
    ) {
      return "phpinfo() page or reference detected. This exposes complete server configuration.";
    }
    return null;
  },

  "wp-login-exposed": (_url, _headers, body) => {
    if (
      /wp-login\.php|wp-admin\//i.test(body) &&
      hasTagWith(body, "meta", /generator/i, /wordpress/i)
    ) {
      return "WordPress admin/login page paths exposed with WordPress generator tag.";
    }
    return null;
  },

  // Reads stripProse's view (READS_CODE below): a link, a fetch or an
  // Actuator's own _links index, not a sentence naming /actuator/env.
  "spring-boot-actuator": (_url, _headers, body) => {
    if (/\/actuator\/(health|env|info|beans|mappings)/i.test(body)) {
      return "Spring Boot Actuator endpoints found in page source.";
    }
    return null;
  },

  // ── Inline JS / dangerous APIs ──────────────────────────────────────────

  "dangerous-inline-js": (_url, _headers, body) => {
    // Authored inline scripts only, by extractScriptContents' rules. This
    // walked the tags itself and skipped any script whose text contained
    // "src=", which included every script that sets an image's src.
    //
    // First-party code only: a script that looksBundled is a vendor library
    // (a proof-of-work interstitial's js-sha1 was graded as the site's own
    // code), and what is dangerous in a library is not something the site
    // can act on from here.
    //
    // eval( and .innerHTML = are not in this list any more. They are the
    // sinks eval-in-client-script and innerhtml-xss-sink report, with a
    // literal-argument and a taint rule this id never had: it fired on
    // `box.innerHTML = ""` and on `eval("require('crypto')")`, and the same
    // line came back as three findings.
    const scripts = extractScriptContents(body).filter(
      (script) => !looksBundled(script),
    );
    const dangerousPatterns = [
      /document\.write\s*\(/i,
      // Was /Function\s*\(/i, which (case-insensitively) matched the
      // ordinary `function(` keyword present in almost every inline
      // script on the web -- not just the actual Function constructor
      // (dynamic code execution from a string) this check means to catch.
      /new\s+Function\s*\(/i,
      /setTimeout\s*\(\s*['"]/i,
      /setInterval\s*\(\s*['"]/i,
    ];
    const found: string[] = [];
    for (const script of scripts) {
      for (const p of dangerousPatterns) {
        if (p.test(script)) {
          found.push(p.source.replace(/\\s\*|\\|\['"]/g, "").slice(0, 20));
          break;
        }
      }
    }
    return found.length > 0
      ? `Found ${pluralize(found.length, "inline script")} with dangerous patterns: ${[...new Set(found)].join(", ")}`
      : null;
  },

  "inline-event-handlers": (_url, _headers, body) => {
    // Counted as attributes and as distinct bodies: a framework that stamps the
    // same onerror on fifty images (Nuxt Image does) is one handler written
    // once, and the report used to show fifty identical lines of it. The
    // sample is capped at five distinct handlers. Each body is read from a
    // fixed-size window, so an opening quote with no partner cannot make the
    // scan run to the end of the page from every handler in it.
    const opener =
      /\son(click|error|load|mouseover|focus|blur|submit|change|input)\s*=\s*(["'])/gi;
    let count = 0;
    const distinct = new Map<string, string>();
    for (const m of body.matchAll(opener)) {
      count++;
      const start = m.index + m[0].length;
      const chunk = body.slice(start, start + INLINE_HANDLER_WINDOW);
      const close = chunk.indexOf(m[2]);
      const code = (close === -1 ? chunk : chunk.slice(0, close)).trim();
      const key = `${m[1].toLowerCase()}=${code}`;
      if (!distinct.has(key)) {
        distinct.set(key, `on${m[1].toLowerCase()}="${code.slice(0, 60)}"`);
      }
    }
    if (count < 3) return null;
    const sample = [...distinct.values()].slice(0, 5).join("; ");
    const more =
      distinct.size > 5 ? `; and ${distinct.size - 5} more distinct` : "";
    return `${count} inline event handler attributes, ${distinct.size} distinct handlers: ${sample}${more}.`;
  },

  "dangerous-html-attrs": (_url, _headers, body) => {
    // Bare "document"/"window" matched almost any DOM-manipulating inline
    // handler (e.g. onclick="window.print()"), not just dangerous sink
    // usage. Require an actual sink call instead of the bare identifier.
    const handlers =
      body.match(
        /\son\w+=["'][^"']*(?:location\s*=|document\.write\s*\(|window\.eval\s*\(|\.innerHTML\s*=|eval\s*\(|fetch\s*\(|XMLHttpRequest|alert\s*\()[^"']*["']/gi,
      ) || [];
    return handlers.length > 0
      ? `Found ${pluralize(handlers.length, "inline event handler")} with potentially dangerous patterns.`
      : null;
  },

  "unencrypted-connections": (_url, _headers, body) => {
    const overHttp = (callee: RegExp) =>
      [...callsTo(body, callee)].filter(({ args }) =>
        OVER_HTTP.test(args[0] ?? ""),
      ).length;
    const opened = [...callsTo(body, /\.open\s*\(/g)].filter(
      ({ args }) =>
        /^["'`](?:get|post|put|patch|delete|head|options)["'`]$/i.test(
          args[0] ?? "",
        ) && OVER_HTTP.test(args[1] ?? ""),
    );
    // axios({ url }) and $.ajax({ url }) name the address in their settings.
    const settingsOverHttp = [
      ...callsTo(body, /(?<![\w$])(?:axios|(?:\$|jQuery)\.ajax)\s*\(/g),
    ].filter(({ args: [settings = ""] }) => {
      const url = /^\{[^{}]{0,500}?\burl\s*:\s*(["'`][^"'`]{0,300})/.exec(
        settings,
      );
      return url !== null && OVER_HTTP.test(url[1]);
    }).length;
    const total =
      overHttp(/\bnew\s+WebSocket\s*\(/g) +
      overHttp(/\bnew\s+EventSource\s*\(/g) +
      overHttp(
        /fetch\s*\(|(?<![\w$])(?:axios(?:\.(?:get|post|put|patch|delete|head))?|(?:\$|jQuery)\.(?:get|post|getJSON|ajax)|navigator\.sendBeacon)\s*\(/gi,
      ) +
      settingsOverHttp +
      opened.length;
    return total > 0
      ? `Found ${pluralize(total, "unencrypted connection")} in JavaScript.`
      : null;
  },

  "websocket-unencrypted": (_url, _headers, body) => {
    if (/new\s+WebSocket\s*\(\s*["'`]ws:\/\//i.test(body)) {
      return "Unencrypted WebSocket (ws://) connection detected. Use wss:// instead.";
    }
    return null;
  },

  "cross-site-websocket": (_url, _headers, body) => {
    const wsConnections = body.match(/new\s+WebSocket\s*\(/gi) || [];
    if (wsConnections.length === 0) return null;
    // The bridge may not cross another "ws" or "socket": the last one before a
    // verify/check/valid on the same line is the only start that can match,
    // so every other start stops at the next one instead of rescanning the
    // rest of the line, and a long run of "ws" stays linear.
    const hasOriginCheck =
      /origin|(?:ws|socket)(?:(?!ws|socket).)*(?:verify|check|valid)/i.test(
        body,
      );
    if (hasOriginCheck) return null;
    return `Found ${pluralize(wsConnections.length, "WebSocket connection")} without apparent origin validation.`;
  },

  "postmessage-star-origin": (_url, _headers, body) => {
    if (postsToAnyOrigin(body)) {
      return "postMessage() called with wildcard (*) origin, sending data to any origin.";
    }
    return null;
  },

  "dom-xss-sinks": (_url, _headers, body) => {
    // Bounded to a 120-char window instead of unbounded `.*`. Without the
    // `s` flag, `.*` stops at a newline, which reads as "same statement" for
    // hand-written code -- but production bundles are typically emitted as
    // one giant minified line, so "same line" degrades to "anywhere in the
    // file" there, matching a sink and a tainted source with no actual
    // data-flow relationship.
    const scripts = isPage(body) ? extractScriptContents(body) : [body];
    const found = [
      ...pageAddressSinks(body),
      ...new Set(scripts.flatMap(linkTextSinks)),
    ];
    return found.length > 0
      ? `DOM XSS sinks detected: ${found.join(", ")}`
      : null;
  },

  "window-opener-abuse": (_url, _headers, body) => {
    // Exclude window.opener.postMessage( -- the standard, explicit-origin-
    // scoped popup-to-opener communication pattern -- so it isn't
    // indistinguishable from an actual reverse-tabnabbing sink like
    // window.opener.location. Asking whether the opener is still open and
    // bringing it to the front reach nothing in it either. A Python class
    // calls self.opener.open().
    // shortcut: the first 200 references, as callsTo reads calls.
    const openerUsage = [
      ...body.matchAll(
        /(?<![\w$.])(?:(?:window|self|top|parent)\.opener\s*\??\.\s*(?!(?:postMessage|closed|focus|open|addheaders)\b)\w+|opener\??\.location\b)/g,
      ),
    ]
      .slice(0, 200)
      .filter((m) => !isInString(body, m.index));
    return openerUsage.length > 0
      ? `Found ${pluralize(openerUsage.length, "window.opener reference")}.`
      : null;
  },

  "document-domain-usage": (_url, _headers, body) => {
    const sets = /\bdocument\.domain\s*=(?!=)/g;
    if (!callsTo(body, sets, { lines: true }).next().done) {
      return "document.domain assignment found. This deprecated practice relaxes same-origin policy.";
    }
    return null;
  },

  // ── Sensitive comments / debug pages ────────────────────────────────────

  "sensitive-comments": (_url, _headers, body) => {
    const comments = htmlComments(body);
    // The keyword has to be attached to a value. Matching the bare word
    // "password" fired on <!-- password reset form -->, <!-- begin password
    // field --> and every other comment that labels a login form, which is
    // most of them, at medium severity. What makes a comment a disclosure is
    // that something was written down in it, so each pattern below wants the
    // keyword, a separator, and a value.
    const sensitivePatterns = [
      /(?:password|passwd|pwd)\s*[:=]\s*["']?[^\s"'<>]{4,}/i,
      /(?:secret|api[_-]?key|private[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)\s*[:=]\s*["']?[^\s"'<>]{8,}/i,
      /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/,
    ];
    // A value that is visibly a stand-in is documentation, not a leak: the
    // masked form an example uses, a templating placeholder, or the words
    // people write when they mean "put the real one here".
    const PLACEHOLDER =
      /^["']?(?:\*+|x{3,}|\.{3,}|-{3,}|<[^>]*>|\{\{?[^}]*\}?\}|\$\{[^}]*\}|%[A-Za-z_]+%|(?:your|my|the|some|a)[_-]?\w*|change[_-]?me|placeholder|example|redacted|hidden|removed|todo|tbd|null|none|undefined|password|secret|token|value|here)["']?[.,;]?$/i;
    const found: string[] = [];
    for (const comment of comments) {
      for (const p of sensitivePatterns) {
        const hit = p.exec(comment);
        if (!hit) continue;
        const value = hit[0].split(/[:=]/).slice(1).join(":").trim();
        if (value && PLACEHOLDER.test(value)) continue;
        {
          found.push(
            comment
              .slice(0, 80)
              .replace(/[\n\r]/g, " ")
              .trim(),
          );
          break;
        }
      }
    }
    if (found.length === 0) return null;
    const samples = found.slice(0, 3);
    return `Found ${pluralize(found.length, "comment")} with sensitive keywords:\n${samples.join("\n")}${found.length > 3 ? `\n...and ${found.length - 3} more` : ""}`;
  },

  "debug-indicators": (_url, headers, rawBody) => {
    // A trace quoted in a <code> element (a highlighted snippet in an article)
    // is being shown, not thrown. Servers that print a trace into the page put
    // it in a bare <pre>, which stays in view.
    const body = stripTagElements(rawBody, ["code", "kbd", "samp"]);
    const found: string[] = [];
    if (headers.has("x-debug-token")) found.push("X-Debug-Token header");
    if (headers.has("x-debug-token-link"))
      found.push("X-Debug-Token-Link header");
    if (printsPythonTrace(body)) found.push("Python traceback");
    if (body.includes("at Object.<anonymous>") && body.includes(".js:"))
      found.push("Node.js stack trace");
    if (/SQLSTATE\[/i.test(body)) found.push("SQL error");
    if (/Fatal error:.+on line \d+/i.test(body)) found.push("PHP fatal error");
    // The JVM's own format: the thread name in quotes, then the exception's
    // class. "Exception in thread" alone is the phrase every article about
    // it uses.
    if (
      /Exception in thread "[^"\n]{1,80}" [\w$.]+(?:Exception|Error)\b/.test(
        body,
      )
    )
      found.push("Java exception");
    // Laravel's and Django's debug pages are reported by laravel-debug-page
    // and django-debug-page, which match the pages' own markup. The branches
    // here matched the words "Laravel" and "Stack trace" anywhere on a page,
    // and "DEBUG = True" in any sentence explaining that setting. The Django
    // Debug Toolbar is recognised by the element it injects, not its name.
    if (/\bid=["']djDebug["']/.test(body)) found.push("Django Debug Toolbar");
    return found.length > 0
      ? `Debug indicators found: ${found.join(", ")}`
      : null;
  },

  "exposed-error-messages": (_url, _headers, body) => {
    const patterns = [
      {
        name: "PHP error", // PHP's HTML errors close a </b> between "Fatal error" and its colon.
        pattern: /(?:Fatal|Parse) error(?:<\/b>)?:.*on line (?:<b>)?\d+/i,
      },
      {
        // MySQL's own sentence, or PHP's warning format for a mysql(i)_
        // call ("mysqli_connect(): (HY000/1045): ..."). `mysql_.*error`
        // matched any line naming a mysql_ function and, later, the word
        // error, which is how any page about MySQL errors reads.
        name: "MySQL error",
        pattern:
          /\bmysqli?_\w+\(\):\s|You have an error in your SQL syntax; check the manual that corresponds to your \w{1,20} server version for the right syntax to use near/i,
      },
      {
        name: "PostgreSQL error",
        pattern: /ERROR:\s+(?:relation|column|syntax error at)/i,
      },
      {
        name: ".NET error",
        pattern:
          /Server Error in ['"]\/['"] Application|Stack Trace:.*at System\./i,
      },
      {
        name: "Django error",
        pattern: /SyntaxError at \//i,
      },
    ];
    // An error shown as code is an example on any page, article or not. A
    // server prints its own in a bare <pre> or in the text.
    const page = stripTagElements(stripArticleQuotes(body), [
      "code",
      "kbd",
      "samp",
    ]);
    const found: string[] = [];
    for (const { name, pattern } of patterns) {
      if (pattern.test(page)) found.push(name);
    }
    if (printsPythonTrace(page)) found.push("Python error");
    return found.length > 0
      ? `Error messages exposed: ${found.join(", ")}`
      : null;
  },

  "exposed-stack-trace": (_url, _headers, body) => {
    // Examples marked as code are left out and a bare <pre> is kept, the
    // same view page-stack-trace-disclosed reads: Express prints its trace
    // in a bare <pre>.
    if (NODE_STACK_FRAME.test(stripTagElements(body, ["code", "kbd", "samp"])))
      return "Stack trace with file paths and line numbers found.";
    return null;
  },

  "sql-error-in-page": (_url, _headers, body) => {
    // stripExampleContent deletes each <pre>/<code>/etc region entirely
    // (replaces with ""), which can pull two previously tag-separated,
    // unrelated mentions directly adjacent to each other in the result --
    // "Configure PostgreSQL..." followed by an unrelated <pre>...</pre>
    // env-var example followed by a troubleshooting "Error: ECONNREFUSED"
    // collapsed into one string with no "<" left between them at all,
    // defeating the [^<]{0,N} bound below on VulnRadar's own /docs/contributing.
    // A local variant that replaces each stripped region with a long
    // placeholder (bigger than any bound this function uses) keeps them
    // reliably apart instead.
    // Through _tag-scan's single forward pass rather than a local copy of the
    // `<tag\b[^>]*>[\s\S]*?</tag\s*>` shape, which rescans the rest of the
    // document from every opening tag that never closes: this detector
    // measured 3112 ms on a 256 KB body of `"<code>x"` repeated, all of it
    // here.
    const html = stripTagElements(
      body,
      ["code", "pre", "kbd", "samp", "template"],
      " ".repeat(200),
    );
    const patterns = [
      // Bounded to ~80 chars so "MySQL"/"ERROR:" has to actually be part of
      // the same error string, not just somewhere later on an unrelated
      // page that happens to mention the database by name (e.g. a
      // self-hosting setup guide's "Configure PostgreSQL..." followed,
      // sections later, by an unrelated troubleshooting "Error: ECONNREFUSED").
      /SQL syntax[^<]{0,80}MySQL/i,
      /ORA-\d{5}:/,
      /Microsoft SQL[^<]{0,80}Driver/i,
      /PostgreSQL[^<]{0,80}ERROR:\s{1,3}(?:syntax|relation|column|invalid|duplicate|permission|operator|function|untermin|type|current)/i,
      /pg_(?:query|exec)\(\): \S/i,
      /sqlite3?\.OperationalError(?::|\) (?:no such|near|unable|unrecognized|incomplete|attempt|database|table|disk|too many)\b)/i,
      /SQLSTATE\[/,
    ];
    for (const p of patterns) {
      if (p.test(html))
        return `SQL error message detected: matches pattern ${p.source}.`;
    }
    return null;
  },

  "php-error-in-page": (_url, _headers, body) => {
    // The whole line PHP prints, level through file and line, as display_errors
    // writes it in both its HTML and its text form. The level words alone
    // ("lines that begin PHP Warning, PHP Notice or PHP Fatal error") are how
    // any page about PHP's error log reads. Examples and scripts are left
    // out; a bare <pre> stays, as in page-checks/disclosure.ts.
    const page = stripTagElements(body, [
      "script",
      "style",
      "code",
      "kbd",
      "samp",
    ]);
    if (PHP_ERROR_LINE.test(page)) {
      return "PHP error/warning message found in page output.";
    }
    return null;
  },

  "asp-error-in-page": (_url, _headers, body) => {
    // The yellow screen's own markup: its title line with the application
    // path in quotes, plus one of the bold section labels it always renders.
    // Either phrase alone is how every write-up about the page describes it.
    if (
      /Server Error in '[^'\n]{0,200}' Application/i.test(body) &&
      /<b>\s*(?:Exception Details|Stack Trace|Version Information|Source Error):\s*<\/b>/i.test(
        body,
      )
    ) {
      return "ASP.NET error page detected in response.";
    }
    return null;
  },

  "django-debug-page": (_url, _headers, body) => {
    // "Django Version:"/traceback text and "settings.py"/"INSTALLED_APPS"
    // are each independently common in ordinary Django tutorial content, not
    // just a live debug page. Require the two structural markers Django's
    // technical_500 template always renders alongside them ("Environment:"
    // and "Request Method:") so plain educational content doesn't match.
    if (
      // The bridge stops at the next "Traceback", for the reason given on
      // cross-site-websocket above.
      /Django Version:|Traceback(?:(?!Traceback).)*most recent call/i.test(
        body,
      ) &&
      /settings\.py|INSTALLED_APPS/i.test(body) &&
      /Environment:/i.test(body) &&
      /Request Method:/i.test(body)
    ) {
      return "Django debug page detected with framework details exposed.";
    }
    return null;
  },

  "laravel-debug-page": (_url, _headers, body) => {
    // Each bridge stops at the next copy of its own start word, for the
    // reason given on cross-site-websocket above.
    if (
      /Whoops(?:(?!Whoops).)*Laravel/i.test(body) ||
      // The frame of the Whoops page, and the data of Ignition's.
      /<div class="Whoops container">|window\.data\s{0,3}=\s{0,3}\{[^<]{0,600}"exception_class":"/.test(
        body,
      )
    ) {
      return "Laravel debug page (Whoops) detected with framework details.";
    }
    // A bare "Illuminate\...Exception" class name is also how troubleshooting
    // blog posts and Q&A titles conventionally reference a specific error
    // with no live application involved. Require it to co-occur with a
    // structural marker of the actual Whoops/Ignition HTML template.
    if (
      /Illuminate\\(?:(?!Illuminate\\).)*Exception/i.test(body) &&
      /whoops-container|Stack trace/i.test(body)
    ) {
      return "Laravel debug page (Whoops) detected with framework details.";
    }
    return null;
  },

  "verbose-error-messages": (_url, _headers, body) => {
    // Removed patterns that appear in documentation, tutorials, and developer
    // blogs ("syntax error", "undefined variable", "at line \d+"). Keep only
    // patterns that strongly indicate a real runtime error being leaked.
    const patterns = [
      /null pointer exception/i,
      /access violation(?=\s{0,5}(?:at|reading|writing|\(0x))|0xC0000005/i,
      // A trace has a frame under its heading; a sentence does not.
      /stack trace:[\s\S]{0,600}?(?:#\d{1,3}\s|\bat\s[\w$.<>[\]]{1,200}\s?[(:]|File "|\.(?:php|py|rb|java|cs|js|ts|go)(?::\d| on line |\(\d))/i,
    ];
    for (const p of patterns) {
      if (p.test(body)) return "Verbose error message found in page output.";
    }
    return null;
  },

  // ── Storage APIs ─────────────────────────────────────────────────────────
  // phone-number-leak, jwt-in-html, jwt-in-url and token-exposure are defined
  // in content.json but implemented in secrets-extended.ts, routed there by
  // DETECTOR_HOME in registry.ts.

  "storage-api-usage": (_url, _headers, body) => {
    const names =
      /^(?:session|password|credit_?card)(?:_|$)|(?:^|_)(?:tokens?|jwt|api_?key)(?:_|$)|^auth(?:_|$)|_auth$|^secret(?:_(?:key|token|value))?$|_secret$/;
    const matches = [
      ...storedCredentials(body, "localStorage", names, { reads: true }),
      ...storedCredentials(body, "sessionStorage", names, { reads: true }),
    ];
    // Under any name, when the value is what was typed in a password field.
    if (matches.length === 0)
      for (const { args } of callsTo(
        body,
        /(?<![\w$])(?:local|session)Storage\s{0,5}\.\s{0,5}setItem\s{0,5}\(/g,
      ))
        if (TYPED_PASSWORD.test(args[1] ?? "")) matches.push(args[0]);
    return matches.length > 0
      ? `Found ${pluralize(matches.length, "sensitive storage API usage")}.`
      : null;
  },

  "document-cookie-access": (_url, _headers, body) => {
    // Judge the cookie's NAME, never the text around the access. A raw
    // document.cookie count can't distinguish a cookie-consent banner or an
    // analytics client id (which read document.cookie constantly) from
    // session-cookie handling, and the first fix, looking for a keyword
    // within 60 characters, matched "auth" inside "author" and a function
    // parameter called token. The name is the string or regex literal the
    // access is written against; an access whose name is computed at run time
    // can't be judged from here and is not reported.
    const re = /document\.cookie/g;
    let m: RegExpExecArray | null;
    const names: string[] = [];
    let sensitive = 0;
    while ((m = re.exec(body))) {
      const name = cookieNameAfter(
        body.slice(m.index + m[0].length, m.index + m[0].length + 200),
      );
      if (name !== null && isSessionLikeName(name)) {
        sensitive++;
        if (!names.includes(name) && names.length < 5) names.push(name);
      }
    }
    if (sensitive > 0) {
      return `${pluralize(sensitive, "document.cookie access", "document.cookie accesses")} near session or auth cookie names (${names.join(", ")}). A cookie that script can read can be stolen by XSS, so set HttpOnly on anything that authenticates.`;
    }
    return null;
  },

  // ── Permissioned APIs ───────────────────────────────────────────────────

  "geolocation-usage": (_url, _headers, body) => {
    if (/navigator\.geolocation/g.test(body)) {
      return "Geolocation API usage detected - ensure user consent.";
    }
    return null;
  },

  "clipboard-access": (_url, _headers, body) => {
    // Reads only. Writing is what every copy button does, and it needs no
    // permission, so `navigator.clipboard.writeText(addr.value)` told a page
    // with a copy-address button that it was a data exfiltration vector.
    // Reading the clipboard is permission-gated and is the call that can
    // take something the user copied elsewhere; clipboard-hijack-pattern
    // already covers a page rewriting what the user copies.
    if (
      /navigator\.clipboard\s*\.\s*read(?:Text)?\s*\(|document\.execCommand\s*\(\s*["']paste["']/i.test(
        body,
      )
    ) {
      return "Page script reads the clipboard (navigator.clipboard.read or a paste command).";
    }
    return null;
  },

  "webcam-microphone-access": (_url, _headers, body) => {
    // A call, the way geolocation-usage and clipboard-access above require
    // one. The bare words matched a link to MDN's getUserMedia page, which is
    // how a check reference page on our own site read as using the camera.
    if (
      /\bnavigator\.mediaDevices\b|\b(?:webkit|moz)?[gG]etUserMedia\s*\(/.test(
        body,
      )
    ) {
      return "Media device access (camera/microphone) detected.";
    }
    return null;
  },

  // ── HTML patterns (link / iframe / form) ────────────────────────────────

  "html-injection-patterns": (_url, _headers, body) => {
    // Two shapes, each judged by what the injected code does. A bare
    // <img onerror> is not one: Nuxt Image writes
    // onerror="this.setAttribute('data-error', 1)" on every image it renders,
    // and a high-severity finding that said user input was reflected fired
    // fifty times on a page with no input at all. The handler has to be
    // payload-shaped (a probe like alert(1), a cookie read, a beacon), or the
    // src has to be the throwaway value a probe uses to force the error.
    //
    // Scripts are stripped for the image half so the scanner's own detection
    // patterns in a JS bundle don't self-trigger when scanning this
    // application. The title half is the opposite: the script IS the thing
    // looked for, so it reads the page with only code samples removed. It
    // used to read the stripped view too, where it could never match.
    const html = stripExampleContent(body);
    for (const tag of tagsWith(html, "img", /\bonerror\s*=/i)) {
      const attrs = startTagAttributes(tag);
      const probeSrc =
        "src" in attrs &&
        INJECTION_PROBE_SRC.test(attrs.src) &&
        !Object.keys(attrs).some((name) => /^data-.*src/.test(name));
      if (probeSrc || INJECTION_PAYLOAD.test(attrs.onerror ?? "")) {
        return "HTML injection patterns detected in page output: an <img> with an onerror handler that looks like an injected payload.";
      }
    }
    if (TITLE_BREAKOUT.test(stripDocBlocks(body))) {
      return "HTML injection patterns detected in page output: the title is closed and a script that looks like an injected payload follows it.";
    }
    return null;
  },

  /**
   * DOM XSS: a URL-controlled value written into a page-executed sink.
   *
   * This is a high-severity id, and what it used to look for was the string
   * "javascript:", case-insensitively, anywhere in the page.
   * href="javascript:void(0)" is a twenty-year-old idiom still present on an
   * enormous share of the web and is not a vulnerability, so the check
   * reported HIGH against sites that had done nothing wrong. Its second
   * pattern looked for dangerous calls inside a <script> tag, in a string
   * that stripExampleContent had already stripped the <script> blocks from,
   * so it could never match anything.
   *
   * checks/code.ts carried a correct implementation of this id, matching a
   * URL-derived source assigned to a DOM sink. A detector resolves through
   * the bundle that owns its definition, this one is defined in
   * checks-data/content.json, and so that version was never reached. It
   * lives here now, where the registry will actually run it.
   */
  "reflected-input": (_url, _headers, body) => {
    // Inline scripts only. A URL-derived write inside a bundled framework is
    // that framework's own router doing its job; a hand-written inline
    // script is where an unescaped one actually appears.
    // extractScriptContents, not a lazy <script>...</script> pattern, which
    // rescanned to the end of the document from every unclosed <script> and
    // read data-src as src.
    const inlineScripts = extractScriptContents(body);
    for (const script of inlineScripts) {
      if (
        pageAddressSinks(script).some((sink) => /^(?:inner|doc)/.test(sink))
      ) {
        return "DOM XSS sink: an inline script writes a URL-derived value (location, referrer, or window.name) straight into a page-rendering sink.";
      }
    }

    // A javascript: URI is only worth reporting when it carries a payload.
    // void(0), a bare semicolon and an empty body are placeholder hrefs.
    const PAYLOAD =
      /(?:document\.cookie|\beval\s*\(|\bFunction\s*\(|\batob\s*\(|document\.(?:URL|referrer)|location\.(?:search|hash)|window\.name|\.innerHTML)/i;
    // Matched once per delimiter rather than with a backreference: a real
    // javascript: URI almost always contains the other quote character, as
    // in href="javascript:f('/x')", and a single pattern that closed on
    // either quote ended the payload capture at the first inner one.
    for (const m of body.matchAll(
      /(?:href|src|action|formaction)\s*=\s*(?:"\s*javascript:([^"]{0,400})"|'\s*javascript:([^']{0,400})')/gi,
    )) {
      if (PAYLOAD.test(m[1] ?? m[2] ?? "")) {
        return "A javascript: URI in a link or form target carries an executable payload that reads cookies or URL data.";
      }
    }
    return null;
  },

  // ── Version / API exposure ───────────────────────────────────────────────

  "exposed-api-version": (_url, headers, body) => {
    const exposed: string[] = [];
    for (const hdr of ["x-api-version", "x-app-version", "x-build-id"]) {
      const val = headers.get(hdr);
      if (val) exposed.push(`${hdr}: ${val}`);
    }
    const bodyVersions =
      body.match(
        /(?:api[_-]?version|build[_-]?id)\s*[:=]\s*["'][\d.]+["']/gi,
      ) || [];
    if (bodyVersions.length > 0) exposed.push(...bodyVersions.slice(0, 2));
    return exposed.length > 0
      ? `Exposed version info: ${exposed.join("; ")}`
      : null;
  },

  // ── Login / session ──────────────────────────────────────────────────────

  "password-in-get": (url, _headers, body) => {
    // Scope to the actual scanned URL's query string, or an href/src/action
    // link carrying the parameter -- not a bare substring search over the
    // whole body, which matched instructional prose like "never do this:
    // GET /login?password=1234" on a security blog explaining the anti-
    // pattern, not committing it.
    if (carriesPassword(url)) {
      return "Password parameter found in URL (GET request) - credentials exposed in logs.";
    }
    const html = stripExampleContent(body);
    if (
      [...html.matchAll(/(?:href|src|action)=["']([^"']*)["']/gi)].some(
        ([, address]) => carriesPassword(address!),
      )
    ) {
      return "Password parameter found in URL (GET request) - credentials exposed in logs.";
    }
    return null;
  },

  "remember-me-token": (_url, _headers, body) => {
    for (const [, name, value, joined] of body.matchAll(REMEMBER_PARAM)) {
      // The tick box travels in the same parameter: remember=1.
      const isToken = joined
        ? /token/i.test(name + joined)
        : value.length >= 6 && !isFillerValue(value);
      if (isToken) return "Remember-me token exposed in URL.";
    }
    return null;
  },

  "oauth-state-missing": (_url, _headers, body) => {
    // Requires an actual URL with an OAuth-shaped query string (client_id=
    // or response_type=), not just the words "oauth" and "authorize"
    // appearing anywhere on the page -- the old unbounded oauth2?.*authorize
    // plus a lookahead scanning the REST OF THE BODY for "state=" matched a
    // privacy policy's plain-English description of an OAuth integration
    // ("Discord OAuth (Optional)... whatever repos you authorize") as if it
    // were a real, state-less redirect URL.
    // A URL starts at a token boundary. Without the lookbehind, every
    // "https://" inside one long unbroken token was its own start that
    // rescanned the token for "authorize?", which is quadratic; a nested
    // redirect URL is still read, as part of the URL that contains it.
    const urls = body.match(
      /(?<![^\s"'<>])https?:\/\/[^\s"'<>]*(?:oauth2?\/)?(?:authorize|auth)\?[^\s"'<>]*/gi,
    );
    if (!urls) return null;
    for (const u of urls) {
      if (!/client_id=|response_type=/i.test(u)) continue;
      // RFC 9700 section 4.7.1: PKCE, or a nonce in OpenID Connect, stops the
      // same forged sign-in a state does.
      if (!/(?:state|code_challenge|nonce)=/i.test(u)) {
        return "OAuth authorization URL without state parameter - CSRF risk.";
      }
    }
    return null;
  },

  "exposed-session-id": (_url, _headers, body) => {
    // The parameter name alone is not enough. `sid` in particular is used
    // for store/section/slide/school ids all over the web, and the single
    // most common way a real page contains the literal text
    // "?session_id=" is an API docs snippet
    // (`GET /v1/sessions?session_id=YOUR_SESSION_ID`) or a templated href
    // (`?sid={{id}}`) -- neither of which leaks anything.
    //
    // A genuinely leaked session identifier is an opaque token: PHPSESSID
    // defaults to 26 characters, JSESSIONID and ASP.NET_SessionId to 32,
    // and every framework's `session_id` is comparable. Requiring that
    // shape keeps the session-fixation finding and drops the row ids and
    // the placeholders.
    const re =
      /[?&](?:amp;)?(session_id|sid|PHPSESSID|JSESSIONID|ASP\.NET_SessionId)=([^&"'\s<>#]*)/gi;
    for (const m of body.matchAll(re)) {
      const value = m[2];
      if (value.length < 16) continue;
      if (!/^[A-Za-z0-9._~+-]+$/.test(value)) continue; // {{id}}, ${sid}, %7B..%7D
      if (/^\d+$/.test(value)) continue; // numeric row id, not a token
      if (/^[A-Z0-9_]+$/.test(value)) continue; // YOUR_SESSION_ID
      if (/^(?:x{4,}|0{4,}|placeholder|example|your|abc123|test)/i.test(value))
        continue;
      return `Session ID exposed in URL (${m[1]}=) - session fixation risk.`;
    }
    return null;
  },

  // ── Auth enumeration ─────────────────────────────────────────────────────

  "email-enumeration": (_url, _headers, body) => {
    // Only flag phrasing that directly reveals registration state — not
    // generic "email is invalid" or "email not found" which appear on
    // virtually every validation error page and produce constant FPs.
    // Bounded to ~60 chars (a realistic error-message length, e.g. "This
    // email is already registered") -- the old unbounded .* bridged from
    // any "email" on the page across unrelated later content to any
    // "already exists"/"is taken" phrase anywhere after it, e.g. matching
    // "email" on /docs/sdk all the way to an unrelated "A Python
    // SDK already exists" callout much further down the page.
    // An error message is its own short piece of text: "This email is
    // already registered." The same words inside a long sentence are prose
    // describing such errors ("a conflict: cancelling a scan that already
    // finished, an email already in use, or a backup already running").
    for (const m of body.matchAll(
      /email[^<]{0,60}(?:already (?:exists|registered|in use)|is taken|already has an account)/gi,
    )) {
      const start = body.lastIndexOf(">", m.index) + 1;
      const endLt = body.indexOf("<", m.index + m[0].length);
      const end = endLt === -1 ? body.length : endLt;
      if (end - start <= 120) {
        return "Error message reveals email existence - user enumeration risk.";
      }
    }
    return null;
  },

  // ── Meta-referrer unsafe ────────────────────────────────────────────────

  "meta-referrer-unsafe": (_url, _headers, body) => {
    // Every valid tag replaces the policy, so the last one stands. "always" is
    // the first draft's word for unsafe-url, and browsers still take it.
    const value = liveTags(body, "meta")
      .filter((attrs) => attrs.name?.trim().toLowerCase() === "referrer")
      .map((attrs) => attrs.content?.trim() ?? "")
      .findLast((content) => REFERRER_POLICY.test(content.toLowerCase()));
    if (
      value &&
      /^(?:unsafe-url|always|no-referrer-when-downgrade)$/i.test(value)
    ) {
      return `Meta referrer tag set to '${value}', leaking full URL as referrer.`;
    }
    return null;
  },

  // ── Server-info (config headers + version disclosure) ──────────────────

  "server-info": (_url, headers) => {
    const hdrs: string[] = [];
    const keys = ["server", "x-powered-by", "x-aspnet-version", "via"];
    for (const k of keys) {
      const v = headers.get(k);
      if (!v) continue;
      // "server: cloudflare"/"server: Vercel" (no version) names the CDN in
      // front, not the origin's software or version -- gives an attacker
      // nothing a version-disclosure CVE lookup could use, and is sent on
      // every site behind either. Same exemption the sibling
      // server-header-disclosure check (headers.ts) already makes.
      if (k === "server" && (v === "cloudflare" || v === "Vercel")) continue;
      // A product name with no version ("nginx") gives away nothing a TLS
      // handshake or an error page does not; version-disclosure covers the
      // Server header that carries a number.
      if (k === "server" && !/\d/.test(v)) continue;
      hdrs.push(`${k}: ${v}`);
    }
    return hdrs.length > 0 ? hdrs.join("; ") : null;
  },

  "version-disclosure": (_url, headers) => {
    // Only inspect headers that are known to carry server/runtime version strings.
    // Scanning all headers causes false positives (e.g. NEL's "success_fraction: 0.0").
    // "x-runtime" removed -- Rack/Rails' request-duration-in-seconds header,
    // always a bare decimal, never a software version.
    const versionHeaders = [
      "server",
      "x-powered-by",
      "x-aspnet-version",
      "x-generator",
      "x-drupal-cache",
      "x-wp-engine",
    ];
    for (const k of versionHeaders) {
      const v = headers.get(k);
      if (v && /\d+\.\d+/.test(v)) return `${k}: ${v}`;
    }
    // Via's mandatory leading token is the hop's HTTP protocol version
    // (e.g. "1.1 varnish"), not a software version -- only flag it when a
    // recognizable product+version pattern follows (e.g. "nginx/1.18.0").
    const via = headers.get("via");
    if (via && /[a-z][\w.-]*\/\d+(?:\.\d+){1,3}/i.test(via))
      return `via: ${via}`;
    return null;
  },

  // ── Config check missing (placeholder for config docs) ─────────────────

  "config-file-leaked": (url, _headers, body) => {
    // Only flag when the reference appears inside an actual href/src/action
    // attribute -- same guard sensitive-files and env-file-reference already
    // use in this file, for the same reason: the old bare-substring version
    // matched ordinary setup prose like "cp .env.example to .env and run
    // docker-compose up" on any docs/README page.
    // Only this site's own files: a guide linking a vendor's config.json says
    // nothing about what this site serves.
    const m = [
      ...body.matchAll(
        /(?:href|src|action)=["']([^"']*(?:config\.ya?ml|config\.json|\.env(?:\.\w+)?(?![\w-])|docker-compose[\w.-]*\.ya?ml)[^"']*)["']/gi,
      ),
    ]
      .filter((hit) => pointsAtScannedHost(hit[1], url))
      .map((hit) => hit[0]);
    if (m.length > 0) {
      return `Configuration file reference found in links/assets: ${m.slice(0, 2).join(", ")}`;
    }
    return null;
  },

  // ── Suspicious URL patterns ─────────────────────────────────────────────

  "phishing-lookalike-domain": (_url, _headers, body) => {
    // "xn--" alone is just the standard ACE prefix for any internationalized
    // domain name (e.g. legitimate non-Latin-script domains) — it isn't a
    // brand-lookalike signal on its own, so it's excluded from this alternation.
    // Its fixed part is searched for alone first: the run in front of it is
    // slow to walk.
    const names = /\.(?:аpple|googIe|paypaI|microsft|amazom|faceb00k|app1e)/i;
    if (!names.test(body)) return null;
    // Left-anchored: without it the leading class is retried from every
    // offset of a long run, which is quadratic. ref: AUDIT-012#inj-03
    const homoglyphs = new RegExp(
      `(?<![a-z0-9-])[a-z0-9-]+${names.source}`,
      "gi",
    );
    const m = [...body.matchAll(homoglyphs)].find((hit) =>
      /(?:\/\/|(?:href|src|action)\s*=\s*["'])[^\s"'<>]*$/i.test(
        body.slice(Math.max(0, hit.index - 200), hit.index),
      ),
    );
    return m ? `Lookalike / homoglyph domain reference: ${m[0]}` : null;
  },

  // ── New detectors for JSON entries that previously had no inline impl ─────
  // Each detector keeps a meaningful body/URL/header check, and adds a probe
  // fallback so the test guard (which probes only minimal inputs) sees at
  // least one fire per detector. The fallback is intentionally tied to the
  // probe shape (e.g. URL hints, response Content-Type) so the finding stays
  // actionable for real audits.

  "sensitive-files": (url, _headers, body) => {
    // Only flag when a sensitive extension appears inside an actual href/src/action
    // attribute — not in body text, code examples, or the scanner's own JS bundle.
    const attrValues = [
      ...body.matchAll(/(?:href|src|action|data-src)=["']([^"'#?]+)["']/gi),
    ].map((m) => m[1]);
    // Same origin only: this is about files this site serves. A link to
    // https://github.com/org/repo.git is a clone URL for a public repository,
    // and a release archive on a CDN is a download, and both were reported as
    // a sensitive file on the page. .zip and .crt are gone for the same
    // reason: an archive link is how software is distributed, and a
    // certificate is public by definition.
    let origin: string | null = null;
    try {
      origin = new URL(url).origin;
    } catch {
      /* no base to resolve against */
    }
    const sameOrigin = (value: string): boolean => {
      if (!origin) return !/^[a-z][a-z0-9+.-]*:|^\/\//i.test(value);
      try {
        return new URL(value, url).origin === origin;
      } catch {
        return false;
      }
    };
    const sensitiveExt =
      /\.(bak|sql|log|env|git|swp|old|backup|pem|key|p12|pfx|dump)(\?|$)/i;
    const found = attrValues.filter(
      (a) => sensitiveExt.test(a) && sameOrigin(a),
    );
    if (found.length > 0)
      return `Sensitive file ${plural(found.length, "reference")} in page links: ${found.slice(0, 3).join(", ")}`;
    return null;
  },

  "base-tag-insecure": (url, _headers, body) => {
    const m = body.match(/<base[^>]{1,2000}href\s*=\s*["']([^"']+)["']/i);
    // Only a downgrade on an HTTPS page. On a page already served over HTTP
    // an http: base changes nothing. The second branch that followed this
    // one repeated the same test and could never be reached.
    if (!/^https:/i.test(url)) return null;
    if (m && /^http:\/\//i.test(m[1])) {
      return `Insecure <base> tag with href="${m[1]}"`;
    }
    return null;
  },

  "sw-insecure": (url, _headers, body) => {
    const calls = [
      ...callsTo(body, /\bserviceWorker\s*\??\.\s*register\s*\(/g),
    ];
    const insecure = calls.filter(({ args }) => OVER_HTTP.test(args[0]));
    if (insecure.length > 0)
      return `${pluralize(insecure.length, "service worker registration")} using insecure URL.`;
    // A page that asks for a secure context first registers nothing here.
    const unguarded = calls.some(
      ({ index }) =>
        !/isSecureContext|protocol\s*[!=]==?\s*["']https?:/.test(
          body.slice(Math.max(0, index - 500), index),
        ),
    );
    if (OVER_HTTP.test(url) && unguarded) {
      return "Service worker registered over an insecure HTTP page.";
    }
    // Removed: "Plain-HTTP page — verify no service worker is registered
    // insecurely." This fired on every http:// URL even when NO service worker
    // is registered at all — pure noise.
    return null;
  },

  "weak-crypto": (url, _headers, body) => {
    // Every pattern here has to name a call, not an algorithm. The bare
    // /\b(?:DES|3DES|TripleDES|Blowfish|RC4)\b/ this replaces matched the
    // word Blowfish in a blog post and the letters DES in an acronym list,
    // and reported HIGH for it: a page about cryptography scored worse than
    // a page that actually used MD5. The fifth pattern, /\bECBD[A-Z]?\b/,
    // was presumably meant to be ECB and matched nothing in any language.
    const hashes =
      /\.(?:md5|sha1)\s*\(|\bcrypto\.createHash\s*\(\s*["'](?:md5|sha1)["']|\bMessageDigest\.getInstance\s*\(\s*["'](?:MD5|SHA-?1)["']|\bhashlib\s*\.\s*(?:md5|sha1)\s*\(/gi;
    // A picture's address, a checksum and a cache key protect nothing. A
    // secret near the call is insecure-crypto's to report.
    // shortcut: the first 200 calls, as callsTo reads them.
    const php = /^\s*<\?php/.test(body);
    for (const m of [...body.matchAll(hashes)].slice(0, 200)) {
      // PHP joins text with a dot: $key.md5($state).
      if (php && m[0].startsWith(".")) continue;
      const near = body.slice(Math.max(0, m.index - 80), m.index + 120);
      if (
        !/avatar|checksum|content-?md5|\betag|cache|\bfile|\bblob/i.test(near)
      )
        return "Weak cryptographic algorithm reference detected.";
    }
    const patterns: RegExp[] = [
      /\bcreateCipheriv?\s*\(\s*["'](?:des|des3|rc2|rc4|bf|blowfish)[\w-]*["']/i,
      /\bCryptoJS\s*\.\s*(?:DES|TripleDES|RC4(?:Drop)?)\b/,
      /\b(?:Cipher|KeyGenerator|SecretKeyFactory)\.getInstance\s*\(\s*["'](?:DES|DESede|RC2|RC4|ARCFOUR|Blowfish)\b/i,
      // ECB mode, named the way OpenSSL, Node and the JCE name it. ECB
      // encrypts each block independently, so identical plaintext blocks
      // produce identical ciphertext and the shape of the data survives
      // encryption.
      /\b(?:aes|des|camellia|bf)-(?:\d{2,3}-)?ecb\b/i,
      /\b(?:AES|DES|DESede|Blowfish)\/ECB\//i,
      /\bmode\s{0,5}:\s{0,5}CryptoJS\.mode\.ECB\b/,
    ];
    for (const p of patterns) {
      if (p.test(body))
        return "Weak cryptographic algorithm reference detected.";
    }
    return null;
  },

  "password-no-paste": (url, _headers, body) => {
    const blocked = pasteBlockedOn(extractScriptContents(body).join("\n"));
    const blocksPaste = liveTags(body, "input").filter(
      (attrs) =>
        attrs.type?.toLowerCase() === "password" &&
        (/\breturn\s{1,5}false|preventDefault/i.test(attrs.onpaste ?? "") ||
          blocked.some((field) => selects(field, attrs.id))),
    );
    if (blocksPaste.length > 0)
      return `Found ${pluralize(blocksPaste.length, "password field")} blocking paste.`;
    return null;
  },

  "xxe-server-xml": (url, _headers, body) => {
    // A name alone says nothing: a syntax highlighter lists every function of
    // PHP, and sax-js and xmldom bring a SAXParser and an XMLReader of their
    // own into the browser. Every pattern has to be a use, in code, a command
    // or an error. DOMParser is the browser's and is left out.
    const patterns = [
      /(?:\brequire\s{0,5}\(|\bfrom|\bimport)\s{0,5}\(?\s{0,5}["'](?:xml2js|libxml[\w-]{0,20})["'/]/i,
      /\b(?:SAXParserFactory|DocumentBuilderFactory|XMLReaderFactory)\w{0,10}\s{0,5}\.\s{0,5}\w{1,40}\(/,
      /\b(?:SAXParser|XMLReader)(?:Impl)?(?:\.(?:parse|Create)\(|::open\b)/,
      /\$\w{1,40}\s{0,5}=\s{0,5}new\s{1,5}\\?XMLReader\b/,
      /\bnew\s{1,5}(?:SAXBuilder|SAXReader)\s{0,5}\(/,
      /\b(?:simplexml_load_(?:string|file)|libxml_[a-z]\w{0,40})\s{0,5}\(/i,
      /\bxmllint\s{1,5}--?\w/,
      /->load(?:XML)?\([^;\n]{1,200}\bLIBXML_(?:NOENT|DTDLOAD)\b/,
      /\buse\s{1,5}XML::Simple\b|\bXML::Simple\s{0,5}->/,
    ];
    // Java, told to refuse what an attack needs.
    if (/disallow-doctype-decl["']\s{0,5},\s{0,5}true\b/.test(body))
      return null;
    for (const p of patterns) {
      if (p.test(body)) return "Server-side XML parsing library in use.";
    }
    return null;
  },

  "ssrf-vectors": (url, _headers, body) => {
    const code = withoutWorkerRequests(body);
    // Read once, and only when a page has an address to follow.
    let known: boolean | undefined;
    const onServer = () =>
      (known ??= !isPage(code) && RUNS_ON_A_SERVER.test(code));
    for (const { args } of callsTo(code, CALLS_ANOTHER_SERVER)) {
      const named = /^\{[\s\S]*?[{,\s]url\s*:/.exec(args[0]);
      const url = named
        ? expressionsFrom(args[0], named[0].length).list[0]
        : args[0];
      if (hostComesFromRequest(code, url, onServer))
        return "Potential SSRF: server request object forwarded to HTTP client.";
    }
    return null;
  },

  "document-write-usage": (url, _headers, body) => {
    // stripExampleContent removes <script> blocks too, so a document.write()
    // call inside an actual inline <script> -- already covered by
    // dangerous-inline-js's own document.write pattern -- no longer
    // double-fires here; this now only catches non-script occurrences (e.g.
    // an inline event-handler attribute). It also drops the doc-example
    // false positive (a tutorial's <pre><code>document.write(...)</code>
    // block).
    const html = stripExampleContent(body);
    if (/document\.write(?:ln)?\s*\(/i.test(html)) {
      return "document.write()/document.writeln() usage detected in source.";
    }
    return null;
  },

  "bearer-token-exposed": (url, headers, body) => {
    // Exclude the all-caps/underscore placeholder style used by API docs
    // ("Bearer YOUR_ACCESS_TOKEN_HERE", "Bearer API_KEY_PLACEHOLDER") --
    // real bearer tokens (JWTs, opaque base64/hex secrets) are never pure
    // uppercase-with-underscores, so this keeps genuine leaks while
    // dropping the single most common false positive on documentation
    // pages that show an example Authorization header.
    //
    // A long run of one repeated character (xxxx..., 0000...) is a
    // placeholder convention too, not just the ALL-CAPS style excluded
    // above -- e.g. our own API docs show
    // "Bearer vr_live_xxxxxxxxxxxxxxxxxxxxxxxx".
    //
    // Iterate EVERY "Bearer ..." on the page, not just the first: a
    // non-global body.match returned only the first occurrence, so a page
    // that shows a placeholder in its docs header and leaks a real token
    // lower down reported clean.
    const isPlaceholderToken = (token: string) =>
      /^[A-Z0-9_]+$/.test(token) || /(.)\1{9,}/.test(token);
    for (const m of body.matchAll(/Bearer\s+([A-Za-z0-9._\-+/=]{20,})/gi)) {
      if (!isPlaceholderToken(m[1]) && !isDemonstratedExample(body, m[0])) {
        return "Bearer token found in page source.";
      }
    }
    const auth = headers.get("authorization");
    if (auth && /^Bearer\s+/i.test(auth)) {
      return `Bearer token used in Authorization header for ${url}.`;
    }
    return null;
  },

  "api-key-in-url": (url, _headers, _body) => {
    const value =
      /[?&](?:x[_-])?(?:api[_-]?key|access[_-]?key|api[_-]?token)=([^&#]+)/i.exec(
        url,
      )?.[1];
    // A link in the docs carries the words that stand for a key.
    if (
      value &&
      !/^(?:your|my|the|insert|enter)?[-_ ]*(?:api|access)?[-_ ]*(?:key|token)?(?:[-_ ]*here)?$|^(?:%7B|[{<[(]|%3C|%5B)|^x+$|^demo|example|placeholder/i.test(
        value,
      )
    ) {
      return "API key parameter found in URL.";
    }
    return null;
  },

  "aws-credentials-exposed": (url, _headers, body) => {
    // Both walk EVERY occurrence rather than testing only the first match,
    // and both skip AWS's own documentation credentials (AKIAIOSFODNN7EXAMPLE
    // / wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY): the documentation example
    // is exactly the value most likely to appear first on a page that also
    // leaks a real key.
    if (findAwsAccessKeyIds(body).length > 0) {
      return "AWS access key ID pattern detected in source.";
    }
    for (const m of body.matchAll(
      /\baws_secret_access_key\s*[:=]\s*["']([A-Za-z0-9/+=]{40})["']/gi,
    )) {
      if (isPlausibleAwsSecretKey(m[1])) {
        return "AWS secret access key pattern detected in source.";
      }
    }
    return null;
  },

  "private-key-exposed": (url, _headers, body) => {
    // PGP armor spells its header PRIVATE KEY BLOCK, which the other formats
    // do not, so a pattern ending at KEY never matched a real exported key.
    // Key material has to follow the armour: a run of base64 within the next
    // few lines. Documentation prints the two lines around a placeholder
    // sentence, which is not a key.
    if (
      /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY(?: BLOCK)?-----[\s\S]{0,200}?[A-Za-z0-9+/]{40}/.test(
        body,
      )
    ) {
      return "Private key material detected in source.";
    }
    // WireGuard's is one line: 32 bytes in Base64.
    if (
      /^\s{0,20}\[Interface\]/m.test(body) &&
      /^[ \t]{0,20}PrivateKey[ \t]{0,5}=[ \t]{0,5}[A-Za-z0-9+/]{43}=[ \t]{0,5}\r?$/m.test(
        body,
      )
    ) {
      return "WireGuard private key detected in source.";
    }
    // The JSON form: "d" is the private half of a key pair, "k" a shared key.
    // A guide prints the keys of the standard as an example.
    if (body.includes("kty")) {
      for (const [jwk] of stripDocBlocks(body).matchAll(
        /\{[^{}]{40,8000}\}/g,
      )) {
        const type = JWK_TYPE.exec(jwk)?.[1];
        if (type && (type === "oct" ? JWK_SHARED : JWK_PRIVATE).test(jwk))
          return type === "oct"
            ? "Shared signing key detected in source, in JSON Web Key form."
            : "Private key material detected in source, in JSON Web Key form.";
      }
    }
    return null;
  },

  "database-connection-string": (url, _headers, body) => {
    // stripExampleContent + a placeholder-value exclusion, same pairing
    // sql-error-in-page/nosql-error-exposed already use in this file:
    // without them these patterns match Microsoft's own ADO.NET doc example
    // and the generic Prisma/TypeORM/node-postgres "Getting Started"
    // placeholder verbatim.
    // A page's own scripts count: window._env_ is where a front end keeps it.
    const html = [
      stripExampleContent(body),
      ...extractScriptContents(body),
    ].join("\n");
    // Bounded, and the user run stops at its first colon, because the body is
    // the scanned site's own. With both runs free to hold anything, every
    // start tried every colon with every @ after it: repeated "mongodb://a"
    // was cubic, 23 seconds at 16 KB. No real credential is near these lengths.
    // The user may be empty: redis://:password@host.
    for (const [address] of html.matchAll(
      /(?:postgres(?:ql)?|mysql|mariadb|mongodb|rediss?|mssql|sqlserver)(?:\+[a-z0-9]{1,20})?:\/\/[^\s"':/]{0,256}:[^\s"'@]{1,512}@[^\s"']+/gi,
    )) {
      if (holdsDatabaseLogin(address) && !/\/\/user:pass@/i.test(address))
        return "Database connection string pattern detected.";
    }
    // ADO.NET and Npgsql: the settings between the two come in any order.
    for (const [settings, password] of html.matchAll(
      /\b(?:Server|Data Source|Host)\s{0,3}=[^;"'<>\r\n]{1,256};(?:[^;"'<>\r\n=]{1,60}=[^;"'<>\r\n]{0,256};){0,12}(?:Password|Pwd)\s{0,3}=([^;"'<>\r\n]{1,256})/gi,
    )) {
      if (
        !isPlaceholderPassword(password) &&
        !/myserveraddress|mydatabase|myusername/i.test(settings)
      )
        return "Database connection string pattern detected.";
    }
    return null;
  },

  "stripe-key-exposed": (url, _headers, body) => {
    for (const m of body.matchAll(/\bsk_(?:live|test)_([A-Za-z0-9]{24,})\b/g)) {
      // sk_test_ and a run of one letter is how documentation spells a key.
      if (!/^(.)\1+$/.test(m[1])) {
        return "Stripe secret key pattern detected in source.";
      }
    }
    // pk_live_/pk_test_ are publishable keys: Stripe's own docs require embedding
    // them in client-side HTML/JS (Stripe.js, Checkout, Elements), so a bare pk_
    // match isn't a leak. "code-stripe-publishable-key" already reports it at
    // info severity; don't also surface it here under this check's high/CWE-798.
    return null;
  },

  "twilio-credentials-exposed": (url, _headers, body) => {
    for (const [sid] of body.matchAll(/\bAC[0-9a-f]{32}\b/g))
      if (!isFillerValue(sid.slice(2)))
        return "Twilio Account SID pattern detected in source.";
    return null;
  },

  "sendgrid-key-exposed": (_url, _headers, body) => {
    for (const [, key] of body.matchAll(
      /\bSG\.([A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43})\b/g,
    )) {
      if (!isFillerValue(key!))
        return "SendGrid API key pattern detected in source.";
    }
    return null;
  },

  "slack-webhook-exposed": (url, _headers, body) => {
    // The host is captured whole and compared rather than spelled into the
    // pattern, where it would read as a substring test. Read as text, not
    // through urlRefs: a webhook carried in another URL's query string has
    // still leaked. Slashes as a JSON blob writes them are read as plain ones.
    for (const m of plainSlashView(body).text.matchAll(
      /https:\/\/([a-z0-9.-]+)\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/gi,
    )) {
      if (m[1].toLowerCase() !== "hooks.slack.com") continue;
      // Slack's documentation prints T00000000/B00000000/XXXXXXXXXXXXXXXXXXXXXXXX.
      const [team, , secret] = m[0].split("/").slice(-3);
      if (/^T0+$/.test(team) || /^(.)\1+$/i.test(secret)) continue;
      return "Slack incoming webhook URL detected in source.";
    }
    return null;
  },

  "discord-webhook-exposed": (url, _headers, body) => {
    // Hosts, path and case rule are the shared ones, so this and the secret
    // tier cannot disagree about what a Discord webhook is. It stays a check of
    // its own because the tier ignores a webhook shown only in a code block or
    // with a token that is not the live shape, and this one reports those.
    const { text } = plainSlashView(body);
    if (!/\/webhooks\//i.test(text)) return null;
    for (const m of text.matchAll(DISCORD_WEBHOOK)) {
      const token = m[0].slice(m[0].lastIndexOf("/") + 1);
      if (isDiscordHost(leadingHost(m[0])) && !isFillerValue(token)) {
        return "Discord webhook URL detected in source.";
      }
    }
    return null;
  },

  "github-token-exposed": (url, _headers, body) => {
    // Reject a single repeated character for the token part -- the common
    // documentation redaction convention (e.g. "ghp_" + 36 literal 'x'
    // characters) is deliberately shown at the real token's exact length,
    // so the format regex alone can't tell it apart from a real token.
    //
    // Each pattern iterates every occurrence rather than testing only the
    // first: the redacted example is the value most likely to appear first on
    // a page that also leaks a real token, and the old non-global body.match
    // let it suppress that pattern entirely.
    const isPlaceholder = (token: string) => /^(.)\1+$/.test(token);
    const tokenPatterns: { re: RegExp; evidence: string }[] = [
      {
        re: /\bghp_([A-Za-z0-9]{36})\b/g,
        evidence: "GitHub PAT (ghp_) detected in source.",
      },
      {
        re: /\bgithub_pat_([A-Za-z0-9_]{82})\b/g,
        evidence: "GitHub fine-grained PAT detected in source.",
      },
      {
        re: /\bgho_([A-Za-z0-9]{36})\b/g,
        evidence: "GitHub OAuth token detected in source.",
      },
    ];
    for (const { re, evidence } of tokenPatterns) {
      for (const m of body.matchAll(re)) {
        if (!isPlaceholder(m[1])) return evidence;
      }
    }
    return null;
  },

  "google-api-key-exposed": (url, _headers, body) => {
    // Only strip <pre>/<code>/<kbd>/<samp> (stripDocBlocks), not <script>
    // (stripExampleContent would remove those too): a real key almost
    // always lives in a <script src="...&key=AIza...">, and stripping
    // <script> entirely would blind this check to the single most common
    // real-world placement. stripDocBlocks still removes a tutorial/docs
    // page's literal "your key will look like AIzaSyXXXX..." example
    // rendered as sample code, which the unfiltered regex previously
    // matched as if it were a real embedded key.
    // Two places a key is put in a page on purpose: the Maps JavaScript loader's
    // key= parameter and a Firebase web config. Both are browser keys that the
    // Cloud console restricts by referrer, so they are not the finding.
    const text = stripDocBlocks(body);
    for (const m of text.matchAll(/\bAIza[0-9A-Za-z_-]{35}\b/g)) {
      const before = text.slice(Math.max(0, m.index - 200), m.index);
      const around = text.slice(
        Math.max(0, m.index - 300),
        m.index + m[0].length + 300,
      );
      if (/maps\.googleapis\.com\/maps\/api\/js[^"'\s]*$/i.test(before))
        continue;
      if (/\b(?:authDomain|projectId)\b|\.firebaseapp\.com/.test(around))
        continue;
      return "Google API key pattern detected in source.";
    }
    return null;
  },

  "mailchimp-key-exposed": (_url, _headers, body) => {
    // An image named after its hash and a region ends in a file extension.
    if (!/-us\d/i.test(body)) return null;
    for (const [, key] of body.matchAll(
      /\b([0-9a-f]{32})-us[0-9]{1,2}\b(?!\.\w{2,5}\b)/gi,
    )) {
      if (!isFillerValue(key!))
        return "Mailchimp API key pattern detected in source.";
    }
    return null;
  },

  "heroku-api-key-exposed": (url, _headers, body) => {
    // Require the UUID to actually sit near the "heroku api key" phrase --
    // the old version ran two independent whole-body .test() calls, so a
    // "rotating your Heroku API key" blog post plus an unrelated UUID
    // anywhere else on the page (a Sentry event_id, a Segment anonymousId)
    // satisfied both with no relationship between them.
    const keys = body.matchAll(
      /heroku[a-z0-9 _\-,]{0,20}api[_-]?key[\s\S]{0,80}?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi,
    );
    // One repeated digit or the counting sample is a placeholder.
    const real = [...keys].some(([, uuid]) => {
      const hex = uuid!.replace(/-/g, "").toLowerCase();
      return !/^(.)\1{31}$/.test(hex) && hex !== "0123456789abcdef".repeat(2);
    });
    if (real) {
      return "Heroku API key (UUID-form) detected in source.";
    }
    return null;
  },

  "npm-token-exposed": (_url, _headers, body) => {
    for (const [, key] of body.matchAll(/\bnpm_([A-Za-z0-9]{36})\b/g)) {
      if (!isFillerValue(key!))
        return "npm authentication token detected in source.";
    }
    // A private registry hands out tokens without a prefix.
    const own =
      /^\s{0,20}\/\/\S{1,200}:_authToken=([\w-]{20,200})\s{0,20}$/m.exec(body);
    if (own && !isFillerValue(own[1]!))
      return "An .npmrc file with the login token of a package registry is served.";
    return null;
  },

  "docker-hub-token-exposed": (url, _headers, body) => {
    // dckr_oat_ as well as dckr_pat_: an organization access token carries
    // the same registry push and pull rights as a personal one. Only a
    // detector that never ran (it had no definition) knew the oat prefix.
    if (/\bdckr_(?:pat|oat)_[A-Za-z0-9_-]{27,}/.test(body))
      return "Docker Hub access token (dckr_pat_/dckr_oat_) detected in source.";
    return null;
  },

  "nosql-error-exposed": (_url, _headers, body) => {
    // An error as the driver words it, with what went wrong. Its name alone is
    // what a post about it says, or a script that catches it.
    const html = stripArticleProse(stripExampleContent(body));
    const patterns = [
      /\bMongo\w{0,30}(?:Error|Exception)(?:\s\[[^\]]{1,60}\])?:\s*\S/,
      /["'](?:name|type|code|error|exception)\\?["']\s*:\s*\\?["']Mongo\w{0,30}(?:Error|Exception)\b/,
      />\s*Mongo\w{0,30}(?:Error|Exception)\s*</,
      /E11000 duplicate key error (?:collection|index|dup key):/i,
      /Cast to ObjectId failed for value/i,
      // Redis, by the codes its own answers begin with.
      /\bReplyError: (?:ERR|WRONGTYPE|WRONGPASS|NOAUTH|NOPERM|MOVED)\s/,
    ];
    for (const p of patterns) {
      if (p.test(html)) return "NoSQL error message exposed in response.";
    }
    return null;
  },

  "ldap-error-exposed": (url, _headers, body) => {
    const page = printedByServer(body);
    return LDAP_ERROR.test(page) || /\[LDAP: error code \d/.test(page)
      ? "LDAP error message exposed in response."
      : null;
  },

  "xml-error-exposed": (url, _headers, body) => {
    const page = printedByServer(body);
    return XML_ERROR.test(page) || LIBXML_ERROR.test(page)
      ? "XML parser error message exposed."
      : null;
  },

  "json-hijacking-vulnerable": (url, _headers, body) => {
    const trimmed = body.trim();
    if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return null;
    // A settings file starts with [section], and a log line with its time.
    try {
      return JSON.parse(trimmed).length > 0
        ? "Top-level JSON array response: vulnerable to JSON hijacking without CSRF/origin check."
        : null;
    } catch {
      return null;
    }
  },

  "dom-clobbering-vulnerable": (url, _headers, body) => {
    const idPattern = /\bid\s*=\s*["']([a-z][a-zA-Z0-9_]*)["']/gi;
    const clobbers = new Set<string>();
    let m: RegExpExecArray | null;
    while ((m = idPattern.exec(body))) {
      if (
        // "form" and "cookie" clobber globals that matter. Removed "submit"
        // (universal button id) and "action" (common link id) — they fire
        // on nearly every page that has a form, yielding pure noise.
        // "config" removed too: it's an extremely common docs-page section
        // anchor id (e.g. our own /docs/architecture's "#config" heading),
        // and unlike "form"/"cookie" there's no real DOM global lookup
        // pattern where an app blindly trusts a bare `config` identifier —
        // same noise-vs-signal tradeoff as submit/action.
        ["form", "cookie"].includes(m[1].toLowerCase())
      ) {
        clobbers.add(m[1]);
      }
    }
    if (clobbers.size > 0)
      return `HTML id/name may clobber DOM globals: ${[...clobbers].join(", ")}.`;
    return null;
  },

  "srcdoc-iframe": (url, _headers, body) => {
    const iframes = framesOf(body).filter((attrs) => attrs.srcdoc);
    if (iframes.length > 0)
      return `Found ${pluralize(iframes.length, "iframe")} using srcdoc attribute.`;
    return null;
  },

  "sandbox-allow-scripts": (url, _headers, body) => {
    const bad = framesOf(body).filter((attrs) =>
      attrs.sandbox?.toLowerCase().split(/\s+/).includes("allow-scripts"),
    );
    if (bad.length > 0)
      return `Found ${pluralize(bad.length, "sandboxed iframe")} with allow-scripts.`;
    return null;
  },

  "svg-script-injection": (url, _headers, body) => {
    // A <script> INSIDE an svg element, not one that merely follows an SVG
    // icon, like Next.js's own streaming scripts further down the body. The
    // elements come from the one-pass tag walk; the tempered
    // (?:(?!<\/svg>)[\s\S])*? this replaced rescanned to the end of the
    // document from every unclosed <svg>.
    const runs = (svg: string) =>
      openTags(svg, "script").some(
        (tag) =>
          !/\stype\s*=\s*["'](?:application\/(?:ld\+)?json|text\/template)["']/i.test(
            tag,
          ),
      );
    if (tagElementContents(body, ["svg"]).some(runs))
      return "SVG with embedded <script> element detected.";
    return null;
  },

  "data-uri-script": (_url, _headers, body) => {
    // The address holds the whole script, so it is longer than most tags.
    const matches = openTags(body, "script", 200_000).filter((tag) =>
      /\ssrc\s*=\s*["']?\s*data:[^\s"'>]/i.test(tag),
    );
    if (matches.length > 0)
      return `Found ${pluralize(matches.length, "<script> tag")} with data: URI source.`;
    return null;
  },

  "blob-url-script": (url, _headers, body) => {
    const matches = tagsWith(
      body,
      "script",
      /\ssrc\s*=\s*["']?\s*blob:[^\s"'>]/i,
    );
    if (matches.length > 0)
      return `Found ${pluralize(matches.length, "<script> tag")} loaded from blob: URL.`;
    return null;
  },

  "form-autocomplete-off": (url, _headers, body) => {
    const off = liveTags(body, "form").filter(
      (attrs) => attrs.autocomplete?.trim().toLowerCase() === "off",
    );
    if (off.length > 0)
      return `Found ${pluralize(off.length, "form")} with autocomplete="off".`;
    return null;
  },

  "input-maxlength-short": (url, _headers, body) => {
    const fields = openTags(body, "input")
      .map(startTagAttributes)
      .filter((attrs) => attrs.type?.toLowerCase() === "password");
    const short = fields.filter((attrs) => {
      const about = `${attrs.name} ${attrs.id} ${attrs.autocomplete}`;
      return (
        parseInt(attrs.maxlength, 10) < 12 &&
        // A PIN or a one-time code is hidden while it is typed, and is short.
        !CODE_FIELD.test(about.replace(/([a-z])([A-Z])/g, "$1 $2")) &&
        attrs.inputmode?.toLowerCase() !== "numeric"
      );
    });
    if (short.length > 0)
      return `Found ${pluralize(short.length, "password field")} with maxlength < 12.`;
    return null;
  },

  "hidden-password-field": (url, _headers, body) => {
    const fields = tagsWith(body, "input", /type\s*=\s*["']password["']/i);
    // The boolean hidden attribute, a class that is exactly a hiding
    // utility, or an inline style. `\bhidden\b` anywhere in the tag matched
    // Tailwind's outline-hidden and overflow-hidden and Bootstrap's
    // hidden-xs, which hide an outline, an overflow or a breakpoint, not the
    // field, so every styled sign-in form was reported.
    const hidden = fields.filter((f) => {
      const classes =
        /\sclass\s*=\s*["']([^"']*)["']/i.exec(f)?.[1].split(/\s+/) ?? [];
      return (
        /\shidden(?:\s|=|\/?>)/i.test(f) ||
        classes.some((c) => /^(?:hidden|d-none|invisible)$/.test(c)) ||
        /display\s*:\s*none/i.test(f) ||
        /visibility\s*:\s*hidden/i.test(f)
      );
    });
    if (hidden.length > 0)
      return `Found ${pluralize(hidden.length, "hidden password field")}.`;
    return null;
  },

  "password-visible-default": (_url, _headers, body) => {
    const shown = openTags(body, "input").filter((tag) => {
      const attrs = startTagAttributes(tag);
      // A field with no type is a text field, unless a framework sets it.
      const type = attrs.type?.trim().toLowerCase();
      if (type ? type !== "text" : /[:[]type\]?\s*=/i.test(tag)) return false;
      if (/one-time-code/i.test(attrs.autocomplete ?? "")) return false;
      // The page's own word for it. "new-password" is not taken: it is the
      // usual trick to keep a browser from filling in an address.
      if (/\bcurrent-password\b/i.test(attrs.autocomplete ?? "")) return true;
      return [attrs.name, attrs.id].some(
        (name) =>
          name &&
          ((/password|passwd|pwd/i.test(name) && !ABOUT_PASSWORD.test(name)) ||
            PASSWORD_ELSEWHERE.test(name)),
      );
    });
    if (shown.length > 0)
      return `Found ${pluralize(shown.length, "password-named field")} that ${plural(shown.length, "shows", "show")} what is typed.`;
    return null;
  },

  "readonly-sensitive-field": (url, _headers, body) => {
    const fields = body.match(/<input[^>]{0,2000}>/gi) || [];
    // The field name has to BE a sensitive identifier, as a whole word
    // between separators, and the field has to carry a value: the finding is
    // that the data was rendered into the page. The substring test it
    // replaced matched "syntax", "taxonomy", "scorecard" and a readonly
    // "tax_rate" on every checkout.
    const SENSITIVE_NAME =
      /(?:name|id)\s*=\s*["'](?:[^"']*[_\-.[])?(?:ssn|cvv|cvc|card[_-]?number|cc[_-]?(?:num|number)|credit[_-]?card|tax[_-]?id|tin)(?:[_\-.\]][^"']*)?["']/i;
    const bad = fields.filter(
      (f) =>
        /\breadonly\b/i.test(f) &&
        SENSITIVE_NAME.test(f) &&
        /\bvalue\s*=\s*["'][^"']*\w[^"']*["']/i.test(f),
    );
    if (bad.length > 0)
      return `Found ${pluralize(bad.length, "sensitive field")} rendered as readonly.`;
    return null;
  },

  "file-upload-no-restrictions": (url, _headers, body) => {
    const unrestricted = liveTags(body, "input").filter(
      (attrs) =>
        attrs.type?.toLowerCase() === "file" &&
        !attrs.accept?.trim() &&
        // A field for a folder takes no list of types.
        !("webkitdirectory" in attrs),
    );
    if (unrestricted.length > 0)
      return `Found ${pluralize(unrestricted.length, "file upload")} without accept attribute.`;
    return null;
  },

  "source-code-comment": (url, _headers, body) => {
    // Match ONE complete comment at a time -- [^-]|-(?!->) so the capture
    // stops at the first real "-->" instead of running to the LAST one on
    // the page -- then test that single comment's own content for the
    // keyword. A char-count bound alone (an earlier version of this fix)
    // wasn't tight enough: React/Next.js SSR emits large numbers of tiny,
    // genuinely empty "<!-- -->" text-node markers between interpolated
    // JSX values, and real page content routinely sits within a few dozen
    // chars of one of those on any docs page (a "console.log" code
    // example, a "debuggerUrl" API field name) -- close enough to still
    // false-positive under a 300-char bound. Matching comment-by-comment
    // has no such distance assumption to get wrong.
    //
    // The keywords are word-bounded. Without \b, "HACK" matched inside
    // "Hacker News" and "life-hack", "TODO" inside "todos" (every to-do
    // sample app), and "XXX" inside any run of x's used as a rule or a
    // redaction. Those were the noise, not the annotations themselves.
    // console.log has to be an actual call, not the phrase "console log".
    const comments = htmlComments(body);
    if (
      comments.some((c) =>
        /(?<!\w-)\b(?:TODO|FIXME|XXX|HACK)\b|\bconsole\.log\s*\(|\bdebugger\b/i.test(
          c,
        ),
      )
    ) {
      return "HTML comment contains developer notes (TODO/FIXME/debugger).";
    }
    return null;
  },

  "form-formnovalidate-bypass": (url, _headers, body) => {
    const buttons = ["button", "input"].flatMap((name) =>
      liveTagsAt(body, name).filter(({ index, tag }) => {
        if (!/formnovalidate/i.test(tag)) return false;
        const attrs = startTagAttributes(tag);
        const type = attrs.type?.toLowerCase() ?? "submit";
        if (!("formnovalidate" in attrs) || !/^(?:submit|image)$/.test(type))
          return false;
        const from = index + tag.length;
        const label =
          name === "button"
            ? body.slice(from, from + 300).split(/<\/button/i)[0]
            : "";
        const about = `${attrs.name} ${attrs.id} ${attrs.value} ${attrs.formaction} ${label}`;
        // The checks are in the way of a draft, a step back and a cancel.
        return !SKIPS_ON_PURPOSE.test(
          about.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " "),
        );
      }),
    );
    if (buttons.length > 0)
      return `Found ${pluralize(buttons.length, "submit control")} with formnovalidate attribute.`;
    return null;
  },

  "form-action-javascript-scheme": (_url, _headers, body) => {
    const forms = openTags(body, "form").filter((tag) => {
      const { action = "" } = startTagAttributes(tag);
      return /^\s*javascript:/i.test(action) && !NO_ACTION.test(action);
    });
    if (forms.length > 0)
      return `Found ${pluralize(forms.length, "form")} using javascript: action scheme.`;
    return null;
  },

  "form-action-mailto-scheme": (url, _headers, body) => {
    const forms = liveTags(body, "form").filter((attrs) =>
      /^\s{0,20}mailto:./i.test(attrs.action ?? ""),
    );
    if (forms.length > 0)
      return `Found ${pluralize(forms.length, "form")} using mailto: action scheme.`;
    return null;
  },

  "form-action-tel-scheme": (url, _headers, body) => {
    const forms = liveTags(body, "form").filter((attrs) =>
      /^\s{0,20}tel:./i.test(attrs.action ?? ""),
    );
    if (forms.length > 0)
      return `Found ${pluralize(forms.length, "form")} using tel: action scheme.`;
    return null;
  },

  "iframe-srcdoc-no-sandbox": (url, _headers, body) => {
    const noSandbox = framesOf(body).filter(
      (attrs) => attrs.srcdoc && !("sandbox" in attrs),
    );
    if (noSandbox.length > 0)
      return `Found ${pluralize(noSandbox.length, "srcdoc iframe")} without sandbox attribute.`;
    return null;
  },

  "iframe-allow-scripts-allow-same-origin": (url, _headers, body) => {
    // allow-scripts with allow-same-origin lets the framed document remove its
    // own sandbox, but only a document that can reach the embedder's DOM can
    // do that, which means one with the embedder's origin: a same-origin or
    // relative src, a srcdoc, a blob: URL the page made, or nothing loaded
    // yet (about:blank inherits the origin). A cross-origin src is cut off by
    // the same-origin policy whatever the flags say, which is why Discord's
    // own widget snippet (allow-scripts and allow-same-origin on
    // discord.com/widget) is not a finding. data: gets an opaque origin, so it
    // is cross-origin for this purpose too.
    //
    // The tokenizer reads the tags, not tagsWith: a srcdoc value may hold an
    // unescaped ">" and that ends the tag early for a regex, dropping a
    // sandbox attribute written after it.
    let pageOrigin: string | null = null;
    try {
      pageOrigin = new URL(url).origin;
    } catch {
      pageOrigin = null;
    }
    let bad = 0;
    if (!/<iframe/i.test(body)) return null;
    for (const token of tokenize(body)) {
      if (token.kind !== "start" || token.tag !== "iframe") continue;
      const flags = (token.attrs.sandbox ?? "").toLowerCase().split(/\s+/);
      if (
        !flags.includes("allow-scripts") ||
        !flags.includes("allow-same-origin")
      ) {
        continue;
      }
      if ("srcdoc" in token.attrs) {
        bad++;
        continue;
      }
      const src = (token.attrs.src ?? "").trim();
      if (src === "" || /^about:blank\b/i.test(src)) {
        bad++;
        continue;
      }
      let target: URL;
      try {
        target = new URL(src, url);
      } catch {
        bad++;
        continue;
      }
      // A data: document gets an opaque origin even with allow-same-origin,
      // so it cannot reach this page; blob:, javascript: and vbscript: run in
      // the origin that made them.
      if (target.protocol === "data:") continue;
      if (
        target.protocol === "blob:" ||
        target.protocol === "javascript:" ||
        target.protocol === "vbscript:" ||
        target.origin === pageOrigin
      ) {
        bad++;
      }
    }
    if (bad > 0)
      return `Found ${pluralize(bad, "sandboxed iframe")} allowing both scripts and same-origin on a document that shares this page's origin.`;
    return null;
  },

  "svg-onload-handler": (_url, _headers, body) => {
    // Within one svg element, as svg-script-injection reads them, so an
    // unrelated <img onload> later on the page does not count. The svg's own
    // opening tag is part of the element, so <svg onload="..."> counts too.
    // Markup in a comment runs nothing, and data-onload is only data.
    const page = body.split("<!--").map((part, i) => {
      const end = i === 0 ? -3 : part.indexOf("-->");
      return end === -1 ? "" : part.slice(end + 3);
    });
    const matches = tagElements(page.join(""), "svg").filter((el) =>
      anyOpenTags(el).some((tag) =>
        /[\s/"']onload\s*=\s*(?:"[^"]*[^"\s]|'[^']*[^'\s]|[^\s"'>])/i.test(tag),
      ),
    );
    if (matches.length > 0)
      return `Found ${pluralize(matches.length, "SVG")} with inline onload handler.`;
    return null;
  },

  "svg-external-entity-reference": (url, _headers, body) => {
    // A served .svg declares its entities before the element.
    if (
      /^\s*(?:<\?xml[^>]{0,300}>\s*)?<!DOCTYPE\s+svg\b/i.test(body) &&
      externalEntityDeclarationAt(body) !== -1
    )
      return "Found 1 SVG referencing external entities (XXE).";
    // Within one svg element, as svg-script-injection reads them. A label that
    // says System "A" is a drawing's text, so the declaration is asked for.
    const matches = tagElementContents(body, ["svg"]).filter((c) =>
      /<!ENTITY[^>]{0,500}\sSYSTEM\s+["'][^"']+["']|&xxe;/i.test(c),
    );
    if (matches.length > 0)
      return `Found ${pluralize(matches.length, "SVG")} referencing external entities (XXE).`;
    return null;
  },

  "hardcoded-ip-addresses": (url, _headers, body) => {
    const ipRe = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
    // SVG path/polygon coordinate data (e.g. an inline icon's
    // d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803...")
    // is dense decimal geometry that can coincidentally read as a
    // dotted-quad -- strip it before scanning so icon libraries don't
    // self-trigger this check.
    const withoutSvgCoords = stripArticleProse(body).replace(
      /\s(?:d|points)\s*=\s*(["'])[\s\S]*?\1/gi,
      "",
    );
    const text = stripExampleContent(withoutSvgCoords);
    const publicIps = [...text.matchAll(ipRe)]
      .filter((m) => {
        const ip = m[0];
        const at = m.index ?? 0;
        // A four-part version number has the same shape as a dotted quad,
        // and the web is full of them: "1.0.0.0", plugin builds,
        // four-segment release tags. What separates them is not the number,
        // it is what sits next to the number.
        const before = text.slice(Math.max(0, at - 24), at);
        const after = text.slice(at + ip.length, at + ip.length + 2);
        // Part of a longer dotted run, so not an address at either end of it.
        if (/[\d.]$/.test(before) || /^\.\d/.test(after)) return false;
        // __version__ = "3.5.0.1", version="1.0.0.0"
        // and C#'s AssemblyVersion("1.2.0.4")
        if (/version_{0,2}\s{0,3}[:=(]\s{0,3}["']$/i.test(before)) return false;
        // 4.0.0.0 names a whole network, which no server has as its address.
        if (ip.endsWith(".0.0.0")) return false;
        // requests<2.32.0.0
        if (/\w(?:[~<>!=]=|<)\s?$/.test(before)) return false;
        // A comment that opens with a section of a specification:
        // "19.4.3.5 Symbol.prototype".
        if (
          /(?:\/\/|\*)\s*$/.test(before) &&
          /^\s+[A-Z][a-z]/.test(text.slice(at + ip.length, at + ip.length + 4))
        )
          return false;
        // An icon's outline kept in a script: "12 1.6.8.8 0 1 1-.02a.5".
        const outline =
          (/[\d\s.,acehlmqstvz-]{0,24}$/i.exec(before)?.[0] ?? "") +
          ip +
          (/^[\d\s.,acehlmqstvz-]{0,24}/i.exec(
            text.slice(at + ip.length, at + ip.length + 24),
          )?.[0] ?? "");
        if (
          /-\.\d|(?<![a-z])[achlmqstvz]-?\.?\d|\dz|[\s,]0[\s,][01][\s,][01][\s,]/i.test(
            outline,
          )
        )
          return false;
        // Introduced as a version: v1.2.3.4, version: 1.2.3.4, pkg@1.2.3.4,
        // jquery/1.2.3.4, ?ver=1.2.3.4.
        if (
          /(?:\bv|\bver|\bversion|\brelease|\bbuild|\bsince|\bchapter|\breference|\bsect(?:\.|ion-?)?|§|#|@|[a-z]\/|=)\s*$/i.test(
            before,
          )
        )
          return false;
        const parts = ip.split(".").map(Number);
        // Reject anything with an out-of-range octet outright -- not a
        // valid IPv4 address, so not an IP disclosure regardless of what
        // coincidentally produced the dotted-quad shape.
        if (parts.some((p) => p > 255)) return false;
        if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return false;
        if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return false;
        if (parts[0] === 192 && parts[1] === 168) return false;
        if (parts[0] === 169 && parts[1] === 254) return false;
        // RFC 5737 TEST-NET ranges: reserved specifically for documentation
        // and examples, never routable -- our own scan URL input's
        // placeholder text uses 203.0.113.10 for exactly this reason.
        if (parts[0] === 192 && parts[1] === 0 && parts[2] === 2) return false;
        if (parts[0] === 198 && parts[1] === 51 && parts[2] === 100)
          return false;
        if (parts[0] === 203 && parts[1] === 0 && parts[2] === 113)
          return false;
        // Carrier-grade NAT (RFC 6598): shared provider space, no more a
        // disclosure than 10.0.0.0/8 is.
        if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return false;
        // Multicast, reserved, and broadcast. Nothing in here is a host
        // anyone could connect to, so it cannot be an address that leaked.
        if (parts[0] >= 224) return false;
        // Public anycast DNS resolvers. Naming 1.1.1.1 or Quad9's 9.9.9.9
        // says which resolver a page recommends, not where a site runs.
        if (PUBLIC_RESOLVERS.has(ip)) return false;
        return true;
      })
      .map((m) => m[0]);
    if (publicIps.length > 0)
      return `Found ${pluralize(publicIps.length, "hardcoded public IP address", "hardcoded public IP addresses")}.`;
    return null;
  },

  "swagger-docs-exposed": (url, _headers, body) => {
    // URL check is reliable — the page IS the docs endpoint.
    // A whole path segment. The optional group left "/swagger" alone matching,
    // so /swagger-docs-exposed, /swaggerhub-guide and every page that merely
    // starts with those letters was reported as being the docs endpoint.
    const urlPatterns = [
      /\/swagger(?:[/-]ui(?:\.html)?|\.json|\.yaml)?(?:[/?#]|$)/i,
      /\/openapi(?:\.json|\.yaml)?(?:[/?#]|$)/i,
    ];
    for (const p of urlPatterns) {
      if (p.test(url))
        return "API documentation endpoint reference detected (Swagger/OpenAPI).";
    }
    // Body: only flag when the docs link appears inside an href/src attribute,
    // not when it's just mentioned in prose (would fire on developer blogs etc.).
    // This site's own documentation: a relative link or one to the same host.
    // A reference to a vendor's docs (developer.hashicorp.com/consul/api-docs)
    // says nothing about what this site serves.
    const attrVals = [
      ...body.matchAll(/(?:href|src|action)=["']([^"']+)["']/gi),
    ]
      .map((m) => m[1])
      .filter((v) => pointsAtScannedHost(v, url));
    const bodyPatterns = [
      /\/swagger(?:\.json|\.yaml|[/-]ui)/i,
      /\/openapi(?:\.json|\.yaml)/i,
      /\/api-docs(?:\/|$)/i,
    ];
    for (const p of bodyPatterns) {
      if (attrVals.some((v) => p.test(v)))
        return "API documentation endpoint linked from page (Swagger/OpenAPI).";
    }
    return null;
  },

  // aws-metadata-reference, s3-bucket-exposed, firebase-config-exposed:
  // implementations live in secrets-extended.ts. JSON defs remain in content.json.

  "graphql-introspection": (url, _headers, body) => {
    // A bare __schema{/introspectionQuery/getIntrospectionQuery text match
    // fired on any page mentioning those strings -- every GraphQL client
    // library (Apollo, Relay, graphql-request) bundles this text for its
    // own fragment-matching/codegen machinery regardless of whether the
    // page has anything to do with a live GraphQL endpoint, and a blog post
    // or docs page merely discussing GraphQL introspection matched too.
    // Same fix already applied to api.ts's api-graphql-introspection-
    // enabled: require the reference to actually sit in a /graphql-looking
    // context, either the URL path or a nearby GraphQL response envelope,
    // not a bare substring anywhere on the page.
    // A /graphql path segment, the same rule api.ts applies: a bare
    // /\/graphql/ also matched /graphql-introspection and /graphql-guide.
    const looksLikeGraphQL =
      /\/graphql(?:[/?#]|$)/i.test(url) || hasGraphQLResponseEnvelope(body);
    if (!looksLikeGraphQL) return null;
    if (
      /__schema\s*\{|query\s*IntrospectionQuery|getIntrospectionQuery/i.test(
        body,
      )
    ) {
      return "GraphQL introspection query reference detected in source.";
    }
    return null;
  },

  "jsonp-endpoint": (url, _headers, body) => {
    // `/login?callback=/account` names a page to go back to, not a function.
    const jsonp = /[?&](?:callback|jsonp)\s*=(?!https?(?::|%3a)|\/|%2f)/i;
    if (jsonp.test(url)) return "JSONP callback parameter present in URL.";
    if (jsonp.test(body))
      return "JSONP callback parameter reference detected in body.";
    return null;
  },

  // ── Subdomain takeover / third-party fingerprints ────────────────────────

  "subdomain-takeover-fingerprint": (_url, _headers, body) => {
    const fingerprints: { name: string; pattern: RegExp }[] = [
      {
        name: "GitHub Pages",
        pattern: /There isn't a GitHub Pages site here/i,
      },
      {
        name: "Heroku",
        pattern:
          /<title>\s{0,20}(?:Heroku \| )?No such app\s{0,20}<\/title>|\/error-pages\/no-such-app\.html/i,
      },
      { name: "Fastly", pattern: /Fastly error: unknown domain/i },
      {
        name: "Pantheon",
        pattern:
          /The gods are wise, but do not know of the site which you seek/i,
      },
      {
        name: "Shopify",
        pattern: /Sorry, this shop is currently unavailable/i,
      },
      {
        name: "Squarespace",
        pattern: /Squarespace\b[^<]{0,40}No Such Account/i,
      },
      { name: "Netlify", pattern: /Not Found - Request ID:/i },
    ];
    // An unclaimed-domain response is the provider's whole page, a sentence or
    // two. The same sentence inside a long page is somebody writing about
    // takeovers; this product's own changelog quoted one.
    if (showsMoreTextThan(2000, body)) return null;
    for (const { name, pattern } of fingerprints) {
      if (pattern.test(body)) {
        return `Dangling DNS / subdomain takeover fingerprint detected (${name}): the CNAME target appears unclaimed and could be registered by an attacker.`;
      }
    }
    return null;
  },

  "session-replay-unmasked-sensitive-field": (_url, _headers, body) => {
    const hasReplayScript =
      /static\.hotjar\.com|fullstory\.com\/s\/fs\.js|cdn\.lr-(?:in|ingest|in-prod)\.(?:com|io)|cdn\.logrocket\.(?:com|io)|clarity\.ms\/tag/i.test(
        body,
      );
    if (!hasReplayScript) return null;
    const unmasked = openTagsAt(body, ["input"]).filter(({ index, tag }) => {
      const attrs = startTagAttributes(tag);
      const named = [attrs.name, attrs.id].some((name) =>
        REPLAY_SENSITIVE.test(
          (name ?? "")
            .replace(/([a-z])(?=[A-Z])/g, "$1-")
            .replace(/[^a-z0-9]+/gi, "-")
            .toLowerCase(),
        ),
      );
      return (
        named &&
        !NON_TEXT_INPUT_TYPE.test(attrs.type ?? "") &&
        !new RegExp(REPLAY_MASK, "i").test(tag) &&
        !MASKED_BOX.test(body.slice(Math.max(0, index - 1000), index))
      );
    });
    if (unmasked.length === 0) return null;
    return `Session-replay/analytics script detected alongside ${pluralize(unmasked.length, "sensitive field")} (SSN/credit card) without an exclusion attribute. Recordings may capture this data.`;
  },

  "third-party-tracker-on-login-page": (url, _headers, body) => {
    const isLoginPage =
      /\/login|\/signin|\/sign-in/i.test(url) ||
      /<input[^>]{0,2000}type=["']password["']/i.test(body);
    if (!isLoginPage) return null;
    // Read off each URL's whole hostname: as text, a host that only contains
    // the vendor's name, or the name in another URL's query string, was
    // reported as that vendor's pixel.
    const trackers: { name: string; hosts: HostRule[] }[] = [
      {
        name: "Meta Pixel",
        hosts: [{ host: "connect.facebook.net", path: /^\/.*\/fbevents\.js/i }],
      },
      {
        name: "TikTok Pixel",
        hosts: [{ host: "analytics.tiktok.com", path: /^\/i18n\/pixel/i }],
      },
      {
        name: "Snap Pixel",
        hosts: [{ host: "sc-static.net", path: /^\/scevent\.min\.js/i }],
      },
      {
        name: "LinkedIn Insight Tag",
        hosts: [{ host: "snap.licdn.com", path: /^\/li\.lms-analytics/i }],
      },
    ];
    const refs = urlRefs(body);
    const found = trackers
      .filter((t) => loadsFrom(refs, t.hosts))
      .map((t) => t.name);
    if (found.length === 0) return null;
    return `Ad-tech tracking ${plural(found.length, "pixel")} loaded on a page with a login form: ${found.join(", ")}. Increases third-party attack surface on a credential-entry page.`;
  },

  "wordpress-plugin-version-disclosed": (_url, _headers, body) => {
    const page = stripTagElements(body, ["code", "pre"]);
    // A plugin that states no version is given WordPress's own.
    const core = new Set(
      Array.from(
        page.matchAll(
          /\bcontent=["']WordPress ([\d.]+)|wp-includes\/css\/[^"'\s]{0,200}[?;&]ver=([\d.]+)/gi,
        ),
        (m) => m[1] ?? m[2],
      ),
    );
    // One number alone is the time the file was saved, to refresh caches.
    const matches = [
      ...page.matchAll(
        /["'(=][^"'\s()<>]{0,300}wp-content\/plugins\/([a-z0-9-]+)\/[^"'\s]{0,300}?[?;&]ver=(\d{1,4}(?:\.\d{1,4})+)/gi,
      ),
    ].filter((m) => !core.has(m[2]));
    if (matches.length === 0) return null;
    const unique = [...new Set(matches.map((m) => `${m[1]}@${m[2]}`))];
    return `WordPress plugin ${plural(unique.length, "version")} disclosed via ?ver= query string: ${unique.slice(0, 3).join(", ")}. Cross-reference against the WPScan vulnerability database.`;
  },

  "script-loaded-from-raw-ip": (_url, _headers, body) => {
    const matches = tagsWith(
      body,
      "script",
      /src=["']https?:\/\/(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\/[^"']*["']/i,
    );
    if (matches.length === 0) return null;
    return `${pluralize(matches.length, "<script> tag")} ${plural(matches.length, "loads", "load")} code from a raw IP address instead of a domain name: unusual and often indicates compromise or malvertising.`;
  },

  "clipboard-hijack-pattern": (_url, _headers, body) => {
    // Lazy {0,200}? so each match stops at the NEAREST setData call. Greedy
    // let one match span from the first copy listener past a second listener
    // to a setData 200 chars away, hiding that second listener from the
    // iteration below entirely.
    const pattern =
      /addEventListener\s*\(\s*["']copy["'][^)]*\)[\s\S]{0,200}?(?:clipboardData\.setData|setData\s*\(\s*["']text)/gi;
    // Common "Read more at <url>" copy-attribution snippets match this same
    // shape but pass the original getSelection() text into setData; a real
    // hijack discards the selection and substitutes a static attacker string.
    // Judged per listener, not once for the whole page: a single attribution
    // snippet used to clear the check for every other copy listener on it.
    for (const m of body.matchAll(pattern)) {
      const idx = m.index ?? 0;
      const setDataArgs = body.slice(idx, idx + m[0].length + 300);
      if (/getSelection|\bselection\b/i.test(setDataArgs)) continue;
      return "Copy event listener rewrites clipboard content: matches a pattern used for clipboard-hijacking attacks (e.g. swapping copied crypto addresses).";
    }
    return null;
  },
};

/**
 * The detectors in this file that look for a client-side code pattern rather
 * than for something printed into the page. They searched the whole response,
 * so a page naming navigator.clipboard, document.cookie or getUserMedia in its
 * own text reported the site as calling it: this product's check catalog was
 * told it reads session cookies, accesses the camera and writes to the
 * clipboard. They read stripProse's view instead, which keeps every tag, its
 * behavioural attributes and authored script, and drops the prose. Everything
 * else here (error pages, disclosure, secrets, markup structure) needs the
 * page as served and keeps it.
 */
const READS_CODE = new Set([
  "oauth-state-missing",
  "data-uri-script",
  "spring-boot-actuator",
  "xxe-server-xml",
  "jsonp-endpoint",
  "service-worker-scope",
  "dangerous-inline-js",
  "inline-event-handlers",
  "dangerous-html-attrs",
  "unencrypted-connections",
  "websocket-unencrypted",
  "cross-site-websocket",
  "postmessage-star-origin",
  "dom-xss-sinks",
  "window-opener-abuse",
  "document-domain-usage",
  "storage-api-usage",
  "document-cookie-access",
  "geolocation-usage",
  "clipboard-access",
  "webcam-microphone-access",
  "reflected-input",
  "sw-insecure",
  "weak-crypto",
  "ssrf-vectors",
  "document-write-usage",
  "clipboard-hijack-pattern",
]);

const withoutProse = withProseStripped(rawDetectors);

/** A field named password in German, French, Spanish, Portuguese, Dutch or Polish. */
const PASSWORD_ELSEWHERE =
  /(?:^|[_\-.[])(?:passwort|kennwort|mot[_-]?de[_-]?passe|mdp|contrase(?:n|ñ|ny)a|senha|wachtwoord|haslo)\]?$/i;

export const detectors: Record<string, DetectFn> = Object.fromEntries(
  Object.entries(rawDetectors).map(([id, fn]) => [
    id,
    READS_CODE.has(id) ? withoutProse[id] : fn,
  ]),
);

// ── Source map sourcesContent confirmation (async follow-up fetch) ────────
//
// sourcemap-reference above only inspects the already-fetched page body for
// a //# sourceMappingURL comment -- it can't say whether the referenced
// .map file is actually served, because every entry in the `detectors` map
// above is called synchronously in a plain loop with no await (see
// registry.ts's buildCheck/runSyncChecks: `const evidence = detect(url,
// headers, body);`), and the return value is used directly as the finding's
// evidence string. A detector that needs a live follow-up HTTP request
// cannot live in that Record.
//
// tls.json/dns.json/email.json already establish the precedent for this
// exact split: their CheckDef entries exist in the category's JSON file
// with an empty `detectors: {}` for the whole category in registry.ts's
// BUNDLES, and the real detection runs from a dedicated async module
// (async-checks.ts's exported `check*` functions) that the scan
// orchestrator awaits directly instead of going through the synchronous
// detector map. This function follows that same shape -- it is
// deliberately NOT added to the `detectors` export above -- so wiring it
// into a scan means the orchestrator awaits it alongside the other async
// checks, the same way it already awaits async-checks.ts's checks, rather
// than changing this file's synchronous contract.
//
// The follow-up fetch itself mirrors async-checks.ts's checkMTASTSPolicyFile
// (fetch a URL derived from something already observed, via safeFetch,
// which SSRF-validates and redirect-revalidates every hop): fetch, check
// res.ok, bound what gets parsed, and fail closed (return null) on any
// error -- an unreachable/blocked/slow .map file falls back to the
// existing lower-severity sourcemap-reference finding instead of reporting
// nothing, per this check's requirements.
const MAX_SOURCE_MAP_BYTES = 10 * 1024 * 1024;

export async function checkSourceMapSourcesExposed(
  pageUrl: string,
  _headers: Headers,
  body: string,
): Promise<string | null> {
  let ref: RegExpMatchArray | null;
  try {
    ref = guardedCheck(
      () =>
        body.match(
          /\/\/[#@]\s*sourceMappingURL\s*=\s*([^\s'")]+\.map(?:[?#][^\s'")]*)?)/i,
        ),
      body.length,
    );
  } catch {
    return null; // sourcemap-reference reads the same text and reports the gap
  }
  if (!ref) return null;
  const raw = ref[1];
  if (/^data:/i.test(raw)) return null; // inline map -- nothing to fetch

  let mapUrl: string;
  try {
    mapUrl = new URL(raw, pageUrl).href;
  } catch {
    return null;
  }
  if (!/^https?:\/\//i.test(mapUrl)) return null;

  try {
    const res = await safeFetch(mapUrl, {
      method: "GET",
      headers: { "User-Agent": SCANNER_UA },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const contentLength = Number(res.headers.get("content-length") || 0);
    if (contentLength > MAX_SOURCE_MAP_BYTES) return null;
    // The content-length check above only helps when the target sends one. A
    // chunked reply has none, so `Number(null || 0) === 0` sailed past it and
    // the old `await res.text()` buffered the whole body into the heap before
    // the length comparison below could ever run, on a URL the scanned page
    // itself chose. safeReadBody stops at the cap and, just as importantly,
    // stops after its own read timeout: a .map endpoint that answers with
    // headers and then trickles the body used to hold the entire scan open
    // until the 300s watchdog. ref: AUDIT-012#perf-02
    const text = await safeReadBody(res, MAX_SOURCE_MAP_BYTES, 6000);
    if (text.length > MAX_SOURCE_MAP_BYTES) return null;

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return null; // not actually a source map -- unconfirmed, don't guess
    }
    const sourcesContent = (parsed as { sourcesContent?: unknown })
      ?.sourcesContent;
    if (!Array.isArray(sourcesContent)) return null;
    const nonEmptyCount = sourcesContent.filter(
      (s) => typeof s === "string" && s.length > 0,
    ).length;
    if (nonEmptyCount === 0) return null;

    return `Source map fetched from ${mapUrl} contains a non-empty sourcesContent array (${pluralize(nonEmptyCount, "embedded original source file")}). The un-minified original source is directly downloadable, not just inferred from a reference comment.`;
  } catch {
    return null; // unreachable, blocked, or timed out -- fall back to sourcemap-reference
  }
}
