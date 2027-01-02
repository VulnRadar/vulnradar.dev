/**
 * Shared helpers for detector functions.
 *
 * Lives at lib/scanner/_helpers.ts so both the registry and the per-
 * category detector modules can import the same primitives.
 */

// checks/_tag-scan.ts is the one place that knows how to walk HTML tags in a
// single forward pass. The strippers below used to carry their own
// `<tag\b[^>]*>[\s\S]*?</tag\s*>` copies of the exact shape it was written to
// replace, which is why they stayed quadratic after every detector that used
// that shape had been fixed.
import { combinedPolicy } from "./checks/_csp-shape";
import {
  openTags,
  remembered,
  stripTagElements,
  tagElementContents,
} from "./checks/_tag-scan";
import { startTagAttributes } from "./html/tokenizer";
import {
  HAS_SCHEME,
  canonicalScanUrl as canonicalScanTarget,
} from "./scan-identity";

/**
 * `indexOf` for text taken from a page or its headers, within the check's time
 * limit.
 */
export function indexOfText(text: string, find: string, from = 0): number {
  const start = find.slice(0, 64);
  for (
    let at = text.indexOf(start, from);
    at !== -1;
    at = text.indexOf(start, at + 1)
  ) {
    if (text.startsWith(find, at)) return at;
  }
  return -1;
}

/** `text` with every copy of `find` taken out. */
export function withoutText(text: string, find: string): string {
  if (!find) return text;
  let out = "";
  let from = 0;
  for (
    let at = indexOfText(text, find);
    at !== -1;
    at = indexOfText(text, find, from)
  ) {
    out += text.slice(from, at);
    from = at + find.length;
  }
  return out + text.slice(from);
}

/**
 * FNV-1a 32-bit hash → base-36 string.
 * Used so that the same check fired against the same URL always produces
 * the same finding ID, making two scans of the same site directly comparable.
 */
function fnvHash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(36);
}

/**
 * One spelling per scanned address, for hashing finding ids:
 * lib/scanner/scan-identity.ts's canonicalScanUrl, the rule scan_history.url
 * is stored under, applied only to input that already names a scheme.
 *
 * "https://example.com", "https://Example.com/" and "https://example.com/#top"
 * are one site, and hashing them as typed gave the dashboard, the CLI and a
 * crawl three sets of finding ids for it, so triage reset and the regression
 * email re-alerted on every switch of entry point. The ids have to be hashed
 * from exactly the string the routes store, and this was a second copy of
 * that rule that had already drifted: it did not trim, did not refuse control
 * characters, and read input the other copy refused. One rule now, so an edit
 * to it cannot split ids from stored URLs.
 *
 * Anything that is not already a URL (a bare host, a file path, a string the
 * parser refuses) comes back unchanged rather than gaining https://, so an id
 * that was hashed from it does not move, and the caller's validation still
 * sees what was sent.
 */
export function canonicalScanUrl(input: string): string {
  if (!HAS_SCHEME.test(input.trim())) return input;
  return canonicalScanTarget(input) ?? input;
}

const canonicalIdUrl = remembered("id-url", 1, canonicalScanUrl);

/**
 * Stable, deterministic finding ID: `<checkId>--<hash>`.
 * Two scans of the same URL produce the same IDs for the same findings,
 * enabling reliable diffing between scans. The URL is hashed in its
 * canonicalScanUrl form, so the same site reached by a different spelling
 * keeps its ids; anything that is not a URL (a host, a file path) is hashed
 * as given.
 *
 * `distinguisher`, when given, is folded into the hash alongside `url`. A
 * check's `run()` is allowed to return more than one `CheckHit` for a single
 * page (see check-types.ts's `CheckHit | CheckHit[] | null`), and without a
 * per-hit distinguisher every hit from that check on that page would
 * collapse onto the exact same id: a React list key collision, and a
 * false_positive mark on one hit (scan_finding_feedback is keyed on this id)
 * silently suppressing the other, unrelated hit too. lib/scanner/engine.ts
 * passes one for every hit of a check that returns an array.
 */
export function generateId(
  checkId: string,
  url: string,
  distinguisher?: string,
): string {
  return legacyFindingId(checkId, canonicalIdUrl(url), distinguisher);
}

/**
 * A string that differs between two hits from the same check's `run()` call
 * when, and only when, the hits describe genuinely different things, so
 * `generateId` can fold it in and keep multi-hit findings from colliding on
 * id (see check-types.ts's `CheckHit | CheckHit[] | null`).
 *
 * Prefers the hit's excerpts, the verbatim proof pointing at the specific
 * thing found (e.g. a script `src` URL), over its `evidence` summary: two
 * hits can share identical evidence text (the same library name and
 * version) while pointing at two different script URLs, which excerpts
 * would still tell apart. Typed structurally because a stored finding's
 * `evidenceExcerpts` is the same data under another name, and the id remap
 * (lib/scanner/finding-id-remap.ts) rebuilds ids from stored findings.
 */
export function hitDistinguisher(hit: {
  excerpts?: readonly { label: string; value: string }[];
  evidence: string;
}): string {
  if (hit.excerpts && hit.excerpts.length > 0) {
    return hit.excerpts.map((e) => `${e.label}:${e.value}`).join("|");
  }
  return hit.evidence;
}

/**
 * The id as it was computed before the URL was canonicalised: the URL hashed
 * exactly as given. Only lib/scanner/finding-id-remap.ts needs it, to
 * recognise the ids that feedback and remediation rows were stored under.
 */
export function legacyFindingId(
  checkId: string,
  url: string,
  distinguisher?: string,
): string {
  const hashInput = distinguisher ? `${url} ${distinguisher}` : url;
  return `${checkId}--${fnvHash(hashInput)}`;
}

/**
 * Settle with `promise`, or reject with `Error("timeout")` once `ms` have
 * passed, whichever comes first.
 *
 * `dns.resolveTxt` and friends have no deadline of their own: against an
 * unresponsive resolver the c-ares retry chain runs for tens of seconds, which
 * is longer than the scan allots the whole async layer. Every DNS sub-check
 * therefore races its lookup, and each file used to carry its own copy of that
 * race. The copies never cleared their timer, so every lookup that answered in
 * a few milliseconds still left a timer of up to six seconds pending behind it.
 *
 * - The timer is cleared the moment the race is decided, and unref'd so a
 *   deadline never keeps a worker alive on its own.
 * - The message is the bare "timeout" on purpose. Callers tell a deadline from
 *   an answer with `/timeout/i` (async-checks' isProbeTimeout) or by comparing
 *   the message (reputation-lookup), and a DNS error code is what a real
 *   answer looks like, so nothing here may look like one.
 * - The underlying work is not cancelled, only abandoned. If it rejects after
 *   the deadline has fired the rejection is absorbed here, so a late failure
 *   cannot surface as an unhandled rejection.
 * - A non-promise is accepted and passed through, as Promise.race accepted it,
 *   because a test double for a resolver is not always a promise.
 */
export function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    if (typeof timer.unref === "function") timer.unref();
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export function getHeader(headers: Headers, key: string): string | null {
  // Headers.get() throws TypeError for forbidden header names (those
  // starting with ":" — pseudo-headers — and any name containing
  // non-token characters). Detectors occasionally probe for these
  // (e.g. http-no-redirect checks for ":status"); swallow the error
  // and return null so the detector can fall back to a regular
  // header check rather than crashing the scan.
  try {
    return headers.get(key);
  } catch {
    return null;
  }
}

export function hasHeader(headers: Headers, key: string): boolean {
  // Same forbidden-name protection as getHeader: detect() will throw
  // TypeError for keys starting with ":" or containing non-token
  // characters, which would crash a scan mid-flight. Treat as absent.
  try {
    return headers.has(key);
  } catch {
    return false;
  }
}

export { escapeRegExp } from "@/lib/utils/escape";

const cspMetaTag = remembered("csp-meta", 3, (body) =>
  openTags(body, "meta", Infinity).find((t) =>
    /http-equiv=["']?content-security-policy["']?/i.test(t),
  ),
);

/**
 * The CSP header string plus any <meta http-equiv="Content-Security-Policy">
 * content, concatenated. A meta-tag CSP is exactly as binding on the
 * browser as the header (a page can carry one and not the other, or
 * different directives in each -- both apply), so "is directive X present"
 * checks need to see both, not just the header. Was previously only done
 * ad hoc in csp-frame-src-missing (lib/scanner/checks/headers.ts); every
 * other CSP check silently ignored a meta-only CSP, either wrongly
 * reporting "no CSP at all" (csp-missing) or wrongly skipping a directive
 * check entirely, since the header string alone was empty.
 */
export function getEffectiveCsp(headers: Headers, body: string): string {
  const headerCsp = getHeader(headers, "content-security-policy") || "";
  // `<meta\b[^>]*ATTR[^>]*>` is the spliced shape checks/_tag-scan.ts exists
  // to replace, and this helper is on the hot path of the whole CSP family:
  // on a 256 KB body of unterminated <meta> tags each of csp-missing,
  // csp-no-default-src, csp-base-uri-missing, csp-frame-src-missing and
  // csp-form-action-missing measured about 3.1 SECONDS, all of it here.
  // Unbounded on purpose, which is what the pattern this replaces was: a
  // strict policy with a long source list or a set of hashes runs past 2000
  // characters, and missing it here would report "no CSP at all" on a page
  // that has a perfectly good one.
  const metaTag = cspMetaTag(body);
  // A real CSP value is full of single quotes ('self', 'unsafe-inline',
  // ...), so a shared [^"']* class terminates at the FIRST one -- e.g.
  // content="default-src 'self'; form-action 'self'" would capture only
  // "default-src " and silently drop everything after it. Match
  // double-quoted and single-quoted attribute forms separately instead,
  // each only stopping at ITS OWN quote character.
  const metaCsp =
    metaTag?.match(/content="([^"]*)"/i)?.[1] ??
    metaTag?.match(/content='([^']*)'/i)?.[1] ??
    "";
  return combinedPolicy([...headerCsp.split(","), metaCsp]);
}

/**
 * Cookie parsing helpers.
 */
export function getSetCookies(headers: Headers): string[] {
  // `Headers.getSetCookie()` is the standard API and the DOM types declare it,
  // so no cast is needed to call it. The fallback stays for a test double or
  // an older runtime whose Headers object lacks the method.
  if (typeof headers.getSetCookie === "function") {
    return headers.getSetCookie();
  }
  const all: string[] = [];
  headers.forEach((value, key) => {
    if (key.toLowerCase() === "set-cookie") all.push(value);
  });
  return all;
}

/** What an attribute of a cookie is set to. A value can hold `path=` itself. */
export function attributeOf(
  cookie: string,
  attribute: string,
): string | undefined {
  return cookie
    .split(";")
    .slice(1)
    .map((part) => part.split("="))
    .findLast(([name]) => name.trim().toLowerCase() === attribute)?.[1]
    ?.trim();
}

/** Whether the header takes the cookie away instead of setting it. */
export function isRemovedCookie(cookie: string): boolean {
  const maxAge = attributeOf(cookie, "max-age");
  if (maxAge) return Number(maxAge) <= 0;
  return Date.parse(attributeOf(cookie, "expires") ?? "") < Date.now();
}

export function parseCookieName(cookie: string): string {
  return cookie.split("=")[0]?.trim() ?? "";
}

/**
 * True when a single Set-Cookie string carries the given attribute
 * (e.g. "Secure", "HttpOnly", "SameSite"). Splits on ';' and matches the
 * attribute TOKEN, skipping the leading name=value segment -- a naive
 * `cookie.includes("secure")` treats `sid=x; Domain=secure.example.com` (the
 * word "secure" is in the domain) or a `__Secure-`/`session` NAME as having the
 * flag, which silently suppressed missing-Secure/HttpOnly/SameSite findings on
 * real session cookies. Matches both boolean flags ("secure") and valued
 * attributes ("samesite=lax").
 */
export function cookieHasAttribute(cookie: string, attribute: string): boolean {
  const attr = attribute.toLowerCase();
  const parts = cookie.split(";").slice(1); // drop name=value; keep attributes
  for (const part of parts) {
    const token = part.trim().toLowerCase();
    if (token === attr || token.startsWith(`${attr}=`)) return true;
  }
  return false;
}

/**
 * SameSite=None without Secure is its own finding, rated high, so the checks
 * for a missing Secure leave such a cookie to it.
 */
export function isSameSiteNone(setCookie: string): boolean {
  return setCookie
    .split(";")
    .slice(1)
    .some((part) => part.trim().toLowerCase() === "samesite=none");
}

/**
 * Whether the text in front of a match reads as documentation, so the match is
 * a sample and not the site's own. "Documentation" in a menu link, "Example" in
 * the page title and a host like www.example.com say nothing about what
 * follows them, so those words do not count.
 */
export function readsLikeDocs(before: string): boolean {
  if (/<code|<pre|```/i.test(before)) return true;
  const words = before.split(
    /<\/(?:a|button|head|nav|option|script|title)\s*>/i,
  );
  return /example(?!\.[a-z])|documentation/i.test(words[words.length - 1]);
}

export type EvidenceFn = (
  url: string,
  headers: Headers,
  body: string,
) => string | null;

const SHORT_WORD = /^(?:api|app|env|get|set|key|my|pay|pal|the|to|url|use)$/i;

/** Letters that can be said aloud: a vowel, and no pile of consonants. */
const SAYABLE =
  /^(?=.{4})(?=.*[aeiouy])(?!.*[jqxz][^aeiouy])(?!.*[^aeiouysn]{4})(?!.*[^aeiouy]{5})/i;

/**
 * Whether a value reads as words rather than as a key: an identifier, a slug,
 * a sentence telling the reader what to paste, or one character repeated.
 *
 * shortcut: about 1 random 20-character value in 2,500 still reads as words,
 * and almost none at 32; weigh the words against a list if a key is missed.
 */
export function readsAsWords(value: string): boolean {
  if (/^(.)\1*$/.test(value)) return true;
  const parts = value.split(
    /[-_.:@]+|(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/,
  );
  let inWords = 0;
  let total = 0;
  for (const part of parts) {
    if (!/^\d{0,3}(?:[A-Z]?[a-z]+|[A-Z]*)\d{0,3}$/.test(part)) return false;
    const letters = part.replace(/\d/g, "");
    total += part.length;
    if (SAYABLE.test(letters) || SHORT_WORD.test(letters))
      inWords += part.length;
  }
  return inWords >= total * 0.7;
}

/** Keys on a keyboard in order, and one character eight times over. */
const FILLER_RUN =
  /01234567|12345678|87654321|abcdefgh|a1b2c3d4|deadbeef|(.)\1{7}/i;

/** Whether a value only shows what a key looks like, by its words or its filler. */
export function isFillerValue(value: string): boolean {
  return FILLER_RUN.test(value) || readsAsWords(value);
}

/** Tags a documentation or tutorial page uses to render example code as
 *  literal text. */
const DOC_BLOCK_TAGS = ["code", "pre", "kbd", "samp"] as const;

/**
 * Strip `<script>` and code/example regions (`<code>`, `<pre>`, `<kbd>`,
 * `<samp>`, `<template>`) from a response body for regex matching.
 *
 * Does NOT strip `<style>` or HTML comments, because secrets/PII detectors
 * intentionally still scan those regions (e.g. a leaked token left in an
 * HTML comment is a real finding). It DOES strip `<code>/<pre>/<kbd>/<samp>`
 * so that documentation pages showing example payloads, IPs, or credit-card
 * numbers as sample text don't self-trigger the same detectors.
 *
 * The result is never treated as sanitized HTML or rendered anywhere, so an
 * incomplete strip changes detection accuracy, not security.
 */
export const stripExampleContent = remembered("no-examples", 1, (input) =>
  stripTagElements(stripTagElements(input, ["script"]), [
    ...DOC_BLOCK_TAGS,
    "template",
  ]),
);

/**
 * Strip documentation/example rendering regions (`<code>`, `<pre>`, `<kbd>`,
 * `<samp>`) from a response body, WITHOUT touching `<script>` content.
 *
 * Distinct from `stripExampleContent` above: that helper also removes
 * `<script>` blocks, which is wrong for detectors that specifically need
 * to inspect real inline script content (e.g. vibe-code.ts's patterns look
 * for eval(), SQL string concatenation, etc. inside actual <script> tags,
 * not inside a documentation page's <pre> block). This helper only removes
 * the tags a documentation/tutorial page uses to display example code as
 * text, so a page that *talks about* a vulnerable pattern -- this
 * product's own /docs pages included, which render every check's
 * `codeExamples` as literal "Bad (AI-generated)" snippets -- doesn't
 * self-trigger a detector meant to catch the pattern actually shipped in a
 * site's live script.
 */
export function stripDocBlocks(input: string): string {
  return stripTagElements(input, DOC_BLOCK_TAGS);
}

/**
 * `stripDocBlocks` memoised on the body it was last given.
 *
 * Three detector modules (api.ts, supply-chain.ts, vibe-code.ts) wrap EVERY
 * detector they export in a `stripDocBlocks(body)` call, which is roughly 150
 * strips of the same body per scan. Making the strip linear (see
 * `stripTagElements`) fixes the shape of the cost but not the multiplier: 150
 * linear strips of a 1 MB body is still 150 MB of copying that produces the
 * same string every time. The engine hands every detector the same body
 * string object, so a one-entry memo collapses all of it to one strip per
 * scan, across all three modules rather than one each.
 *
 * It holds one body (the 1 MB execute-scan caps at, at most) until the next
 * scan replaces it. That is deliberate and is the whole mechanism: the entry
 * has to outlive the individual detector call to be worth anything.
 */
let lastStripInput: string | null = null;
let lastStripOutput = "";

/**
 * Wrap a raw detector map so every detector sees the body with
 * documentation/example regions already removed, stripping ONCE per body
 * rather than once per detector.
 */
export function withDocBlocksStripped(
  raw: Record<string, EvidenceFn>,
): Record<string, EvidenceFn> {
  return Object.fromEntries(
    Object.entries(raw).map(([id, fn]) => [
      id,
      ((url, headers, body) => {
        if (body !== lastStripInput) {
          lastStripOutput = stripDocBlocks(body);
          lastStripInput = body;
        }
        return fn(url, headers, lastStripOutput);
      }) as EvidenceFn,
    ]),
  );
}

/**
 * Where a DOCTYPE with an internal subset is followed by an external entity
 * declaration (`<!ENTITY ... SYSTEM|PUBLIC`) that is not a part of the
 * document itself, or -1.
 *
 * This was `/<!DOCTYPE[^>]{0,2000}\[[\s\S]*?<!ENTITY[^>]{0,2000}(?:SYSTEM|PUBLIC)/i`
 * in two checks, and the lazy bridge rescanned the rest of the document from
 * every DOCTYPE: a page of `<!DOCTYPE x [` repeated took five seconds at
 * 64 KB. The earliest DOCTYPE leaves the most room for an entity after it, so
 * one DOCTYPE search and one entity search from its end decide it.
 */
export function externalEntityDeclarationAt(body: string): number {
  const doctype = /<!DOCTYPE[^>[]{0,2000}\[/i.exec(body);
  if (!doctype) return -1;
  // SYSTEM or PUBLIC right after the name: "Public domain" is an entity's text.
  const entity =
    /<!ENTITY\s{1,50}(?:%\s{1,50})?[^\s"'>]{1,200}\s{1,50}(?:SYSTEM|PUBLIC)\b/gi;
  entity.lastIndex = doctype.index + doctype[0].length;
  while (entity.exec(body))
    if (!OWN_PART.test(body.slice(entity.lastIndex, entity.lastIndex + 300)))
      return doctype.index;
  return -1;
}

/**
 * What an entity names when it brings in nothing from outside: a published
 * character set, or a file beside the document, as a book in chapters does.
 */
const OWN_PART =
  /^\s{1,50}["'](?:[-+]\/\/(?:W3C|OASIS)\/\/ENTITIES\b|(?![a-z][a-z0-9+.-]*:|[/\\%]|\.\.)[^"'<>]{1,200}["'](?:\s{1,50}NDATA\s{1,50}\w{1,50})?\s{0,50}>)/i;

/**
 * A `<script>` element that holds data rather than code.
 *
 * JSON-LD is structured metadata a search engine reads, and a site's own
 * description text routinely ends up inside it. Speculation rules are a JSON
 * document too. Neither is source the site executes.
 */
const DATA_SCRIPT_TYPE_VALUE =
  /^\s*(?:application\/(?:ld\+)?json|speculationrules|text\/template|text\/x-template)\s*$/i;

/**
 * Whether a `<script>` opening tag's inline content is what the browser runs.
 *
 * Read from the parsed attributes, not a pattern over the tag. A pattern for
 * `type=...json` also matched `data-type="application/json"`, and one for
 * `src=` also matched `data-src=`, and either made the engine skip a script
 * the browser executes.
 */
function scriptTagRunsInlineCode(openingTag: string): boolean {
  const attrs = startTagAttributes(openingTag);
  if ("src" in attrs) return false;
  return !(attrs.type && DATA_SCRIPT_TYPE_VALUE.test(attrs.type));
}

/**
 * Whether an inline script, given its `type` attribute and its content, is
 * source the site wrote, by the same rules {@link extractScriptContents}
 * applies. For callers that have already parsed the element.
 */
export function isAuthoredInlineScript(
  type: string | null,
  content: string,
): boolean {
  if (type && DATA_SCRIPT_TYPE_VALUE.test(type)) return false;
  return isAuthoredScriptContent(content);
}

/**
 * Every authored inline `<script>` element in a response body.
 *
 * "Authored" is the whole point, and it is what this used to get wrong. It was
 * a bare tagElementContents(input, ["script"]), so three kinds of non-source
 * reached every detector that called it.
 *
 * Next.js streams a server-rendered page back as RSC flight data through
 * self.__next_f.push(...), which carries the page's own prose serialized as a
 * JavaScript string literal. Any page that so much as mentions eval( in a
 * paragraph therefore contains eval( inside a <script> tag, and roughly twenty
 * detectors read that as the site calling eval. This product's own check
 * reference pages are the clearest case, since their entire purpose is to
 * quote dangerous code, but it applies to every documentation page, security
 * blog and framework tutorial on the internet: writing about a vulnerability
 * scored as having one.
 *
 * Cloudflare's __CF$cv$params bootstrap is injected at the edge after the
 * origin has already responded, so the site owner did not write it and cannot
 * remove it from application code.
 *
 * checks/code.ts has carried exactly this filter privately, as
 * inlineScriptContent, since those false positives were first traced there.
 * Everything else calling this helper was still reading flight payloads as
 * authored script, which is the shape of bug this codebase keeps finding: one
 * file fixed, its siblings left on the old behaviour.
 */
export const extractScriptContents = remembered(
  "scripts",
  2,
  // Wrapped, not passed bare: filter would hand the index in as `truncated`.
  // tagElementContents only returns closed elements, so none is truncated.
  (input): readonly string[] =>
    tagElementContents(input, ["script"], scriptTagRunsInlineCode).filter(
      (content) => isAuthoredScriptContent(content),
    ),
);

/**
 * Both exclusions below recognise the whole script, never a marker inside it.
 * They used to be a substring test for `self.__next_f.push(` or
 * `__CF$cv$params` anywhere in the content, so one comment line naming either
 * one hid a script's document.write or eval from every code check.
 */
function isAuthoredScriptContent(content: string, truncated = false): boolean {
  return (
    !isFlightPayload(content, truncated) && !isCloudflareBootstrap(content)
  );
}

const FLIGHT_PUSH_PREFIXES = [
  "self.__next_f.push(",
  "(self.__next_f=self.__next_f||[]).push(",
];

/**
 * A Next.js flight-data script: nothing but `self.__next_f.push(...)` calls,
 * each passing one JSON array. Next serializes every chunk with
 * JSON.stringify, so any code added to the script stops the argument parsing.
 *
 * `truncated` is a script whose closing tag never arrived, which is what the
 * scanner's body cap leaves at the end of a page bigger than it reads. Its
 * last statement is cut mid-string and can never parse, so a flight payload
 * cut there used to be read as authored code: the self-scan of /checks
 * reported eval() in our own client script, because the cut happened to land
 * just after a check title that says "eval() usage". For a truncated script
 * the last statement only has to open the way a push does; every complete
 * statement before it still has to parse, so code in front of the cut is
 * still code.
 */
function isFlightPayload(content: string, truncated = false): boolean {
  if (!content.includes("__next_f")) return false;
  const statements = content.trim().split(/;\s*(?=\(?self\.__next_f\b)/);
  return statements.every((raw, index) => {
    const statement = raw.trim().replace(/;$/, "");
    const prefix = FLIGHT_PUSH_PREFIXES.find((p) => statement.startsWith(p));
    if (!prefix) return false;
    if (truncated && index === statements.length - 1)
      return statement.slice(prefix.length).trimStart().startsWith("[");
    if (!statement.endsWith(")")) return false;
    try {
      return Array.isArray(JSON.parse(statement.slice(prefix.length, -1)));
    } catch {
      return false;
    }
  });
}

/** Every word Cloudflare's challenge-platform bootstraps are written with. */
const CLOUDFLARE_BOOTSTRAP_WORDS = new Set([
  "__CF$cv$params",
  "_cpo",
  "a",
  "absolute",
  "addEventListener",
  "appendChild",
  "b",
  "body",
  "border",
  "c",
  "contentDocument",
  "contentWindow",
  "createElement",
  "d",
  "document",
  "DOMContentLoaded",
  "e",
  "else",
  "function",
  "getElementsByTagName",
  "head",
  "height",
  "hidden",
  "if",
  "iframe",
  "innerHTML",
  "left",
  "loading",
  "none",
  "onreadystatechange",
  "position",
  "readyState",
  "script",
  "src",
  "style",
  "top",
  "var",
  "visibility",
  "width",
  "window",
]);

/**
 * Cloudflare's bot-detection bootstrap, which Cloudflare injects at the edge
 * after the origin responds. Its per-request values are removed, and what is
 * left has to be written entirely in the words the bootstrap uses, so a script
 * that also calls eval, write or location is the site's own.
 */
function isCloudflareBootstrap(content: string): boolean {
  if (
    content.length > 3000 ||
    !content.includes("__CF$cv$params") ||
    !content.includes("/cdn-cgi/challenge-platform/")
  ) {
    return false;
  }
  const words = content
    .replace(/\b[rtm]\s*:\s*'[\w+/=.-]*'/g, "")
    .replace(/\bnonce\s*=\s*'[\w+/=-]*'/g, "")
    .replace(/'\/cdn-cgi\/challenge-platform\/[\w/.-]*'/g, "")
    .match(/[A-Za-z_$][\w$]*/g);
  return (words ?? []).every((w) => CLOUDFLARE_BOOTSTRAP_WORDS.has(w));
}

/**
 * Attributes whose value is written for a reader rather than a browser to
 * act on. `data-src` and `data-href` are exempt because lazy loaders put a
 * real URL there. `value` is included: on a form it is prefilled text.
 */
const PROSE_ATTRIBUTE =
  /(\s)(title|alt|placeholder|content|label|summary|value|aria-[\w-]+|data-(?!src\b|href\b)[\w-]+)(\s*=\s*)("[^"]*"|'[^']*'|[^\s"'>]+)/gi;

/** Regions whose content is displayed as text: examples, and form text. */
const TEXT_REGION_TAGS = [...DOC_BLOCK_TAGS, "template", "textarea"] as const;

function isTagStartCode(code: number): boolean {
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 47 || // `</`
    code === 33 // `<!doctype`
  );
}

/**
 * A page reduced to what a browser would execute or act on: every tag with
 * its behavioural attributes, authored inline scripts and style blocks, and
 * nothing written for a reader.
 *
 * Detectors that look for a code pattern (eval(, document.write(, an HMAC
 * compared with ===, a PHP create_function() call) used to search the whole
 * response, so they matched the pattern wherever it was written down. On a
 * page ABOUT that pattern it is written down everywhere: in the headings, the
 * paragraphs, link text, a `data-*` attribute used for filtering, the page's
 * meta description, and, on a Next.js site, a second time inside the flight
 * payload that carries the page's text to the client. Stripping `<pre>` and
 * `<code>` removed only the examples. Measured on this product's own public
 * pages, over 120 checks still fired, a dozen of them at critical, on pages
 * that contain no script of their own at all, and every security blog,
 * documentation site and OWASP cheat sheet on the internet reads the same way.
 *
 * What is removed: text between tags, HTML comments, the example and text
 * regions (pre, code, kbd, samp, template, textarea), script elements that
 * hold data or somebody else's code (JSON-LD, speculation rules, templates,
 * Next.js flight payloads, Cloudflare's edge bootstrap), and the values of
 * prose attributes (title, alt, placeholder, content, label, value, aria-*,
 * data-*). What is kept, unchanged: every tag and its remaining attributes,
 * which is where inline event handlers, javascript: URLs, form actions and
 * script sources live, authored inline script, and style.
 *
 * A response that is not markup (a JavaScript file, JSON, a served source
 * file) is returned as it is, because all of it is the code.
 *
 * Detectors that need page text (error pages, stack traces, debug output,
 * secrets printed into the page) must NOT read this view: for them the text is
 * the evidence. Each module states which of its detectors those are.
 *
 * One forward pass whose cursors never move back, the same rule as
 * checks/_tag-scan.ts, so a hostile page costs linear time.
 */
export function stripProse(body: string): string {
  return proseView(body);
}

// On an article three texts take turns: the page, the page without its
// examples, and what the server printed.
const proseView = remembered("prose", 3, (body) => buildProseView(body));

/** og:type article, or a schema.org article type in the page's JSON-LD. */
const DECLARES_ARTICLE =
  /<meta\b[^>]{0,200}\bcontent=["']article["']|"@type"\s{0,5}:\s{0,5}\[?\s{0,5}"(?:Article|TechArticle|BlogPosting|NewsArticle)"/i;
const declaresArticle = remembered("article", 3, (body) =>
  DECLARES_ARTICLE.test(body),
);

/**
 * {@link stripProse}, but only for a page that declares itself an article: its
 * text is about the thing, and only its scripts and markup can be the thing.
 * Any other page is returned as it is, because there the text is evidence.
 */
export function stripArticleProse(body: string): string {
  return declaresArticle(body) ? stripProse(body) : body;
}

/**
 * What the server itself printed: the page without its scripts, without the
 * code it shows, and on an article without its sentences. A bare <pre> stays,
 * because that is where servers put a stack trace.
 */
export const printedByServer = remembered("printed", 1, (body) => {
  const printed = stripTagElements(body, [
    "script",
    "style",
    "code",
    "kbd",
    "samp",
  ]);
  // Asked of the whole page: the JSON-LD that says so is a script.
  return declaresArticle(body) ? stripProse(printed) : printed;
});

/**
 * On a page that declares itself an article, the body without what it quotes
 * (<code>, <blockquote>): an error message in there is the subject of a post,
 * not an error this site raised. <pre> stays, because real traces use it.
 */
export function stripArticleQuotes(body: string): string {
  return declaresArticle(body)
    ? stripTagElements(body, ["code", "blockquote"])
    : body;
}

/**
 * The body with a service worker's own request renamed. In a worker `request`
 * is the browser's Request object, so fetching its URL is not a server
 * fetching an address a visitor picked.
 */
export function withoutWorkerRequests(body: string): string {
  return /addEventListener\s*\(\s*["']fetch["']|\bcaches\.(?:open|match)\b/.test(
    body,
  )
    ? body.replace(
        /\b(?:event|evt|e)\.request\b|\brequest\.(?:url|clone)\b/g,
        "swFetch",
      )
    : body;
}

const HTML_ELEMENT_START =
  /^<(?:!doctype\s+html|html|head|body|meta|link|script|style|title|base|noscript|div|span|p|a|main|section|article|header|footer|nav|aside|form|input|button|table|ul|ol|li|img|svg|iframe|h[1-6]|br|hr|pre|code|template)\b/i;

/**
 * An HTML document or fragment: optional whitespace and comments, then an
 * HTML element. XML is not, however much it looks like markup: a served
 * pom.xml, WSDL or sitemap carries its evidence in text nodes, and the prose
 * view would drop exactly that.
 *
 * Written as a loop rather than one regex. The regex it replaced wrapped a
 * lazy comment body in a repeated group, and a comment body can itself
 * contain "-->", so a page opening with a run of comments and then no
 * element had exponentially many ways to fail: 22 comments took 117ms and
 * each two more quadrupled it, on a body the scanned site controls. Each
 * comment here is skipped with one indexOf, so the cost is linear.
 */
function looksLikeHtml(head: string): boolean {
  let i = 0;
  for (;;) {
    while (i < head.length && /\s/.test(head[i])) i++;
    if (!head.startsWith("<!--", i)) break;
    const end = head.indexOf("-->", i + 4);
    if (end === -1) return false;
    i = end + 3;
  }
  return HTML_ELEMENT_START.test(head.slice(i, i + 64));
}

function buildProseView(body: string): string {
  if (!body || !looksLikeHtml(body.slice(0, 4096))) return body;
  const input = stripTagElements(body, TEXT_REGION_TAGS);
  const out: string[] = [];
  const closers: Record<string, RegExp> = {
    script: /<\/script\s*>/gi,
    style: /<\/style\s*>/gi,
  };
  let i = 0;
  let gt = -1;

  while (i < input.length) {
    const lt = input.indexOf("<", i);
    if (lt === -1) break;
    if (input.startsWith("<!--", lt)) {
      const end = input.indexOf("-->", lt + 4);
      if (end === -1) break;
      i = end + 3;
      continue;
    }
    if (!isTagStartCode(input.charCodeAt(lt + 1))) {
      i = lt + 1;
      continue;
    }
    if (gt <= lt) {
      gt = input.indexOf(">", lt);
      if (gt === -1) break;
    }
    const tag = input.slice(lt, gt + 1);
    i = gt + 1;

    const raw = /^<(script|style)\b/i.exec(tag);
    if (raw) {
      const name = raw[1].toLowerCase();
      const closer = closers[name];
      closer.lastIndex = i;
      const close = closer.exec(input);
      const contentEnd = close ? close.index : input.length;
      const content = input.slice(i, contentEnd);
      i = close ? close.index + close[0].length : input.length;
      // One piece per element, so the element reads exactly as it was served.
      if (name === "style") {
        out.push(`${tag}${content}</style>`);
      } else if ("src" in startTagAttributes(tag)) {
        out.push(`${tag}</script>`);
      } else if (
        scriptTagRunsInlineCode(tag) &&
        isAuthoredScriptContent(content, !close)
      ) {
        out.push(`${tag}${content}</script>`);
      }
      continue;
    }

    PROSE_ATTRIBUTE.lastIndex = 0;
    out.push(
      tag.includes("=") ? tag.replace(PROSE_ATTRIBUTE, '$1$2$3""') : tag,
    );
  }

  return out.join("\n");
}

/**
 * Wrap a raw detector map so every detector sees {@link stripProse}'s view of
 * the body, computed once per body however many detectors read it: the view
 * is memoised on the body, the same way {@link withDocBlocksStripped} is.
 */
export function withProseStripped(
  raw: Record<string, EvidenceFn>,
): Record<string, EvidenceFn> {
  return Object.fromEntries(
    Object.entries(raw).map(([id, fn]) => [
      id,
      ((url, headers, body) =>
        fn(url, headers, stripProse(body))) as EvidenceFn,
    ]),
  );
}

interface ExampleJudge {
  body: string;
  /** The page with example blocks and flight payloads removed. */
  outside: string;
  /** Example block text, with the entities a renderer escapes decoded. */
  examples: string;
  /** Next.js flight payload script text. */
  payload: string;
}
let lastJudge: ExampleJudge | null = null;

function exampleJudge(body: string): ExampleJudge {
  if (lastJudge?.body === body) return lastJudge;
  const payloadScripts = tagElementContents(body, ["script"]).filter((c) =>
    /self\.__next_f\.push\s*\(/.test(c),
  );
  let withoutPayload = body;
  for (const p of payloadScripts)
    withoutPayload = withoutText(withoutPayload, p);
  lastJudge = {
    body,
    outside: stripDocBlocks(withoutPayload),
    examples: tagElementContents(body, DOC_BLOCK_TAGS)
      .join("\n")
      .replace(/&quot;/g, '"')
      .replace(/&#x27;|&#39;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&"),
    payload: payloadScripts.join("\n"),
  };
  return lastJudge;
}

/**
 * Whether a secret-shaped string matched somewhere in `body` is being shown as
 * an example rather than leaked.
 *
 * Shown anywhere outside <code>, <pre>, <kbd> and <samp>, it is a finding.
 * Inside only those, it is an example. The case that needed this helper is
 * the third place a Next.js page carries text: the flight payload, which
 * repeats every code example as a JSON string literal. Its copy sat outside
 * the example blocks, so a connection string shown in a setup guide was
 * reported as a critical leak. A value found only in the payload is therefore
 * an example when the same value, up to the first JSON escape, is in an
 * example block, and a finding otherwise, because a server component passing
 * a secret to a client component puts it in the payload and nowhere else.
 */
export function isDemonstratedExample(body: string, match: string): boolean {
  const judge = exampleJudge(body);
  if (indexOfText(judge.outside, match) !== -1) return false;
  if (indexOfText(judge.payload, match) === -1) return true;
  const core = match.split("\\")[0];
  return core.length >= 8 && indexOfText(judge.examples, core) !== -1;
}

/**
 * Detect whether the response body belongs to a SPA framework page.
 *
 * Used to suppress body-regex detectors that would over-fire on
 * framework-emitted JS or hydration markup.
 */
export function isFrameworkPage(body: string): boolean {
  return (
    body.includes("__NEXT_DATA__") ||
    body.includes("__nuxt") ||
    body.includes("/_next/") ||
    body.includes("/_nuxt/") ||
    body.includes("__REACT") ||
    body.includes("data-reactroot") ||
    body.includes("ng-version") ||
    body.includes('id="__svelte')
  );
}

/**
 * A Node/V8 stack frame the way a trace prints it, one frame per line: after
 * a real newline, JSON's \n, a <br> (Express's error page, which also turns
 * the indent into &nbsp;), or as an indented string in a JSON array, the way
 * Lambda returns its trace. Quoted inside a sentence ("frames such as
 * "at handler (/app/x.js:1:2)"") it is an example, not the page's own trace.
 * The three checks that report a Node trace in a response share this rule,
 * and stack-frame-container-path in packs/error-disclosure.ts applies the same
 * line rule to its frames. The match starts at "at", for the excerpt, and the
 * line rule is read after it: looking back from every character of the page
 * costs twenty times the search for the word.
 */
export const NODE_STACK_FRAME =
  /at(?<=(?:(?:^|\\n|<br\s{0,3}\/?>)(?:[ \t]|&nbsp;|&#160;){0,40}|"[ \t]{1,40})at)\s{1,3}(?:[^\n()"]{1,300}?\s\()?(?:file:\/\/)?[^\s()"<>]{1,500}\.(?:[cm]?[jt]s|[jt]sx):\d{1,6}:\d{1,6}/m;

/**
 * Werkzeug's debugger page, by what it serves rather than what it is called:
 * the ?__debugger__=yes&cmd=resource links it loads its stylesheet and script
 * from, or the script that sets EVALEX and SECRET. Both are on the traceback
 * page and on /console. "Werkzeug Debugger" is how every page about the
 * debugger reads. Match it against stripProse's view, so neither counts
 * quoted in prose or a code block.
 */
export const WERKZEUG_DEBUGGER_MARKUP =
  /[?&](?:amp;)?__debugger__=yes&(?:amp;)?cmd=resource\b|\bEVALEX\s*=\s*(?:true|false)\b[^<]{0,300}\bSECRET\s*=\s*["']/;

/**
 * Redact a secret value to `prefix****suffix` shape, preserving only
 * the first `prefixLen` and last `suffixLen` characters. Used by
 * secret-detection checks so scan logs and the `evidence` field never
 * contain the full secret.
 */
export function redactSecret(
  value: string,
  prefixLen = 4,
  suffixLen = 4,
): string {
  if (value.length <= prefixLen + suffixLen + 4) {
    return value.slice(0, 2) + "****";
  }
  return (
    value.slice(0, prefixLen) + "****" + value.slice(value.length - suffixLen)
  );
}

/**
 * Shannon entropy in bits per character. Higher means the characters are
 * closer to uniformly random, which is the shape of generated credential
 * material rather than prose, identifiers or file paths.
 */
export function shannonEntropy(value: string): number {
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / value.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

/**
 * A long-lived AWS access key ID: AKIA and sixteen base32 characters (A-Z and
 * 2-7, never 0, 1, 8 or 9), standing on its own rather than inside a longer
 * run.
 *
 * Every AWS detector used to match `AKIA[0-9A-Z]{16}` anywhere at all, which
 * is also what twenty characters out of the middle of a base64 blob look like.
 * An inlined font or image is mostly zero bytes, zero bytes encode as runs of
 * A and Q, and "AKIA" turns up in them. A scan reported a critical leaked AWS
 * key with the evidence `AKIAAJQA****AKQA`, which is that shape exactly, and
 * then a second critical for the "secret key" beside it, which the pairing
 * check found in the next forty characters of the same run. The boundaries
 * rule out the blob: a base64 run never has a non-base64 character on both
 * sides of twenty characters. The alphabet and the entropy floor (3.0, the
 * floor gitleaks uses for this format) rule out what the boundaries let
 * through.
 */
export const AWS_ACCESS_KEY_ID_SOURCE = String.raw`(?<![A-Za-z0-9+/])AKIA[A-Z2-7]{16}(?![A-Za-z0-9+/=])`;

/** Whether a match of AWS_ACCESS_KEY_ID_SOURCE is a key rather than a filler. */
export function isPlausibleAwsAccessKeyId(id: string): boolean {
  return !id.includes("EXAMPLE") && shannonEntropy(id) >= 3;
}

/** Every distinct plausible AWS access key ID in the text, examples excluded. */
export function findAwsAccessKeyIds(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(new RegExp(AWS_ACCESS_KEY_ID_SOURCE, "g"))) {
    if (isPlausibleAwsAccessKeyId(m[0])) found.add(m[0]);
  }
  return [...found];
}

const DATABASE_LOGIN =
  /:\/\/([^\s"'<>:/]{0,256}):([^\s"'<>@]{1,512})@([^\s"'<>]+)/;
const PLACEHOLDER_PASSWORD =
  /^(?:[{<$[*]|%[A-Z_]+%$|&lt;|x{3}|your|my[-_]?(?:secret[-_]?)?(?:password|pw)$|pass(?:word|wd)$)/i;
const LOOPBACK = /^(?:localhost|127\.0\.0\.1|\[::1\])(?![\w.-])/i;

/** Whether the password a guide or a template shows is a blank to fill in. */
export function isPlaceholderPassword(password: string): boolean {
  return PLACEHOLDER_PASSWORD.test(password);
}

// Words/phrases the "hardcoded-credentials" patterns below routinely
// capture as the "value" side of `password: "..."` / `admin: "..."` that
// are UI copy or React/Vue form-state initializers, not an actual secret --
// e.g. useState({ password: "" }), a translations blob's "password":
// "Password", or a role dropdown's { role: "admin" }. Checked
// case-insensitively against the trimmed captured value.
const CREDENTIAL_VALUE_PLACEHOLDERS = new Set([
  "password",
  "passwd",
  "pwd",
  "admin",
  "root",
  "username",
  "user",
  "email",
  "text",
  "string",
  "true",
  "false",
  "null",
  "undefined",
  "your password",
  "enter password",
  "enter your password",
  "confirm password",
  "new password",
  "old password",
  "current password",
  // Form/DOM vocabulary that lands on the value side of `password: "..."`
  // in field descriptors and validation schemas.
  "input",
  "hidden",
  "field",
  "label",
  "value",
  "required",
  "optional",
  "number",
  "boolean",
  "object",
  "array",
]);

/**
 * Whether a value captured by the hardcoded-credentials patterns actually
 * looks like a real, live secret rather than a placeholder/UI-copy string.
 * A real credential is a single opaque token: non-empty, no spaces (UI
 * copy like "Enter your password" always has spaces; a real password
 * rarely does, and even one that legitimately contains a space is
 * indistinguishable from copy here, so excluding it trades a rare miss for
 * a common false positive), and not a template-interpolation placeholder
 * (`{{password}}`, `${password}`) left in a framework template.
 *
 * Two further shapes were added after this check reached a 0-confirmed /
 * all-false-positive record at "critical" severity:
 *
 *  - A route, URL, selector or data URI (`/account/password`, `#password`,
 *    `https://…/reset`). These have no spaces and pass every other rule, but
 *    a link target is not a credential.
 *  - A capitalised, purely alphabetic word. That is the shape of UI copy and
 *    of an i18n bundle's translated label ("Password", "Passwort",
 *    "Contraseña", "Senha"), never of a secret anyone typed into source.
 *    Lower-case dictionary words are deliberately still allowed through:
 *    "changeme", "hunter", "secret" are real hard-coded passwords.
 */
export function isPlausibleCredentialValue(value: string): boolean {
  const v = value.trim();
  if (v.length < 4) return false;
  if (/\s/.test(v)) return false;
  if (/^[*•.]+$/.test(v)) return false; // masked-input placeholder dots
  if (/^\{\{.*\}\}$|^\$\{.*\}$|^%[sd]$/.test(v)) return false;
  if (/^(?:[a-z][a-z0-9+.-]*:|[./#]|\.\.?\/)/i.test(v)) return false; // URL / path / selector
  if (/^\p{Lu}\p{L}*$/u.test(v)) return false; // "Password", "Contraseña"
  // A form rule: "required|min:8".
  if (/\b(?:required|nullable|min|max)[:|]/i.test(v)) return false;
  // ArkType's: "string>=8", "8<=string<=64", "string.trim".
  if (/^string[<>.|?[]/.test(v) || /[<>]=?string\b/.test(v)) return false;
  return !CREDENTIAL_VALUE_PLACEHOLDERS.has(v.toLowerCase());
}

/** Whether a database address carries a login somebody could use. */
export function holdsDatabaseLogin(address: string): boolean {
  // ${DB_USER:-shop} stands for a setting, or for what follows the dash.
  const m = DATABASE_LOGIN.exec(
    address
      .replace(/\$\{\w{1,60}:?-([^{}]{1,200})\}/g, "$1")
      .replace(/\$\{[^{}]{1,300}\}/g, "${SETTING}"),
  );
  if (!m) return false;
  const [, user, password, host] = m;
  // redis://localhost:6379/0 with an @ further on: a port, not a password.
  if (/^\d{1,5}\//.test(password) || isPlaceholderPassword(password))
    return false;
  // postgres:postgres on the developer's own machine opens nothing.
  return !(user === password && LOOPBACK.test(host));
}

/**
 * Whether a value could be an AWS secret access key: exactly forty characters
 * of unpadded base64 (thirty random bytes), so it mixes upper case, lower case
 * and digits and has the entropy of random data. A 40-character SHA-1 has no
 * upper case, and a path or a slug has neither the mix nor the entropy.
 */
export function isPlausibleAwsSecretKey(value: string): boolean {
  return (
    /^[A-Za-z0-9+/]{40}$/.test(value) &&
    /[a-z]/.test(value) &&
    /[A-Z]/.test(value) &&
    /[0-9]/.test(value) &&
    !value.includes("EXAMPLE") &&
    shannonEntropy(value) >= 4.3
  );
}

/**
 * An AWS secret access key in the text: a plausible key assigned to a label
 * that names it (`aws_secret_access_key`, `secretAccessKey`), or a plausible
 * key within 200 characters after a plausible access key ID, which is how the
 * two are written when passed positionally.
 */
export function findAwsSecretKey(text: string): string | null {
  for (const m of text.matchAll(
    /(?:aws)?[_-]?secret[_-]?access[_-]?key["']?\s*[:=]\s*["']?([A-Za-z0-9+/]{40})(?![A-Za-z0-9+/=])/gi,
  )) {
    if (isPlausibleAwsSecretKey(m[1])) return m[1];
  }
  for (const id of findAwsAccessKeyIds(text)) {
    for (let at = text.indexOf(id); at !== -1; at = text.indexOf(id, at + 1)) {
      // A key starting within 200 characters ends by 240, so the 241st is
      // always in the window for the lookahead to see.
      const start = at + id.length;
      const window = text.slice(start, start + 241);
      for (const m of window.matchAll(
        /(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{40}(?![A-Za-z0-9+/=])/g,
      )) {
        if (m.index > 200) break;
        if (isPlausibleAwsSecretKey(m[0])) return m[0];
      }
    }
  }
  return null;
}

/**
 * Whether the text holds a Python error as Python prints it. A source file
 * with functions of its own only writes the line down, and a guide shows it
 * coloured, or below the >>> lines someone typed.
 */
export function printsPythonTrace(body: string): boolean {
  const TRACE = "Traceback (most recent call last)";
  if (!body.includes(TRACE)) return false;
  if (!/^\s*<(?:!doctype|html)\b/i.test(body))
    return !/^(?:async def|def|class) \w{1,80}[(:]/m.test(body);
  // shortcut: the first 50 traces on a page, 3,000 characters back from each.
  let at = -1;
  for (let n = 0; n < 50; n++) {
    at = body.indexOf(TRACE, at + 1);
    if (at < 0) return false;
    const before = body.slice(Math.max(0, at - 3000), at);
    const pre = before.lastIndexOf("<pre");
    const shown =
      /<span class="g[a-z]">[ |]{0,20}$/.test(before) ||
      (pre > before.lastIndexOf("</pre>") &&
        (/(?:&gt;|>){3}|<span class="g/.test(before.slice(pre)) ||
          /class="highlight[^<>]{0,80}>\s*$/.test(before.slice(0, pre))));
    if (!shown) return true;
  }
  return false;
}
