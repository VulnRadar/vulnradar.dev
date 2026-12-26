/**
 * The API quality report's items: whether an API is well built, beside the
 * security findings and never mixed into them.
 *
 * Each item is declared with the metadata a pack check carries (id, title,
 * explanation, fix steps, primary references, evidence class and note) and
 * takes its confidence from its evidence class, so it reads like a check. It
 * lands in result_meta.apiQuality, not in findings, and returns pass, warn,
 * fail, not_checked (with why) or not_applicable, plus evidence lines.
 *
 * Every item reads what the scan already has: the scanned answer, the answer
 * to a random path (the soft-404 baseline), the OpenAPI document and its
 * operations, the active answers when the scan asked for them, and the check
 * ids of the scan's findings. An item that a finding already decides reads the
 * finding by id instead of detecting the same thing a second time.
 */

import { CLASS_BASE } from "../evidence-class";
import { confidenceLabel, type ConfidenceLabel } from "../confidence";
import { ASYNC_CHECKS } from "../async-check-catalog";
import { pack as errorDisclosure } from "../packs/error-disclosure";
import type { PackCheckMeta } from "../packs/types";
import type { TargetType } from "../types";
import {
  API_METHODS_ORIGIN,
  type MethodsProbeResult,
} from "../active-probes/api-methods";
import type { DepthProbeResult } from "../active-probes/graphql-depth";
import { linkWithRel } from "../openapi-doc";
import type { ApiQualityItemId, ApiQualityStatus } from "./grade";
import type { OpenApiDocument, OperationMatch } from "./openapi-match";

export interface ApiAnswer {
  url: string;
  status: number;
  headers: Headers;
  body: string;
}

/** An active item's answer: not asked for, or asked with what came back. */
export type ActiveAnswer<T> =
  { selected: false } | { selected: true; result: T | null };

export interface ApiQualityEvidence {
  /** The URL the scan was asked for. */
  url: string;
  targetType: TargetType;
  /** The scanned answer, or null when there was none to read. */
  main: ApiAnswer | null;
  /** The answer to a random path beside the scanned one, or null. */
  notFound: ApiAnswer | null;
  openapi: {
    document: OpenApiDocument | null;
    /** Where the document was looked for, in order. */
    asked: string[];
    matches: OperationMatch[];
    /** The operations' answers, for the items that read any JSON answer. */
    answers: ApiAnswer[];
    /** Why the runner stopped before asking everything it planned. */
    stoppedBy?: string;
  };
  methods: ActiveAnswer<MethodsProbeResult>;
  graphqlDepth: ActiveAnswer<DepthProbeResult>;
  /** Whether the scan ran the existing graphql introspection probe. */
  introspectionProbed: boolean;
}

export interface ApiQualityContext extends ApiQualityEvidence {
  /** Check ids of every finding the scan made, not-applicable ones included. */
  findingIds: ReadonlySet<string>;
}

export interface ItemVerdict {
  status: ApiQualityStatus;
  evidence: string[];
  /** Why the item was not checked or does not apply. */
  why?: string;
}

export interface ApiQualityItem extends Pick<
  PackCheckMeta,
  | "title"
  | "explanation"
  | "fixSteps"
  | "references"
  | "evidenceClass"
  | "evidenceNote"
> {
  id: ApiQualityItemId;
  evaluate(ctx: ApiQualityContext): ItemVerdict;
}

export interface ApiQualityItemResult extends ItemVerdict {
  id: ApiQualityItemId;
  title: string;
  explanation: string;
  fixSteps: string[];
  confidence: number;
  label: ConfidenceLabel;
}

export const NEEDS_ACTIVE_PROBES =
  "Needs active probes on a verified domain whose server serves the token file";

const MAX_EVIDENCE_LINE = 200;

const clip = (text: string) =>
  text.length > MAX_EVIDENCE_LINE
    ? `${text.slice(0, MAX_EVIDENCE_LINE - 3).trimEnd()}...`
    : text;

const pass = (...evidence: string[]): ItemVerdict => ({
  status: "pass",
  evidence: evidence.map(clip),
});
const warn = (...evidence: string[]): ItemVerdict => ({
  status: "warn",
  evidence: evidence.map(clip),
});
const fail = (...evidence: string[]): ItemVerdict => ({
  status: "fail",
  evidence: evidence.map(clip),
});
const notChecked = (why: string): ItemVerdict => ({
  status: "not_checked",
  evidence: [],
  why,
});
const notApplicable = (why: string): ItemVerdict => ({
  status: "not_applicable",
  evidence: [],
  why,
});

export function mediaTypeOf(headers: Headers): string {
  return (headers.get("content-type") ?? "")
    .split(";")[0]!
    .trim()
    .toLowerCase();
}

export const isJsonType = (type: string) =>
  type === "application/json" || /^application\/[\w.+-]+\+json$/.test(type);

/** The body as JSON, or undefined when it is not JSON. */
export function jsonOf(answer: ApiAnswer | null): unknown {
  if (!answer) return undefined;
  const text = answer.body.trimStart();
  if (text[0] !== "{" && text[0] !== "[") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const ERROR_KEYS = ["error", "errors", "message", "detail", "title", "code"];

/** A JSON body that reads as an error report rather than as data. */
export function isErrorBody(body: unknown): boolean {
  if (!isObject(body)) return false;
  if (body.error !== undefined && body.error !== null && body.error !== false)
    return true;
  if (Array.isArray(body.errors) && body.errors.length > 0) return true;
  if (body.success === false || body.ok === false) return true;
  const status = Number(body.status ?? body.statusCode);
  return Number.isInteger(status) && status >= 400 && status < 600;
}

const LIST_KEYS = [
  "data",
  "items",
  "results",
  "records",
  "entries",
  "nodes",
  "edges",
  "values",
  "content",
  "list",
];

const isRecordList = (v: unknown) =>
  Array.isArray(v) && v.length > 0 && v.every(isObject);

/** A JSON list of records: an array of objects, or one under a list key. */
export function isListBody(body: unknown): boolean {
  if (isRecordList(body)) return true;
  if (!isObject(body)) return false;
  return LIST_KEYS.some((k) => isRecordList(body[k]));
}

const PAGINATION_FIELDS =
  /^(?:next|next_?page|next_?cursor|next_?url|cursor|page|page_?info|page_?token|next_?page_?token|has_?more|has_?next(?:_?page)?|@odata\.nextlink|pagination)$/i;

function paginationHint(answer: ApiAnswer, body: unknown): string | null {
  if (linkWithRel(answer.headers, "next", answer.url))
    return "a Link header with rel=next";
  if (!isObject(body)) return null;
  if (isObject(body.links) && body.links.next) return 'the "links.next" field';
  const field = Object.keys(body)
    .slice(0, 100)
    .find((k) => PAGINATION_FIELDS.test(k));
  return field ? `the "${field}" field` : null;
}

// The whole stack-trace-in-response dedupe group, not only its Node member:
// a Python, PHP, Java or .NET trace is reported by page-stack-trace-disclosed.
const VERBOSE_ERROR_IDS: ReadonlySet<string> = new Set([
  "api-verbose-error-internal-path",
  "exposed-stack-trace",
  "page-stack-trace-disclosed",
  "page-debug-mode-enabled",
  "vibe-expose-stacktrace",
  "api-graphql-error-stack-trace",
  "api-problem-json-trace-exposed",
  ...errorDisclosure.pageChecks.map((c) => c.id),
]);

const CORS_CREDENTIAL_IDS: ReadonlySet<string> = new Set([
  "cors-credentials-wildcard",
  ASYNC_CHECKS.arbitraryCorsOriginReflectionWithCredentials.checkId,
]);

const CORS_REFLECTION_IDS: ReadonlySet<string> = new Set([
  "cors-origin-reflection",
  ASYNC_CHECKS.arbitraryCorsOriginReflection.checkId,
]);

const INTROSPECTION_IDS: ReadonlySet<string> = new Set([
  "graphql-introspection",
  "api-graphql-introspection-enabled",
  ASYNC_CHECKS.graphqlIntrospectionEnabled.checkId,
]);

const firedOf = (ctx: ApiQualityContext, ids: ReadonlySet<string>) =>
  [...ids].filter((id) => ctx.findingIds.has(id));

/** Every answer the scan holds, the scanned one first. */
const answersOf = (ctx: ApiQualityContext): ApiAnswer[] =>
  [ctx.main, ctx.notFound, ...ctx.openapi.answers].filter(
    (a): a is ApiAnswer => a !== null,
  );

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/** Whether a document path, templates included, names `pathname`. */
function pathMatches(template: string, pathname: string): boolean {
  if (template === pathname) return true;
  if (!template.includes("{")) return false;
  const parts = template.split("/");
  const actual = pathname.split("/");
  return (
    parts.length === actual.length &&
    parts.every(
      (p, i) => p === actual[i] || (/^\{[^}]+\}$/.test(p) && actual[i] !== ""),
    )
  );
}

const authentication: ApiQualityItem = {
  id: "api-quality-authentication",
  title: "Authentication",
  evidenceClass: "observed",
  evidenceNote:
    "Read from the scanned answer, which the scanner asked for without any credential.",
  explanation:
    "The scanner requests the API's address with no credential. A 401 or 403 that names its scheme in WWW-Authenticate shows the API checks who is calling. A list of records handed to an anonymous caller is a fail, unless the API's own OpenAPI document describes it as public, which is a warning to confirm the data is meant to be public.",
  fixSteps: [
    "Require a credential on every operation that returns data that is not public.",
    "Answer a missing or wrong credential with 401 and a WWW-Authenticate header naming the scheme, such as Bearer.",
    "Declare the scheme in the OpenAPI document's securitySchemes so clients know how to authenticate.",
  ],
  references: [
    "https://www.rfc-editor.org/rfc/rfc9110#name-www-authenticate",
    "https://www.rfc-editor.org/rfc/rfc6750",
    "https://owasp.org/API-Security/editions/2023/en/0xa2-broken-authentication/",
  ],
  evaluate(ctx) {
    const main = ctx.main;
    if (!main) return notChecked("The scanned URL did not answer.");
    const doc = ctx.openapi.document;
    const declared = doc?.schemes.length
      ? `The OpenAPI document declares ${doc.schemes.join(", ")}.`
      : null;
    if (main.status === 401 || main.status === 403) {
      const scheme = main.headers.get("www-authenticate");
      if (scheme)
        return pass(
          `${main.status} without credentials, WWW-Authenticate: ${scheme}`,
          ...(declared ? [declared] : []),
        );
      if (main.status === 401)
        return warn(
          "401 without credentials, but no WWW-Authenticate header to say which scheme to use.",
          ...(declared ? [declared] : []),
        );
      return pass("403 without credentials.", ...(declared ? [declared] : []));
    }
    if (main.status >= 200 && main.status < 300 && isListBody(jsonOf(main))) {
      const path = pathOf(main.url);
      const markedPublic = doc?.publicGetPaths.some((p) =>
        pathMatches(p, path),
      );
      if (doc && (!doc.declaresSecurity || markedPublic))
        return warn(
          `${main.status} with a list of records and no credential sent.`,
          doc.declaresSecurity
            ? `The OpenAPI document marks GET ${path} as needing no credential.`
            : "The OpenAPI document declares no security at all, so the API describes itself as public.",
        );
      return fail(
        `${main.status} with a list of records and no credential sent.`,
        ...(declared ? [declared] : []),
      );
    }
    if (declared) return pass(declared);
    return notChecked(
      `The scanned URL answered ${main.status} without a list of records, so it shows nothing about whether data needs a credential.`,
    );
  },
};

const rateLimits: ApiQualityItem = {
  id: "api-quality-rate-limits",
  title: "Rate limit headers",
  evidenceClass: "observed",
  evidenceNote: "Read from the headers of every answer the scan holds.",
  explanation:
    "Rate limit headers tell a client how much it may send before it is slowed down, so a well-behaved client can pace itself instead of finding out from errors. The IETF RateLimit and RateLimit-Policy fields are the standard form, X-RateLimit-* the older one, and a 429 should carry Retry-After. Their absence is a warning, not a fail: some gateways only send them with a 429, which a scan does not try to provoke.",
  fixSteps: [
    "Send RateLimit and RateLimit-Policy on every answer, or at least on authenticated ones.",
    "Answer a client over its limit with 429 and a Retry-After header.",
  ],
  references: [
    "https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/",
    "https://www.rfc-editor.org/rfc/rfc6585#section-4",
    "https://www.rfc-editor.org/rfc/rfc9110#name-retry-after",
    "https://owasp.org/API-Security/editions/2023/en/0xa4-unrestricted-resource-consumption/",
  ],
  evaluate(ctx) {
    const answers = answersOf(ctx);
    if (answers.length === 0)
      return notChecked("The scanned URL did not answer.");
    for (const a of answers) {
      const standard = ["ratelimit-policy", "ratelimit"].find((h) =>
        a.headers.has(h),
      );
      if (standard)
        return pass(
          `${standard === "ratelimit" ? "RateLimit" : "RateLimit-Policy"}: ${a.headers.get(standard)}`,
        );
    }
    for (const a of answers) {
      const legacy = [
        "x-ratelimit-limit",
        "x-ratelimit-remaining",
        "x-rate-limit-limit",
        "x-rate-limit-remaining",
      ].find((h) => a.headers.has(h));
      if (legacy)
        return pass(
          `${legacy}: ${a.headers.get(legacy)}`,
          "The IETF RateLimit fields are the standard form of the same thing.",
        );
    }
    const limited = answers.find((a) => a.status === 429);
    if (limited) {
      const retry = limited.headers.get("retry-after");
      return retry
        ? pass(`429 with Retry-After: ${retry}`)
        : warn("429 without a Retry-After header.");
    }
    return warn(
      "No RateLimit, X-RateLimit or Retry-After header on any answer.",
      "Some gateways only send them with a 429, which this scan does not try to provoke.",
    );
  },
};

const cors: ApiQualityItem = {
  id: "api-quality-cors",
  title: "CORS policy",
  evidenceClass: "observed",
  evidenceNote:
    "Read from Access-Control-Allow-Origin on the answers the scanner received, and from the CORS findings by id.",
  explanation:
    "CORS decides which other sites a browser lets read the API's answers. A wildcard origin without credentials suits a public API. An origin copied from the request together with Access-Control-Allow-Credentials: true lets any site read what a signed-in user would get, which is a fail. A wildcard with that header is a fail too: browsers refuse the pair, so it never does what was meant.",
  fixSteps: [
    "List the exact origins that may call the API with credentials, and check the request's Origin against that list.",
    "Use Access-Control-Allow-Origin: * only on answers that need no credential.",
    "Never send Access-Control-Allow-Credentials: true with a wildcard or a copied origin.",
  ],
  references: [
    "https://fetch.spec.whatwg.org/#http-cors-protocol",
    "https://fetch.spec.whatwg.org/#cors-protocol-and-credentials",
  ],
  evaluate(ctx) {
    const withCredentials = firedOf(ctx, CORS_CREDENTIAL_IDS);
    if (withCredentials.length > 0)
      return fail(
        `Any origin may read answers with credentials (${withCredentials.join(", ")}).`,
      );
    const seen: { where: string; origin: string; credentials: string }[] = [];
    if (ctx.main?.headers.has("access-control-allow-origin"))
      seen.push({
        where: "The scanned answer",
        origin: ctx.main.headers.get("access-control-allow-origin")!,
        credentials:
          ctx.main.headers.get("access-control-allow-credentials") ?? "",
      });
    const methods = ctx.methods.selected ? ctx.methods.result : null;
    if (methods?.allowOrigin)
      seen.push({
        where: "OPTIONS with a made-up Origin",
        origin: methods.allowOrigin,
        credentials: methods.allowCredentials ?? "",
      });
    for (const s of seen) {
      if (s.origin.trim() === "*" && s.credentials.toLowerCase() === "true")
        return fail(
          `${s.where}: Access-Control-Allow-Origin: * with Access-Control-Allow-Credentials: true.`,
        );
    }
    // The made-up Origin can only come back if the API copies it.
    if (methods?.allowOrigin?.trim() === API_METHODS_ORIGIN) {
      const line = `OPTIONS with a made-up Origin: Access-Control-Allow-Origin: ${API_METHODS_ORIGIN}`;
      return (methods.allowCredentials ?? "").toLowerCase() === "true"
        ? fail(`${line}, Access-Control-Allow-Credentials: true.`)
        : warn(`${line}, so the API copies the request's Origin.`);
    }
    const reflected = firedOf(ctx, CORS_REFLECTION_IDS);
    if (reflected.length > 0)
      return warn(
        `The API copies the request's Origin into Access-Control-Allow-Origin (${reflected.join(", ")}).`,
      );
    if (seen.length === 0) {
      if (!ctx.main) return notChecked("The scanned URL did not answer.");
      return pass(
        "No Access-Control-Allow-Origin header, so browsers do not let other sites read the answers.",
      );
    }
    return pass(
      ...seen.map(
        (s) =>
          `${s.where}: Access-Control-Allow-Origin: ${s.origin}${s.credentials ? `, Access-Control-Allow-Credentials: ${s.credentials}` : ""}`,
      ),
    );
  },
};

const openapi: ApiQualityItem = {
  id: "api-quality-openapi",
  title: "OpenAPI document",
  evidenceClass: "observed",
  evidenceNote:
    "The scanner fetched the document and the operations it lists that need no input and no credential.",
  explanation:
    "An OpenAPI document lets clients generate code and lets people read the API without guessing. The scanner looks for one where the API points to it or at four usual paths, then asks for up to five of its GET operations that need no parameter and no credential and compares the status and content type with what the document declares. A document that differs from what the API serves misleads every client generated from it.",
  fixSteps: [
    "Publish the OpenAPI document and point to it with a Link header (rel=service-desc).",
    "Generate the document from the code, or test the code against it, so the two cannot drift apart.",
  ],
  references: [
    "https://spec.openapis.org/oas/latest.html",
    "https://www.rfc-editor.org/rfc/rfc8631",
  ],
  evaluate(ctx) {
    if (ctx.targetType === "graphql")
      return notApplicable(
        "A GraphQL API describes itself through its schema, not an OpenAPI document.",
      );
    if (ctx.targetType === "grpc-web")
      return notApplicable(
        "A gRPC-web API is described by its .proto files, not an OpenAPI document.",
      );
    const { document, matches, asked, stoppedBy } = ctx.openapi;
    if (!document) {
      if (stoppedBy)
        return notChecked(
          `The scan stopped asking before it found a document (${stoppedBy}).`,
        );
      return warn(
        asked.length > 0
          ? `No OpenAPI document at ${asked.map(pathOf).join(", ")}.`
          : "No OpenAPI document found.",
      );
    }
    const found = `${document.version} document at ${document.url}`;
    if (matches.length === 0)
      return pass(
        found,
        "It lists no GET operation that needs no input and no credential, so none was compared.",
      );
    const off = matches.filter((m) => !m.matches);
    const lines = matches.map((m) => `GET ${m.url}: ${m.why}`);
    return off.length === 0
      ? pass(found, ...lines)
      : warn(
          found,
          `${off.length} of ${matches.length} operations differ from the document.`,
          ...lines,
        );
  },
};

const VERSION_SEGMENT = /\/v\d{1,3}(?:\.\d{1,3})?(?:\/|$)/i;
const VERSION_HEADERS = ["api-version", "x-api-version", "x-version"];
const VERSIONED_MEDIA_TYPE = /vnd\.[\w.-]{1,80}\.v\d{1,3}|;\s*version\s*=/i;

const versioning: ApiQualityItem = {
  id: "api-quality-versioning",
  title: "Versioning",
  evidenceClass: "inferred",
  evidenceNote:
    "Inferred from the URL, the headers and the document's server paths: a version can also live where a scan cannot see it.",
  explanation:
    "A version in the path (/v1), in a header (API-Version) or in the media type lets the API change without breaking the clients written against the old shape. Without one, every breaking change breaks every client at once.",
  fixSteps: [
    "Put a major version in the path, such as /v1, or in a header or media type, and keep the old version answering while clients move.",
    "Announce a version's end with the Deprecation and Sunset headers.",
  ],
  references: [
    "https://www.rfc-editor.org/rfc/rfc6838#section-3.2",
    "https://www.rfc-editor.org/rfc/rfc8594",
    "https://spec.openapis.org/oas/latest.html#server-object",
  ],
  evaluate(ctx) {
    if (ctx.targetType === "graphql")
      return notApplicable(
        "GraphQL APIs evolve one schema and deprecate fields instead of versioning the URL.",
      );
    const paths = [ctx.url, ...(ctx.main ? [ctx.main.url] : [])].map(pathOf);
    const inPath = paths.find((p) => VERSION_SEGMENT.test(p));
    if (inPath) return pass(`A version in the path: ${inPath}`);
    const server = ctx.openapi.document?.serverPaths.find((p) =>
      VERSION_SEGMENT.test(`${p}/`),
    );
    if (server)
      return pass(`The OpenAPI document serves the API under ${server}`);
    for (const a of answersOf(ctx)) {
      const header = VERSION_HEADERS.find((h) => a.headers.has(h));
      if (header) return pass(`${header}: ${a.headers.get(header)}`);
      const type = a.headers.get("content-type") ?? "";
      if (VERSIONED_MEDIA_TYPE.test(type))
        return pass(`A versioned media type: ${type}`);
    }
    if (!ctx.main) return notChecked("The scanned URL did not answer.");
    return warn("No version in the path, a header or the media type.");
  },
};

const errorFormat: ApiQualityItem = {
  id: "api-quality-error-format",
  title: "Error format",
  evidenceClass: "observed",
  evidenceNote:
    "Read from the API's answer to a random path that does not exist, the scan's not-found baseline.",
  explanation:
    "Clients handle errors best when every error has the same machine-readable shape. The scanner asks for a path that cannot exist and reads the answer. application/problem+json (RFC 9457) is the standard shape; JSON with an error field also works. An HTML or empty error from a JSON API leaves clients parsing text.",
  fixSteps: [
    "Answer every error with application/problem+json: type, title, status and detail.",
    "Make the framework's default not-found and error handlers return the same JSON shape as the API's own errors.",
  ],
  references: ["https://www.rfc-editor.org/rfc/rfc9457"],
  evaluate(ctx) {
    const nf = ctx.notFound;
    if (!nf)
      return notChecked(
        "The random path the scan asked for did not answer, or the probe runner was stopped.",
      );
    const type = mediaTypeOf(nf.headers);
    const where = `A path that does not exist answered ${nf.status}`;
    if (type === "application/problem+json")
      return pass(`${where} with application/problem+json.`);
    const body = jsonOf(nf);
    if (body !== undefined) {
      const key = isObject(body)
        ? ERROR_KEYS.find((k) => k in body)
        : undefined;
      return key
        ? pass(
            `${where} with JSON and its "${key}" field.`,
            "application/problem+json would let clients share one error parser.",
          )
        : warn(`${where} with JSON that has no error field.`);
    }
    if (nf.body.trim() === "") return warn(`${where} with an empty body.`);
    return fail(`${where} with ${type || "no content type"}, not JSON.`);
  },
};

const statusCodes: ApiQualityItem = {
  id: "api-quality-status-codes",
  title: "Status codes",
  evidenceClass: "observed",
  evidenceNote:
    "Read from the scanned answer and the answer to a random path that does not exist.",
  explanation:
    "The status code is the first thing a client, a cache and a monitor read. An error reported with 200 is counted as a success by all of them. A path that does not exist should answer 404.",
  fixSteps: [
    "Answer errors with a 4xx or 5xx status that matches the error, never 200.",
    "Answer an unknown path with 404 rather than a catch-all 200.",
  ],
  references: ["https://www.rfc-editor.org/rfc/rfc9110#name-status-codes"],
  evaluate(ctx) {
    const main = ctx.main;
    // GraphQL over HTTP reports query errors inside a 200 by design.
    if (
      main &&
      ctx.targetType !== "graphql" &&
      main.status >= 200 &&
      main.status < 300 &&
      isErrorBody(jsonOf(main))
    )
      return fail(
        `The scanned URL answered ${main.status} with an error body.`,
      );
    const nf = ctx.notFound;
    if (!nf) {
      if (!main) return notChecked("The scanned URL did not answer.");
      return notChecked(
        "The random path the scan asked for did not answer, or the probe runner was stopped.",
      );
    }
    const where = `A path that does not exist answered ${nf.status}`;
    if (nf.status >= 200 && nf.status < 300)
      return isErrorBody(jsonOf(nf))
        ? fail(`${where} with an error body.`)
        : warn(`${where}, as if it existed.`);
    if (nf.status >= 500) return warn(`${where}, a server error.`);
    if (nf.status >= 300 && nf.status < 400)
      return warn(`${where}, a redirect instead of an error.`);
    return pass(`${where}.`);
  },
};

const contentType: ApiQualityItem = {
  id: "api-quality-content-type",
  title: "Content type",
  evidenceClass: "observed",
  evidenceNote: "Read from the scanned answer's headers and body.",
  explanation:
    "JSON should be served as application/json (or a +json type) with X-Content-Type-Options: nosniff, so no browser ever reads it as HTML or script. JSON is UTF-8 by definition (RFC 8259), so a missing charset is fine and a different one is a warning.",
  fixSteps: [
    "Serve JSON with Content-Type: application/json.",
    "Send X-Content-Type-Options: nosniff on every answer.",
  ],
  references: [
    "https://www.rfc-editor.org/rfc/rfc8259#section-11",
    "https://fetch.spec.whatwg.org/#x-content-type-options-header",
  ],
  evaluate(ctx) {
    if (ctx.targetType === "grpc-web")
      return notApplicable(
        "A gRPC-web API answers in binary frames, not JSON.",
      );
    const main = ctx.main;
    if (!main) return notChecked("The scanned URL did not answer.");
    if (jsonOf(main) === undefined)
      return notChecked("The scanned answer is not JSON.");
    const raw = main.headers.get("content-type") ?? "";
    const type = mediaTypeOf(main.headers);
    if (!isJsonType(type))
      return fail(`JSON served as ${type || "no content type"}.`);
    const charset = /;\s*charset\s*=\s*"?([\w-]+)/i.exec(raw)?.[1];
    const nosniff =
      (main.headers.get("x-content-type-options") ?? "")
        .trim()
        .toLowerCase() === "nosniff";
    const lines = [`Content-Type: ${raw}`];
    if (charset && charset.toLowerCase() !== "utf-8")
      return warn(...lines, `charset ${charset}, where JSON is UTF-8.`);
    return nosniff
      ? pass(...lines, "X-Content-Type-Options: nosniff")
      : warn(...lines, "No X-Content-Type-Options: nosniff.");
  },
};

const pagination: ApiQualityItem = {
  id: "api-quality-pagination",
  title: "Pagination",
  evidenceClass: "inferred",
  evidenceNote:
    "Inferred from list answers the scan holds: a list with no hint may still be complete.",
  explanation:
    "A list that grows without bound gets slower for everyone and is easy to abuse. A Link header with rel=next, or a next, cursor or page field, lets a client walk a long list in pages.",
  fixSteps: [
    "Return lists in pages with a limit, and say where the next page is in a Link header (rel=next) or a next cursor field.",
  ],
  references: [
    "https://www.rfc-editor.org/rfc/rfc8288",
    "https://owasp.org/API-Security/editions/2023/en/0xa4-unrestricted-resource-consumption/",
  ],
  evaluate(ctx) {
    const candidates = [ctx.main, ...ctx.openapi.answers].filter(
      (a): a is ApiAnswer => a !== null && a.status >= 200 && a.status < 300,
    );
    let list: ApiAnswer | null = null;
    for (const a of candidates) {
      const body = jsonOf(a);
      const hint = paginationHint(a, body);
      if (hint) return pass(`${pathOf(a.url)} pages its answer with ${hint}.`);
      if (!list && isListBody(body)) list = a;
    }
    if (list)
      return warn(
        `${pathOf(list.url)} returns a list with no Link header or next, cursor or page field.`,
      );
    return notApplicable("No answer the scan holds is a list of records.");
  },
};

const https: ApiQualityItem = {
  id: "api-quality-https",
  title: "HTTPS only",
  evidenceClass: "observed",
  evidenceNote:
    "Read from the scanned URL, its Strict-Transport-Security header and the transport check that asks for http://.",
  explanation:
    "An API over plain HTTP sends every credential and every answer in the clear. http:// should be refused or redirected to https://, and Strict-Transport-Security tells clients never to try plain HTTP again.",
  fixSteps: [
    "Serve the API over HTTPS only; refuse or redirect http://.",
    "Send Strict-Transport-Security: max-age=31536000 on every HTTPS answer.",
  ],
  references: [
    "https://www.rfc-editor.org/rfc/rfc6797",
    "https://www.rfc-editor.org/rfc/rfc9110#name-https-uri-scheme",
  ],
  evaluate(ctx) {
    const main = ctx.main;
    if (!main) return notChecked("The scanned URL did not answer.");
    if (!main.url.startsWith("https:"))
      return fail(`The API answered over plain HTTP at ${main.url}.`);
    if (ctx.findingIds.has("tls-http-no-https-upgrade"))
      return fail(
        "http:// answers without redirecting to https:// (tls-http-no-https-upgrade).",
      );
    const hsts = main.headers.get("strict-transport-security");
    const maxAge = Number(/max-age\s*=\s*"?(\d+)/i.exec(hsts ?? "")?.[1] ?? 0);
    if (hsts && maxAge > 0) return pass(`Strict-Transport-Security: ${hsts}`);
    return warn(
      hsts
        ? `Strict-Transport-Security: ${hsts}, which turns it off.`
        : "HTTPS, but no Strict-Transport-Security header.",
    );
  },
};

const verboseErrors: ApiQualityItem = {
  id: "api-quality-verbose-errors",
  title: "Verbose errors",
  evidenceClass: "observed",
  evidenceNote:
    "Read from the scan's error-disclosure findings by id, never detected a second time.",
  explanation:
    "Stack traces, file paths and framework error pages tell an attacker what runs inside the API and where. This item reads the error-disclosure checks the scan already ran, so it fails exactly when one of them fired.",
  fixSteps: [
    "Turn off debug mode and detailed errors in production.",
    "Log the details on the server and answer the client with a short error and an id to find the log line.",
  ],
  references: [
    "https://owasp.org/API-Security/editions/2023/en/0xa8-security-misconfiguration/",
    "https://cwe.mitre.org/data/definitions/209.html",
  ],
  evaluate(ctx) {
    const fired = firedOf(ctx, VERBOSE_ERROR_IDS);
    if (fired.length > 0)
      return fail(`Error-disclosure findings: ${fired.join(", ")}.`);
    if (!ctx.main) return notChecked("The scanned URL did not answer.");
    return pass("None of the error-disclosure checks fired.");
  },
};

const methods: ApiQualityItem = {
  id: "api-quality-methods",
  title: "Allowed methods",
  evidenceClass: "observed",
  evidenceNote:
    "Read from the answers to one OPTIONS and one TRACE request the scanner sent.",
  explanation:
    "OPTIONS should say which methods the address accepts. TRACE echoes a request back, headers included, and has no place on an API: an echo is a fail. TRACE or CONNECT listed in Allow is a warning.",
  fixSteps: [
    "Refuse TRACE and CONNECT at the server or the gateway.",
    "Answer OPTIONS with an Allow header listing only the methods the address serves.",
  ],
  references: [
    "https://www.rfc-editor.org/rfc/rfc9110#name-options",
    "https://www.rfc-editor.org/rfc/rfc9110#name-trace",
  ],
  evaluate(ctx) {
    if (!ctx.methods.selected) return notChecked(NEEDS_ACTIVE_PROBES);
    const r = ctx.methods.result;
    if (!r) return notChecked("The OPTIONS and TRACE requests got no answer.");
    const allowLine = r.allow
      ? `OPTIONS answered ${r.optionsStatus}, Allow: ${r.allow}`
      : r.optionsStatus !== null
        ? `OPTIONS answered ${r.optionsStatus} with no Allow header`
        : "OPTIONS got no answer";
    const traceLine =
      r.traceStatus === null
        ? "TRACE got no answer"
        : `TRACE answered ${r.traceStatus}${r.traceEchoes ? " and echoed the request back" : ""}`;
    if (r.traceEchoes) return fail(traceLine, allowLine);
    if (r.allow && /\b(?:TRACE|TRACK|CONNECT)\b/i.test(r.allow))
      return warn(allowLine, traceLine);
    return pass(allowLine, traceLine);
  },
};

const graphqlIntrospection: ApiQualityItem = {
  id: "api-quality-graphql-introspection",
  title: "GraphQL introspection",
  evidenceClass: "observed",
  evidenceNote:
    "Read from the scan's introspection findings by id; the query itself is the existing graphql active probe.",
  explanation:
    "Introspection hands anyone the whole schema, every query, mutation and field. Public GraphQL APIs sometimes keep it on deliberately, so it is a warning: turn it off unless the schema is meant to be public.",
  fixSteps: [
    "Turn introspection off in production unless the schema is meant to be public.",
    "Publish the schema separately for the clients that need it.",
  ],
  references: [
    "https://spec.graphql.org/October2021/#sec-Introspection",
    "https://cheatsheetseries.owasp.org/cheatsheets/GraphQL_Cheat_Sheet.html",
  ],
  evaluate(ctx) {
    if (ctx.targetType !== "graphql")
      return notApplicable("Only a GraphQL API has introspection.");
    const fired = firedOf(ctx, INTROSPECTION_IDS);
    if (fired.length > 0)
      return warn(`Introspection answers (${fired.join(", ")}).`);
    if (!ctx.introspectionProbed) return notChecked(NEEDS_ACTIVE_PROBES);
    return pass("The introspection query got no schema back.");
  },
};

const graphqlDepth: ApiQualityItem = {
  id: "api-quality-graphql-depth",
  title: "GraphQL query depth limit",
  evidenceClass: "observed",
  evidenceNote:
    "Read from the server's answer to one query nested 12 levels deep. The query names made-up fields, so a server with no limit reports only those.",
  explanation:
    "A GraphQL query can nest relations as deep as the client likes, and each level can multiply the work. A depth or cost limit refuses a query before it runs. The scanner sends one query nested 12 levels deep: a refusal that names depth or cost passes, data coming back fails, and errors that name no limit are a warning.",
  fixSteps: [
    "Add a depth limit (for example graphql-depth-limit, or your server's own setting) and a cost or complexity limit.",
    "For a first-party client, accept persisted queries only.",
  ],
  references: [
    "https://cheatsheetseries.owasp.org/cheatsheets/GraphQL_Cheat_Sheet.html#query-limiting-depth-amount",
    "https://graphql.org/learn/security/",
  ],
  evaluate(ctx) {
    if (ctx.targetType !== "graphql")
      return notApplicable("Only a GraphQL API takes nested queries.");
    if (!ctx.graphqlDepth.selected) return notChecked(NEEDS_ACTIVE_PROBES);
    const r = ctx.graphqlDepth.result;
    if (!r) return notChecked("The nested query got no GraphQL answer.");
    const line = `${r.status}: ${r.detail}`;
    switch (r.verdict) {
      case "refused":
        return pass(`Refused for its depth or cost. ${line}`);
      case "answered":
        return fail(line);
      case "persisted-only":
        return notApplicable(
          "The endpoint runs persisted queries only, so a client cannot send a deep query at all.",
        );
      case "no-limit-reported":
        return warn(`The server named no depth or cost limit. ${line}`);
    }
  },
};

export const API_QUALITY_ITEMS: readonly ApiQualityItem[] = [
  authentication,
  https,
  cors,
  verboseErrors,
  rateLimits,
  errorFormat,
  statusCodes,
  contentType,
  versioning,
  pagination,
  openapi,
  methods,
  graphqlIntrospection,
  graphqlDepth,
];

/** Every item over the context, in report order. */
export function evaluateItems(ctx: ApiQualityContext): ApiQualityItemResult[] {
  return API_QUALITY_ITEMS.map((item) => {
    const confidence = CLASS_BASE[item.evidenceClass];
    return {
      id: item.id,
      title: item.title,
      explanation: item.explanation,
      fixSteps: [...item.fixSteps],
      ...item.evaluate(ctx),
      confidence,
      label: confidenceLabel(confidence),
    };
  });
}
