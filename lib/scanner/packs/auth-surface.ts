import { excerpt } from "../check-types";
import type { CheckHit } from "../check-types";
import type { PageContext } from "../page-context";
import type {
  CheckPack,
  PackPageCheck,
  PathProbeCheck,
  ProbeResponse,
} from "./types";
import { pluralize } from "@/lib/ui/plural";
import { callsTo } from "../checks/_sinks";
import { classifySubresource } from "../checks/_subresource";
import { isRecord, mediaType } from "./_probe-helpers";

/**
 * Check pack: authentication surface.
 *
 * Two halves. The path probes ask for the two documents that describe a
 * sign-in server (the OpenID Connect or OAuth discovery document and the JWK
 * Set) at their registered locations and judge what the document itself says.
 * The page checks read the sign-in links the scanned page already contains.
 * Nothing here sends a credential, a body or a write method, and a page check
 * reads the response the scan already fetched.
 *
 * Dropped against what the scanner already has (the existing check wins):
 *   - Basic auth challenged over plain HTTP: basic-auth-over-http.
 *   - A sign-in link without a state parameter: oauth-state-missing (on the
 *     page) and oauth-authorize-missing-state-param (on the scanned URL).
 *   - A page-level password form, autocomplete or CSRF token: forms.ts.
 *   - A JWT in a URL or in the page: jwt-in-url, jwt-in-html, page-jwt-*.
 *
 * Dropped because it cannot be told apart from a correct setup:
 *   - A sign-in link without code_challenge. A confidential client may leave
 *     it out and the link looks the same, so the page cannot show the client
 *     is public. api-oauth-authorize-missing-pkce reads it on the scanned
 *     URL; this pack does not repeat the guess for every link.
 *
 * Deeper versions of existing checks, with the same dedupeGroup (each
 * explanation says what it adds): the discovery checks reach the document at
 * its registered path, where api-oidc-discovery-* only read it when the scan
 * landed on it; the link checks read every sign-in link on the page, where
 * api-oauth-* only read the URL the scan was pointed at.
 *
 * An active-probe idea this pack does not build: presenting a token signed
 * with alg "none" to see whether the server accepts it.
 */

/** Most of a JSON body worth parsing; a bigger document is not read. */
const MAX_JSON_CHARS = 1_000_000;

/** Links read per page. A page with more is a link farm, not a sign-in page. */
const MAX_ANCHORS = 3000;

function parseJson(body: string): unknown {
  if (body.length > MAX_JSON_CHARS) return null;
  const text = body.trimStart();
  if (text[0] !== "{") return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const strings = (v: unknown): string[] | null =>
  Array.isArray(v)
    ? v.filter((s): s is string => typeof s === "string").slice(0, 100)
    : null;

const shortText = (s: string, n = 60): string =>
  s.length > n ? `${s.slice(0, n)}...` : s;

/** The body of a 200 answer that is not an HTML page, else null. */
function jsonBody(response: ProbeResponse): string | null {
  if (response.status !== 200 || mediaType(response) === "text/html")
    return null;
  return response.body;
}

// JWK Set

const JWKS_PATHS = ["/.well-known/jwks.json", "/jwks.json"] as const;

/** Members that only a private or secret key has, per key type (RFC 7518). */
const SECRET_MEMBERS: Readonly<Record<string, readonly string[]>> = {
  RSA: ["d", "p", "q", "dp", "dq", "qi"],
  EC: ["d"],
  OKP: ["d"],
  oct: ["k"],
};

const B64URL = /^[A-Za-z0-9_-]{1,8192}$/;

type Jwk = Record<string, unknown>;

function jwkSet(body: string): Jwk[] | null {
  if (body.indexOf('"keys"') === -1) return null;
  const doc = parseJson(body);
  if (!isRecord(doc) || !Array.isArray(doc.keys)) return null;
  const keys = doc.keys
    .slice(0, 100)
    .filter((k): k is Jwk => isRecord(k) && typeof k.kty === "string");
  return keys.length > 0 ? keys : null;
}

const kidOf = (key: Jwk): string =>
  typeof key.kid === "string" && key.kid
    ? `"${shortText(key.kid, 40)}"`
    : "(no kid)";

/** The bit length of a base64url big-endian integer, or null if it is not one. */
function bitLength(b64url: string): number | null {
  if (!B64URL.test(b64url)) return null;
  let bin: string;
  try {
    bin = atob(b64url.replace(/-/g, "+").replace(/_/g, "/"));
  } catch {
    return null;
  }
  let i = 0;
  while (i < bin.length && bin.charCodeAt(i) === 0) i++;
  if (i === bin.length) return 0;
  return (bin.length - i - 1) * 8 + (32 - Math.clz32(bin.charCodeAt(i)));
}

// Discovery document

const DISCOVERY_PATHS = [
  "/.well-known/openid-configuration",
  "/.well-known/oauth-authorization-server",
] as const;

/** The document as an object when it is OpenID Connect or OAuth server metadata. */
function discovery(response: ProbeResponse): Jwk | null {
  const body = jsonBody(response);
  if (body === null || body.indexOf('"issuer"') === -1) return null;
  const doc = parseJson(body);
  if (!isRecord(doc) || typeof doc.issuer !== "string") return null;
  const named = ["authorization_endpoint", "token_endpoint", "jwks_uri"];
  return named.some((k) => typeof doc[k] === "string") ? doc : null;
}

/** What a client sends secrets to or takes keys from, as the document names them. */
const TRUST_ENDPOINTS = [
  "issuer",
  "authorization_endpoint",
  "token_endpoint",
  "userinfo_endpoint",
  "jwks_uri",
  "introspection_endpoint",
  "revocation_endpoint",
  "registration_endpoint",
  "device_authorization_endpoint",
  "pushed_authorization_request_endpoint",
] as const;

function isLoopback(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h === "::1" ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)
  );
}

/** The URL when it is plain http to a host that is not this machine, else null. */
function cleartextUrl(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  try {
    const u = new URL(value);
    return u.protocol === "http:" && !isLoopback(u.hostname) ? u : null;
  } catch {
    return null;
  }
}

const DISCOVERY_REFS = [
  "https://openid.net/specs/openid-connect-discovery-1_0.html",
  "https://datatracker.ietf.org/doc/html/rfc8414",
];

const OAUTH_BCP = "https://datatracker.ietf.org/doc/html/rfc9700";

const DISCOVERY_NOTE =
  "The server's own metadata says so. Whether any client or endpoint acts on it was not tried.";

// Sign-in links on the page

/**
 * A path an OAuth or OpenID Connect authorization endpoint is served from:
 * the shapes api.ts reads on the scanned URL, plus Facebook's dialog.
 */
const AUTHORIZE_PATH =
  /\/authorize(?:\/|$)|\/(?:oauth2?|connect)\/(?:[^/]{1,60}\/){0,4}auth(?:orize)?(?:\/|$)|\/openid-connect\/auth(?:\/|$)|\/dialog\/oauth(?:\/|$)/i;

/** A value a tutorial or a template leaves where the real one goes. */
const PLACEHOLDER =
  /^(?:your[-_ ]|<|\{|\[|\$\{|%7b|%3c|xxx|\*{3}|client[-_ ]?(?:id|secret)$|example|placeholder|changeme|insert|replace|todo)/i;

/** Parameters whose value must never be copied into evidence. */
const SECRET_PARAM =
  /^(?:client_secret|access_token|id_token_hint|token|password|code_verifier)$/i;

interface SignInLink {
  url: URL;
  responseTypes: string[];
  /** Started by a script of the page, not by a link. */
  inScript?: true;
}

/** Every link on the page that is a complete authorization request. */
function signInLinks(ctx: PageContext): SignInLink[] {
  const out: SignInLink[] = [];
  for (const a of ctx.anchors.slice(0, MAX_ANCHORS)) {
    const href = a.resolved ?? a.href;
    if (!/^https?:/i.test(href) || href.indexOf("response_type") === -1)
      continue;
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      continue;
    }
    if (!AUTHORIZE_PATH.test(url.pathname)) continue;
    const type = url.searchParams.get("response_type");
    const client = url.searchParams.get("client_id");
    if (!type || !client || PLACEHOLDER.test(client)) continue;
    out.push({ url, responseTypes: type.trim().split(/[\s+]+/) });
  }
  return out;
}

/** An otpauth link inside another address, encoded once or twice. */
const KEY_IN_ADDRESS =
  /otpauth(?::|%3A|%253A).{0,400}?secret(?:=|%3D|%253D)([A-Z2-7]{10,128})/i;
/** The key every guide uses. */
const SAMPLE_KEY = /JBSWY3DPEHPK3PXP/i;
/** "https://qr.example/?data=" + encodeURIComponent(otpauthUrl) */
const JOINS_KEY =
  /["'`](https?:\/\/[^"'`\s$]{4,300})(?:["'`]\s{0,5}[.+]\s{0,5}|\$\{\s{0,5})(?:[\w.]{1,40}\(\s{0,5})?\$?[\w$.>-]{0,40}otp(?:auth|_?ur[il]|_?link)/gi;

/** The other website that draws the QR code of an authenticator app. */
function twoFactorKeyGoesTo(ctx: PageContext): string | null {
  const elsewhere = (address: string) => {
    const whose = classifySubresource(address, ctx.url);
    return whose && !whose.startsWith("same-")
      ? new URL(address, ctx.url).hostname
      : null;
  };
  for (const { tag, attrs } of ctx.elements) {
    const src = /^(?:img|iframe|embed|object)$/.test(tag)
      ? (attrs["src"] ?? attrs["data"])
      : null;
    const key = src && KEY_IN_ADDRESS.exec(src)?.[1];
    const host = key && !SAMPLE_KEY.test(key) && elsewhere(src);
    if (host) return host;
  }
  for (const [, address] of (ctx.isHtml ? ctx.inlineScript : ctx.body).matchAll(
    JOINS_KEY,
  )) {
    const host = /qr|chart/i.test(address) && elsewhere(address);
    if (host) return host;
  }
  return null;
}

/** A whole address in a script, up to where something is joined to it. */
const ADDRESS_IN_SCRIPT = /["'`](https?:\/\/[^"'`\s]{10,2000})/g;
/** What a sign-in is set up with: a query, or a client library's settings. */
const SIGN_IN_SETTINGS =
  /\bnew\s{1,5}(?:[\w$]{1,40}\.)?(?:URLSearchParams|UserManager|OidcClient|WebAuth)\s{0,5}\(/g;
const SETTING =
  /(?<![\w$])(response_?type|client_?id|redirect_?uri|code_challenge(?:_method)?|authority|domain)["']?\s{0,5}:\s{0,5}(?:(["'`])([^"'`\n]{1,300})\2|[\w$.]{1,60})/gi;

/** The same requests, as the page's own scripts put them together. */
function scriptSignIns(ctx: PageContext): SignInLink[] {
  const out: SignInLink[] = [];
  const add = (url: URL) => {
    const type = url.searchParams.get("response_type");
    const client = url.searchParams.get("client_id");
    if (!type || !client || PLACEHOLDER.test(client)) return;
    out.push({
      url,
      responseTypes: type.trim().split(/[\s+]+/),
      inScript: true,
    });
  };
  for (const { code } of ctx.scripts) {
    if (!/response_?type/i.test(code)) continue;
    const addresses = [...code.matchAll(ADDRESS_IN_SCRIPT)].flatMap((m) => {
      const url = URL.parse(m[1]);
      return url ? [{ url, at: m.index }] : [];
    });
    for (const { url } of addresses)
      if (AUTHORIZE_PATH.test(url.pathname)) add(url);
    for (const { args, index } of callsTo(code, SIGN_IN_SETTINGS)) {
      const given = new Map<string, string>();
      for (const [, name, , value] of (args[0] ?? "").matchAll(SETTING))
        given.set(
          name
            .replace(/(type|id|uri)$/i, "_$1")
            .replace("__", "_")
            .toLowerCase(),
          value ?? "-",
        );
      const named = given.get("authority") ?? given.get("domain");
      const near = addresses.findLast(
        ({ url, at }) =>
          Math.abs(index - at) < 300 && AUTHORIZE_PATH.test(url.pathname),
      );
      const base = named
        ? URL.parse(/^https?:/i.test(named) ? named : `https://${named}`)
        : near?.url;
      if (!base) continue;
      const url = new URL(base.origin + base.pathname);
      for (const [name, value] of given)
        if (name !== "authority" && name !== "domain")
          url.searchParams.set(name, value);
      add(url);
    }
  }
  return out;
}

const signIns = (ctx: PageContext): SignInLink[] => [
  ...signInLinks(ctx),
  ...scriptSignIns(ctx),
];

/** "2 links on the page start a sign-in", or a script that does. */
function starts(hits: readonly SignInLink[]): string {
  const links = hits.filter((l) => !l.inScript).length;
  return links > 0
    ? `${pluralize(links, "link")} on the page ${verb(links, "start")} a sign-in`
    : "A script on the page starts a sign-in";
}

/** The link as evidence: its address with every secret-looking value blanked. */
function linkShown(url: URL): string {
  const query = new URLSearchParams();
  for (const [key, value] of url.searchParams)
    query.append(key, SECRET_PARAM.test(key) ? "REDACTED" : value);
  return shortText(`${url.origin}${url.pathname}?${query}`, 200);
}

/** The verb agreeing with a count that pluralize() wrote. */
const verb = (n: number, many: string, one = `${many}s`): string =>
  n === 1 ? one : many;

const where = (l: SignInLink): string => `${l.url.origin}${l.url.pathname}`;

const LINK_NOTE =
  "Read from a link or a script of the page. The scanner did not follow it.";

// Path probes

const pathProbes: readonly PathProbeCheck[] = [
  {
    id: "auth-jwks-private-key-published",
    title: "JWK Set publishes a private or secret key",
    category: "api",
    severity: "critical",
    evidenceClass: "proof",
    evidenceNote:
      "The scanner fetched the key set and it holds members that exist only in a private or secret key.",
    description:
      "The JWK Set this site serves for verifying tokens includes private key members (d, p, q) or a secret key value (k), not just the public half.",
    riskImpact:
      "Whoever downloads the key set can sign tokens the site's own servers will accept: any user id, any role, any expiry. The key has to be treated as stolen and every token it signed as untrustworthy.",
    explanation:
      "A JWK Set is meant to hold public keys. The scanner fetched one from a registered location and found at least one key with a member that only a private key has: d for an RSA, EC or OKP key (plus p, q, dp, dq and qi for RSA), or k for a symmetric oct key. The check reads member names and lengths. It never prints the values and does not try the key. A public-only set, which is what a correct deployment serves, never matches. Rotating the key is not enough on its own: everything it signed, and every cache that holds the set, has to be dealt with as well.",
    fixSteps: [
      "Stop serving the set now, then generate a new key pair and switch the signer to it.",
      "Treat tokens signed with the old key as forged: invalidate the sessions and refresh tokens they stand for.",
      "Build the served set from the public half only, and keep private keys in a secrets manager or key service, never in the store the public document is rendered from.",
      "Add a test that fails the build when the served set has any member other than the public ones.",
    ],
    codeExamples: [
      {
        label: "Serve only the public half (jose)",
        language: "javascript",
        code: "import { exportJWK } from 'jose';\n\nconst { d, p, q, dp, dq, qi, k, ...publicJwk } = await exportJWK(privateKey);\nreturn Response.json({ keys: [{ ...publicJwk, kid, use: 'sig', alg: 'RS256' }] });",
      },
      {
        label: "Check what is served",
        language: "bash",
        code: "curl -s https://example.com/.well-known/jwks.json | jq '.keys[] | keys'",
      },
    ],
    references: [
      "https://datatracker.ietf.org/doc/html/rfc7517#section-9.1",
      "https://datatracker.ietf.org/doc/html/rfc7518#section-6",
      "https://cheatsheetseries.owasp.org/cheatsheets/Key_Management_Cheat_Sheet.html",
    ],
    cwe: "CWE-200",
    owasp: "A02:2021",
    seoDescription:
      "Finds a JWK Set at /.well-known/jwks.json that includes private key members, which lets anyone sign tokens as you.",
    paths: JWKS_PATHS,
    method: "GET",
    scanTier: "quick",
    verify(response) {
      const body = jsonBody(response);
      const keys = body === null ? null : jwkSet(body);
      if (!keys) return null;
      const found: string[] = [];
      for (const key of keys) {
        const kty = key.kty as string;
        const members = (SECRET_MEMBERS[kty] ?? []).filter((m) => {
          const v = key[m];
          return typeof v === "string" && v.length >= 16;
        });
        if (members.length > 0)
          found.push(`${kidOf(key)} (${kty}: ${members.join(", ")})`);
      }
      if (found.length === 0) return null;
      return {
        evidence: `${response.url} is a JWK Set and ${found.length} of its ${pluralize(keys.length, "key")} ${verb(found.length, "carry", "carries")} private or secret members: ${found.slice(0, 3).join("; ")}${found.length > 3 ? "; and more" : ""}. The values are not shown.`,
        excerpts: found
          .slice(0, 3)
          .map((f) => excerpt("key and members present", f)),
      };
    },
  },
  {
    id: "auth-jwks-rsa-key-too-short",
    title: "JWK Set publishes an RSA key under 2048 bits",
    category: "api",
    severity: "medium",
    evidenceClass: "observed",
    evidenceNote:
      "The scanner fetched the key set and measured the length of each RSA modulus in it.",
    description:
      "The JWK Set this site serves for verifying tokens includes an RSA public key whose modulus is shorter than 2048 bits.",
    riskImpact:
      "An RSA key under 2048 bits is within reach of an attacker who wants to factor it, and one under 1024 bits is within reach of a rented cluster. With the private key they can sign tokens the site accepts.",
    explanation:
      "The scanner read the n member of each RSA key in the set and measured the modulus. RFC 7518 requires 2048 bits or more for the RS256 family, and NIST SP 800-131A no longer allows a shorter key to generate signatures. A modulus under 256 bits is treated as a sample value rather than a key and is not reported. Whether the site still signs with the key is not known: a key left in the set for old tokens counts too, because verifiers still trust it. A key under 1024 bits is rated high.",
    fixSteps: [
      "Generate a new RSA key of at least 2048 bits (3072 for keys meant to last), or switch to an EC key such as P-256.",
      "Sign new tokens with the new key and keep the old one in the set only until the tokens it signed have expired, then remove it.",
      "Set a minimum key size in whatever creates the keys, so a short one cannot come back.",
    ],
    codeExamples: [
      {
        label: "Generate a 3072-bit key",
        language: "bash",
        code: "openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out signing-key.pem",
      },
      {
        label: "Generate an EC key instead (jose)",
        language: "javascript",
        code: "import { generateKeyPair } from 'jose';\nconst { publicKey, privateKey } = await generateKeyPair('ES256');",
      },
    ],
    references: [
      "https://datatracker.ietf.org/doc/html/rfc7518#section-3.3",
      "https://csrc.nist.gov/pubs/sp/800/131/a/r2/final",
      "https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html",
    ],
    cwe: "CWE-326",
    owasp: "A02:2021",
    seoDescription:
      "Finds an RSA key shorter than 2048 bits in a site's JWK Set, which an attacker can factor to forge signed tokens.",
    paths: JWKS_PATHS,
    method: "GET",
    scanTier: "deep",
    verify(response) {
      const body = jsonBody(response);
      const keys = body === null ? null : jwkSet(body);
      if (!keys) return null;
      const short: { kid: string; bits: number }[] = [];
      for (const key of keys) {
        if (key.kty !== "RSA" || typeof key.n !== "string") continue;
        const bits = bitLength(key.n);
        if (bits !== null && bits >= 256 && bits < 2048)
          short.push({ kid: kidOf(key), bits });
      }
      if (short.length === 0) return null;
      const list = short
        .slice(0, 3)
        .map((s) => `${s.kid} is ${s.bits} bits`)
        .join("; ");
      return {
        evidence: `${response.url} is a JWK Set with ${pluralize(short.length, "RSA key")} under 2048 bits: ${list}${short.length > 3 ? "; and more" : ""}.`,
        excerpts: short
          .slice(0, 3)
          .map((s) => excerpt("RSA modulus", `${s.kid}: ${s.bits} bits`)),
        ...(short.some((s) => s.bits < 1024)
          ? { severity: "high" as const }
          : {}),
      };
    },
  },
  {
    id: "auth-oidc-discovery-alg-none",
    title: "Discovery document lists the none signing algorithm",
    category: "api",
    severity: "high",
    evidenceClass: "observed",
    evidenceNote: DISCOVERY_NOTE,
    description:
      'The OpenID Connect or OAuth discovery document at its registered path lists "none" among the ID token signing algorithms the server supports.',
    riskImpact:
      "An unsigned ID token is one anyone can write. A client or API that takes its algorithm from this list can be pointed at none, and a token with the subject, email and roles the attacker chose then passes as signed.",
    explanation:
      'The scanner asked for /.well-known/openid-configuration and /.well-known/oauth-authorization-server and read id_token_signing_alg_values_supported. OpenID Connect allows "none" only where no ID token comes back from the authorization endpoint, as with the plain authorization code flow. This check differs from api-oidc-discovery-alg-none-supported in two ways: it fetches the document at its registered path instead of waiting for a scan to land on it, and it reads response_types_supported. It rates the finding high when the server also advertises a response type that returns an ID token from the authorization endpoint, where none is forbidden, and medium when it advertises only code flows, where the spec allows it. It does not present an unsigned token to see whether one is accepted.',
    fixSteps: [
      'Remove "none" from id_token_signing_alg_values_supported unless a client really needs unsigned tokens from the token endpoint.',
      "Configure the issuer to sign with RS256, PS256 or ES256 and have every verifier pin the algorithm it expects.",
      "On the verifying side, never read the algorithm from the token's own header.",
    ],
    codeExamples: [
      {
        label: "Verifier: pin the algorithm (jose)",
        language: "javascript",
        code: "const { payload } = await jwtVerify(idToken, JWKS, {\n  issuer: 'https://auth.example.com',\n  audience: 'my-client-id',\n  algorithms: ['RS256'],\n});",
      },
      {
        label: "See what the issuer advertises",
        language: "bash",
        code: "curl -s https://auth.example.com/.well-known/openid-configuration | jq '.id_token_signing_alg_values_supported, .response_types_supported'",
      },
    ],
    references: [
      ...DISCOVERY_REFS,
      "https://datatracker.ietf.org/doc/html/rfc8725#section-3.1",
    ],
    cwe: "CWE-347",
    owasp: "A07:2021",
    dedupeGroup: "oidc-discovery-alg-none",
    seoDescription:
      'Finds an OpenID Connect discovery document that lists "none" as an ID token signing algorithm, and when that is a problem.',
    paths: DISCOVERY_PATHS,
    method: "GET",
    scanTier: "deep",
    verify(response) {
      const doc = discovery(response);
      if (!doc) return null;
      const algs = strings(doc.id_token_signing_alg_values_supported);
      if (!algs || !algs.includes("none")) return null;
      const returnsIdToken = (strings(doc.response_types_supported) ?? []).some(
        (t) => t.split(" ").includes("id_token"),
      );
      const declared = algs.slice(0, 8).join(", ");
      return {
        evidence: `${response.url} lists "none" in id_token_signing_alg_values_supported (declared: ${declared}) and ${returnsIdToken ? "advertises a response type that returns an ID token from the authorization endpoint" : "advertises no response type that returns an ID token from the authorization endpoint"}.`,
        excerpts: [excerpt("id_token_signing_alg_values_supported", declared)],
        ...(returnsIdToken ? {} : { severity: "medium" as const }),
      };
    },
  },
  {
    id: "auth-oidc-discovery-implicit-grant",
    title: "Discovery document advertises the implicit grant",
    category: "api",
    severity: "info",
    evidenceClass: "observed",
    evidenceNote: DISCOVERY_NOTE,
    description:
      "The OpenID Connect or OAuth discovery document at its registered path lists the implicit grant, either as a response type of token without code or as the implicit grant type.",
    riskImpact:
      "The implicit grant returns the access token in the redirect URL, where browser history, referrers and any script on the redirect page can read it. The current guidance is to use the authorization code flow with PKCE instead.",
    explanation:
      'The scanner read response_types_supported and grant_types_supported from the document. A response type of "token" or "id_token token" without "code", or a grant type of "implicit", means a client may ask this server for tokens in the fragment. It is rated info because many servers keep it for older clients and a modern client does not have to use it. This check differs from api-oidc-discovery-implicit-flow-supported in that it fetches the document at its registered path and also reads grant_types_supported, which the older check does not.',
    fixSteps: [
      "Move every client to the authorization code flow with PKCE, then turn the implicit grant off on the server.",
      "If an old client cannot move yet, restrict the implicit grant to that client alone and give it short-lived tokens.",
      "Remove token and id_token token from response_types_supported once nothing uses them.",
    ],
    codeExamples: [
      {
        label: "Keycloak: turn the implicit flow off for a client",
        language: "bash",
        code: "kcadm.sh update clients/$CLIENT_ID -r myrealm -s implicitFlowEnabled=false",
      },
      {
        label: "See what the server advertises",
        language: "bash",
        code: "curl -s https://auth.example.com/.well-known/openid-configuration | jq '{response_types_supported, grant_types_supported}'",
      },
    ],
    references: [...DISCOVERY_REFS, OAUTH_BCP],
    cwe: "CWE-522",
    owasp: "A07:2021",
    dedupeGroup: "oidc-discovery-implicit-grant",
    seoDescription:
      "Finds an OAuth or OpenID Connect server that advertises the implicit grant in its discovery document, and what replaces it.",
    paths: DISCOVERY_PATHS,
    method: "GET",
    scanTier: "deep",
    verify(response) {
      const doc = discovery(response);
      if (!doc) return null;
      const types = (strings(doc.response_types_supported) ?? []).filter(
        (t) => {
          const parts = t.split(" ");
          return parts.includes("token") && !parts.includes("code");
        },
      );
      const grants = (strings(doc.grant_types_supported) ?? []).filter(
        (g) => g === "implicit",
      );
      if (types.length === 0 && grants.length === 0) return null;
      const said = [
        ...types.map((t) => `response type "${t}"`),
        ...grants.map(() => 'grant type "implicit"'),
      ]
        .slice(0, 4)
        .join(", ");
      return {
        evidence: `${response.url} advertises the implicit grant: ${said}.`,
        excerpts: [excerpt("advertised", said)],
      };
    },
  },
  {
    id: "auth-oidc-discovery-cleartext-endpoint",
    title: "Discovery document names an endpoint over plain HTTP",
    category: "api",
    severity: "high",
    evidenceClass: "observed",
    evidenceNote: DISCOVERY_NOTE,
    description:
      "The OpenID Connect or OAuth discovery document at its registered path gives an http:// address for the issuer or for an endpoint a client sends credentials to or takes keys from.",
    riskImpact:
      "A client that follows the document sends authorization codes, client secrets or refresh tokens over a connection anyone on the path can read, or takes its token-verification keys from one anyone on the path can swap.",
    explanation:
      "The scanner read the issuer and the endpoint addresses in the document and found at least one that starts with http:// and is not a loopback address. Clients build their requests from these values, so a cleartext address here is a cleartext request in every client, and a cleartext jwks_uri lets a network attacker hand over their own signing key. The document itself may have been fetched over https; that does not protect the addresses inside it. Loopback addresses are skipped, since a local development server on localhost is expected to use http.",
    fixSteps: [
      "Serve every endpoint over https and put https:// in the issuer and in each endpoint address.",
      "Redirect the http versions to https and send Strict-Transport-Security from the issuer's host.",
      "If a proxy ends TLS in front of the server, tell the server its public address so it writes https URLs (a hostname or forwarded-proto setting).",
    ],
    codeExamples: [
      {
        label: "Keycloak behind a proxy",
        language: "bash",
        code: "KC_HOSTNAME=https://auth.example.com\nKC_PROXY_HEADERS=xforwarded",
      },
      {
        label: "List the addresses the document gives over http",
        language: "bash",
        code: "curl -s https://auth.example.com/.well-known/openid-configuration | jq 'to_entries[] | select(.value | tostring | startswith(\"http://\"))'",
      },
    ],
    references: [
      ...DISCOVERY_REFS,
      "https://datatracker.ietf.org/doc/html/rfc6749#section-3.1",
    ],
    cwe: "CWE-319",
    owasp: "A02:2021",
    seoDescription:
      "Finds an OAuth or OpenID Connect discovery document that names the issuer or an endpoint over plain http instead of https.",
    paths: DISCOVERY_PATHS,
    method: "GET",
    scanTier: "deep",
    verify(response) {
      const doc = discovery(response);
      if (!doc) return null;
      const bad = TRUST_ENDPOINTS.flatMap((name) => {
        const u = cleartextUrl(doc[name]);
        return u ? [`${name}: ${shortText(u.href, 120)}`] : [];
      });
      if (bad.length === 0) return null;
      return {
        evidence: `${response.url} gives ${pluralize(bad.length, "address", "addresses")} over plain http: ${bad.slice(0, 3).join("; ")}${bad.length > 3 ? "; and more" : ""}.`,
        excerpts: bad.slice(0, 3).map((b) => excerpt("address", b)),
      };
    },
  },
  {
    id: "auth-oidc-discovery-password-grant",
    title: "Discovery document advertises the password grant",
    category: "api",
    severity: "low",
    evidenceClass: "observed",
    evidenceNote: DISCOVERY_NOTE,
    description:
      'The OpenID Connect or OAuth discovery document at its registered path lists "password" among the grant types the server accepts.',
    riskImpact:
      "Under the password grant a client collects the user's username and password itself and sends them to the token endpoint. Any app that gets the user to type them can sign in as the user, and the server cannot ask for a second factor in the flow.",
    explanation:
      'The scanner read grant_types_supported and found "password", the resource owner password credentials grant. The OAuth security guidance and OAuth 2.1 drop it. It is rated low because it describes what the server will accept, not a proven way in: it matters most when a public client can use it, or when the token endpoint has no rate limit, and the scanner tried neither.',
    fixSteps: [
      "Move clients to the authorization code flow with PKCE, which sends the user to the server's own sign-in page.",
      "Turn the password grant off on the server once no client uses it.",
      "While it stays on, limit it to the clients that need it and rate limit the token endpoint by client and by account.",
    ],
    codeExamples: [
      {
        label: "Keycloak: turn off direct access grants for a client",
        language: "bash",
        code: "kcadm.sh update clients/$CLIENT_ID -r myrealm -s directAccessGrantsEnabled=false",
      },
      {
        label: "See the grant types the server advertises",
        language: "bash",
        code: "curl -s https://auth.example.com/.well-known/openid-configuration | jq '.grant_types_supported'",
      },
    ],
    references: [
      ...DISCOVERY_REFS,
      OAUTH_BCP,
      "https://datatracker.ietf.org/doc/html/rfc6749#section-4.3",
    ],
    cwe: "CWE-522",
    owasp: "A07:2021",
    seoDescription:
      "Finds an OAuth or OpenID Connect server that advertises the password grant in its discovery document, and what to use instead.",
    paths: DISCOVERY_PATHS,
    method: "GET",
    scanTier: "deep",
    verify(response) {
      const doc = discovery(response);
      if (!doc) return null;
      const grants = strings(doc.grant_types_supported);
      if (!grants || !grants.includes("password")) return null;
      const declared = grants.slice(0, 8).join(", ");
      return {
        evidence: `${response.url} lists "password" in grant_types_supported (declared: ${declared}).`,
        excerpts: [excerpt("grant_types_supported", declared)],
      };
    },
  },
  {
    id: "auth-oidc-discovery-pkce-plain-only",
    title: "Discovery document offers PKCE only with the plain method",
    category: "api",
    severity: "medium",
    evidenceClass: "observed",
    evidenceNote: DISCOVERY_NOTE,
    description:
      'The OpenID Connect or OAuth discovery document at its registered path lists "plain" and not "S256" in code_challenge_methods_supported.',
    riskImpact:
      "With plain, the code challenge is the code verifier itself. An attacker who sees the authorization request, through a log, a referrer or another app on the device, also holds the verifier, and PKCE protects nothing against the attack it exists to stop.",
    explanation:
      "The scanner read code_challenge_methods_supported and found plain without S256, so a client cannot choose the hashed method here. RFC 7636 says clients that can use S256 must, and the security guidance requires servers to support it. This check differs from api-oidc-discovery-pkce-not-advertised: that one fires when the list is missing, this one fires when the list is there and offers only the method that does nothing. The scanner did not start an authorization request, so whether the server also accepts S256 without listing it is not known.",
    fixSteps: [
      "Add S256 to code_challenge_methods_supported and make the server accept it.",
      "Remove plain once no client depends on it, or refuse it for any client that can compute a SHA-256 hash.",
      "Update clients to send code_challenge_method=S256.",
    ],
    codeExamples: [
      {
        label: "Client: create a verifier and an S256 challenge (oauth4webapi)",
        language: "javascript",
        code: "import * as oauth from 'oauth4webapi';\n\nconst verifier = oauth.generateRandomCodeVerifier();\nconst challenge = await oauth.calculatePKCECodeChallenge(verifier);\nurl.searchParams.set('code_challenge', challenge);\nurl.searchParams.set('code_challenge_method', 'S256');",
      },
      {
        label: "See what the server offers",
        language: "bash",
        code: "curl -s https://auth.example.com/.well-known/openid-configuration | jq '.code_challenge_methods_supported'",
      },
    ],
    references: [
      "https://datatracker.ietf.org/doc/html/rfc7636#section-4.2",
      "https://datatracker.ietf.org/doc/html/rfc8414#section-2",
      OAUTH_BCP,
    ],
    cwe: "CWE-294",
    owasp: "A07:2021",
    seoDescription:
      "Finds an OAuth server that lists only the plain PKCE method, which gives no protection against code interception.",
    paths: DISCOVERY_PATHS,
    method: "GET",
    scanTier: "deep",
    verify(response) {
      const doc = discovery(response);
      if (!doc) return null;
      const methods = strings(doc.code_challenge_methods_supported);
      if (!methods || !methods.includes("plain") || methods.includes("S256"))
        return null;
      const declared = methods.join(", ");
      return {
        evidence: `${response.url} lists code_challenge_methods_supported as ${declared}, without S256.`,
        excerpts: [excerpt("code_challenge_methods_supported", declared)],
      };
    },
  },
];

// Page checks

const pageChecks: readonly PackPageCheck[] = [
  {
    id: "auth-oauth-link-implicit-flow",
    title: "Page links to an OAuth sign-in that uses the implicit flow",
    category: "api",
    severity: "medium",
    method: "dom-structure",
    needs: ["html"],
    evidenceClass: "observed",
    evidenceNote: LINK_NOTE,
    description:
      "A link on the page starts an OAuth or OpenID Connect sign-in with response_type=token, so the access token comes back in the address the browser lands on.",
    riskImpact:
      "The token sits in the URL fragment of the page the user returns to. Browser history, a crash report, an analytics script or any script on that page can read it, and nothing ties it to the client that asked for it.",
    explanation:
      "The scanner read every link on the page and the scripts written into it, and picked the ones that are complete authorization requests: an authorization endpoint path, a response_type and a real client_id (sample values such as YOUR_CLIENT_ID are skipped). One had a response type of token without code. This check differs from api-oauth-implicit-flow-response-type-token, which only reads the URL the scan was pointed at, in that it reads every sign-in link on the page, which is where a site usually starts the flow. A response type of id_token alone is not reported: it signs the user in and returns no access token.",
    fixSteps: [
      "Switch the client to the authorization code flow with PKCE (response_type=code with a code_challenge) and exchange the code on the back channel or with fetch.",
      "Register the client with the implicit grant turned off so the server refuses the old request.",
      "Remove any token already stored from the old flow and shorten the lifetime of the ones that remain.",
    ],
    codeExamples: [
      {
        label: "Authorization code with PKCE",
        language: "html",
        code: '<a href="https://auth.example.com/authorize?response_type=code&client_id=web&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcb&state=...&code_challenge=...&code_challenge_method=S256">Sign in</a>',
      },
    ],
    references: [
      "https://datatracker.ietf.org/doc/html/rfc6749#section-4.2",
      OAUTH_BCP,
      "https://oauth.net/2/grant-types/implicit/",
    ],
    cwe: "CWE-522",
    owasp: "A07:2021",
    dedupeGroup: "oauth-implicit-flow-request",
    seoDescription:
      "Finds a page that links to an OAuth sign-in using response_type=token, which returns the access token in the URL.",
    run(ctx): CheckHit | null {
      const hits = signIns(ctx).filter(
        (l) =>
          l.responseTypes.includes("token") &&
          !l.responseTypes.includes("code"),
      );
      if (hits.length === 0) return null;
      const first = hits[0]!;
      return {
        evidence: `${starts(hits)} with response_type=${first.responseTypes.join(" ")} at ${where(first)}.`,
        excerpts: hits
          .slice(0, 3)
          .map((l) => excerpt("link", linkShown(l.url))),
      };
    },
  },
  {
    id: "auth-oauth-link-redirect-uri-cleartext",
    shortTitle: "OAuth sign-in link returns over plain HTTP",
    title: "Page links to an OAuth sign-in that returns over plain HTTP",
    category: "api",
    severity: "medium",
    method: "dom-structure",
    needs: ["html"],
    evidenceClass: "observed",
    evidenceNote: LINK_NOTE,
    description:
      "A link on the page starts an OAuth or OpenID Connect sign-in whose redirect_uri is an http:// address on a host that is not this machine.",
    riskImpact:
      "The authorization code or token comes back to the user's browser over an unencrypted request. Anyone on the network path can read it and use it before the legitimate client does.",
    explanation:
      "The scanner read every link on the page and the scripts written into it, and picked the ones that are complete authorization requests, then read each one's redirect_uri. A cleartext redirect to localhost, 127.0.0.1 or ::1 is skipped, since RFC 8252 allows it for native apps. This check differs from api-oauth-authorize-redirect-uri-insecure, which only reads the URL the scan was pointed at, in that it reads every sign-in link on the page. The server may refuse the request, so the finding is about what the page asks for.",
    fixSteps: [
      "Change the redirect_uri to an https:// address and register that exact address with the authorization server.",
      "Have the server reject non-https redirect URIs for web clients.",
      "Redirect http to https on the callback host and send Strict-Transport-Security from it.",
    ],
    codeExamples: [
      {
        label: "Build the link with an https callback",
        language: "javascript",
        code: "const url = new URL('https://auth.example.com/authorize');\nurl.searchParams.set('redirect_uri', 'https://app.example.com/callback');",
      },
    ],
    references: [
      "https://datatracker.ietf.org/doc/html/rfc6749#section-3.1.2.1",
      "https://datatracker.ietf.org/doc/html/rfc8252#section-7.3",
      OAUTH_BCP,
    ],
    cwe: "CWE-319",
    owasp: "A02:2021",
    dedupeGroup: "oauth-redirect-uri-cleartext",
    seoDescription:
      "Finds a page that links to an OAuth sign-in whose redirect_uri is plain http, so codes and tokens return unencrypted.",
    run(ctx): CheckHit | null {
      const hits = signIns(ctx).flatMap((l) => {
        const target = cleartextUrl(l.url.searchParams.get("redirect_uri"));
        return target ? [{ link: l, target }] : [];
      });
      if (hits.length === 0) return null;
      return {
        evidence: `${starts(hits.map((h) => h.link))} with a plain http redirect_uri, for example ${shortText(hits[0]!.target.href, 120)}.`,
        excerpts: hits
          .slice(0, 3)
          .map((h) => excerpt("link", linkShown(h.link.url))),
      };
    },
  },
  {
    id: "auth-oauth-link-pkce-plain",
    title: "Page links to an OAuth sign-in that uses PKCE plain",
    category: "api",
    severity: "low",
    method: "dom-structure",
    needs: ["html"],
    evidenceClass: "observed",
    evidenceNote: LINK_NOTE,
    description:
      "A link on the page starts an OAuth sign-in with code_challenge_method=plain, so the code challenge is the code verifier itself.",
    riskImpact:
      "PKCE only helps if an attacker who sees the authorization request cannot compute the verifier. With plain they read it from the request, so a stolen authorization code can still be redeemed.",
    explanation:
      "The scanner read every link on the page and the scripts written into it, and picked the ones that are complete authorization requests, then looked for code_challenge_method=plain next to a code_challenge. It is rated low because it is one weak setting in an otherwise PKCE-protected flow, and because a link that carries a fixed challenge may be a template the real client replaces.",
    fixSteps: [
      "Send code_challenge_method=S256 and a challenge that is the SHA-256 hash of the verifier, base64url encoded.",
      "Generate a fresh verifier for every sign-in, and keep it in the user's session, not in the link.",
      "Make the authorization server refuse plain for clients that can hash.",
    ],
    codeExamples: [
      {
        label: "S256 challenge in the browser",
        language: "javascript",
        code: "const data = new TextEncoder().encode(verifier);\nconst hash = await crypto.subtle.digest('SHA-256', data);\nconst challenge = btoa(String.fromCharCode(...new Uint8Array(hash)))\n  .replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');",
      },
    ],
    references: [
      "https://datatracker.ietf.org/doc/html/rfc7636#section-4.2",
      "https://datatracker.ietf.org/doc/html/rfc7636#section-7.2",
      OAUTH_BCP,
    ],
    cwe: "CWE-294",
    owasp: "A07:2021",
    seoDescription:
      "Finds a page that links to an OAuth sign-in with PKCE method plain, which gives no protection against code interception.",
    run(ctx): CheckHit | null {
      const hits = signIns(ctx).filter(
        (l) =>
          l.url.searchParams.get("code_challenge_method") === "plain" &&
          l.url.searchParams.has("code_challenge"),
      );
      if (hits.length === 0) return null;
      return {
        evidence: `${starts(hits)} with code_challenge_method=plain at ${where(hits[0]!)}.`,
        excerpts: hits
          .slice(0, 3)
          .map((l) => excerpt("link", linkShown(l.url))),
      };
    },
  },
  {
    id: "auth-oauth-link-client-secret",
    shortTitle: "OAuth sign-in link carries a client secret",
    title: "Page links to an OAuth sign-in that carries a client secret",
    category: "api",
    severity: "high",
    method: "dom-structure",
    needs: ["html"],
    evidenceClass: "observed",
    evidenceNote:
      "Read from a link in the page's markup. The value was not tried and is not shown.",
    description:
      "A link on the page starts an OAuth sign-in and includes a client_secret parameter with a real-looking value.",
    riskImpact:
      "A client secret is what proves to the server that a request comes from the application. Everyone who loads this page has it, so anyone can impersonate the application to the authorization server and redeem codes meant for it.",
    explanation:
      "The scanner read every link on the page and picked the ones that are complete authorization requests, then looked for a client_secret parameter. Values that are obviously placeholders (YOUR_CLIENT_SECRET, a template field, a run of x) and values under 8 characters are skipped. The value is never copied into the finding: the evidence shows the link with the secret replaced. The check reads structured links only, so a provider's own key shape in the page text can still be reported by the secret-format checks as well.",
    fixSteps: [
      "Revoke the secret at the provider and create a new one. Assume the old one was copied.",
      "Move the flow to the server: the browser starts the sign-in with a public client_id, and only the server holds the secret when it exchanges the code.",
      "If the client is a browser or mobile app, register it as a public client that uses PKCE and has no secret at all.",
    ],
    codeExamples: [
      {
        label: "Exchange the code on the server",
        language: "javascript",
        code: "// server only: the secret never reaches a page\nconst res = await fetch(TOKEN_URL, {\n  method: 'POST',\n  body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri, client_id, client_secret: process.env.CLIENT_SECRET }),\n});",
      },
    ],
    references: [
      "https://datatracker.ietf.org/doc/html/rfc6749#section-2.3.1",
      "https://datatracker.ietf.org/doc/html/rfc6749#section-10.1",
      "https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html",
    ],
    cwe: "CWE-798",
    owasp: "A07:2021",
    seoDescription:
      "Finds a page whose OAuth sign-in link carries a client_secret, which lets anyone impersonate the application.",
    run(ctx): CheckHit | null {
      const hits = signInLinks(ctx).filter((l) => {
        const secret = l.url.searchParams.get("client_secret");
        return (
          secret !== null && secret.length >= 8 && !PLACEHOLDER.test(secret)
        );
      });
      if (hits.length === 0) {
        const form = ctx.forms.find((f) =>
          f.inputs.some(
            (i) =>
              // A field someone types into is the settings of a sign-in.
              i.type === "hidden" &&
              /^client_?secret$/i.test(i.name ?? "") &&
              (i.value?.length ?? 0) >= 8 &&
              !PLACEHOLDER.test(i.value!),
          ),
        );
        return (
          (form && {
            evidence: `A form on the page sends a client_secret to ${form.resolvedAction ?? ctx.url}. The value is in the page and is not shown here.`,
          }) ??
          null
        );
      }
      return {
        evidence: `${pluralize(hits.length, "sign-in link")} on the page ${verb(hits.length, "carry", "carries")} a client_secret parameter, for example to ${where(hits[0]!)}. The value is not shown.`,
        excerpts: hits
          .slice(0, 3)
          .map((l) => excerpt("link", linkShown(l.url))),
      };
    },
  },
  {
    id: "auth-two-factor-key-to-other-site",
    shortTitle: "Two-factor key sent to another website",
    title: "The two-factor key is sent to another website",
    category: "api",
    severity: "high",
    method: "dom-structure",
    evidenceClass: "observed",
    evidenceNote:
      "Read from the address of a picture on the page, or from code that builds one. The key is not shown.",
    description:
      "The QR code for an authenticator app is drawn by another website, so the secret key inside it is sent there.",
    riskImpact:
      "The key in that QR code makes every future one-time code. The other website, and anyone who reads its logs, can make the same codes, so the second factor no longer protects the account.",
    explanation:
      "The check looks for a picture or frame from another site whose address holds an otpauth: link with its secret, and for code that joins such a link to the address of a QR code service. A QR code drawn by the page itself or by its own server is not reported, nor is the example key from the documentation.",
    fixSteps: [
      "Draw the QR code yourself: in the browser from the otpauth link, or on your server as a data: picture.",
      "Keep the key out of the address of any request: addresses end up in logs and in the browser's history.",
      "Ask people who set up two-factor through the other website to set it up again, which gives them a new key.",
    ],
    codeExamples: [
      {
        label: "Node.js: draw it on your server",
        language: "javascript",
        code: "import QRCode from 'qrcode';\n\nconst picture = await QRCode.toDataURL(otpauthUrl); // stays on your server",
      },
    ],
    references: [
      "https://github.com/google/google-authenticator/wiki/Key-Uri-Format",
      "https://cwe.mitre.org/data/definitions/201.html",
    ],
    cwe: "CWE-201",
    owasp: "A04:2021",
    seoDescription:
      "Finds a two-factor QR code drawn by an outside service, which hands that service the secret key behind every one-time code.",
    tier: "exploitable",
    run(ctx): CheckHit | null {
      const host = twoFactorKeyGoesTo(ctx);
      return (
        host && {
          evidence: `The QR code for an authenticator app is drawn by ${host}, so the key in it is sent there. The key is not shown here.`,
        }
      );
    },
  },
];

/** Every pattern this pack runs over text from the scanned site, for the linear-time test. */
export const AUTH_SURFACE_PATTERNS: readonly RegExp[] = [
  B64URL,
  AUTHORIZE_PATH,
  PLACEHOLDER,
  SECRET_PARAM,
  ADDRESS_IN_SCRIPT,
  SIGN_IN_SETTINGS,
  SETTING,
  KEY_IN_ADDRESS,
  JOINS_KEY,
];

export const pack: CheckPack = {
  pageChecks,
  tlsChecks: [],
  dnsChecks: [],
  pathProbes,
  referenced: [],
};
