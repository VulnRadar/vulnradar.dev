import { excerpt } from "../check-types";
import { isPlaceholderPassword, isPlausibleCredentialValue } from "../_helpers";
import { PASSWORD_HASH } from "../checks/code";
import { pageData } from "../page-data";
import type { PageContext } from "../page-context";
import type { CheckPack, PackPageCheck, PathProbeCheck } from "./types";
import { pluralize } from "@/lib/ui/plural";
import { isRecord } from "./_probe-helpers";
import {
  MAX_OPENAPI_CHARS,
  linkEntries,
  readOpenApi,
  type OpenApiOperationEntry,
  type ParsedOpenApi,
} from "../openapi-doc";

/**
 * Check pack: what an API's own answers and description give away about how it
 * is secured.
 *
 * Page checks read the response the scan already fetched: an OpenAPI or
 * Swagger document, or an API answer with pagination links. The path check
 * asks one question a document cannot answer (does the API wrap its answer in
 * a callback name when asked to), with a name that cannot run anywhere.
 * Everything is passive: nothing here sends a credential, a body or a method
 * that writes. All of them are in the api category, which every target
 * profile runs (lib/scanner/scan-profile.ts ALWAYS_RUN_CATEGORIES), so none
 * is marked not applicable on a JSON answer.
 *
 * Dropped against what the scanner already has (the existing check wins):
 * a JSON body served as text/html or with no content type
 * (api-json-response-content-type-mismatch), an OpenAPI base URL on plain
 * http:// (api-openapi-server-url-plain-http), an OpenAPI document with write
 * operations and no security anywhere (api-openapi-no-security-declared), an
 * API that answers on plain HTTP and does not redirect (tls-http-no-https-
 * upgrade), HTTP Basic offered over http:// (basic-auth-over-http), and a
 * token in the scanned URL itself (api-bearer-header-leak). A 401 that says
 * which part of a credential was wrong is not built: the scanner sends no
 * credential, and a 401 never reaches the page checks
 * (response-classifier.ts treats it as a refusal), so there is nothing to read.
 *
 * Where a check is a deeper version of an existing one it says how it differs
 * in its explanation: api-openapi-credential-sent-in-url reads Swagger 2.0 and
 * the operations that actually use a scheme where api-openapi-security-scheme-
 * weak matches a regular expression over the document.
 */

const MAX_WALK_NODES = 5000;
const MAX_WALK_DEPTH = 6;

function parseJson(body: string): unknown {
  if (body.length > MAX_OPENAPI_CHARS) return null;
  const text = body.trimStart();
  if (text[0] !== "{" && text[0] !== "[") return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const WRITE_METHODS = ["post", "put", "patch", "delete"];

/** The scheme names a `security` list asks for, whether it is global or on an operation. */
function required(security: unknown): string[] {
  if (!Array.isArray(security)) return [];
  return security.flatMap((alt) => (isRecord(alt) ? Object.keys(alt) : []));
}

/** An operation's own `security` wins over the document's, an empty list included. */
function securityOf(api: ParsedOpenApi, op: OpenApiOperationEntry): unknown {
  return op.op.security !== undefined ? op.op.security : api.doc.security;
}

/** Whether the list has an alternative that asks for nothing (`{}`), which says anonymous is fine. */
function allowsAnonymous(security: unknown): boolean {
  return (
    Array.isArray(security) &&
    security.some((alt) => isRecord(alt) && Object.keys(alt).length === 0)
  );
}

// Names that are credentials whatever the API calls its other parameters. A
// bare token or key is left out on purpose: it is also a one-time link and a
// cursor.
const CREDENTIAL_PARAM =
  /^(?:api[-_]?key|apikey|access[-_]?token|auth[-_]?token|client[-_]?secret|secret|password|passwd|pwd|bearer)$/i;

interface ParamRef {
  in: string;
  name: string;
}

/** An operation's parameters, with a #/components/parameters or #/parameters $ref read. */
function parametersOf(
  api: ParsedOpenApi,
  op: OpenApiOperationEntry,
): ParamRef[] {
  const components = isRecord(api.doc.components) ? api.doc.components : {};
  const shared = isRecord(components.parameters)
    ? components.parameters
    : isRecord(api.doc.parameters)
      ? api.doc.parameters
      : {};
  const out: ParamRef[] = [];
  for (const list of [op.item.parameters, op.op.parameters]) {
    if (!Array.isArray(list)) continue;
    for (const entry of list.slice(0, 200)) {
      let p: unknown = entry;
      if (isRecord(p) && typeof p.$ref === "string")
        p = shared[p.$ref.slice(p.$ref.lastIndexOf("/") + 1)];
      if (isRecord(p) && typeof p.in === "string" && typeof p.name === "string")
        out.push({ in: p.in, name: p.name });
    }
  }
  return out;
}

const OPENAPI_NOTE = "Read from the API description the site itself serves.";

function listed(items: readonly string[], limit = 3): string {
  const shown = items.slice(0, limit).join("; ");
  return items.length > limit ? `${shown}; and more` : shown;
}

// A write that is meant to be open: signing in, signing up, a webhook another
// service calls, an analytics beacon. Read from the path, the operationId and
// the tags, since none of them says "public" in a field the spec defines.
const OPEN_ENTRY_POINT =
  /(?:log-?in|sign-?in|sign-?up|sign-?on|register|oauth|authori[sz]e|authenticat|password|forgot|reset|verify|confirm|activate|magic|subscri|contact|feedback|webhook|csp-report|report-uri|beacon|telemetry|\b(?:tokens?|auth|otp|ping|health|callbacks?|sessions?|track|events?)\b)/i;

// The field names are compared without case, hyphens and underscores.
const ACCOUNT_TOKEN_FIELD =
  /^(?:(?:password)?reset(?:password)?(?:token|code|key)|(?:forgot|recover)password(?:token|code)|passwordrecoverytoken|(?:email)?(?:verification|activation)token|magic(?:link)?token|(?:totp|otp|mfa|2fa|twofactor)secret)$/;
const LOGIN_CODE_FIELD =
  /^(?:otp|otpcode|onetime(?:code|password|passcode)|(?:login|sms|mfa|2fa|twofactor|verification|passwordreset|reset)code)$/;

type FieldTest = (
  name: string,
  text: string,
  record: Record<string, unknown>,
) => boolean;

/**
 * The path of the first field that holds such a value, or null. A value that
 * is in `known`, such as the page's own address, tells nobody anything new.
 */
function accountSecretField(
  root: unknown,
  known = "",
  maxDepth = MAX_WALK_DEPTH,
  alsoCounts: FieldTest = () => false,
): string | null {
  const queue: { value: unknown; path: string; depth: number }[] = [
    { value: root, path: "", depth: 0 },
  ];
  for (let i = 0; i < queue.length && i < MAX_WALK_NODES; i++) {
    const { value, path, depth } = queue[i]!;
    if (typeof value !== "object" || value === null || depth > maxDepth)
      continue;
    for (const [key, child] of Object.entries(value)) {
      if (queue.length >= MAX_WALK_NODES) break;
      const at = path ? `${path}.${key}` : key;
      if (typeof child === "object") {
        queue.push({ value: child, path: at, depth: depth + 1 });
        continue;
      }
      if (typeof child !== "string" && typeof child !== "number") continue;
      const name = key.toLowerCase().replace(/[-_]/g, "");
      const text = String(child);
      if (known.includes(text)) continue;
      if (LOGIN_CODE_FIELD.test(name) && /^\d{4,8}$/.test(text)) return at;
      if (alsoCounts(name, text, value as Record<string, unknown>)) return at;
      if (
        ACCOUNT_TOKEN_FIELD.test(name) &&
        /^[\w.~+/=-]{12,2000}$/.test(text) &&
        /[A-Za-z]/.test(text) &&
        /\d/.test(text) &&
        !/your|example|sample|placeholder|x{4}/i.test(text)
      )
        return at;
    }
  }
  return null;
}

const accountSecretInAnswer: PackPageCheck = {
  id: "api-answer-holds-account-secret",
  title: "The API's answer holds a reset token or a login code",
  category: "api",
  severity: "high",
  method: "body-pattern",
  needs: ["body"],
  evidenceClass: "observed",
  evidenceNote: "The field and a value in the right form are in the answer.",
  description:
    "The JSON answer has a password reset token, a one-time login code or a two-factor secret in it, which only the account's owner may get.",
  riskImpact:
    "Whoever reads the answer can finish somebody else's password reset or pass their second step. With a reset endpoint that answers this way, knowing an email address is enough to take the account.",
  explanation:
    "These values prove that a person can read a certain mailbox, phone or authenticator app, so they must travel only that way. They end up in an API answer when a record is sent as it is stored, or when a code is returned to make testing easier and the line stays in. The check reads field names such as resetToken, otp or totp_secret and wants a value in the matching form: four to eight digits for a code, a long mixed string for a token. An empty field, a yes or no, and an API description with examples are not reported. The finding names the field and never repeats the value.",
  fixSteps: [
    "Send the token or the code only by email, text message or app, and answer the request with a plain confirmation.",
    "List the fields an API answer may have, instead of sending the stored record.",
    "End the tokens and codes that are still open, and set up the two-factor secrets again if those were in the answer.",
    "Look through the access log for requests to this address that you cannot explain.",
  ],
  codeExamples: [
    {
      label: "Send the token by email and keep it out of the answer",
      language: "typescript",
      code: `const token = await createResetToken(email);
await sendResetEmail(email, token);
// The same answer whether the address is known or not.
return Response.json({ ok: true });`,
    },
  ],
  references: [
    "https://owasp.org/API-Security/editions/2023/en/0xa3-broken-object-property-level-authorization/",
    "https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html",
  ],
  cwe: "CWE-201",
  owasp: "A01:2021",
  seoDescription:
    "An API answer that holds a password reset token, a one-time login code or a two-factor secret lets others take over the account.",
  tier: "exploitable",
  run({ body }) {
    const json = parseJson(body);
    if (json === null) return null;
    if (isRecord(json) && (json.openapi || json.swagger || json.$schema))
      return null;
    const field = accountSecretField(json);
    return field
      ? {
          evidence: `The field ${field.slice(0, 120)} holds a value only the account's owner may get. The value is not shown here.`,
        }
      : null;
  },
};

const PASSWORD_FIELD =
  /^(?:user|plain(?:text)?|clear(?:text)?|initial|temp(?:orary)?)?(?:password|passwd|pwd)(?:hash|digest)?$/;

/**
 * A password or its hash in the record of a person. Without somebody it
 * belongs to, "password" is as often a label, a rule or a field of a form.
 */
const isSomeonesPassword: FieldTest = (name, text, record) =>
  PASSWORD_FIELD.test(name) &&
  Object.entries(record).some(
    ([key, value]) =>
      (/^(?:_?id|uuid|user_?id)$/i.test(key) && /\d/.test(String(value))) ||
      (/^(?:e-?mail|user_?name|login)$/i.test(key) &&
        /@|\d|^[a-z][a-z._-]{2,}$/.test(String(value ?? ""))),
  ) &&
  (PASSWORD_HASH.test(text) ||
    (/^[^\s|]{6,200}$/.test(text) &&
      /\d/.test(text) &&
      /[a-z]/i.test(text) &&
      // A sign-in that is printed for everybody to try.
      !/^(?:demo|test|guest|required|min|max)|example|placeholder/i.test(
        text,
      ) &&
      !isPlaceholderPassword(text) &&
      isPlausibleCredentialValue(text)));

const accountSecretInPage: PackPageCheck = {
  id: "page-data-holds-account-secret",
  title: "The page's own data holds a password or a reset token",
  category: "secrets-extended",
  severity: "high",
  dedupeGroup: "account-secret-in-page",
  method: "script-analysis",
  needs: ["body"],
  evidenceClass: "observed",
  evidenceNote:
    "The field and a value in the right form are in the data the page carries.",
  description:
    "The data a framework wrote into this page has a password, a password reset token or a two-factor secret in it.",
  riskImpact:
    "Everything in a page's data reaches everybody who may open the page, whether it is shown or not. With these values somebody can sign in as that person, finish their password reset or pass their second step.",
  explanation:
    "Next.js, Nuxt, Remix, React Router, SvelteKit, Astro, Inertia and Livewire write the data a page starts from into the page itself. When a whole database record is handed over, every column goes along, also the ones the page never shows. The check reads that data the way the framework does and looks at field names such as password, resetToken or totp_secret with a value in the matching form. A password counts only beside an id, an email address or a user name, so labels, form fields and validation rules are not reported, and neither is a code example in a text. A value that is part of the page's own address is left out. The finding names the field and never repeats the value.",
  fixSteps: [
    "Hand over only the fields the page shows: pick them by name on the server instead of passing the whole record.",
    "Mark these columns as hidden in the model, so that they stay out everywhere.",
    "Change the passwords and end the tokens that were in the page, and set up the two-factor secrets again.",
  ],
  codeExamples: [
    {
      label: "Next.js: pass the fields, not the record",
      language: "tsx",
      code: `const user = await db.user.findUnique({
  where: { id },
  select: { id: true, name: true, avatar: true },
});
return <Profile user={user} />;`,
    },
    {
      label: "Laravel: keep the columns out of every answer",
      language: "php",
      code: `class User extends Authenticatable
{
    protected $hidden = [
        'password', 'remember_token',
        'two_factor_secret', 'two_factor_recovery_codes',
    ];
}`,
    },
  ],
  references: [
    "https://nextjs.org/docs/app/guides/data-security",
    "https://cwe.mitre.org/data/definitions/201.html",
  ],
  cwe: "CWE-201",
  owasp: "A01:2021",
  seoDescription:
    "Finds a password, a reset token or a two-factor secret in the data that Next.js, Nuxt, Inertia and others write into a page.",
  tier: "exploitable",
  run(ctx) {
    // The page that sets up an authenticator app has to hand its secret over.
    if (ctx.body.includes("otpauth:")) return null;
    for (const { from, value } of pageData(ctx)) {
      const field = accountSecretField(value, ctx.url, 20, isSomeonesPassword);
      if (field)
        return {
          evidence: `The data of this page (${from}) has a value in the field ${field.slice(-120)} that only the account's owner may get. The value is not shown here.`,
        };
    }
    return null;
  },
};

const credentialInUrl: PackPageCheck = {
  id: "api-openapi-credential-sent-in-url",
  dedupeGroup: "openapi-weak-security-scheme",
  title: "OpenAPI document has callers send a credential in the URL",
  category: "api",
  severity: "medium",
  method: "body-pattern",
  needs: ["body"],
  evidenceClass: "observed",
  evidenceNote: OPENAPI_NOTE,
  description:
    "The OpenAPI or Swagger document served here tells callers to send an API key, token or password as a query or path parameter, either through a security scheme in use or as a parameter of an operation.",
  riskImpact:
    "A URL is written to the access log of the server, every proxy and CDN on the way, the browser history and the Referer of the next page, so every caller that follows the document leaves its key in places the API owner does not control and cannot rotate out of.",
  explanation:
    "The document was parsed as JSON. It was read for an apiKey security scheme whose in field is query and that at least one operation really requires (global or its own), and for parameters named api_key, apikey, access_token, auth_token, client_secret, secret, password or bearer that sit in the query or in the path. A bare token or key parameter is not counted, because those are also one-time links and cursors. A scheme that is defined and never required does not count either. This reads Swagger 2.0's securityDefinitions as well and names the operations, where api-openapi-security-scheme-weak matches a pattern over the whole document. It describes what the contract asks callers to do, not what the server accepts today, so the rating is medium.",
  fixSteps: [
    "Accept the credential in the Authorization header (Bearer, or a named header such as X-API-Key) and describe it that way in the document.",
    "Keep the query form working for a transition only, log nothing from it, and stop documenting it.",
    "Rotate any key that has already travelled in a URL, since it is in logs you cannot reach.",
  ],
  codeExamples: [
    {
      label: "An API key in a header, not the query (OpenAPI 3)",
      language: "yaml",
      code: "components:\n  securitySchemes:\n    ApiKeyAuth:\n      type: apiKey\n      in: header\n      name: X-API-Key\nsecurity:\n  - ApiKeyAuth: []",
    },
  ],
  references: [
    "https://datatracker.ietf.org/doc/html/rfc6750#section-2.3",
    "https://cwe.mitre.org/data/definitions/598.html",
    "https://owasp.org/API-Security/editions/2023/en/0xa2-broken-authentication/",
  ],
  cwe: "CWE-598",
  owasp: "A04:2021",
  seoDescription:
    "Finds an OpenAPI or Swagger document that has callers send an API key, token or password in the query string or the path.",
  run(ctx) {
    const api = readOpenApi(ctx.body);
    if (!api) return null;
    const found: string[] = [];
    for (const [name, scheme] of Object.entries(api.schemes)) {
      if (
        !isRecord(scheme) ||
        scheme.type !== "apiKey" ||
        scheme.in !== "query"
      )
        continue;
      const using = api.operations.filter((o) =>
        required(securityOf(api, o)).includes(name),
      ).length;
      if (using > 0)
        found.push(
          `scheme ${name} sends the key as the query parameter ${String(scheme.name).slice(0, 60)} on ${pluralize(using, "operation")}`,
        );
    }
    const params = new Map<string, number>();
    for (const o of api.operations) {
      const seen = new Set<string>();
      for (const p of parametersOf(api, o)) {
        if (
          (p.in !== "query" && p.in !== "path") ||
          !CREDENTIAL_PARAM.test(p.name)
        )
          continue;
        const key = `${p.name} is a ${p.in} parameter`;
        if (seen.has(key)) continue;
        seen.add(key);
        params.set(key, (params.get(key) ?? 0) + 1);
      }
    }
    for (const [key, count] of params)
      found.push(`${key} of ${pluralize(count, "operation")}`);
    if (found.length === 0) return null;
    return {
      evidence: `${ctx.url} is an OpenAPI document that has callers send a credential in the URL: ${listed(found)}.`,
      excerpts: found.slice(0, 3).map((f) => excerpt("credential", f)),
    };
  },
};

const writesBypassSecurity: PackPageCheck = {
  id: "api-openapi-write-operations-bypass-security",
  title: "OpenAPI document secures the API but leaves write operations open",
  shortTitle: "OpenAPI leaves write operations unsecured",
  category: "api",
  severity: "low",
  method: "body-pattern",
  needs: ["body"],
  evidenceClass: "observed",
  evidenceNote: OPENAPI_NOTE,
  description:
    "The OpenAPI or Swagger document requires authentication for some operations, and lists POST, PUT, PATCH or DELETE operations that require none.",
  riskImpact:
    "A write that asks for no credential can be called by anyone who reads the document: create or change records, delete them, or use it to send mail or fill storage. An operation that was left out of a security rule by mistake looks exactly the same as one that is meant to be open.",
  explanation:
    "The document was parsed as JSON. Security counts as used when the document or any operation lists a requirement. Each write operation's effective requirement is its own security list, or the document's when it has none, and an empty list or an absent one means open. A requirement list that includes an empty alternative is read as open on purpose, and operations that read as a sign-in, a sign-up, a webhook, a password reset or an analytics beacon by their path, operationId or tags are not listed. This is the other half of api-openapi-no-security-declared, which fires only when the document declares no security at all. The scanner cannot call the operations, so it cannot tell a forgotten rule from a deliberate one, and the rating is low.",
  fixSteps: [
    "Set a document-level security requirement so an operation is protected unless it says otherwise.",
    "For each operation listed, either add the requirement or note why it is open, and check the server enforces what the document says.",
    "Where an operation is open on purpose, give it its own tag or description so the next reader can see that.",
  ],
  codeExamples: [
    {
      label:
        "Protect everything by default, open one operation on purpose (OpenAPI 3)",
      language: "yaml",
      code: "security:\n  - BearerAuth: []\npaths:\n  /newsletter:\n    post:\n      summary: Public sign-up form\n      security: []",
    },
  ],
  references: [
    "https://spec.openapis.org/oas/latest.html#operation-object",
    "https://cwe.mitre.org/data/definitions/306.html",
    "https://owasp.org/API-Security/editions/2023/en/0xa5-broken-function-level-authorization/",
  ],
  cwe: "CWE-306",
  owasp: "A01:2021",
  seoDescription:
    "Finds an OpenAPI document that secures part of its API and lists write operations with security set to nothing.",
  run(ctx) {
    const api = readOpenApi(ctx.body);
    if (!api) return null;
    const secured =
      required(api.doc.security).length > 0 ||
      api.operations.some((o) => required(o.op.security).length > 0);
    if (!secured) return null;
    const writes = api.operations.filter((o) =>
      WRITE_METHODS.includes(o.method),
    );
    const open = writes.filter((o) => {
      const security = securityOf(api, o);
      if (required(security).length > 0 || allowsAnonymous(security))
        return false;
      const tags = Array.isArray(o.op.tags)
        ? o.op.tags.filter((t): t is string => typeof t === "string")
        : [];
      const name = [o.path, String(o.op.operationId ?? ""), ...tags].join(" ");
      return !OPEN_ENTRY_POINT.test(name);
    });
    if (open.length === 0) return null;
    const shown = open.map((o) => `${o.method.toUpperCase()} ${o.path}`);
    return {
      evidence: `${ctx.url} is an OpenAPI document that requires authentication elsewhere, and ${open.length} of its ${pluralize(writes.length, "write operation")} require none: ${listed(shown)}.`,
      excerpts: shown.slice(0, 3).map((s) => excerpt("operation", s)),
    };
  },
};

const passwordFlow: PackPageCheck = {
  id: "api-openapi-oauth2-password-flow-declared",
  title: "OpenAPI document declares the OAuth2 password flow",
  category: "api",
  severity: "medium",
  method: "body-pattern",
  needs: ["body"],
  evidenceClass: "observed",
  evidenceNote: OPENAPI_NOTE,
  description:
    "The OpenAPI or Swagger document declares an OAuth2 security scheme with the resource owner password flow, where a client sends the user's own username and password to the token endpoint.",
  riskImpact:
    "Every client built from the document asks users for their real password, so a client that is careless or hostile gets it, two-factor and single sign-on are bypassed, and the user learns to type their password into anything that asks.",
  explanation:
    "The document was parsed as JSON and its security schemes read for an oauth2 scheme with a password entry under flows (OpenAPI 3) or flow set to password (Swagger 2.0). The current OAuth security guidance, RFC 9700, says this grant must not be used. The document only declares the flow, and the server may no longer accept it, so the rating matches the sibling check for the implicit flow and no higher.",
  fixSteps: [
    "Move first-party and third-party clients to the authorization code flow with PKCE.",
    "Turn the password grant off at the token endpoint once clients have moved, and remove it from the document.",
    "Where a machine has to sign in with no user present, use the client credentials flow.",
  ],
  codeExamples: [
    {
      label: "Authorization code with PKCE instead (OpenAPI 3)",
      language: "yaml",
      code: "components:\n  securitySchemes:\n    OAuth2:\n      type: oauth2\n      flows:\n        authorizationCode:\n          authorizationUrl: https://auth.example.com/authorize\n          tokenUrl: https://auth.example.com/token\n          scopes: {}",
    },
  ],
  references: [
    "https://datatracker.ietf.org/doc/html/rfc9700#section-2.4",
    "https://oauth.net/2/grant-types/password/",
    "https://cwe.mitre.org/data/definitions/522.html",
  ],
  cwe: "CWE-522",
  owasp: "A07:2021",
  seoDescription:
    "Finds an OpenAPI or Swagger document that declares the OAuth2 password flow, which RFC 9700 says must not be used.",
  run(ctx) {
    const api = readOpenApi(ctx.body);
    if (!api) return null;
    const names = Object.entries(api.schemes)
      .filter(
        ([, s]) =>
          isRecord(s) &&
          s.type === "oauth2" &&
          ((isRecord(s.flows) && isRecord(s.flows.password)) ||
            s.flow === "password"),
      )
      .map(([name]) => name);
    if (names.length === 0) return null;
    return {
      evidence: `${ctx.url} is an OpenAPI document and ${pluralize(names.length, "OAuth2 scheme")} declare${names.length === 1 ? "s" : ""} the password flow: ${listed(names)}.`,
      excerpts: names.slice(0, 3).map((n) => excerpt("scheme", n)),
    };
  },
};

interface NavLink {
  /** Where the link came from, for the evidence: `the next field`, `the Link header (rel next)`. */
  from: string;
  url: URL;
}

// A field that carries a link to another page of the same answer. Not
// avatar_url or image: those are signed on purpose and are not pagination.
const NAV_KEY =
  /^(?:(?:next|prev|previous|first|last|self)(?:[-_]?(?:page|link|url|href)){0,3}|@odata\.nextLink)$/i;
const NAV_REL = /^(?:next|prev|previous|first|last|self)$/i;

function resolveUrl(raw: string, base: string): URL | null {
  if (raw.length > 2000) return null;
  try {
    const url = new URL(raw, base);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** The links a response gives for moving through its own results: the Link header and navigation fields. */
function navigationLinks(ctx: PageContext): NavLink[] {
  const out: NavLink[] = [];
  const add = (from: string, raw: unknown): void => {
    if (typeof raw !== "string") return;
    const url = resolveUrl(raw, ctx.url);
    if (url) out.push({ from, url });
  };
  for (const { target, rels } of linkEntries(ctx.headers)) {
    const rel = rels.find((r) => NAV_REL.test(r));
    if (rel) add(`the Link header (rel ${rel})`, target);
  }
  const doc = parseJson(ctx.body);
  let visited = 0;
  const walk = (node: unknown, depth: number): void => {
    if (depth > MAX_WALK_DEPTH || ++visited > MAX_WALK_NODES) return;
    if (Array.isArray(node)) {
      for (const child of node.slice(0, 200)) walk(child, depth + 1);
      return;
    }
    if (!isRecord(node)) return;
    for (const [key, value] of Object.entries(node).slice(0, 200)) {
      if (NAV_KEY.test(key)) {
        // HAL writes a link as { "href": "..." }.
        add(
          `the ${key.slice(0, 40)} field`,
          isRecord(value) ? value.href : value,
        );
      } else walk(value, depth + 1);
    }
  };
  walk(doc, 0);
  return out.slice(0, 100);
}

// A parameter that is a credential by name. An ambiguous name (token, key, sig,
// auth) counts only when the value is a JWT, which no cursor is.
const LINK_CREDENTIAL_PARAM =
  /^(?:access[-_]?token|id[-_]?token|refresh[-_]?token|api[-_]?key|apikey|auth[-_]?token|client[-_]?secret|secret|password|passwd|bearer|session[-_]?id|sessionid)$/i;
const AMBIGUOUS_PARAM = /^(?:token|key|auth|jwt|sig|signature)$/i;
const JWT_VALUE = /^eyJ[\w-]{5,}\.eyJ[\w-]{5,}\.[\w-]*$/;
const PLACEHOLDER_VALUE =
  /^(?:your[-_ ]|x{3,}|\*{3,}|changeme|example|placeholder|null|undefined|<|\{|%7b|%3c)/i;

interface LinkCredential {
  name: string;
  length: number;
}

function credentialIn(url: URL): LinkCredential | null {
  if (url.password)
    return { name: "a password in the address", length: url.password.length };
  let seen = 0;
  for (const [name, value] of url.searchParams) {
    if (++seen > 50) break;
    if (PLACEHOLDER_VALUE.test(value)) continue;
    if (LINK_CREDENTIAL_PARAM.test(name) && value.length >= 8)
      return { name, length: value.length };
    if (AMBIGUOUS_PARAM.test(name) && JWT_VALUE.test(value))
      return { name, length: value.length };
  }
  return null;
}

const linkCarriesCredential: PackPageCheck = {
  id: "api-response-link-carries-credential",
  title: "API answer hands out a link with a credential in it",
  category: "api",
  severity: "medium",
  method: "body-pattern",
  needs: ["body"],
  evidenceClass: "observed",
  evidenceNote:
    "Read from a link the API itself returned. The value is never shown.",
  description:
    "A next, previous, first, last or self link in the response body or the Link header has an access token, API key or password in its query string.",
  riskImpact:
    "The link is meant to be followed, logged, cached and passed along, so the credential is copied into every client log, proxy log and shared page that holds it, and into the Referer of whatever the client opens next.",
  explanation:
    "The scanner read the Link header and the navigation fields of a JSON answer (next, prev, previous, first, last, self, their page, link and url spellings, HAL's href and OData's nextLink) and looked at each link's query string. A link counts when a parameter named access_token, api_key, auth_token, client_secret, secret, password, bearer or session_id has a value of at least eight characters, when a parameter named token, key, sig or auth holds a JWT, or when the address has a password in it. A pagination cursor, a page number and a presigned file link in another field do not match. The value is never put in the finding, only its parameter name and length. It is a credential in a place that is copied freely, so the rating is medium.",
  fixSteps: [
    "Build pagination links from the request's own address without copying its credential parameters, and read the credential from the Authorization header.",
    "Revoke any credential that has already come back in a link, since it is in logs on both sides.",
    "Where a link has to authorise itself, issue a short-lived signed URL scoped to that one resource, not the caller's own key.",
  ],
  codeExamples: [
    {
      label: "Keep credentials out of the links you build (Express)",
      language: "javascript",
      code: "const { access_token, api_key, ...rest } = req.query;\nconst next = new URL(req.baseUrl + req.path, base);\nnext.search = new URLSearchParams({ ...rest, page: page + 1 }).toString();",
    },
  ],
  references: [
    "https://datatracker.ietf.org/doc/html/rfc8288",
    "https://datatracker.ietf.org/doc/html/rfc6750#section-5.3",
    "https://cwe.mitre.org/data/definitions/598.html",
  ],
  cwe: "CWE-598",
  owasp: "A04:2021",
  seoDescription:
    "Finds an API response whose next or Link header URL carries an access token, API key or password in its query string.",
  run(ctx) {
    const hits = navigationLinks(ctx).flatMap((link) => {
      const credential = credentialIn(link.url);
      return credential ? [{ link, credential }] : [];
    });
    if (hits.length === 0) return null;
    // The scanned address is usually where the caller's key came from: keep its query out.
    const lines = hits.map(
      ({ link, credential }) =>
        `${link.from} points at ${link.url.origin}${link.url.pathname} with ${credential.name} (${pluralize(credential.length, "character")})`,
    );
    return {
      evidence: `${ctx.url.split("?")[0]} returns ${pluralize(hits.length, "link")} with a credential in the URL: ${listed(lines, 2)}.`,
      excerpts: lines.slice(0, 3).map((l) => excerpt("link", l)),
    };
  },
};

const paginationDowngrade: PackPageCheck = {
  id: "api-pagination-links-downgrade-to-http",
  title: "API answer sends clients on to its own pages over plain HTTP",
  shortTitle: "API pagination links drop to plain HTTP",
  category: "api",
  severity: "medium",
  method: "body-pattern",
  needs: ["body", "https"],
  evidenceClass: "observed",
  evidenceNote: "Read from a link the API itself returned over HTTPS.",
  description:
    "The API answered over HTTPS, and a next, previous, first, last or self link in its body or Link header names the same host with http://.",
  riskImpact:
    "A client that follows the link sends its next request, with its Authorization header or key, in cleartext, so anyone on the network path reads the credential and the data, or rewrites the answer.",
  explanation:
    "The scanner read the Link header and the navigation fields of the answer and kept the links whose host is the host that was scanned and whose scheme is http. This is what an application behind a TLS-terminating proxy does when it builds absolute URLs from the scheme it sees rather than the one the client used. HTTP Strict Transport Security protects a browser from it, but API clients and SDKs usually do not keep an HSTS list. A link to another host, a relative link and a Link header that preloads a resource are not counted (ssl-link-header-http-subresource reads those).",
  fixSteps: [
    "Tell the framework to trust the proxy's forwarded scheme, so absolute URLs are built as https.",
    "Or build pagination links as relative paths, which cannot change scheme.",
    "Have clients refuse to follow a link that downgrades the scheme.",
  ],
  codeExamples: [
    {
      label: "Build URLs with the scheme the client used (Express)",
      language: "javascript",
      code: "app.set('trust proxy', 1); // req.protocol now reads X-Forwarded-Proto",
    },
    {
      label: "Django behind a proxy",
      language: "python",
      code: 'SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")',
    },
  ],
  references: [
    "https://datatracker.ietf.org/doc/html/rfc8288",
    "https://cwe.mitre.org/data/definitions/319.html",
    "https://owasp.org/API-Security/editions/2023/en/0xa8-security-misconfiguration/",
  ],
  cwe: "CWE-319",
  owasp: "A02:2021",
  seoDescription:
    "Finds an HTTPS API whose next or Link header URL points back at its own host over plain http, which clients then follow in cleartext.",
  run(ctx) {
    if (!ctx.isHttps) return null;
    const down = navigationLinks(ctx).filter(
      (l) =>
        l.url.protocol === "http:" &&
        l.url.hostname.toLowerCase() === ctx.hostname.toLowerCase(),
    );
    if (down.length === 0) return null;
    const lines = down.map(
      (l) => `${l.from} points at ${l.url.origin}${l.url.pathname}`,
    );
    return {
      evidence: `${ctx.url} was served over HTTPS and returns ${pluralize(down.length, "link")} to its own host over plain HTTP: ${listed(lines, 2)}.`,
      excerpts: lines.slice(0, 3).map((l) => excerpt("link", l)),
    };
  },
};

const pageChecks: readonly PackPageCheck[] = [
  accountSecretInAnswer,
  accountSecretInPage,
  credentialInUrl,
  writesBypassSecurity,
  passwordFlow,
  linkCarriesCredential,
  paginationDowngrade,
];

/** A name no page defines, so a reflected one cannot call anything that exists. */
const PROBE_CALLBACK = "vrjsonp";
const JSONP_START = new RegExp(
  `^(?:/\\*\\*/\\s*)?(?:typeof\\s+${PROBE_CALLBACK}\\s*={2,3}\\s*['"]function['"]\\s*&&\\s*)?${PROBE_CALLBACK}\\(`,
);
const JSONP_END = /\);?$/;

const pathProbes: readonly PathProbeCheck[] = [
  {
    id: "api-jsonp-callback-reflected-at-path",
    dedupeGroup: "api-jsonp-callback",
    title: "API wraps its answer in a callback name from the query string",
    shortTitle: "API serves JSONP from a callback parameter",
    category: "api",
    severity: "low",
    evidenceClass: "proof",
    evidenceNote: `The scanner asked with callback=${PROBE_CALLBACK} and the answer came back as a call to it.`,
    description: `A request with callback=${PROBE_CALLBACK} was answered with the JSON wrapped in a call to ${PROBE_CALLBACK}, so the endpoint serves JSONP.`,
    riskImpact:
      "Any other site can load the endpoint in a script tag and read what it returns for the visitor, which skips the same-origin policy and CORS. If the callback name is not restricted to an identifier, the same parameter is also a way to run script in this origin.",
    explanation:
      "The scanner requested the scanned address, the root, /api and /api/v1 with a callback parameter naming a function that exists nowhere, and required the answer to be exactly that call around a body, not a page that mentions it. The probe sends no credential, so what it received is what an anonymous visitor gets; whether a signed-in visitor's answer is private is the part to check. It goes further than api-jsonp-callback, which only recognises a callback parameter already in the scanned URL. JSONP on an endpoint that returns only public data is a smaller problem, so the rating is low.",
    fixSteps: [
      "Remove JSONP support and serve the data as JSON with CORS headers for the origins that need it.",
      "If a legacy client needs it, restrict the callback to an identifier pattern, send Content-Type: application/javascript and X-Content-Type-Options: nosniff, and never serve a signed-in visitor's data this way.",
      "Check that no endpoint answers JSONP while it also accepts the session cookie.",
    ],
    codeExamples: [
      {
        label: "Serve JSON and let CORS do the cross-origin part (Express)",
        language: "javascript",
        code: "app.set('jsonp callback name', undefined); // do not use res.jsonp\napp.use(cors({ origin: ['https://app.example.com'] }));",
      },
    ],
    references: [
      "https://cheatsheetseries.owasp.org/cheatsheets/AJAX_Security_Cheat_Sheet.html",
      "https://cwe.mitre.org/data/definitions/345.html",
      "https://owasp.org/API-Security/editions/2023/en/0xa8-security-misconfiguration/",
    ],
    cwe: "CWE-345",
    owasp: "A05:2021",
    seoDescription:
      "Finds an API endpoint that answers a callback query parameter with JSONP, which any site can load and read.",
    paths: [
      `?callback=${PROBE_CALLBACK}`,
      `/?callback=${PROBE_CALLBACK}`,
      `/api?callback=${PROBE_CALLBACK}`,
      `/api/v1?callback=${PROBE_CALLBACK}`,
    ],
    method: "GET",
    scanTier: "deep",
    verify(response) {
      if (response.status !== 200) return null;
      const body = response.body.trim();
      if (!JSONP_START.test(body.slice(0, 200))) return null;
      if (!JSONP_END.test(body.slice(-40))) return null;
      return {
        evidence: `${response.url} answers callback=${PROBE_CALLBACK} with a call to ${PROBE_CALLBACK}, so it serves JSONP.`,
        excerpts: [excerpt("answer start", body.slice(0, 80))],
      };
    },
  },
];

/** Every pattern this pack runs over a body, for the linear-time test. */
export const API_SECURITY_PATTERNS: readonly RegExp[] = [
  OPEN_ENTRY_POINT,
  CREDENTIAL_PARAM,
  NAV_KEY,
  NAV_REL,
  LINK_CREDENTIAL_PARAM,
  AMBIGUOUS_PARAM,
  JWT_VALUE,
  PLACEHOLDER_VALUE,
  JSONP_START,
  JSONP_END,
];

export const pack: CheckPack = {
  pageChecks,
  tlsChecks: [],
  dnsChecks: [],
  pathProbes,
  referenced: [],
};
