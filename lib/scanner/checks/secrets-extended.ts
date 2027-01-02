/**
 * Extended secrets detectors.
 *
 * Focused on credential / token / PII exposure — split out of the
 * generic "code" category so that consumers can scope scans to either
 * "is my code risky?" (code) or "is my data leaking?" (secrets-extended).
 */

import {
  readsLikeDocs,
  indexOfText,
  findAwsAccessKeyIds,
  findAwsSecretKey,
  isFillerValue,
  redactSecret,
  shannonEntropy,
  stripExampleContent,
  stripProse,
  extractScriptContents,
  type EvidenceFn as DetectFn,
} from "../_helpers";
import { isPage } from "./_sinks";
import { htmlComments } from "./_tag-scan";

/**
 * Neutralize placeholder-credential idioms before the per-provider
 * detectors below run their format regexes.
 *
 * code.ts's "hardcoded-secrets" detector filters its OWN matches against
 * this same term list, but the ~50 per-provider `secret-*` detectors in this
 * file never did: none of them called stripExampleContent, and none
 * filtered matched values at all. A `.env.example` file served raw (no HTML
 * to strip), or a README documenting a fake-but-correctly-shaped credential
 * ("STRIPE_SECRET_KEY=sk_live_YOUR_KEY_HERE", "AIzaSyXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX"),
 * would satisfy a provider's format regex and get reported as a confirmed
 * secret, several of them at "critical" severity.
 *
 * Masking works on the whole body rather than on each detector's individual
 * match: every placeholder marker below can appear adjacent to (and is
 * usually embedded inside) the credential-shaped token itself, so erasing
 * the entire contiguous identifier/token run that contains one of these
 * markers removes the value before any provider-specific regex can match
 * it, without needing to touch each detector's own extraction logic.
 *
 * perf/security: this used to be a single regex whose greedy
 * `[A-Za-z0-9_-]*` prefix wrapped the marker alternation. On a body with
 * long runs of word characters and no marker, the engine retried the run
 * from every offset, which is quadratic: measured 746ms at 20k characters,
 * 3.3s at 40k, 16.2s at 80k, 35.8s at 120k, against a body cap in the
 * megabytes. The wrapper below applies this per detector, so that cost was
 * multiplied by 74. A single unauthenticated /api/v3/demo-scan against a
 * host serving plain word characters pinned the event loop for minutes,
 * and because every timeout in the scan path is a setTimeout, nothing
 * could interrupt it.
 *
 * The scan is now linear: find each marker directly (no surrounding
 * quantifier, so no backtracking), then walk outward to the identifier
 * boundaries by hand. Same output, no catastrophic case.
 */
const PLACEHOLDER_MARKERS = /example|your_|xxxx|0000|placeholder|test_|dummy/gi;

function isIdentifierChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 || // _
    code === 45 // -
  );
}

function maskPlaceholderSecretsUncached(body: string): string {
  if (!body) return body;

  PLACEHOLDER_MARKERS.lastIndex = 0;
  let out = "";
  let copiedUpTo = 0;
  let match: RegExpExecArray | null;

  while ((match = PLACEHOLDER_MARKERS.exec(body)) !== null) {
    let start = match.index;
    let end = start + match[0].length;

    // Expand to the whole identifier run containing the marker.
    while (start > 0 && isIdentifierChar(body.charCodeAt(start - 1))) start--;
    while (end < body.length && isIdentifierChar(body.charCodeAt(end))) end++;

    // Overlapping runs (two markers in one identifier) collapse naturally:
    // the second match starts before copiedUpTo and contributes nothing.
    if (start >= copiedUpTo) {
      out += body.slice(copiedUpTo, start) + " ";
      copiedUpTo = end;
    } else if (end > copiedUpTo) {
      copiedUpTo = end;
    }

    // exec advances by the marker, not the expanded run: jump past the run
    // so a long identifier is not rescanned marker by marker.
    if (end > PLACEHOLDER_MARKERS.lastIndex) {
      PLACEHOLDER_MARKERS.lastIndex = end;
    }
  }

  return copiedUpTo === 0 ? body : out + body.slice(copiedUpTo);
}

/**
 * The wrapper below hands every one of the ~74 detectors the same body, so
 * without this the identical transform ran ~74 times per scan. One entry is
 * enough: the detectors run in sequence over one body, and holding a single
 * pair avoids growing memory across scans.
 */
let maskCacheInput: string | null = null;
let maskCacheOutput = "";

function maskPlaceholderSecrets(body: string): string {
  if (!body) return body;
  if (body === maskCacheInput) return maskCacheOutput;
  // The key goes last: a check can be stopped at any point, and the old text
  // must never answer for the new page.
  const masked = maskPlaceholderSecretsUncached(body);
  maskCacheInput = null;
  maskCacheOutput = masked;
  maskCacheInput = body;
  return masked;
}

/**
 * Standard Luhn checksum. A random 16-digit run that merely starts with a
 * valid card-network prefix (4xxx, 51-55xx, 34/37xx, 6011/65xx) passes
 * roughly 1 in 10 times by chance alone -- order numbers, analytics/session
 * IDs, cache-busting hashes, and tracking parameters all produce plenty of
 * these on a real production site. Real card numbers (and the test numbers
 * payment processors publish, since those have to pass the same client-side
 * validation a real card would) are always Luhn-valid, so this alone
 * eliminates most non-card false positives without needing per-site tuning.
 */
function passesLuhnCheck(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48; // '0' === 48
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

// Test card numbers published by major payment processors for use in
// integration docs and sandboxes. These are real, Luhn-valid numbers by
// design (they have to pass the same client-side format validation a real
// card would), so passesLuhnCheck alone does not exclude them -- a payment
// processor's own docs/marketing site (the exact case that exposed this)
// would otherwise flag its own published test cards as a live leak.
const KNOWN_TEST_CARD_NUMBERS = new Set([
  "4111111111111111", // Visa (generic test)
  "4242424242424242", // Stripe
  "4000056655665556", // Stripe (Visa debit)
  "5555555555554444", // Stripe/generic Mastercard
  "5200828282828210", // Stripe (Mastercard debit)
  "378282246310005", // Amex (generic test / Stripe)
  "371449635398431", // Amex (Stripe)
  "6011111111111117", // Discover (generic test / Stripe)
  "6011000990139424", // Discover (Stripe)
  "3056930009020004", // Diners Club (Stripe)
  "36227206271667", // Diners Club (Amex-style, Stripe)
  "3566002020360505", // JCB (Stripe)
  "5500000000000004", // Mastercard (generic test)
  "6200000000000005", // UnionPay (Stripe)
]);

/**
 * Payment vocabulary that has to appear next to a card-shaped number before
 * it counts as a leak.
 *
 * Luhn is a single check digit: roughly one in ten 16-digit strings with a
 * card-network prefix passes it by chance, and card prefixes ("4", "51"-"55",
 * "34"/"37", "6011", "65") cover a large slice of the digit space. Order
 * references, tracking numbers, analytics identifiers, ISBN/EAN-shaped codes
 * and space-separated numeric tables therefore clear both the format regex
 * and Luhn regularly, and this check has never once been confirmed by a user
 * as a real finding while firing at "critical". A genuine card number in a
 * response is essentially always adjacent to payment vocabulary (a form
 * label, a field name, a receipt line), so requiring that context removes
 * the noise class without touching the leak it exists to catch.
 *
 * Deliberately excludes the weak signals "card" on its own (UI "cards" are
 * everywhere), "visa" (travel copy) and "discover" (marketing copy).
 */
const CARD_CONTEXT_RE =
  /credit[\s_-]*card|debit[\s_-]*card|card[\s_-]*(?:number|holder|no\b|num\b|nr\b)|cardnumber|\bccnum|\bcc[\s_-]*(?:number|num\b|no\b)|\bpayment|\bbilling|\bcheckout|\bcvv\b|\bcvc\b|\bexp(?:iry|iration)|\bexp[\s_-]*(?:month|year|date)|\bmastercard\b|\bamex\b|american express|\bpan\b/i;

/**
 * 4.0 bits/char is a commonly used general-purpose entropy cutoff for
 * mixed-alphabet secret detection (e.g. the threshold family used by
 * detect-secrets and truffleHog-style scanners for base64/alphanumeric
 * charsets, as opposed to the lower ~3.0 threshold usually reserved for
 * pure hex). Natural-language and structured text (URLs, slugs, sentence
 * fragments, file paths) built from English words and repeated separators
 * overwhelmingly sits below 4.0 for 20+ character runs; random-looking
 * generated tokens in the 20-40 character range this check targets
 * routinely land at 4.3+. Set as a named constant rather than inlined so
 * the rationale stays attached to the one place it's used.
 */
const GENERIC_SECRET_MIN_ENTROPY = 4.0;

/**
 * Variable/key-name shapes a developer would use to hold a credential:
 * "token", "secret", or one of the "<vendor-word>[-_]?key" compounds.
 * Deliberately narrower than catch-all secret-name heuristics elsewhere in
 * the codebase (no bare "password"/"client") so this stays a low-noise
 * fallback for secret *shapes* nobody has written a vendor-specific
 * pattern for yet, not a second copy of an existing check. Word-bounded so
 * it matches "token"/"api_key"/"apiKey" as whole identifiers, not as a
 * substring of an unrelated longer word.
 */
const GENERIC_SECRET_ASSIGNMENT =
  /\b(token|secret|api[-_]?key|access[-_]?key|private[-_]?key|auth[-_]?key)\b\s*[:=]\s*["']([A-Za-z0-9+/=_.-]{20,200})["']/gi;

/**
 * A key a script sends in a request header of its own ("X-Api-Key"). The
 * header says what the value is for, so a plain hex key counts here too.
 * Algolia's and Typesense's are the search keys made to be shown.
 */
const KEY_HEADER =
  /["'`](x-(?!algolia-|typesense-)(?:[a-z0-9]{1,20}-){0,3}(?:api-?key|(?:access|auth|secret|private)-key))["'`]\]?\s{0,5}[:,=]\s{0,5}["'`]([A-Za-z0-9+/=_.-]{20,200})["'`]/gi;
const KEY_HEADER_MIN_ENTROPY = 3.2;

/**
 * A key in a setup file or an answer in JSON, and on a line of its own in
 * YAML. A page is left out: the keys in there are often made to be shown.
 */
const KEY_SETTING_NAME = String.raw`[\w-]{0,60}(?:api[-_]?key|(?:auth|bot|api)[-_]?token|(?:secret|private|master|encryption)[-_]?key|[-_]secret)`;
const KEY_IN_JSON = new RegExp(
  String.raw`"(${KEY_SETTING_NAME})"\s{0,5}:\s{0,5}"([A-Za-z0-9+/=_.-]{20,200})"`,
  "gi",
);
const KEY_ON_A_LINE = new RegExp(
  String.raw`^[ \t]{0,40}(?:-[ \t]{1,4})?(${KEY_SETTING_NAME})[ \t]{0,5}:[ \t]{1,5}["']?([A-Za-z0-9+/=_.-]{20,200})["']?[ \t]{0,20}\r?$`,
  "gim",
);
/** The same in a program: clientSecret: "...", $jwtSecret = "...". */
const KEY_IN_CODE =
  /(?<![\w-])([\w-]{1,60}(?:secret|(?:private|master|encryption|signing)[-_]?key))["']?\s{0,5}(?:=>|[:=])\s{0,5}["'`]([A-Za-z0-9+/=_.-]{20,200})["'`]/gi;
/** A Keycloak client's own file. Older ones hold a UUID. */
const KEYCLOAK_SECRET =
  /"credentials"\s{0,5}:\s{0,5}\{\s{0,40}"(secret)"\s{0,5}:\s{0,5}"([A-Za-z0-9-]{20,64})"/g;
const SHOWN_OR_MADE_UP =
  /public|publishable|anon|algolia|typesense|meili|site[-_]?key|example|sample|placeholder|change[-_]?me|your[-_]|process\.env|os\.environ|012345|abcdef/i;

/**
 * Value shapes already owned by a dedicated vendor-specific check in this
 * file or in code.ts: every distinctive prefix from code.ts's
 * `hardcoded-secrets` pattern list, plus the prefixes the ~50 `secret-*`
 * detectors below match on. A generic entropy match whose value satisfies one
 * is skipped by `secret-generic-high-entropy-value` so the same leaked
 * value is never reported twice under two different check ids. Also
 * excludes the JWT shape, which `jwt-in-html`/`jwt-in-url` already cover.
 * Deliberately built from distinctive prefixes only (never a bare
 * fixed-length charset run) -- a bare "40 hex chars" or "40 base64 chars"
 * pattern would match nearly any value this detector's own 20-200 char
 * range captures, silently disabling it.
 */
const KNOWN_VENDOR_VALUE_FORMAT = new RegExp(
  [
    String.raw`AKIA[A-Z2-7]{16}`,
    String.raw`sk_live_[0-9a-zA-Z]{24,}`,
    String.raw`rk_live_[0-9a-zA-Z]{24,}`,
    String.raw`whsec_[0-9a-zA-Z]{24,}`,
    String.raw`sq0atp-[0-9A-Za-z_-]{22}`,
    String.raw`sq0csp-[0-9A-Za-z_-]{43}`,
    String.raw`sq0sigp-[A-Za-z0-9_-]{40,}`,
    String.raw`gh[pousr]_[0-9A-Za-z]{36,}`,
    String.raw`github_pat_[A-Za-z0-9_]{82,}`,
    String.raw`glpat-[0-9A-Za-z_-]{20,}`,
    String.raw`gldt-[A-Za-z0-9_-]{20,}`,
    String.raw`gl(?:rt|ptt|soat|agent)-[0-9A-Za-z_-]{20,}`,
    String.raw`sbp_[0-9a-f]{40}`,
    String.raw`nfp_[A-Za-z0-9]{36}`,
    String.raw`HRKU-AA[0-9A-Za-z_-]{58}`,
    String.raw`fo1_[\w-]{43}`,
    String.raw`fm[12][ar]?_[A-Za-z0-9+/]{100,}`,
    String.raw`ABSK[A-Za-z0-9+/]{109,}`,
    String.raw`ops_eyJ[A-Za-z0-9+/]{100,}`,
    String.raw`nvapi-[A-Za-z0-9_-]{64}`,
    String.raw`phx_[A-Za-z0-9_]{43,48}`,
    String.raw`sk-lf-[0-9a-f]{8}-`,
    String.raw`GR1348941[A-Za-z0-9_-]{20,}`,
    String.raw`ATBB[0-9A-Za-z]{32,}`,
    String.raw`xox[bpras]-[0-9]{10,}-[0-9a-zA-Z-]+`,
    String.raw`AC[0-9a-fA-F]{32}`,
    String.raw`SK[a-f0-9]{32}`,
    String.raw`SG\.[0-9A-Za-z_-]{22}\.[0-9A-Za-z_-]{43}`,
    String.raw`key-[0-9a-f]{32}`,
    String.raw`ya29\.[0-9A-Za-z_-]{68,}`,
    String.raw`sk-[A-Za-z0-9]{20,}T3BlbkFJ[A-Za-z0-9]{20,}`,
    String.raw`sk-proj-[A-Za-z0-9_-]{40,}`,
    String.raw`sk-ant-[A-Za-z0-9_-]{40,}`,
    String.raw`sk-or-v1-[0-9a-f]{64}`,
    String.raw`xai-[0-9A-Za-z_]{80}`,
    String.raw`hf_[A-Za-z0-9]{34,}`,
    String.raw`r8_[A-Za-z0-9]{37}`,
    String.raw`NRAK-[A-Z0-9]{27}`,
    String.raw`NRBR-[A-Z0-9]{27}`,
    String.raw`AIzaSy[0-9A-Za-z_-]{33}`,
    String.raw`pk\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+`,
    String.raw`sk\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+`,
    String.raw`EAA[0-9A-Za-z]{100,}`,
    String.raw`npm_[A-Za-z0-9]{36,}`,
    String.raw`pypi-AgEIcHlwaS[A-Za-z0-9_-]{10,}`,
    String.raw`dckr_(?:pat|oat)_[A-Za-z0-9_-]{20,}`,
    String.raw`tskey-[A-Za-z0-9_-]{20,}`,
    String.raw`dop_v1_[a-f0-9]{64}`,
    String.raw`rubygems_[A-Za-z0-9_-]{20,}`,
    String.raw`oy2_?[a-z0-9]{30,}`,
    String.raw`GOCSPX-[A-Za-z0-9_-]{28}`,
    String.raw`pscale_(?:pw|tkn)_[A-Za-z0-9_-]{20,}`,
    String.raw`gsk_[A-Za-z0-9]{20,}`,
    String.raw`pcsk_[A-Za-z0-9_]{40,}`,
    String.raw`hc[a-z]ik_[a-z0-9]{58}`,
    String.raw`phc_[A-Za-z0-9]{40,}`,
    String.raw`pplx-[A-Za-z0-9]{40,}`,
    String.raw`re_[A-Za-z0-9_]{20,}`,
    String.raw`lin_api_[A-Za-z0-9]{40,}`,
    String.raw`ssws_[0-9A-Za-z_-]{20,}`,
    String.raw`eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}(?:\.[A-Za-z0-9_-]{20,})?`,
  ].join("|"),
);

/**
 * The addresses routers ship with. A help page tells its reader to open one
 * ("go to 192.168.1.1"), and every vendor documents them, so one in a page
 * describes no network of the site's own.
 */
const ROUTER_DEFAULT_ADDRESSES = new Set([
  "10.0.0.1",
  "10.0.1.1",
  "10.1.1.1",
  "172.16.0.1",
  "192.168.0.1",
  "192.168.0.254",
  "192.168.1.1",
  "192.168.1.254",
  "192.168.2.1",
  "192.168.10.1",
  "192.168.100.1",
]);

// No digits before or after: "10.91.57.1.78" is a stretch of an SVG path.
const PRIVATE_ADDRESS = [
  /(?<![\w.])10\.\d{1,3}\.\d{1,3}\.\d{1,3}\b(?!\.\d)/g,
  /(?<![\w.])192\.168\.\d{1,3}\.\d{1,3}\b(?!\.\d)/g,
  /(?<![\w.])172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}\b(?!\.\d)/g,
  // Not 169.254.169.254: that is the cloud metadata endpoint, a constant
  // every cloud documents and aws-metadata-reference reports. Not 0.0.0.0,
  // which means "every interface", nor 127.0.0.0/8, which is every machine's
  // own loopback: neither describes a private network. A client script
  // pointed at localhost is cs-hardcoded-localhost-api-url.
  /\b169\.254\.(?!169\.254\b)\d{1,3}\.\d{1,3}\b/g,
];

function hasPrivateAddress(
  text: string,
  counts: (at: number, length: number) => boolean,
): boolean {
  return PRIVATE_ADDRESS.some((re) =>
    [...text.matchAll(re)].some(
      (m) =>
        !ROUTER_DEFAULT_ADDRESSES.has(m[0]) && counts(m.index, m[0].length),
    ),
  );
}

/**
 * Whether an address in page text is in the shape a machine prints one: with
 * a port, inside a URL, or as a whole value (between tags, on its own line,
 * after "Label:" or "key=", or filling an attribute).
 */
function printedAsField(text: string, at: number, length: number): boolean {
  const before = text.slice(Math.max(0, at - 64), at);
  const after = text.slice(at + length, at + length + 64);
  if (/^:\d/.test(after) || /(?:\/\/|@)$/.test(before)) return true;
  const quote = /=(["'])$/.exec(before)?.[1];
  if (quote) return after.startsWith(quote);
  return (
    /(?:^|[>:=\r\n])[ \t]*$/.test(before) &&
    /^[.,;]?[ \t]*(?:[<\r\n]|$)/.test(after)
  );
}

/**
 * Whether the page holds a key in the shape `pattern` captures. A provider's
 * name before a long word is code naming its own functions
 * (`braintreeToken = createTokenizationKey()`) or a sample's "your-key-here".
 */
function holdsKey(body: string, pattern: RegExp): boolean {
  for (const [, value] of body.matchAll(pattern))
    if (!isFillerValue(value!)) return true;
  return false;
}

/**
 * Where a key can begin. The same letters in the middle of a longer run, a
 * signed address for one, are no prefix. An escape such as %20 or \n ends in a
 * letter or a digit and still starts a new word.
 */
const KEY_START = String.raw`(?:(?<![\w-])|(?<=%[0-9A-Fa-f]{2}|\\[nrt]|\\[ux][0-9A-Fa-f]{2,4}))`;

/**
 * A key with a prefix of its own. The prefix comes first in the pattern and
 * what stands before it is looked at after, so a page without the prefix is
 * passed over at the speed of a text search.
 */
function startingWith(prefix: string, value: string): RegExp {
  return new RegExp(`${prefix}(?<=${KEY_START}${prefix})${value}`, "g");
}

/** What stands between a name and its value, in a string within a string too. */
const TO_VALUE = String.raw`[\s"'=:\\]+`;

/** Names a client library or a request gives the key it is made with. */
const KEY_LABEL = String.raw`(?:api[_-]?key|write_?key|token|auth(?:orization)?)["'\s]{0,5}[:=,][\s"'\x60]{0,5}(?:Bearer\s{1,3}|Token\s{1,3}token=)?`;

/** Uses of a vendor read per page, so a page of nothing else stays cheap. */
const MAX_VENDOR_USES = 50;

/**
 * Whether a vendor's client or address has a key of that vendor's shape right
 * behind it: `new Mistral({ apiKey: "..." })`. `value` is the shape, without
 * a capture group.
 */
function holdsKeyNear(body: string, vendor: RegExp, value: string): boolean {
  const key = new RegExp(
    String.raw`(?:^[\s"'({]{0,5}|${KEY_LABEL})(${value})(?![\w-])`,
    "gi",
  );
  let uses = 0;
  for (const m of body.matchAll(vendor)) {
    if (++uses > MAX_VENDOR_USES) break;
    const at = m.index + m[0].length;
    if (holdsKey(body.slice(at, at + 300), key)) return true;
  }
  return false;
}

const rawDetectors: Record<string, DetectFn> = {
  // ── Credit cards / SSN / phone / email ────────────────────────────────────

  "credit-card-pattern": (_url, _headers, body) => {
    const stripped = stripExampleContent(body);
    const re =
      /\b(?:4\d{3}|5[1-5]\d{2}|3[47]\d{2}|6(?:011|5\d{2}))[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
    const matches: string[] = [];
    for (const m of stripped.matchAll(re)) {
      const digitsOnly = m[0].replace(/[\s-]/g, "");
      if (KNOWN_TEST_CARD_NUMBERS.has(digitsOnly)) continue;
      if (!passesLuhnCheck(digitsOnly)) continue;
      const idx = m.index ?? 0;
      const end = idx + m[0].length;
      // Part of a longer run of separated digit groups (a numeric table, an
      // SVG path's coordinate list, a serialized binary blob): the \b anchors
      // are satisfied by the separator, so the format regex happily carves a
      // card-shaped window out of the middle of one.
      if (/\d[\s-]$/.test(stripped.slice(Math.max(0, idx - 8), idx))) continue;
      if (/^[\s-]\d/.test(stripped.slice(end, end + 2))) continue;
      if (
        !CARD_CONTEXT_RE.test(stripped.slice(Math.max(0, idx - 120), end + 60))
      )
        continue;
      matches.push(m[0]);
    }
    if (matches.length > 0)
      return `Found ${matches.length} credit-card-number-pattern match(es) in source.`;
    return null;
  },

  "ssn-pattern": (_url, _headers, body) => {
    const stripped = stripExampleContent(body);
    const re = /\b\d{3}-\d{2}-\d{4}\b/g;
    // Area 000, 666 and 9xx, group 00 and serial 0000 are never issued.
    const issued = (n: string) => !/^(?:000|666|9)|-00-|-0000$/.test(n);
    // One value is enough where the page says what it is. The numbers below
    // are the ones forms and leaflets print as an example.
    const labelled =
      /(?<![a-z])(?:ssn|social[ _-]?security(?:[ _-]?(?:number|no\.?))?)["']?\s{0,3}[:=]\s{0,3}["']?(\d{3}-\d{2}-\d{4})\b/gi;
    for (const [, n] of stripped.matchAll(labelled)) {
      if (
        issued(n) &&
        !/^(?:123-45-6789|078-05-1120|219-09-9999|(\d)\1\1-(\d)\2-(\d)\3{3})$/.test(
          n,
        )
      )
        return "A value labelled as a US Social Security Number found in source.";
    }
    const matches = (stripped.match(re) || []).filter(issued);
    if (matches.length >= 3)
      return `${matches.length} US SSN-pattern value(s) found in source.`;
    return null;
  },

  "phone-number-leak": (_url, _headers, body) => {
    const matches =
      body.match(
        /(?<![\w.-])(?:(?:\+1[-.\s]?)?\(?\d{3}\)?[.-](?:\d{3}[.-]\d{4})|(?:\+1[-.\s]?)?\(\d{3}\)\s?\d{3}[-.\s]\d{4}|(?:\+1[-.\s]?\d{3}[-.\s]\d{3}[-.\s]\d{4}))(?![\w-]|\.\d)/g,
      ) || [];
    // A shop writes its one number in the header, the footer and the links.
    const numbers = new Set(
      matches.map((m) => m.replace(/\D/g, "").slice(-10)),
    );
    if (numbers.size > 5) {
      return `Multiple phone numbers (${numbers.size}) found in page source.`;
    }
    return null;
  },

  "internal-ip-exposed": (_url, _headers, body) => {
    // In code an address is a leak wherever it sits: an attribute a browser
    // acts on, authored script, a comment, a body that is not markup. In the
    // page's text it is one only where a machine printed it; "a name like
    // 10.0.4.12" in a sentence is a page about private networks, such as this
    // product's own /checks pages.
    const text = stripExampleContent(body);
    const code = [stripProse(body), ...htmlComments(text)].join("\n");
    if (
      hasPrivateAddress(code, () => true) ||
      hasPrivateAddress(text, (at, len) => printedAsField(text, at, len))
    ) {
      return "Internal/private IP address found in body.";
    }
    return null;
  },

  // ── Cloud creds / service-account / connection strings ──────────────────

  "firebase-config-exposed": (_url, _headers, body) => {
    // firebase.initializeApp(...) and a `firebaseConfig` variable name used
    // to be part of this check, but they're mandatory boilerplate on every
    // Firebase web app and carry no secret material by themselves -- per
    // Firebase's own docs the client config (including apiKey) is meant to
    // be public, gated by Security Rules rather than by hiding this call.
    // Only an actual inline key literal is a real signal.
    if (/apiKey\s*:\s*["']AIza[0-9A-Za-z_-]{35}["']/.test(body))
      return "Firebase configuration pattern detected in source.";
    return null;
  },

  "s3-bucket-exposed": (_url, _headers, body) => {
    // A bare bucket.s3.amazonaws.com URL is ordinary, deliberate static-
    // asset hosting (logos, downloads, images), not a misconfiguration --
    // only flag it when the object path itself suggests sensitive content,
    // mirroring aws-metadata-reference's context check below.
    // "config" and "private" used to be in this list as bare substrings and
    // were the noise: /assets/config.json is an ordinary public front-end
    // config, and "private" matches inside privacy-policy.pdf, private-beta,
    // reconfigure, configurator. The tokens below are ones that only appear
    // on an object nobody meant to publish, and each has to be a whole path
    // segment or a real file extension rather than a substring.
    const sensitivePath =
      /(?:^|[/_.-])(?:backups?|dumps?|db[_-]?dumps?|credentials?|secrets?|id_rsa|private[_-]?keys?)(?:$|[/_.-])|\.(?:env|sql|bak|dump|pem|key|p12|pfx|kdbx)(?:$|[?#.])/i;
    const re =
      /https?:\/\/(?:[\w.-]{1,120}\.)?s3(?:[.-][\w.-]{1,40})?\.amazonaws\.com(\/[^\s"'<>]*)?/gi;
    const matches = [...body.matchAll(re)].filter((m) =>
      sensitivePath.test(m[1] || ""),
    );
    if (matches.length > 0)
      return `Found ${matches.length} AWS S3 bucket URL reference(s) with a sensitive path segment in source.`;
    return null;
  },

  "aws-metadata-reference": (_url, _headers, body) => {
    const patterns = [
      /169\.254\.169\.254/,
      /latest\/meta-data/i,
      /\/metadata\/instance/i,
    ];
    // A list of hosts to refuse names the address without calling it.
    const code = body.replace(
      /(["'])(?:localhost|127\.0\.0\.1|0\.0\.0\.0)\1\s*,[^\]\n]{0,120}?(["'])169\.254\.169\.254\2/g,
      "",
    );
    for (const p of patterns) {
      const m = code.match(p);
      if (m) {
        const idx = indexOfText(code, m[0]);
        const before = code.slice(Math.max(0, idx - 200), idx).toLowerCase();
        if (readsLikeDocs(before)) continue;
        return "AWS metadata endpoint reference detected.";
      }
    }
    // Removed: fallback that fired for every api.* URL regardless of content.
    return null;
  },

  "base64-credentials": (_url, _headers, body) => {
    const re =
      /(?:Proxy-)?Authorization["'`]?\s*[:,]\s*["'`]?Basic\s+([A-Za-z0-9+/=]{8,2000})/gi;
    const found = [...body.matchAll(re)].filter((m) => holdsLogin(m[1]));
    if (found.length > 0)
      return `Found ${found.length} Basic Authorization header(s) with Base64 credential in source.`;
    // Removed: fallback that fired for every api.* URL regardless of content.
    return null;
  },

  // ── JWT / tokens / private keys ──────────────────────────────────────────

  "jwt-in-html": (_url, _headers, body) => {
    // The lookbehind keeps a token from starting mid-run. Without it every
    // "eyJ" inside one long base64url run was a fresh start that rescanned
    // the rest of the run, which is quadratic.
    for (const [token] of body.matchAll(
      /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/g,
    )) {
      // An anon key is made to be public: secret-supabase-anon-key notes it.
      if (jwtRole(token) !== "anon") {
        return "JWT token found embedded in HTML page source.";
      }
    }
    return null;
  },

  "jwt-in-url": (_url, _headers, body) => {
    const jwtUrls =
      body.match(
        /(?:href|src|action|url)\s*=\s*["'][^"']*(?:\?|&)(?:token|jwt|access_token|auth)=eyJ[A-Za-z0-9_-]+/gi,
      ) || [];
    return jwtUrls.length > 0
      ? `Found ${jwtUrls.length} URL(s) containing JWT tokens.`
      : null;
  },

  "token-exposure": (_url, _headers, body) => {
    // PHP writes its ids in 0-9a-v, ASP.NET in a-z0-5; only Java's are hex.
    const values = [
      ...body.matchAll(
        /(?:PHPSESSID|JSESSIONID|ASP\.NET_SessionId)(?:["'\\\s]{0,5}(?:=>|[=:])[\s"'\\]{0,5}|["']\s{1,5}value\s{0,5}=\s{0,5}["'])([A-Za-z0-9,_!-]{16,})/gi,
      ),
    ];
    const sessions = values.filter(
      ([, value]) => /\d/.test(value!) && !isFillerValue(value!),
    );
    return sessions.length > 0
      ? `Session ID(s) exposed in source: ${sessions.length} found`
      : null;
  },

  // "hardcoded-secrets" used to have a second, full implementation here, a
  // copy of the one in code.ts. It was dead: the definition lives in
  // checks-data/code.json with category "code", and registry.ts resolves a
  // detector from the bundle that owns the definition's category, so code.ts's
  // copy has always been the one that runs. Worse, this copy still carried the
  // Google API Key pattern (AIzaSy*) that code.ts deliberately removed, because
  // google-api-key-exposed and secret-google-maps-api-key already report the
  // same evidence and the triple count was pushing an ordinary site to
  // "critical". Every pattern it held is covered by code.ts's live list or by a
  // secret-* detector below, so nothing was folded back in. ref: AUDIT-009#dup-06

  // ── Generic entropy-based secret detection ──────────────────────────────
  // Fallback for credential *shapes* that don't match any of the ~50
  // vendor-specific formats below: a variable/key name that reads like a
  // secret holder, assigned a long, high-entropy quoted value. See the
  // detector's own comment for the entropy threshold and the double-count
  // guard against the vendor-specific checks in this same file.

  "secret-generic-high-entropy-value": (_url, _headers, body) => {
    if (!body) return null;
    const found: { name: string; value: string }[] = [];
    const seen = new Set<string>();
    const inFile =
      isPage(body) || /"(?:openapi|swagger)"\s{0,5}:/.test(body.slice(0, 500))
        ? null
        : /^\s*[{[]/.test(body)
          ? KEY_IN_JSON
          : KEY_ON_A_LINE;
    for (const [pattern, minEntropy] of [
      [GENERIC_SECRET_ASSIGNMENT, GENERIC_SECRET_MIN_ENTROPY],
      [KEY_HEADER, KEY_HEADER_MIN_ENTROPY],
      ...(inFile
        ? ([
            [inFile, GENERIC_SECRET_MIN_ENTROPY],
            [KEY_IN_CODE, GENERIC_SECRET_MIN_ENTROPY],
            [KEYCLOAK_SECRET, KEY_HEADER_MIN_ENTROPY],
          ] as const)
        : []),
    ] as const)
      for (const [, name, value] of body.matchAll(pattern)) {
        // Already owned by a dedicated vendor-specific check in this file
        // (hardcoded-secrets or one of the secret-* detectors below) --
        // skip so the same leaked value isn't reported twice under two ids.
        if (KNOWN_VENDOR_VALUE_FORMAT.test(value)) continue;
        if (shannonEntropy(value) < minEntropy) continue;
        if (pattern !== GENERIC_SECRET_ASSIGNMENT && !/\d/.test(value))
          continue;
        if (
          (pattern === inFile || pattern === KEY_IN_CODE) &&
          SHOWN_OR_MADE_UP.test(`${name} ${value}`)
        )
          continue;
        if (seen.has(value)) continue;
        seen.add(value);
        found.push({ name, value });
        if (found.length >= 5) break;
      }
    if (found.length === 0) return null;
    const redacted = found
      .map((f) => `${f.name}: ${redactSecret(f.value)}`)
      .join(", ");
    return `Found ${found.length} high-entropy value(s) assigned to a secret-shaped variable name that does not match a known vendor token format and may be an unrecognized credential (verify manually): ${redacted}`;
  },

  // ── Per-pattern secret detectors (one per JSON entry) ──────────────
  // Each detector scans the response body for a specific provider's
  // credential format and returns a short evidence string when it
  // matches. The registry's coverage test enforces that every JSON
  // entry has an inline detector; the tests below keep that contract.

  "secret-stripe-webhook-endpoint": (_url, _headers, body) => {
    if (!body) return null;
    if (holdsKey(body, /whsec_([0-9a-zA-Z]{24,})/g))
      return "Response contains Stripe webhook signing secret (whsec_*).";
    return null;
  },

  "secret-google-maps-api-key": (_url, _headers, body) => {
    if (!body) return null;
    // AIzaSy* is the shared prefix for every Google Cloud/Firebase API key
    // product, not Maps-specific; require nearby Maps context, mirroring
    // secret-firebase-api-key-public's "firebase" context requirement.
    const m = body.match(/AIzaSy[0-9A-Za-z_-]{33}/);
    if (m) {
      const idx = indexOfText(body, m[0]);
      const ctx = body
        .substring(Math.max(0, idx - 200), idx + 200)
        .toLowerCase();
      if (
        ctx.includes("maps.googleapis.com") ||
        ctx.includes("google.maps.") ||
        ctx.includes("maps/api/js")
      ) {
        return "Response contains Google Maps / API key (AIzaSy*).";
      }
    }
    return null;
  },

  "secret-google-oauth-client-secret": (_url, _headers, body) => {
    if (!body) return null;
    // Require "google" context: bare "client_secret" is a standard OAuth2
    // field name that fires on every provider (Spotify, GitLab, a generic
    // OIDC client), same fix already applied to secret-auth0-client-secret.
    // GOCSPX- is Google's own prefix, so it needs no name beside it: the file
    // the console downloads calls the value client_secret.
    if (
      holdsKey(
        body,
        /google[_-]?client[_-]?secret[\s"'=:]+([A-Za-z0-9_-]{20,})/gi,
      ) ||
      holdsKey(body, /\bGOCSPX-([A-Za-z0-9_-]{28})/g)
    )
      return "Response contains a Google OAuth client_secret.";
    return null;
  },

  "secret-firebase-api-key-public": (_url, _headers, body) => {
    if (!body) return null;
    if (/firebase[\s\S]{0,200}?AIzaSy[0-9A-Za-z_-]{33}/i.test(body)) {
      return "Response contains a Firebase Web API key (AIzaSy*).";
    }
    return null;
  },

  "secret-aws-secret-key": (_url, _headers, body) => {
    if (!body) return null;
    // This was "AKIA and any sixteen characters, then any forty base64
    // characters within 200", which inside a base64 blob is the blob itself:
    // the second of two criticals raised on nothing. findAwsSecretKey wants
    // the value labeled as the secret key, or a real access key ID beside a
    // value with the shape and entropy of one.
    if (findAwsSecretKey(body)) {
      return "Response contains an AWS Secret Access Key near an AKIA pair.";
    }
    return null;
  },

  // "secret-github-personal-access-token" removed: always returned null; secret-github-pat covers this.

  "secret-github-pat": (_url, _headers, body) => {
    if (!body) return null;
    if (
      /gh[pousr]_[0-9A-Za-z]{36,}/.test(body) ||
      /github_pat_[A-Za-z0-9_]{82,}/.test(body)
    ) {
      return "GitHub personal access token detected in response body.";
    }
    return null;
  },

  "secret-npm-token": (_url, _headers, body) => {
    if (!body) return null;
    if (holdsKey(body, /npm_([A-Za-z0-9]{36,})/g))
      return "Response contains an npm auth token (npm_*).";
    return null;
  },

  "secret-pypi-token": (_url, _headers, body) => {
    if (!body) return null;
    if (/pypi-AgEIcHlwaS[A-Za-z0-9_-]{10,}/.test(body)) {
      return "Response contains a PyPI upload token (pypi-AgEIcHlwaS*).";
    }
    return null;
  },

  "secret-cloudflare-api-key": (_url, _headers, body) => {
    if (!body) return null;
    // Since 2026 each kind Cloudflare issues has its own prefix: cfk_ the
    // global key, cfut_ a user token, cfat_ an account token. The digit keeps
    // a placeholder out (cfut_your_token_here...).
    for (const [, value] of body.matchAll(
      /(?<![A-Za-z0-9_-])cf(?:k|ut|at)_([A-Za-z0-9_-]{40})/g,
    )) {
      if (/\d/.test(value) && /[A-Za-z]/.test(value)) {
        return "Response contains a Cloudflare API key or token (cfk_*, cfut_* or cfat_*).";
      }
    }
    // The older ones have no prefix and still work, so their name has to stand
    // beside them: a hex global key, or a 40-character token.
    for (const [, value] of body.matchAll(
      /(?:cloudflare|(?<![A-Za-z0-9])cf)[_-]?api[_-]?(?:key|token)[\s"'=:]+([A-Za-z0-9_-]{37,45})(?![A-Za-z0-9_-])/gi,
    )) {
      const hex = /^[a-f0-9]+$/i.test(value);
      const token =
        value.length === 40 &&
        /\d/.test(value) &&
        /[a-z]/.test(value) &&
        /[A-Z]/.test(value);
      if (hex || token) {
        return "Response contains a Cloudflare API key or token beside its name.";
      }
    }
    return null;
  },

  "secret-tailscale-key": (_url, _headers, body) => {
    if (!body) return null;
    if (
      holdsKey(body, startingWith("tskey-", String.raw`([A-Za-z0-9_-]{20,})`))
    ) {
      return "Response contains a Tailscale auth key (tskey-*).";
    }
    return null;
  },

  "secret-algolia-admin-key": (_url, _headers, body) => {
    if (!body) return null;
    // "admin" only. The pattern also accepted "api", but Algolia's own docs
    // name the SEARCH-ONLY key algoliaApiKey / ALGOLIA_API_KEY, and that key
    // is meant to ship in client code, the same as a Stripe publishable key
    // or a Firebase web key. Every InstantSearch site was reported as having
    // leaked full write access to its indices, at critical.
    if (
      /algolia[_-]?admin[_-]?(?:api[_-]?)?key[\s"'=:]+[A-Za-z0-9]{32,}/i.test(
        body,
      )
    ) {
      return "Response contains a value labelled as an Algolia admin API key.";
    }
    return null;
  },

  "secret-mapbox-secret-token": (_url, _headers, body) => {
    if (!body) return null;
    // "sk.eyJ..." in a sentence says how one starts; a token has all its parts.
    const token = [
      new RegExp(
        String.raw`mapbox[_-]?(?:secret|token)${TO_VALUE}sk\.([A-Za-z0-9_.-]{20,})`,
        "gi",
      ),
      startingWith(
        String.raw`sk\.eyJ`,
        String.raw`([A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{15,})`,
      ),
    ];
    if (token.some((shape) => holdsKey(body, shape))) {
      return "Response contains a Mapbox secret token (sk.*).";
    }
    return null;
  },

  "secret-pagerduty-key": (_url, _headers, body) => {
    if (!body) return null;
    if (
      holdsKey(
        body,
        new RegExp(
          String.raw`pagerduty[_-]?(?:api[_-]?|rest[_-]?)?(?:key|token)${TO_VALUE}([A-Za-z0-9_+-]{16,})`,
          "gi",
        ),
      ) ||
      holdsKeyNear(
        body,
        /\bapi(?:\.eu)?\.pagerduty\.com\b/g,
        String.raw`[A-Za-z0-9_+-]{20}`,
      )
    ) {
      return "Response contains a PagerDuty REST API key.";
    }
    return null;
  },

  "secret-twilio-account-sid": (_url, _headers, body) => {
    if (!body) return null;
    // AC[32hex] is insufficiently specific alone; require twilio context within 200 chars
    for (const m of body.matchAll(
      /(?<![A-Za-z0-9])AC([a-f0-9]{32})(?![A-Za-z0-9])/g,
    )) {
      if (isFillerValue(m[1])) continue;
      const ctx = body
        .substring(Math.max(0, m.index - 100), m.index + 134)
        .toLowerCase();
      if (
        ctx.includes("twilio") ||
        ctx.includes("account_sid") ||
        ctx.includes("accountsid")
      ) {
        return "Response contains a Twilio Account SID (AC*).";
      }
    }
    return null;
  },

  "secret-datadog-api-key": (_url, _headers, body) => {
    if (!body) return null;
    if (
      holdsKey(
        body,
        new RegExp(
          String.raw`(?:datadog[_-]?|(?<![A-Za-z0-9])dd[_-])(?:api|app(?:lication)?)[_-]?key${TO_VALUE}([a-f0-9]{32,})`,
          "gi",
        ),
      )
    ) {
      return "Response contains a Datadog API key.";
    }
    return null;
  },

  "secret-huggingface-write-token": (_url, _headers, body) => {
    if (!body) return null;
    if (holdsKey(body, startingWith("hf_", String.raw`([A-Za-z0-9]{34,})`))) {
      return "Response contains a HuggingFace write token (hf_*).";
    }
    return null;
  },

  "secret-pinecone-api-key": (_url, _headers, body) => {
    if (!body) return null;
    if (
      holdsKey(
        body,
        new RegExp(
          String.raw`(?:pinecone|pcsk)[_-]?(?:api[_-]?)?key${TO_VALUE}([A-Za-z0-9_-]{36,})`,
          "gi",
        ),
      ) ||
      holdsKeyNear(
        body,
        /\bPinecone(?:Client)?\s*\(|\bpinecone\.io\b/g,
        String.raw`[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}`,
      ) ||
      holdsKey(body, startingWith("pcsk_", String.raw`([A-Za-z0-9_]{40,})`))
    ) {
      return "Response contains a Pinecone API key.";
    }
    return null;
  },

  "secret-supabase-service-role": (_url, _headers, body) => {
    if (!body) return null;
    // A comment saying where the service_role key belongs often stands beside
    // the anon key, so a role the token itself names decides.
    for (const [, token] of body.matchAll(
      /service_?role[\s\S]{0,80}?(eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,})/gi,
    )) {
      if ((jwtRole(token!) ?? "service_role") === "service_role") {
        return "Response contains a Supabase service_role JWT.";
      }
    }
    return null;
  },

  "secret-supabase-anon-key": (_url, _headers, body) => {
    if (!body) return null;
    if (
      // A JWT after the label. The label alone matched this check's own
      // id, secret-supabase-anon-key, in any link to it.
      /(?:supabase[_-]?anon[_-]?key|\banon)["']?\s*[=:]\s*["']?eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/i.test(
        body,
      )
    ) {
      return "Response contains a Supabase anon JWT.";
    }
    return null;
  },

  "secret-aws-access-key-id": (_url, _headers, body) => {
    if (!body) return null;
    if (findAwsAccessKeyIds(body).length > 0) {
      return "Response contains AWS Access Key ID.";
    }
    return null;
  },

  "secret-private-key-pem": (_url, _headers, body) => {
    if (!body) return null;
    // See private-key-exposed: PGP armor ends its header in BLOCK, and key
    // text has to follow it.
    if (
      /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY(?: BLOCK)?-----[\s\S]{0,200}?[A-Za-z0-9+/]{40}/.test(
        body,
      )
    ) {
      return "Response contains a PEM private key block.";
    }
    return null;
  },

  // "secret-jwt-in-config" removed: exact duplicate of "jwt-in-html" (same regex, same finding).

  "secret-oracle-cloud-credentials": (_url, _headers, body) => {
    if (!body) return null;
    // A bare OCID is a non-sensitive resource identifier (Oracle documents
    // it as safe to share, like an AWS ARN); require actual API signing
    // key material nearby before treating it as a credential leak.
    // Its fingerprint is of the public half, and identifies the key, no more.
    for (const m of body.matchAll(
      /ocid1\.[a-z0-9]{1,40}\.[a-z0-9]{1,40}\.(?:[a-z0-9-]{0,40}\.){0,2}[a-z0-9]{20,}/g,
    )) {
      const ctx = body.slice(Math.max(0, m.index - 300), m.index + 300);
      if (
        /-----BEGIN (?:RSA )?PRIVATE KEY-----/.test(ctx) ||
        /\bprivate_key\s*[:=]\s*["']?MII/i.test(ctx)
      ) {
        return "Response contains an Oracle Cloud (OCI) OCID alongside API signing key material.";
      }
    }
    return null;
  },

  "secret-ibm-cloud-iam-key": (_url, _headers, body) => {
    if (!body) return null;
    // ibm-plex is IBM's typeface, in the file names of every site that uses it.
    if (
      holdsKey(
        body,
        /(?:ibm[_-]?cloud[_-]?(?:iam[_-]?)?api[_-]?key[\s"'=:]+|(?<![\w-])IBM-(?!plex)|bx-(?=[A-Za-z0-9]{40}))([A-Za-z0-9_-]{20,})/gi,
      )
    )
      return "Response contains an IBM Cloud IAM API key.";
    return null;
  },

  "secret-digitalocean-pat": (_url, _headers, body) => {
    if (!body) return null;
    if (/dop_v1_[a-f0-9]{64}/.test(body)) {
      return "Response contains a DigitalOcean personal access token (dop_v1_*).";
    }
    return null;
  },

  "secret-linode-api-key": (_url, _headers, body) => {
    if (!body) return null;
    if (
      /(?:linode[_-]?(?:api[_-]?)?(?:key|token))[\s"'=:]+[a-f0-9]{64}/i.test(
        body,
      )
    ) {
      return "Response contains a Linode API token (64-char hex).";
    }
    return null;
  },

  "secret-vultr-api-key": (_url, _headers, body) => {
    if (!body) return null;
    if (
      holdsKey(
        body,
        /vultr[_-]?(?:api[_-]?)?(?:key|token)[\s"'=:]+([A-Za-z0-9]{20,})/gi,
      )
    )
      return "Response contains a Vultr API key.";
    return null;
  },

  "secret-rubygems-api-key": (_url, _headers, body) => {
    if (!body) return null;
    if (holdsKey(body, /rubygems_([A-Za-z0-9_-]{20,})/g))
      return "Response contains a RubyGems API key (rubygems_*).";
    return null;
  },

  "secret-nuget-api-key": (_url, _headers, body) => {
    if (!body) return null;
    // nuget.org's keys are oy2 and 43 characters, with nothing in between.
    if (
      /oy2_[a-z0-9]{30,}|(?<![A-Za-z0-9])oy2[a-z0-9]{43}(?![A-Za-z0-9])/.test(
        body,
      )
    )
      return "Response contains a NuGet API key (oy2_*).";
    return null;
  },

  "secret-jfrog-api-key": (_url, _headers, body) => {
    if (!body) return null;
    if (
      holdsKey(
        body,
        /(?:jfrog|artifactory)[_-]?(?:api[_-]?)?(?:key|token)[\s"'=:]+([A-Za-z0-9_\-+/=]{20,})/gi,
      )
    )
      return "Response contains a JFrog Artifactory API key/token.";
    return null;
  },

  "secret-newrelic-browser-key": (_url, _headers, body) => {
    if (!body) return null;
    for (const prefix of ["NRBR", "NRJS"])
      if (holdsKey(body, startingWith(`${prefix}-`, "([A-Za-z0-9]{19,40})\\b")))
        return `Response contains a New Relic browser license key (${prefix}-*).`;
    return null;
  },

  "secret-honeycomb-write-key": (_url, _headers, body) => {
    if (!body) return null;
    if (
      holdsKey(
        body,
        new RegExp(
          String.raw`(?:(?:honeycomb|hcaak)[_-]?(?:write[_-]?)?(?:api[_-]?)?(?:key|token)|x-honeycomb-team)${TO_VALUE}([A-Za-z0-9_]{20,})`,
          "gi",
        ),
      ) ||
      holdsKeyNear(
        body,
        /\bLibhoney\s*\(|\bapi(?:\.eu1)?\.honeycomb\.io\b/g,
        String.raw`[A-Za-z0-9]{22}|[a-f0-9]{32}`,
      ) ||
      holdsKey(body, startingWith("hc[a-z]ik_", String.raw`([a-z0-9]{58})`))
    ) {
      return "Response contains a Honeycomb events API key.";
    }
    return null;
  },

  "secret-datadog-client-token": (_url, _headers, body) => {
    if (!body) return null;
    if (holdsKey(body, /(?<![A-Za-z0-9_])pub_([a-f0-9]{32,})/g)) {
      return "Response contains a Datadog client token (pub_*).";
    }
    // Datadog writes them without the underscore, as other products do too.
    if (
      /datadog|dd_?rum|clientToken/i.test(body) &&
      holdsKey(body, /(?<![\w/.-])pub([a-f0-9]{32})(?![\w.-])/g)
    ) {
      return "Response contains a Datadog client token (pub*).";
    }
    return null;
  },

  "secret-gitlab-deploy-token": (_url, _headers, body) => {
    if (!body) return null;
    if (
      holdsKey(body, startingWith("gldt-", String.raw`([A-Za-z0-9_-]{20,})`))
    ) {
      return "Response contains a GitLab deploy token (gldt-*).";
    }
    return null;
  },

  "secret-gitlab-runner-registration": (_url, _headers, body) => {
    if (!body) return null;
    if (holdsKey(body, /GR1348941([A-Za-z0-9_-]{20,})/g))
      return "Response contains a GitLab runner registration token (GR1348941*).";
    return null;
  },

  "secret-bitbucket-app-password": (_url, _headers, body) => {
    if (!body) return null;
    if (
      holdsKey(
        body,
        /bitbucket[_-]?(?:app[_-]?)?(?:password|token)[\s"'=:]+([A-Za-z0-9]{16,})/gi,
      )
    )
      return "Response contains a Bitbucket app password/token.";
    return null;
  },

  "secret-paypal-client-secret": (_url, _headers, body) => {
    if (!body) return null;
    if (
      holdsKey(
        body,
        /paypal[_-]?(?:client[_-]?)?(?:secret|key)[\s"'=:]+([A-Za-z0-9_-]{20,})/gi,
      )
    )
      return "Response contains a PayPal OAuth client secret.";
    return null;
  },

  "secret-braintree-token": (_url, _headers, body) => {
    if (!body) return null;
    // A client token is base64 JSON (eyJ...) that Braintree makes for the page.
    if (
      holdsKey(
        body,
        /braintree[_-]?(?:access[_-]?)?(?:token|key)[\s"'=:]+(?!eyJ)([A-Za-z0-9]{16,})/gi,
      ) ||
      /\baccess_token\$(?:production|sandbox)\$[a-z0-9]{16}\$[a-f0-9]{32}/.test(
        body,
      )
    )
      return "Response contains a Braintree API access token.";
    return null;
  },

  "secret-square-webhook-signature": (_url, _headers, body) => {
    if (!body) return null;
    if (holdsKey(body, /sq0sigp-([A-Za-z0-9_-]{40,})/g))
      return "Response contains a Square webhook signature key (sq0sigp-*).";
    return null;
  },

  "secret-twilio-api-key-sk": (_url, _headers, body) => {
    if (!body) return null;
    // SK[32hex] is insufficiently specific alone; require twilio context within 200 chars
    for (const m of body.matchAll(
      /(?<![A-Za-z0-9])SK[a-f0-9]{32}(?![A-Za-z0-9])/g,
    )) {
      const ctx = body
        .slice(Math.max(0, m.index - 100), m.index + 134)
        .toLowerCase();
      if (
        ctx.includes("twilio") ||
        ctx.includes("api_key") ||
        ctx.includes("auth_token")
      ) {
        return "Response contains a Twilio API key SID (SK*).";
      }
    }
    return null;
  },

  "secret-messagebird-access-key": (_url, _headers, body) => {
    if (!body) return null;
    if (
      holdsKey(
        body,
        /messagebird[_-]?(?:access[_-]?)?(?:key|token)[\s"'=:]+([A-Za-z0-9_-]{20,})/gi,
      )
    )
      return "Response contains a MessageBird access key.";
    return null;
  },

  "secret-vonage-nexmo-key": (_url, _headers, body) => {
    if (!body) return null;
    if (
      // An assignment of a key-shaped value: Vonage API keys are 8 hex
      // characters and secrets 16 alphanumerics. Any run of quotes, colons
      // and spaces followed by any word used to count, so the markup
      // secret-vonage-nexmo-key" data-severity=" read as a key named
      // data-severity.
      /(?:vonage|nexmo)[_-]?(?:api[_-]?)?(?:key|secret)["']?\s*[=:]\s*["']?(?:[a-f0-9]{8}|[A-Za-z0-9]{16})\b/i.test(
        body,
      )
    ) {
      return "Response contains a Vonage / Nexmo API key/secret pair.";
    }
    return null;
  },

  "secret-replicate-api-token": (_url, _headers, body) => {
    if (!body) return null;
    if (holdsKey(body, startingWith("r8_", String.raw`([A-Za-z0-9]{37,})`))) {
      return "Response contains a Replicate API token (r8_*).";
    }
    return null;
  },

  "secret-cohere-api-key": (_url, _headers, body) => {
    if (!body) return null;
    if (
      holdsKey(
        body,
        new RegExp(
          String.raw`cohere[_-]?(?:api[_-]?)?(?:key|token)${TO_VALUE}([A-Za-z0-9_-]{30,})`,
          "gi",
        ),
      ) ||
      holdsKeyNear(
        body,
        /\bCohere(?:Client\w{0,5})?\s*\(|\bcohere\.Client\w{0,5}\s*\(|\bapi\.cohere\.(?:com|ai)\b/g,
        String.raw`[A-Za-z0-9]{40}`,
      )
    ) {
      return "Response contains a Cohere API key.";
    }
    return null;
  },

  "secret-mistral-api-key": (_url, _headers, body) => {
    if (!body) return null;
    if (
      holdsKey(
        body,
        new RegExp(
          String.raw`mistral[_-]?(?:api[_-]?)?(?:key|token)${TO_VALUE}([A-Za-z0-9_-]{30,})`,
          "gi",
        ),
      ) ||
      holdsKeyNear(
        body,
        /\bMistral(?:Client|AI)?\s*\(|\bapi\.mistral\.ai\b/g,
        String.raw`[A-Za-z0-9]{32}`,
      )
    ) {
      return "Response contains a Mistral AI API key.";
    }
    return null;
  },

  "secret-groq-api-key": (_url, _headers, body) => {
    if (!body) return null;
    if (holdsKey(body, startingWith("gsk_", String.raw`([A-Za-z0-9]{20,})`))) {
      return "Response contains a Groq API key (gsk_*).";
    }
    return null;
  },

  "secret-meilisearch-master-key": (_url, _headers, body) => {
    if (!body) return null;
    if (
      holdsKey(
        body,
        /(?:meilisearch|meili)[_-]?(?:master[_-]?)?(?:key|token)[\s"'=:]+([A-Za-z0-9_-]{32,})/gi,
      )
    )
      return "Response contains a Meilisearch master/admin key.";
    return null;
  },

  "secret-typesense-admin-key": (_url, _headers, body) => {
    if (!body) return null;
    if (
      holdsKey(
        body,
        /typesense[_-]?(?:admin[_-]?(?:api[_-]?)?)?(?:key|token)[\s"'=:]+([A-Za-z0-9]{32,})/gi,
      )
    )
      return "Response contains a Typesense admin API key.";
    return null;
  },

  "secret-planetscale-password": (_url, _headers, body) => {
    if (!body) return null;
    // pscale_pw_ and pscale_tkn_ are the values themselves, as in a database URL.
    if (
      holdsKey(
        body,
        /(?:(?:planetscale|pscale)[_-]?(?:password|service[_-]?token|api[_-]?key)[\s"'=:]+|pscale_(?:pw|tkn)_)([A-Za-z0-9_\-:.@]{20,})/gi,
      )
    )
      return "Response contains a PlanetScale database password/service token.";
    return null;
  },

  "secret-auth0-client-secret": (_url, _headers, body) => {
    if (!body) return null;
    // Require auth0 context AND an assigned value — bare "client_secret" fires
    // on every OAuth app (Google, GitHub, etc.), and without requiring a value
    // this also fired on prose that merely names the config key (e.g. a docs
    // page telling a reader to set AUTH0_CLIENT_SECRET) with no secret present.
    if (
      holdsKey(
        body,
        /auth0[_-]?client[_-]?secret[\s"'=:]+([A-Za-z0-9_-]{16,})/gi,
      )
    )
      return "Response contains an Auth0 client secret.";
    return null;
  },

  "secret-okta-api-token": (_url, _headers, body) => {
    if (!body) return null;
    // Okta's header is "SSWS <token>", and its tokens start with 00.
    if (
      /ssws_[0-9A-Za-z_-]{20,}|\bSSWS\s{1,5}00[0-9A-Za-z_-]{40}(?![0-9A-Za-z_-])/.test(
        body,
      )
    )
      return "Response contains an Okta SSWS API token.";
    return null;
  },

  "secret-keycloak-realm-key": (_url, _headers, body) => {
    if (!body) return null;
    // A realm export holds the key as bare base64. IBA then AK or DAN is how a
    // private key starts; the realm's public key and certificate differ there.
    if (
      /keycloak[\s\S]{0,200}?-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/i.test(
        body,
      ) ||
      /(?:[Kk]ey[Cc]loak|KEYCLOAK)[\s\S]{0,200}?\bMII[A-Z][A-Za-z0-9+/]{2}IBA(?:AK|DAN)[A-Za-z0-9+/=]{40,}/.test(
        body,
      )
    )
      return "Response contains a Keycloak realm signing private key.";
    return null;
  },

  "secret-cloudflare-r2-access-key": (_url, _headers, body) => {
    if (!body) return null;
    // r2.cloudflarestorage.com is the S3-compatible endpoint unique to R2;
    // a bare 32/64-char hex string is otherwise indistinguishable from any
    // other identifier, so require both the endpoint and a labeled secret
    // key assignment nearby, mirroring secret-aws-secret-key's AKIA pairing.
    // Left-anchored: without it the leading class is retried from every
    // offset of a long run, which is quadratic. ref: AUDIT-012#inj-03
    if (!/cloudflarestorage/i.test(body)) return null;
    const endpointRe = /(?<![a-z0-9-])[a-z0-9-]+\.r2\.cloudflarestorage\.com/i;
    const m = endpointRe.exec(body);
    if (m) {
      const idx = m.index;
      const window = body.substring(
        Math.max(0, idx - 300),
        idx + m[0].length + 300,
      );
      if (
        /(?:r2[_-]?secret[_-]?access[_-]?key|secretAccessKey|aws_secret_access_key)[\s"'=:]+[A-Za-z0-9+/]{32,}/i.test(
          window,
        )
      ) {
        return "Response contains a Cloudflare R2 secret access key near an r2.cloudflarestorage.com endpoint.";
      }
    }
    return null;
  },

  "secret-sentry-dsn-public": (_url, _headers, body) => {
    if (!body) return null;
    if (
      /https:\/\/[0-9a-f]{32}@[a-z0-9.-]+\.ingest\.(?:[a-z0-9-]+\.)?sentry\.io\/\d+/i.test(
        body,
      )
    ) {
      return "Response contains a Sentry DSN with an embedded public key.";
    }
    return null;
  },

  "secret-posthog-project-api-key": (_url, _headers, body) => {
    if (!body) return null;
    if (/phc_[A-Za-z0-9]{40,}/.test(body)) {
      return "Response contains a PostHog project API key (phc_*).";
    }
    return null;
  },

  "secret-perplexity-api-key": (_url, _headers, body) => {
    if (!body) return null;
    if (/pplx-[A-Za-z0-9]{40,}/.test(body)) {
      return "Response contains a Perplexity API key (pplx-*).";
    }
    return null;
  },

  "secret-resend-api-key": (_url, _headers, body) => {
    if (!body) return null;
    // The exact shape Resend issues (base58, 8 and 24 characters) needs no
    // context, as long as it mixes what a run of words does not.
    for (const [key] of body.matchAll(
      /\bre_[1-9A-HJ-NP-Za-km-z]{8}_[1-9A-HJ-NP-Za-km-z]{24}\b/g,
    )) {
      if (/\d/.test(key) && /[A-Z]/.test(key) && /[a-z]/.test(key.slice(3))) {
        return "Response contains a Resend API key (re_*).";
      }
    }
    // "re_" alone is too short a prefix to trust in isolation; require
    // "resend" context nearby (e.g. the RESEND_API_KEY env var name, an
    // Authorization header, or an npm import) before treating it as a hit.
    const m = body.match(/\bre_[A-Za-z0-9_]{20,}\b/);
    if (m) {
      const idx = indexOfText(body, m[0]);
      const ctx = body
        .substring(Math.max(0, idx - 150), idx + 150)
        .toLowerCase();
      if (ctx.includes("resend")) {
        return "Response contains a Resend API key (re_*).";
      }
    }
    return null;
  },

  "secret-linear-api-key": (_url, _headers, body) => {
    if (!body) return null;
    if (/lin_api_[A-Za-z0-9]{40,}/.test(body)) {
      return "Response contains a Linear personal API key (lin_api_*).";
    }
    return null;
  },
};

// Every detector above receives the body already run through
// stripExampleContent (so a docs page rendering a fake credential inside
// <script>/<code>/<pre> as literal text doesn't self-trigger, matching the
// existing precedent set by the "hardcoded-secrets" detector) and
// maskPlaceholderSecrets (so a placeholder-shaped value -- in a .env.example
// served raw, a README, or anywhere else in the page -- can no longer
// satisfy a provider's format regex). See maskPlaceholderSecrets' doc
// comment above for why this runs as a single body-level pass rather than
// per-detector match filtering.
/**
 * What the provider detectors search: the page with documentation examples
 * removed, plus the page's authored inline scripts.
 *
 * It used to be stripExampleContent alone, and that helper removes every
 * <script> element as well as <pre>/<code>, so on an HTML page none of these
 * ~50 detectors ever saw inline script, which is where a leaked key most often
 * sits (`Stripe("sk_live_...")`, a config object in a bootstrap script). They
 * only matched keys in visible markup, comments and non-HTML bodies.
 *
 * The scripts come back through extractScriptContents, which is the filtered
 * set: it leaves out JSON-LD, <script src>, Next.js RSC flight payloads (which
 * carry the page's prose, code examples included, as string literals) and
 * Cloudflare's edge bootstrap. So documentation still does not self-trigger,
 * and the placeholder masking below still applies to all of it.
 *
 * Memoised on the body: one build per scan rather than one per detector.
 */
let lastSecretsInput: string | null = null;
let lastSecretsSearchText = "";

function secretsSearchText(body: string): string {
  if (body !== lastSecretsInput) {
    const scripts = extractScriptContents(body);
    lastSecretsSearchText = maskPlaceholderSecrets(
      [stripExampleContent(body), ...scripts].join("\n"),
    );
    lastSecretsInput = body;
  }
  return lastSecretsSearchText;
}

/** The pairs that documentation signs in with, the RFC's own first. */
const DOCUMENTED_LOGIN =
  /^(?:aladdin:open ?sesame|user(?:name)?:pass(?:word|wd)?|foo:bar|:)$/i;

/**
 * Whether Base64 after "Basic" is a user name and password: "Basic
 * credentials" and "Basic authentication" are the words themselves.
 */
function holdsLogin(encoded: string): boolean {
  try {
    const login = atob(encoded);
    return (
      /^[\x20-\x7e\x80-\xff]*:[\x20-\x7e\x80-\xff]*$/.test(login) &&
      !DOCUMENTED_LOGIN.test(login)
    );
  } catch {
    return false;
  }
}

function jwtRole(token: string): unknown {
  try {
    const payload = token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload)).role;
  } catch {
    return undefined;
  }
}

/**
 * The metadata endpoint's address is a constant every cloud provider
 * documents, so written in a page it is documentation; in code it is a
 * request to it. That one reads the page's code, not its text.
 */
const READS_CODE = new Set(["aws-metadata-reference"]);
/** Sorts the page's code from its text itself. */
const READS_BODY = new Set(["internal-ip-exposed"]);

export const detectors: Record<string, DetectFn> = Object.fromEntries(
  Object.entries(rawDetectors).map(([id, fn]) => [
    id,
    ((url, headers, body) =>
      fn(
        url,
        headers,
        READS_BODY.has(id)
          ? body
          : READS_CODE.has(id)
            ? stripProse(body)
            : secretsSearchText(body),
      )) as DetectFn,
  ]),
);
