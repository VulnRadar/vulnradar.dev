/**
 * What kind of thing a scan is pointed at, read from what the scan already has
 * after its main fetch: the response (status, headers, the first 64 KB of the
 * body), where a redirect went, the DNS records, and whether HTTP answered at
 * all. Passive: it makes no request of its own.
 *
 * Nothing classified the target before. Each check guessed for itself (the
 * API checks test a URL's shape, the verbose-error check sniffs a body), so a
 * pure JSON API was graded on framing and Permissions-Policy as if a browser
 * rendered it. The answer here picks a scan profile (lib/scanner/scan-profile.ts).
 *
 * Every rule names its evidence class (lib/scanner/evidence-class.ts) and
 * takes its confidence from that class's range: a fact read off the response
 * is observed, a shape that usually means the type is inferred. Only a high
 * label changes what a scan runs, so an inferred guess is shown as a
 * suggestion and never narrows a scan.
 *
 * Pure and free of server imports, like scan-target-classify.ts, so the
 * result views can use the labels.
 */

import { CLASS_BASE, type EvidenceClass } from "./evidence-class";
import { readOpenApi } from "./openapi-doc";
import { classifyPageResponse } from "./response-classifier";
import { registrableDomain } from "./root-domain";
import type { ScanRedirectInfo } from "./scan-target-classify";
import type { TargetClassification, TargetEvidence, TargetType } from "./types";

/** How a type reads in a sentence ("Scan again as Website"). */
export const TARGET_TYPE_LABELS: Readonly<Record<TargetType, string>> = {
  website: "Website",
  spa: "Single-page app",
  "static-site": "Static site",
  "rest-api": "REST API",
  graphql: "GraphQL API",
  "openapi-api": "API with an OpenAPI description",
  "grpc-web": "gRPC-web API",
  "mail-only": "Mail-only domain",
  "dns-only": "DNS-only domain",
  "redirect-only": "Redirect to another site",
  unknown: "Not recognised",
};

export const TARGET_TYPES = Object.keys(TARGET_TYPE_LABELS) as TargetType[];

/**
 * The classifier reads at most this much of the body, except to tell whether a
 * longer JSON answer is an OpenAPI document.
 */
export const BODY_WINDOW = 64 * 1024;
const MAX_EVIDENCE = 6;
const MAX_DETAIL = 160;
/** How many tags of one kind a rule looks at before it gives up. */
const MAX_TAGS = 200;

export interface ClassifyTargetInput {
  /** The address the scan was asked for. */
  url: string;
  /** The answer to the main fetch, when there was one. */
  response?: { status: number; headers: Headers; body: string } | null;
  /** classifyRedirect's result for the main fetch. */
  redirect?: ScanRedirectInfo | null;
  /** Why the main fetch failed (lib/scanner/target-failure.ts). */
  pageUnreachable?: { code: string; redirectHost?: string } | null;
  /** The records the scan resolved; absent until the DNS branch has run. */
  dns?: {
    a: readonly string[];
    aaaa: readonly string[];
    mx: readonly unknown[];
  } | null;
}

/**
 * Every pattern the rules run over a response, exported so the test holds
 * each to linear time on adversarial input.
 */
export const TARGET_TYPE_PATTERNS = {
  // The same segment rule the GraphQL checks in checks/api.ts use: /graphql
  // and /graphql/, never /graphql-tutorial.
  graphqlPath: /\/graphql(?:[/?#]|$)/i,
  graphqlMissingQuery: /must provide (?:a )?query string/i,
  linkRel: /;\s*rel\s*=\s*"?([^";,]*)/gi,
  openApiYamlKey: /^(?:openapi|swagger)\s*:/m,
  openApiYamlPaths: /^paths\s*:/m,
  mountId: /\bid\s*=\s*["']?(?:root|app|__next)\b["']?/gi,
  noscriptNeedsJs: /<noscript\b[^<]{0,400}javascript/i,
  scriptSrc: /\bsrc\s*=/i,
  scriptModule: /\btype\s*=\s*["']?module\b/i,
  formPost: /\bmethod\s*=\s*["']?post\b/i,
  formAction: /\baction\s*=\s*["']([^"']*)["']/i,
  apiDocsPage: /swagger-ui|<redoc\b|<rapi-doc\b/i,
} as const;

const P = TARGET_TYPE_PATTERNS;

// Header signatures of hosts that only serve files, mirroring the inventory's
// hosting fingerprints (lib/scanner/inventory/fingerprints/frontend-services.ts).
// A CDN alone is not one: it fronts dynamic sites just as often.
const STATIC_HOST_HEADERS: readonly {
  name: string;
  header: string;
  value?: RegExp;
}[] = [
  { name: "GitHub Pages", header: "server", value: /^github\.com$/i },
  { name: "Netlify", header: "x-nf-request-id" },
  { name: "Amazon S3", header: "server", value: /^amazons3$/i },
];

// Hosting zones whose tenants serve files, all of them in
// lib/scanner/platform-hosts.ts. That module reads node:net, so the suffixes
// are repeated here and a test holds them to its list.
export const STATIC_HOST_SUFFIXES: readonly { suffix: string; name: string }[] =
  [
    { suffix: "github.io", name: "GitHub Pages" },
    { suffix: "gitlab.io", name: "GitLab Pages" },
    { suffix: "pages.dev", name: "Cloudflare Pages" },
    { suffix: "surge.sh", name: "Surge" },
    { suffix: "azurestaticapps.net", name: "Azure Static Web Apps" },
  ];

interface Verdict {
  type: TargetType;
  evidenceClass: EvidenceClass;
  confidence: number;
  evidence: TargetEvidence[];
  runnerUp?: { type: TargetType; confidence: number };
}

function clip(text: string): string {
  return text.length <= MAX_DETAIL
    ? text
    : `${text.slice(0, MAX_DETAIL - 3).trimEnd()}...`;
}

function ev(signal: string, detail: string): TargetEvidence {
  return { signal, detail: clip(detail) };
}

function verdict(
  type: TargetType,
  evidenceClass: EvidenceClass,
  evidence: TargetEvidence[],
  confidence: number = CLASS_BASE[evidenceClass],
  runnerUp?: TargetType,
): Verdict {
  return {
    type,
    evidenceClass,
    confidence,
    evidence: evidence.slice(0, MAX_EVIDENCE),
    ...(runnerUp
      ? { runnerUp: { type: runnerUp, confidence: CLASS_BASE.inferred } }
      : {}),
  };
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
}

function isJsonMediaType(ct: string): boolean {
  return (
    ct === "application/json" || ct === "text/json" || ct.endsWith("+json")
  );
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function looksLikeOpenApi(json: unknown, body: string, ct: string): boolean {
  if (isRecord(json)) {
    const version = json.openapi ?? json.swagger;
    return typeof version === "string" && isRecord(json.paths);
  }
  if (ct.includes("yaml") || ct === "text/plain") {
    return P.openApiYamlKey.test(body) && P.openApiYamlPaths.test(body);
  }
  return false;
}

function isGraphqlEnvelope(json: unknown, body: string): boolean {
  if (isRecord(json)) {
    const errors = json.errors;
    if (
      Array.isArray(errors) &&
      errors.length > 0 &&
      isRecord(errors[0]) &&
      typeof errors[0].message === "string"
    ) {
      return true;
    }
    if ("data" in json && (isRecord(json.data) || json.data === null)) {
      return true;
    }
  }
  return P.graphqlMissingQuery.test(body);
}

/** The Link header names an API description (RFC 8631). */
function describedByLink(headers: Headers): string | null {
  const link = headers.get("link");
  if (!link) return null;
  P.linkRel.lastIndex = 0;
  for (let m; (m = P.linkRel.exec(link));) {
    const rels = m[1].toLowerCase().split(/\s+/);
    if (rels.includes("service-desc")) return "service-desc";
    if (rels.includes("describedby")) return "describedby";
  }
  return null;
}

/** The text of each `<tag ...>` opening, at most MAX_TAGS of them. */
function openingTags(body: string, tag: string): string[] {
  const out: string[] = [];
  const lower = body.toLowerCase();
  const needle = `<${tag}`;
  let from = 0;
  while (out.length < MAX_TAGS) {
    const start = lower.indexOf(needle, from);
    if (start < 0) break;
    const end = lower.indexOf(">", start);
    if (end < 0) break;
    out.push(body.slice(start, Math.min(end + 1, start + 2000)));
    from = end + 1;
  }
  return out;
}

/** A mount node (#root, #app, #__next) with nothing inside it. */
function hasEmptyMountNode(body: string): boolean {
  P.mountId.lastIndex = 0;
  let seen = 0;
  for (let m; (m = P.mountId.exec(body)) && seen < MAX_TAGS; seen++) {
    const tagEnd = body.indexOf(">", m.index);
    if (tagEnd < 0) return false;
    const next = body.indexOf("<", tagEnd);
    if (next < 0) continue;
    if (
      body.slice(tagEnd + 1, next).trim() === "" &&
      body.startsWith("</", next)
    )
      return true;
  }
  return false;
}

function postsToOrigin(body: string, host: string | null): boolean {
  return openingTags(body, "form").some((tag) => {
    if (!P.formPost.test(tag)) return false;
    const action = P.formAction.exec(tag)?.[1]?.trim() ?? "";
    if (!/^(?:https?:)?\/\//i.test(action)) return true;
    return (
      hostOf(action.startsWith("//") ? `https:${action}` : action) === host
    );
  });
}

function staticHostSignature(
  headers: Headers,
  host: string | null,
): string | null {
  for (const s of STATIC_HOST_HEADERS) {
    const value = headers.get(s.header);
    if (value !== null && (!s.value || s.value.test(value.trim())))
      return s.name;
  }
  if (host) {
    for (const s of STATIC_HOST_SUFFIXES) {
      if (host.endsWith(`.${s.suffix}`)) return s.name;
    }
  }
  return null;
}

function classifyWithoutPage(input: ClassifyTargetInput): Verdict {
  const host = hostOf(input.url);
  const failure = input.pageUnreachable;
  if (failure?.code === "cross_host_redirect" && failure.redirectHost && host) {
    const target = failure.redirectHost.toLowerCase();
    if (registrableDomain(target) !== registrableDomain(host)) {
      return verdict("redirect-only", "observed", [
        ev(
          "Redirect",
          `The address sends every visitor to ${target}, another site.`,
        ),
      ]);
    }
  }

  const dns = input.dns;
  const noAddress = !!dns && dns.a.length === 0 && dns.aaaa.length === 0;
  // A timeout is not "unreachable": the host may simply have been slow once.
  const unreachable = failure?.code === "unreachable" || noAddress;
  if (unreachable && dns) {
    const why = noAddress
      ? ev(
          "No web address",
          "The name has no A or AAAA record, so nothing serves HTTP.",
        )
      : ev(
          "No web server",
          "Nothing answered HTTP on the address the name resolves to.",
        );
    return dns.mx.length > 0
      ? verdict("mail-only", "observed", [
          why,
          ev(
            "Mail",
            `The name has ${dns.mx.length} MX record${dns.mx.length === 1 ? "" : "s"}, so it receives mail.`,
          ),
        ])
      : verdict("dns-only", "observed", [
          why,
          ev("No mail", "The name has no MX record either."),
        ]);
  }
  return verdict("unknown", "heuristic", [
    ev(
      "No page",
      failure
        ? `The page could not be fetched (${failure.code.replace(/_/g, " ")}), so its kind is not known.`
        : "There was no page to read.",
    ),
  ]);
}

/**
 * The type of target a scan looked at, with the evidence and how sure the
 * rule that decided it is.
 */
export function classifyTarget(
  input: ClassifyTargetInput,
): TargetClassification {
  const res = input.response;
  if (!res) return classifyWithoutPage(input);

  const { status, headers } = res;
  const body =
    res.body.length > BODY_WINDOW ? res.body.slice(0, BODY_WINDOW) : res.body;
  const truncated = res.body.length > BODY_WINDOW;
  const ct = (headers.get("content-type") ?? "")
    .split(";")[0]!
    .trim()
    .toLowerCase();
  const host = hostOf(input.url);
  const path = pathOf(input.redirect?.finalUrl ?? input.url);
  const shownType = ct || "no Content-Type";

  const page = classifyPageResponse(status, headers, body);
  // An API that wants a credential refuses the anonymous scanner, and says so
  // in a scheme and a JSON error: that refusal is the API, not a gate in front.
  const scheme = headers.get("www-authenticate");
  if (
    page.kind === "blocked" &&
    (status === 401 || status === 403) &&
    scheme &&
    isJsonMediaType(ct) &&
    parseJson(body) !== undefined
  ) {
    return verdict("rest-api", "observed", [
      ev("Status", `HTTP ${status}, ${shownType}.`),
      ev("Credential", `The API asks for a credential: ${scheme}.`),
    ]);
  }
  if (page.kind === "challenge" || page.kind === "blocked") {
    return verdict("unknown", "heuristic", [
      ev(
        "Refused",
        "The site refused the scanner, so what it serves is not known.",
      ),
    ]);
  }
  if (status >= 300 && status < 400) {
    return verdict("unknown", "heuristic", [
      ev("No page", `HTTP ${status} was not followed to a page.`),
    ]);
  }
  if (status >= 500) {
    return verdict("unknown", "heuristic", [
      ev(
        "Server error",
        `HTTP ${status} says nothing about what the site serves.`,
      ),
    ]);
  }
  if (status === 204 || body.trim() === "") {
    return verdict("unknown", "heuristic", [
      ev("Empty", `HTTP ${status} with an empty body.`),
    ]);
  }

  const statusEv = ev("Status", `HTTP ${status}, ${shownType}.`);

  // A gateway can stamp grpc-status on every answer, pages included.
  if (
    ct.startsWith("application/grpc-web") ||
    (headers.has("grpc-status") && !ct.includes("html"))
  ) {
    return verdict("grpc-web", "observed", [
      statusEv,
      ev(
        "gRPC-web",
        ct.startsWith("application/grpc-web")
          ? `The Content-Type is ${ct}.`
          : "The response carries a grpc-status header.",
      ),
    ]);
  }

  const isHtml =
    ct.includes("html") || (ct === "" && body.trimStart().startsWith("<"));
  const jsonType = isJsonMediaType(ct);
  const json = isHtml ? undefined : parseJson(body);
  const parsed = json !== undefined;

  if (
    !isHtml &&
    (looksLikeOpenApi(json, body, ct) ||
      // Cut to the window, a JSON document never parses, so the largest API
      // descriptions read as plain JSON. This one is read whole.
      (truncated && readOpenApi(res.body) !== null))
  ) {
    return verdict(
      "openapi-api",
      "observed",
      [
        statusEv,
        ev(
          "API description",
          "The response is an OpenAPI or Swagger document with a paths section.",
        ),
      ],
      CLASS_BASE.observed,
      "rest-api",
    );
  }

  const rel = isHtml ? null : describedByLink(headers);
  if (rel) {
    return verdict(
      "openapi-api",
      "observed",
      [
        statusEv,
        ev(
          "Link header",
          `The response links its API description with rel=${rel} (RFC 8631).`,
        ),
      ],
      92,
      jsonType || parsed ? "rest-api" : undefined,
    );
  }

  if (!isHtml && P.graphqlPath.test(path) && isGraphqlEnvelope(json, body)) {
    return verdict(
      "graphql",
      "observed",
      [
        statusEv,
        ev("Path", "The address is a /graphql endpoint."),
        ev("GraphQL answer", "The body is a GraphQL errors or data envelope."),
      ],
      CLASS_BASE.observed,
      "rest-api",
    );
  }

  if (jsonType && parsed) {
    return verdict("rest-api", "observed", [
      statusEv,
      ev("JSON", "The body parses as JSON and is labelled as JSON."),
    ]);
  }
  if (jsonType) {
    return verdict("rest-api", "inferred", [
      statusEv,
      ev(
        "JSON label",
        truncated
          ? "Labelled as JSON; the body is too long to parse in the classifier's window."
          : "Labelled as JSON, but the body does not parse as JSON.",
      ),
    ]);
  }
  if (!isHtml && parsed && typeof json === "object" && json !== null) {
    return verdict(
      "rest-api",
      "inferred",
      [
        statusEv,
        ev(
          "JSON body",
          `The body parses as JSON but is labelled ${shownType}.`,
        ),
      ],
      60,
    );
  }

  if (isHtml) {
    const docs = P.apiDocsPage.test(body)
      ? [
          ev(
            "API docs",
            "The page is an API reference viewer; the API itself was not scanned.",
          ),
        ]
      : [];
    const scripts = openingTags(body, "script");
    const bundled = scripts.some(
      (t) => P.scriptSrc.test(t) || P.scriptModule.test(t),
    );
    const emptyMount = hasEmptyMountNode(body);
    const needsJs = P.noscriptNeedsJs.test(body);
    if (bundled && (emptyMount || needsJs)) {
      return verdict(
        "spa",
        "inferred",
        [
          statusEv,
          ev(
            "Empty shell",
            emptyMount
              ? "The page body is an empty mount node that scripts fill in."
              : "The page asks for JavaScript before it shows anything.",
          ),
          ev("Bundle", "The page loads its content from script bundles."),
          ...docs,
        ],
        70,
        "website",
      );
    }

    const platform = staticHostSignature(headers, host);
    if (platform && !headers.has("set-cookie") && !postsToOrigin(body, host)) {
      return verdict(
        "static-site",
        "inferred",
        [
          statusEv,
          ev("Static host", `Served by ${platform}, which serves files.`),
          ev(
            "No state",
            "No cookie is set and no form posts back to the site.",
          ),
          ...docs,
        ],
        70,
        "website",
      );
    }

    return verdict("website", "observed", [
      statusEv,
      ev("HTML", "The response is an HTML document."),
      ...docs,
    ]);
  }

  return verdict("unknown", "heuristic", [
    statusEv,
    ev(
      "Not a page",
      `A ${shownType} response is neither a page nor an API answer.`,
    ),
  ]);
}
