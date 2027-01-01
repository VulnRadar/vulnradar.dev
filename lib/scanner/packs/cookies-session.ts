import { excerpt } from "../check-types";
import type { CookieInfo, PageContext } from "../page-context";
import type { CheckPack, PackPageCheck } from "./types";

/**
 * Check pack: what cookie VALUES say.
 *
 * The attribute checks (Secure, HttpOnly, SameSite, prefixes, domain, a
 * lifetime over a year) already exist in checks-data/cookies.json and
 * page-checks/cookies.ts. This pack reads the value itself, and only reports
 * what the response shows: a signature that verifies with a published default
 * secret, a token whose claims say something, a value that is a serialized
 * object, an attribute on a cookie that is a session.
 *
 * Left out on purpose, because an existing check already reports it:
 *   - a JWT cookie with alg none: page-jwt-alg-none reads cookie values
 *   - a session id in a query string: exposed-session-id (this pack only reads
 *     the ;jsessionid= path parameter, which that check does not)
 *   - a ;jsessionid= that opens with 16 hex digits, Tomcat's form:
 *     token-exposure reads it from the page source
 *   - a session cookie lasting over a year: cookie-expires-too-far (the
 *     Max-Age check here stops at a year, so the two never name one cookie)
 * and because no published secret exists to verify against: Laravel's APP_KEY
 * (a cookie there is AES-encrypted, and the key is random per app) and Rails'
 * secret_key_base.
 *
 * Kept, but folded into its twin: a JWT cookie valid for over 90 days is also
 * read by api-jwt-long-lived-token, so session-cookie-jwt-lifetime-over-30-days
 * shares its dedupeGroup and the one cookie is shown once.
 *
 * No request is sent and no secret is ever tried against the site: every
 * signature is recomputed here over the cookie the response already carried.
 * Evidence never prints a cookie value or the secret that matched.
 */

/* ───────────────────────── hashing, no Node module ───────────────────────── */

// A pack file imports no Node module (browser-safe.test.ts), and a page check
// runs synchronously, so the two digests the signing schemes below use are
// written out. tests/lib/scanner/packs/cookies-session.test.ts holds both to
// node:crypto's answers.

const rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n));
const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

/** The message with its 0x80 byte, zeros and 64-bit bit length, ready to be read as words. */
function padMessage(data: Uint8Array): DataView {
  const total = (((data.length + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(total);
  buf.set(data);
  buf[data.length] = 0x80;
  const view = new DataView(buf.buffer);
  const bits = data.length * 8;
  view.setUint32(total - 8, Math.floor(bits / 2 ** 32));
  view.setUint32(total - 4, bits % 2 ** 32);
  return view;
}

function sha1(data: Uint8Array): Uint8Array {
  const view = padMessage(data);
  let h0 = 0x67452301,
    h1 = 0xefcdab89 | 0,
    h2 = 0x98badcfe | 0,
    h3 = 0x10325476,
    h4 = 0xc3d2e1f0 | 0;
  const w = new Int32Array(80);
  for (let off = 0; off < view.byteLength; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(off + i * 4);
    for (let i = 16; i < 80; i++)
      w[i] = rotl(w[i - 3]! ^ w[i - 8]! ^ w[i - 14]! ^ w[i - 16]!, 1);
    let a = h0,
      b = h1,
      c = h2,
      d = h3,
      e = h4;
    for (let i = 0; i < 80; i++) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc | 0;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6 | 0;
      }
      const t = (rotl(a, 5) + f + e + k + w[i]!) | 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = t;
    }
    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
  }
  const out = new DataView(new ArrayBuffer(20));
  [h0, h1, h2, h3, h4].forEach((h, i) => out.setInt32(i * 4, h));
  return new Uint8Array(out.buffer);
}

/** The first 64 primes, whose cube roots are SHA-256's round constants. */
const SHA256_CONSTANTS = (() => {
  const k: number[] = [];
  for (let n = 2; k.length < 64; n++) {
    let prime = true;
    for (let d = 2; d * d <= n; d++) if (n % d === 0) prime = false;
    if (prime) k.push(Math.floor((Math.cbrt(n) % 1) * 2 ** 32) | 0);
  }
  return Int32Array.from(k);
})();
/** The first 8 primes' square roots: SHA-256's starting state. */
const SHA256_START = (() => {
  const h: number[] = [];
  for (let n = 2; h.length < 8; n++) {
    let prime = true;
    for (let d = 2; d * d <= n; d++) if (n % d === 0) prime = false;
    if (prime) h.push(Math.floor((Math.sqrt(n) % 1) * 2 ** 32) | 0);
  }
  return Int32Array.from(h);
})();

function sha256(data: Uint8Array): Uint8Array {
  const view = padMessage(data);
  const h = Int32Array.from(SHA256_START);
  const w = new Int32Array(64);
  for (let off = 0; off < view.byteLength; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]!;
      const y = w[i - 2]!;
      const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
      const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h as unknown as number[];
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e!, 6) ^ rotr(e!, 11) ^ rotr(e!, 25);
      const ch = (e! & f!) ^ (~e! & g!);
      const t1 = (hh! + s1 + ch + SHA256_CONSTANTS[i]! + w[i]!) | 0;
      const s0 = rotr(a!, 2) ^ rotr(a!, 13) ^ rotr(a!, 22);
      const maj = (a! & b!) ^ (a! & c!) ^ (b! & c!);
      const t2 = (s0 + maj) | 0;
      hh = g;
      g = f;
      f = e;
      e = (d! + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, hh].forEach((v, i) => (h[i] = (h[i]! + v!) | 0));
  }
  const out = new DataView(new ArrayBuffer(32));
  h.forEach((v, i) => out.setInt32(i * 4, v));
  return new Uint8Array(out.buffer);
}

function hmac(
  hash: (d: Uint8Array) => Uint8Array,
  key: Uint8Array,
  message: Uint8Array,
): Uint8Array {
  const block = new Uint8Array(64);
  block.set(key.length > 64 ? hash(key) : key);
  const join = (pad: number, tail: Uint8Array) => {
    const out = new Uint8Array(64 + tail.length);
    for (let i = 0; i < 64; i++) out[i] = block[i]! ^ pad;
    out.set(tail, 64);
    return out;
  };
  return hash(join(0x5c, hash(join(0x36, message))));
}

/** Exported so the test can hold the digests to node:crypto's answers. */
/** RFC 1321. The shifts and the sine table, 16 steps to a round. */
const MD5_SHIFT = [
  [7, 12, 17, 22],
  [5, 9, 14, 20],
  [4, 11, 16, 23],
  [6, 10, 15, 21],
] as const;
const MD5_SINE = Int32Array.from(
  { length: 64 },
  (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0,
);

function md5(data: Uint8Array): Uint8Array {
  const view = padMessage(data);
  // The same padding as SHA, with the length written the other way round.
  const end = view.byteLength;
  view.setUint32(end - 8, (data.length * 8) >>> 0, true);
  view.setUint32(end - 4, Math.floor((data.length * 8) / 2 ** 32), true);
  const h = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476];
  for (let off = 0; off < end; off += 64) {
    let [a, b, c, d] = h as [number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const round = i >> 4;
      const [f, g] =
        round === 0
          ? [(b & c) | (~b & d), i]
          : round === 1
            ? [(d & b) | (~d & c), (5 * i + 1) % 16]
            : round === 2
              ? [b ^ c ^ d, (3 * i + 5) % 16]
              : [c ^ (b | ~d), (7 * i) % 16];
      const t = (a + f + MD5_SINE[i]! + view.getInt32(off + g * 4, true)) | 0;
      a = d;
      d = c;
      c = b;
      b = (b + rotl(t, MD5_SHIFT[round]![i % 4]!)) | 0;
    }
    [a, b, c, d].forEach((v, i) => (h[i] = (h[i]! + v) | 0));
  }
  const out = new DataView(new ArrayBuffer(16));
  h.forEach((v, i) => out.setInt32(i * 4, v, true));
  return new Uint8Array(out.buffer);
}

export const COOKIE_PACK_CRYPTO = { md5, sha1, sha256, hmac };

/* ───────────────────────────── small decoders ───────────────────────────── */

const utf8 = (s: string) => new TextEncoder().encode(s);

function toBase64(bytes: Uint8Array, url: boolean): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  const std = btoa(bin).replace(/=+$/, "");
  return url ? std.replace(/\+/g, "-").replace(/\//g, "_") : std;
}

/** Standard or URL-safe base64, padded or not. Null when it is not base64. */
function fromBase64(text: string): Uint8Array | null {
  const std = text.replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(std)) return null;
  try {
    const bin = atob(std + "=".repeat((4 - (std.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function jsonObject(bytes: Uint8Array): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const unquote = (v: string) =>
  v.length > 1 && v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1) : v;

function urlDecoded(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

/** The value as the framework would read it: quotes off, percent-escapes undone. */
const cookieText = (c: CookieInfo) => urlDecoded(unquote(c.value));

/* ──────────────────────── the public list of secrets ──────────────────────── */

/**
 * Secrets that appear in a framework's own documentation, a quick-start, a
 * tutorial or the first page of a wordlist for this job. A signature that
 * verifies with one of them proves the site signs with it. The list is short
 * on purpose: every entry is something a developer pastes, never a guess.
 */
const PUBLISHED_SECRETS: readonly string[] = [
  "secret",
  "secrets",
  "secret-key",
  "secret_key",
  "secretkey",
  "secret key",
  "mysecret",
  "my-secret",
  "my_secret",
  "my secret",
  "mysecretkey",
  "my-secret-key",
  "my_secret_key",
  "supersecret",
  "super-secret",
  "super_secret",
  "supersecretkey",
  "super-secret-key",
  "super_secret_key",
  "super secret",
  "your-secret-key",
  "your_secret_key",
  "your secret key",
  "your-secret",
  "your_secret",
  "thisisasecret",
  "this-is-a-secret",
  "this is a secret",
  "thisisasecretkey",
  "some-secret",
  "some secret",
  "somesecret",
  "a secret",
  "s3cr3t",
  "secret123",
  "changeme",
  "change-me",
  "change_me",
  "changethis",
  "change-this",
  "dev",
  "devkey",
  "dev-secret",
  "dev_secret",
  "development",
  "debug",
  "test",
  "testing",
  "default",
  "key",
  "mykey",
  "password",
  "pass",
  "admin",
  "flask",
  "flask-secret",
  "keyboard cat",
  "keyboard_cat",
  "keyboardcat",
  "shhhhh",
  "privatekey",
  "jwt-secret",
  "jwt_secret",
  "jwtsecret",
  "your-256-bit-secret",
  "your-384-bit-secret",
  "your-512-bit-secret",
  "12345",
  "123456",
  "1234567890",
  "abc123",
  "qwerty",
];

/** What the evidence says about the secret that matched: its size, never its text. */
const describeSecret = (secret: string) =>
  `a secret from the public list of defaults (${secret.length} characters)`;

function matchSecret(verifies: (secret: string) => boolean): string | null {
  for (const secret of PUBLISHED_SECRETS) if (verifies(secret)) return secret;
  return null;
}

/* ─────────────────────────────── patterns ─────────────────────────────── */

/** Every pattern here, exported so the test can hold each one to linear time. */
export const COOKIE_SESSION_PATTERNS = {
  // itsdangerous: [.]payload.timestamp.signature, a 20-byte HMAC-SHA1.
  flask:
    /^(\.?[A-Za-z0-9_-]{2,4096})\.([A-Za-z0-9_-]{4,8})\.([A-Za-z0-9_-]{27})$/,
  // django.core.signing: [.]payload:timestamp:signature, a 32-byte HMAC-SHA256.
  django:
    /^(\.?[A-Za-z0-9_-]{2,4096}):([0-9A-Za-z]{1,10}):([A-Za-z0-9_-]{43})$/,
  // cookie-signature: s:<id>.<base64 HMAC-SHA256 without padding>.
  expressSession: /^s:([A-Za-z0-9_-]{16,64})\.([A-Za-z0-9+/]{43})$/,
  // Three base64url segments. The header and payload start ey, JSON's opening
  // brace and quote, with or without a space after the brace.
  jwt: /^(ey[A-Za-z0-9_-]{6,1024})\.(ey[A-Za-z0-9_-]{2,4096})\.([A-Za-z0-9_-]{0,1024})$/,
  jwtHs256Signature: /^[A-Za-z0-9_-]{43}$/,
  base64Text: /^[A-Za-z0-9+/_-]{16,4096}={0,2}$/,
  jsessionid: /;jsessionid=([A-Za-z0-9._-]{16,128})(?=[?#&;"'\s]|$)/i,
  railsMarshal: /^([A-Za-z0-9+/=]{16,8192})--([0-9a-f]{40})$/,
  phpObject: /^O:\d{1,3}:"[A-Za-z_\\][\w\\]{0,100}":\d{1,5}:\{/,
} as const;
const P = COOKIE_SESSION_PATTERNS;

const SESSION_SALT_DJANGO = "django.contrib.sessions.backends.signed_cookies";
const SESSION_SALT_FLASK = "cookie-session";

/** A cookie that has a signature cookie beside it, the way cookie-session and Keygrip pair them. */
const SIGNATURE_SUFFIXES = [".sig", ".signature", "_sig", "-sig", "_signature"];
function hasSignatureSibling(cookies: CookieInfo[], cookie: CookieInfo) {
  const name = cookie.name.toLowerCase();
  return cookies.some(
    (o) =>
      o !== cookie &&
      SIGNATURE_SUFFIXES.some((s) => o.name.toLowerCase() === name + s),
  );
}

/* ──────────────────────────── shared write-up bits ──────────────────────────── */

const BASE: Pick<
  PackPageCheck,
  "category" | "method" | "needs" | "owasp" | "evidenceClass"
> = {
  category: "cookies",
  method: "cookie-attribute",
  needs: ["cookies"],
  owasp: "A07:2021",
  evidenceClass: "inferred",
};

const REF_SESSION =
  "https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html";
const REF_JWT_BCP = "https://datatracker.ietf.org/doc/html/rfc8725";

const example = (label: string, language: string, code: string) => ({
  label,
  language,
  code,
});

const redacted = (cookies: readonly CookieInfo[]) =>
  cookies.map((c) => excerpt("Set-Cookie", c.redacted));

const names = (cookies: readonly CookieInfo[]) =>
  cookies.map((c) => `"${c.name}"`).join(", ");

const DAY = 86_400;

/* ───────────────── signatures that verify with a published secret ───────────────── */

const flask: PackPageCheck = {
  ...BASE,
  id: "session-cookie-flask-default-secret",
  shortTitle: "Flask session cookie signed with a default secret",
  title: "Flask session cookie is signed with a published default secret",
  severity: "critical",
  evidenceClass: "proof",
  evidenceNote:
    "The signature was recomputed here with a published default secret and it matched, so the site signs sessions with that secret.",
  cwe: "CWE-321",
  seoDescription:
    "The Flask session cookie's signature verifies with a default secret key, so anyone can forge a session for any user.",
  description:
    "The session cookie is an itsdangerous signed value, and its HMAC-SHA1 signature verifies with a secret key from the public list of defaults.",
  riskImpact:
    "Whoever knows the secret can sign a session that says any user id, role or admin flag, and the app will accept it as a login. Nothing else is needed: no password, no stolen cookie.",
  explanation:
    "Flask signs its client-side session with itsdangerous: a payload, a timestamp and an HMAC-SHA1 over both, keyed from SECRET_KEY. The check rebuilds that key and signature for each default secret on a short public list, locally, over the cookie the response already carried. A match is a fact, not a guess: it needs the exact secret. It does not read the payload as sensitive and it sends nothing to the site.",
  fixSteps: [
    "Set SECRET_KEY to at least 32 random bytes from a secret store or the environment, never a word or a value in the repository.",
    "Rotate it now: every session signed with the old key can be forged, so signing everyone out is part of the fix.",
    "Review what sessions could have been forged in the past, starting with admin actions.",
  ],
  codeExamples: [
    example(
      "Flask",
      "python",
      `import os
app.config["SECRET_KEY"] = os.environ["FLASK_SECRET_KEY"]  # python -c "import secrets; print(secrets.token_hex(32))"`,
    ),
  ],
  references: [
    "https://flask.palletsprojects.com/en/stable/config/#SECRET_KEY",
    "https://itsdangerous.palletsprojects.com/en/stable/",
    REF_SESSION,
  ],
  run(ctx) {
    const hits: { cookie: CookieInfo; secret: string }[] = [];
    for (const cookie of ctx.cookies) {
      const m = P.flask.exec(cookieText(cookie));
      if (!m) continue;
      const signed = utf8(`${m[1]}.${m[2]}`);
      const secret = matchSecret(
        (s) =>
          toBase64(
            hmac(sha1, hmac(sha1, utf8(s), utf8(SESSION_SALT_FLASK)), signed),
            true,
          ) === m[3],
      );
      if (secret !== null) hits.push({ cookie, secret });
    }
    if (hits.length === 0) return null;
    return {
      evidence: `The signature on the ${names(hits.map((h) => h.cookie))} cookie verifies with ${describeSecret(hits[0]!.secret)}.`,
      excerpts: redacted(hits.map((h) => h.cookie)),
    };
  },
};

const django: PackPageCheck = {
  ...BASE,
  id: "session-cookie-django-default-secret",
  shortTitle: "Django session cookie signed with a default SECRET_KEY",
  title: "Django signed session cookie uses a published default SECRET_KEY",
  severity: "critical",
  evidenceClass: "proof",
  evidenceNote:
    "The signature was recomputed here with a published default secret and it matched, so the site signs sessions with that secret.",
  cwe: "CWE-321",
  seoDescription:
    "The Django signed-cookie session verifies with a default SECRET_KEY, so anyone can forge a login for any user.",
  description:
    "The cookie is a Django signed-cookie session, and its HMAC-SHA256 signature verifies with a SECRET_KEY from the public list of defaults.",
  riskImpact:
    "With SECRET_KEY an attacker signs a session that names any user, including a superuser, and Django logs them in. The same key also signs password reset links and other signed values.",
  explanation:
    "The signed_cookies session backend stores the session in the cookie as payload, timestamp and a signature derived from SECRET_KEY and the backend's own salt. The check derives that signature for each secret on a short public list, over the cookie the response carried, with no request to the site. Only the real key reproduces the signature. It reads the Django 3.1 and later format (HMAC-SHA256).",
  fixSteps: [
    "Generate a new SECRET_KEY (django.core.management.utils.get_random_secret_key) and load it from the environment.",
    "Rotate it and sign everyone out: sessions, reset links and any signed value made with the old key are forgeable.",
    "Prefer the database or cache session backend: with signed cookies the secret is the only thing between a visitor and any account.",
  ],
  codeExamples: [
    example(
      "settings.py",
      "python",
      `import os
SECRET_KEY = os.environ["DJANGO_SECRET_KEY"]
SESSION_ENGINE = "django.contrib.sessions.backends.db"`,
    ),
  ],
  references: [
    "https://docs.djangoproject.com/en/stable/topics/signing/",
    "https://docs.djangoproject.com/en/stable/ref/settings/#secret-key",
    REF_SESSION,
  ],
  run(ctx) {
    const hits: { cookie: CookieInfo; secret: string }[] = [];
    for (const cookie of ctx.cookies) {
      const m = P.django.exec(cookieText(cookie));
      if (!m) continue;
      const signed = utf8(`${m[1]}:${m[2]}`);
      const secret = matchSecret(
        (s) =>
          toBase64(
            hmac(
              sha256,
              sha256(utf8(`${SESSION_SALT_DJANGO}signer${s}`)),
              signed,
            ),
            true,
          ) === m[3],
      );
      if (secret !== null) hits.push({ cookie, secret });
    }
    if (hits.length === 0) return null;
    return {
      evidence: `The signature on the ${names(hits.map((h) => h.cookie))} cookie verifies with ${describeSecret(hits[0]!.secret)}.`,
      excerpts: redacted(hits.map((h) => h.cookie)),
    };
  },
};

const keygrip: PackPageCheck = {
  ...BASE,
  id: "session-cookie-express-cookie-session-default-secret",
  shortTitle: "Express cookie-session signed with a default key",
  title: "Express cookie-session is signed with a published default key",
  severity: "critical",
  evidenceClass: "proof",
  evidenceNote:
    "The signature was recomputed here with a published default key and it matched, so the site signs sessions with that key.",
  cwe: "CWE-321",
  seoDescription:
    "The cookie-session signature cookie verifies with a default Keygrip key, so anyone can forge the session contents.",
  description:
    "A cookie-session cookie and its .sig cookie are both set, and the signature verifies with a key from the public list of defaults.",
  riskImpact:
    "cookie-session keeps the whole session in the cookie and trusts it when the signature is right. With the key an attacker writes any session and signs it, so any user or role can be claimed.",
  explanation:
    "cookie-session sets the session as one cookie and a second, name.sig, holding a Keygrip HMAC-SHA1 over name=value. The check recomputes that over the pair the response carried, for each key on a short public list, locally. A match means the app signs with that key. A cookie with no .sig beside it is not read here.",
  fixSteps: [
    "Replace the keys with random values of at least 32 bytes from the environment, never a word in the source.",
    "Rotate: put the new key first and drop the old one, which signs everyone out and ends the forgery window.",
    "Keep only an id in the cookie and the data on the server if the session holds anything an attacker would want to edit.",
  ],
  codeExamples: [
    example(
      "Express",
      "javascript",
      `app.use(
  cookieSession({
    name: "session",
    keys: [process.env.SESSION_KEY_NEW, process.env.SESSION_KEY_OLD],
    httpOnly: true,
    secure: true,
    sameSite: "lax",
  }),
);`,
    ),
  ],
  references: [
    "https://github.com/expressjs/cookie-session#keys",
    "https://github.com/crypto-utils/keygrip",
    REF_SESSION,
  ],
  run(ctx) {
    const hits: { cookie: CookieInfo; secret: string }[] = [];
    for (const cookie of ctx.cookies) {
      const sig = ctx.cookies.find((o) => o.name === `${cookie.name}.sig`);
      if (!sig || !/^[A-Za-z0-9_-]{27}$/.test(sig.value)) continue;
      const data = utf8(`${cookie.name}=${cookie.value}`);
      const secret = matchSecret(
        (s) => toBase64(hmac(sha1, utf8(s), data), true) === sig.value,
      );
      if (secret !== null) hits.push({ cookie, secret });
    }
    if (hits.length === 0) return null;
    return {
      evidence: `The .sig cookie beside ${names(hits.map((h) => h.cookie))} verifies with ${describeSecret(hits[0]!.secret)}.`,
      excerpts: redacted(hits.map((h) => h.cookie)),
    };
  },
};

const expressSession: PackPageCheck = {
  ...BASE,
  id: "session-cookie-express-session-default-secret",
  shortTitle: "express-session signed with a default secret",
  title: "express-session id is signed with a published default secret",
  severity: "critical",
  evidenceClass: "proof",
  evidenceNote:
    "The signature was recomputed here with a published default secret and it matched, so the site signs session ids with that secret.",
  cwe: "CWE-321",
  seoDescription:
    "The express-session cookie signature verifies with a default secret such as keyboard cat, so session ids can be forged.",
  description:
    "The session cookie is an express-session id in the s:<id>.<signature> form, and its HMAC-SHA256 signature verifies with a secret from the public list, including the documentation's own example.",
  riskImpact:
    "The signature only proves the id came from the server. With the secret an attacker signs ids they chose, which defeats session fixation protection and any scheme that trusts a signed id.",
  explanation:
    "express-session signs the id with cookie-signature: HMAC-SHA256 of the id, base64 without padding, after s:. The check recomputes it for each secret on a short public list, over the cookie the response carried. The id still has to exist in the store for a forged one to log in, so this is critical for fixation and for stores where ids are guessable, and the fix is the same either way: a real secret. The documentation's example secret is on the list because it is the one that ends up in production.",
  fixSteps: [
    "Set secret to a random value of at least 32 bytes from the environment, and keep the old one in the array while sessions move over.",
    "Do not copy the secret from the documentation or a tutorial: it is the first one anybody tries.",
    "Regenerate the session id on login so an id chosen by an attacker is never promoted to an authenticated one.",
  ],
  codeExamples: [
    example(
      "Express",
      "javascript",
      `app.use(
  session({
    secret: [process.env.SESSION_SECRET, process.env.SESSION_SECRET_OLD].filter(Boolean),
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, secure: true, sameSite: "lax" },
  }),
);`,
    ),
  ],
  references: [
    "https://github.com/expressjs/session#secret",
    "https://expressjs.com/en/advanced/best-practice-security.html",
    REF_SESSION,
  ],
  run(ctx) {
    const hits: { cookie: CookieInfo; secret: string }[] = [];
    for (const cookie of ctx.cookies) {
      const m = P.expressSession.exec(cookieText(cookie));
      if (!m) continue;
      const id = utf8(m[1]!);
      const secret = matchSecret(
        (s) => toBase64(hmac(sha256, utf8(s), id), false) === m[2],
      );
      if (secret !== null) hits.push({ cookie, secret });
    }
    if (hits.length === 0) return null;
    return {
      evidence: `The signature on the ${names(hits.map((h) => h.cookie))} cookie verifies with ${describeSecret(hits[0]!.secret)}.`,
      excerpts: redacted(hits.map((h) => h.cookie)),
    };
  },
};

/** A JWT cookie: its three parts decoded, or null when it is not one. */
function jwtParts(cookie: CookieInfo) {
  const raw = cookieText(cookie);
  const m = P.jwt.exec(raw);
  if (!m) return null;
  const headerBytes = fromBase64(m[1]!);
  const payloadBytes = fromBase64(m[2]!);
  if (!headerBytes || !payloadBytes) return null;
  const header = jsonObject(headerBytes);
  const payload = jsonObject(payloadBytes);
  if (!header || !payload || typeof header["alg"] !== "string") return null;
  return { header, payload, signed: `${m[1]}.${m[2]}`, signature: m[3]! };
}

const jwtSecret: PackPageCheck = {
  ...BASE,
  id: "session-cookie-jwt-default-secret",
  shortTitle: "JWT session cookie signed with a default secret",
  title: "JWT session cookie is signed with a published default secret",
  severity: "critical",
  evidenceClass: "proof",
  evidenceNote:
    "The HS256 signature was recomputed here with a published default secret and it matched, so the site signs tokens with that secret.",
  cwe: "CWE-321",
  seoDescription:
    "The JWT in a cookie is signed HS256 with a secret from the public list, so anyone can mint a token for any user.",
  description:
    "A cookie holds a JWT whose HS256 signature verifies with a secret from the public list, such as the jwt.io example or a word like secret.",
  riskImpact:
    "HS256 is symmetric: the secret that verifies a token also signs one. With it an attacker issues a token for any subject, role or expiry, and every endpoint that accepts the cookie trusts it.",
  explanation:
    "The check decodes the cookie's header, keeps only alg HS256, and recomputes HMAC-SHA256 over the first two segments for each secret on a short public list. It never asks the site anything. This is different from the source-code checks for a hard-coded jwt.sign secret: those read script text, this one verifies a real token the server issued. A match is proof, because only the real secret reproduces the signature.",
  fixSteps: [
    "Issue tokens with a random secret of at least 32 bytes from the environment, or move to RS256 or ES256 where the verifier holds no signing key.",
    "Rotate the secret now and invalidate every token signed with the old one.",
    "Pin the algorithm list when verifying so a token cannot choose its own.",
  ],
  codeExamples: [
    example(
      "jsonwebtoken",
      "javascript",
      `const secret = process.env.JWT_SECRET; // openssl rand -base64 48
const token = jwt.sign({ sub: user.id }, secret, { algorithm: "HS256", expiresIn: "15m" });
jwt.verify(token, secret, { algorithms: ["HS256"] });`,
    ),
  ],
  references: [
    "https://datatracker.ietf.org/doc/html/rfc7518#section-3.2",
    REF_JWT_BCP,
    "https://cheatsheetseries.owasp.org/cheatsheets/JSON_Web_Token_for_Java_Cheat_Sheet.html",
  ],
  run(ctx) {
    const hits: { cookie: CookieInfo; secret: string }[] = [];
    for (const cookie of ctx.cookies) {
      const jwt = jwtParts(cookie);
      if (!jwt || jwt.header["alg"] !== "HS256") continue;
      if (!P.jwtHs256Signature.test(jwt.signature)) continue;
      const signed = utf8(jwt.signed);
      const secret = matchSecret(
        (s) => toBase64(hmac(sha256, utf8(s), signed), true) === jwt.signature,
      );
      if (secret !== null) hits.push({ cookie, secret });
    }
    if (hits.length === 0) return null;
    return {
      evidence: `The HS256 signature on the ${names(hits.map((h) => h.cookie))} cookie verifies with ${describeSecret(hits[0]!.secret)}.`,
      excerpts: redacted(hits.map((h) => h.cookie)),
    };
  },
};

/* ─────────────────────────── what a token's claims say ─────────────────────────── */

const NOT_A_LOGIN = /refresh|remember|csrf|xsrf/i;

const jwtLifetime: PackPageCheck = {
  ...BASE,
  id: "session-cookie-jwt-lifetime-over-30-days",
  title: "Session JWT in a cookie is valid for more than 30 days",
  severity: "low",
  dedupeGroup: "jwt-long-lifetime",
  evidenceClass: "observed",
  evidenceNote:
    "The lifetime is read from the token's own iat and exp claims, which the site sent.",
  cwe: "CWE-613",
  seoDescription:
    "The session token in a cookie stays valid for over 30 days, so a copied cookie keeps working for weeks after the theft.",
  description:
    "A cookie that looks like a login holds a JWT whose exp claim is more than 30 days after it was issued, or more than 30 days away when it carries no iat.",
  riskImpact:
    "A JWT cannot be recalled by itself. The longer it is valid, the longer a copy from a log, a shared machine or a script injection keeps working, with no way for the user to end it.",
  explanation:
    "The check reads iat and exp from the token's payload, which the site wrote. With both it measures the lifetime; with exp alone it measures the time left, which can only understate it. Cookies named for a refresh token or a remember-me are skipped, because a long life is their job. It is low because a long token is a policy, not a hole, and it is not signed-token forgery: that is the default-secret check.",
  fixSteps: [
    "Issue an access token that lives minutes to hours and renew it with a refresh token that the server can revoke.",
    "Keep the long-lived part server-side, in a row you can delete, and not in a token that has to be trusted until it expires.",
    "Set the cookie's Max-Age to match the token so the browser does not keep a dead token for a month.",
  ],
  codeExamples: [
    example(
      "jsonwebtoken",
      "javascript",
      `const access = jwt.sign({ sub: user.id }, secret, { expiresIn: "15m" });
res.cookie("access_token", access, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 15 * 60 * 1000 });`,
    ),
  ],
  references: [
    "https://datatracker.ietf.org/doc/html/rfc7519#section-4.1.4",
    REF_JWT_BCP,
    REF_SESSION,
  ],
  run(ctx) {
    const found: { cookie: CookieInfo; days: number; measured: boolean }[] = [];
    const now = Date.now() / 1000;
    for (const cookie of ctx.cookies) {
      if (!cookie.sessionLike || NOT_A_LOGIN.test(cookie.name)) continue;
      const jwt = jwtParts(cookie);
      const exp = jwt?.payload["exp"];
      if (typeof exp !== "number" || !Number.isFinite(exp)) continue;
      const iat = jwt!.payload["iat"];
      const measured = typeof iat === "number" && Number.isFinite(iat);
      const seconds = exp - (measured ? iat : now);
      if (seconds > 30 * DAY)
        found.push({ cookie, days: Math.floor(seconds / DAY), measured });
    }
    if (found.length === 0) return null;
    const first = found[0]!;
    return {
      evidence: first.measured
        ? `The ${names(found.map((f) => f.cookie))} cookie holds a JWT issued for ${first.days} days, past the 30 day line.`
        : `The ${names(found.map((f) => f.cookie))} cookie holds a JWT with ${first.days} days left on its exp claim, past the 30 day line.`,
      excerpts: redacted(found.map((f) => f.cookie)),
    };
  },
};

const ADMIN_KEY =
  /^(?:is_?admin|is_?super_?user|is_?staff|is_?root|admin|superuser)$/i;
const ROLE_KEY =
  /^(?:role|roles|user_?role|access_?level|account_?type|privilege|privileges|permissions)$/i;
const ROLE_WORD =
  /^(?:user|admin|administrator|guest|member|editor|moderator|staff|superuser|root|customer|manager|owner|subscriber|anonymous|visitor)$/i;
const IDENTITY_NAME =
  /user|account|identity|login|profile|auth|member|acl|usr/i;

/** The authorisation claims at the top of a decoded object, and one level down. */
function authorityClaims(
  obj: Record<string, unknown>,
  identityCookie: boolean,
  depth = 0,
): string[] {
  const found: string[] = [];
  for (const [key, value] of Object.entries(obj)) {
    if (
      ADMIN_KEY.test(key) &&
      (typeof value === "boolean" ||
        value === 0 ||
        value === 1 ||
        value === "true" ||
        value === "false")
    )
      found.push(key);
    else if (
      identityCookie &&
      ROLE_KEY.test(key) &&
      (typeof value === "string" || Array.isArray(value))
    )
      found.push(key);
    else if (
      depth === 0 &&
      value &&
      typeof value === "object" &&
      !Array.isArray(value)
    )
      found.push(
        ...authorityClaims(value as Record<string, unknown>, identityCookie, 1),
      );
  }
  return found;
}

const unsignedClaims: PackPageCheck = {
  ...BASE,
  id: "session-cookie-unsigned-json-privilege-claim",
  title: "Cookie says in readable text whether the user is an admin",
  severity: "medium",
  confidence: 68,
  evidenceNote:
    "The cookie holds a readable role or admin claim and nothing signs it, but the scanner cannot tell whether the server trusts the claim.",
  cwe: "CWE-565",
  seoDescription:
    "A cookie carries an unsigned isAdmin or role claim in readable text, which the visitor can edit if the server believes it.",
  description:
    "A cookie says isAdmin or role in plain text, in JSON or in base64 of it, and no signature cookie goes with it.",
  riskImpact:
    "A visitor controls their own cookies. If the server reads the role from this value, changing false to true in the browser's cookie editor is a privilege escalation that needs no tool.",
  explanation:
    "The check decodes the value (URL-decoded JSON, or standard or URL-safe base64 of JSON, with no dots so a signed token or a Flask session is not read) and looks for an admin flag at any cookie, or a role claim in a cookie named like a login. It also reads a cookie that is the claim itself, such as is_admin=false or role=user. A cookie with a .sig or _sig cookie beside it is signed and is skipped, as is anything that does not decode. It reports what is there; whether the server believes it is for the owner to confirm, which is why this is medium and not high.",
  fixSteps: [
    "Keep the role on the server, keyed by a session id, and read it from there on every request.",
    "If a claim must travel with the client, put it in a signed token (JWT with a real secret, or a signed session) and verify the signature on each request.",
    "Do not use the cookie's claim for access decisions even when it is signed if the user can change roles: look it up.",
  ],
  codeExamples: [
    example(
      "Server-side role lookup",
      "javascript",
      `const session = await store.get(req.cookies.sid);
const user = await db.users.findById(session.userId);
if (!user.isAdmin) return res.sendStatus(403);`,
    ),
  ],
  references: [
    "https://cwe.mitre.org/data/definitions/565.html",
    "https://owasp.org/Top10/A01_2021-Broken_Access_Control/",
    REF_SESSION,
  ],
  run(ctx) {
    const found: { cookie: CookieInfo; claims: string[] }[] = [];
    for (const cookie of ctx.cookies) {
      if (hasSignatureSibling(ctx.cookies, cookie)) continue;
      const value = cookieText(cookie).trim();
      if (cookie.maxAge === 0) continue;
      if (
        (ADMIN_KEY.test(cookie.name) &&
          /^(?:true|false|yes|no|[01])$/i.test(value)) ||
        (ROLE_KEY.test(cookie.name) && ROLE_WORD.test(value))
      ) {
        found.push({ cookie, claims: [cookie.name] });
        continue;
      }
      let obj: Record<string, unknown> | null = null;
      if (value.startsWith("{") && value.length <= 4096)
        obj = jsonObject(utf8(value));
      else if (P.base64Text.test(value)) {
        const bytes = fromBase64(value);
        if (bytes && bytes[0] === 0x7b) obj = jsonObject(bytes);
      }
      if (!obj) continue;
      const claims = authorityClaims(
        obj,
        cookie.sessionLike || IDENTITY_NAME.test(cookie.name),
      );
      if (claims.length > 0) found.push({ cookie, claims });
    }
    if (found.length === 0) return null;
    const first = found[0]!;
    return {
      evidence: `The ${names(found.map((f) => f.cookie))} cookie holds a readable claim, ${[...new Set(first.claims)].join(", ")} and no signature cookie beside it.`,
      excerpts: redacted(found.map((f) => f.cookie)),
    };
  },
};

/* ─────────────────────────── the cookie's own attributes ─────────────────────────── */

const LONG_BY_DESIGN = /remember|refresh|persist|keep|stay/i;

const maxAge: PackPageCheck = {
  ...BASE,
  id: "session-cookie-max-age-over-30-days",
  title: "Session cookie is kept for more than 30 days",
  severity: "low",
  confidence: 72,
  evidenceNote:
    "Max-Age is read from the header, but whether the cookie holds a session is guessed from its name.",
  cwe: "CWE-613",
  seoDescription:
    "A session cookie sets Max-Age past 30 days, so a copied cookie stays usable for weeks on a lost or shared device.",
  description:
    "A cookie named like a session or login sets a Max-Age of more than 30 days and no more than a year.",
  riskImpact:
    "A session that outlives the visit sits in the browser for weeks. On a shared or stolen device, or in a copied cookie jar, it is a login that still works.",
  explanation:
    "The check reads Max-Age from the header, for cookies whose name says session, login or token. Names for a remember-me, refresh or persistent login are skipped, because a long life is what they are for, and so are non-session cookies such as a locale. The existing cookie-expires-too-far check starts at one year, so this one stops there and the two never name the same cookie. Only Max-Age is read: an Expires date needs the scanner's clock.",
  fixSteps: [
    "Keep the session cookie short and let it slide: renew Max-Age on use, with an absolute limit measured in days.",
    "Move the long-lived part to a separate remember-me token the server can revoke, stored hashed.",
    "Drop Max-Age on the session cookie altogether if it should end with the browser session.",
  ],
  codeExamples: [
    example(
      "Express",
      "javascript",
      `res.cookie("sid", id, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 8 * 60 * 60 * 1000 });`,
    ),
  ],
  references: [
    "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Set-Cookie#max-agenumber",
    "https://datatracker.ietf.org/doc/html/rfc6265#section-4.1.2.2",
    REF_SESSION,
  ],
  run(ctx) {
    const found = ctx.cookies.filter(
      (c) =>
        c.sessionLike &&
        !LONG_BY_DESIGN.test(c.name) &&
        c.maxAge !== null &&
        c.maxAge > 30 * DAY &&
        c.maxAge <= 365 * DAY,
    );
    if (found.length === 0) return null;
    const first = found[0]!;
    return {
      evidence: `${names(found)} ${found.length === 1 ? "is" : "are"} set with Max-Age=${first.maxAge}, ${Math.round(first.maxAge! / DAY)} days.`,
      excerpts: redacted(found),
    };
  },
};

const SESSION_ID_NAME =
  /^(?:phpsessid|jsessionid|sessionid|session_id|sessid|aspsessionid\w*|asp\.net_sessionid|sessionkey|session_key)$/i;
const NOT_A_VALUE = /^(?:deleted|null|none|undefined|expired|0|false|-)$/i;

const shortId: PackPageCheck = {
  ...BASE,
  id: "session-cookie-short-id",
  title: "Session id is too short to resist guessing",
  severity: "low",
  evidenceClass: "heuristic",
  confidence: 45,
  evidenceNote:
    "The length is read from the cookie, but whether the id is random is not something one value can show.",
  cwe: "CWE-331",
  seoDescription:
    "A session id cookie is under 16 characters, which leaves too little randomness to stop an attacker guessing live ids.",
  description:
    "A session cookie with a well-known name (PHPSESSID, JSESSIONID, sessionid and the like) holds a value under 16 characters.",
  riskImpact:
    "A session id is the whole credential. If it is short or counts up, an attacker can try ids until one belongs to a signed-in user.",
  explanation:
    "OWASP asks for at least 64 bits of entropy in a session id, which is 16 hex characters at best. The check reads the length of the value in cookies with a framework's session cookie name and fires under 16. It cannot see the generator, so it is a heuristic and low: a short value is a reason to look, not proof of guessing. It does not run on a cookie that is being deleted.",
  fixSteps: [
    "Let the framework generate ids (it uses a CSPRNG) and remove any custom generator or counter.",
    "Use at least 128 bits, which is 32 hex characters.",
    "Regenerate the id on login so an old short one is not promoted.",
  ],
  codeExamples: [
    example(
      "php.ini",
      "ini",
      `session.sid_length = 48
session.sid_bits_per_character = 6
session.use_strict_mode = 1`,
    ),
  ],
  references: [
    "https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html#session-id-entropy",
    "https://cwe.mitre.org/data/definitions/331.html",
  ],
  run(ctx) {
    const found = ctx.cookies.filter((c) => {
      const v = cookieText(c);
      return (
        SESSION_ID_NAME.test(c.name) &&
        v.length > 0 &&
        v.length < 16 &&
        !NOT_A_VALUE.test(v) &&
        c.maxAge !== 0
      );
    });
    if (found.length === 0) return null;
    return {
      evidence: `The ${names(found)} cookie holds a ${cookieText(found[0]!).length} character value, under the 16 an unguessable id needs.`,
      excerpts: redacted(found),
    };
  },
};

/** What a home-made session id gets hashed from, besides the time and a name beside it. */
const GUESSABLE_WORDS = [
  "admin",
  "administrator",
  "root",
  "user",
  "guest",
  "test",
  "demo",
  "anonymous",
  "default",
  "password",
  "secret",
  "session",
  "login",
  "null",
  "123456",
];
const LAST_NUMBER = 2000;
const HASHES = {
  32: ["MD5", md5],
  40: ["SHA-1", sha1],
  64: ["SHA-256", sha256],
} as const;
const NAMED_HASH =
  /^(?:([^:|]{1,64})[:|])?([0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{64})$/i;

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** Which guessable text the cookie is the hash of, in words, or null. */
function hashedGuess(ctx: PageContext, cookie: CookieInfo): string | null {
  const m = NAMED_HASH.exec(cookieText(cookie));
  if (!m) return null;
  const want = m[2]!.toLowerCase();
  const [label, hash] = HASHES[want.length as keyof typeof HASHES];
  const is = (text: string) => hex(hash(utf8(text))) === want;
  const sent = Math.floor(Date.parse(ctx.headers.get("date") ?? "") / 1000);

  if (is("")) return `the ${label} hash of an empty text`;
  if (m[1] && is(m[1])) return `the ${label} hash of the name in front of it`;
  const twin = ctx.cookies.find(
    (c) =>
      c !== cookie &&
      c.value.length > 0 &&
      c.value.length <= 64 &&
      is(cookieText(c)),
  );
  if (twin) return `the ${label} hash of the "${twin.name}" cookie`;
  if (GUESSABLE_WORDS.some(is)) return `the ${label} hash of a common word`;
  for (let ago = -2; ago <= 5; ago++)
    if (sent > 0 && is(String(sent - ago)))
      return `the ${label} hash of the time the response was sent`;
  for (let n = 0; n <= LAST_NUMBER; n++)
    if (is(String(n)))
      return `the ${label} hash of a number under ${LAST_NUMBER + 1}`;
  return null;
}

const guessableHash: PackPageCheck = {
  ...BASE,
  id: "session-cookie-hash-of-guessable-value",
  title: "Session cookie is the hash of something easy to guess",
  severity: "high",
  evidenceClass: "observed",
  evidenceNote:
    "The same hash was worked out here from a guessable text and it matched the cookie, so anyone else can work it out too.",
  cwe: "CWE-340",
  seoDescription:
    "The session cookie is the MD5, SHA-1 or SHA-256 of a number, a name or the time, so an attacker can work out other people's.",
  description:
    "A session or login cookie is the MD5, SHA-1 or SHA-256 hash of a small number, a common name, another cookie or the time.",
  riskImpact:
    "A hash looks random and is not. Someone who finds out that the cookie is the hash of a user number can work out the cookie of every other user and take over their accounts.",
  explanation:
    "The check takes cookies with a session or login name whose value is 32, 40 or 64 hex digits, with or without a name in front. It hashes a short list on its own side: an empty text, the numbers up to 2,000, some common names, the other cookies and the seconds around the time of the response. A match is a fact: a random id does not equal one of these by chance. A hash with an unknown secret mixed in does not match and is not reported. Nothing is sent to the site.",
  fixSteps: [
    "Make session ids with a secure random generator, at least 128 bits, or let the framework do it.",
    "Keep the user number on the server, looked up by that id.",
    "End all current sessions after the change, because the old cookies can be worked out.",
  ],
  codeExamples: [
    example(
      "Node.js",
      "javascript",
      `import { randomBytes } from "node:crypto";
const sessionId = randomBytes(32).toString("hex"); // not md5(user.id)`,
    ),
  ],
  references: [
    "https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html#session-id-entropy",
    "https://cwe.mitre.org/data/definitions/340.html",
  ],
  run(ctx) {
    const found: { cookie: CookieInfo; what: string }[] = [];
    for (const cookie of ctx.cookies) {
      if (!cookie.sessionLike || cookie.maxAge === 0) continue;
      const what = hashedGuess(ctx, cookie);
      if (what) found.push({ cookie, what });
    }
    if (found.length === 0) return null;
    return {
      evidence: `The "${found[0]!.cookie.name}" cookie is ${found[0]!.what}.`,
      excerpts: redacted(found.map((f) => f.cookie)),
    };
  },
};

const PASSWORD_NAME =
  /^(?:password|passwd|pwd|pass|passw|user_?pass(?:word)?|login_?pass(?:word)?)$/i;
const FLAG_VALUE =
  /^(?:deleted|null|none|undefined|expired|true|false|yes|no|[01*])$/i;

const passwordCookie: PackPageCheck = {
  ...BASE,
  id: "cookie-named-password-holds-value",
  title: "A cookie named password is set with a value",
  severity: "high",
  confidence: 70,
  cwe: "CWE-315",
  evidenceNote:
    "The name says password and a value was sent, but the scanner does not look inside the value.",
  seoDescription:
    "The site sets a cookie called password with a value in it, which stores a credential in the browser and sends it on every request.",
  description:
    "The response sets a cookie named password, passwd or pwd with a value of its own, not an empty one or a deletion.",
  riskImpact:
    "A cookie goes to the server on every request, sits on the user's disk and shows up in proxies and logs. A password, even a hash, in one is a credential in the places credentials should never be.",
  explanation:
    "The check matches exact names for a password (password, passwd, pwd, pass and a few login variants), skips an empty value, a deletion (Max-Age=0, deleted) and a flag such as 0 or true, and reports the name and length only. A reset flag with a different name does not match. A name is a promise the developer made, so this is high with moderate confidence: the value may be a token that only looks named wrong.",
  fixSteps: [
    "Stop storing the password in a cookie. Log in once and hold a random session id instead.",
    "If it is a remember-me, issue a random revocable token, stored hashed on the server, with another name.",
    "Reset the passwords of anyone whose password was in a cookie and check proxy and server logs for it.",
  ],
  codeExamples: [
    example(
      "Remember-me token",
      "javascript",
      `const token = crypto.randomBytes(32).toString("hex");
await db.rememberTokens.insert({ userId, hash: sha256(token), expires });
res.cookie("remember_token", token, { httpOnly: true, secure: true, sameSite: "lax" });`,
    ),
  ],
  references: [
    "https://cwe.mitre.org/data/definitions/315.html",
    "https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html",
    REF_SESSION,
  ],
  run(ctx) {
    const found = ctx.cookies.filter((c) => {
      const v = cookieText(c);
      return (
        PASSWORD_NAME.test(c.name) &&
        v.length >= 3 &&
        !FLAG_VALUE.test(v) &&
        c.maxAge !== 0
      );
    });
    if (found.length === 0) return null;
    return {
      evidence: `The ${names(found)} cookie is set with a ${cookieText(found[0]!).length} character value.`,
      excerpts: redacted(found),
    };
  },
};

/* ─────────────────────────────── serialized objects ─────────────────────────────── */

function serializedFormat(cookie: CookieInfo): string | null {
  const value = cookieText(cookie).trim();
  if (P.phpObject.test(value)) return "a PHP serialized object";
  if (!/^[A-Za-z0-9+/_-]{8,8192}={0,2}$/.test(value)) return null;
  const b = fromBase64(value);
  if (!b || b.length < 8) return null;
  if (b[0] === 0xac && b[1] === 0xed && b[2] === 0x00 && b[3] === 0x05)
    return "a Java serialized object";
  if (
    b[0] === 0x00 &&
    b[1] === 0x01 &&
    b[2] === 0x00 &&
    b[3] === 0x00 &&
    b[4] === 0x00 &&
    b[5] === 0xff &&
    b[6] === 0xff &&
    b[7] === 0xff &&
    b[8] === 0xff
  )
    return "a .NET BinaryFormatter stream";
  if (b[0] === 0x80 && b[1]! >= 2 && b[1]! <= 5 && b[b.length - 1] === 0x2e)
    return "a Python pickle";
  return null;
}

const serialized: PackPageCheck = {
  ...BASE,
  id: "session-cookie-serialized-object",
  title: "Cookie value is a serialized object",
  severity: "medium",
  confidence: 72,
  cwe: "CWE-502",
  owasp: "A08:2021",
  evidenceNote:
    "The value starts with a serialization format's own header, but the scanner cannot tell whether the server deserializes it.",
  seoDescription:
    "A cookie holds a Java, .NET, Python or PHP serialized object, which is a deserialization risk if the server reads it back.",
  description:
    "A cookie's value begins with the header of a Java, .NET BinaryFormatter, Python pickle or PHP object serialization, and no signature cookie goes with it.",
  riskImpact:
    "Deserializing data the visitor controls is a well-known road to remote code execution in these formats. A cookie the browser sends back is exactly such data unless the server verifies it first.",
  explanation:
    'The check reads the first bytes of the decoded value: AC ED 00 05 for Java, the BinaryFormatter record header for .NET, a protocol 2 to 5 pickle that ends in a stop opcode, or an O:n:"Class":n:{ PHP object. It does not fire on a signed cookie pair, on an array (a: in PHP, which holds no object) or on encrypted values, which show no header. It is medium because the cookie being this format is a fact and the server deserializing it unsigned is the open question.',
  fixSteps: [
    "Store the state on the server and put only a random session id in the cookie.",
    "If state must travel with the client, use JSON in a signed or encrypted envelope and verify it before parsing anything.",
    "Where a serialization format must stay, restrict the classes it may create with an allow list and a look-ahead filter.",
  ],
  codeExamples: [
    example(
      "Signed JSON instead of a serialized object",
      "javascript",
      `import { SignJWT } from "jose";
const token = await new SignJWT({ cart: ids }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(key);`,
    ),
  ],
  references: [
    "https://cheatsheetseries.owasp.org/cheatsheets/Deserialization_Cheat_Sheet.html",
    "https://cwe.mitre.org/data/definitions/502.html",
    "https://owasp.org/Top10/A08_2021-Software_and_Data_Integrity_Failures/",
  ],
  run(ctx) {
    const found: { cookie: CookieInfo; format: string }[] = [];
    for (const cookie of ctx.cookies) {
      if (hasSignatureSibling(ctx.cookies, cookie)) continue;
      const format = serializedFormat(cookie);
      if (format) found.push({ cookie, format });
    }
    if (found.length === 0) return null;
    return {
      evidence: `The ${names(found.map((f) => f.cookie))} cookie holds ${found[0]!.format}.`,
      excerpts: redacted(found.map((f) => f.cookie)),
    };
  },
};

const railsMarshal: PackPageCheck = {
  ...BASE,
  id: "session-cookie-rails-marshal-signed",
  title: "Rails session cookie is a signed Marshal dump",
  severity: "low",
  confidence: 74,
  cwe: "CWE-502",
  owasp: "A08:2021",
  evidenceNote:
    "The cookie has the Marshal header and an HMAC suffix, which is how the old cookie store looked, but its secret is not tested.",
  seoDescription:
    "The Rails session cookie is a signed, readable Marshal dump, so a leaked secret key turns into code execution.",
  description:
    "The cookie is base64 of a Ruby Marshal dump followed by a SHA-1 HMAC, the format of Rails' older signed cookie store.",
  riskImpact:
    "The contents of a signed cookie are readable by the user, and the Marshal format means a leaked secret_key_base or secret_token lets an attacker sign a payload that runs code when Rails loads it.",
  explanation:
    "Rails before the encrypted store, and apps that set cookies_serializer to :marshal, send base64(Marshal.dump(session)) then -- and a 40 hex digit HMAC. The check decodes the first part and wants the Marshal 4.8 header (04 08). It does not test the secret. The current store is AES-GCM encrypted with a JSON serializer and looks nothing like this, so it never matches. Low, because the secret has to leak first, and then the format decides how bad that is.",
  fixSteps: [
    "Switch cookies_serializer to :json (Rails 7 does by default) and keep the encrypted cookie store.",
    "Use :hybrid to migrate: it reads Marshal cookies and writes JSON ones.",
    "Treat secret_key_base as a credential, rotate it, and keep it out of the repository.",
  ],
  codeExamples: [
    example(
      "config/initializers/cookies_serializer.rb",
      "ruby",
      `Rails.application.config.action_dispatch.cookies_serializer = :hybrid # then :json`,
    ),
  ],
  references: [
    "https://guides.rubyonrails.org/security.html#session-storage",
    "https://guides.rubyonrails.org/configuring.html#config-action-dispatch-cookies-serializer",
    "https://cwe.mitre.org/data/definitions/502.html",
  ],
  run(ctx) {
    const found: CookieInfo[] = [];
    for (const cookie of ctx.cookies) {
      const m = P.railsMarshal.exec(cookieText(cookie));
      if (!m) continue;
      const b = fromBase64(m[1]!);
      if (b && b.length >= 4 && b[0] === 0x04 && b[1] === 0x08)
        found.push(cookie);
    }
    if (found.length === 0) return null;
    return {
      evidence: `The ${names(found)} cookie is a Ruby Marshal dump with a 40 digit HMAC, Rails' signed cookie format.`,
      excerpts: redacted(found),
    };
  },
};

/* ───────────────────────────────── in the page ───────────────────────────────── */

const viewState: PackPageCheck = {
  ...BASE,
  id: "aspnet-viewstate-readable-strings",
  category: "information-disclosure",
  title: "ASP.NET ViewState is readable without a key",
  severity: "info",
  method: "dom-structure",
  needs: ["html"],
  owasp: "A02:2021",
  evidenceClass: "observed",
  evidenceNote:
    "The ViewState field was base64 decoded here and its strings were read, with no key.",
  cwe: "CWE-200",
  seoDescription:
    "The page's __VIEWSTATE decodes without a key and holds readable strings, which leaks control names and data the page keeps in it.",
  description:
    "The page's __VIEWSTATE field is ObjectStateFormatter data that decodes to readable text, so ViewState encryption is off.",
  riskImpact:
    "Anything the page stores in ViewState is readable by every visitor: control ids, list items, and sometimes data the developer thought was hidden. It is not tamper-proof by itself either, which is the MAC setting's job.",
  explanation:
    "ViewState is base64 of a binary record that begins FF 01. With ViewStateEncryptionMode Never, which is the default, the strings in it sit in clear text. The check decodes it locally and lists strings of 8 or more printable characters, leaving the last 32 bytes, where the MAC is. An encrypted ViewState starts with random bytes and is not read. It is info because readable is not exploitable, and it is separate from aspnet-viewstate-no-mac, which asks whether a MAC exists.",
  fixSteps: [
    "Set ViewStateEncryptionMode to Always on pages that keep anything private in ViewState, or in web.config for the site.",
    "Keep sensitive values out of ViewState: hold them on the server in the session.",
    "Keep the MAC on (EnableViewStateMac is true by default) and keep machineKey out of the repository.",
  ],
  codeExamples: [
    example(
      "web.config",
      "xml",
      `<system.web>
  <pages viewStateEncryptionMode="Always" enableViewStateMac="true" />
</system.web>`,
    ),
  ],
  references: [
    "https://learn.microsoft.com/en-us/dotnet/api/system.web.ui.viewstateencryptionmode",
    "https://learn.microsoft.com/en-us/previous-versions/aspnet/ms178199(v=vs.100)",
    "https://cwe.mitre.org/data/definitions/200.html",
  ],
  run(ctx) {
    const field = ctx.inputs.find(
      (i) => i.name === "__VIEWSTATE" && i.value && i.value.length <= 200_000,
    );
    if (!field?.value) return null;
    const bytes = fromBase64(field.value.trim());
    if (!bytes || bytes[0] !== 0xff || bytes[1] !== 0x01) return null;
    const strings = new Set<string>();
    let run = "";
    const end = Math.max(0, bytes.length - 32);
    for (let i = 0; i <= end; i++) {
      const b = i < end ? bytes[i]! : 0;
      if (b >= 0x20 && b < 0x7f) run += String.fromCharCode(b);
      else {
        if (run.length >= 8) strings.add(run);
        run = "";
      }
    }
    if (strings.size === 0) return null;
    const list = [...strings];
    return {
      evidence: `__VIEWSTATE decodes without a key and holds ${list.length} readable string${list.length === 1 ? "" : "s"}, for example "${list[0]!.slice(0, 40)}".`,
      excerpts: list
        .slice(0, 3)
        .map((s) => excerpt("ViewState string", s.slice(0, 80))),
    };
  },
};

const PLACEHOLDER_ID =
  /^(?:x+|0+|1+|a+|example|your|test|sample|placeholder|session|jsessionid|abc|123)/i;

const jsessionidLinks: PackPageCheck = {
  ...BASE,
  id: "jsessionid-path-parameter-in-page-links",
  title: "Page links carry a session id in the path",
  severity: "low",
  confidence: 72,
  method: "url-pattern",
  needs: ["html"],
  owasp: "A07:2021",
  cwe: "CWE-598",
  evidenceNote:
    "The links contain a ;jsessionid= value with the length of a real id, but a saved page or a link someone pasted can carry one too.",
  seoDescription:
    "Links on the page include ;jsessionid=, which puts the session id in URLs, referrers and logs where it can be taken.",
  description:
    "Links or form actions on the page carry ;jsessionid= with an id-sized value, the servlet container's URL rewriting.",
  riskImpact:
    "An id in a URL travels in the Referer header to other sites, into server, proxy and browser history, and into anything a user pastes. Anyone who sees the URL can use the session, and an attacker can hand a victim a link with an id they chose.",
  explanation:
    "Servlet containers rewrite URLs to carry the session when the browser has not yet accepted a cookie. The check reads anchors and form actions for the ;jsessionid= path parameter. The existing exposed-session-id check only reads ?session_id= style query parameters, so it cannot see this form, and token-exposure already reports an id that opens with 16 hex digits (Tomcat's), so this check reads the others, such as Jetty's node0 ids. Placeholders, short values and ids that are all one character are skipped, and the value itself is never put in the evidence.",
  fixSteps: [
    "Turn URL rewriting off: set the tracking mode to COOKIE only.",
    "Regenerate the session id on login so an id seen in a URL before login is worthless afterwards.",
    "Set Referrer-Policy so a stray URL does not leak to other sites.",
  ],
  codeExamples: [
    example(
      "web.xml",
      "xml",
      `<session-config>
  <tracking-mode>COOKIE</tracking-mode>
</session-config>`,
    ),
    example(
      "Spring Boot",
      "properties",
      `server.servlet.session.tracking-modes=cookie`,
    ),
  ],
  references: [
    "https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html#url-rewriting",
    "https://jakarta.ee/specifications/servlet/6.0/jakarta-servlet-spec-6.0.html#session-tracking",
    "https://cwe.mitre.org/data/definitions/598.html",
  ],
  run(ctx) {
    const hrefs = [
      ...ctx.anchors.map((a) => a.href),
      ...ctx.forms.map((f) => f.action ?? ""),
    ];
    const found: string[] = [];
    for (const href of hrefs) {
      const m = P.jsessionid.exec(href);
      if (!m) continue;
      const id = m[1]!;
      if (PLACEHOLDER_ID.test(id) || !/\d/.test(id) || !/[A-Za-z]/.test(id))
        continue;
      if (new Set(id).size < 6 || /^[a-f0-9]{16}/i.test(id)) continue;
      found.push(href.replace(P.jsessionid, ";jsessionid=<redacted>"));
    }
    if (found.length === 0) return null;
    return {
      evidence: `${found.length} link${found.length === 1 ? " on the page carries" : "s on the page carry"} a ;jsessionid= path parameter.`,
      excerpts: found.slice(0, 3).map((h) => excerpt("link", h.slice(0, 200))),
    };
  },
};

export const pack: CheckPack = {
  pageChecks: [
    flask,
    django,
    keygrip,
    expressSession,
    jwtSecret,
    jwtLifetime,
    unsignedClaims,
    maxAge,
    shortId,
    guessableHash,
    passwordCookie,
    serialized,
    railsMarshal,
    viewState,
    jsessionidLinks,
  ],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
