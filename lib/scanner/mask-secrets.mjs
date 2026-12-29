/**
 * Blanks passwords, keys and tokens out of text.
 *
 * A finding quotes the page it came from, and the quote is copied into
 * history, exports, AI reviews and shared reports. So the value itself never
 * goes in: enough of it stays to find it again on the page.
 *
 * One rule for every place it is needed: new scans (dedupe.ts, which every
 * scan's findings pass through), everything sent to an AI provider
 * (lib/ai/transport.ts, lib/ai/chat/model.ts), and the scans already saved
 * (scripts/maintenance/mask-saved-secrets.mjs). Plain .mjs because that script
 * runs in the image without a TypeScript step.
 *
 * Masking a second time changes nothing, and lines keep their numbers. The
 * text can be JSON, so a quote may arrive with backslashes before it. The text
 * is the scanned site's own, so no pattern may read a stretch of it twice: an
 * open-ended repeat either cannot fail, or matches anyway and lets the callback
 * decide (COOKIE, JWT).
 */

/** Already masked, by this file or by a check that did it itself. */
const MASKED = /\*{3}|redacted|\u2026/i;

/** What sits where a value would, without being one. */
const NOT_A_VALUE =
  /^(?:true|false|null|undefined|none|required|optional|missing|disabled|enabled|exposed|found|visible|text|string|number|password|passwd|token|secret|value|this|document|window|x+)$|^(?:\$\{|\{\{?|<|%[A-Za-z_]+%|\w{0,10}your[-_ ]|example[-_ ]|(?:[a-z]{2,4}_){1,2}\.{3})/i;

/**
 * An unquoted "value" that is source code naming where the secret comes from:
 * a call, user.password, an environment variable, newPassword. Blanking those
 * would hide the code a review is about, and protects nothing.
 */
const CODE =
  /^(?:await|new|async|function|return|typeof|self|str|bool|any|unknown)$|^[A-Za-z_$][\w$.?]{0,80}[([]|^[a-z_$]{0,30}(?:password|passwd|pwd|token|secret|key)[a-z_$]{0,30}[)\]};]{0,3}$|^(?=[\w$.?]{0,120}(?:^|\.)(?:process|env|environ|req|request|res|body|data|params|query|headers|this|self|state|props|user|settings|config|options|args|form|value|password|token|secret|key)(?:$|[.?)\]};]))[A-Za-z_$][\w$]{0,40}(?:\??\.[A-Za-z_$][\w$]{0,40}){1,6}[)\]};]{0,3}$/i;

/**
 * What is kept stops at a backslash: half an escape would break the JSON the
 * text may be, and a page could then write outside its own quotes.
 *
 * @param {string} value
 */
function blank(value) {
  if (MASKED.test(value) || NOT_A_VALUE.test(value)) return value;
  const long = value.length >= 24;
  const head = value.slice(0, long ? 4 : 2).replace(/\\[^]*/, "");
  const tail = long ? value.slice(-4).replace(/[^]*\\/, "") : "";
  return `${head}****${tail}`;
}

/** Backslashes inside a value. Those before a quote belong to the quote. */
const ESCAPES = "\\\\+(?![\"'`\\\\])";

const PASSWORD_NAME = "password|passwd|passphrase|pwd";
// Not "credentials": it heads a list of names, or is fetch's own option.
const SECRET_NAME =
  "secret|token|(?:api|access|private|auth|account)[_-]?key|credential(?!s)";

/** name = "value", quoted: the quotes say where the value ends. */
const QUOTED = new RegExp(
  `((?:${PASSWORD_NAME}|${SECRET_NAME})\\w{0,20}\\\\{0,7}["'\`]?\\s{0,5}[:=]\\s{0,5}\\\\{0,7}["'\`])((?:[^"'\`\\\\\\r\\n]|${ESCAPES}){4,})`,
  "gi",
);
/** password: value, unquoted, as people write it in a comment. */
const BARE_PASSWORD = new RegExp(
  `((?:${PASSWORD_NAME})\\w{0,20}(?:\\s{0,5}[:=]\\s{0,5}|%3D))((?:[^\\s"'\`<>&;,\\\\]|${ESCAPES}){4,})`,
  "gi",
);
/**
 * token: value, unquoted. The words are common in our own sentences ("access
 * token: exposed"), so the value has to look like one.
 */
const BARE_SECRET = new RegExp(
  `((?:${SECRET_NAME})\\w{0,20}(?:\\s{0,5}[:=]\\s{0,5}|%3D))((?=[^\\s"'\`<>&;,]{0,200}[\\d_%/+-])(?:[^\\s"'\`<>&;,\\\\]|${ESCAPES}){8,}|(?:[^\\s"'\`<>&;,\\\\]|${ESCAPES}){16,})`,
  "gi",
);
/** A parameter in an address whose value lets someone in. */
const ADDRESS_PARAM =
  /([?&;#](?:key|sig|signature|auth|authorization|session|sessionid|sid|jwt|code|otp|hash|x-amz-signature|x-amz-security-token|x-goog-signature)=)([^&#\s"'`<>\\]{8,})/gi;
/** The password of user:password@host. */
const ADDRESS_LOGIN = /(:\/\/[^\s/:@"'`<>]{0,200}:)([^\s/@"'`<>]{1,200})(?=@)/g;
/** An address that is itself the key: webhooks, bots, reset and invite links. */
const ADDRESS_PATH =
  /((?:discord(?:app)?\.com\/api\/webhooks|hooks\.slack\.com\/(?:services|workflows|triggers)|api\.telegram\.org)\/|\/(?:reset|verify|confirm|invite|magic|activate|token)[\w-]{0,30}\/(?=[\w.~-]{0,200}\d))([\w.~:/-]{16,})/gi;
/**
 * The value of a cookie, told by the attribute after it. No attribute, no
 * cookie. Only looked at, never taken: "domain-sid=" starts like one and is
 * the next cookie.
 */
const COOKIE =
  /((?<![\w.$-])(?!(?:max-age|expires|path|domain|samesite)=)[\w.$-]{1,80}=)([^;\s"'`,\\]{8,})(?=(;\s{0,3}(?:path|httponly|secure|samesite|max-age|expires|domain|partitioned)\b)?)/gi;
const AUTH_HEADER = /(\b(?:bearer|basic)\s{1,5})([\w.~+/=-]{12,})/gi;
/** A signed token: a header, and the dot that tells it from other base64. */
const JWT = /\b(eyJ[\w-]{8,})(\.[\w-]{4,}(?:\.[\w-]*)?)?/g;
/** Values that are secret wherever they stand, by their own prefix. */
const KNOWN =
  /()\b((?:sk|rk|whsec)_(?:live_|test_)?\w{16,}|vr_live_\w{16,}|sk-[\w-]{20,}|gh[opsur]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|npm_\w{30,}|xox[abeoprs]-[\w-]{10,}|SG\.[\w-]{16,}\.[\w-]{16,}|AIza[\w-]{30,}|(?:AKIA|ASIA)[A-Z0-9]{16})/g;
const PEM = new RegExp(
  `(-----BEGIN [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----)((?:[A-Za-z0-9+/=\\s]|${ESCAPES}){8,})`,
  "g",
);

/**
 * The text with every password, key and token in it blanked.
 *
 * @param {string} text
 * @returns {string}
 */
export function maskSecrets(text) {
  /** @param {string} _all @param {string} before @param {string} value */
  const mask = (_all, before, value) => before + blank(value);
  /** @param {string} all @param {string} before @param {string} value */
  const maskBare = (all, before, value) =>
    CODE.test(value) ? all : before + blank(value);
  return text
    .replace(
      PEM,
      (_all, before, key) => `${before}****${key.replace(/[^\n]+/g, "")}`,
    )
    .replace(ADDRESS_LOGIN, mask)
    .replace(ADDRESS_PATH, mask)
    .replace(QUOTED, mask)
    .replace(BARE_PASSWORD, maskBare)
    .replace(BARE_SECRET, maskBare)
    .replace(ADDRESS_PARAM, mask)
    .replace(COOKIE, (all, before, value, attribute) =>
      attribute ? before + blank(value) : all,
    )
    .replace(AUTH_HEADER, mask)
    .replace(JWT, (all, _header, rest) => (rest ? blank(all) : all))
    .replace(KNOWN, mask);
}

/**
 * Every string inside a JSON value masked. The same value back when nothing
 * changed.
 *
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function maskStrings(value) {
  const before = JSON.stringify(value);
  if (before === undefined) return value;
  const after = JSON.stringify(value, (_key, v) =>
    typeof v === "string" ? maskSecrets(v) : v,
  );
  return after === before ? value : JSON.parse(after);
}

/** Older scans quoted a token's whole payload; its claim names are enough. */
const PAYLOAD_LABEL = "JWT payload";

/** @param {string} payload */
function claimNames(payload) {
  const names = [...payload.matchAll(/"([\w.:/-]{1,60})"\s{0,3}:/g)];
  return names.length > 0 ? names.map((m) => m[1]).join(", ") : payload;
}

/**
 * The finding with its quoted text masked. The same object when there was
 * nothing to mask, so a caller can tell whether anything changed. The id is
 * left alone: it was made from the unmasked quote, and people's own marks
 * hang on it.
 *
 * @template {object} T
 * @param {T} finding
 * @returns {T}
 */
export function maskFinding(finding) {
  /** @type {Record<string, unknown>} */
  const out = { ...finding };
  let changed = false;
  for (const key of ["evidence", "aiReason"]) {
    const text = out[key];
    if (typeof text !== "string") continue;
    const masked = maskSecrets(text);
    if (masked !== text) {
      out[key] = masked;
      changed = true;
    }
  }
  if (Array.isArray(out.evidenceExcerpts)) {
    const excerpts = out.evidenceExcerpts.map((e) => {
      if (typeof e?.value !== "string") return e;
      const value =
        e.label === PAYLOAD_LABEL ? claimNames(e.value) : maskSecrets(e.value);
      return value === e.value ? e : { ...e, value };
    });
    if (excerpts.some((e, i) => e !== out.evidenceExcerpts[i])) {
      out.evidenceExcerpts = excerpts;
      changed = true;
    }
  }
  // What the AI review wrote: its own words, and the line it points at.
  const checks = maskStrings(out.aiChecks);
  if (checks !== out.aiChecks) {
    out.aiChecks = checks;
    changed = true;
  }
  return changed ? /** @type {T} */ (out) : finding;
}
