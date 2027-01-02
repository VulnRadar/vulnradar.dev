/**
 * Code / SAST-style detectors.
 *
 * Pure regex-based detection of dangerous code patterns in inline
 * JavaScript, server-rendered HTML, and embedded source. Real SAST
 * requires AST parsing; this is a fast pre-filter that catches the
 * common sinks. Lives in its own category so the docs page can
 * present it as "code testing" instead of lumping it into headers.
 */

import {
  readsLikeDocs,
  isSameSiteNone,
  holdsDatabaseLogin,
  escapeRegExp,
  indexOfText,
  isFillerValue,
  AWS_ACCESS_KEY_ID_SOURCE,
  externalEntityDeclarationAt,
  getEffectiveCsp,
  isPlausibleAwsAccessKeyId,
  getSetCookies,
  isRemovedCookie,
  isDemonstratedExample,
  withDocBlocksStripped,
  withProseStripped,
  withoutWorkerRequests,
  type EvidenceFn as DetectFn,
  extractScriptContents,
  stripArticleProse,
  isPlaceholderPassword,
  isPlausibleCredentialValue,
} from "../_helpers";
import { isSessionLikeName } from "../cookie-names";
import { openTags, hasTagWith, stripTagElements } from "./_tag-scan";
import { plainSlashView } from "./_plain-slashes";
import { leadingHost } from "./_url-hosts";
import {
  postsToAnyOrigin,
  assignmentsOf,
  isInString,
  isPage,
  keyText,
  pickedFrom,
  rawVueBinding,
  readsInPlace,
  readsRequest,
  REQUEST_DATA,
  RUNS_ON_A_SERVER,
  UNTRUSTED_SOURCE,
  endOfStringLiteral,
  GLOBAL_EVAL,
  buildsRawMarkup,
  callsTo,
  expressionsFrom,
  isComputed,
  isInTag,
  isLiteralArgument,
  OVER_HTTP,
  withoutStrings,
  PROTO_WRITE,
  looksBundled,
  storedCredentials,
  isInComment,
  isServerCode,
  visitorValues,
  setBefore,
  MADE_HARMLESS,
  OPENS_ADDRESS,
} from "./_sinks";
import {
  discordWebhookPattern,
  isDiscordHost,
} from "@/lib/net/discord-webhook";

/**
 * The leading run of `text` up to the first line terminator, matching what a
 * regex `.` (which never crosses a line break without the `s` flag) would have
 * been able to span. Used where a wildcard gap had to be replaced by an
 * explicit bounded window, so the window keeps the old single-line scope.
 */
function splitAtLineBreak(text: string): string {
  const end = text.search(/[\n\r]/);
  return end === -1 ? text : text.slice(0, end);
}

/** A jQuery listener on the whole page, up to its arguments. */
const GLOBAL_LISTENER =
  /(?:\$|\bjQuery)\s{0,5}\(\s{0,5}(?:document(?:\.body)?|["'](?:body|html)["'])\s{0,5}\)\s{0,5}\.on\s{0,5}\(/g;

/** An object made from a request, or from a variable with a request's name. */
const SPREADS_A_REQUEST =
  /\{\s{0,20}\.\.\.(?=(?:req|request|params|query|body)\b)/gi;

/** A function that a server hands a request to. */
const ANSWERS_REQUESTS =
  /\b(?:app|router|server|fastify)\.(?:get|post|put|patch|delete|use|all|route)\s{0,5}\(|\bexport\s{1,5}(?:default\s{1,5})?(?:async\s{1,5})?function\s{1,5}(?:GET|POST|PUT|PATCH|DELETE|handler|loader|action)\b|\((?:req|request),\s{0,5}res(?:ponse)?\s{0,5}[,)]|\bres\.(?:send|json|status|render|end)\s{0,5}\(/;

/** The statement. A minifier drops the semicolon in front of a brace. */
const DEBUGGER = /(?<![\w$.-])debugger\s{0,5}(?=[;}])/g;

/**
 * The authored inline script on the page, as one string.
 *
 * This used to carry its own copy of the RSC-and-Cloudflare filter, which is
 * why every other module that wanted inline script kept reading Next.js flight
 * payloads as source: the fix lived here and nowhere else. It is in
 * extractScriptContents now, so there is one walk and one filter.
 */
function inlineScriptContent(body: string): string {
  return extractScriptContents(body).join("\n");
}

/**
 * Session-like cookies a script writes with `document.cookie =`.
 *
 * The cookie NAME is the leading string literal before `=`, so
 * `'loggedConversion=' + token` is a cookie called loggedConversion, not
 * something to do with the variable `token`. The assignment is read to the end
 * of its line, capped, which is what the SameSite test looks at too: a
 * SameSite set by some other statement does not cover this write.
 */
function sessionLikeCookieWrites(
  body: string,
): { name: string; assignment: string }[] {
  const writes: { name: string; assignment: string }[] = [];
  for (const script of extractScriptContents(body)) {
    for (const m of script.matchAll(/document\.cookie\s*=(?!=)/g)) {
      const rhs = script
        .slice(m.index + m[0].length, m.index + m[0].length + 400)
        .split(/\r?\n/, 1)[0];
      const name = /^\s*(['"`])([^'"`=;\s$]+)=/.exec(rhs)?.[2];
      // An empty value deletes the cookie, so there is nothing to steal.
      if (/^\s*['"`][^'"`=;\s$]+=\s*;/.test(rhs)) continue;
      if (name && isSessionLikeName(name))
        writes.push({ name, assignment: rhs });
    }
  }
  return writes;
}

/**
 * The arguments of the call whose `(` is at `openParen`, split on the commas
 * that sit at depth zero and outside strings, and the offset just past the
 * closing `)`. Capped, so a call that never closes cannot run to the end of a
 * megabyte body; what was read by then is returned as the argument list.
 */
function callArguments(
  src: string,
  openParen: number,
  cap = 400,
): { args: string[]; end: number } {
  const args: string[] = [];
  const limit = Math.min(src.length, openParen + 1 + cap);
  let depth = 0;
  let start = openParen + 1;
  for (let i = start; i < limit; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      // A quote that does not close (one in a comment or a regex, or a
      // string the cap cuts) is read as code rather than swallowing the rest.
      const after = endOfStringLiteral(src, i, { interpolated: true, limit });
      if (after !== -1) i = after - 1;
    } else if (c === "(" || c === "[" || c === "{") {
      depth++;
    } else if (c === ")" || c === "]" || c === "}") {
      if (depth === 0) {
        args.push(src.slice(start, i));
        return { args, end: i + 1 };
      }
      depth--;
    } else if (c === "," && depth === 0) {
      args.push(src.slice(start, i));
      start = i + 1;
    }
  }
  args.push(src.slice(start, limit));
  return { args, end: limit };
}

/** The contents of `expr` when it is one complete constant string, else null. */
function constantString(expr: string): string | null {
  const start = expr.search(/\S/);
  if (start === -1) return null;
  const end = endOfStringLiteral(expr, start);
  return end !== -1 && expr.slice(end).trim() === ""
    ? expr.slice(start + 1, end - 1)
    : null;
}

/**
 * Whether `expr` reads a browser-controlled value (UNTRUSTED_SOURCE), either
 * written in it or in the one assignment that gave a variable in it its value.
 * `var next = withReferral(href, code)` is the page's own value; one more hop
 * back is not followed, which keeps a miss quiet and a hit explainable.
 */
function readsUntrustedSource(script: string, expr: string): boolean {
  if (UNTRUSTED_SOURCE.test(expr)) return true;
  const names = new Set(expr.match(/[A-Za-z_$][\w$]*/g) ?? []);
  let checked = 0;
  for (const name of names) {
    if (++checked > 4) break;
    if (assignmentsOf(script, name).some((rhs) => UNTRUSTED_SOURCE.test(rhs)))
      return true;
  }
  return false;
}

/**
 * Sinks judged per script. Each one looks its variables up with a pass over
 * the script, so a script of nothing but `a.innerHTML = b;` has to be bounded
 * or the pass count grows with the square of the page.
 */
const MAX_SINKS_PER_SCRIPT = 50;

/** A variable the page only ever sets to a constant string: not an input. */
function isConstantVariable(script: string, expr: string): boolean {
  const name = /^\s*([A-Za-z_$][\w$]*)\s*$/.exec(expr)?.[1];
  if (!name) return false;
  const rhs = assignmentsOf(script, name);
  return rhs.length > 0 && rhs.every((r) => constantString(r) !== null);
}

/**
 * The words in a stretch of code that say its value is a secret. camelCase
 * and snake_case are split first so `authToken` and `session_id` count and
 * `keydown`, `tokenizer` and `author` do not; a bare "key" is not here at all.
 */
const SECRET_WORD =
  /\b(?:tokens?|passwords?|passwd|secrets?|nonces?|salts?|otp|csrf|session ?id|api ?-?keys?)\b/;

function namesASecret(text: string): boolean {
  return SECRET_WORD.test(
    text
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/_/g, " ")
      .toLowerCase(),
  );
}

/** How far either side of a call the secret's name may sit. */
const CRYPTO_CONTEXT_CHARS = 80;
const CRYPTO_MAX_CALLS = 200;

/** Whether any call of `callPattern` has a secret named within the window. */
function weakCallProtectingSecret(html: string, callPattern: RegExp): boolean {
  // A script tag's own nonce attribute is not a secret the script makes.
  const body = html.replace(/<script\b[^>]{0,2000}>/gi, "<script>");
  let seen = 0;
  for (const m of body.matchAll(callPattern)) {
    if (++seen > CRYPTO_MAX_CALLS) return false;
    const from = Math.max(0, m.index - CRYPTO_CONTEXT_CHARS);
    let to = m.index + m[0].length + CRYPTO_CONTEXT_CHARS;
    // On a minified line the next 80 characters are another statement, so only
    // what a random number is put in counts.
    if (
      m[0].startsWith("Math") &&
      body.slice(m.index, m.index + 1000).indexOf("\n") === -1 &&
      m.index + 1000 < body.length
    )
      to = m.index;
    // A wait before the next try is meant to be a guess.
    if (
      m[0].startsWith("Math") &&
      /backoff|jitter|delay|retry|\bwait/i.test(body.slice(from, m.index))
    )
      continue;
    if (namesASecret(body.slice(from, to))) return true;
  }
  return false;
}

// ── Hardcoded-secrets pattern tiers ─────────────────────────────────────
//
// Shared by the four "hardcoded-secrets*" detectors below. Split out so
// each severity tier is a plain, reviewable list rather than one flat
// array that forces every match to the same severity regardless of
// whether the credential format was ever meant to be secret.

interface SecretPattern {
  name: string;
  pattern: RegExp;
  /** When set, a match only counts if this keyword appears within ~100
   *  chars of it. For patterns that are just a fixed-length hex/alphanumeric
   *  shape (no vendor-specific charset like "sk_" or "AKIA" to anchor on),
   *  format alone collides with unrelated tokens often enough on a large
   *  enough page (seen live: a Twilio Account SID pattern matching inside
   *  google.com's minified bundle). */
  requireNearby?: RegExp;
  /** What every match holds, for a pattern that starts with a run of host
   *  characters: a page without it is not worth walking run by run. */
  holds?: RegExp;
  /** When set, a match only counts if this accepts it. */
  accept?: (match: string) => boolean;
}

// No legitimate reason to appear in client-visible source: compromise
// means full account, database, or infrastructure access.
const CRITICAL_SECRET_PATTERNS: SecretPattern[] = [
  // Shared with every other AWS detector; see _helpers.ts for why it is no
  // longer AKIA and any sixteen characters.
  {
    name: "AWS Access Key",
    pattern: new RegExp(AWS_ACCESS_KEY_ID_SOURCE, "g"),
    accept: isPlausibleAwsAccessKeyId,
  },
  {
    name: "Azure Storage Key",
    pattern:
      /DefaultEndpointsProtocol=https;AccountName=[^;]+;AccountKey=[A-Za-z0-9+/=]{86,88}/g,
  },
  {
    name: "GCP Service Account",
    pattern: /"type"\s*:\s*"service_account"/g,
  },
  {
    name: "Kubernetes login",
    pattern:
      /^[ \t]{1,20}(?:token|client-key-data):[ \t]{1,5}["']?[A-Za-z0-9+/=._-]{20,}/gm,
    holds: /^kind:[ \t]{0,5}["']?Config\b/m,
  },
  { name: "Stripe Secret Key", pattern: /sk_live_[0-9a-zA-Z]{24,}/g },
  { name: "Stripe Restricted Key", pattern: /rk_live_[0-9a-zA-Z]{24,}/g },
  { name: "Stripe Webhook Secret", pattern: /whsec_[0-9a-zA-Z]{24,}/g },
  // Square has no "publishable" token tier like Stripe's pk_live_ — both
  // sq0atp- (OAuth access token) and sq0csp- (OAuth client secret) are
  // server-side credentials per Square's own docs, so both stay critical.
  { name: "Square Access Token", pattern: /sq0atp-[0-9A-Za-z_-]{22}/g },
  { name: "Square OAuth Secret", pattern: /sq0csp-[0-9A-Za-z_-]{43}/g },
  { name: "GitHub Token", pattern: /gh[pousr]_[0-9A-Za-z]{36,}/g },
  { name: "GitHub OAuth", pattern: /gho_[0-9A-Za-z]{36,}/g },
  { name: "GitLab Token", pattern: /glpat-[0-9A-Za-z_-]{20,}/g },
  {
    name: "GitLab Runner or Pipeline Token",
    pattern: /\bgl(?:rt|ptt|soat|agent)-[0-9A-Za-z_-]{20,}/g,
  },
  { name: "Supabase Access Token", pattern: /\bsbp_[0-9a-f]{40}\b/g },
  { name: "Netlify Token", pattern: /\bnfp_[A-Za-z0-9]{36}\b/g },
  { name: "Heroku Key", pattern: /\bHRKU-AA[0-9A-Za-z_-]{58}(?![\w-])/g },
  {
    name: "Fly.io Token",
    pattern: /\b(?:fo1_[\w-]{43}(?![\w-])|fm[12][ar]?_[A-Za-z0-9+/]{100,})/g,
  },
  { name: "AWS Bedrock Key", pattern: /\bABSK[A-Za-z0-9+/]{109,269}/g },
  {
    name: "1Password Service Account Token",
    pattern: /\bops_eyJ[A-Za-z0-9+/]{250,}/g,
  },
  { name: "Bitbucket Token", pattern: /ATBB[0-9A-Za-z]{32,}/g },
  { name: "Slack Token", pattern: /xox[bpras]-[0-9]{10,}-[0-9a-zA-Z-]+/g },
  {
    name: "Slack Webhook",
    // The URL-shaped patterns capture the host whole, from the start of its
    // run, and `accept` compares it. Spelled into the pattern, the host was a
    // substring test, so xhooks.slack.com counted as Slack.
    pattern:
      /(?<![\w.-])[a-z0-9.-]+\/services\/T[0-9A-Z]{8,}\/B[0-9A-Z]{8,}\/[0-9A-Za-z]{24}/g,
    holds: /\/services\/T/,
    accept: (match) => leadingHost(match) === "hooks.slack.com",
  },
  {
    name: "Discord Bot Token",
    // (?<![A-Za-z\d]) left-anchors the token to the start of an alphanumeric
    // run. Without it every M or N inside a long unbroken run was a candidate
    // start, and the unbounded [A-Za-z\d]{23,} then scanned that whole run and
    // backtracked looking for a '.' that never comes: quadratic, measured at
    // 4x the cost for 2x the input on a body of repeated AKIA-shaped text. A
    // real token always starts after a quote, space, or delimiter, so no
    // genuine match is lost. Same fix as the three detectors named in
    // tests/lib/scanner/_perf-budget.test.ts.
    pattern: /(?<![A-Za-z\d])[MN][A-Za-z\d]{23,}\.[\w-]{6}\.[\w-]{38,}/g,
  },
  // Bare SID, no adjacent auth token match — genuinely low-value on its
  // own, but kept critical per explicit product guidance: a leaked SID is
  // still an account identifier worth treating cautiously by default.
  // Quote-delimited (see the lookaround) because the un-anchored shape --
  // literal "AC" + 32 hex chars -- matches anywhere inside an unrelated
  // 32+ hex-char blob (an MD5-based cache-busting hash, a tracking ID) on
  // a completely unrelated page; a real embedded SID is a JS string
  // literal, so it is always quoted.
  {
    name: "Twilio Account SID",
    pattern: /AC(?<=["']AC)[0-9a-fA-F]{32}(?=["'])/g,
    requireNearby: /twilio/i,
  },
  {
    name: "SendGrid Key",
    pattern: /SG\.[0-9A-Za-z_-]{22}\.[0-9A-Za-z_-]{43}/g,
  },
  // Same MD5-shaped false-collision risk as the Twilio SID above ("key-" +
  // 32 hex chars matches inside an unrelated hash), same quote-boundary fix.
  { name: "Mailgun Key", pattern: /key-(?<=["']key-)[0-9a-f]{32}(?=["'])/g },
  // The user and password runs are bounded because the body is the scanned
  // site's own. A password run that went to the next blank or quote made
  // repeated "mongodb://a" quadratic, each start rescanning the rest of the
  // body for an @: 1.3 seconds at 96 KB, minutes at the 1 MB body cap. No real
  // credential is near these lengths, even percent-encoded.
  {
    name: "MongoDB URI",
    pattern:
      /mongodb(?:\+srv)?:\/\/[^:]{1,256}:[^\s@"'<>]{1,512}@[^\s"'<>]{5,}/g,
    accept: holdsDatabaseLogin,
  },
  {
    name: "PostgreSQL URI",
    pattern: /postgres(?:ql)?:\/\/[^:]{1,256}:[^\s@"'<>]{1,512}@[^\s"'<>]{5,}/g,
    accept: holdsDatabaseLogin,
  },
  {
    name: "MySQL URI",
    pattern: /mysql:\/\/[^:]{1,256}:[^\s@"'<>]{1,512}@[^\s"'<>]{5,}/g,
    accept: holdsDatabaseLogin,
  },
  {
    name: "Redis URI",
    pattern: /rediss?:\/\/[^:]{1,256}:[^\s@"'<>]{1,512}@[^\s"'<>]{5,}/g,
    accept: holdsDatabaseLogin,
  },
  {
    name: "Session signing key",
    pattern:
      /(?<![\w$.])(?:session|cookieSession|expressSession)\(\s{0,20}\{[^{}]{0,300}?\bsecret\s{0,5}:\s{0,5}["'][^"'\n]{6,100}["']|\bapp\.(?:secret_key|config\[["']SECRET_KEY["']\])\s{0,5}=\s{0,5}["'][^"'\n]{6,100}["']/g,
  },
  { name: "OAuth Token", pattern: /ya29\.[0-9A-Za-z_-]{68,}/g },
  {
    name: "OpenAI Key",
    pattern: /sk-[A-Za-z0-9]{20,}T3BlbkFJ[A-Za-z0-9]{20,}/g,
  },
  { name: "OpenAI Project Key", pattern: /sk-proj-[A-Za-z0-9_-]{40,}/g },
  { name: "Anthropic Key", pattern: /sk-ant-[A-Za-z0-9_-]{40,}/g },
  { name: "OpenRouter Key", pattern: /\bsk-or-v1-[0-9a-f]{64}\b/g },
  { name: "xAI Key", pattern: /\bxai-[0-9A-Za-z_]{80}\b/g },
  // NRAK- is the New Relic full account/user API key (manage alerts,
  // users, query data via NerdGraph) — not to be confused with the
  // NRBR- browser monitoring key, which vendors embed client-side by
  // design (secret-newrelic-browser-key, medium, is the check for that).
  { name: "New Relic Key", pattern: /NRAK-[A-Z0-9]{27}/g },
  // Quote-delimited for the same reason as the Twilio SID above: unanchored,
  // this matches anywhere inside an unrelated long alphanumeric blob (a
  // base64 asset, a tracking payload) that happens to contain "EAA".
  {
    name: "Facebook Token",
    pattern: /EAA(?<=["']EAA)[0-9A-Za-z]{100,}(?=["'])/g,
  },
  // The header line alone is how a page writes about keys: key text follows it
  // in a real one. Looked ahead for, so none of it ends up in the evidence.
  {
    name: "RSA Private Key",
    pattern:
      /-----BEGIN RSA PRIVATE KEY-----(?=[\s\S]{0,200}?[A-Za-z0-9+/]{40})/g,
  },
  {
    name: "EC Private Key",
    pattern:
      /-----BEGIN EC PRIVATE KEY-----(?=[\s\S]{0,200}?[A-Za-z0-9+/]{40})/g,
  },
  {
    name: "PGP Private Key",
    pattern:
      /-----BEGIN PGP PRIVATE KEY BLOCK-----(?=[\s\S]{0,200}?[A-Za-z0-9+/]{40})/g,
  },
  {
    name: "SSH Private Key",
    pattern:
      /-----BEGIN (?:OPENSSH |DSA )?PRIVATE KEY-----(?=[\s\S]{0,200}?[A-Za-z0-9+/]{40})/g,
  },
  {
    name: "Generic Secret",
    pattern:
      /(?:api_secret|secret_key|private_key|client_secret|app_secret)\s*[:=]\s*["'][a-zA-Z0-9/+=_-]{20,}["']/gi,
  },
  // "dsn" alone (no scheme requirement on the value) collided with Sentry's
  // own naming convention: Sentry SDKs are configured with a `dsn: "https://
  // ...@sentry.io/..."` field, which this codebase's own Sentry DSN pattern
  // (below, client-exposed tier) documents as "not a secret" per Sentry's
  // docs -- so the same string was simultaneously "critical" here and
  // "not a secret" there. Requiring an actual DB-protocol scheme keeps this
  // matching real hardcoded connection strings (postgres://, mongodb://,
  // etc.) without catching every dsn="https://..." tracking config.
  {
    name: "Connection String",
    pattern:
      /(?:connection_string|database_url|dsn)\s*[:=]\s*["'](?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|rediss|mssql|oracle|sqlserver):\/\/[^"']{10,}["']/gi,
    accept: holdsDatabaseLogin,
  },
];

// Genuine server-side secrets, but the blast radius is narrower than the
// critical tier — abuse of a single third-party service's quota/billing
// or spoofed notifications, not account or infrastructure takeover.
// Matches this codebase's own secrets-extended.json precedent for the
// same vendors (secret-huggingface-write-token, secret-replicate-api-token
// are both "high").
const ELEVATED_RISK_SECRET_PATTERNS: SecretPattern[] = [
  // Legacy Firebase Cloud Messaging *server* key (distinct from the
  // AIzaSy* Firebase client config key below) — Google's own docs say
  // this must stay server-side. A leak allows spoofed/spam push
  // notifications to every user of the app, but not data or account
  // compromise, so "high" rather than "critical".
  {
    name: "Firebase Cloud Messaging Server Key",
    pattern: /AAAA[A-Za-z0-9_-]{7}:[A-Za-z0-9_-]{140}/g,
  },
  { name: "HuggingFace Token", pattern: /hf_[A-Za-z0-9]{34,}/g },
  { name: "Replicate Token", pattern: /\br8_[A-Za-z0-9]{37}\b/g },
  { name: "NVIDIA Key", pattern: /\bnvapi-[A-Za-z0-9_-]{64}(?![\w-])/g },
  // phc_ is the key PostHog means to be in a page; phx_ reads the account.
  { name: "PostHog Personal Key", pattern: /\bphx_[A-Za-z0-9_]{43,48}\b/g },
  {
    name: "Langfuse Secret Key",
    pattern: /\bsk-lf-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/g,
  },
];

/** Regex source for the host in front of a Discord webhook path, port and all. */
export const DISCORD_HOST_RUN = String.raw`(?<![\w.-])[a-z0-9.-]+(?::\d{1,5})?`;

// Vendor-documented client-exposed-by-design credentials, secured via
// restrictions (referrer/domain allowlists, write-only scopes, quota
// limits) rather than secrecy. Presence alone is normal; the risk is
// billing/quota abuse if the key is unrestricted.
const CLIENT_EXPOSED_SECRET_PATTERNS: SecretPattern[] = [
  // Discord webhooks are meant to be POSTed to from server code, but a
  // leaked URL lets anyone post as the webhook (spam/impersonation in
  // the target channel) — real abuse, bounded impact. The hosts and the
  // path, versioned or not, are the ones the webhook type detector uses, with
  // its case rule: a URL spelt Discord.com/API/WEBHOOKS/ leaks the same id and
  // token. The detector parses the URL, so it also takes discord.com:443, and
  // without the optional port here the scanner missed that spelling.
  {
    name: "Discord Webhook",
    pattern: discordWebhookPattern(
      DISCORD_HOST_RUN,
      String.raw`\d{17,20}\/[\w-]{60,68}`,
      { global: true },
    ),
    holds: /\bwebhooks\b/i,
    accept: (match) => isDiscordHost(leadingHost(match)),
  },
  // Sentry's own docs: "the DSN is not a secret" — it is meant to be
  // public and only allows writing events, not reading data. Risk is
  // quota exhaustion via a flood of bogus events.
  {
    name: "Sentry DSN",
    pattern: /https:\/\/[0-9a-f]{32}@[a-z0-9.]+\.sentry\.io\/\d+/g,
  },
  // "pk." is Mapbox's own public-token prefix convention (mirrors
  // Stripe's pk_/sk_ split) — meant for client-side use and restricted
  // by URL allowlist, not secrecy. secret-mapbox-secret-token (this
  // codebase, "high") is the actual secret "sk." token; this pattern
  // only ever matches the public one.
  {
    name: "Mapbox Public Token",
    pattern: /pk\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
  },
];

// Near-public identifiers with no credential material — informational
// signal that a service is in use, not a leak by itself.
const LOW_RISK_SECRET_PATTERNS: SecretPattern[] = [
  // A Firebase Realtime Database hostname, nothing more — no key, no
  // token. Worth flagging so security-rules hygiene gets a look, but not
  // itself a secret.
  {
    name: "Firebase Database URL",
    // Every https host is a candidate; `accept` keeps a whole host of the
    // form <db>.firebaseio.com, so x.firebaseio.com.evil.example is not one.
    pattern: /https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+/g,
    accept: (match) => /^[a-z0-9-]+\.firebaseio\.com$/.test(leadingHost(match)),
  },
];

/**
 * A secret-shaped string that is being shown rather than leaked.
 *
 * The test used to be whether the body contained the words "documentation",
 * "example" and "api" anywhere at all, and any page that did had all four
 * hardcoded-secrets tiers switched off, one of them critical. That is not a
 * description of a documentation page; it is a description of most websites.
 * A footer carrying a Documentation link and an API link, beside any sentence
 * using the word example, was enough to make a genuinely leaked key on that
 * page invisible. This product's own pages were in exactly that state, which
 * is how it was found.
 *
 * What actually separates the two cases is where the string sits, not what
 * vocabulary surrounds it, so the question is asked per match: a value that
 * appears only inside <code>, <pre>, <kbd> or <samp> is being demonstrated.
 * The same value anywhere else on the page is a finding, whatever else the
 * page says, and a page full of examples that also leaks one real key now
 * reports the real one.
 */

/** Redact a matched secret to `prefix****suffix`, same shape for every tier. */
function redactMatch(match: string): string {
  const len = match.length;
  return len <= 12
    ? match.slice(0, 4) + "****"
    : match.slice(0, 8) + "****" + match.slice(-4);
}

// A JS regex literal has to escape its slashes too, so a validator for
// mongodb:// URIs reads as one once they are plain, and the URI patterns are
// critical. Only syntax a pattern alone uses counts here. A lone bracket, paren
// or pipe is not enough: tcp(db:3306), an IPv6 host and a password can each hold
// one, and in an entity-encoded JSON attribute the match runs on past the URI
// into whatever array comes next.
const READS_AS_REGEX_SOURCE = /\[\^|\(\?|\\[dDwWsSbB.+*?]|[.\])][+*]|[\])]\{\d/;

/**
 * Run one severity tier's patterns against the body, filtering obvious
 * placeholders (docs/example values) the same way for every tier. Patterns
 * see the body with JSON-escaped slashes read as plain ones, so the reported
 * value is the same however the page spelled it.
 */
function matchSecretPatterns(
  body: string,
  patterns: SecretPattern[],
): string[] {
  const found: string[] = [];
  const { text, rawOffset } = plainSlashView(body);
  for (const { name, pattern, holds, requireNearby, accept } of patterns) {
    if (holds && !holds.test(text)) continue;
    const occurrences = [...text.matchAll(pattern)].filter((m) => {
      // First: the Firebase pattern's candidates are every https host on the
      // page, and this is the cheap test that discards nearly all of them.
      if (accept && !accept(m[0])) return false;
      const servedStart = rawOffset(m.index);
      const servedEnd = rawOffset(m.index + m[0].length);
      const served = body.slice(servedStart, servedEnd);
      if (served !== m[0] && READS_AS_REGEX_SOURCE.test(m[0])) return false;
      if (isDemonstratedExample(body, served)) return false;
      const lower = m[0].toLowerCase();
      if (
        lower.includes("example") ||
        lower.includes("your_") ||
        lower.includes("xxxx") ||
        lower.includes("0000")
      )
        return false;
      if (
        lower.includes("placeholder") ||
        lower.includes("test_") ||
        lower.includes("dummy")
      )
        return false;
      if (/localhost|127\.0\.0\.1/.test(m[0])) return false;
      if (requireNearby) {
        const nearby = body.slice(
          Math.max(0, servedStart - 100),
          servedEnd + 100,
        );
        if (!requireNearby.test(nearby)) return false;
      }
      return true;
    });
    const unique = [...new Set(occurrences.map((m) => m[0]))];
    if (unique.length === 0) continue;
    for (const match of unique.slice(0, 3)) {
      found.push(`${name}: ${redactMatch(match)}`);
    }
    if (unique.length > 3) {
      found.push(`  ...and ${unique.length - 3} more ${name} occurrence(s)`);
    }
  }
  return found;
}

function formatSecretFindings(found: string[]): string | null {
  return found.length > 0
    ? `Potential secrets detected:\n${found.join("\n")}`
    : null;
}

/** A chosen password: letters and digits mixed, not a name from the code or a length. */
export function isChosenPassword(value: string): boolean {
  return (
    /\d/.test(value) &&
    /[a-z]/i.test(value) &&
    // ENC[...] is a value that SOPS has encrypted.
    !/^ENC\[|^process\.|^\$[\w({]|^`|^\w+\(|^[A-Z_]{4,}\d?$|^\d+ ?[a-z]{1,6}$/.test(
      value,
    ) &&
    !/(?:change|replace|your|example|placeholder|password|passwd)/i.test(
      value,
    ) &&
    !isPlaceholderPassword(value) &&
    isPlausibleCredentialValue(value)
  );
}

/** One setting per line, the way .ini, .properties and YAML files write them. */
const SETTING_LINE =
  /^[ \t]{0,40}(?:-[ \t]{1,4}|export[ \t]{1,4})?([\w.-]{0,60}(?:password|passwd|pwd))[ \t]{0,20}[:=][ \t]{0,20}(["']?)([^\s"'#,;]{6,100})\2[ \t]{0,20};?[ \t]{0,20}\r?$/gim;
const PHP_SETTING =
  /(?:\bdefine\(\s{0,5}["'](\w{0,60}PASSWORD)["']\s{0,5},|["'](\w{0,60}password)["']\s{0,5}=>)\s{0,5}(["'])([^"'\n]{6,100})\3/gi;
const JSON_SETTING =
  /"([\w.-]{0,60}password)"\s{0,5}:\s{0,5}"([^"\n]{6,100})"/gi;
const NETRC_LOGIN =
  /^machine\s{1,5}\S{1,200}\s{1,5}login\s{1,5}\S{1,200}\s{1,5}(password)\s{1,5}(\S{6,100})/gm;

/** One line per database: host, port, database, user and password. */
const PGPASS_LINE =
  /^[\w.*-]{1,200}:(?:\*|5\d{3}|6432):[\w*-]{1,63}:[\w*.-]{1,63}:(\S{6,100})$/gm;
/** Kubernetes names the variable on one line and sets it on the next. */
const NAMED_THEN_SET =
  /\bname:[ \t]{1,5}["']?(\w{0,60}PASSWORD)["']?[ \t]{0,5}\r?\n[ \t]{1,40}value:[ \t]{1,5}["']?([^\s"'#]{6,100})/gi;
const ANSIBLE_LOGIN =
  /(?<![\w])(ansible_(?:ssh_|become_)?pass(?:word)?)=["']?([^\s"'#]{6,100})/g;

/** A Dockerfile: the value stays in the image as well. */
const DOCKERFILE_SETTING =
  /^(?:ENV|ARG)[ \t]{1,5}(\w{0,60}PASSWORD)[= \t][ \t]{0,5}["']?([^\s"'#]{6,100})/gm;
/** The accounts that cloud-init sets up on a new server. */
const CLOUD_INIT_LOGIN =
  /\bchpasswd:[ \t]{0,5}\r?\n(?:[ \t]{1,20}expire:[^\n]{0,20}\n)?[ \t]{1,20}list:[ \t]{0,5}\|?[ \t]{0,5}\r?\n[ \t]{1,20}([\w-]{1,32}):([^\s$]{6,100})/g;

/** Redis and Mosquitto: the name, a space and the value. */
const SPACED_SETTING =
  /^[ \t]{0,20}(requirepass|masterauth|(?:bridge_)?remote_password)[ \t]{1,20}["']?([^\s"'#]{6,100})["']?[ \t]{0,20}\r?$/gm;
/** What PostgreSQL connects with: host=db user=app password=... */
const CONNECTION_SETTINGS =
  /\buser=[^\s'"]{1,100}\s[^\n]{0,200}?\b(password)=([^\s'"]{6,100})/g;
/** A password typed into a command, as a shell history keeps it. */
const COMMAND_LOGIN =
  /(?:^|[\s;&|])(mysql(?:dump|admin)?[ \t](?:[^\n]{0,200}[ \t])?-p|sshpass[ \t]{1,5}-p[ \t]{0,5})["']?([^\s"']{6,100})/gm;
const MSMTP_PASSWORD =
  /^[ \t]{0,20}(password)[ \t]{1,20}(\S{6,100})[ \t]{0,20}\r?$/gm;
/** tomcat-users.xml, then Maven's settings.xml. */
const XML_LOGINS = [
  /<user\s[^<>]{0,300}?\b(password)="([^"<>]{6,100})"/g,
  /<username>[^<>]{1,100}<\/username>\s{0,40}<(password)>([^<>]{6,100})<\//g,
];
const FILEZILLA_LOGIN = /<Pass encoding="base64">([\w+/=]{8,200})<\/Pass>/g;
const DOCKER_LOGIN = /"auth"\s{0,5}:\s{0,5}"([\w+/=]{8,400})"/g;

function decoded(base64: string): string {
  try {
    return atob(base64);
  } catch {
    return "";
  }
}

function xmlPassword(body: string): string | null {
  for (const pairs of XML_LOGINS)
    for (const [, name, value] of body.matchAll(pairs))
      if (isChosenPassword(value)) return name;
  for (const [, value] of body.matchAll(FILEZILLA_LOGIN))
    if (isChosenPassword(decoded(value))) return "Pass";
  return null;
}

/** The name of a setting that holds a password, in a file that is only settings. */
function passwordSetting(body: string): string | null {
  const php = /^\s*<\?php/.test(body);
  if (/^\s*<(?:\?xml|tomcat-users|settings|FileZilla3)\b/.test(body))
    return xmlPassword(body);
  if (isPage(body) && !php) return null;
  // [client] opens a section of an .ini file, not a list.
  const json = /^\s*(?:\{|\[\s*[[{"])/.test(body);
  if (json) {
    // The example in an API description is nobody's password.
    if (/"(?:openapi|swagger|\$schema)"\s{0,5}:/.test(body)) return null;
    for (const [, name, value] of body.matchAll(JSON_SETTING))
      if (isChosenPassword(value)) return name;
    if (/"auths"\s{0,5}:/.test(body))
      for (const [, value] of body.matchAll(DOCKER_LOGIN))
        if (isChosenPassword(decoded(value).replace(/^[^:]*:/, "")))
          return "auth";
    return null;
  }
  if (php) {
    for (const [, constant, key, , value] of body.matchAll(PHP_SETTING))
      if (isChosenPassword(value)) return constant ?? key;
    return null;
  }
  // Encrypted for one cluster, and made to be kept in a public repository.
  if (/^kind:[ \t]{1,5}SealedSecret\b/m.test(body)) return null;
  const shell = /^#!.{0,40}\b(?:ba|da|z|k)?sh\b/.test(body);
  // In a program a bare word after = is a variable, and a guide shows samples.
  if (
    !shell &&
    /^[ \t]{0,40}(?:import|export[ \t]+(?:default|const|function)|const|let|var|function|def|class|return)\b|=>|^```|^(?:openapi|swagger):/m.test(
      body,
    )
  )
    return null;
  // A .env file has checks of its own.
  if (
    !shell &&
    (body.match(/^(?:export )?[A-Z][A-Z0-9_]{2,}=/gm) ?? []).length >= 2
  )
    return null;
  for (const [, name, , value] of body.matchAll(SETTING_LINE))
    if (isChosenPassword(value)) return name;
  const spaced = [
    NETRC_LOGIN,
    NAMED_THEN_SET,
    ANSIBLE_LOGIN,
    SPACED_SETTING,
    CONNECTION_SETTINGS,
    COMMAND_LOGIN,
    DOCKERFILE_SETTING,
    CLOUD_INIT_LOGIN,
  ];
  // "password" and a word is a sentence unless a mail server is set up here.
  if (/^account[ \t]/m.test(body) && /^[ \t]{0,20}host[ \t]/m.test(body))
    spaced.push(MSMTP_PASSWORD);
  for (const pairs of spaced)
    for (const [, name, value] of body.matchAll(pairs))
      if (isChosenPassword(value)) return name;
  for (const [, value] of body.matchAll(PGPASS_LINE))
    if (isChosenPassword(value)) return ".pgpass";
  return null;
}

/** A stored password hash in full, in the formats that are only used for that. */
const HASH_FORMATS = String.raw`\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}(?![./A-Za-z0-9])|\$argon2(?:id|i|d)\$v=\d{1,3}\$m=\d{1,8},t=\d{1,4},p=\d{1,4}\$[+/A-Za-z0-9]{11,90}\$[+/A-Za-z0-9]{20,200}|\$(?:apr1|1)\$[./A-Za-z0-9]{1,8}\$[./A-Za-z0-9]{22}(?![./A-Za-z0-9])|\$[56]\$(?:rounds=\d{1,9}\$)?[./A-Za-z0-9]{1,16}\$(?:[./A-Za-z0-9]{86}|[./A-Za-z0-9]{43})(?![./A-Za-z0-9])`;
export const PASSWORD_HASH = new RegExp(HASH_FORMATS);
/** The name that data in a page keeps one under, read just before the hash. */
const NAMES_A_HASH =
  /(?:pass|pwd|hash|digest)\w{0,40}\\?["']?\s{0,3}:\s{0,3}\\?["']$/i;

/** Whether data in a page holds a hash under its own name, not running text. */
function holdsNamedHash(body: string): boolean {
  for (const m of body.matchAll(new RegExp(HASH_FORMATS, "g")))
    if (NAMES_A_HASH.test(body.slice(Math.max(0, m.index - 80), m.index)))
      return true;
  return false;
}

/** Only what a visitor sends: a session or a cache is the server's own data. */
const PHP_INPUT = String.raw`\$_(?:GET|POST|REQUEST|COOKIE|SERVER|FILES)\b`;

// Decoding calls around the input are the usual form. PHP's own safe form
// limits the classes that may be built.
const PHP_UNSERIALIZE_INPUT = new RegExp(
  String.raw`unserialize\s*\(\s*(?:\w{1,40}\s*\(\s*){0,3}${PHP_INPUT}(?![^;\n]{0,200}allowed_classes["']\s*=>\s*(?!true))`,
  "i",
);

// "file" and "read" as words: profile_blob and thread_state are neither.
const PICKLE_LOADS_INPUT =
  /pickle\.loads\s*\([^)]{0,300}(?<![a-z])(?:requests?|req|input|r?file|read)(?![a-z])/i;

const REQUEST_SOURCE = String.raw`(?:req|request|params|query|body)\.`;

/** A read of what the visitor sent, anywhere in an expression. */
const READS_REQUEST =
  /(?<![\w$]|document\.)(?:req|request|params|query|body|[a-z][\w$]{0,30}(?:Params|Query|Body))\s*(?:\??\.|\[)/;

/** The same as the first thing in an expression. */
const STARTS_WITH_REQUEST =
  /^(?:ctx\.|context\.|event\.)?(?:req|request|params|query|body)\s*(?:\??\.|\[)/;

/** A whole value that is one of those names, or requestedUrl and the like. */
const NAMED_AFTER_REQUEST =
  /^(?:req|request|params|query|body|(?:request(?:ed)?|query)(?:Ur[li]|String|Path|Page))$/;

/** The page's own address read as data: its query string or its fragment. */
const STARTS_WITH_ADDRESS =
  /^(?:(?:new\s+URLSearchParams\s*\([^)]*\)|(?:[\w$]{1,40}\.|(?:window\.|document\.)?(?:location(?:\.href)?|document\.URL)\s*\)\s*\.\s*)?searchParams|[\w$]{0,40}[pP]arams)\s*\.get\s*\(|(?:window\.|document\.|self\.)?location\.(?:hash|search)\s*\.)/;

/** Parts of a request that a link to this site does not choose freely. */
const OWN_REQUEST_PART =
  /^(?:ctx\.)?(?:req|request)\s*\??\.\s*(?:(?:originalUrl|url|path|baseUrl|session|user|host|hostname|headers|protocol|secure|app|route|get)\b|nextUrl\b(?!\s*\.\s*searchParams\b))/;

/** Where the page already is, so going there again changes nothing. */
const OWN_ADDRESS =
  /^(?:(?:window|document|self|top|parent)\.)*(?:location(?:\.(?:host|hostname|origin|pathname|port|protocol|href)(?![\w$])|\.(?:search|hash)(?![\w$]|\s*\.)|\s*(?:[+)]|$))|document\.(?:domain|URL)(?![\w$]))/;

/** Calls that hand their argument on as it is. */
const PASSES_THROUGH =
  /^(?:\(\s*|await\s+|(?:String|decodeURI(?:Component)?|new\s+URL)\s*\(\s*)+/;

/** A JSON answer the page fetched, which is its own server's data. */
const FETCHED_BODY = /\bbody\s*=\s*await\s+(?!(?:[\w$]+\.)?req(?:uest)?\b)/;

/**
 * The part of an address expression that decides its host: the whole
 * expression when it does not open with text, or what is joined on where that
 * text leaves the host open ("https://" + host). Null when the text names the
 * host or starts a path on this site, so nothing joined on can change it.
 */
export function hostPart(expr: string): string | null {
  const value = expr.trim().replace(PASSES_THROUGH, "");
  const end = endOfStringLiteral(value, 0, { interpolated: true });
  if (end === -1) return value || null;
  const text = value.slice(1, end - 1);
  const hole = value[0] === "`" ? text.indexOf("${") : -1;
  const head = hole === -1 ? text : text.slice(0, hole);
  if (!/^(?:(?:https?:)?\/\/[^/?#]*|https?:|javascript:.*|)$/is.test(head))
    return null;
  if (hole !== -1) return text.slice(hole + 2).split("}", 1)[0];
  const joined = /^\s*\+\s*/.exec(value.slice(end));
  return joined
    ? value.slice(end + joined[0].length).replace(PASSES_THROUGH, "")
    : null;
}

/**
 * Whether something is joined into the string that opens just before `at`, or
 * undefined when no string opens there. A tagged template such as sql`...`
 * hands its values over apart from the text.
 */
function isPutTogether(body: string, at: number): boolean | undefined {
  const before = body.slice(Math.max(0, at - 80), at);
  const open = /["'`]\s{0,40}$/.exec(before);
  if (!open) return undefined;
  const start = at - open[0].length;
  const end = endOfStringLiteral(body, start, {
    interpolated: true,
    limit: start + 2000,
  });
  if (end === -1) return undefined;
  const lead = before.slice(0, open.index);
  if (body[start] === "`") {
    if (/[\w$)\]]$/.test(lead) && !/\breturn$/.test(lead)) return false;
    if (body.slice(start, end).includes("${")) return true;
  }
  return (
    /\+\s{0,20}$/.test(lead) ||
    /^\s{0,20}(?:\+|%\s|\.\s{0,5}(?:format|concat|replace)\b)/.test(
      body.slice(end, end + 40),
    )
  );
}

/** Whether a server request built from `expr` goes to a host the visitor picks. */
function hostFromRequest(body: string, expr: string): boolean {
  const part = hostPart(expr);
  if (!part || !STARTS_WITH_REQUEST.test(part)) return false;
  return !(part.startsWith("body") && FETCHED_BODY.test(body));
}

/**
 * Whether a filter such as `{ email, password }` holds values a visitor sent
 * as JSON, where an object like {"$ne": null} can stand in for the text. A
 * value from the path or from searchParams is always text.
 */
function filtersByVisitorObject(
  body: string,
  filter: string,
  at: number,
): boolean {
  if (!filter.startsWith("{") || /\bwhere\s*:/.test(filter)) return false;
  if (!isServerCode(body) || /mongo-?sanitize|sanitizeFilter/i.test(body))
    return false;
  const before = body.slice(Math.max(0, at - 800), at);
  if (/typeof\s|parse\(|valid|sanit|schema|isEmail/i.test(before)) return false;
  const values = filter
    .replace(/([{,]\s{0,20})["']?[\w$.]{1,60}["']?\s{0,5}:/g, "$1")
    .replace(/[\w$]{1,40}\([^()]{0,200}\)/g, "");
  return visitorValues(body, values, at).some(
    (value) =>
      /\.(?:body|query|json\(\))/.test(value) &&
      !/String\s*\(|\.(?:toString|trim|toLowerCase)\(/.test(value),
  );
}

/** Requests to an address, in Go, Java, PHP, C# and Ruby; the address is last. */
const FETCHES_ADDRESS =
  /(?<![\w$.])http\.(?:Get|Head)\s{0,5}\(|\bURL\s{1,5}\w{1,40}\s{0,5}=\s{0,5}new\s{1,5}URL\s{0,5}\(|\bnew\s{1,5}URL\s{0,5}\((?=[^()\n]{1,200}\)\s{0,5}\.\s{0,5}open)|(?<![\w$>:])curl_init\s{0,5}\(|\bcurl_setopt\s{0,5}\((?=[^,()\n]{1,60},\s{0,5}CURLOPT_URL\b)|\.Get(?:String|Stream|ByteArray)?Async\s{0,5}\(|\bWebRequest\.Create\s{0,5}\(|\b(?:URI\.open|HTTParty\.get|Faraday\.get|RestClient\.get)\s{0,5}\(/g;

/** A look at a value before it is used. */
const LOOKS_AT_VALUE =
  /\.(?:includes|has|test|match|fullmatch)\(|in_array|sanit|allowed|valid/i;

/** Whether an expression holds what a visitor typed, here or on an earlier line. */
function holdsVisitorText(body: string, expr: string, at: number): boolean {
  const left = expr.replace(MADE_HARMLESS, "0");
  if (!readsInPlace(body, expr) && visitorValues(body, left, at).length === 0)
    return false;
  return !LOOKS_AT_VALUE.test(body.slice(Math.max(0, at - 500), at));
}

/** The address of the page a request came from, which that page's owner picks. */
const REQUEST_ORIGIN =
  /^(?:(?:(?:ctx|c)\.)?(?:req|request)\??\.(?:headers\??(?:\.origin\b|\[\s*["']origin["']|\.get\(\s*["']origin["'])|(?:get|header)\(\s*["']origin["'])|\$_SERVER\[\s*["']HTTP_ORIGIN["']|r\.Header\.Get\(\s*["']Origin["']|request\.getHeader\(\s*["']Origin["'])/i;

/** That address compared with something, or looked up in a list. */
const CHECKS_ORIGIN =
  /\.(?:includes|has|test|match|some|find|endsWith|startsWith|indexOf)\(|in_array|[!=]==?\s{0,5}\w{0,20}origin|origin\w{0,20}\s{0,5}[!=]==?|\borigin\s{1,5}(?:not\s{1,5})?in\b|whitelist|trusted|allow(?:ed|list)|valid/i;

/** Text the page or the server holds itself: its own markup, a file, a copy, what it saved in this browser. */
const OWN_TEXT =
  /\.(?:textContent|innerHTML|innerText|dataset|getAttribute)\b|\bJSON5?\.stringify\s*\(|\breadFile(?:Sync)?\s*\(|\bprocess\.env\b|\b(?:local|session)Storage\b/;

const isOwnText = (expr: string): boolean =>
  !isComputed(expr) ||
  (OWN_TEXT.test(expr) &&
    !REQUEST_DATA.test(expr) &&
    !UNTRUSTED_SOURCE.test(expr.replace(/\b(?:local|session)Storage\b/g, "")));

/** The sources an Object.assign on the page copies from, past its target. */
function* assignedSources(body: string): Generator<string> {
  for (const { args, end } of callsTo(body, /\bObject\.assign\s*\(/g)) {
    // "Object.assign(a, b) copies every key" is a sentence in a message file.
    if (/^\) *(?!as\b|in\b|instanceof\b)\p{L}/u.test(body.slice(end, end + 40)))
      continue;
    for (const source of args.slice(1)) yield source;
  }
}

/** Whether an Object.assign copies JSON that somebody else wrote. */
function assignsParsedInput(body: string): boolean {
  for (const source of assignedSources(body)) {
    const parse = /^JSON5?\.parse\s*\(/.exec(source);
    if (!parse) continue;
    const text = expressionsFrom(source, parse[0].length).list[0];
    const given = /^[\w$]+$/.test(text) ? assignmentsOf(body, text) : [];
    const own = given.length > 0 ? given : [text];
    if (!own.every(isOwnText)) return true;
  }
  return false;
}

/** Whether an expression is what a visitor sent, not something picked from it. */
function isRequestData(body: string, expr: string): boolean {
  const value = expr.trim().replace(PASSES_THROUGH, "");
  if (REQUEST_DATA.exec(value)?.index === 0) return !isPage(body);
  // A bare name is a function's own parameter in most browser code.
  if (!/^(?:params|query|body)\b(?!\s*\()/.test(value)) return false;
  if (!isPage(body) && RUNS_ON_A_SERVER.test(body)) return true;
  const name = /^\w+/.exec(value)![0];
  return assignmentsOf(body, name).some(
    (given) =>
      REQUEST_DATA.exec(given.trim().replace(PASSES_THROUGH, ""))?.index ===
        0 || /\blocation\.(?:search|hash|href)\b/.test(given),
  );
}

/** The values a ternary can come to, or the expression itself. */
function outcomes(expr: string): string[] {
  let from = 0;
  const out: string[] = [];
  for (let i = 0; i < expr.length; i++) {
    const string = endOfStringLiteral(expr, i, { interpolated: true });
    if (string !== -1) i = string - 1;
    else if (expr[i] === "?" && /[?.]/.test(expr[i + 1] ?? "")) i++;
    else if (expr[i] === "?") from = i + 1;
    else if (expr[i] === ":" && from > 0) {
      out.push(expr.slice(from, i));
      from = i + 1;
    }
  }
  return [...out, expr.slice(from)];
}

/**
 * Whether a navigation to `expr` can leave the site for a host the visitor's
 * link picked. "/search?q=" + term stays here, and so does "https://" with
 * the page's own host.
 */
function navigatesToInput(code: string, expr: string): boolean {
  const isInput = (part: string): boolean =>
    STARTS_WITH_ADDRESS.test(part) ||
    NAMED_AFTER_REQUEST.test(part.trim()) ||
    (STARTS_WITH_REQUEST.test(part) &&
      !OWN_REQUEST_PART.test(part) &&
      !(part.startsWith("body") && FETCHED_BODY.test(code)));
  return outcomes(expr).some((outcome) => {
    // "/" + "/other.site" is another site, so a lone slash is still open.
    const slash = /^\s*(?:(["'])\/\1\s*\+\s*|`\/\$\{)([\w$]*)/.exec(outcome);
    if (slash)
      return (
        isInput(outcome.slice(slash[0].length - slash[2].length)) ||
        (slash[2] !== "" &&
          assignmentsOf(code, slash[2]).some((v) => isInput(v.trim())))
      );
    const part = hostPart(outcome);
    if (!part) return false;
    if (isInput(part)) return true;
    // Any other variable counts only where it is joined to an open address.
    if (!/^\s*["']/.test(outcome) || !isComputed(part)) return false;
    if (OWN_ADDRESS.test(part)) return false;
    const name = /^[A-Za-z_$][\w$]*(?=\s*(?:\+|$))/.exec(part)?.[0];
    const values = name ? assignmentsOf(code, name) : [];
    return !(
      values.length > 0 &&
      values.every((v) => OWN_ADDRESS.test(v.trim()) || !isComputed(v))
    );
  });
}

/** Whether anything in the script looks at the address before it is used. */
export function isCheckedAddress(script: string, name: string): boolean {
  const id = escapeRegExp(name);
  // "//other.site" starts with a slash, and "other.site/?example.com" has the
  // right name in it: tests that let another site through are no look at all.
  const code = /["'`]\/[/\\]/.test(script)
    ? script
    : script.replace(
        new RegExp(
          `(?<![\\w$.])${id}\\s{0,5}\\??\\.\\s{0,5}(?:startsWith\\(\\s{0,5}(["'\`])(?:/|https?(?:://[\\w.-]{0,100})?)\\1|(?:includes|indexOf)\\(\\s{0,5}(["'\`])(?:https?://)?[\\w-]{1,60}(?:\\.[\\w-]{1,60}){1,5}\\2)\\s{0,5}\\)`,
          "g",
        ),
        "",
      );
  return new RegExp(
    `(?<![\\w$.])${id}\\s*\\??\\.\\s*(?:startsWith|match|indexOf|includes|origin|host)|(?:\\.(?:test|has|includes)|new\\s+URL|\\b\\w{0,40}(?:[vV]alid|[sS]afe|[aA]llow|[cC]heck|[lL]ocal|[rR]elative|[iI]nternal|[sS]ame|[tT]rust|[sS]anit)\\w{0,40}|\\bis[A-Z]\\w{0,40})\\s*\\(\\s*${id}(?![\\w$])`,
  ).test(code);
}

/**
 * {@link navigatesToInput}, and the same address kept in a variable first:
 * `const next = params.get("next"); location.href = next`. In a variable it
 * can be checked on the way, and then it is not reported.
 */
export function opensAnyAddress(code: string, expr: string): boolean {
  // The page's own query as Next.js hands it to a server component.
  if (/^\s*searchParams\s*\??\.\s*(?!get\b)\w/.test(expr)) return true;
  if (navigatesToInput(code, expr)) return true;
  return outcomes(expr).some((outcome) => {
    const name = /^\s*([A-Za-z_$][\w$]{0,59})\s*(?:\?\?|\|\||$)/.exec(
      outcome,
    )?.[1];
    return (
      name !== undefined &&
      [...assignmentsOf(code, name), ...pickedFrom(code, name)].some((value) =>
        navigatesToInput(code, value),
      ) &&
      !isCheckedAddress(code, name)
    );
  });
}

/** Every parameter of the page's own address, as one plain object. */
const ADDRESS_AS_OBJECT =
  /^Object\.fromEntries\(\s{0,5}new\s{1,5}URL(?:SearchParams)?\(\s{0,5}(?:window\.|document\.|self\.)?location\b/;

/**
 * The same with the parameters kept under any name: `const p = new
 * URLSearchParams(location.search); location.href = p.get("next")`. Short
 * names come back all through a bundle, so the last value before `at` counts.
 */
export function opensPickedAddress(
  code: string,
  expr: string,
  at: number,
): boolean {
  const picked = (value: string): string | null => {
    const read =
      /^([A-Za-z_$][\w$]*)(?:\.get\(\s{0,5}["'`][\w-]{1,60}["'`]\s{0,5}\)|\.[\w$]+|\[["'][\w-]{1,60}["']\])/.exec(
        hostPart(value) ?? "",
      );
    const from = read && setBefore(code, read[1], at).at(-1);
    return from &&
      (read[0].includes(".get(") ? OPENS_ADDRESS : ADDRESS_AS_OBJECT).test(from)
      ? read[0]
      : null;
  };
  return outcomes(expr).some((outcome) => {
    const read = picked(outcome);
    if (read !== null) return !isCheckedAddress(code, read);
    const name = /^\s*([A-Za-z_$][\w$]{0,59})\s*(?:\?\?|\|\||$)/.exec(
      outcome,
    )?.[1];
    return (
      name !== undefined &&
      picked(setBefore(code, name, at).at(-1) ?? "") !== null &&
      !isCheckedAddress(code, name)
    );
  });
}

/** An S3 access list that lets anyone read, in the JS and Python spellings. */
const PUBLIC_READ_ACL =
  /["']?\bACL["']?\s*[:=]\s*(?:["']public-read|[\w.]{0,60}public_read)/i;

/** Marks of a file that starts processes, which a game that spawns does not have. */
const STARTS_PROCESSES =
  /child_?process|cross-spawn|node-pty|\bexecFile|\bstd(?:in|out|err|io)\b/i;

/** The object literals assigned to a name, as written. */
function objectsNamed(body: string, name: string): string[] {
  const made = new RegExp(
    `(?<![\\w$.])${escapeRegExp(name)}\\s*=\\s*(?=\\{)`,
    "g",
  );
  return [...callsTo(body, made)].map(({ args }) => args[0]);
}

/** Verification done by something other than jwt.verify. */
/**
 * A signing key that stands in the code, or the one used when the setting is
 * missing. HS256 wants 32 characters, so a longer one may be real.
 */
const WRITTEN_KEY =
  /^(?:(?:process\.env[\w.[\]"']{1,60}\s{0,5}(?:\|\||\?\?)\s{0,5})?|(?:os\.)?(?:getenv|environ\.get)\(\s{0,5}["']\w{1,60}["']\s{0,5},\s{0,5})(["'`])[^"'`\s$]{1,31}\1\s{0,5}\)?$/;

/** Takes the middle part out of a token: explode(".", $t)[1], t.split(".")[1]. */
const MIDDLE_PART =
  /(?:(\$?[\w$]{1,40})\s{0,5}=\s{0,5})?(?:explode\(\s{0,5}["']\.["'][^;\n]{0,120}?\)|\.split\(\s{0,5}["']\.["']\s{0,5}\))(\s{0,5}\[1\])?/g;
const UNPACKS = /(?:base64_decode|b64decode|Buffer\.from)\s{0,5}\(/;
const CHECKS_A_SIGNATURE = /hmac|openssl_verify|verif(?:y|ied)|signature/i;
const DECIDES_WHO =
  /(?:\[["']|\.|->|\.get\(["'])(?:roles?|is_?admin|admin|sub|user(?:_?id|name)?|uid|email|scopes?)\b/i;

/** Server code that reads who somebody is from a token nobody checked. */
function trustsUnpackedToken(body: string): boolean {
  if (!isServerCode(body) || !UNPACKS.test(body)) return false;
  if (CHECKS_A_SIGNATURE.test(body)) return false;
  for (const m of body.matchAll(MIDDLE_PART)) {
    const around = body.slice(Math.max(0, m.index - 200), m.index + 500);
    if (!/jwt|token|bearer/i.test(around)) continue;
    const used = m[2] ? null : m[1];
    if (!m[2] && !(used && around.includes(`${used}[1]`))) continue;
    if (UNPACKS.test(around) && DECIDES_WHO.test(around)) return true;
  }
  return false;
}

const VERIFIES_JWT =
  /jwt\w{0,40}\.verify|jwtVerify|jwsVerify|verif(?:y|ier)\w{0,40}\s*\.\s*verify\s*\(|\.build\s*\(\s*\)\s*\.\s*verify\s*\(|expressjwt\s*\(/i;

const COMPARES_PROTO_KEY =
  /(?:===|==|!==|!=)\s*['"`]__proto__['"`]|['"`]__proto__['"`]\s*(?:===|==|!==|!=)/i;

/** A deny list holding the key, whose lookup is in the function being judged. */
function skipsProtoKey(body: string, fn: string): boolean {
  return (
    COMPARES_PROTO_KEY.test(fn) ||
    (/\.(?:has|includes|indexOf|test)\s*\(/.test(fn) &&
      // Minified, a list after return reads like obj["__proto__"].
      /(?<!\w\[)["'`]__proto__["'`]|["'`]__proto__["'`]\s{0,5},/.test(body))
  );
}

// A query starts with its verb. GraphQL, GROQ and a cache key also go to a
// method called query.
const SQL_START = String.raw`[\s(]{0,20}(?:SELECT|INSERT|UPDATE|DELETE|REPLACE|MERGE|WITH|CALL|EXEC(?:UTE)?|DROP|ALTER|CREATE|TRUNCATE|SHOW|SET|USE|EXPLAIN|DESCRIBE|GRANT|REVOKE)\s`;
const SQL_JOINED_TO_REQUEST = new RegExp(
  String.raw`\.query\s*\(\s*(?:"${SQL_START}[^"]{0,2000}"|'${SQL_START}[^']{0,2000}'|\`${SQL_START}[^\`]{0,2000}\`)\s*\+\s*${REQUEST_SOURCE}`,
  "i",
);
const SQL_FILLED_FROM_REQUEST = new RegExp(
  String.raw`\.query\s*\(\s*\`${SQL_START}[^\`]{0,2000}\$\{${REQUEST_SOURCE}(?![^}\`]{0,80}(?:[=!]=|(?<!\?)\?(?![.?])))`,
  "i",
);

/** Code with what its quoted strings say removed; template literals stay. */
function withoutQuotedText(code: string): string {
  return code.replace(/"[^"\n]*(?:"|$)|'[^'\n]*(?:'|$)/g, '""');
}

/** A token, code or password that server code makes from something guessable. */
const GUESSABLE_SECRET =
  /(?<![\w$])\$?\w{0,30}(?:token|otp|passcode|password|secret|api_?key|(?:reset|verification|login)_?code)["']?\s{0,5}:?=\s{0,5}(?![=>])([^;\n]{0,40}?(?:(?<![\w$>:.])(?:uniqid|rand|mt_rand)\(|\bnew Random\(\)|\bRandom\.Shared\.Next|(?<![\w.])rand\.(?:Intn|Int31n?|Int63n?)\(|(?<![\w.])random\.(?:choices?|randint|randrange|random|sample)\(|(?:\bDate\.now\(\)|\bnew Date\(\)\.getTime\(\)))[^;\n]{0,160})/gi;
/** A random source or a signature in the same value makes it a good one. */
const WELL_MADE =
  /random_?(?:bytes|int\(|uuid)|randomUUID|getRandomValues|SystemRandom|secrets\.|nanoid|uuid|\bsign\(|hmac|encrypt/i;
const FAST_HASH =
  /(?:\bcreateHash\(\s{0,5}["']sha-?(?:224|256|384|512)["']\s{0,5}\)\s{0,20}\.update\(|\bhash\(\s{0,5}["']sha(?:224|256|384|512)["']\s{0,5},|\bhashlib\.sha(?:224|256|384|512)\()[^;\n)]{0,60}(?<![a-z])(?:password|passwd|pwd)\b/gi;
const SETS_COST =
  /\b(?:bcrypt(?:js)?\.(?:hash|hashSync|genSalt|genSaltSync|gensalt)|(?:crypto\.)?pbkdf2(?:Sync)?|(?:hashlib\.)?pbkdf2_hmac)\s{0,5}\(/g;

function weakAccountSecret(body: string): string | null {
  for (const m of body.matchAll(GUESSABLE_SECRET))
    if (!isInComment(body, m.index) && !WELL_MADE.test(m[1]))
      return "A token, code or password is made from the time or a plain random number, so it can be guessed.";
  // Hashing a long password first is how it is made to fit into bcrypt.
  if (!/bcrypt|argon2|password_hash\(/i.test(body))
    for (const m of body.matchAll(FAST_HASH))
      if (!isInComment(body, m.index))
        return "A password is hashed with plain SHA-2, which a graphics card tries billions of times a second.";
  for (const { callee, args } of callsTo(body, SETS_COST)) {
    const cost = /bcrypt/.test(callee)
      ? args[/gen_?salt/i.test(callee) ? 0 : 1]
      : args[/hmac/.test(callee) ? 3 : 2];
    const given = /^(?:\w{1,20}\s{0,5}=\s{0,5})?(\d{1,9})$/.exec(
      cost?.trim() ?? "",
    )?.[1];
    if (given && Number(given) < (/bcrypt/.test(callee) ? 8 : 10_000))
      return `A password is hashed with a cost of only ${given}, which makes guessing it cheap.`;
  }
  return null;
}

/**
 * ejs.render("<p><%= name %></p>", { name }) escapes its data, so only the
 * template is read. One with <%- or {{{ in it puts the data in as it is.
 */
function templateOf(html: string): string {
  if (/<%-|\{\{\{/.test(html)) return html;
  const [call] = callsTo(
    html,
    /^(?:await\s{1,5})?(?:ejs|eta|mustache|nunjucks|handlebars)\.render(?:String)?\s{0,5}\(/gi,
  );
  return call?.args[0] ?? html;
}

const rawDetectors: Record<string, DetectFn> = {
  // ── DOM XSS sinks ─────────────────────────────────────────────────────────

  "innerhtml-xss-sink": (_url, _headers, body) => {
    // An assignment whose value reads a browser-controlled source counts
    // alone. One that does not is the site's own markup being placed, and
    // counts (two or more, as before) only in code the site wrote: a vendor
    // blob's `styleTag.innerHTML = theme.css` is not something to act on.
    let tainted = 0;
    let plain = 0;
    for (const script of extractScriptContents(body)) {
      const bundled = looksBundled(script);
      let sinks = 0;
      for (const m of script.matchAll(/\.innerHTML\s*\+?=(?!=)/g)) {
        if (++sinks > MAX_SINKS_PER_SCRIPT) break;
        const rhs = splitAtLineBreak(
          script
            .slice(m.index + m[0].length, m.index + m[0].length + 200)
            .trimStart(),
        ).split(";", 1)[0];
        // el.innerHTML = DOMPurify.sanitize(x) is the documented, secure fix
        // for this exact sink -- not the vulnerability. Only count assignments
        // that aren't immediately handed to a sanitizer.
        if (
          /DOMPurify\.sanitize|sanitize-html|purify\(|\.sanitize\(/i.test(rhs)
        )
          continue;
        // `'<p>' + location.hash` is the classic sink, so a literal start
        // is still read for taint; a bare literal is not an input.
        if (readsUntrustedSource(script, rhs)) tainted++;
        else if (
          !bundled &&
          !/^["'`]/.test(rhs) &&
          !isConstantVariable(script, rhs)
        )
          plain++;
      }
    }
    if (tainted > 0) {
      return `Found ${tainted} innerHTML ${tainted === 1 ? "assignment" : "assignments"} fed from the URL, storage or a message, which is an XSS sink.`;
    }
    if (plain < 2) return null;
    return `Found ${plain} innerHTML assignments that may be XSS sinks.`;
  },

  "outerhtml-xss-sink": (_url, _headers, body) => {
    // Another element's own markup was on the page already.
    const matches =
      body.match(
        /\.outerHTML\s*=(?!=)(?!\s*["'])(?!\s*[\w$.]{1,80}\.(?:outer|inner)HTML\b(?!\s*[.+[]))/g,
      ) || [];
    if (matches.length < 1) return null;
    return `Found ${matches.length} outerHTML assignment(s) - potential XSS sink.`;
  },

  "document-write-sink": (_url, _headers, body) => {
    const matches =
      body.match(
        /document\.write(?:ln)?\s*\([^)]*(?:\+|\$\{|JSON\.parse|location|document\.referrer|document\.URL|window\.name)/g,
      ) || [];
    if (matches.length < 1) return null;
    return `Found ${matches.length} document.write() call(s) with dynamic content - DOM XSS sink.`;
  },

  "insertadjacenthtml-sink": (_url, _headers, body) => {
    if (/\.insertAdjacentHTML\s*\(/.test(body)) {
      return "insertAdjacentHTML() found - potential DOM XSS sink.";
    }
    return null;
  },

  "unsafe-setattribute": (_url, _headers, body) => {
    // An event-handler attribute set from anything but a literal is code the
    // page builds as a string, so authored code reports it. href, src and
    // action are a sink only when the value can come from outside: a
    // lazy-loader swapping data-src into src, or a link rebuilt from its own
    // href plus a referral code, is the page talking to itself.
    for (const script of extractScriptContents(body)) {
      const bundled = looksBundled(script);
      let sinks = 0;
      for (const m of script.matchAll(
        /\.setAttribute\s*\(\s*(["'])(on\w+|href|src|action)\1\s*,/gi,
      )) {
        if (++sinks > MAX_SINKS_PER_SCRIPT) break;
        const open = m.index + m[0].indexOf("(");
        if (isLiteralArgument(script, open)) continue;
        const attribute = m[2].toLowerCase();
        const value = callArguments(script, open).args[1] ?? "";
        const tainted = readsUntrustedSource(script, value);
        if (attribute.startsWith("on")) {
          if (tainted || !bundled) {
            return "setAttribute() used to set an event handler from a computed value - XSS risk.";
          }
          continue;
        }
        if (!tainted) continue;
        // A link to a host written in the code: only its path or query varies.
        if (
          attribute === "href" &&
          /^\s*["'`]https?:\/\/[^/"'`$]+\//i.test(value)
        ) {
          continue;
        }
        const receiver = /[\w$]*$/.exec(
          script.slice(Math.max(0, m.index - 40), m.index),
        )?.[0];
        if (
          attribute === "src" &&
          /(?:img|image|pic|photo|thumb|avatar|logo|icon)\w*$/i.test(
            receiver ?? "",
          )
        ) {
          continue;
        }
        return "setAttribute() used with href/src/action and a value read from the URL, storage or a message - XSS risk.";
      }
    }
    return null;
  },

  // ── Eval / function / setTimeout strings ────────────────────────────────

  "eval-in-scripts": (_url, _headers, body) => {
    // Its own raw <script> scan until now, which is how a check living in the
    // same file as the RSC filter still read Next.js flight payloads as
    // authored script: a page that merely wrote about eval( in a paragraph
    // was reported as calling it, and every documentation page and security
    // blog on the internet does that. extractScriptContents is the one walk.
    for (const script of extractScriptContents(body)) {
      if (GLOBAL_EVAL.test(script) && !script.includes("JSON.parse")) {
        return "eval() usage detected in inline scripts.";
      }
    }
    return null;
  },

  "function-constructor": (_url, _headers, body) => {
    const scripts = inlineScriptContent(body);
    // `new Function("return this")()` is how a library finds the global object:
    // the code was fixed when the file was written.
    for (const call of scripts.matchAll(/new\s+Function\s*\(/g)) {
      if (!isLiteralArgument(scripts, call.index + call[0].length - 1)) {
        return "Function constructor used - similar risks to eval().";
      }
    }
    return null;
  },

  // ── Prototype / misc ─────────────────────────────────────────────────────

  "prototype-pollution": (_url, _headers, body) => {
    const patterns = [
      new RegExp(PROTO_WRITE.source, "g"),
      /Object\.assign\s*\(\s*{}\s*,\s*(?:req|request|params|query|body)\./gi,
      /constructor\s*\[\s*["']prototype["']\s*\]/gi,
    ];
    const found: string[] = [];
    // Only a __proto__ occurrence written as an object-literal/bracket key
    // (["__proto__"]: / __proto__":) or a write through the property counts
    // as a pollution sink. This naturally excludes defensive guards like
    // `key === '__proto__'`, which never put a `:` or `]` after the literal,
    // and callsTo leaves out a comment that explains one.
    // A list that ends in the name is what a guard looks it up in, and
    // `"__proto__": null` is an object made without one.
    const keys = [
      ...callsTo(
        body,
        /[\w$)\]]\s*(?:\?\.\s*)?\[\s*["'`]__proto__["'`]\s*\]|["'`]__proto__["'`]\s*(?:\]\s*)?:(?!\s*null\b)/g,
      ),
    ];
    if (keys.length > 0)
      found.push(`${keys[0].callee.slice(0, 25)} (${keys.length})`);
    for (const p of patterns) {
      const matches = body.match(p);
      if (matches) found.push(`${matches[0].slice(0, 25)} (${matches.length})`);
    }
    return found.length > 0
      ? `Prototype pollution patterns: ${found.join(", ")}`
      : null;
  },

  "insecure-crypto": (_url, _headers, body) => {
    const onServer = isServerCode(body) ? weakAccountSecret(body) : null;
    if (onServer) return onServer;
    // The secret's name has to sit within a short window of the call, either
    // side. The old patterns ran `.*` to the end of the line, so Math.random()
    // in a minified one-line script matched a "key" 685 characters later (a
    // keydown handler), while `var token = Math.random()`, the canonical bad
    // code, never matched because the word came first.
    const patterns = [
      { name: "MD5", pattern: /(?:CryptoJS\.)?MD5\s*\(/gi },
      { name: "SHA-1", pattern: /(?:CryptoJS\.)?SHA1?\s*\(/gi },
      { name: "Math.random for a secret", pattern: /Math\.random\s*\(\s*\)/g },
    ];
    const found = patterns
      .filter(({ pattern }) => weakCallProtectingSecret(body, pattern))
      .map(({ name }) => name);
    return found.length > 0
      ? `Insecure crypto usage: ${found.join(", ")}`
      : null;
  },

  // ── SQL / command / SSRF / XXE / path / SSTI / LDAP ──────────────────────

  "sql-injection-patterns": (_url, _headers, body) => {
    const found: string[] = [];

    // Every hit below is judged at ITS OWN offset. body.match() returns only
    // the matched text, and the old body.indexOf(text) lookup collapsed every
    // repeat of the same query onto the FIRST occurrence: a page that prints a
    // query as a <pre> example and then genuinely concatenates the identical
    // query inside a script had the script copy scored against the <pre>
    // copy's surroundings and silently dropped.

    // ── Full statement (verb ... FROM/INTO/SET table ... WHERE/VALUES) ──
    //
    // This was one regex with two unbounded gaps:
    //   /(?:SELECT|INSERT|UPDATE|DELETE)\s+.*(?:FROM|INTO|SET)\s+\w+.*(?:WHERE|VALUES)/gi
    // On a body that repeats a SQL verb and never supplies the WHERE/VALUES
    // tail ("SELECT * FROM " over and over), every candidate FROM inside the
    // first `.*` makes the second `.*` rescan to end of line and back, so the
    // cost explodes with body length: measured 184 SECONDS on a 24 KB body,
    // against the 1 MB body cap execute-scan allows from any scanned page,
    // reachable unauthenticated through the demo scan. Same defect class as
    // the three quadratic detectors caught by tests/lib/scanner/
    // _perf-budget.test.ts, so it is fixed the same way: no wildcard gap that
    // can be re-split. Walk the verbs once and test a bounded window after
    // each, which makes every step linear in the window and the detector
    // linear in the body.
    const STATEMENT_WINDOW = 240;
    const statements: string[] = [];
    for (const verb of body.matchAll(/(?:SELECT|INSERT|UPDATE|DELETE)\s+/gi)) {
      const idx = verb.index;
      // Context gates first: they reject nearly every candidate for the cost
      // of one 200-char slice, before any window work happens.
      const before = body.slice(Math.max(0, idx - 200), idx);
      if (!/<script/i.test(before) || /<code|<pre|```/i.test(before)) continue;
      // The old `.*` never matched a newline (no `s` flag), so the statement
      // has to stay on one line here too.
      const line = splitAtLineBreak(body.slice(idx, idx + STATEMENT_WINDOW));
      const afterVerb = line.slice(verb[0].length);
      const table = /(?:FROM|INTO|SET)\s+\w/i.exec(afterVerb);
      if (!table) continue;
      const tailStart = table.index + table[0].length;
      const term = /WHERE|VALUES/i.exec(afterVerb.slice(tailStart));
      if (!term) continue;
      const text = line.slice(
        0,
        verb[0].length + tailStart + term.index + term[0].length,
      );
      // A bare SQL string constant used as sample/demo text (a SQL
      // playground's saved query preview) is not a finding -- require a
      // concatenation/interpolation signal nearby, the same gate the
      // code-sqli-* checks below use, so the query has to actually be BUILT
      // from something else to count.
      const near = body.slice(Math.max(0, idx - 80), idx + text.length + 80);
      if (!(isPutTogether(body, idx) ?? /\+|\$\{/.test(near))) continue;
      statements.push(text);
      if (statements.length >= 2) break;
    }
    found.push(...statements);

    // ── Tautology / UNION payloads ──
    // Literal alternatives joined by \s+ / \s* only: no gap for a match to be
    // re-split across, so this one was already linear and keeps its shape.
    const payloads: string[] = [];
    for (const m of body.matchAll(
      /(?:UNION\s+ALL\s+SELECT|OR\s+1\s*=\s*1|AND\s+1\s*=\s*1|'\s*OR\s*'[^'\n]{0,20}'\s*=)/gi,
    )) {
      const idx = m.index;
      const before = body.slice(Math.max(0, idx - 200), idx);
      if (!/<script/i.test(before) || /<code|<pre|```/i.test(before)) continue;
      payloads.push(m[0]);
      if (payloads.length >= 2) break;
    }
    found.push(...payloads);

    return found.length > 0
      ? `SQL patterns in inline scripts: ${found
          .slice(0, 2)
          .map((f) => f.slice(0, 50))
          .join("; ")}`
      : null;
  },

  "command-injection": (_url, _headers, body) => {
    for (const { args } of callsTo(
      body,
      /(?:exec|spawn|execSync|system|popen|promisify\s{0,5}\(\s{0,5}exec\s{0,5}\))\s*\(/gi,
    )) {
      const code = withoutStrings(args[0]);
      if (
        /\+/.test(code) &&
        (readsRequest(body, args[0]) ||
          /(?<![\w$.])(?:params|query|body)\./i.test(code))
      )
        return "Command injection patterns detected.";
    }
    if (/^\s*<\?php/.test(body)) {
      for (const { args, index } of callsTo(
        body,
        /(?<![\w$>:])(?:system|exec|shell_exec|passthru|popen|proc_open)\s*\(/g,
      ))
        if (holdsVisitorText(body, args[0], index))
          return "Command injection patterns detected.";
      // Backticks run what is between them; in a string they quote a column.
      for (const { 1: command, index } of body.matchAll(/`([^`\n]{1,300})`/g))
        if (
          command.includes("$") &&
          !isInString(body, index) &&
          holdsVisitorText(body, command, index)
        )
          return "Command injection patterns detected.";
    }
    // C#, Java and Kotlin: what is joined in can end one argument and begin
    // another.
    if (isServerCode(body))
      for (const { args, index } of callsTo(
        body,
        /\bProcess\.Start\s*\(|\bgetRuntime\(\)\s{0,5}\.\s{0,5}exec\s*\(/g,
      ))
        if (
          args.some(
            (arg) =>
              /\+|^\$"|"[^"]*\$\{?[a-z]/.test(arg) &&
              holdsVisitorText(body, arg, index),
          )
        )
          return "Command injection patterns detected.";
    // Ruby hands one string to a shell, and a list of them to the program.
    if (
      !isPage(body) &&
      /(?:\b(?:system|exec|spawn|popen)[\s(]{1,5}"|%x[({[]|(?<![\w$])`)[^"`\n]{0,200}#\{\s{0,5}params\b(?![^}\n]{0,80}\.(?:to_[if]|shellescape)\b)/.test(
        body,
      )
    )
      return "Command injection patterns detected.";
    return null;
  },

  "command-injection-indicators": (url, _headers, _body) => {
    if (/[?&](?:cmd|exec|command|run|shell)=/gi.test(url)) {
      return "Command-related parameter names found in the scanned URL - potential command injection vector.";
    }
    return null;
  },

  "ssrf-vulnerability": (_url, _headers, body) => {
    // A page's own fetch(params.url) runs in the visitor's browser, which can
    // reach nothing the visitor cannot.
    const code = withoutWorkerRequests(body);
    const onServer = RUNS_ON_A_SERVER.test(code);
    for (const { args } of callsTo(
      code,
      /(?:\bfetch|\baxios(?:\s*\.\s*\w{1,10})?|\bhttps?\.(?:get|request)|\brequests\.\w{1,10}|\burlopen)\s*\(/gi,
    )) {
      const name = /^\s*([A-Za-z_$][\w$]*)\s*$/.exec(args[0]);
      const targets = [args[0], ...(name ? assignmentsOf(code, name[1]) : [])];
      if (
        targets.some(
          (target) =>
            hostFromRequest(code, target) &&
            // fetch(request.url) is the site asking itself.
            (REQUEST_DATA.test(target) ||
              (onServer && !/^\s*(?:req|request)\.(?!url\s*\.)/.test(target))),
        )
      )
        return "SSRF risk: User input in URL fetch";
    }
    if (!isServerCode(code)) return null;
    // A proxy that is told where to go.
    for (const { args } of callsTo(
      code,
      /\bcreateProxyMiddleware\s*\(|\bproxy\.(?:web|ws)\s*\(/g,
    )) {
      const options = args.at(-1) ?? "";
      const at = /[{,\s]target\s{0,5}:/.exec(options);
      if (
        at &&
        hostFromRequest(
          code,
          expressionsFrom(options, at.index + at[0].length).list[0] ?? "",
        )
      )
        return "A proxy sends the visitor's request to an address the visitor names.";
    }
    // The whole address, put in a variable first. Python's asynchronous
    // clients are made on one line and asked by a short name on the next.
    const asks =
      /(?<![\w$.])(?:fetch|got|axios(?:\.\w{1,10})?|(?:requests|httpx)\.\w{1,10})\s*\(/g;
    const client = /(?<![\w$.])(?:client|session|http|c|s)\.(?:get|post)\s*\(/g;
    const calls = /\b(?:httpx|aiohttp)\b/.test(code) ? [asks, client] : [asks];
    for (const call of calls)
      for (const { args, index } of callsTo(code, call))
        if (
          /^[\w$]+!?$/.test(args[0]) &&
          visitorValues(code, args[0], index).some((v) => v[0] !== "<") &&
          !LOOKS_AT_VALUE.test(code.slice(Math.max(0, index - 500), index))
        )
          return "SSRF risk: User input in URL fetch";
    for (const { args, index } of callsTo(code, FETCHES_ADDRESS)) {
      const address = args.at(-1) ?? "";
      // The start is written out, so the visitor only picks what comes after.
      if (/^\(?\$?["'`]https?:\/\/[^"'`{}$#/]{1,200}\//i.test(address))
        continue;
      if (holdsVisitorText(code, address, index))
        return "SSRF risk: User input in URL fetch";
    }
    return null;
  },

  "path-traversal": (_url, _headers, body) => {
    const reads = callsTo(
      body,
      /(?:readFile|readFileSync|createReadStream)\s*\(/gi,
    );
    return [...reads].some(({ args: [path] }) => {
      const code = withoutStrings(path);
      return (
        /\+/.test(code) &&
        /(?<![\w$])(?:req|request|params|query)\./i.test(code)
      );
    })
      ? `Path traversal risk: user input in file read operations.`
      : null;
  },

  "path-traversal-indicators": (_url, _headers, body) => {
    // The value ends where the address does: a quote, a space or a tag. Without
    // that, any ?path= link reached the next "../" anywhere down the page.
    const pattern =
      /[?&](?:file|path|dir|folder|include)=[^&\s"'<>]*(?:\.\.\/|\.\.%2F)/gi;
    const match = body.match(pattern);
    if (!match) return null;
    const idx = indexOfText(body, match[0]);
    const before = body.slice(Math.max(0, idx - 200), idx).toLowerCase();
    if (readsLikeDocs(before)) return null;
    return "Potential path traversal pattern in URL parameters.";
  },

  "xml-external-entity": (_url, _headers, body) => {
    const at = externalEntityDeclarationAt(body);
    // A Markdown guide shows one in a fenced block.
    if (at === -1 || body.slice(Math.max(0, at - 200), at).includes("```"))
      return null;
    return "XML external entity declaration found - potential XXE vulnerability.";
  },

  "insecure-deserialization": (_url, _headers, body) => {
    // js-yaml before version 4 builds functions with this schema.
    if (
      [...callsTo(body, /\byaml\.load(?:All)?\s*\(/g)].some(({ args }) =>
        /\bDEFAULT_FULL_SCHEMA\b/.test(args.slice(1).join()),
      )
    )
      return "YAML is read with a schema that can build functions.";
    // safe_load and the safe loaders build plain data and nothing else, and so
    // does js-yaml's own load since version 4.
    const yaml = [...callsTo(body, /\byaml\.(?:unsafe_)?load\s*\(/gi)].some(
      ({ args }) =>
        !/\b(?:C?SafeLoader|BaseLoader)\b/.test(args.join(" ")) &&
        (/^(?:reqs?|requests?)\b/i.test(args[0]) ||
          readsRequest(body, args[0])),
    );
    return PHP_UNSERIALIZE_INPUT.test(body) ||
      PICKLE_LOADS_INPUT.test(body) ||
      (yaml && !/\bjs-yaml\b/i.test(body))
      ? `Insecure deserialization risk detected.`
      : null;
  },

  "insecure-auth": (_url, _headers, body) => {
    const patterns = [
      {
        name: "Password in URL",
        pattern: /[?&](?:password|passwd|pwd)\s*=\s*[^&\s]{3,}/gi,
      },
    ];
    const found: string[] = [];
    if (basicLoginIn(body)) found.push("Basic login written in the page");
    for (const { name, pattern } of patterns) {
      if (pattern.test(body)) found.push(name);
    }

    // Same false-positive class as "hardcoded-credentials" above (see
    // isPlausibleCredentialValue's doc comment): matched here as a
    // separate detector because this one requires BOTH a username-shaped
    // AND a password-shaped assignment near each other, e.g. an i18n/
    // translation blob ({ username: "Username", password: "Password" })
    // rendered into the page -- extremely common and totally benign. Only
    // the PASSWORD side (m[2]) is checked against isPlausibleCredentialValue,
    // not the username side: a real hardcoded default-credential pair
    // routinely has an ordinary-looking username value ("admin", "root"),
    // and that alone shouldn't suppress the finding -- what matters is
    // whether the password half looks like a real secret.
    const credPairPattern =
      // Two names with the same prefix (DB_USER, DB_PASSWORD) and no brace in
      // between: `USER:"user"` and, far down the same minified line,
      // `RESET_USER_PASSWORD:"reset_user_password"` are no pair.
      /\b([\w$]{0,30}?)(?:username|user|login)\s*[:=]\s*["'][^"']+["']\s*[,;\n][^{}]{0,200}?\b\1(?:password|passwd|pwd)\s*[:=]\s*["']([^"']+)["']/gi;
    // The password half is rare and quick to look for, the pair is not.
    const pairs = /(?:password|passwd|pwd)\s*[:=]\s*["']/i.test(body)
      ? body.matchAll(credPairPattern)
      : [];
    for (const m of pairs) {
      if (isPlausibleCredentialValue(m[2])) {
        found.push("Hardcoded credentials");
        break;
      }
    }

    return found.length > 0
      ? `Insecure auth patterns: ${found.join(", ")}`
      : null;
  },

  "ssti-indicators": (_url, _headers, body) => {
    // Only match double-curly arithmetic PoC ({{7*7}}) — the classic SSTI probe.
    // ${ } is in every JS template literal; <% %> fires on ERB/JSP docs.
    if (/\{\{\s*\d+\s*\*\s*\d+\s*\}\}/.test(body)) {
      return "Template injection probe detected in output ({{N*N}}) - potential SSTI.";
    }
    return null;
  },

  "ldap-injection-indicators": (_url, _headers, body) => {
    if (
      // A URL has no spaces, quotes or backticks: past one of those it is code.
      /[?&](?:user|uid|cn|dn|filter)=[^&\s"'`]*\([a-zA-Z][\w.-]*=[^()&\s"'`]*\)/i.test(
        body,
      )
    ) {
      return "LDAP filter characters in URL parameters - potential LDAP injection.";
    }
    return null;
  },

  // ── Auth enumeration / hardcoded credentials ────────────────────────────

  "hardcoded-credentials": (_url, _headers, body) => {
    // The `\b(admin|root)\b\s*[:=]\s*"..."` pattern that used to sit
    // alongside this one is gone. The value bound to a key named `admin` or
    // `root` is not a credential -- it is a route (`admin: "/admin"`), a
    // class name (`root: "MuiButton-root"`), a role label, or a container
    // selector (`root: "#app"`), and none of those are secrets. It fired at
    // "critical" on all of them. The case it was reaching for, a default
    // administrator login, is covered by `default-credentials` (admin/admin
    // style pairs) and by `insecure-auth`'s username+password pair pattern,
    // both of which require the password half to be present.
    const patterns = [
      /\b(?:password|passwd|pwd)\b\s*[:=]\s*["']([^"']+)["']/gi,
    ];
    const siblingPairPattern = /\w+\s*[:=]\s*["'][^"']+["']/g;
    const hits: string[] = [];
    for (const p of patterns) {
      for (const m of body.matchAll(p)) {
        if (!isPlausibleCredentialValue(m[1])) continue;
        // Same "denylist/label-map, not a real credential" shape as
        // vibe-placeholder-auth's chainCount heuristic: a real hardcoded
        // admin/root/password value doesn't typically sit among 3+ other
        // key:value string pairs -- that's a role-label map or i18n blob
        // (e.g. { admin: "Administrator", root: "Full Access", editor: ... }).
        const nearby = body.slice(
          Math.max(0, (m.index ?? 0) - 150),
          (m.index ?? 0) + m[0].length + 150,
        );
        const chainCount = (nearby.match(siblingPairPattern) || []).length;
        if (chainCount >= 3) continue;
        hits.push(m[0].slice(0, 60));
        if (hits.length >= 5) break;
      }
    }
    if (hits.length > 0)
      return `Hardcoded credentials pattern detected: ${hits.slice(0, 3).join("; ")}`;
    // Firebase takes the login as plain arguments, so no name sits beside it.
    for (const { args } of callsTo(
      body,
      /\bsignInWithEmailAndPassword\)?\s*\(/g,
    )) {
      const [email, password] = args
        .slice(-2)
        .map((arg) => /^(["'`])([^"'`$]+)\1$/.exec(arg)?.[2]);
      if (email && password && isPlausibleCredentialValue(password))
        return "A script signs in to Firebase with an email address and a password that are written in the page.";
    }
    const setting = passwordSetting(body);
    return setting
      ? `The file sets a password in the open (${setting}).`
      : null;
  },

  "password-hash-exposed": (_url, _headers, body) => {
    const held = isPage(body)
      ? holdsNamedHash(body) ||
        PASSWORD_HASH.test(
          stripArticleProse(
            stripTagElements(body, [
              "code",
              "pre",
              "kbd",
              "samp",
              "textarea",
              "script",
            ]),
          ),
        )
      : // A program keeps one made-up hash to compare with when nobody was found.
        !isServerCode(body) && PASSWORD_HASH.test(body);
    return held ? "The response holds a stored password hash." : null;
  },

  "default-credentials": (_url, _headers, page) => {
    // An article about default logins names them in its text.
    const body = stripArticleProse(page);
    const defaults = [
      "admin/admin",
      "root/root",
      "admin/password",
      "guest/guest",
    ];
    for (const d of defaults) {
      // Reject a hit preceded by "/" or another word char -- that's a nested
      // URL path segment like /admin/admin-settings, not a credential pair.
      const pattern = new RegExp(
        `(?<![\\w/-])${d.replace("/", "\\/")}(?![\\w-])`,
        "i",
      );
      const match = pattern.exec(body);
      if (!match) continue;
      // A first-login banner telling the user to change the default
      // ("Default credentials: admin/admin, please change after first
      // login") is a security notice, not a live exposed credential --
      // same before-context exclusion path-traversal-indicators and
      // xml-external-entity already use for doc/example content.
      const before = body
        .slice(Math.max(0, match.index - 150), match.index)
        .toLowerCase();
      if (/default|change|please|first login|documentation/.test(before))
        continue;
      // With no password field on the page, the words around the pair have to
      // be about signing in. "Default" right after it is writing about such
      // logins, not offering one.
      if (!/type=["']?password/i.test(page)) {
        const after = body
          .slice(match.index, match.index + 100)
          .replace(/<[^>]*>/g, " ");
        if (
          /\bdefault\b/i.test(after) ||
          !/log.?in|log.?on|sign.?in|passw|\bpwd\b|user|credential|account|anmeld|connexion|senha|contrase/i.test(
            `${before} ${after}`,
          )
        )
          continue;
      }
      return `Default credentials reference: ${d}`;
    }
    return null;
  },

  // ── Source-map / debug paths in code ────────────────────────────────────

  // "sourcemap-reference" used to have an identical copy here (and a third in
  // information-disclosure.ts). Its definition lives in checks-data/
  // content.json with category "content", so registry.ts's resolveDetector has
  // always run content.ts's copy and both others were dead.
  //
  // "source-maps" was removed with it: no category file defines that id, and
  // registry.ts only builds a detector for ids that have a JSON definition, so
  // it could never produce a finding no matter what it returned. Its behaviour
  // is covered by sourcemap-reference anyway. ref: AUDIT-009#dup-07

  // ── Hardcoded secrets (SAST) ────────────────────────────────────────────
  //
  // Severity is split by whether the credential format has any legitimate
  // reason to be client-visible — see the CRITICAL/ELEVATED_RISK/
  // CLIENT_EXPOSED/LOW_RISK pattern lists above this object for the full
  // reasoning per pattern. The Google API Key pattern (AIzaSy*) that used
  // to live in this list has been removed entirely: `google-api-key-exposed`
  // (content.json, medium) and `secret-google-maps-api-key` /
  // `secret-firebase-api-key-public` (secrets-extended.json, medium/low)
  // already detect the exact same evidence. Keeping it here too meant one
  // Google API key on a page produced three findings, one of which called
  // it "critical" — that mismatch is what drove a scan of a normal site to
  // "unsafe".

  // The doc-page gate that used to stand in front of all four of these has
  // moved inside matchSecretPatterns, where it judges each match instead of
  // switching the whole tier off for the page.
  "hardcoded-secrets": (_url, _headers, body) =>
    formatSecretFindings(matchSecretPatterns(body, CRITICAL_SECRET_PATTERNS)),

  "hardcoded-secrets-high-risk": (_url, _headers, body) =>
    formatSecretFindings(
      matchSecretPatterns(body, ELEVATED_RISK_SECRET_PATTERNS),
    ),

  "hardcoded-secrets-client-exposed": (_url, _headers, body) =>
    formatSecretFindings(
      matchSecretPatterns(body, CLIENT_EXPOSED_SECRET_PATTERNS),
    ),

  "hardcoded-secrets-low-risk": (_url, _headers, body) =>
    formatSecretFindings(matchSecretPatterns(body, LOW_RISK_SECRET_PATTERNS)),

  // ── Form / page semantics (no-prefix, JSON category=code) ────────────────

  "insecure-form-submission": (_url, _headers, body) => {
    // A loopback action never leaves the visitor's machine.
    const plainHttpAction =
      /\saction\s*=\s*["']http:\/\/(?!(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?[/"'?#])/i;
    if (hasTagWith(body, "form", plainHttpAction)) {
      return "Form posts data over insecure HTTP.";
    }
    // Removed: "HTML form present - verify all form actions use HTTPS."
    // This fired on every HTML page that contained any form — virtually every
    // login page, contact page, and search page.
    return null;
  },

  "postmessage-wildcard": (_url, _headers, body) => {
    if (postsToAnyOrigin(body)) {
      return "postMessage() called with wildcard '*' target origin.";
    }
    // Removed: "postMessage listener found - verify origin is not wildcard."
    // This fired on any page with any postMessage listener, even when the
    // listener properly validates origin. The postmessage-no-origin check in
    // content.ts already does this correctly.
    return null;
  },

  "localstorage-sensitive": (_url, _headers, body) => {
    if (
      /localStorage\.setItem\s*\(\s*["'](?:token|jwt|auth(?!or)|password|secret|session|api[_-]?key|ssn|credit)/i.test(
        body,
      )
    ) {
      return "Sensitive data being written to localStorage.";
    }
    return null;
  },

  "sessionstorage-tokens": (_url, _headers, body) => {
    if (
      storedCredentials(
        body,
        "sessionStorage",
        /(?:^|_)(?:tokens?|jwt)(?:_|$)|^auth(?:_|$)|_auth$/,
      ).length > 0
    ) {
      return "Authentication tokens stored in sessionStorage.";
    }
    return null;
  },

  "indexeddb-sensitive": (_url, _headers, body) => {
    for (const { args } of callsTo(
      body,
      /\bindexedDB\s{0,5}\??\.\s{0,5}open\s{0,5}\(/gi,
    ))
      // By its text, or by the name of the variable that has it. A tokenizer
      // splits text, and a secretary is a person.
      if (
        /token(?!i[sz])|password(?!less)|secret(?!ar)|user|credential/i.test(
          `${args[0]} ${keyText(body, args[0]) ?? ""}`,
        )
      )
        return "IndexedDB opened with potentially sensitive key name.";
    // Removed: "IndexedDB usage detected - audit stored object stores for
    // sensitive data." Many modern PWAs use IndexedDB for legitimate
    // non-sensitive data. Any IndexedDB use fired this.
    return null;
  },

  "window-name-storage": (_url, _headers, body) => {
    const names = /token|password|secret|user/i;
    for (const { args, index } of callsTo(
      body,
      /(?<![\w$.])window\.name\s*=(?!=)/g,
      { lines: true },
    )) {
      const value = args.join(",");
      // "user-panel-" + id is the name of a window. "token=" + t is not.
      if (!isComputed(value) || isInString(body, index)) continue;
      if (
        names.test(withoutStrings(value)) ||
        /(?:token|password|secret|user)\w{0,20}["']?\s*[=:]/i.test(value)
      )
        return "Sensitive data assigned to window.name - cross-origin readable.";
    }
    // Removed: "window.name assignment - avoid storing any cross-origin
    // transferable data." Any window.name = ... fired this, including
    // frame-title or navigation-state assignments.
    return null;
  },

  "service-worker-insecure": (_url, _headers, body) => {
    // Only flag if explicitly registered over HTTP — an HTTPS registration is
    // required by the spec and is not an issue.
    for (const { args } of callsTo(
      body,
      /\bserviceWorker\s*\??\.\s*register\s*\(/gi,
    ))
      if (OVER_HTTP.test(args[0] ?? ""))
        return "Service worker registered over insecure HTTP origin.";
    return null;
  },

  "debugger-statement": (_url, _headers, body) => {
    for (const { index } of callsTo(body, DEBUGGER)) {
      // In a string it runs only when it is all of the code in there.
      if (/["'`]/.test(body[index - 1] ?? "")) {
        if (!/^debugger;["'`]/.test(body.slice(index, index + 10))) continue;
      } else if (isInString(body, index)) continue;
      return "JavaScript 'debugger' statement - remove from production code.";
    }
    return null;
  },

  // ── DOM XSS sinks (code-* prefix, category=code) ─────────────────────────

  "code-xss-insertadjacentelement": (_url, _headers, body) => {
    // What the code just before it put in the node, when that is not constant.
    const filled =
      /\.innerHTML\s*\+?=(?!=)|(?:createContextualFragment|parseFromString|document\.write(?:ln)?)\s*\(/g;
    const values = new Set<string>();
    for (const { index } of callsTo(body, /\.insertAdjacentElement\s*\(/gi)) {
      const before = body.slice(Math.max(0, index - 300), index);
      for (const { args } of callsTo(before, filled, { lines: true }))
        if (buildsRawMarkup(args[0])) values.add(args[0]);
      // Each one is looked up in the page, so a page of nothing else is capped.
      if (values.size > MAX_SINKS_PER_SCRIPT) break;
    }
    return [...values].some((value) => !isConstantVariable(body, value))
      ? "insertAdjacentElement sink - DOM XSS via live-node insertion."
      : null;
  },

  "code-xss-createcontextualfragment": (_url, _headers, body) => {
    for (const { args } of callsTo(body, /createContextualFragment\s*\(/gi)) {
      const code = withoutStrings(args[0]);
      if (
        buildsRawMarkup(args[0]) &&
        (code.includes("+") ||
          READS_REQUEST.test(code) ||
          UNTRUSTED_SOURCE.test(code))
      ) {
        return "Range.createContextualFragment sink - parses HTML into DocumentFragment.";
      }
    }
    return null;
  },

  "code-xss-documentwrite-jsonparse": (_url, _headers, body) => {
    if (/document\.write(?:ln)?\s*\([^)]*JSON\.parse/i.test(body)) {
      return "document.write(JSON.parse(...)) - direct DOM XSS via parsed JSON.";
    }
    // Removed generic document.write fallback — already caught by document-write-sink.
    return null;
  },

  "code-xss-dangerouslysetinnerhtml-dynamic": (_url, _headers, body) => {
    // An attribute in JSX, an object property once it is compiled.
    const html =
      /dangerouslySetInnerHTML\s*(?:=\s*\{\s*\{|:\s*\{)\s*__html\s*:/g;
    for (const { args, index } of callsTo(body, html)) {
      // What goes in a <style> element is CSS.
      if (
        /<style\b[^<>]{0,200}$|["']style["'],\s*\{[^{}]{0,200}$/.test(
          body.slice(Math.max(0, index - 220), index),
        )
      )
        continue;
      // `(${setTheme.toString()})(${settings})`: the page's own function, run
      // before the first paint.
      if (/^`\s*!?\(\$\{[\w$.]{1,60}\.toString\(\)\}\)\(/.test(args[0]))
        continue;
      if (buildsRawMarkup(args[0]) && withoutStrings(args[0]).includes("+")) {
        return "dangerouslySetInnerHTML receives a computed/concatenated string.";
      }
    }
    return null;
  },

  "code-xss-vue-v-html-dynamic": (_url, _headers, body) => {
    const code = rawVueBinding(body);
    if (code === null) return null;
    return /[+{(]/.test(code)
      ? "Vue v-html bound to a dynamic expression - XSS via template concatenation."
      : "Vue v-html directive found - audit dynamic expressions.";
  },

  "code-xss-angular-bypass-dynamic": (_url, _headers, body) => {
    const input =
      /(?<!document\.)\b(?:req|request|params|query|body)\s*(?:\??\.|\[)|@Input|queryParams|paramMap|route\.snapshot|location\.(?:hash|search)/i;
    for (const { args, index } of callsTo(
      body,
      /bypassSecurityTrust(?:Html|Script|Style|Url|ResourceUrl)\s*\(/g,
    )) {
      const before = body.slice(Math.max(0, index - 150), index);
      if (
        !isComputed(args[0]) ||
        /DOMPurify|\bsanitize(?:Html)?\s*\(/i.test(before)
      )
        continue;
      if (input.test(before) || input.test(withoutStrings(args[0]))) {
        return "Angular bypassSecurityTrust* defeats DomSanitizer - XSS risk.";
      }
    }
    // Both bindings sanitise what they are given, unless the page trusts it
    // first: through a pipe or function in the binding, or for every binding.
    const trusts = /trust|bypass|unsafe|safe_?html/i;
    const binding =
      /(\[\s*(?:attr\.)?innerHTML\s*\]|\bng-bind-html(?:-unsafe)?)\s*=\s*(?:"([^"]{0,500})"|'([^']{0,500})')/gi;
    const trustsAll =
      /\btrustAsHtml\s*\(|\$sceProvider\s*\.\s*enabled\s*\(\s*(?:false|!1)/.test(
        body,
      );
    for (const m of body.matchAll(binding)) {
      const angular = m[1].startsWith("[");
      if (trusts.test(m[2] ?? m[3]) || /-unsafe$/i.test(m[1]))
        return angular
          ? "Angular [innerHTML] property binding - confirm content is sanitized."
          : "Angular ng-bind-html directive - confirm content is sanitized.";
      if (trustsAll && !angular)
        return "Angular ng-bind-html directive - confirm content is sanitized.";
    }
    return null;
  },

  "code-xss-domparser-parsefromstring": (_url, _headers, body) => {
    if (!/\bDOMParser\b/.test(body)) return null;
    const inserts =
      /\.(?:append(?:Child)?|prepend|before|after|replaceWith|replaceChildren|insertBefore|insertAdjacentElement|adoptNode|importNode)\s*\(|\.(?:inner|outer)HTML\b/;
    for (const { args, index, end } of callsTo(
      body,
      /\.\s*parseFromString\s*\(/g,
    )) {
      // Plain XML is data. SVG and XHTML run what they hold, as HTML does.
      if (/^["'`](?:text|application)\/xml/i.test(args[1] ?? "")) continue;
      if (!buildsRawMarkup(args[0])) continue;
      // DOMPurify itself, which parses a page to clean it.
      if (/^[\w$]{1,40}$/.test(args[1] ?? "") && /\bDOMPurify\b/.test(body))
        continue;
      const after = body.slice(end + 1, end + 2001);
      // Read back as text, which is how a page decodes &amp;.
      if (
        /^\s*\??\.\s*(?:(?:body|documentElement)\s*\??\.\s*)?(?:textContent|innerText)\b/.test(
          after,
        )
      )
        continue;
      // Parsing alone runs nothing; what it returns has to reach the page. A
      // function that hands the document back is used anywhere.
      const before = body.slice(Math.max(0, index - 80), index);
      const handsBack = /(?:\breturn\b|=>)[^;{}]{0,60}$/.test(before);
      if (!inserts.test(handsBack ? body : before + after)) continue;
      return "DOMParser.parseFromString sink - parses user-controlled HTML into a Document.";
    }
    // Removed: "DOMParser usage - audit parseFromString calls for user HTML."
    // DOMParser is a native browser API used legitimately for RSS/XML parsing.
    // Any DOMParser reference fired this — too broad.
    return null;
  },

  "code-cmdi-spawn-shell-true": (_url, _headers, body) => {
    for (const [, call] of body.matchAll(/spawn\s*\(([^)]{0,1000})/gi)) {
      const options = call!.search(/,\s*\{/);
      if (options === -1 || !/\bshell\s*:\s*true\b/.test(call!)) continue;
      const command = withoutQuotedText(call!.slice(0, options));
      if (/\+|\$\{/.test(command))
        return "child_process.spawn called with shell:true and a concatenated/interpolated command - command injection risk.";
    }
    return null;
  },

  "code-cmdi-exec": (_url, _headers, body) => {
    // exec itself or child_process's, never `/x/.exec("")`, and the text has to
    // be joined in the argument: a `+` further down a minified line is not.
    if (
      /(?:(?<![\w$.])|\b(?:child_?process|cp)\.|child_process["']\)\.)exec(?:Sync)?\s*\(\s*(?:"[^"\n]{0,300}"\s*\+|'[^'\n]{0,300}'\s*\+|`[^`]{0,300}\$\{)/i.test(
        body,
      )
    ) {
      return "child_process.exec with concatenated argument - shell injection risk.";
    }
    // Removed: "child_process.exec usage - audit first argument for user input."
    // Any exec() call fired this, including exec('git status') which is safe.
    return null;
  },

  "code-cmdi-os-exec": (_url, _headers, body) => {
    if (
      /(?<![a-z0-9$])os\.(?:system|exec[a-z]*|popen)\s*\([^)]*\+/i.test(body)
    ) {
      return "os.system / os.exec* / os.popen with concatenated input - shell injection.";
    }
    // Removed: "Python 'os' module imported - audit system/exec/popen callers."
    // Any Python file importing os fired this, including trivial os.path.join usage.
    return null;
  },

  "code-cmdi-bin-sh-concat": (_url, _headers, body) => {
    if (
      /["']\/bin\/sh\s+-c\s*["']\s*\+\s*\w+|"sh\s+-c\s*"\s*\+\s*\w+/i.test(
        body,
      ) ||
      // The same command as a list: {"/bin/sh", "-c", "ping " + host}.
      /["'](?:\/bin\/)?(?:ba)?sh["']\s*,\s*["']-c["']\s*,\s*(?:"[^"\n]{0,500}"|'[^'\n]{0,500}')\s*\+\s*\w/i.test(
        body,
      ) ||
      // And in Node and Deno: spawn("sh", ["-c", `ping ${host}`]).
      /["'](?:\/bin\/)?(?:ba)?sh["']\s*,\s*(?:\{\s*args\s*:\s*)?\[\s*["']-c["']\s*,\s*`[^`]{0,500}\$\{/.test(
        body,
      )
    ) {
      return "/bin/sh -c built via string concatenation - shell injection risk.";
    }
    return null;
  },

  "code-cmdi-popen": (_url, _headers, body) => {
    const runs =
      /\b(?:subprocess\.(?:Popen|call|run|check_output|check_call|getoutput|getstatusoutput)|Popen|os\.popen)\s*\(/gi;
    for (const { callee, args } of callsTo(body, runs)) {
      const popen = /^os\.popen/i.test(callee);
      const shell =
        popen ||
        /get(?:status)?output/i.test(callee) ||
        args.some((a) => /^shell\s*=\s*True$/i.test(a));
      // A command written out in full has nothing of anyone else's in it.
      if (!shell || !isComputed(args[0].replace(/^args\s*=/, ""))) continue;
      return popen
        ? "os.popen() - argument is passed to the shell verbatim."
        : "subprocess.Popen / call / run with shell=True - command injection risk.";
    }
    return null;
  },

  "code-cmdi-process-spawn": (_url, _headers, body) => {
    if (!STARTS_PROCESSES.test(body)) return null;
    const shell =
      /^["'`](?:\/bin\/)?(?:ba|z|da)?sh["'`]$|^["'`](?:cmd|powershell|pwsh)(?:\.exe)?["'`]$/i;
    for (const { args } of callsTo(
      body,
      /(?<![\w$])(?:spawn|execFile)(?:Sync)?\s*\(/g,
    )) {
      // Text and a variable joined into one string: the command itself, or
      // the line handed to a shell in the argument list.
      const command = shell.test(args[0])
        ? args[1]
        : /^["'`]/.test(args[0]) && args[0];
      if (
        command &&
        withoutStrings(command).includes("+") &&
        isComputed(command)
      ) {
        return "child_process.spawn/execFile built from concatenation - argument injection.";
      }
    }
    return null;
  },

  // ── SQL injection (code-sqli-*) ──────────────────────────────────────────

  "code-sqli-mongodb-where": (_url, _headers, body) => {
    for (const { args } of callsTo(body, /\$where["']?\s*:/g)) {
      const code = withoutStrings(args[0]);
      const compiled = /^(?:new\s+)?Function\s*\(/.test(args[0]);
      // function () { return this.a == this.b } is fixed code with no input.
      if (
        (compiled && isComputed(args[0].replace(/^(?:new\s+)?Function/, ""))) ||
        READS_REQUEST.test(code) ||
        (code.startsWith('""') && isComputed(args[0]))
      ) {
        return "MongoDB $where clause built from concatenation - server-side JS injection.";
      }
    }
    return null;
  },

  "code-sqli-mongodb-regex": (_url, _headers, body) => {
    if (isPage(body)) return null;
    // escapeRegExp(term), or the same written out: replace(/[...]/g, "\\$&").
    const escaped = /escape|\\\\\$&/i;
    const patterns =
      /(?<![\w$])["']?\$regex["']?\s*:|(?<![\w$.])(?:new\s+)?RegExp\s*\(/g;
    for (const { args } of callsTo(body, patterns)) {
      const code = withoutStrings(args[0]);
      if (
        !readsRequest(body, args[0]) &&
        !(
          /^(?:params|query|body)\s*(?:\??\.|\[)/.test(code) &&
          RUNS_ON_A_SERVER.test(body)
        )
      )
        continue;
      const names = code.match(/(?<![\w$.])[A-Za-z_$][\w$]*/g) ?? [];
      if (
        escaped.test(args[0]) ||
        names
          .slice(0, 4)
          .some((n) => assignmentsOf(body, n).some((v) => escaped.test(v)))
      )
        continue;
      return "MongoDB $regex / RegExp built from user input - data leak or ReDoS.";
    }
    // Removed: "$regex usage - audit the source of the pattern."
    // Any $regex: key fired this, including static patterns.
    return null;
  },

  "code-sqli-raw-query-string": (_url, _headers, body) => {
    if (SQL_JOINED_TO_REQUEST.test(body)) {
      return "SQL query concatenated with user input - SQL injection.";
    }
    // Removed: "Raw SQL query in source - audit concatenation with user input."
    // Any .query("...") with a string literal fired this, including parameterised
    // queries like .query("SELECT * FROM users WHERE id = ?", [id]).
    return null;
  },

  "code-sqli-template-literal-query": (_url, _headers, body) => {
    if (SQL_FILLED_FROM_REQUEST.test(body)) {
      return "SQL query via template literal interpolation - SQL injection.";
    }
    // Removed: "Tag-less template literal used in .query() - SQL injection risk."
    // Any .query(`...`) with a static template literal fired this.
    return null;
  },

  "code-sqli-mongoose-find-user": (_url, _headers, body) => {
    // Rails: User.find(params[:id]).
    if (isPage(body) || /^class \w{1,60} < /m.test(body)) return null;
    // $(form).find(query.selector) looks for an element.
    for (const { args, index } of callsTo(
      body,
      /\.find(?:One(?:And\w{1,20})?)?\s*\(/g,
    )) {
      if (
        /(?:\$\([^()\n]*\)|\$[\w$]*|jQuery\([^()\n]*\))$/.test(
          body.slice(Math.max(0, index - 80), index),
        )
      )
        continue;
      const filter = args[0].replace(
        /^JSON\.parse\s*\(\s*|^\{\s*\.\.\.\s*/,
        "",
      );
      if (!STARTS_WITH_REQUEST.test(filter)) {
        if (filtersByVisitorObject(body, filter, index))
          return "Mongoose .find() with user-supplied filter - operator injection risk.";
        continue;
      }
      // One value from the path is a string, which can hold no operator.
      if (
        /^(?:req|request)\.params\.\w|^(?:ctx\.)?params\.(?:\w*[iI]d|slug)\b|\.param\s*\(/.test(
          filter,
        )
      )
        continue;
      return "Mongoose .find() with user-supplied filter - operator injection risk.";
    }
    return null;
  },

  "code-sqli-sequelize-literal": (_url, _headers, body) => {
    for (const { args } of callsTo(body, /Sequelize\.literal\s*\(/gi)) {
      const code = withoutStrings(args[0]).replace(
        /(?:\.escape|\b(?:Number|parseInt|parseFloat))\s*\((?:[^()]|\([^()]*\))*\)/g,
        "",
      );
      if (READS_REQUEST.test(code)) {
        return "Sequelize.literal with user input - SQL injection risk.";
      }
    }
    return null;
  },

  // ── Deserialization (code-deser-*) ───────────────────────────────────────

  "code-deser-yaml-load": (_url, _headers, body) => {
    // A call that names a safe loader or schema on its own statement is safe.
    const unsafeLoad =
      /\byaml\.load\s*\((?![^\n;]{0,200}?\b(?:C?SafeLoader|BaseLoader|CORE_SCHEMA|JSON_SCHEMA|FAILSAFE_SCHEMA)\b)/i;
    // js-yaml's own load() builds plain data only, since version 4.
    if (unsafeLoad.test(body) && !/yaml\.safe_load|\bjs-yaml\b/i.test(body)) {
      return "yaml.load() without safe loader - arbitrary Python object instantiation.";
    }
    // Removed: "PyYAML imported - audit yaml.load vs yaml.safe_load usage."
    // Any yaml import fired this. Importing yaml is fine; only yaml.load() is risky.
    return null;
  },

  "code-deser-pickle-loads": (_url, _headers, body) => {
    if (PICKLE_LOADS_INPUT.test(body)) {
      return "pickle.loads() with untrusted bytes - arbitrary code execution risk.";
    }
    // Removed: "pickle imported - never unpickle untrusted data."
    // Any pickle import fired this, including pickle.dumps() which is safe.
    return null;
  },

  "code-deser-base64-eval": (_url, _headers, body) => {
    if (
      /\beval\s*\(\s*(?:atob|Buffer\.from\([^)]*['"]base64['"])/i.test(body) ||
      /\beval\s*\(\s*Buffer\.from\([^)]+,\s*['"]base64['"]/i.test(body)
    ) {
      return "eval(atob(...)) / eval(Buffer.from(..., 'base64')) - RCE via base64.";
    }
    return null;
  },

  "code-deser-jsonparse-newfunction": (_url, _headers, body) => {
    for (const [, args] of body.matchAll(
      /new\s+Function\s*\(([^)]{0,2000})/gi,
    )) {
      // What the new function's own text mentions is not what it is built from.
      const built = withoutQuotedText(args!);
      if (/JSON\.parse/i.test(built)) {
        return "new Function('return ' + JSON.parse(input)) - function body from attacker JSON.";
      }
      if (/(?<![\w$.])(?:req|request|body|params|query)\./i.test(built)) {
        return "new Function() with user-supplied source - arbitrary code execution.";
      }
    }
    return null;
  },

  "code-deser-node-serialize": (_url, _headers, body) => {
    if (
      /(?:\brequire\s*\(|\bimport\s*\(|\bfrom|\bimport)\s*["']node-serialize["']/.test(
        body,
      ) ||
      /(?<![\w$])serialize\.unserialize\s*\(/i.test(body)
    ) {
      return "node-serialize deserialize() - IIFE payload can achieve RCE.";
    }
    return null;
  },

  "code-deser-php-unserialize": (_url, _headers, body) => {
    if (PHP_UNSERIALIZE_INPUT.test(body)) {
      return "PHP unserialize() on user input - POP gadget chain / RCE risk.";
    }
    // Removed: "unserialize() call - audit source of bytes."
    // Any unserialize() fired this, including internal data serialization
    // that never touches user input.
    return null;
  },

  // ── SSRF (code-ssrf-*) ────────────────────────────────────────────────────

  "code-ssrf-fetch-port": (_url, _headers, body) => {
    const inside =
      /^https?:\/\/(?:(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0|169\.254\.169\.254|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})(?:[:/?#]|$)|(?:10|192\.168)\.(?:\d{1,3}\.){0,2}$)/i;
    for (const { args } of callsTo(body, /fetch\s*\(/gi)) {
      const end = endOfStringLiteral(args[0], 0, { interpolated: true });
      const text = args[0].slice(1, end - 1).split("${", 1)[0];
      if (end !== -1 && inside.test(text)) {
        return "fetch() targets loopback or cloud-metadata IP - SSRF risk.";
      }
    }
    return null;
  },

  "code-ssrf-fetch-user-input": (_url, _headers, body) => {
    for (const { args } of callsTo(body, /(?<![\w$.])fetch\s*\(/g)) {
      // Not request.url or request.clone(): an offline worker repeats those.
      const part = hostPart(args[0]);
      if (
        part &&
        (REQUEST_DATA.exec(part)?.index === 0 || isRequestData(body, part))
      )
        return "fetch() URL built from user input - SSRF.";
    }
    return null;
  },

  "code-ssrf-axios-user-input": (_url, _headers, body) => {
    if (isPage(body)) return null;
    for (const { args } of callsTo(
      body,
      /\baxios\s*(?:\.\s*(?:get|post|put|patch|delete|head|request)\s*)?\(/gi,
    )) {
      const named = args[0].startsWith("{")
        ? /[{,\s]url\s*:/.exec(args[0])
        : undefined;
      if (named === null) continue;
      const url = named
        ? expressionsFrom(args[0], named.index + named[0].length).list[0]
        : args[0];
      const part = hostPart(url);
      // In a template the host may be any variable that is not configuration.
      const picked =
        named &&
        /^\s*`/.test(url) &&
        part &&
        isComputed(part) &&
        !/^[\w$.]*(?:base|api|origin|endpoint|service|gateway|config|env|settings)/i.test(
          part,
        );
      if (
        picked ||
        (named && NAMED_AFTER_REQUEST.test(url)) ||
        hostFromRequest(body, url)
      ) {
        return "axios request with user-controlled URL - SSRF.";
      }
    }
    return null;
  },

  "code-ssrf-xhr-user-input": (_url, _headers, body) => {
    if (isPage(body) || !/\bXMLHttpRequest\b/.test(body)) return null;
    const onServer = RUNS_ON_A_SERVER.test(body);
    for (const { args } of callsTo(body, /\.open\s*\(/g)) {
      const address = args[1] ?? "";
      // In a browser's library params.url is what its caller asked for.
      if (
        hostFromRequest(body, address) &&
        (onServer || REQUEST_DATA.test(address))
      )
        return "XMLHttpRequest URL from user input - SSRF in server contexts.";
    }
    return null;
  },

  "code-ssrf-got-user-input": (_url, _headers, body) => {
    if (isPage(body)) return null;
    const asks =
      /(?<![\w$.])(?:got|undici)\s*(?:\.\s*(?:get|post|put|patch|delete|head|stream|fetch|request)\s*)?\(/g;
    for (const { args } of callsTo(body, asks)) {
      if (hostFromRequest(body, args[0])) {
        return "got / node-fetch / undici request with user URL - SSRF.";
      }
    }
    return null;
  },

  // ── ReDoS (code-redos-*) ─────────────────────────────────────────────────

  // code-redos-nested-quantifier and code-redos-catastrophic-backtrack removed:
  // their detection regexes were themselves O(n²) on 200KB+ HTML bodies,
  // hanging the scan server. No safe linear-time rewrite existed for the
  // detection patterns they used.

  // ── Redirects (code-redirect-*) ──────────────────────────────────────────

  "code-redirect-window-location-href": (_url, _headers, body) => {
    for (const { args } of callsTo(
      body,
      /(?<![\w$])(?:window|document|self)\.location(?:\.href)?\s*=(?!=)/g,
      { lines: true },
    )) {
      if (navigatesToInput(body, args[0])) {
        return "window.location.href assigned to user input - open redirect.";
      }
    }
    return null;
  },

  "code-redirect-location-replace": (_url, _headers, body) => {
    for (const { args } of callsTo(body, /(?<![\w$])location\.replace\s*\(/g)) {
      // Two arguments is a string's replace, on a field called location.
      if (args.length === 1 && navigatesToInput(body, args[0])) {
        return "location.replace() with user input - open redirect.";
      }
    }
    return null;
  },

  "code-redirect-top-location": (_url, _headers, body) => {
    // top.location = self.location is a page leaving somebody else's frame.
    for (const { args } of callsTo(
      body,
      /(?<![\w$])(?:top|parent)\.location(?:\.href)?\s*=(?!=)/g,
      { lines: true },
    )) {
      if (navigatesToInput(body, args[0])) {
        return "top.location / parent.location assigned to user input - iframe redirect.";
      }
    }
    return null;
  },

  // ── Prototype pollution (code-proto-pollution-*) ─────────────────────────

  "code-proto-pollution-deep-merge": (_url, _headers, body) => {
    // _.merge is code-proto-pollution-lodash-merge's job. The import names
    // these helpers too, and may give them another name.
    const alias =
      /["'](?:deepmerge|deep-extend)["']/.test(body) &&
      /(?:import\s+([\w$]{1,60})\s+from\s*|\b([\w$]{1,60})\s*=\s*require\s*\(\s*)["'](?:deepmerge|deep-extend)["']/.exec(
        body,
      );
    const name = escapeRegExp((alias && (alias[1] ?? alias[2])) || "");
    const merges = new RegExp(
      `(?:_\\.mergeWith|\\bdeep-?extend|\\bdeepmerge(?:\\.all)?|\\bextend${name ? `|(?<![\\w$.])${name}` : ""})\\s*\\(`,
      "gi",
    );
    for (const { callee, args } of callsTo(body, merges)) {
      if (/^extend/i.test(callee) && !/^(?:true|!0)$/.test(args[0])) continue;
      if (args.some((a) => READS_REQUEST.test(withoutStrings(a)))) {
        return "Deep merge helper used with user-controlled source - prototype pollution risk.";
      }
    }
    return null;
  },

  "code-proto-pollution-lodash-merge": (_url, _headers, body) => {
    // A name that is, starts with or ends in what a visitor sends. A target
    // and an object written in place are the site's own.
    const input =
      /^(?:[\w$]+\.)*(?:(?:req|request|body|input|user)(?:$|[A-Z_]\w*$)|\w+(?:Input|Body|Request)$)/;
    for (const { args } of callsTo(
      body,
      /(?:(?<![\w$])_|\blodash)\.(?:merge|defaultsDeep)\s*\(/g,
    )) {
      if (
        args
          .slice(1)
          .some((a) => READS_REQUEST.test(withoutStrings(a)) || input.test(a))
      ) {
        return "_.merge(target, userInput) - pre-4.17.12 lodash prototype pollution.";
      }
    }
    return null;
  },

  "code-proto-pollution-object-assign-proto": (_url, _headers, body) => {
    if (assignsParsedInput(body)) {
      return "__proto__ assignment / Object.assign with parsed JSON - pollution risk.";
    }
    return null;
  },

  "code-proto-pollution-recursive-merge": (_url, _headers, body) => {
    const writesProto = body.match(
      /Object\.keys\s*\(\s*\w+\s*\)\s*[\s\S]{0,80}function[^{]*\{[\s\S]{0,300}__proto__[\s\S]{0,60}/i,
    );
    if (writesProto && !skipsProtoKey(body, writesProto[0])) {
      return "Custom recursive merge iterates Object.keys - prototype pollution risk.";
    }
    if (!/merge/i.test(body)) return null;
    const merges =
      /\bfunction\s+([\w$]{0,40}merge[\w$]{0,40})\s*\([^)]{0,200}\)\s*\{|(?<![\w$])([\w$]{0,40}merge[\w$]{0,40})\s*[=:]\s*(?:async\s+)?(?:function\b[\w$\s]{0,60})?\([^)]{0,200}\)\s*(?:=>\s*)?\{/gi;
    for (const m of [...body.matchAll(merges)].slice(0, 200)) {
      const fn = expressionsFrom(body, m.index + m[0].length, {
        block: true,
      }).list.join(",");
      if (
        !/Object\.(?:keys|entries)\s*\(|\bfor\s*\([^;()]{0,80}\sin\s/.test(fn)
      )
        continue;
      // One level deep only sets the target's own keys. Reaching the shared
      // prototype takes a second step: the function again, or t[a][b] = v.
      const name = m[1] ?? m[2];
      const goesDeeper =
        new RegExp(`(?<![\\w$])${escapeRegExp(name)}\\s*\\(`).test(fn) ||
        /\]\s*\[[^\]]{1,80}\]\s*=(?!=)|Object\.assign\s*\(\s*[\w$.]{1,60}\[/.test(
          fn,
        );
      if (goesDeeper && !skipsProtoKey(body, fn)) {
        return "Custom recursive merge iterates Object.keys - prototype pollution risk.";
      }
    }
    return null;
  },

  // ── JWT (code-jwt-*) ──────────────────────────────────────────────────────

  "code-jwt-verify-no-secret": (_url, _headers, body) => {
    // A single-argument jwt.verify(token) call throws synchronously in the
    // real jsonwebtoken library ("secret or public key must be provided") --
    // it doesn't silently accept the token, so it isn't flagged here. The
    // actual silent-bypass footgun is passing an empty/undefined secret,
    // which the library treats as a (weak but real) verification key.
    // No `\s*` before the token argument: `[^,)]` already matches whitespace,
    // so `\s*[^,)]+` let both runs claim the same characters while the
    // mandatory `,` never arrived. `"jwt.verify( " + " \t".repeat(n)`
    // measured 379 ms at 16 KB and 19,524 ms at 128 KB. Bounding the run is
    // what caps the failed match at 200 steps per occurrence: a token
    // argument longer than that is not a real call.
    const pattern =
      /jwt\.verify\s*\([^,)]{1,200},\s*(?:''|""|``|undefined)\s*[,)]/i;
    const match = body.match(pattern);
    if (!match) return null;
    const idx = indexOfText(body, match[0]);
    const before = body.slice(Math.max(0, idx - 200), idx).toLowerCase();
    if (readsLikeDocs(before)) return null;
    return "jwt.verify() called with an empty/undefined secret - signature check can be bypassed.";
  },

  "code-jwt-decode-only": (_url, _headers, body) => {
    if (VERIFIES_JWT.test(body)) return null;
    if (trustsUnpackedToken(body))
      return "A login token is unpacked by hand and its content trusted - signature not validated.";
    for (const { args } of callsTo(body, /\bjwt\.decode\s*\(/gi)) {
      const checkOff = args.some((a) =>
        /^false$|verify\w*["']?\s*[:=]\s*false/i.test(a),
      );
      // PyJWT and jwt-simple check the signature when decode is given the key.
      const key =
        args.some((a) => /^(?:key|algorithms)\s*=/.test(a)) ||
        (args.length > 1 &&
          !/^(?:\{|\w+\s*=|["']{2}|(?:nil|None|null|undefined)$|\w*opt(?:ion)?s?$)/i.test(
            args[1],
          ));
      if (checkOff || !key) {
        return "jwt.decode() used without jwt.verify() - signature not validated.";
      }
    }
    return null;
  },

  "code-jwt-hs256-weak-secret": (_url, _headers, body) => {
    for (const { args } of callsTo(
      body,
      /\bjwt(?:\.|::)(?:sign|encode)\s*\(/gi,
    )) {
      const key = args[1] ?? "";
      if (
        /^(["'`])(?:(?!\1|\$\{).){1,15}\1$/.test(key) ||
        (/^[\w$]+$/.test(key) &&
          assignmentsOf(body, key).some((v) => WRITTEN_KEY.test(v.trim())))
      ) {
        return "jwt.sign with short/literal HS256 secret - brute-forceable.";
      }
    }
    return null;
  },

  "code-jwt-none-algorithm": (_url, _headers, body) => {
    // A whole word: disallowedAlgorithms: ["none"] turns such a token away.
    if (
      /(?<![\w$-])algorithms\s*[:=]\s*\[[^\]]{0,500}["']none["']/i.test(body)
    ) {
      return "JWT verifier accepts algorithms: ['none'] - token forgery risk.";
    }
    // Removed second branch: jwt.verify with any 'algorithms' key is CORRECT behavior.
    // Flagging correct usage was a false positive.
    return null;
  },

  // ── Trusted Types (code-csp-*) ────────────────────────────────────────────

  "code-csp-no-trustedtypes": (_url, headers, body) => {
    if (/trustedTypes\.createPolicy\s*\(/i.test(body)) return null;
    // A policy that enforces Trusted Types makes the browser refuse a string
    // assigned to a sink, so the sinks below are covered without a policy in
    // the page. code-csp-missing-trusted-types reports the page that has none.
    if (/require-trusted-types-for/i.test(getEffectiveCsp(headers, body)))
      return null;
    const scripts = inlineScriptContent(body);
    if (
      (/innerHTML\s*=|document\.write\s*\(/i.test(scripts) ||
        GLOBAL_EVAL.test(scripts)) &&
      !/trustedTypes/i.test(scripts)
    ) {
      return "DOM sinks without Trusted Types policy - prefer a sanitizing policy.";
    }
    return null;
  },

  "code-csp-missing-trusted-types": (_url, headers, body) => {
    const csp = getEffectiveCsp(headers, body);
    // The CSP directives are require-trusted-types-for and trusted-types.
    // This matched /trustedTypes/, the JavaScript API's camelCase name, which
    // no CSP ever contains, so every site that had correctly enforced Trusted
    // Types was still told it had not.
    if (
      !csp ||
      /require-trusted-types-for|(?:^|;)\s*trusted-types\b/i.test(csp)
    )
      return null;
    const scripts = inlineScriptContent(body);
    if (/innerHTML\s*=|document\.write\s*\(/i.test(scripts)) {
      return "Page renders dynamic HTML without Trusted Types enforcement.";
    }
    return null;
  },

  // ── Auth / storage / cookies (code-auth-*, code-cookie-*) ────────────────

  "code-auth-sessionstorage-passwords": (_url, _headers, body) => {
    // The key must be an EXACT password/passwd/pwd match (closing quote
    // right after), not a prefix -- a plain prefix match also fired on the
    // extremely common "show/hide password" UI toggle pattern
    // (sessionStorage.setItem("pwdVisible", ...) or
    // ("passwordResetRequested", ...)), neither of which stores an actual
    // password, just a boolean/flag.
    if (
      /sessionStorage\.setItem\s*\(\s*["'](?:password|passwd|pwd)["']\s*,/i.test(
        body,
      )
    ) {
      return "Plaintext password stored in sessionStorage.";
    }
    return null;
  },

  "code-cookie-samesite-none-http": (_url, headers, body) => {
    if (/SameSite\s*=\s*None/i.test(body) && !/;\s*Secure/i.test(body)) {
      return "SameSite=None cookie without Secure flag - browsers reject, leaks via HTTP.";
    }
    // AUDIT-008 follow-up: this used to read headers.get("set-cookie"),
    // which comma-joins every Set-Cookie header into one string (the Fetch
    // spec's Headers.get() combines multi-value headers; Set-Cookie is only
    // exempted from that via the separate getSetCookie() method). On a
    // response with multiple cookies, that join let one cookie's own
    // "Secure" attribute satisfy the /;\s*Secure/ test for a completely
    // different cookie's SameSite=None, and vice versa. It also only
    // checked for the presence of "SameSite=None" anywhere in that joined
    // blob without checking Secure at all in this branch, so it fired
    // whenever ANY cookie declared SameSite=None regardless of whether
    // Secure was present. Iterate each Set-Cookie header on its own (same
    // per-cookie approach as cookies.ts's set-cookie-samesite-none-no-secure)
    // so both flags are checked together against the same cookie.
    for (const cookie of getSetCookies(headers)) {
      if (/SameSite\s*=\s*None/i.test(cookie) && !/;\s*Secure/i.test(cookie)) {
        return "Set-Cookie uses SameSite=None without Secure - downgrade risk.";
      }
    }
    return null;
  },

  "code-cookie-missing-secure-http": (_url, headers, body) => {
    // Session-like cookies only, as the HttpOnly and SameSite twins judge: a
    // locale or consent cookie over plain HTTP is not a hijack. A
    // document.cookie write is judged by its own statement, not by a
    // "; Secure" written anywhere else on the page.
    const write = sessionLikeCookieWrites(body).find(
      (w) => !/;\s*Secure/i.test(w.assignment),
    );
    if (write) {
      return `The script's write of the session-like cookie "${write.name}" has no Secure flag, so the cookie can travel over plain HTTP.`;
    }
    // Per cookie. headers.get("set-cookie") comma-joins every Set-Cookie, so
    // one Secure cookie anywhere in the response hid every insecure one next
    // to it. code-cookie-samesite-none-http already made this fix.
    for (const cookie of getSetCookies(headers)) {
      const name = cookie.split("=")[0]?.trim() ?? "";
      if (!isSessionLikeName(name) || isSameSiteNone(cookie)) continue;
      if (isRemovedCookie(cookie)) continue;
      if (!/;\s*Secure(?:\s*;|\s*$)/i.test(cookie)) {
        return `Set-Cookie for '${name}' lacks the Secure flag - sent on plaintext connections.`;
      }
    }
    return null;
  },

  // ── Clickjacking (code-clickjack-*) ──────────────────────────────────────

  "code-clickjack-target-blank-js-href": (_url, _headers, body) => {
    const tags = openTags(body, "a");
    for (const tag of tags) {
      // Inert idioms (javascript:void(0), javascript:;, javascript:"") execute
      // nothing and are the standard no-op click-handler-only anchor pattern.
      if (
        !/href\s*=\s*["']\s*javascript\s*:(?!\s*(?:void\s*\(|;?\s*["']))/i.test(
          tag,
        )
      )
        continue;
      if (/target\s*=\s*["']_blank["']/i.test(tag)) {
        return "A link with target=_blank has a javascript: address, which runs code when clicked.";
      }
      return "A link has a javascript: address, which runs code when clicked.";
    }
    return null;
  },

  // ── Timing-safe compare (code-timing-*) ──────────────────────────────────

  "code-timing-hmac-equality": (_url, _headers, body) => {
    if (!/[!=]=/.test(body)) return null;
    const found = "HMAC comparison via === - byte-by-byte timing leak.";
    for (const { args, index, end } of callsTo(
      body,
      /(?<![\w$])(?:create)?hmac(?:sha\d{1,3}|md5)?\s*\(/gi,
    )) {
      if (!args[0]) continue;
      // createHmac(...).update(body).digest("hex") === given
      if (
        /^\)(?:\s{0,20}\.\s{0,20}\w{1,20}\s{0,3}\((?:[^()]|\([^()]*\)){0,300}\)){0,5}\s{0,20}[!=]==?/.test(
          body.slice(end, end + 1000),
        )
      )
        return found;
      // ...or kept in a variable first and compared further down.
      const name =
        /(?<![\w$.])([A-Za-z_$][\w$]{0,60})\s{0,3}=\s{0,20}(?:await\s)?\s{0,3}(?:[\w$]{1,40}\.)?$/.exec(
          body.slice(Math.max(0, index - 160), index),
        )?.[1];
      if (!name) continue;
      const mac = escapeRegExp(name);
      if (
        new RegExp(
          `(?<![\\w$.])${mac}\\s{0,3}[!=]==?(?!=|\\s{0,3}(?:null|undefined|void|["']))|[\\w$\\])]\\s{0,3}[!=]==?\\s{0,3}${mac}(?![\\w$.])`,
        ).test(body.slice(end, end + 2000))
      )
        return found;
    }
    return null;
  },

  // ── Cloud credentials (code-cloud-*) ─────────────────────────────────────

  "code-cloud-aws-hardcoded-credentials": (_url, _headers, body) => {
    const found = matchSecretPatterns(body, [
      {
        name: "AWS accessKeyId",
        pattern: /accessKeyId\s*:\s*["'][A-Z0-9]{16,}["']/g,
      },
      {
        name: "AWS secretAccessKey",
        pattern: /secretAccessKey\s*:\s*["'][A-Za-z0-9/+=]{30,}["']/g,
      },
    ]);
    return found.length > 0
      ? "Hardcoded AWS accessKeyId / secretAccessKey in @aws-sdk client."
      : null;
  },

  "code-cloud-aws-s3-upload-no-acl": (_url, _headers, body) => {
    if (!PUBLIC_READ_ACL.test(body)) return null;
    const uploads =
      /(?:\bPutObjectCommand|\bnew\s+Upload|\bmulterS3|\.(?:upload|putObject|put_object|upload_file(?:obj)?))\s*\(/gi;
    const names = new Set<string>();
    for (const { args } of callsTo(body, uploads)) {
      if (args.some((a) => PUBLIC_READ_ACL.test(a)))
        return "S3 PutObject / upload with ACL: public-read - world-readable objects.";
      for (const a of args) if (/^[A-Za-z_$][\w$]*$/.test(a)) names.add(a);
    }
    // s3.upload(params): the object was written just before.
    for (const name of [...names].slice(0, 20)) {
      if (objectsNamed(body, name).some((o) => PUBLIC_READ_ACL.test(o)))
        return "S3 PutObject / upload with ACL: public-read - world-readable objects.";
    }
    return null;
  },

  "code-cloud-azure-blob-upload-no-acl": (_url, _headers, body) => {
    // A level that is set, and not set to none: a read of the property and
    // PublicAccessType.None are how a private container is written.
    const opened =
      /public_?access(?:Type|Level)?["']?(?:\s*[:=](?!=)\s*|\.)(?!["']?(?:PublicAccess(?:Type)?\.)?(?:none|off|false|null|undefined|disabled)\b)["'\w]/i;
    for (const m of body.matchAll(
      /(?:Container_?Client|Blob_?Service_?Client|Block_?Blob_?Client)/gi,
    )) {
      if (opened.test(body.slice(m.index, m.index + 200)))
        return "Azure blob container accessLevel set to blob/container - public enumeration.";
    }
    if (
      /publicAccessLevel["']?\s*:\s*["'](?:blob|container)["']/i.test(body) ||
      (/azure|blob_?(?:service|container)/i.test(body) &&
        /accessLevel\s*:\s*["'](?:blob|container)["']|\.create(?:IfNotExists|Container)?\s*\([^)]{0,200}\baccess\s*:\s*["'](?:blob|container)["']|\.setAccessPolicy\s*\(\s*["'](?:blob|container)["']/i.test(
          body,
        ))
    ) {
      return "Azure blob container accessLevel set to blob/container - public enumeration.";
    }
    return null;
  },

  // ── Code-prefixed entries with category=headers (placed in code.ts) ──────

  "code-axios-defaults-baseurl": (_url, headers, body) => {
    const set =
      /\baxios(?:\.default)?\.defaults(?:\.baseURL|\[["'`]baseURL["'`]\])\s{0,20}(?:\|\||\?\?)?=(?!=)/gi;
    for (const { index } of callsTo(body, set)) {
      if (isInString(body, index)) continue;
      return "axios.defaults.baseURL set globally: every axios request on the page goes to that address.";
    }
    return null;
  },

  "code-eval-setinterval-string": (_url, _headers, body) => {
    for (const { args } of callsTo(
      body,
      /(?<![\w$])set(?:Timeout|Interval)\s*\(/gi,
    )) {
      const code = withoutStrings(args[0]);
      if (/=>|\bfunction\b/.test(code)) continue;
      // Text, or something joined to text. a[i + 1] is neither.
      if (/^""|\+\s*""|^[\w$.]+(?:\([^()]*\))?\s*\+(?!\+)/.test(code))
        return "setTimeout / setInterval with string argument - implicit eval().";
    }
    return null;
  },

  "code-object-assign-from-user": (_url, _headers, body) => {
    if (
      assignsParsedInput(body) ||
      [...assignedSources(body)].some((source) => isRequestData(body, source))
    ) {
      return "Object.assign from user input - prototype pollution / mass-assignment risk.";
    }
    // Removed: "Object.assign usage - audit second argument for user input."
    // Object.assign() is used ubiquitously in virtually every JavaScript app
    // for non-user-input operations. Any use fired this.
    return null;
  },

  "code-spread-into-globals": (_url, headers, body) => {
    // A handler of a server, where a bare `params` or `body` is the request's.
    const onServer =
      !isPage(body) && !looksBundled(body) && ANSWERS_REQUESTS.test(body);
    for (const { args } of callsTo(body, SPREADS_A_REQUEST)) {
      const name = /^[\w$]+$/.test(args[0]) ? args[0] : "";
      if (
        onServer ||
        readsRequest(body, args[0]) ||
        (name &&
          assignmentsOf(body, name).some((v) => UNTRUSTED_SOURCE.test(v)))
      )
        return "Spread of user input into object - prototype pollution / mass-assignment risk.";
    }
    return null;
  },

  "code-cookie-without-httponly": (_url, _headers, body) => {
    // Only a cookie the SCRIPT writes belongs here. A Set-Cookie header is
    // judged per cookie by cookie-httponly-missing and page-cookie-missing-
    // httponly; testing the joined header string fired on any site whose
    // cookies were not all flagged, including a lone `locale`.
    const write = sessionLikeCookieWrites(body)[0];
    if (!write) return null;
    return `A script writes the session-like cookie "${write.name}" with document.cookie. A cookie written from JavaScript can never be HttpOnly, so any script on the page can read it. Issue it from the server with Set-Cookie instead.`;
  },

  "code-cookie-write-no-samesite": (_url, _headers, body) => {
    const write = sessionLikeCookieWrites(body).find(
      (w) => !/SameSite/i.test(w.assignment),
    );
    if (!write) return null;
    return `A script writes the session-like cookie "${write.name}" with document.cookie and the write sets no SameSite attribute.`;
  },

  "code-window-open-without-noopener": (url, _headers, body) => {
    // Each call is read on its own. The old test was "a window.open( and no
    // 'noopener' anywhere on the page", so one unrelated rel="noopener" link
    // hid every call, and `[^)]*` ended a call at the first ")" inside it.
    let pageHost = "";
    try {
      pageHost = new URL(url).hostname;
    } catch {
      // a page URL that does not parse has no same-host exemption
    }
    let calls = 0;
    for (const m of body.matchAll(/\bwindow\.open\s*\(/g)) {
      if (++calls > 200) break;
      const { args, end } = callArguments(body, m.index + m[0].length - 1);
      const [target = "", name = "", features = ""] = args.map((a) => a.trim());
      // A blank window to write into, or one that replaces this one, hands
      // nothing to another page.
      if (target === "" || /^["'](?:about:blank)?["']$/i.test(target)) continue;
      if (/^["'](?:_self|_parent|_top)["']$/i.test(name)) continue;
      // A features string built elsewhere cannot be read here.
      if (features !== "" && constantString(features) === null) continue;
      if (/noopener|noreferrer/i.test(features)) continue;
      const literal = constantString(target);
      if (literal !== null) {
        let sameHost = !/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(literal);
        if (!sameHost) {
          try {
            sameHost = new URL(literal, url).hostname === pageHost;
          } catch {
            // an unparseable literal is left to report
          }
        }
        if (sameHost) continue;
      }
      if (/\.opener\s*=\s*null/.test(body.slice(end, end + 200))) continue;
      return "window.open() without noopener - reverse tabnabbing risk.";
    }
    return null;
  },

  "code-jquery-html": (_url, _headers, body) => {
    if (
      /\$\([^)]*\)\.html\s*\((?!\s*\)|\s*(["'])(?:(?!\1).)*\1\s*\)|\s*`[^`$]*`\s*\))/i.test(
        body,
      )
    ) {
      return "jQuery .html() with non-literal argument - DOM XSS sink.";
    }
    // Removed: "jQuery .html() usage - audit argument source."
    // The first branch already catches non-literal arguments. The fallback
    // fired when a static string literal was passed — that is safe.
    return null;
  },

  "code-jquery-global-event": (_url, headers, body) => {
    for (const { args } of callsTo(body, GLOBAL_LISTENER)) {
      // on(events, handler) names no selector, and an object in its place is
      // data for the handler.
      if (args.length < 3 || !/^["'`]/.test(args[0])) continue;
      if (args[1].startsWith("{") || !isComputed(args[1])) continue;
      return "jQuery global delegated event binding - audit selector for user-controlled markup.";
    }
    return null;
  },

  "code-local-storage-pii": (_url, headers, body) => {
    if (
      /localStorage\.setItem\s*\(\s*["'](?!user[_-]?(?:theme|lang|locale|timezone|tz|layout|sidebar|consent|agent)|name[_-]?space)(?:email|name|phone|address|ssn|user)/i.test(
        body,
      )
    ) {
      return "PII being written to localStorage - any XSS exfiltrates it.";
    }
    return null;
  },

  "code-service-worker-no-csp": (_url, headers, body) => {
    // A script file is ruled by the policy of the page that loads it.
    if (
      isPage(body) &&
      !headers.get("content-security-policy") &&
      // The prose view leaves a policy in a <meta> its name and not its text.
      !hasTagWith(
        body,
        "meta",
        /http-equiv\s{0,5}=\s{0,5}["']?content-security-policy(?![\w-])/i,
      ) &&
      !callsTo(
        body,
        /\bserviceWorker\s{0,5}\??\.\s{0,5}register\s{0,5}\(/g,
      ).next().done
    ) {
      return "Service worker registered but no Content-Security-Policy header found.";
    }
    return null;
  },

  "code-cookie-write-via-jquery": (_url, headers, body) => {
    // One argument reads a cookie, and an empty value removes it.
    const writes = [
      ...callsTo(body, /(?:\$|\bjQuery)\.cookie\s{0,5}\(/gi),
    ].some(
      ({ args }) =>
        args.length > 1 && !/^(?:null|undefined|""|'')$/.test(args[1]),
    );
    if (writes && !/HttpOnly/i.test(body)) {
      return "jQuery $.cookie write missing HttpOnly - readable from JS / XSS.";
    }
    return null;
  },

  "code-stripe-publishable-key": (_url, headers, body) => {
    const modes = Array.from(
      body.matchAll(/\bpk_(live|test)_([0-9a-zA-Z]{20,})/g),
    )
      // Clerk spells its keys the same way: the address of its API and a $,
      // in base64.
      .filter(
        ([, , value]) =>
          !isFillerValue(value) &&
          !/^[\w.-]+\.[a-z]{2,}\$/i.test(
            Buffer.from(value, "base64").toString("latin1"),
          ),
      )
      .map(([, mode]) => mode);
    if (modes.includes("live"))
      return "Stripe live publishable key in client source - rotate if unintended.";
    if (modes.includes("test"))
      return "Stripe test publishable key in client source - move to env config.";
    return null;
  },

  "code-react-refs-innerhtml": (_url, headers, body) => {
    const sets = /\bthis\.refs\.[\w$]+\.innerHTML\s*\+?=(?!=)/g;
    for (const { args } of callsTo(body, sets, { lines: true })) {
      if (buildsRawMarkup(args[0])) {
        return "React ref.innerHTML assignment - DOM XSS sink.";
      }
    }
    return null;
  },

  "code-angular-interpolation-bypass": (_url, headers, body) => {
    const bindings =
      /\[(innerHTML|ngStyle|ngClass)\]\s*=\s*(?:"([^"]{0,500})"|'([^']{0,500})')/gi;
    for (const m of body.matchAll(bindings)) {
      if (!isInTag(body, m.index)) continue;
      const [, name, double, single] = m;
      const value = (double ?? single).trim();
      // [ngClass]="{ 'is-open': open }" names every class it can set.
      const fixed =
        name.toLowerCase() === "innerhtml"
          ? !isComputed(value.replace(/\|\s*translate\b/, ""))
          : /^[{["']/.test(value);
      if (!fixed) {
        return "Angular property-binding bypass of interpolation - audit user content.";
      }
    }
    return null;
  },

  // "reflected-input": implementation lives in checks/content.ts. The id is
  // defined in checks-data/content.json, and resolveDetector looks in the
  // bundle that owns the definition first, so this copy never ran: the
  // registry answered every scan with content.ts's version. The DOM-XSS
  // matching that was here is now the whole of that one.

  // ── Additional eval-family sinks (code-eval-*) ───────────────────────────

  "code-eval-vm-module": (_url, _headers, body) => {
    if (!isServerCode(body)) return null;
    for (const { args, index } of callsTo(
      body,
      /\bvm\.(?:runIn(?:New|This)?Context|compileFunction|Script)\s*\(/g,
    )) {
      if (holdsVisitorText(body, args[0], index))
        return "Node.js vm module (runInNewContext/runInThisContext/Script) executed with request-derived source — sandbox escape / RCE risk.";
    }
    return null;
  },

  "code-eval-request-input": (_url, _headers, body) => {
    if (!isServerCode(body)) return null;
    const runs = /^(?:async\s{1,5})?def\s/m.test(body)
      ? /(?<![\w$.])(?:eval|exec)\s*\(/g
      : /(?<![\w$.])(?:eval|Function)\s*\(/g;
    for (const { args, index } of callsTo(body, runs)) {
      if (args.some((arg) => holdsVisitorText(body, arg, index)))
        return "The server runs text from the request as program code.";
    }
    return null;
  },

  "code-debug-mode-on": (_url, _headers, body) => {
    if (isPage(body) || /^```/m.test(body)) return null;
    const found = (what: string) => `The source code ${what}.`;
    if (
      /<customErrors\b[^>]{0,200}\bmode\s{0,5}=\s{0,5}["']Off["']/i.test(body)
    )
      return found("turns custom error pages off (customErrors)");
    if (
      /^DEBUG\s{0,5}=\s{0,5}True\b/m.test(body) &&
      /^(?:ALLOWED_HOSTS|INSTALLED_APPS)\s{0,5}=/m.test(body) &&
      !/^DEBUG\s{0,5}=\s{0,5}(?!True\b)\S/m.test(body)
    )
      return found("sets DEBUG = True for Django");
    // Under this guard a production server never runs the line, unless the
    // file is started by hand for every address.
    const guarded = /^if __name__ ==/m.test(body);
    for (const { args } of callsTo(body, /(?<![\w$.])app\.run\s*\(/g)) {
      const options = args.join();
      if (
        /\bdebug\s*=\s*True\b/.test(options) &&
        (!guarded || /["']0\.0\.0\.0["']/.test(options))
      )
        return found("starts Flask with debug=True");
    }
    if (!isServerCode(body)) return null;
    if (
      /\bini_set\(\s{0,5}["']display_errors["']\s{0,5},\s{0,5}(?:1|true|["'](?:1|on|true)["'])\s{0,5}\)/i.test(
        body,
      )
    )
      return found("turns display_errors on");
    for (const { args, index } of callsTo(
      body,
      /(?<!\b(?:process|parent\w{0,20}|worker|_?std(?:err|out)|log(?:ger)?))\.(?:send|json|end|write)\s*\(|\breturn\s(?=\s{0,5}(?:str\(\s{0,5})?traceback\.format_exc\()/g,
      { lines: true },
    )) {
      if (
        args.some((arg) =>
          /(?<![\w$.])(?:err|error|ex|exc|e)\.stack\b|\btraceback\.format_exc\(/.test(
            withoutStrings(arg),
          ),
        ) &&
        !/NODE_ENV|\bis_?dev|development|\bdebug\b/i.test(
          body.slice(Math.max(0, index - 300), index + 200),
        )
      )
        return found("sends the stack trace of an error to the visitor");
    }
    return null;
  },

  "code-csrf-protection-off": (_url, _headers, body) => {
    if (isPage(body) || /^```/m.test(body)) return null;
    const found =
      "The source code switches off the framework's own protection against forged requests.";
    // A caller that proves itself another way has no cookie to ride on.
    const provesItself =
      /webhook|signature|hmac|bearer|api_?key|authorization|STATELESS|oauth2ResourceServer|jwt|ActionController::API/i;
    const SWITCHES_OFF =
      /^[ \t]{0,20}@csrf_exempt\b|\.csrf\(\s{0,5}(?:\w{1,40}\s{0,5}->\s{0,5}\w{1,40}\.disable\(|AbstractHttpConfigurer::disable)|\.csrf\(\)\s{0,20}\.disable\(|\bskip_before_action\s{1,5}:verify_authenticity_token\b|#[ \t]{0,5}["']django\.middleware\.csrf\.CsrfViewMiddleware["']|(?:\$except\s{0,5}=|\bvalidateCsrfTokens\(\s{0,10}except:)\s{0,5}\[\s{0,10}["']\*["']|\bWTF_CSRF_ENABLED["']?\]?\s{0,5}=\s{0,5}False\b|\bcsrfPrevention\s{0,5}:\s{0,5}false\b/gm;
    for (const { index } of body.matchAll(SWITCHES_OFF)) {
      const near = body.slice(Math.max(0, index - 800), index + 800);
      if (!provesItself.test(near) && !/\bTESTING\b|unittest|pytest/.test(near))
        return found;
    }
    return null;
  },

  "code-cors-request-origin": (_url, _headers, body) => {
    if (!isServerCode(body)) return null;
    const found =
      "The server allows any site that asks and accepts the visitor's cookies from it.";
    for (const { args } of callsTo(
      body,
      /(?<![\w$])(?:cors|register|enableCors)\s*\(/g,
    )) {
      const options = args.join();
      if (
        /\bcredentials\s*:\s*true\b/.test(options) &&
        /\borigin\s*:\s*(?:true\b|\(\s*\w+\s*,\s*(\w+)\s*\)\s*=>\s*\1\(\s*null\s*,\s*true\s*\))/.test(
          options,
        )
      )
        return found;
    }
    for (const { callee, args, index } of callsTo(
      body,
      /\b(?:setHeader|header|set|append)\s*\((?=\s{0,20}["']Access-Control-Allow-Origin)|["']Access-Control-Allow-Origin["']\s{0,5}(?:\]\s{0,5}=|:)/gi,
      { lines: true },
    )) {
      // PHP writes the name and the value as one text.
      const value = ((callee.endsWith("(") && args[1]) || args[0]).replace(
        /^["'][^"']*["']\s*\.\s*/,
        "",
      );
      const values = /^[A-Za-z_$][\w$]*$/.test(value)
        ? [...setBefore(body, value, index), ...pickedFrom(body, value)]
        : [value];
      if (!values.some((v) => REQUEST_ORIGIN.test(v))) continue;
      const near = body.slice(Math.max(0, index - 1000), index + 1000);
      if (
        /Access-Control-Allow-Credentials["']?\]?\s{0,5}[,:=]\s{0,5}["']?true/i.test(
          near,
        ) &&
        !CHECKS_ORIGIN.test(body.slice(Math.max(0, index - 800), index + 200))
      )
        return found;
    }
    return null;
  },

  "code-xss-response-html": (_url, _headers, body) => {
    if (!isServerCode(body)) return null;
    // What PHP echoes is HTML unless a header says otherwise.
    if (
      /^\s*<\?php/.test(body) &&
      !/Content-Type:\s{0,5}(?:application\/|text\/(?!html))/i.test(body)
    )
      for (const { 1: text, index } of body.matchAll(
        /(?:(?<![\w$>:])(?:echo|print)\b|<\?=)\s{0,5}([^;\n]{1,200})/g,
      ))
        if (holdsVisitorText(body, text, index))
          return "The server writes text from the request into its HTML without escaping it.";
    for (const { callee, args, index } of callsTo(
      body,
      /\bres(?:ponse)?\.(?:send|end|write)\s*\(|\b(?:(?:Next)?Response|HTMLResponse|HttpResponse|make_response)\s*\(|\bmark_safe\s*\(|\b(?:return|echo)\s(?=\s{0,5}f?["'])|\bgetWriter\(\)\s{0,5}\.\s{0,5}(?:print(?:ln)?|write|append)\s*\(|\bfmt\.Fprint(?:f|ln)?\s*\(|\brender\s{1,5}html:\s{0,5}(?=["'])|(?<![\w$.])Content\s*\((?=[^\n]{1,400}["']text\/html)|(?<![\w$.])(?:c\.html|reply\.send)\s*\(|(?<![\w$.])ctx\.(?:body|response\.body)\s*=(?!=)/g,
      { lines: true },
    )) {
      const options = args.slice(1).join();
      if (/^(?:Next)?Response\b/.test(callee) && !/text\/html/i.test(options))
        continue;
      if (/json|text\/plain/i.test(options)) continue;
      if (
        /text\/plain|\.type\(\s*["'](?:te?xt(?!\/html)|json)/i.test(
          body.slice(Math.max(0, index - 300), index),
        )
      )
        continue;
      // Go names the answer first, then the text, then what goes in it.
      if (/Fprint/.test(callee))
        args.splice(0, args.length, args.slice(1).join(" + "));
      const answers = (
        /^[A-Za-z_$][\w$]*$/.test(args[0])
          ? setBefore(body, args[0], index)
          : [args[0]]
      ).map(templateOf);
      if (
        answers.some(
          (html) =>
            /<[a-z][\w-]{0,20}[\s>/]/i.test(html) &&
            // The html tag of Hono and others escapes what it is given.
            !/^html\s{0,5}`/.test(html) &&
            holdsVisitorText(body, html, index),
        )
      )
        return "The server writes text from the request into its HTML without escaping it.";
    }
    return null;
  },

  "code-eval-groovyshell": (_url, _headers, body) => {
    if (
      /new\s+GroovyShell\s*\([^()]{0,100}\)\s*\.\s*evaluate\s*\(\s*(?:request|req|params)\s*[.[]/i.test(
        body,
      )
    ) {
      return "GroovyShell.evaluate() called with request data — arbitrary Groovy/Java code execution risk.";
    }
    return null;
  },

  "code-eval-php-assert-string": (_url, _headers, body) => {
    // assert($_GET["x"] !== "") tests a comparison; the value itself, or a
    // string it is placed in, is what gets run.
    if (
      /\bassert\s*\(\s*(?:\$_(?:GET|POST|REQUEST|COOKIE)\s*(?:\[[^\]\n]{0,100}\]\s*){0,3}[),.]|"[^"\n]{0,300}\$_(?:GET|POST|REQUEST|COOKIE)\b)/i.test(
        body,
      )
    ) {
      return "PHP assert() called with user input — assert() evaluates string arguments as PHP code (CVE-class RCE).";
    }
    // A method of that name is SQLite's in Python and sql.js.
    if (
      /(?<!\.\s{0,5}|->\s{0,5}|::|\b(?:function|def)\s{1,5})\bcreate_function\s*\(/i.test(
        body,
      )
    ) {
      return "PHP create_function() detected — internally uses eval(); deprecated and removed in PHP 8. Replace with an anonymous function.";
    }
    return null;
  },

  // ── Additional insecure deserialization sinks (code-deser-*) ─────────────

  "code-deser-dotnet-binaryformatter": (_url, _headers, body) => {
    if (
      /new\s+BinaryFormatter\s*\(\s*\)/.test(body) &&
      // .NET's class, not a page's own number formatter of the same name.
      /\.Deserialize\s*\(|\bFormatters\.Binary\b/.test(body)
    ) {
      return "BinaryFormatter usage detected — Microsoft has deprecated it as fundamentally unsafe; deserializing untrusted data with it enables RCE.";
    }
    return null;
  },

  "code-deser-java-objectinputstream": (_url, _headers, body) => {
    const hasUserStream =
      /new\s+ObjectInputStream\s*\([^;]{0,300}?(?:request\.|req\.|getInputStream\(\))/i.test(
        body,
      );
    // An ObjectInputFilter is Java's own allow list of classes.
    if (
      hasUserStream &&
      /\.readObject\s*\(\s*\)/.test(body) &&
      !/\bObjectInputFilter\b/.test(body)
    ) {
      return "ObjectInputStream constructed from request data with readObject() called — classic Java deserialization RCE gadget-chain sink.";
    }
    return null;
  },

  "code-deser-ruby-marshal-load": (_url, _headers, body) => {
    // Through a decoder too, but Marshal.load(Marshal.dump(params)) is a copy.
    if (
      /Marshal\.load\s*\(\s*(?:(?!Marshal\b)[\w.:]{1,60}\s*\(\s*){0,3}(?:params|request|req|cookies)\b/i.test(
        body,
      )
    ) {
      return "Ruby Marshal.load() called with request/params data — Marshal.load can instantiate arbitrary objects, a known RCE gadget-chain sink.";
    }
    return null;
  },
};

/**
 * Detectors that already decide, per match, whether a hit sits inside a
 * documentation block. matchSecretPatterns reports a secret shown in a <pre>
 * differently from one shipped in live code, so it needs the full body and
 * must not be handed a pre-stripped one.
 */
const JUDGES_DOC_BLOCKS_ITSELF = new Set([
  "password-hash-exposed",
  "hardcoded-secrets",
  "hardcoded-secrets-high-risk",
  "hardcoded-secrets-client-exposed",
  "hardcoded-secrets-low-risk",
  "code-cloud-aws-hardcoded-credentials",
]);

/**
 * Detectors whose evidence is text on the page rather than code in it, so they
 * read the body with only the example blocks removed. A default credential
 * pair or an SSTI probe's echo is printed into the page as text; an XML
 * DOCTYPE and a meta-delivered CSP live in markup the prose view blanks; a
 * publishable key is as often in a data-* attribute as in a script.
 */
const READS_PAGE_TEXT = new Set([
  // Its value may hold markup, and the other view ends a tag at the first ">".
  "code-xss-vue-v-html-dynamic",
  "code-angular-interpolation-bypass",
  "default-credentials",
  "ssti-indicators",
  "path-traversal-indicators",
  "ldap-injection-indicators",
  "xml-external-entity",
  "code-stripe-publishable-key",
  "code-csp-missing-trusted-types",
]);

/**
 * Every other detector here looks for a source-code pattern (string-built SQL,
 * exec with a shell, unsafe deserialisation, an SSRF-shaped fetch), and reads
 * the page as stripProse leaves it: tags, behavioural attributes and authored
 * script, without the prose. Removing only the <pre> and <code> examples was
 * not enough, because a page about a vulnerability names the vulnerable call
 * in its headings, link text and data attributes too: this product's check
 * catalog alone raised create_function() at critical and HMAC === at high. Both
 * strips are memoised, so each costs one pass per body however many detectors
 * and modules read it.
 */
const withoutProse = withProseStripped(rawDetectors);
const withoutExamples = withDocBlocksStripped(rawDetectors);

/**
 * An Authorization header with the login itself in it: encoded, or as constant
 * text inside btoa(). `btoa(user.value + ":" + pass.value)` sends what the
 * visitor typed and gives nothing away.
 */
const BASIC_LOGIN =
  /Authorization["'`]?\]?\s{0,20}[:,=]\s{0,20}["'`]?Basic\s{1,5}(?:([A-Za-z0-9+/]{8,400}={0,2})(?![\w{])|(?:["']\s{0,20}\+\s{0,20}|\$\{\s{0,20})(?:window\.)?(?:btoa|Buffer\.from)\s{0,5}\(\s{0,20}((?:["'`][^"'`$\n]{0,200}["'`]\s{0,20}(?:\+\s{0,20})?){1,5})[),])/gi;

function basicLoginIn(body: string): boolean {
  for (const [, encoded, written] of body.matchAll(BASIC_LOGIN)) {
    let login = (written ?? "").replace(/["'`]\s*\+?\s*["'`]?/g, "");
    try {
      if (encoded) login = atob(encoded);
    } catch {
      continue;
    }
    const colon = login.indexOf(":");
    if (colon > 0 && isPlausibleCredentialValue(login.slice(colon + 1)))
      return true;
  }
  return false;
}

export const detectors: Record<string, DetectFn> = Object.fromEntries(
  Object.entries(rawDetectors).map(([id, fn]) => [
    id,
    JUDGES_DOC_BLOCKS_ITSELF.has(id)
      ? fn
      : READS_PAGE_TEXT.has(id)
        ? withoutExamples[id]
        : withoutProse[id],
  ]),
);
